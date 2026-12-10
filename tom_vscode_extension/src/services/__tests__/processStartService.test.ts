/* eslint-disable @typescript-eslint/naming-convention -- todo refs and chat-variable names as keys */
/**
 * Starting a process on a todo (release_cycles 02b_rcy1c: services/processStartService.ts, tomAi_startProcess and
 * *Start process…*), against fake ports.
 *
 *   SP-1 a process with prompts: the entry at its first position, in the lane given, the declared variables written,
 *        `process-subject` preset with the lane's name; nothing else of the todo changes
 *   SP-2 a state-only process: the entry at its facet's `start`, with its history
 *   SP-3 the lane's default: the calling queue item's lane, else the window's
 *   SP-4 every refusal: unknownTodo, unknownProcess, processAlreadyStarted, laneRefused (`default`, a `rel-…` lane
 *        outside the release start), undeclaredVariable; nothing written
 *   SP-5 a pointer entry: its record is written, the answer names it
 *   SP-6 the flow of *Start process…*: the lane picked (the window's suggested, `default` and release lanes not
 *        offered), each declared variable asked ('' leaves it unset), started as the user; dismissed: nothing
 */

import test, { describe } from 'node:test';
import assert from 'node:assert/strict';

import { startProcess, startProcessFlow, type ProcessStartPorts, type StartProcessUi } from '../processStartService.js';
import { parseFlowYaml } from '../../utils/processFlowFacet.js';
import { EMPTY_PROCESS_STATE, type ProcessDefinition } from '../../utils/processDefinition.js';
import type { TodoProcessEntry } from '../../utils/todoReleaseModel.js';

const DESIGN: ProcessDefinition = {
    id: 'design', name: 'Design', summary: '', runParameters: ['process-subject', 'idea'],
    phases: [{ id: 'p1', name: 'P1', steps: [{ id: 'draft', name: 'Draft', prompt: 'Draft.' }] }],
};
const TRACKING = parseFlowYaml([
    'id: tracking', 'statuses:', '  - { id: filed, label: Filed }', '  - { id: delivered, label: Delivered, end: true }',
    'start: filed', 'transitions:', '  - { from: filed, to: delivered, by: [tool] }', 'endMapping: { delivered: completed }', '',
].join('\n')).facet!;

function ports(o: { callerLane?: string; windowLane?: string } = {}) {
    const todos: Record<string, { entries: TodoProcessEntry[]; ref?: string }> = {
        'q1/t1': { entries: [] },
        'q1/t2': { entries: [{ process: 'design', run: 'lane1', position: { levels: [] } }] },
        'q1/p1': { entries: [], ref: 'q2/r1' },
        'q2/r1': { entries: [{ process: 'tracking', status: 'filed' }] },
    };
    const writes: Array<{ quest: string; id: string; entries: TodoProcessEntry[] }> = [];
    const p: ProcessStartPorts = {
        windowQuest: () => 'q1',
        todo: (quest, id) => {
            const t = todos[`${quest}/${id}`];
            if (!t) { return undefined; }
            if (t.ref) { const [rq, rid] = t.ref.split('/'); return { quest: rq, id: rid, pointer: true, entries: todos[t.ref].entries }; }
            return { quest, id, pointer: false, entries: t.entries };
        },
        process: (id) => (id === 'design' ? { definition: DESIGN } : id === 'tracking' ? { facet: TRACKING } : undefined),
        firstPosition: (def) => [{ ...EMPTY_PROCESS_STATE, process: def.id, phase: 'p1', step: 'draft' }],
        callerLane: () => o.callerLane,
        windowLane: () => o.windowLane ?? 'default',
        write: (quest, id, entries) => { writes.push({ quest, id, entries }); },
        now: () => '2026-12-09T10:00:00+01:00',
    };
    return { p, writes };
}

describe('starting a process on a todo', () => {
    test('PRSTSE-1: a process with prompts', () => {
        const { p, writes } = ports();
        const r = startProcess(p, { todoId: 't1', process: 'design', run: 'chg1', variables: { idea: 'An idea' } }, 'agent');
        assert.equal(r.ok, true, JSON.stringify(r));
        assert.deepEqual(r.ok && [r.quest, r.todo, r.kind, r.run, r.position?.step, r.variables], ['q1', 't1', 'process', 'chg1', 'draft', { idea: 'An idea', 'process-subject': 'chg1' }]);
        assert.equal(writes.length, 1);
        const entry = writes[0].entries[0];
        assert.deepEqual([entry.process, entry.run, (entry.position as { levels: Array<{ step: string }> }).levels[0].step, entry.history?.[0].by], ['design', 'chg1', 'draft', 'agent']);
        const given = startProcess(ports().p, { todoId: 't1', process: 'design', run: 'chg1', variables: { 'process-subject': 'Named' } }, 'agent');
        assert.equal(given.ok && given.variables?.['process-subject'], 'Named', 'a subject given is kept');
    });

    test('PRSTSE-2: a state-only process at its facet\'s start', () => {
        const { p, writes } = ports();
        const r = startProcess(p, { todoId: 't1', process: 'tracking', run: 'chg1' }, 'user');
        assert.deepEqual(r.ok && [r.kind, r.status, r.position], ['flow', 'filed', undefined]);
        assert.deepEqual(writes[0].entries[0], { process: 'tracking', status: 'filed', history: [{ status: 'filed', at: '2026-12-09T10:00:00+01:00', by: 'user' }], run: 'chg1' });
    });

    test('PRSTSE-3: the lane\'s default', () => {
        const caller = startProcess(ports({ callerLane: 'from-item', windowLane: 'win' }).p, { todoId: 't1', process: 'design' }, 'agent');
        assert.equal(caller.ok && caller.run, 'from-item', 'the calling queue item\'s lane');
        const window = startProcess(ports({ windowLane: 'win' }).p, { todoId: 't1', process: 'design' }, 'agent');
        assert.equal(window.ok && window.run, 'win', 'else the window\'s');
    });

    test('PRSTSE-4: every refusal', () => {
        const { p, writes } = ports({ windowLane: 'chg1' });
        const code = (input: Parameters<typeof startProcess>[1], opts = {}) => {
            const r = startProcess(p, input, 'agent', opts);
            return r.ok ? 'ok' : r.code;
        };
        assert.equal(code({ todoId: 'nope', process: 'design' }), 'unknownTodo');
        assert.equal(code({ todoId: 't1', process: 'nope' }), 'unknownProcess');
        assert.equal(code({ todoId: 't2', process: 'design' }), 'processAlreadyStarted');
        assert.equal(code({ todoId: 't1', process: 'design', run: 'default' }), 'laneRefused');
        assert.equal(code({ todoId: 't1', process: 'design', run: 'rel-shop-1_2_0' }), 'laneRefused');
        assert.equal(code({ todoId: 't1', process: 'design', variables: { nope: 'x' } }), 'undeclaredVariable');
        assert.equal(code({ todoId: '', process: 'design' }), 'todoRequired');
        assert.equal(writes.length, 0, 'nothing written');
        assert.match((startProcess(p, { todoId: 't1', process: 'design', run: 'default' }, 'agent') as { error: string }).error, /runs no process/);
        // The release start may use its lane.
        assert.equal(code({ todoId: 't1', process: 'design', run: 'rel-shop-1_2_0' }, { releaseStart: true }), 'ok');
    });

    test('PRSTSE-5: a pointer entry: its record is written', () => {
        const { p, writes } = ports({ windowLane: 'chg1' });
        const r = startProcess(p, { todoId: 'p1', process: 'design' }, 'agent');
        assert.deepEqual(r.ok && [r.quest, r.todo, r.record], ['q1', 'p1', 'q2/r1']);
        assert.deepEqual([writes[0].quest, writes[0].id], ['q2', 'r1']);
        assert.deepEqual(writes[0].entries.map((e) => e.process), ['tracking', 'design'], 'the record\'s entries kept');
        assert.equal((startProcess(p, { todoId: 'p1', process: 'tracking' }, 'agent') as { code: string }).code, 'processAlreadyStarted', 'the record\'s entries count');
    });

    test('PRSTSE-6: the flow of Start process…', async () => {
        const asked: string[] = [];
        const ui = (lane: string | undefined, values: Record<string, string | undefined>): StartProcessUi => ({
            pickLane: async (lanes, suggested) => { asked.push(`lanes ${lanes.join(',')} suggested ${suggested}`); return lane; },
            inputVariable: async (name) => { asked.push(`var ${name}`); return values[name]; },
        });
        const { p, writes } = ports({ windowLane: 'chg2' });
        const r = await startProcessFlow(p, ui('chg2', { 'process-subject': '', idea: 'Idea' }), ['default', 'chg1', 'chg2', 'rel-shop-1_2_0', 'planning'], { todoId: 't1', process: 'design' });
        assert.equal(r?.ok, true, JSON.stringify(r));
        assert.deepEqual(asked, ['lanes chg2,chg1,planning suggested chg2', 'var process-subject', 'var idea']);
        assert.deepEqual(writes[0].entries[0].variables, { idea: 'Idea', 'process-subject': 'chg2' }, 'an empty answer leaves it to the preset');
        assert.equal(writes[0].entries[0].history?.[0].by, 'user');
        assert.equal(await startProcessFlow(p, ui(undefined, {}), ['chg1'], { todoId: 't1', process: 'design' }), undefined, 'the lane dismissed');
        assert.equal(await startProcessFlow(p, ui('chg1', { 'process-subject': undefined }), ['chg1'], { todoId: 't1', process: 'design' }), undefined, 'a variable dismissed');
        assert.equal(writes.length, 1, 'dismissed: nothing written');
    });
});
