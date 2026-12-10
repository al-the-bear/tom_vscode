/**
 * Setting the quest's revisioning mode (collab_execution 06_cex1, services/revisioningModeService.ts), with the ports
 * stubbed.
 *
 *   REVMODESV-1 the refusals: no quest, no mode (the modes listed); nothing asked, nothing written
 *   REVMODESV-2 the change: confirmed, written, the unfitting work types listed in the confirmation and cleared by the
 *               mode-change hook; declined: nothing written
 *   REVMODESV-3 the same mode already written: no confirmation, `changed: false`; the default made explicit is asked
 */

import test, { describe } from 'node:test';
import assert from 'node:assert/strict';

import { setRevisioningMode, type RevisioningModePorts } from '../revisioningModeService';
import type { UnfittingWorkType } from '../../utils/workType';

const UNFIT: UnfittingWorkType = { level: 'run', run: 'chg1', category: 'todo', value: 'todo_flow', reason: 'runs in main only' } as UnfittingWorkType;

function ports(o: { quest?: string; written?: string; confirm?: boolean } = {}) {
    let written = o.written;
    const asked: Array<{ message: string; detail: string }> = [];
    const changed: string[] = [];
    const p: RevisioningModePorts = {
        windowQuest: () => o.quest ?? 'q1',
        readMode: () => written,
        writeMode: (_q, mode) => { written = mode; },
        confirm: async (message, detail) => { asked.push({ message, detail }); return o.confirm ?? true; },
        modeChanged: async (mode) => { changed.push(mode); return [UNFIT]; },
        unfitting: () => [UNFIT],
    };
    return { p, asked, changed, written: () => written };
}

describe('setRevisioningMode', () => {
    test('REVMODESV-1: the refusals', async () => {
        const none = ports({ quest: '' });
        assert.deepEqual(await setRevisioningMode(none.p, 'main'), { ok: false, code: 'noQuest', error: 'This window has no quest: the revisioning mode is the quest\'s.' });
        const bad = ports();
        const r = await setRevisioningMode(bad.p, 'featurebranch-strict');
        assert.equal(r.ok, false);
        assert.equal(!r.ok && r.code, 'invalidMode');
        assert.deepEqual(!r.ok && r.modes, ['main', 'releasebranch-strict', 'releasebranch-free']);
        assert.equal(bad.asked.length, 0);
        assert.equal(bad.written(), undefined);
    });

    test('REVMODESV-2: confirmed and written, the work types cleared; declined, nothing', async () => {
        const s = ports();
        const r = await setRevisioningMode(s.p, 'releasebranch-strict');
        assert.deepEqual(r, { ok: true, quest: 'q1', mode: 'releasebranch-strict', previous: 'main', changed: true, cleared: [UNFIT] });
        assert.equal(s.written(), 'releasebranch-strict');
        assert.deepEqual(s.changed, ['releasebranch-strict']);
        assert.equal(s.asked[0].message, 'Set the revisioning mode of quest q1 from main to releasebranch-strict?');
        assert.match(s.asked[0].detail, /release branch release\/<version>/);
        assert.match(s.asked[0].detail, /run chg1: todo todo_flow — runs in main only/);
        const no = ports({ written: 'main', confirm: false });
        const d = await setRevisioningMode(no.p, 'releasebranch-free');
        assert.equal(!d.ok && d.code, 'declined');
        assert.equal(no.written(), 'main');
        assert.deepEqual(no.changed, []);
    });

    test('REVMODESV-3: the same mode', async () => {
        const same = ports({ written: 'releasebranch-free' });
        assert.deepEqual(await setRevisioningMode(same.p, ' releasebranch-free '), { ok: true, quest: 'q1', mode: 'releasebranch-free', previous: 'releasebranch-free', changed: false, cleared: [] });
        assert.equal(same.asked.length, 0);
        // The default written explicitly is a change of the file: asked, nothing to clear.
        const explicit = ports();
        const r = await setRevisioningMode(explicit.p, 'main');
        assert.deepEqual(r, { ok: true, quest: 'q1', mode: 'main', previous: 'main', changed: false, cleared: [] });
        assert.equal(explicit.asked.length, 1);
        assert.equal(explicit.written(), 'main');
        assert.deepEqual(explicit.changed, []);
    });
});
