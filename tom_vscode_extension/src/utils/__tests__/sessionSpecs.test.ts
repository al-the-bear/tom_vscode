/**
 * Session specs, session profiles and queue iteration keys (src/utils/sessionSpecs.ts,
 * src/utils/queueIterations.ts).
 *
 *   SP-1 a session is a name or a spec {name, basedOn?, mode?, profile?}: lifetimes need no base,
 *        fork-from-base reads as per-prompt; a malformed spec is refused with the reason
 *   SP-2 a profile is looked up by its exact id; its model is its configuration's; its conversation is
 *        an Agent SDK session (history mode sdk-managed, stated or the Agent SDK default) or our own
 *        history (every other)
 *   SP-3 (profkind1) the profile a prompt runs with and its source: stage > item > pinned session > run > quest
 *        default > workspace default; a session's profile counts only when pinned; the configured defaults (a quest
 *        default naming no profile is ignored)
 *   SP-5 sessionInfoOf: base and lifetime per session name, what the queue editor shows
 *   SP-6 (keeperkind1) the conversation kind: the recorded one wins (an SDK session cleared is empty, a stale SDK id under
 *        `history` is not SDK); without it, history files older than the record's last update are leftovers
 *   SP-4 where a conversation is: an SDK session id is the SDK's, a session's own history files are ours
 *   SP-7 (profkind1) the slot a prompt finds: after a switch of kind it is briefed (the other slot named with its
 *        profile and last turn), in a slot older than 7 days too; the same kind, recent, is not; a new session is not
 *   SP-8 (profkind1) the switch briefing: the other profile by name, this slot's age (or new), the reading list; none
 *        without a reason; the trail line
 *   SP-9 (profkind1) ages in words
 *   QI-1 iteration keys: the main prompt starts iteration n+1, a pre-prompt runs in the iteration it
 *        precedes, a follow-up in the one it follows; another run, other keys
 *   QI-2 a failed main send is rolled back to the same iteration; a reset starts a new run
 */

/* eslint-disable @typescript-eslint/naming-convention -- queue-settings keys and profile ids as written */

import test, { describe } from 'node:test';
import assert from 'node:assert/strict';

import {
    conversationKindOf,
    ageText,
    configuredDefaultProfiles,
    pinnedProfileOf,
    resolveProfileChoice,
    slotSwitchOf,
    slotSwitchTrailLine,
    switchBriefing,
    sessionInfoOf,
    lookupProfile,
    parseSessionSpec,
    specExtras,
    type ProfileSection,
} from '../sessionSpecs.js';
import { ensureRunId, iterationKeyFor } from '../queueIterations.js';
import { rollbackInFlightRepetition } from '../queueRetryTransitions.js';
import { resetItemRunState } from '../queueSendNow.js';

const SECTION: ProfileSection = {
    profiles: [
        { id: 'opus-direct', configurationId: 'opus-5-5-direct' },
        { id: 'opus-sdk', configurationId: 'opus-5-5-agent' },
        { id: 'opus-ts', configurationId: 'opus-5-5-agent-ts' },
        { id: 'sdk-default', configurationId: 'agent-no-mode' },
        { id: 'local', configurationId: 'bomber-gemma' },
    ],
    configurations: [
        { id: 'opus-5-5-direct', model: 'claude-opus-5-5', transport: 'direct', historyMode: 'trim_and_summary' },
        { id: 'opus-5-5-agent', model: 'claude-opus-5-5', transport: 'agentSdk', historyMode: 'sdk-managed' },
        { id: 'opus-5-5-agent-ts', model: 'claude-opus-5-5', transport: 'agentSdk', historyMode: 'trim_and_summary' },
        { id: 'agent-no-mode', model: 'claude-haiku-5-5', transport: 'agentSdk' },
    ],
};

describe('session specs', () => {
    test('SP-1: names and specs', () => {
        assert.deepEqual(parseSessionSpec(' prep '), { ok: true, spec: { name: 'prep' } });
        assert.deepEqual(parseSessionSpec({ name: 'walk', basedOn: 'prep', mode: 'per-iteration', profile: 'opus-direct' }),
            { ok: true, spec: { name: 'walk', basedOn: 'prep', mode: 'per-iteration', profile: 'opus-direct' } });
        assert.deepEqual(parseSessionSpec({ name: 'todo', basedOn: 'prep', mode: 'fork-from-base' }),
            { ok: true, spec: { name: 'todo', basedOn: 'prep', mode: 'per-prompt' } }, 'the old name');
        assert.deepEqual(parseSessionSpec({ name: 'solo', mode: 'per-prompt' }), { ok: true, spec: { name: 'solo', mode: 'per-prompt' } },
            'no base needed');
        assert.deepEqual(parseSessionSpec({ name: 'x', basedOn: '', mode: '', profile: '' }), { ok: true, spec: { name: 'x' } }, 'empty = unset');
        assert.deepEqual(parseSessionSpec({ name: 'quiet', contributesToTrailAndMemory: false }), { ok: true, spec: { name: 'quiet', contributesToTrailAndMemory: false } },
            'the trail and memory setting');
        const refused: Array<[unknown, RegExp]> = [
            ['bad name', /letters, digits/],
            [{ basedOn: 'prep' }, /name is required/],
            [{ name: 'x', basedOn: 'no good' }, /basedOn must be a session name/],
            [{ name: 'x', basedOn: 'x' }, /based on itself/],
            [{ name: 'x', mode: 'sometimes' }, /not continue, per-prompt or per-iteration/],
            [{ name: 'x', profile: 3 }, /profile must be a profile id/],
            [{ name: 'x', model: 'y' }, /unknown key\(s\) model/],
            [{ name: 'x', contributesToTrailAndMemory: 'no' }, /contributesToTrailAndMemory must be true or false/],
            [['x'], /a name or/],
            [42, /a name or/],
        ];
        for (const [raw, why] of refused) {
            const r = parseSessionSpec(raw);
            assert.equal(r.ok, false, JSON.stringify(raw));
            assert.match((r as { error: string }).error, why);
        }
        assert.equal(specExtras({ name: 'a' }), undefined);
        assert.deepEqual(specExtras({ name: 'a', mode: 'per-prompt' }), { mode: 'per-prompt' });
    });

    test('SP-2: profiles', () => {
        assert.deepEqual(lookupProfile(SECTION, 'opus-direct'), { id: 'opus-direct', model: 'claude-opus-5-5', continuity: 'history' });
        assert.deepEqual(lookupProfile(SECTION, 'opus-sdk'), { id: 'opus-sdk', model: 'claude-opus-5-5', continuity: 'sdk' });
        assert.deepEqual(lookupProfile(SECTION, 'opus-ts'), { id: 'opus-ts', model: 'claude-opus-5-5', continuity: 'history' },
            'Agent SDK with our own history');
        assert.equal(lookupProfile(SECTION, 'sdk-default')?.continuity, 'sdk', 'the Agent SDK default history mode');
        assert.deepEqual(lookupProfile(SECTION, 'local'), { id: 'local', continuity: 'history' }, 'a Local LLM configuration: no model here');
        assert.equal(lookupProfile(SECTION, 'nope'), undefined, 'no fallback to the default profile');
        assert.equal(lookupProfile(SECTION, undefined), undefined);
        assert.equal(lookupProfile(undefined, 'opus-direct'), undefined);
    });

    test('SP-3: the precedence and its source (profkind1)', () => {
        const all = { stage: 's', item: 'i', pinnedSession: 'p', run: 'r', questDefault: 'q', workspaceDefault: 'w' };
        assert.deepEqual(resolveProfileChoice(all), { id: 's', source: 'stage' });
        assert.deepEqual(resolveProfileChoice({ ...all, stage: undefined }), { id: 'i', source: 'item' });
        assert.deepEqual(resolveProfileChoice({ ...all, stage: undefined, item: '' }), { id: 'p', source: 'pinned in session' });
        assert.deepEqual(resolveProfileChoice({ run: 'r', questDefault: 'q', workspaceDefault: 'w' }), { id: 'r', source: 'run' });
        assert.deepEqual(resolveProfileChoice({ questDefault: 'q', workspaceDefault: 'w' }), { id: 'q', source: 'quest default' });
        assert.deepEqual(resolveProfileChoice({ workspaceDefault: 'w' }), { id: 'w', source: 'workspace default' });
        assert.deepEqual(resolveProfileChoice({}), {});
        assert.equal(pinnedProfileOf({ profileId: 'opus', profilePinned: true }), 'opus');
        assert.equal(pinnedProfileOf({ profileId: 'opus' }), undefined, 'written by itself: not honoured');
        assert.equal(pinnedProfileOf({ profileId: 'opus', profilePinned: false }), undefined);
        const profiles = [{ id: 'a' }, { id: 'b', isDefault: true }];
        assert.deepEqual(configuredDefaultProfiles({ defaultProfileId: 'a', profiles }), { questDefault: 'a', workspaceDefault: 'b' });
        assert.deepEqual(configuredDefaultProfiles({ defaultProfileId: 'gone', profiles }), { workspaceDefault: 'b' }, 'a default naming no profile is ignored');
        assert.deepEqual(configuredDefaultProfiles(undefined), {});
    });

    test('SP-4: a conversation and the profile continuing it', () => {
        assert.equal(conversationKindOf({ name: 'a', mode: 'continue', sessionId: 'S' }, false), 'sdk');
        assert.equal(conversationKindOf({ name: 'a', mode: 'per-iteration', iteration: { key: 'k', sessionId: 'S' } }, false), 'sdk');
        assert.equal(conversationKindOf({ name: 'a', mode: 'continue' }, true), 'history');
        assert.equal(conversationKindOf({ name: 'a', mode: 'continue' }, false), undefined);
        assert.equal(conversationKindOf(undefined, false), undefined);
    });
});

describe('one conversation per kind (profkind1)', () => {
    const NOW = new Date('2027-01-01T12:00:00Z');
    const rec = { name: 's', mode: 'continue' as const, sessionId: 'S1', conversation: 'sdk' as const,
        slots: { sdk: { lastTurnAt: '2027-01-01T10:00:00.000Z', profileId: 'opus-sdk' }, history: { lastTurnAt: '2026-10-01T09:00:00.000Z', profileId: 'opus-direct' } } };

    test('SP-7: the slot a prompt finds', () => {
        const toHistory = slotSwitchOf(rec, 'history', NOW);
        assert.deepEqual(toHistory, { kind: 'history', from: { kind: 'sdk', profileId: 'opus-sdk', lastTurnAt: '2027-01-01T10:00:00.000Z' }, slotLastTurnAt: '2026-10-01T09:00:00.000Z', brief: true });
        assert.deepEqual(slotSwitchOf(rec, 'sdk', NOW), { kind: 'sdk', slotLastTurnAt: '2027-01-01T10:00:00.000Z', brief: false }, 'the same kind, recent: no briefing');
        const old = { ...rec, slots: { sdk: { lastTurnAt: '2026-12-01T10:00:00.000Z' } } };
        assert.equal(slotSwitchOf(old, 'sdk', NOW).brief, true, 'a slot older than 7 days is briefed');
        assert.equal(slotSwitchOf({ ...rec, conversation: 'history' as const, slots: { history: rec.slots.history } }, 'sdk', NOW).slotLastTurnAt, undefined, 'an empty slot: new');
        assert.deepEqual(slotSwitchOf(undefined, 'sdk', NOW), { kind: 'sdk', brief: false }, 'a new session: nothing to say');
        assert.deepEqual(slotSwitchOf({}, 'history', NOW), { kind: 'history', brief: false }, 'no turn yet');
    });

    test('SP-8: the switch briefing', () => {
        const sw = slotSwitchOf(rec, 'history', NOW);
        const text = switchBriefing(sw, { quest: 'q1', session: 'default@quest-keeper', profileId: 'opus-direct', profileName: (id) => ({ 'opus-sdk': 'Opus (SDK)', 'opus-direct': 'Opus (direct)' } as Record<string, string>)[id], now: NOW })!;
        assert.match(text, /^## Session switch: read yourself in first/);
        assert.match(text, /ran with "Opus \(SDK\)" \(`opus-sdk`\), in an Agent SDK conversation, until 2027-01-01T10:00:00\.000Z/);
        assert.match(text, /runs with "Opus \(direct\)" \(`opus-direct`\), in our own history/);
        assert.match(text, /its last turn was 3 months ago \(2026-10-01T09:00:00\.000Z\)/);
        for (const f of ['overview.q1.md', 'live-trail.md', 'quests_and_processes.md § 5', 'todos.q1.todo.yaml', '_ai/quests/q1/notes/', '_ai/quests/q1/memory/']) {
            assert.ok(text.includes(f), f);
        }
        const fresh = switchBriefing(slotSwitchOf({ ...rec, slots: { sdk: rec.slots.sdk } }, 'history', NOW), { quest: 'q1', session: 's', now: NOW })!;
        assert.match(fresh, /Your own conversation in this session is new/);
        assert.equal(switchBriefing(slotSwitchOf(rec, 'sdk', NOW), { quest: 'q1', session: 's', now: NOW }), undefined, 'nothing to say: no block');
        assert.equal(slotSwitchTrailLine(sw), 'profile kind changed: sdk → history (slot last used 2026-10-01T09:00:00.000Z)');
        assert.equal(slotSwitchTrailLine(slotSwitchOf(rec, 'sdk', NOW)), undefined);
    });

    test('SP-9: ages in words', () => {
        assert.equal(ageText(undefined, NOW), 'new');
        assert.equal(ageText('2027-01-01T11:59:30Z', NOW), 'just now');
        assert.equal(ageText('2027-01-01T09:00:00Z', NOW), '3 hours ago');
        assert.equal(ageText('2026-12-29T12:00:00Z', NOW), '3 days ago');
        assert.equal(ageText('2025-12-01T12:00:00Z', NOW), '1 year ago');
    });
});

describe('session info for the queue editor', () => {
    test('SP-6: the kind follows the live conversation (keeperkind1)', () => {
        const at = (iso: string): number => Date.parse(iso);
        // The recorded kind wins.
        assert.equal(conversationKindOf({ name: 'a', mode: 'continue', sessionId: 'S', conversation: 'sdk' }, true), 'sdk', 'an SDK conversation whose turns also wrote history files');
        assert.equal(conversationKindOf({ name: 'a', mode: 'continue', conversation: 'sdk' }, true), undefined, 'its SDK session cleared: empty, the files do not count');
        assert.equal(conversationKindOf({ name: 'a', mode: 'continue', conversation: 'history' }, true), 'history', 'a real direct conversation');
        assert.equal(conversationKindOf({ name: 'a', mode: 'continue', sessionId: 'S', conversation: 'history' }, true), 'history', 'a stale SDK id does not make it an SDK one');
        assert.equal(conversationKindOf({ name: 'a', mode: 'continue', conversation: 'history' }, false), undefined);
        // No recorded kind: files older than the record's last update are leftovers.
        const rec = { name: 'a', mode: 'continue' as const, updatedAt: '2026-12-31T20:00:00Z' };
        assert.equal(conversationKindOf(rec, true, at('2026-12-28T11:09:00Z')), undefined, 'the reported case: stale files, no SDK id');
        assert.equal(conversationKindOf(rec, true, at('2027-01-01T09:00:00Z')), 'history', 'files newer than the record: a direct conversation');
        assert.equal(conversationKindOf({ name: 'a', mode: 'continue', sessionId: 'S', updatedAt: '2026-12-31T20:00:00Z' }, true, at('2026-12-28T11:09:00Z')), 'sdk');
        assert.equal(conversationKindOf({ name: 'a', mode: 'continue' }, true, at('2026-12-28T11:09:00Z')), 'history', 'no update time: the files count');
    });

    test('SP-5: base and lifetime per name', () => {
        assert.deepEqual(sessionInfoOf([
            { name: 'prep', mode: 'continue', sessionId: 'S', profileId: 'p' },
            { name: 'walk', mode: 'per-iteration', basedOn: 'prep' },
        ]), { prep: { mode: 'continue' }, walk: { basedOn: 'prep', mode: 'per-iteration' } });
    });
});

describe('queue iteration keys', () => {
    test('QI-1: which iteration a prompt belongs to', () => {
        const item = { id: 'q1', runId: 'r1', iterationSeq: 0 };
        assert.equal(iterationKeyFor(item, 'prePrompt'), 'q1/r1/1', 'a pre-prompt runs in the first iteration');
        assert.equal(iterationKeyFor(item, 'main'), 'q1/r1/1', 'the same one the first main prompt starts');
        item.iterationSeq = 1;
        assert.equal(iterationKeyFor(item, 'main'), 'q1/r1/2', 'the next round or todo: the next iteration');
        item.iterationSeq = 3;
        assert.equal(iterationKeyFor(item, 'followUp'), 'q1/r1/3', 'a follow-up runs in the last iteration');
        assert.equal(iterationKeyFor({ id: 'q2' }, 'followUp'), 'q2/run/1', 'follow-ups without a main prompt: iteration 1');
        assert.notEqual(iterationKeyFor({ id: 'q1', runId: 'r2', iterationSeq: 0 }, 'main'), 'q1/r1/1', 'another run, another key');
        const fresh: { id: string; runId?: string } = { id: 'q3' };
        assert.equal(ensureRunId(fresh, () => 'abc'), 'abc');
        assert.equal(ensureRunId(fresh, () => 'other'), 'abc', 'kept while the run lasts');
    });

    test('QI-2: rollback and reset', () => {
        const item = {
            id: 'q1', runId: 'r1', iterationSeq: 3, repeatIndex: 3,
            inFlightRepetition: { stage: 'main' as const, prevRepeatIndex: 2, prevIterationSeq: 2 },
        };
        rollbackInFlightRepetition(item);
        assert.deepEqual([item.repeatIndex, item.iterationSeq], [2, 2]);
        assert.equal(iterationKeyFor(item, 'main'), 'q1/r1/3', 'the re-send runs in the iteration that failed');
        const sent: { id: string; runId?: string; iterationSeq?: number } = { id: 'q1', runId: 'r1', iterationSeq: 4 };
        resetItemRunState(sent);
        assert.deepEqual([sent.runId, sent.iterationSeq], [undefined, 0], 'Send Now on a sent item: a new run');
    });
});
