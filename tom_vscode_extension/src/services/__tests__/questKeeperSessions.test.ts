/**
 * The quest keeper's informed session and its conversation kind (keeperkind1), over real session files in a scratch
 * folder: services/questKeeper.ts with the live clear (directSessionHistory `clearSessionConversation`), the queue's
 * transport check (`sessionTransportMismatch`) and the keeper's enqueue guard (services/questKeeperAttention.ts).
 *
 *   QKS-1 a compaction on an Agent SDK-kept keeper whose folder holds stale history files of an earlier conversation:
 *         the summary clears both kinds, the re-seed is queued (not refused as a direct-API conversation), its finish
 *         ends the compaction
 *   QKS-3 (qmsession1) the quest master's normal session does not wait while the keeper compacts (or before its
 *         read-in); a session based on the keeper (planning) still does
 *   QKS-2 a refused keeper item (a genuine mismatch): the error still reaches the keeper, a Needs-attention entry names
 *         the session and the reason, once per kind and reason (the heartbeat retries it)
 */

import test, { after, describe } from 'node:test';
import assert from 'node:assert/strict';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';

import { KEEPER_SESSION, QuestKeeper, emptyKeeperState, type KeeperPort, type KeeperState, type ReadInSources } from '../questKeeper';
import { clearSessionConversation, hasSessionHistory, sessionHistoryFolder, sessionTransportMismatch } from '../directSessionHistory';
import { readSession, sessionFilePath } from '../agentSdkSessionStore';
import { guardKeeperEnqueue } from '../questKeeperAttention';
import type { KeeperItemKind } from '../../utils/keeperItems';

const SANDBOX = fs.mkdtempSync(path.join(os.tmpdir(), 'keeper-sessions-'));
after(() => fs.rmSync(SANDBOX, { recursive: true, force: true }));

const SDK_PROFILE = { id: 'opus-5-5-agent-sdk-mm', continuity: 'sdk' as const };
const SOURCES: ReadInSources = { quest: 'q1', compactTrail: 't', overview: 'o', progress: 'p', notes: [], openTodos: [], archivedTodos: [], resourceDocs: [] };

/** A keeper over the real session files of `root`; the queue refuses a keeper item its profile cannot continue. */
function harness(root: string, attention: Array<{ title: string; text: string }>) {
    let seq = 0;
    let state: KeeperState = emptyKeeperState();
    const queued: Array<{ id: string; status: string; keeperKind: KeeperItemKind; answerText?: string }> = [];
    const enqueue = async (_text: string, kind: KeeperItemKind): Promise<{ id: string }> => {
        // As the queue does (promptQueueManager: a session its profile cannot continue is refused).
        const mismatch = sessionTransportMismatch(root, KEEPER_SESSION, SDK_PROFILE);
        if (mismatch) { throw new Error(mismatch); }
        const id = `k${++seq}`;
        queued.push({ id, status: 'pending', keeperKind: kind });
        return { id };
    };
    const port: KeeperPort = {
        quest: () => 'q1',
        readState: () => JSON.parse(JSON.stringify(state)) as KeeperState,
        writeState: (s) => { state = JSON.parse(JSON.stringify(s)) as KeeperState; },
        sessionBase: (name) => (name === KEEPER_SESSION ? {} : undefined),
        ensureKeeperSession: () => undefined,
        clearKeeperConversation: () => { clearSessionConversation(root, KEEPER_SESSION); },
        items: () => queued.map((i) => ({ ...i })),
        enqueueKeeperItem: guardKeeperEnqueue(enqueue, { quest: 'q1', session: KEEPER_SESSION, attention: (title, text) => attention.push({ title, text }) }),
        readInSources: () => SOURCES,
        kick: () => undefined,
        now: () => new Date('2027-01-01T09:00:00Z'),
        log: () => undefined,
    };
    return { port, queued, state: () => state, setState: (s: KeeperState) => { state = s; } };
}

/** The keeper's session record and, when `stale`, history files of 2026-12-28 in its folder. */
function keeperSession(root: string, record: Record<string, unknown>, stale: boolean): string {
    fs.mkdirSync(path.dirname(sessionFilePath(root, KEEPER_SESSION)), { recursive: true });
    fs.writeFileSync(sessionFilePath(root, KEEPER_SESSION), JSON.stringify(record));
    const folder = sessionHistoryFolder(root, KEEPER_SESSION);
    if (stale) {
        fs.mkdirSync(folder, { recursive: true });
        const when = new Date('2026-12-28T11:09:00Z');
        for (const f of ['rawTurns.json', 'compaction_rounds.json']) { fs.writeFileSync(path.join(folder, f), '[["earlier"]]'); fs.utimesSync(path.join(folder, f), when, when); }
    }
    return folder;
}

describe('the quest keeper\'s conversation kind (keeperkind1)', () => {
    test('QKS-1: a compaction on an SDK-kept keeper with stale history files completes', async () => {
        const root = path.join(SANDBOX, 'k1');
        // The keeper ran with an SDK profile: its conversation is an SDK session; the folder has files of 28 Dec.
        const folder = keeperSession(root, { mode: 'continue', sessionId: 'S-keeper', createdAt: '2026-12-11T09:58:42.413Z', updatedAt: '2026-12-31T20:00:43.270Z' }, true);
        const attention: Array<{ title: string; text: string }> = [];
        const h = harness(root, attention);
        const k = new QuestKeeper(h.port);
        // A compaction summary item that was sent and answered.
        h.queued.push({ id: 'c1', status: 'sent', keeperKind: 'compaction', answerText: '## Summary\n\nWhat the keeper knows.' });
        h.setState({ summaries: [], compaction: { itemId: 'c1', stage: 'summarise', after: 'h0' } });
        await k.itemFinished({ id: 'c1', status: 'sent', keeperKind: 'compaction', answerText: '## Summary\n\nWhat the keeper knows.' }, { kind: 'done' });
        assert.equal(readSession(root, KEEPER_SESSION)?.sessionId, undefined, 'the SDK conversation cleared');
        assert.equal(hasSessionHistory(folder), false, 'and the history files, kept aside');
        assert.ok(fs.readdirSync(path.join(folder, 'cleared')).length === 1, 'in cleared/');
        const reseed = h.queued.find((i) => i.keeperKind === 'reseed');
        assert.ok(reseed, 'the re-seed is queued, not refused as a direct-API conversation');
        assert.equal(h.state().compaction?.stage, 'reseed');
        assert.deepEqual(attention, [], 'nothing for the user');
        reseed!.status = 'sent';
        await k.itemFinished({ id: reseed!.id, status: 'sent', keeperKind: 'reseed', answerText: 'Read.' }, { kind: 'done' });
        assert.equal(h.state().compaction, undefined, 'the compaction ended');
        assert.equal(h.state().summaries.at(-1)?.text, 'What the keeper knows.');
    });

    test('QKS-2: a refused keeper item leaves one Needs-attention entry', async () => {
        const root = path.join(SANDBOX, 'k2');
        // A genuine direct conversation in the keeper's session: an SDK profile cannot continue it.
        keeperSession(root, { mode: 'continue', conversation: 'history', updatedAt: '2026-12-01T00:00:00Z' }, true);
        const attention: Array<{ title: string; text: string }> = [];
        const h = harness(root, attention);
        await assert.rejects(h.port.enqueueKeeperItem('re-seed', 'reseed'), /our own history files/, 'the keeper still gets the error');
        await assert.rejects(h.port.enqueueKeeperItem('re-seed', 'reseed'), /our own history files/);
        assert.equal(attention.length, 1, 'said once, not on every heartbeat');
        assert.match(attention[0].title, /the compaction of default@quest-keeper cannot go on/);
        assert.match(attention[0].text, /`default@quest-keeper`[\s\S]*profile "opus-5-5-agent-sdk-mm"/, 'the session and the reason');
        assert.match(attention[0].text, /Start the quest keeper fresh/);
    });
    test('QKS-3: the quest master does not wait for the keeper', () => {
        const root = path.join(SANDBOX, 'k3');
        keeperSession(root, { mode: 'continue', sessionId: 'S-keeper' }, false);
        const h = harness(root, []);
        const bases: Record<string, { basedOn?: string }> = { [KEEPER_SESSION]: {}, 'default@quest-master': {}, 'default@planning': { basedOn: KEEPER_SESSION } };
        h.port.sessionBase = (name) => bases[name];
        const k = new QuestKeeper(h.port);
        // The keeper informed and compacting.
        h.queued.push({ id: 'r1', status: 'sent', keeperKind: 'read-in' }, { id: 'c1', status: 'sending', keeperKind: 'compaction' });
        h.setState({ summaries: [], readIn: { itemId: 'r1', status: 'done', need: 'based item', queuedAt: '2027-01-01T08:00:00Z', doneAt: '2027-01-01T08:05:00Z' }, compaction: { itemId: 'c1', stage: 'summarise', after: 'h0' } });
        assert.equal(k.waitReason('default@quest-master'), undefined, 'a quest-master item is sent');
        assert.match(k.waitReason('default@planning') ?? '', /compaction of default@quest-keeper/, 'planning, based on the keeper, waits');
        // Before the keeper's read-in, too.
        h.setState({ summaries: [] });
        assert.equal(k.waitReason('default@quest-master'), undefined);
    });
});
