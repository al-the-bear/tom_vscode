/**
 * The quest keeper's informed session (services/questKeeper.ts; collab_execution 02_cex4), over a fake port.
 *
 *   QK-1 creation on first need: an item based on the informed session (directly or through another session)
 *        queues the read-in and waits; the session itself and unrelated sessions never wait
 *   QK-2 the read-in queued once: asked again while it is queued or done, nothing more; its answer's summary kept;
 *        a failed read-in reported, a retry that succeeds recorded
 *   QK-3 the waits: the read-in, the what-changed prompts still to run, a running compaction, a failed compaction
 *        step; each says which
 *   QK-4 Inform now: queues the read-in (creating the session when missing); not while one is open; again later
 *   QK-5 compaction: after a heartbeat and a what-changed prompt; the summary kept (at most three), the
 *        conversation forgotten, the re-seed queued with the summaries; ended by the re-seed; one at a time
 *   QK-6 the prompts, the summary, the base chain and the view SESSIONS shows
 *   QK-7 the read-in's state follows the queue: recorded `queued` while its item was sent (its finish missed), it is
 *        done (with its summary) and nothing waits; its item in error: failed; its item gone: forgotten, a new
 *        read-in queued on the next need; while its item is pending it still waits
 *   QUKE-8 Start the quest keeper fresh (keepersize1): the conversation forgotten, the read-in and a running
 *        compaction dropped, a new read-in queued (not a second one while one is queued)
 *   QUKE-9 (keepercompact1) the compaction follows the queue: its item gone, it is dropped and nothing waits (the next
 *        heartbeat starts a new one); its summary item sent unrecorded, the summary is added, the conversation
 *        cleared and the re-seed queued (once); its re-seed sent unrecorded, it ends; its item open, it still waits;
 *        its item in error, the retry wording stays
 */

import test, { describe } from 'node:test';
import assert from 'node:assert/strict';

import {
    KEEPER_SESSION, KEPT_SUMMARIES, QuestKeeper, basedOnKeeper, emptyKeeperState, extractSummary, keeperView, readInPrompt, reseedPrompt,
    type KeeperPort, type KeeperQueueItem, type KeeperState, type ReadInSources,
} from '../questKeeper.js';
import type { KeeperItemKind } from '../../utils/keeperItems.js';

interface Fake extends KeeperPort {
    state: KeeperState;
    queued: Array<KeeperQueueItem & { text: string }>;
    sessions: Map<string, { basedOn?: string }>;
    cleared: number;
    kicks: number;
}

const SOURCES: ReadInSources = {
    quest: 'q1',
    compactTrail: '_ai/quests/q1/history/trail.mbp.md',
    overview: '_ai/quests/q1/overview.q1.md',
    progress: '_ai/quests/q1/progress.q1.md',
    notes: ['_ai/quests/q1/notes/quest-notes.md'],
    openTodos: [{ id: 'a1_x-one', title: 'One', status: 'not-started' }],
    archivedTodos: [{ id: 'a0_x-zero', title: 'Zero', archived: '2026-12-01' }],
    resourceDocs: ['tom_ai/core/tom_core_kernel/README.md'],
};

function fake(): Fake {
    let seq = 0;
    const f: Fake = {
        state: emptyKeeperState(),
        queued: [],
        sessions: new Map<string, { basedOn?: string }>([
            [KEEPER_SESSION, {}],
            ['default@planning', { basedOn: KEEPER_SESSION }],
            ['review-1', { basedOn: 'default@planning' }],
            ['default@default', {}],
        ]),
        cleared: 0,
        kicks: 0,
        quest: () => 'q1',
        readState: () => JSON.parse(JSON.stringify(f.state)) as KeeperState,
        writeState: (s) => { f.state = JSON.parse(JSON.stringify(s)) as KeeperState; },
        sessionBase: (name) => f.sessions.get(name),
        ensureKeeperSession: () => { if (!f.sessions.has(KEEPER_SESSION)) { f.sessions.set(KEEPER_SESSION, {}); } },
        clearKeeperConversation: () => { f.cleared++; },
        items: () => f.queued.map(({ text: _t, ...i }) => i),
        enqueueKeeperItem: async (text: string, kind: KeeperItemKind) => {
            const id = `k${++seq}`;
            f.queued.push({ id, status: 'pending', keeperKind: kind, text });
            return { id };
        },
        readInSources: () => SOURCES,
        kick: () => { f.kicks++; },
        now: () => new Date('2026-12-08T12:00:00Z'),
        log: () => undefined,
    };
    return f;
}

const settle = (): Promise<void> => new Promise((r) => setImmediate(r));
const ofKind = (f: Fake, kind: KeeperItemKind) => f.queued.filter((i) => i.keeperKind === kind);
/** The keeper's item `id` finished with `answer`. */
async function finish(k: QuestKeeper, f: Fake, id: string, answer = '', outcome: { kind: 'done' } | { kind: 'error'; message: string } = { kind: 'done' }): Promise<void> {
    const item = f.queued.find((i) => i.id === id)!;
    item.status = outcome.kind === 'done' ? 'sent' : 'error';
    item.answerText = answer;
    await k.itemFinished(item, outcome);
}

describe('the informed session', () => {
    test('QUKE-1: creation on first need', async () => {
        const f = fake();
        const k = new QuestKeeper(f);
        assert.equal(k.waitReason(KEEPER_SESSION), undefined, 'the informed session itself does not wait');
        assert.equal(k.waitReason('default@default'), undefined, 'an unrelated session does not wait');
        assert.equal(k.waitReason(undefined), undefined);
        assert.equal(ofKind(f, 'read-in').length, 0, 'nothing read in before a need');
        assert.match(k.waitReason('default@planning')!, /waits for the read-in of default@quest-keeper \(queued now\)/);
        await settle();
        assert.equal(ofKind(f, 'read-in').length, 1, 'the first need queues the read-in');
        assert.deepEqual([f.state.readIn?.status, f.state.readIn?.need], ['queued', 'based item']);
        assert.match(k.waitReason('review-1')!, /^waits for the read-in of default@quest-keeper$/, 'based through another session');
        await settle();
        assert.equal(ofKind(f, 'read-in').length, 1, 'once');
    });

    test('QUKE-2: the read-in queued once', async () => {
        const f = fake();
        const k = new QuestKeeper(f);
        const first = await k.ensureInformed('planning');
        assert.equal(first.queued, true);
        assert.match(f.queued[0].text, /This is your read-in/);
        assert.deepEqual(await k.ensureInformed('release'), { queued: false }, 'queued already');
        await finish(k, f, first.readInId!, 'I read it all.\n\n## Summary\n\nThree todos open; one decision.');
        assert.equal(f.state.readIn?.status, 'done');
        assert.equal(f.state.readInSummary?.text, 'Three todos open; one decision.');
        assert.equal(k.isInformed(), true);
        assert.deepEqual(await k.ensureInformed('heartbeat'), { queued: false }, 'done already');
        assert.equal(ofKind(f, 'read-in').length, 1);
        assert.ok(f.kicks > 0, 'the queue is asked to send what waited');

        const g = fake();
        const kg = new QuestKeeper(g);
        const r = await kg.ensureInformed('judge');
        await finish(kg, g, r.readInId!, '', { kind: 'error', message: 'overloaded' });
        assert.deepEqual([g.state.readIn?.status, g.state.readIn?.error], ['failed', 'overloaded']);
        assert.deepEqual(await kg.ensureInformed('review'), { queued: false }, 'its item is still there to retry');
        // The retry of the same item succeeds.
        g.queued[0].status = 'sending';
        await finish(kg, g, r.readInId!, '## Summary\nok');
        assert.equal(g.state.readIn?.status, 'done');
        assert.equal(g.state.readIn?.error, undefined);
    });

    test('QUKE-3: the waits', async () => {
        const f = fake();
        const k = new QuestKeeper(f);
        const r = await k.ensureInformed('planning');
        assert.match(k.waitReason('default@planning')!, /read-in/);
        await finish(k, f, r.readInId!, '## Summary\nx');
        assert.equal(k.waitReason('default@planning'), undefined, 'informed: it goes');
        await f.enqueueKeeperItem('what changed: a1 completed', 'what-changed');
        await f.enqueueKeeperItem('what changed: a2 completed', 'what-changed');
        assert.equal(k.waitReason('default@planning'), 'waits for 2 what-changed prompts of default@quest-keeper');
        const [w1, w2] = ofKind(f, 'what-changed');
        await finish(k, f, w1.id);
        assert.equal(k.waitReason('default@planning'), 'waits for 1 what-changed prompt of default@quest-keeper');
        await finish(k, f, w2.id);
        assert.equal(k.waitReason('default@planning'), 'waits for the compaction of default@quest-keeper', 'the compaction after them');
        const summarise = ofKind(f, 'compaction')[0];
        summarise.status = 'error';
        assert.match(k.waitReason('default@planning')!, /its summary item k\d+ failed; retry it in the quest-keeper lane/);

        const g = fake();
        const kg = new QuestKeeper(g);
        const rg = await kg.ensureInformed('planning');
        await finish(kg, g, rg.readInId!, '', { kind: 'error', message: 'no API key' });
        assert.match(kg.waitReason('default@planning')!, /it failed \(no API key\); retry it in the quest-keeper lane/);
    });

    test('QUKE-4: Inform now', async () => {
        const f = fake();
        f.sessions.delete(KEEPER_SESSION);
        const k = new QuestKeeper(f);
        const now = await k.informNow();
        assert.equal(now.queued, true);
        assert.ok(f.sessions.has(KEEPER_SESSION), 'the session is made when missing');
        assert.equal(f.state.readIn?.need, 'inform now');
        const again = await k.informNow();
        assert.equal(again.queued, false);
        assert.match(again.reason!, /queued already/);
        await finish(k, f, now.readInId!, '## Summary\nfirst');
        const later = await k.informNow();
        assert.equal(later.queued, true, 'informed: Inform now reads in again');
        assert.match(k.waitReason('default@planning')!, /read-in/, 'based items wait for it too');
        await finish(k, f, later.readInId!, '## Summary\nsecond');
        assert.equal(f.state.readInSummary?.text, 'second');
    });

    test('QUKE-5: compaction', async () => {
        const f = fake();
        const k = new QuestKeeper(f);
        await finish(k, f, (await k.ensureInformed('planning')).readInId!, '## Summary\nread in');
        for (let n = 1; n <= KEPT_SUMMARIES + 1; n++) {
            const { id } = await f.enqueueKeeperItem(`heartbeat ${n}`, n % 2 ? 'heartbeat' : 'what-changed');
            await finish(k, f, id);
            const summarise = ofKind(f, 'compaction').at(-1)!;
            assert.equal(f.state.compaction?.itemId, summarise.id, `compaction ${n} queued`);
            assert.match(summarise.text, n % 2 ? /after a heartbeat/ : /after a what-changed prompt/);
            // A second trigger while it runs starts none.
            const { id: extra } = await f.enqueueKeeperItem('heartbeat again', 'heartbeat');
            await finish(k, f, extra);
            assert.equal(ofKind(f, 'compaction').length, n, 'one compaction at a time');
            await finish(k, f, summarise.id, `## Summary\nstate ${n}`);
            assert.equal(f.cleared, n, 'the conversation is forgotten');
            const reseed = ofKind(f, 'reseed').at(-1)!;
            assert.equal(f.state.compaction?.stage, 'reseed');
            assert.match(reseed.text, /read in/, 'the read-in summary');
            assert.match(reseed.text, new RegExp(`state ${n}`), 'the new summary');
            await finish(k, f, reseed.id, 'Taken in.');
            assert.equal(f.state.compaction, undefined, 'ended by the re-seed');
        }
        assert.deepEqual(f.state.summaries.map((s) => s.text), ['state 2', 'state 3', 'state 4'], `the last ${KEPT_SUMMARIES} kept`);
        assert.equal(f.state.readInSummary?.text, 'read in', 'the read-in summary stays');
        const { id: failedBeat } = await f.enqueueKeeperItem('heartbeat', 'heartbeat');
        await finish(k, f, failedBeat, '', { kind: 'error', message: 'x' });
        assert.equal(f.state.compaction, undefined, 'a failed heartbeat starts none');
    });

    test('QUKE-6: prompts, summary, base chain, view', () => {
        const text = readInPrompt(SOURCES);
        for (const part of ['trail.mbp.md', 'overview.q1.md', 'progress.q1.md', 'quest-notes.md', '`a1_x-one` (not-started) — One',
            '`a0_x-zero` (archived 2026-12-01) — Zero', 'tom_core_kernel/README.md', '## Summary']) {
            assert.ok(text.includes(part), part);
        }
        assert.match(readInPrompt({ ...SOURCES, openTodos: [], archivedTodos: [], resourceDocs: [] }), /- none named/);
        assert.equal(extractSummary('a\n## Summary\nold\n## Summary\n new \n'), 'new', 'the last summary section');
        assert.equal(extractSummary('just text'), 'just text');
        assert.equal(extractSummary(undefined), '');
        const loop = new Map([['a', { basedOn: 'b' }], ['b', { basedOn: 'a' }]]);
        assert.equal(basedOnKeeper('a', (n) => loop.get(n)), false, 'a cycle ends');
        const state: KeeperState = { summaries: [], readInSummary: { at: 't', kind: 'read-in', text: 'R' } };
        assert.match(reseedPrompt('q1', state), /### Read-in summary \(t\)\n\nR/);
        assert.deepEqual(keeperView(emptyKeeperState(), []), { state: 'not read in', summaries: 0, readInOpen: false });
        assert.equal(keeperView({ summaries: [], readIn: { itemId: 'k1', status: 'queued', need: 'planning', queuedAt: 't' } }, [{ id: 'k1', status: 'pending', keeperKind: 'read-in' }]).readInOpen, true);
        const informed = keeperView({ ...state, readIn: { itemId: 'k1', status: 'done', need: 'planning', queuedAt: 't' } }, []);
        assert.deepEqual([informed.state, informed.summary], ['informed', 'R']);
        assert.equal(keeperView({ ...state, readIn: { itemId: 'k1', status: 'done', need: 'planning', queuedAt: 't' }, compaction: { itemId: 'k2', stage: 'summarise', after: 'k0' } }, []).state, 'compacting');
        assert.equal(keeperView({ summaries: [], readIn: { itemId: 'k1', status: 'failed', need: 'planning', queuedAt: 't' } }, []).state, 'read-in failed');
    });

    test('QUKE-7: the read-in follows the queue', async () => {
        // Its item was sent, but the finish was never recorded (a reload while it ran): done, nothing waits.
        const f = fake();
        const k = new QuestKeeper(f);
        const r = await k.ensureInformed('heartbeat');
        assert.match(k.waitReason('default@planning')!, /^waits for the read-in of default@quest-keeper$/, 'pending: it waits');
        const item = f.queued.find((i) => i.id === r.readInId)!;
        item.status = 'sent';
        item.answerText = 'Read.\n\n## Summary\n\nAll read.';
        assert.equal(k.waitReason('default@planning'), undefined, 'sent: nothing waits any more');
        assert.equal(f.state.readIn?.status, 'done');
        assert.equal(f.state.readInSummary?.text, 'All read.');
        assert.equal(k.isInformed(), true);
        assert.equal(ofKind(f, 'read-in').length, 1, 'no second read-in');

        // Its item is in error: failed, said so.
        const g = fake();
        const kg = new QuestKeeper(g);
        const rg = await kg.ensureInformed('heartbeat');
        g.queued.find((i) => i.id === rg.readInId)!.status = 'error';
        assert.match(kg.waitReason('default@planning')!, /it failed \(the read-in item is in error\); retry it in the quest-keeper lane/);
        assert.equal(g.state.readIn?.status, 'failed');

        // Its item is gone from the queue: forgotten, a new read-in queued on the next need.
        const h = fake();
        const kh = new QuestKeeper(h);
        const rh = await kh.ensureInformed('heartbeat');
        h.queued = h.queued.filter((i) => i.id !== rh.readInId);
        assert.match(kh.waitReason('default@planning')!, /queued now/);
        await settle();
        assert.equal(ofKind(h, 'read-in').length, 1, 'a new read-in');
        assert.notEqual(h.state.readIn?.itemId, rh.readInId);
        assert.equal(h.state.readIn?.status, 'queued');
    });

    test('QUKE-9: the compaction follows the queue', async () => {
        /** A keeper informed and compacting after a heartbeat; answers its summary item. */
        const compacting = async (): Promise<{ f: Fake; k: QuestKeeper; summarise: KeeperQueueItem & { text: string } }> => {
            const f = fake();
            const k = new QuestKeeper(f);
            await finish(k, f, (await k.ensureInformed('planning')).readInId!, '## Summary\nread in');
            const { id } = await f.enqueueKeeperItem('heartbeat', 'heartbeat');
            await finish(k, f, id);
            const summarise = ofKind(f, 'compaction')[0];
            assert.equal(f.state.compaction?.itemId, summarise.id);
            return { f, k, summarise };
        };

        // Its item gone from the queue (the lane cleaned up): dropped, nothing waits, the next heartbeat starts one.
        {
            const { f, k, summarise } = await compacting();
            assert.equal(k.waitReason('default@planning'), 'waits for the compaction of default@quest-keeper', 'open: it waits');
            f.queued = f.queued.filter((i) => i.id !== summarise.id);
            assert.equal(k.waitReason('default@planning'), undefined, 'gone: nothing waits');
            assert.equal('compaction' in f.state, false, 'the marker is dropped');
            const { id } = await f.enqueueKeeperItem('heartbeat 2', 'heartbeat');
            await finish(k, f, id);
            assert.equal(ofKind(f, 'compaction').length, 1, 'a new compaction');
            assert.equal(f.state.compaction?.itemId, ofKind(f, 'compaction')[0].id);
            // A stale marker is dropped before a heartbeat decides, too.
            f.queued = f.queued.filter((i) => i.keeperKind !== 'compaction');
            const { id: beat3 } = await f.enqueueKeeperItem('heartbeat 3', 'heartbeat');
            await finish(k, f, beat3);
            assert.equal(ofKind(f, 'compaction').length, 1, 'the stale one did not stop it');
            assert.equal(f.state.compaction?.itemId, ofKind(f, 'compaction')[0].id);
        }

        // Its summary item sent, its finish not recorded: carried on — summary, conversation cleared, re-seed queued.
        {
            const { f, k, summarise } = await compacting();
            summarise.status = 'sent';
            summarise.answerText = 'Done.\n\n## Summary\n\nstate after';
            assert.equal(k.waitReason('default@planning'), 'waits for the compaction of default@quest-keeper', 'until the re-seed is queued');
            assert.equal(k.waitReason('default@planning'), 'waits for the compaction of default@quest-keeper', 'asked again meanwhile');
            await settle();
            assert.equal(f.cleared, 1, 'the conversation is cleared');
            assert.deepEqual(f.state.summaries.map((s) => s.text), ['state after'], 'its summary added');
            const reseeds = ofKind(f, 'reseed');
            assert.equal(reseeds.length, 1, 'one re-seed queued');
            assert.match(reseeds[0].text, /state after/);
            assert.deepEqual([f.state.compaction?.stage, f.state.compaction?.itemId], ['reseed', reseeds[0].id]);
            assert.equal(k.waitReason('default@planning'), 'waits for the compaction of default@quest-keeper', 'the re-seed is open: it waits');

            // Its re-seed sent unrecorded: the compaction ends, nothing waits.
            reseeds[0].status = 'sent';
            assert.equal(k.waitReason('default@planning'), undefined);
            assert.equal('compaction' in f.state, false, 'ended');
        }

        // Its item in error: unchanged, the retry wording stays.
        {
            const { f, k, summarise } = await compacting();
            summarise.status = 'error';
            assert.match(k.waitReason('default@planning')!, /its summary item k\d+ failed; retry it in the quest-keeper lane/);
            assert.equal(f.state.compaction?.itemId, summarise.id, 'the marker stays');
        }
    });

    test('QUKE-8: Start the quest keeper fresh', async () => {
        const f = fake();
        const k = new QuestKeeper(f);
        const first = await k.informNow();
        await finish(k, f, first.readInId!, '## Summary\ninformed');
        f.state.compaction = { itemId: 'k9', stage: 'summarise', after: 'x' } as never;
        const fresh = await k.startFresh();
        assert.equal(fresh.queued, true);
        assert.equal(f.cleared, 1, 'the conversation is forgotten');
        assert.equal(f.state.compaction, undefined, 'a running compaction is dropped');
        assert.equal(f.state.readIn?.need, 'fresh start');
        assert.equal(f.state.readIn?.itemId, fresh.readInId);
        assert.equal(k.isInformed(), false, 'not informed until the new read-in is done');
        const again = await k.startFresh();
        assert.equal(again.queued, false);
        assert.match(again.reason!, /queued already/);
        assert.equal(f.cleared, 2);
    });
});
