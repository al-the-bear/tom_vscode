/**
 * The barrier participant files (src/services/queueBarriers.ts, vscimpb188; barrierheal1) in a sandbox folder.
 *
 *   QB-1 every removal is logged with its reason: `removed` / `error` / `sync` by the holder, `stale` for a file of
 *        a window that is not open any more once it is older than BARRIER_STALE_MS, `released-old` for a lane that
 *        went on longer than BARRIER_RELEASED_KEEP_MS ago; a file that is not there logs nothing
 *   QB-2 the pruning (the reload's old window ids): a not-reached file of a window that is not open is left out of
 *        the verdict at once — it never holds a rendezvous — and removed once stale; a young one is kept on disk
 */

import test, { after, describe } from 'node:test';
import assert from 'node:assert/strict';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';

import {
    BARRIER_RELEASED_KEEP_MS, BARRIER_STALE_MS, configureQueueBarriers, readBarrierParticipants, removeBarrierParticipant,
    setBarrierRemovalLog, writeBarrierParticipant,
} from '../queueBarriers.js';
import { barrierVerdict, type BarrierParticipant } from '../../utils/queueControlItems.js';

const DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'queue-barriers-'));
configureQueueBarriers(DIR);
const logged: string[] = [];
setBarrierRemovalLog((m) => logged.push(m));

after(() => {
    setBarrierRemovalLog(undefined);
    configureQueueBarriers(undefined);
    fs.rmSync(DIR, { recursive: true, force: true });
});

const lane = (windowId: string, itemId: string, extra: Partial<BarrierParticipant> = {}): BarrierParticipant => ({ windowId, quest: 'q', run: itemId, itemId, reached: false, ...extra });
/** Make a file look `ms` old (its mtime). */
function age(name: string, p: BarrierParticipant, ms: number): void {
    const t = new Date(Date.now() - ms);
    fs.utimesSync(path.join(DIR, 'barriers', name, `${p.windowId}~${p.itemId}.json`), t, t);
}

describe('the barrier participant files', () => {
    test('QB-1: every removal logged with its reason', () => {
        logged.length = 0;
        writeBarrierParticipant('b1', lane('w1', 'i1'));
        removeBarrierParticipant('b1', 'w1', 'i1', 'removed');
        removeBarrierParticipant('b1', 'w1', 'i1', 'removed');
        assert.deepEqual(logged, ['Barrier b1: file w1~i1.json removed (removed)'], 'a file that is not there logs nothing');
        const stale = lane('w-old', 'i2');
        const released = lane('w1', 'i3', { reached: true, releasedAt: new Date(Date.now() - BARRIER_RELEASED_KEEP_MS - 60_000).toISOString() });
        writeBarrierParticipant('b1', stale);
        writeBarrierParticipant('b1', released);
        age('b1', stale, BARRIER_STALE_MS + 60_000);
        assert.deepEqual(readBarrierParticipants('b1', new Set(['w1'])), []);
        assert.deepEqual(logged.slice(1).sort(), ['Barrier b1: file w-old~i2.json removed (stale)', 'Barrier b1: file w1~i3.json removed (released-old)']);
    });

    test('QB-2: an old window id never holds a rendezvous', () => {
        const me = lane('w-new', 'a', { reached: true, reachedAt: new Date().toISOString() });
        writeBarrierParticipant('b2', me);
        // The reload's old id: its not-reached file is young, so it stays on disk, but the verdict leaves it out.
        writeBarrierParticipant('b2', lane('w-old', 'a'));
        const alive = new Set(['w-new']);
        const read = readBarrierParticipants('b2', alive);
        assert.equal(read.length, 2, 'young: kept on disk');
        assert.deepEqual(barrierVerdict(read, me, undefined, alive), { release: true, reached: 1, total: 1 }, 'left out of the verdict at once');
        age('b2', lane('w-old', 'a'), BARRIER_STALE_MS + 1_000);
        assert.deepEqual(readBarrierParticipants('b2', alive).map((p) => p.windowId), ['w-new'], 'stale: removed');
    });
});
