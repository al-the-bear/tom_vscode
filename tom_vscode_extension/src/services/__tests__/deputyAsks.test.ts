/**
 * Asks of agents handed to a deputy (collab_execution 07_cex4, services/deputyAsks.ts) over fake ports and a fake
 * timer.
 *
 *   DASK-1 an ask of a queued process with a deputy set: the note now, handed over when the minutes are over — the
 *          judge into the quest keeper's lane, the coordinator to the quest master (a release lane: its release
 *          master), the quest keeper to its lane; who it was handed to is known
 *   DASK-2 not covered (no queued process), wait for me, an approval: nothing happens; answered first: nothing is handed
 *   DASK-3 a deputy that does not answer within its patience: its item withdrawn, the ask back with the user
 */

import test, { describe } from 'node:test';
import assert from 'node:assert/strict';

import { DeputyAsks, type DeputyAskPorts, type HandableAsk } from '../deputyAsks';
import type { ResolvedDeputySetting } from '../../utils/deputySetting';
import type { DeputyTarget } from '../../utils/processDeputy';

function fake(setting: ResolvedDeputySetting | undefined) {
    let clock = 0;
    const timers: Array<{ at: number; fn: () => void; off: boolean }> = [];
    const notes: Record<string, string | undefined> = {};
    const handed: Array<{ ask: string; target: DeputyTarget }> = [];
    const withdrawn: string[] = [];
    const ports: DeputyAskPorts = {
        setting: () => setting,
        handOver: async (ask, target) => { handed.push({ ask: ask.id, target }); return `d${handed.length}`; },
        withdraw: (id) => { withdrawn.push(id); return true; },
        note: (id, text) => { notes[id] = text; },
        patienceMinutes: () => 30,
        now: () => new Date(clock),
        setTimer: (ms, fn) => { const t = { at: clock + ms, fn, off: false }; timers.push(t); return () => { t.off = true; }; },
    };
    const advance = async (ms: number): Promise<void> => {
        clock += ms;
        for (const t of timers.filter((x) => !x.off && x.at <= clock)) { t.off = true; t.fn(); }
        await new Promise((r) => setTimeout(r, 0));
    };
    return { ports, notes, handed, withdrawn, advance };
}
const ask = (o: Partial<HandableAsk> = {}): HandableAsk => ({ id: 'a1', kind: 'question', run: 'r1', quest: 'q', title: 'Which?', data: {}, queueItemId: 'p1', ...o });

describe('asks handed to a deputy', () => {
    test('DASK-1: handed over when the minutes are over', async () => {
        for (const [who, run, expected] of [['judge', 'r1', 'quest-keeper'], ['coordinator', 'r1', 'quest-master'], ['coordinator', 'rel-app-1_2_0', 'rel-app-1_2_0'], ['questKeeper', 'r1', 'quest-keeper']] as const) {
            const f = fake({ who, afterMinutes: 15, source: 'run' });
            const d = new DeputyAsks(f.ports);
            d.opened(ask({ run }));
            assert.match(f.notes.a1 ?? '', /unless you answer/, `${who}: the note now`);
            await f.advance(14 * 60_000);
            assert.equal(f.handed.length, 0, `${who}: not before the minutes are over`);
            await f.advance(60_000);
            assert.deepEqual(f.handed.map((h) => [h.target.deputy, h.target.run]), [[who, expected]], `${who}: handed to ${expected}`);
            assert.deepEqual(d.handedTo('a1'), { quest: 'q', run: expected, deputy: who, item: 'd1', since: 15 * 60_000 });
            assert.match(f.notes.a1 ?? '', /you may still answer/);
            d.closed('a1');
            assert.equal(d.handedTo('a1'), undefined, 'answered: forgotten');
        }
    });

    test('DASK-2: nothing to hand', async () => {
        for (const setting of [undefined, { who: 'user' as const, afterMinutes: 0, source: 'default' as const }]) {
            const f = fake(setting);
            new DeputyAsks(f.ports).opened(ask());
            await f.advance(120 * 60_000);
            assert.deepEqual([f.handed.length, f.notes.a1], [0, undefined]);
        }
        const approval = fake({ who: 'judge', afterMinutes: 0, source: 'run' });
        new DeputyAsks(approval.ports).opened(ask({ kind: 'approval' }));
        await approval.advance(1);
        assert.equal(approval.handed.length, 0, 'an approval is never handed');
        const first = fake({ who: 'judge', afterMinutes: 5, source: 'run' });
        const d = new DeputyAsks(first.ports);
        d.opened(ask());
        d.closed('a1');
        await first.advance(10 * 60_000);
        assert.equal(first.handed.length, 0, 'you answered first');
    });

    test('DASK-3: patience', async () => {
        const f = fake({ who: 'coordinator', afterMinutes: 0, source: 'quest' });
        const d = new DeputyAsks(f.ports);
        d.opened(ask());
        await f.advance(0);
        assert.equal(f.handed.length, 1, 'at once');
        await f.advance(29 * 60_000);
        assert.deepEqual(d.tick(), []);
        await f.advance(60_000);
        assert.deepEqual(d.tick(), ['a1']);
        assert.deepEqual(f.withdrawn, ['d1']);
        assert.equal(d.handedTo('a1'), undefined);
        assert.match(f.notes.a1 ?? '', /did not answer: it waits for you/);
    });
});
