/**
 * The edge cases of todo processes (release_cycles 02b_rcy1d), pure parts: utils/processEntryProblems.ts,
 * services/todoFlowService.ts and services/todoProcessRetire.ts against fake ports.
 *
 *   TE-1 the problems of an entry: flowStatusUnknown (a status the facet no longer has), positionUnknown (a step the
 *        definition no longer has), flowDefinitionMissing (the facet or the definition gone); none for a sound one
 *   TE-2 flowStatusUnknown: tomAi_getTodoProcesses reports it, the status is kept; tomAi_setFlowStatus moves it on to
 *        a status the facet has (recorded, the note naming it), refuses one it has not
 *   TE-3 flowDefinitionMissing: tomAi_getTodoProcesses reads the entry and reports it; tomAi_setFlowStatus refuses
 *        the write, nothing written
 *   TE-4 the retire service: a process in progress (a position not completed, a status not at an end) is ended — its
 *        open queue items (Proceed items, marker, process item and its children) removed, a journal entry naming
 *        the todo, the processes and the items; a finished one, or none, does nothing
 */

import test, { describe } from 'node:test';
import assert from 'node:assert/strict';

import { entryProblem } from '../../utils/processEntryProblems.js';
import { getTodoProcesses, setFlowStatus, type FlowTodo, type TodoFlowPorts } from '../todoFlowService.js';
import { processInProgress, retireTodoProcesses, retiredTodoItems, type RetireQueueItem } from '../todoProcessRetire.js';
import { parseFlowYaml, type FlowFacet } from '../../utils/processFlowFacet.js';
import { EMPTY_PROCESS_STATE, type ProcessDefinition } from '../../utils/processDefinition.js';
import { positionToYaml } from '../../utils/processStateYaml.js';
import type { TodoProcessEntry } from '../../utils/todoReleaseModel.js';

type Json = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any

const TRACKING = parseFlowYaml([
    'id: tracking', 'statuses:', '  - { id: filed, label: Filed }', '  - { id: delivered, label: Delivered, end: true }',
    'start: filed', 'transitions:', '  - { from: filed, to: delivered, by: [tool, agent] }', 'endMapping: { delivered: completed }', '',
].join('\n')).facet!;
const FLOW: ProcessDefinition = {
    id: 'flow', name: 'Flow', summary: '',
    phases: [{ id: 'p1', name: 'P1', steps: [{ id: 'plan', name: 'Plan', prompt: 'Plan.' }] }],
};
const at = (step: string, completed = false) => positionToYaml([{ ...EMPTY_PROCESS_STATE, process: 'flow', phase: 'p1', step, completed }]);

function flowPorts(entries: TodoProcessEntry[], facets: Record<string, FlowFacet>) {
    const writes: Json[] = [];
    let todo: FlowTodo = { quest: 'q1', id: 't1', status: 'in-progress', processes: entries };
    const ports: TodoFlowPorts = {
        readTodo: () => ({ todo }),
        facetOf: (id) => facets[id],
        kindOf: (id) => (facets[id] ? 'flow' : id === 'flow' ? 'process' : undefined),
        definitionOf: (id) => (id === 'flow' ? FLOW : undefined),
        writeTodo: (_q, _id, updates) => { writes.push(updates); todo = { ...todo, ...updates }; },
        now: () => '2026-12-09T10:00:00+01:00',
    };
    return { ports, writes };
}

describe('the edge cases of todo processes', () => {
    test('TPE-1: the problems of an entry', () => {
        assert.equal(entryProblem({ process: 'tracking', status: 'filed' }, TRACKING, undefined), undefined);
        assert.equal(entryProblem({ process: 'tracking', status: 'archived-later' }, TRACKING, undefined)?.code, 'flowStatusUnknown');
        assert.equal(entryProblem({ process: 'tracking', status: 'filed' }, undefined, undefined)?.code, 'flowDefinitionMissing');
        assert.equal(entryProblem({ process: 'flow', position: at('plan') }, undefined, FLOW), undefined);
        const unknown = entryProblem({ process: 'flow', position: at('gone') }, undefined, FLOW);
        assert.deepEqual([unknown?.code, /the step "gone" no longer exists/.test(unknown?.message ?? '')], ['positionUnknown', true]);
        assert.equal(entryProblem({ process: 'flow', position: at('gone', true) }, undefined, FLOW), undefined, 'a completed process has no position to run');
        assert.equal(entryProblem({ process: 'flow', position: at('plan') }, undefined, undefined)?.code, 'flowDefinitionMissing');
    });

    test('TPE-2: flowStatusUnknown kept, then moved on', () => {
        const { ports, writes } = flowPorts([{ process: 'tracking', status: 'shipped', history: [{ status: 'shipped', at: '2026-12-01', by: 'tool' }] }], { tracking: TRACKING });
        const read = getTodoProcesses(ports, { quest: 'q1', todo: 't1' });
        const entry = (read.processes as Json[])[0];
        assert.deepEqual([entry.status, entry.problem], ['shipped', 'flowStatusUnknown'], 'reported, kept');
        assert.equal(writes.length, 0);
        const refused = setFlowStatus(ports, { quest: 'q1', todo: 't1', flow: 'tracking', status: 'nowhere' }, 'agent');
        assert.equal(refused.code, 'unknownStatus');
        const moved = setFlowStatus(ports, { quest: 'q1', todo: 't1', flow: 'tracking', status: 'filed', note: 'the facet changed' }, 'agent');
        assert.deepEqual([moved.ok, moved.fromUnknown, moved.from, moved.to], [true, true, 'shipped', 'filed']);
        assert.deepEqual((writes[0].processes as TodoProcessEntry[])[0].history?.map((h) => h.status), ['shipped', 'filed']);
        assert.match(String(writes[0].notes), /tracking: shipped \(no status of the flow now\) → filed \(agent\): the facet changed/);
        assert.equal((getTodoProcesses(ports, { quest: 'q1', todo: 't1' }).processes as Json[])[0].problem, undefined, 'sound again');
    });

    test('TPE-3: flowDefinitionMissing is read-only', () => {
        const { ports, writes } = flowPorts([{ process: 'gone', status: 'filed' }, { process: 'flow', position: at('plan') }], { tracking: TRACKING });
        const read = getTodoProcesses(ports, { quest: 'q1', todo: 't1' });
        assert.deepEqual((read.processes as Json[]).map((e) => [e.process, e.status ?? null, e.problem ?? null]), [['gone', 'filed', 'flowDefinitionMissing'], ['flow', null, null]], 'read and reported');
        const refused = setFlowStatus(ports, { quest: 'q1', todo: 't1', flow: 'gone', status: 'done' }, 'agent');
        assert.deepEqual([refused.ok, refused.code], [false, 'flowDefinitionMissing']);
        assert.equal(writes.length, 0, 'nothing written');
    });

    test('TPE-4: the retire service', () => {
        const facetOf = (id: string): FlowFacet | undefined => (id === 'tracking' ? TRACKING : undefined);
        assert.equal(processInProgress({ process: 'flow', position: at('plan') }, facetOf), true);
        assert.equal(processInProgress({ process: 'flow', position: at('plan', true) }, facetOf), false);
        assert.equal(processInProgress({ process: 'tracking', status: 'filed' }, facetOf), true);
        assert.equal(processInProgress({ process: 'tracking', status: 'delivered' }, facetOf), false);
        const items: RetireQueueItem[] = [
            { id: 'p', status: 'pending', processRun: { quest: 'q1', todoId: 't1', process: 'flow' } },
            { id: 'm', status: 'pending', processRun: { quest: 'q1', todoId: 't1', process: 'flow' } },
            { id: 'old', status: 'sent', processRun: { quest: 'q1', todoId: 't1', process: 'flow' } },
            { id: 'pi', status: 'todo-blocked', process: { id: 'flow', todo: 'q1/t1' } },
            { id: 'child', status: 'pending', processChild: { item: 'pi' } },
            { id: 'other', status: 'pending', processRun: { quest: 'q1', todoId: 't2', process: 'flow' } },
        ];
        assert.deepEqual(retiredTodoItems(items, 'q1', 't1', ['flow']).sort(), ['child', 'm', 'p', 'pi']);
        const removed: string[] = [];
        const journal: string[] = [];
        const ports = { facetOf, items: () => items, remove: (id: string) => { removed.push(id); }, journal: (_q: string, e: string) => { journal.push(e); }, now: () => new Date('2026-12-09T09:00:00Z') };
        const done = retireTodoProcesses(ports, [
            { quest: 'q1', id: 't1', kind: 'archived', processes: [{ process: 'flow', run: 'lane1', position: at('plan') }, { process: 'tracking', status: 'delivered' }] },
            { quest: 'q1', id: 't3', kind: 'deleted', processes: [{ process: 'flow', position: at('plan', true) }] },
        ]);
        assert.deepEqual(done, [{ todo: 'q1/t1', ended: ['flow'], removed: ['p', 'm', 'pi', 'child'] }], 'only the process in progress; a finished one does nothing');
        assert.deepEqual(removed, ['p', 'm', 'pi', 'child']);
        assert.equal(journal.length, 1);
        assert.match(journal[0], /^## 2026-12-09T09:00:00\.000Z — Process ended: todo t1 archived\n\n- \*\*Todo:\*\* q1\/t1 \(archived; its `processes` entry is kept as it was\)\n- \*\*Process ended:\*\* flow at p1 › plan, lane lane1\n- \*\*Queue items removed:\*\* p, m, pi, child\n/);
    });
});
