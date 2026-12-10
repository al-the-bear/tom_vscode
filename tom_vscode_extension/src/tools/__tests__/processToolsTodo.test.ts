/**
 * The process tools take a todo (release_cycles 02b_rcy1c): tomAi_getProcessState, tomAi_setProcessState,
 * tomAi_getProcessStack, tomAi_resetProcess, tomAi_suggestSubprocess, tomAi_listSubprocessCandidates and
 * tomAi_getSubprocessRuns, against a fake store and fake todo deps.
 *
 *   PT-1 `todoId` names the todo: the tool works through the store on that todo process (`withTodoProcess` with its key)
 *        and answers the todo
 *   PT-2 inside a queue item the item's todo is the default (a Proceed's prompt: the todo it runs for)
 *   PT-3 outside one: the quest's only todo with a process in progress, else `todoRequired` listing the candidates
 *   PT-4 a `run` is refused with `runIsLane`, naming the todos in that lane
 *   PT-5 tomAi_selectProcessRun is gone; tomAi_startProcess is registered (its typical call timed)
 */

import test, { describe } from 'node:test';
import assert from 'node:assert/strict';

import { withTiming } from './_timing.js';
import { getProcessStateImpl, resetProcessImpl, setProcessStateImpl, QUEST_PROCESS_TOOLS, type ProcessToolDeps } from '../quest-process-tools.js';
import { getProcessStackImpl, getSubprocessRunsImpl, listSubprocessCandidatesImpl, suggestSubprocessImpl, type ProcessStackDeps } from '../process-stack-tools.js';
import { START_PROCESS_TOOL, startProcessImpl } from '../process-start-tools.js';
import type { TodoProcessCandidate, TodoProcessModeDeps } from '../todoProcessMode.js';
import { EMPTY_PROCESS_STATE, type ProcessDefinition, type ProcessState } from '../../utils/processDefinition.js';
import { positionToYaml } from '../../utils/processStateYaml.js';
import { AVAILABLE_LLM_TOOLS } from '../../utils/constants.js';
import { CATEGORY_MAP } from '../../utils/toolCategories.js';
import type { ProcessStartPorts } from '../../services/processStartService.js';

type Json = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any

const FLOW: ProcessDefinition = {
    id: 'flow', name: 'Flow', summary: '',
    phases: [{ id: 'p1', name: 'P1', steps: [{ id: 'plan', name: 'Plan', prompt: 'Plan.' }, { id: 'build', name: 'Build', prompt: 'Build.' }] }],
};
const at = (step: string): ProcessState => ({ ...EMPTY_PROCESS_STATE, process: 'flow', phase: 'p1', step });

/** Two todos with flow in progress, in lanes chg1 and chg2; a store that records which todo process it was put on. */
function fixture(open: TodoProcessCandidate[] = [
    { todoId: 'ta', process: 'flow', run: 'chg1', position: 'P1 › Plan' },
    { todoId: 'tb', process: 'flow', run: 'chg2', position: 'P1 › Build' },
]) {
    const states: Record<string, ProcessState> = { ta: at('plan'), tb: at('build') };
    let on: string | undefined;
    let caller: ReturnType<TodoProcessModeDeps['caller']>;
    const keys: string[] = [];
    const withTodoProcess = <T extends object>(key: { todoId: string }, fn: () => T): T => {
        keys.push(key.todoId);
        on = key.todoId;
        try { return fn(); } finally { on = undefined; }
    };
    const current = (): ProcessState => (on ? states[on] : { ...EMPTY_PROCESS_STATE });
    const deps = {
        list: () => [], activeQuest: () => 'q1', state: current, currentRole: () => '', contextBlock: () => `context of ${on ?? 'none'}`,
        apply: (change: { step?: string }) => { if (on && change.step) { states[on] = at(change.step); } return { ok: true as const, state: current() }; },
        dropProcessMoveMarkers: () => 0, levels: () => [current()], currentRun: () => (on === 'tb' ? 'chg2' : on === 'ta' ? 'chg1' : 'default'),
        withTodoProcess,
    } as unknown as ProcessToolDeps;
    const stack: ProcessStackDeps = {
        activeQuest: () => 'q1', levels: () => [current()], definitions: () => new Map([['flow', FLOW]]),
        suggest: () => ({ ok: false, error: `${on}: the step lists no process` }), stepRunning: () => false, showSuggestions: () => undefined,
        withTodoProcess,
    };
    const todoDeps: TodoProcessModeDeps = {
        caller: () => caller,
        windowQuest: () => 'q1',
        inProgress: () => open,
        todo: (ref) => (states[ref] ? { quest: 'q1', id: ref, entries: [{ process: 'flow', run: ref === 'ta' ? 'chg1' : 'chg2', position: positionToYaml([states[ref]]) }] } : undefined),
        item: () => undefined,
        definition: (id) => (id === 'flow' ? FLOW : undefined),
        setState: () => ({ ok: false, reason: 'no item' }),
        decide: () => ({ ok: false, reason: 'no item' }),
        abort: () => ({ ok: false, reason: 'no item' }),
    };
    return { deps, stack, todoDeps, keys, states, setCaller: (c: typeof caller) => { caller = c; } };
}

const parse = async (p: Promise<string>): Promise<Json> => JSON.parse(await p) as Json;

describe('the process tools take a todo', () => {
    test('PTT-1: todoId names the todo', async () => {
        const f = fixture();
        const read = await parse(getProcessStateImpl(f.deps, { todoId: 'tb' }, f.todoDeps));
        assert.deepEqual([read.todo, read.process, read.run, read.state.step, read.context], ['tb', 'flow', 'chg2', 'build', 'context of tb']);
        const moved = await parse(setProcessStateImpl(f.deps, { todoId: 'ta', step: 'build' }, f.todoDeps));
        assert.deepEqual([moved.ok, moved.todo, moved.run, moved.state.step], [true, 'ta', 'chg1', 'build']);
        assert.equal(f.states.ta.step, 'build');
        const stack = await parse(getProcessStackImpl(f.stack, { todoId: 'ta' }, f.todoDeps));
        assert.deepEqual([stack.todo, stack.levels[0].step], ['ta', 'build']);
        const cands = await parse(listSubprocessCandidatesImpl(f.stack, { todoId: 'tb' }, f.todoDeps));
        assert.deepEqual([cands.todo, cands.step], ['tb', 'P1 › Build']);
        const runs = await parse(getSubprocessRunsImpl(f.stack, { todoId: 'tb', all: true }, f.todoDeps));
        assert.deepEqual([runs.todo, runs.runs], ['tb', []]);
        const suggested = await parse(suggestSubprocessImpl(f.stack, { todoId: 'ta', suggestions: [{ process: 'x', reason: 'r' }] }, f.todoDeps));
        assert.match(suggested.error, /^ta: the step lists no process/, 'on ta\'s process');
        const calls: unknown[] = [];
        const reset = await parse(resetProcessImpl(async (mode, run, todo) => { calls.push([mode, run, todo]); return { ok: true, mode, run: run ?? '', lines: [], markersRemoved: 0 }; }, { todoId: 'tb', mode: 'process' }, f.todoDeps));
        assert.deepEqual(calls, [['process', 'chg2', { quest: 'q1', todoId: 'tb', process: 'flow' }]]);
        assert.deepEqual([reset.todo, reset.run], ['tb', 'chg2']);
        assert.deepEqual(f.keys, ['tb', 'ta', 'ta', 'tb', 'tb', 'ta'], 'each through the store on that todo');
    });

    test('PTT-2: the calling queue item\'s todo', async () => {
        const f = fixture();
        f.setCaller({ itemId: 'i1', processRun: { quest: 'q1', todoId: 'tb', process: 'flow' } });
        assert.equal((await parse(getProcessStateImpl(f.deps, {}, f.todoDeps))).todo, 'tb', 'a Proceed\'s prompt: the todo it runs for');
        assert.equal((await parse(getProcessStackImpl(f.stack, {}, f.todoDeps))).todo, 'tb');
    });

    test('PTT-3: outside a queue item: the only one, else todoRequired', async () => {
        const two = fixture();
        for (const answer of [
            await parse(getProcessStateImpl(two.deps, {}, two.todoDeps)),
            await parse(setProcessStateImpl(two.deps, { step: 'build' }, two.todoDeps)),
            await parse(getProcessStackImpl(two.stack, {}, two.todoDeps)),
            await parse(listSubprocessCandidatesImpl(two.stack, {}, two.todoDeps)),
            await parse(getSubprocessRunsImpl(two.stack, {}, two.todoDeps)),
            await parse(suggestSubprocessImpl(two.stack, { suggestions: [] }, two.todoDeps)),
            await parse(resetProcessImpl(async () => ({ ok: true, mode: 'run', run: '', lines: [], markersRemoved: 0 }), {}, two.todoDeps)),
        ]) {
            assert.equal(answer.code, 'todoRequired', JSON.stringify(answer));
            assert.deepEqual(answer.todos.map((t: Json) => t.todoId), ['ta', 'tb']);
        }
        const one = fixture([{ todoId: 'ta', process: 'flow', run: 'chg1', position: 'P1 › Plan' }]);
        assert.equal((await parse(getProcessStateImpl(one.deps, {}, one.todoDeps))).todo, 'ta', 'the quest\'s only one');
    });

    test('PTT-4: a run is a lane', async () => {
        const f = fixture();
        for (const answer of [
            await parse(getProcessStateImpl(f.deps, { run: 'chg1' }, f.todoDeps)),
            await parse(setProcessStateImpl(f.deps, { run: 'chg1', step: 'plan' }, f.todoDeps)),
            await parse(getProcessStackImpl(f.stack, { run: 'chg1' }, f.todoDeps)),
            await parse(listSubprocessCandidatesImpl(f.stack, { run: 'chg1' }, f.todoDeps)),
            await parse(getSubprocessRunsImpl(f.stack, { run: 'chg1' }, f.todoDeps)),
            await parse(suggestSubprocessImpl(f.stack, { run: 'chg1', suggestions: [] }, f.todoDeps)),
            await parse(resetProcessImpl(async () => ({ ok: true, mode: 'run', run: '', lines: [], markersRemoved: 0 }), { run: 'chg1' }, f.todoDeps)),
        ]) {
            assert.equal(answer.code, 'runIsLane', JSON.stringify(answer));
            assert.deepEqual(answer.todos.map((t: Json) => t.todoId), ['ta'], 'the todos in that lane');
        }
        assert.deepEqual(f.keys, [], 'nothing was read or moved');
    });

    test('PTT-5: the registrations', async () => {
        const names = QUEST_PROCESS_TOOLS.map((t) => t.name);
        assert.equal(names.includes('tomAi_selectProcessRun'), false);
        assert.equal((AVAILABLE_LLM_TOOLS as readonly string[]).includes('tomAi_selectProcessRun'), false);
        assert.equal(CATEGORY_MAP.Processes.includes('tomAi_selectProcessRun'), false);
        assert.ok((AVAILABLE_LLM_TOOLS as readonly string[]).includes('tomAi_startProcess'));
        assert.ok(CATEGORY_MAP.Processes.includes('tomAi_startProcess'));
        assert.deepEqual(START_PROCESS_TOOL.inputSchema.required, ['todoId', 'process']);
        const ports: ProcessStartPorts = {
            windowQuest: () => 'q1', todo: (q, id) => (id === 't1' ? { quest: q, id, pointer: false, entries: [] } : undefined),
            process: (id) => (id === 'flow' ? { definition: FLOW } : undefined), firstPosition: () => [at('plan')],
            callerLane: () => undefined, windowLane: () => 'chg1', write: () => undefined, now: () => '2026-12-09T10:00:00+01:00',
        };
        const r = JSON.parse(await withTiming('tomAi_startProcess:typical', () => startProcessImpl(ports, { todoId: 't1', process: 'flow' })));
        assert.deepEqual([r.ok, r.run, r.position.step], [true, 'chg1', 'plan']);
    });
});
