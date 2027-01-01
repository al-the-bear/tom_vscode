/**
 * `tomAi_readyForReload` (reloadready1, tools/ready-for-reload-tool.ts) with fake ports.
 *
 *   RFR-1 outside a round: `notRequested` at once, nothing recorded, nothing parked — it never pauses a prompt
 *   RFR-2 in a round: the call is recorded (it survives the reload) and blocks until the wait ends; a cancel answers
 *         `cancelled`
 *   RFR-3 after a restart: the call (run again for the restored ask) answers `reloaded` at once with the continuation
 *         and the note the prompt parked with
 *   RFR-4 registered: in the tool list, a User Interaction tool, always on (wherever the ask tools are), documented
 */

import test, { describe } from 'node:test';
import assert from 'node:assert/strict';
import * as fs from 'fs';
import * as path from 'path';

import { withTiming } from './_timing.js';
import { readyForReloadImpl, READY_FOR_RELOAD_TOOL, type ReadyForReloadPorts, type ReadyForReloadSituation } from '../ready-for-reload-tool';
import { ALWAYS_ON_TOOLS } from '../../utils/roleTypes';
import { CATEGORY_MAP } from '../../utils/toolCategories';

function ports(situation: ReadyForReloadSituation, itemId: string | null = 'item-1') {
    const log: string[] = [];
    let end: ((v: 'reloaded' | 'cancelled') => void) | undefined;
    const p: ReadyForReloadPorts = {
        queueItemId: () => itemId ?? undefined,
        situation: () => situation,
        park: (id, note) => { log.push(`park ${id}: ${note}`); return new Promise((resolve) => { end = resolve; }); },
        recorded: async (input, fn) => { log.push(`recorded ${JSON.stringify(input)}`); return fn(); },
    };
    return { p, log, end: (v: 'reloaded' | 'cancelled') => end?.(v) };
}

describe('tomAi_readyForReload', () => {
    test('RFR-1: outside a round', async () => {
        const x = ports({ kind: 'none' });
        const answer = JSON.parse(await withTiming('tomAi_readyForReload:notRequested', () => readyForReloadImpl({ note: 'just checking' }, x.p)));
        assert.equal(answer.notRequested, true);
        assert.match(answer.message, /No reload round is on/);
        assert.deepEqual(x.log, [], 'nothing recorded or parked');
        const chat = ports({ kind: 'round' }, null);
        assert.equal(JSON.parse(await readyForReloadImpl({}, chat.p)).notRequested, true, 'no prompt to park: nothing blocks');
    });

    test('RFR-2: in a round it is recorded and blocks', async () => {
        const x = ports({ kind: 'round' });
        let answered = '';
        const call = readyForReloadImpl({ note: 'editing the handler; next: the tests' }, x.p).then((a) => { answered = a; return a; });
        await new Promise((r) => setImmediate(r));
        assert.equal(answered, '', 'it blocks');
        assert.deepEqual(x.log, ['recorded {"note":"editing the handler; next: the tests"}', 'park item-1: editing the handler; next: the tests']);
        x.end('cancelled');
        const a = JSON.parse(await call);
        assert.equal(a.outcome, 'cancelled');
        assert.match(a.message, /No reload: the user cancelled/);
    });

    test('RFR-3: after a restart it answers the continuation', async () => {
        const x = ports({ kind: 'reloaded', note: 'editing the handler; next: the tests' });
        const a = JSON.parse(await withTiming('tomAi_readyForReload:typical', () => readyForReloadImpl({ note: 'editing the handler; next: the tests' }, x.p)));
        assert.equal(a.outcome, 'reloaded');
        assert.match(a.message, /^The window was reloaded; continue where you left off\./);
        assert.match(a.message, /Your note before the reload: editing the handler; next: the tests/);
        assert.deepEqual(x.log, [], 'nothing parks again');
    });

    test('RFR-4: registered and documented', () => {
        assert.equal(READY_FOR_RELOAD_TOOL.name, 'tomAi_readyForReload');
        assert.ok(ALWAYS_ON_TOOLS.includes('tomAi_readyForReload'), 'wherever the ask tools are');
        assert.ok(CATEGORY_MAP['User Interaction'].includes('tomAi_readyForReload'));
        const doc = fs.readFileSync(path.resolve(__dirname, '..', '..', '..', 'doc', 'llm_tools.md'), 'utf8');
        assert.match(doc, /### `tomAi_readyForReload`/);
        assert.ok(READY_FOR_RELOAD_TOOL.description.length <= 1250);
    });
});
