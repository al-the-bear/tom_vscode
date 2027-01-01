/**
 * The session files in a quest's history folder (src/services/agentSdkSessionStore.ts).
 *
 *   SS-1  list: every `<name>.session.json` of this host's folder, sorted, unreadable files skipped, `.tmp` ignored
 *   SS-2  create: a new session, fresh or based on another, with a lifetime (continue, per-prompt,
 *         per-iteration; fork-from-base reads as per-prompt); refuses a bad name, an existing session,
 *         a missing base, an unknown lifetime; per-prompt and per-iteration need no base
 *   SS-3  saving an id keeps the file's other fields (basedOn, mode, createdAt)
 *   SS-5  clearing (resetting) a session forgets its conversation and keeps the file and its definition —
 *         also a plain session that is only a stored id
 *   SS-4  the start of a prompt is planned from the files (a session based on another forks its base)
 *   SS-6  (profkind1) a session's profile and its model: a profile given is pinned; a based session without one
 *         takes none from its base (it follows the run / quest default); a reset keeps the pin
 *   SS-7  a per-iteration session saves each iteration's conversation under its key
 *   SS-8  ensureSession: a missing session is created from a bare name (fresh, continue) or a spec (its
 *         missing base first, plainly; the spec's profile pinned, the item's fallback profile not written);
 *         an existing one is left alone; an unknown spec profile is refused and nothing is created
 *   SS-11 a run's default session (vscimpb151): `default@<run>` created when missing, based on
 *         `default@default` (made first, fresh, when missing); `default@default` itself fresh; an existing one
 *         left alone
 *   SS-10 deleting a session: refused while another is based on it (naming them), a leaf's file goes, the
 *         direct-API history folder stays; every write and removal notifies the listeners
 *   SS-9  (profkind1) the slots on files: a turn records its slot as the live one with its last turn and profile;
 *         the other slot and the SDK id stay as they are, so switching back continues them; the pin is set and
 *         unpinned; the one-time unpinning drops a profile written by itself and keeps a chosen one, once
 *   SS-12 sessions per host: a session's file is `history/<host>/<name>.session.json`; a file directly in
 *         `history/` is no session (neither read nor listed)
 *   SS-13 the trail and memory setting: absent reads as on; a new session is on, or as its base is, unless
 *         `contributesToTrailAndMemory` says otherwise; a spec carries it; it is changed in the file with the
 *         other fields kept, and nothing is written for a session without a file
 */

import test, { describe } from 'node:test';
import assert from 'node:assert/strict';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';

import {
    clearSessionId,
    createSession,
    deleteSession,
    ensureRunDefaultSession,
    ensureSession,
    listSessions,
    onSessionsChanged,
    planSessionStartIn,
    readSession,
    saveSessionId,
    sessionContributesToTrailAndMemory,
    sessionFilePath,
    sessionsBasedOn,
    setContributesToTrailAndMemory,
    setSessionProfilePin,
    unpinAutomaticSessionProfiles,
    recordSessionConversation,
} from '../agentSdkSessionStore.js';
import { hostSlugOf } from '../../utils/hostSlug.js';
import type { SessionProfile } from '../../utils/sessionSpecs.js';

const folder = (): string => fs.mkdtempSync(path.join(os.tmpdir(), 'sessions-'));

describe('session files', () => {
    test('ASSS-1: list', () => {
        const dir = folder();
        const host = path.join(dir, hostSlugOf());
        fs.mkdirSync(host, { recursive: true });
        fs.writeFileSync(path.join(host, 'chat.session.json'), JSON.stringify({ sessionId: 'S1', updatedAt: 't', model: 'm' }));
        fs.writeFileSync(path.join(host, 'b.session.json'), JSON.stringify({ basedOn: 'chat', mode: 'fork-from-base' }));
        fs.writeFileSync(path.join(host, 'broken.session.json'), '{ not json');
        fs.writeFileSync(path.join(host, 'x.session.json.tmp'), '{}');
        fs.writeFileSync(path.join(dir, 'history.json'), '{}');
        assert.deepEqual(listSessions(dir).map((r) => [r.name, r.mode]), [['b', 'per-prompt'], ['chat', 'continue']]);
        assert.deepEqual(listSessions(path.join(dir, 'missing')), []);
    });

    test('ASSS-2: create', () => {
        const dir = folder();
        const prep = createSession(dir, 'prep', {});
        assert.equal(prep.ok, true);
        assert.equal(readSession(dir, 'prep')?.mode, 'continue');
        const per = createSession(dir, 'per-prompt', { basedOn: 'prep', mode: 'fork-from-base' });
        assert.equal(per.ok, true);
        assert.deepEqual([readSession(dir, 'per-prompt')?.basedOn, readSession(dir, 'per-prompt')?.mode], ['prep', 'per-prompt']);
        assert.match(readSession(dir, 'per-prompt')?.createdAt ?? '', /^\d{4}-/);
        const refusal = (r: ReturnType<typeof createSession>): string => (r.ok ? '' : r.error);
        assert.match(refusal(createSession(dir, 'prep', {})), /already exists/);
        assert.match(refusal(createSession(dir, 'bad name', {})), /letters, digits/);
        assert.match(refusal(createSession(dir, 'x', { basedOn: 'nope' })), /no session "nope"/);
        assert.match(refusal(createSession(dir, 'y', { mode: 'sometimes' as never })), /not a session lifetime/);
        assert.equal(createSession(dir, 'solo', { mode: 'per-prompt' }).ok, true, 'per prompt without a base: fresh every prompt');
        assert.equal(createSession(dir, 'iter', { mode: 'per-iteration' }).ok, true);
    });

    test('ASSS-3: saving an id keeps the other fields', () => {
        const dir = folder();
        createSession(dir, 'prep', {});
        createSession(dir, 'child', { basedOn: 'prep' });
        saveSessionId(dir, 'child', 'S-child', 'claude-x');
        const r = readSession(dir, 'child');
        assert.deepEqual([r?.sessionId, r?.basedOn, r?.mode, r?.model], ['S-child', 'prep', 'continue', 'claude-x']);
        assert.ok(r?.createdAt && r.updatedAt);
        saveSessionId(dir, 'fresh', 'S-new');
        assert.equal(readSession(dir, 'fresh')?.sessionId, 'S-new', 'a session saved for the first time gets a file');
    });

    test('ASSS-4: planning from the files', () => {
        const dir = folder();
        createSession(dir, 'prep', {});
        saveSessionId(dir, 'prep', 'S-prep');
        createSession(dir, 'per-prompt', { basedOn: 'prep', mode: 'fork-from-base' });
        assert.deepEqual(planSessionStartIn(dir, 'per-prompt'), { resume: 'S-prep', fork: true, persist: false });
        createSession(dir, 'walk', { basedOn: 'prep', mode: 'per-iteration' });
        assert.deepEqual(planSessionStartIn(dir, 'walk', 'i/1'), { resume: 'S-prep', fork: true, persist: true, iterationKey: 'i/1' });
        assert.deepEqual(planSessionStartIn(dir, 'prep'), { resume: 'S-prep', fork: false, persist: true });
        assert.deepEqual(planSessionStartIn(dir, 'new-one'), { fork: false, persist: true });
    });
    test('ASSS-5: clearing a session', () => {
        const dir = folder();
        saveSessionId(dir, 'chat', 'S-chat');
        clearSessionId(dir, 'chat');
        assert.deepEqual([readSession(dir, 'chat')?.name, readSession(dir, 'chat')?.sessionId], ['chat', undefined],
            'a plain session stays listed, without its conversation');
        createSession(dir, 'prep', {});
        createSession(dir, 'child', { basedOn: 'prep' });
        saveSessionId(dir, 'child', 'S-child');
        clearSessionId(dir, 'child');
        const r = readSession(dir, 'child');
        assert.deepEqual([r?.sessionId, r?.basedOn, r?.mode], [undefined, 'prep', 'continue'], 'it starts from its base again');
        createSession(dir, 'named', {});
        saveSessionId(dir, 'named', 'S-named');
        clearSessionId(dir, 'named');
        assert.deepEqual([readSession(dir, 'named')?.name, readSession(dir, 'named')?.sessionId], ['named', undefined], 'a created session stays listed');
        clearSessionId(dir, 'never-existed');
    });

    test('ASSS-6: profile and model', () => {
        const dir = folder();
        const made = createSession(dir, 'opus', { profile: { id: 'opus-5-5-direct', model: 'claude-opus-5-5' } });
        assert.ok(made.ok);
        assert.deepEqual([readSession(dir, 'opus')?.profileId, readSession(dir, 'opus')?.model], ['opus-5-5-direct', 'claude-opus-5-5']);
        assert.equal(readSession(dir, 'opus')?.profilePinned, true, 'a profile given is pinned');
        createSession(dir, 'child', { basedOn: 'opus', mode: 'per-prompt' });
        assert.deepEqual([readSession(dir, 'child')?.profileId, readSession(dir, 'child')?.profilePinned, readSession(dir, 'child')?.model], [undefined, undefined, undefined],
            'a based session takes no profile from its base: it follows the run and the quest default');
        createSession(dir, 'haiku', { basedOn: 'opus', profile: { id: 'haiku-5-5-direct', model: 'claude-haiku-5-5' } });
        assert.equal(readSession(dir, 'haiku')?.profileId, 'haiku-5-5-direct', 'its own profile wins');
        saveSessionId(dir, 'opus', 'S-opus', 'claude-opus-5-5');
        clearSessionId(dir, 'opus');
        assert.deepEqual([readSession(dir, 'opus')?.sessionId, readSession(dir, 'opus')?.profileId, readSession(dir, 'opus')?.model],
            [undefined, 'opus-5-5-direct', 'claude-opus-5-5'], 'a reset keeps the profile and its model');
    });

    test('ASSS-7: per-iteration conversations', () => {
        const dir = folder();
        createSession(dir, 'walk', { mode: 'per-iteration' });
        saveSessionId(dir, 'walk', 'S-1', 'm', 'item/run/1');
        assert.deepEqual(readSession(dir, 'walk')?.iteration, { key: 'item/run/1', sessionId: 'S-1' });
        assert.equal(readSession(dir, 'walk')?.sessionId, undefined, 'not the session\'s own id');
        assert.deepEqual(planSessionStartIn(dir, 'walk', 'item/run/1'), { resume: 'S-1', fork: false, persist: true, iterationKey: 'item/run/1' });
        saveSessionId(dir, 'walk', 'S-2', 'm', 'item/run/2');
        assert.deepEqual(readSession(dir, 'walk')?.iteration, { key: 'item/run/2', sessionId: 'S-2' }, 'the next iteration replaces it');
        clearSessionId(dir, 'walk');
        assert.equal(readSession(dir, 'walk')?.iteration, undefined);
    });

    test('ASSS-8: ensureSession', () => {
        const dir = folder();
        const profiles: Record<string, SessionProfile> = {
            opus: { id: 'opus', model: 'claude-opus-5-5', continuity: 'history' },
            haiku: { id: 'haiku', model: 'claude-haiku-5-5', continuity: 'history' },
        };
        const of = (id: string): SessionProfile | undefined => profiles[id];
        assert.deepEqual(ensureSession(dir, { name: 'plain' }, of), { ok: true, created: ['plain'] });
        assert.deepEqual([readSession(dir, 'plain')?.mode, readSession(dir, 'plain')?.basedOn], ['continue', undefined], 'a bare name: fresh, continue');
        const walk = ensureSession(dir, { name: 'walk', basedOn: 'prep', mode: 'per-iteration', profile: 'opus' }, of, 'haiku');
        assert.deepEqual(walk, { ok: true, created: ['prep', 'walk'] }, 'the missing base first');
        assert.deepEqual([readSession(dir, 'prep')?.mode, readSession(dir, 'prep')?.profileId], ['continue', undefined], 'the base plainly');
        assert.deepEqual([readSession(dir, 'walk')?.mode, readSession(dir, 'walk')?.profileId, readSession(dir, 'walk')?.model],
            ['per-iteration', 'opus', 'claude-opus-5-5'], 'the spec\'s profile wins over the item\'s');
        assert.equal(readSession(dir, 'walk')?.profilePinned, true, 'the spec\'s profile is a deliberate choice: pinned');
        ensureSession(dir, { name: 'item-profile' }, of, 'haiku');
        assert.equal(readSession(dir, 'item-profile')?.profileId, undefined, 'the item\'s own profile is not written: the item names it anyway');
        assert.deepEqual(ensureSession(dir, { name: 'walk', mode: 'continue' }, of), { ok: true, created: [] }, 'an existing session stays');
        assert.equal(readSession(dir, 'walk')?.mode, 'per-iteration');
        const refused = ensureSession(dir, { name: 'ghost', basedOn: 'ghost-base', profile: 'nope' }, of);
        assert.equal(refused.ok, false);
        assert.match((refused as { error: string }).error, /no Anthropic profile "nope"/);
        assert.deepEqual([readSession(dir, 'ghost'), readSession(dir, 'ghost-base')], [undefined, undefined], 'nothing created');
    });

    test('ASSS-11: a run\'s default session', () => {
        const dir = folder();
        assert.deepEqual(ensureRunDefaultSession(dir, 'collab'), ['default@default', 'default@collab'], 'the base first');
        assert.deepEqual([readSession(dir, 'default@collab')?.basedOn, readSession(dir, 'default@collab')?.mode], ['default@default', 'continue']);
        assert.equal(readSession(dir, 'default@default')?.basedOn, undefined, 'default@default fresh');
        assert.deepEqual(ensureRunDefaultSession(dir, 'collab'), [], 'there already');
        assert.deepEqual(ensureRunDefaultSession(dir, 'default'), []);
        assert.deepEqual(ensureRunDefaultSession(dir, 'another'), ['default@another'], 'the base exists');
    });

    test('ASSS-9: the slots, the pin, the one-time unpinning (profkind1)', () => {
        const dir = folder();
        createSession(dir, 'keeper', {});
        saveSessionId(dir, 'keeper', 'S-1');
        recordSessionConversation(dir, 'keeper', 'sdk', 'opus-sdk', new Date('2026-10-01T09:00:00Z'));
        recordSessionConversation(dir, 'keeper', 'history', 'opus-direct', new Date('2027-01-01T10:00:00Z'));
        const r = readSession(dir, 'keeper')!;
        assert.equal(r.conversation, 'history', 'the live slot: the last turn\'s');
        assert.deepEqual(r.slots, { sdk: { lastTurnAt: '2026-10-01T09:00:00.000Z', profileId: 'opus-sdk' }, history: { lastTurnAt: '2027-01-01T10:00:00.000Z', profileId: 'opus-direct' } });
        assert.equal(r.sessionId, 'S-1', 'the SDK slot is kept as it is');
        assert.deepEqual(planSessionStartIn(dir, 'keeper'), { resume: 'S-1', fork: false, persist: true }, 'switching back continues the SDK slot unchanged');
        createSession(dir, 'child', { basedOn: 'keeper' });
        assert.deepEqual(planSessionStartIn(dir, 'child'), { resume: 'S-1', fork: true, persist: true }, 'a based session forks the base\'s SDK slot, whatever slot it used last');
        assert.equal(setSessionProfilePin(dir, 'keeper', 'opus-sdk', 'claude-opus-5-5'), true);
        assert.deepEqual([readSession(dir, 'keeper')?.profileId, readSession(dir, 'keeper')?.profilePinned], ['opus-sdk', true]);
        setSessionProfilePin(dir, 'keeper', undefined);
        assert.deepEqual([readSession(dir, 'keeper')?.profileId, readSession(dir, 'keeper')?.profilePinned], [undefined, undefined]);
        assert.equal(setSessionProfilePin(dir, 'nobody', 'x'), false);
        // Records of an older build: a profile with no pin decision.
        fs.writeFileSync(path.join(dir, hostSlugOf(), 'auto.session.json'), JSON.stringify({ name: 'auto', mode: 'continue', profileId: 'run-default' }));
        fs.writeFileSync(path.join(dir, hostSlugOf(), 'chosen.session.json'), JSON.stringify({ name: 'chosen', mode: 'continue', profileId: 'special' }));
        const result = unpinAutomaticSessionProfiles(dir, (rec) => rec.profileId === 'run-default');
        assert.deepEqual(result, { unpinned: ['auto'], pinned: ['chosen'] });
        assert.deepEqual([readSession(dir, 'auto')?.profileId, readSession(dir, 'auto')?.profilePinned], [undefined, false]);
        assert.deepEqual([readSession(dir, 'chosen')?.profileId, readSession(dir, 'chosen')?.profilePinned], ['special', true]);
        assert.deepEqual(unpinAutomaticSessionProfiles(dir, () => true), { unpinned: [], pinned: [] }, 'once');
    });

    test('ASSS-10: delete', () => {
        const dir = folder();
        const seen: string[] = [];
        const off = onSessionsChanged((f) => seen.push(f));
        createSession(dir, 'prep', {});
        createSession(dir, 'walk', { basedOn: 'prep', mode: 'per-iteration' });
        createSession(dir, 'todo', { basedOn: 'prep', mode: 'per-prompt' });
        assert.deepEqual(sessionsBasedOn(dir, 'prep'), ['todo', 'walk']);
        const refused = deleteSession(dir, 'prep');
        assert.equal(refused.ok, false);
        assert.match((refused as { error: string }).error, /base of "todo", "walk"/);
        assert.ok(readSession(dir, 'prep'), 'nothing deleted');
        fs.mkdirSync(path.join(dir, 'sessions', 'walk'), { recursive: true });
        fs.writeFileSync(path.join(dir, 'sessions', 'walk', 'rawTurns.json'), '{}');
        assert.deepEqual(deleteSession(dir, 'walk'), { ok: true, deleted: true });
        assert.equal(readSession(dir, 'walk'), undefined);
        assert.ok(fs.existsSync(path.join(dir, 'sessions', 'walk', 'rawTurns.json')), 'the history folder stays');
        assert.deepEqual(deleteSession(dir, 'walk'), { ok: true, deleted: false }, 'no file: nothing to do');
        assert.ok(seen.length >= 4 && seen.every((f) => f === dir), 'creates and the delete notified');
        off();
        createSession(dir, 'quiet', {});
        assert.equal(seen.filter((f) => f === dir).length, seen.length);
        const before = seen.length;
        createSession(dir, 'quiet2', {});
        assert.equal(seen.length, before, 'unsubscribed');
    });
    test('ASSS-12: sessions per host', () => {
        const dir = folder();
        const host = path.join(dir, hostSlugOf());
        const made = createSession(dir, 'fresh', {});
        assert.equal(made.ok, true);
        assert.equal(fs.existsSync(path.join(host, 'fresh.session.json')), true, 'a new session: the new place');
        assert.equal(fs.existsSync(path.join(dir, 'fresh.session.json')), false);
        // A file directly in history/ is no session.
        fs.writeFileSync(path.join(dir, 'old.session.json'), JSON.stringify({ mode: 'continue' }));
        assert.equal(sessionFilePath(dir, 'old'), path.join(host, 'old.session.json'));
        assert.equal(readSession(dir, 'old'), undefined);
        assert.deepEqual(listSessions(dir).map((r) => r.name), ['fresh']);
        saveSessionId(dir, 'old', 'S-old');
        assert.equal(JSON.parse(fs.readFileSync(path.join(host, 'old.session.json'), 'utf8')).sessionId, 'S-old', 'written at this host\'s place');
        assert.deepEqual(deleteSession(dir, 'old'), { ok: true, deleted: true });
        assert.equal(fs.existsSync(path.join(host, 'old.session.json')), false);
        assert.equal(fs.existsSync(path.join(dir, 'old.session.json')), true, 'the file in history/ is not touched');
        fs.rmSync(dir, { recursive: true, force: true });
    });

    test('ASSS-13: the trail and memory setting', () => {
        const dir = folder();
        // Absent (an existing session) reads as on; no file at all too.
        fs.mkdirSync(path.join(dir, hostSlugOf()), { recursive: true });
        fs.writeFileSync(path.join(dir, hostSlugOf(), 'older.session.json'), JSON.stringify({ mode: 'continue' }));
        assert.equal(readSession(dir, 'older')?.contributesToTrailAndMemory, undefined);
        assert.equal(sessionContributesToTrailAndMemory(dir, 'older'), true);
        assert.equal(sessionContributesToTrailAndMemory(dir, 'nothing'), true);
        // A new session: on by default, the given value, else the base's.
        createSession(dir, 'plain', {});
        createSession(dir, 'quiet', { contributesToTrailAndMemory: false });
        createSession(dir, 'child', { basedOn: 'quiet' });
        createSession(dir, 'loud', { basedOn: 'quiet', contributesToTrailAndMemory: true });
        assert.deepEqual(['plain', 'quiet', 'child', 'loud'].map((n) => readSession(dir, n)?.contributesToTrailAndMemory), [true, false, false, true]);
        // A spec carries it; without it the base's setting.
        const profileOf = (): SessionProfile | undefined => undefined;
        ensureSession(dir, { name: 'spec-off', contributesToTrailAndMemory: false }, profileOf);
        ensureSession(dir, { name: 'spec-base', basedOn: 'quiet' }, profileOf);
        assert.deepEqual([sessionContributesToTrailAndMemory(dir, 'spec-off'), sessionContributesToTrailAndMemory(dir, 'spec-base')], [false, false]);
        // Changed in the file, the rest kept.
        saveSessionId(dir, 'plain', 'S-plain');
        assert.equal(setContributesToTrailAndMemory(dir, 'plain', false), true);
        assert.deepEqual([readSession(dir, 'plain')?.contributesToTrailAndMemory, readSession(dir, 'plain')?.sessionId], [false, 'S-plain']);
        assert.equal(setContributesToTrailAndMemory(dir, 'nothing', false), false, 'no file: nothing written');
        assert.equal(fs.existsSync(path.join(dir, hostSlugOf(), 'nothing.session.json')), false);
        fs.rmSync(dir, { recursive: true, force: true });
    });
});
