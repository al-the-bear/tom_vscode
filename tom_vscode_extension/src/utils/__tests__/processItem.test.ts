/* eslint-disable @typescript-eslint/naming-convention -- todo refs (`<quest>/<id>`) as keys */
/**
 * The process item's pure parts (collab_execution 04_cex4): the position serializer (utils/processStateYaml.ts), the
 * item's fields and rules (utils/processItem.ts), the service over memory ports (services/queuedProcessService.ts)
 * and the todo mode of the process-state tools (tools/todoProcessMode.ts).
 *
 *   PI-1 the serializer: a stack with its `queuedBy` written and read back unchanged; an older single level; nothing
 *   PI-2 the queue file's forms read back; malformed ones are none
 *   PI-3 the refusals: the default lane (naming the other lanes), an unknown process or todo, a process of no queued
 *        category, an input that does not fit the todo (todo / group / release phase todo); a run's own prompt
 *        process (quest-keeper, quest-master, planning, release-master) is run
 *   PI-4 the slot: open children, then the lane's messages, then an item placed next; other lanes are left alone
 *   PI-5 the service: start writes the entry at the first position marked by the item (continuing an open one,
 *        taking over a stale mark, held run-busy by a live one); a move is written and counted; finish unmarks;
 *        abort removes a created entry and restores a continued one; stale marks are cleared
 *   PI-6 decisions: a user step is confirmed, a gate's option taken by label or kind; an unknown option refused
 *   PI-7 the todo mode: the caller's item by default; moving refused for another item and without a driving item;
 *        reset aborts; several processes need `process`
 *   PI-9 the wrapper plan (04_cex6): a single todo with a group process is wrapped (`auto_<code>-<id>`, `-2` when
 *        taken), a done todo finishes, a group or a todo process needs none, a release-todo process on a group or a
 *        todo is refused; the wrapper takes over the todo's `review` / `no_review` and has none otherwise (08_cex14);
 *        its end; `todogroup-pseudo` / `todogroup-todo-count` for conditions and placeholders; a completed wrapper is
 *        archived with its member
 *   PI-8 the run rows (RUNS, tomAi_getQuestWindowStatus): a lane's process item with its process, todo, position and
 *        hold; a hold for the user is waiting for user, run-busy waiting for event
 */

import test, { describe } from 'node:test';
import assert from 'node:assert/strict';

import { positionFromYaml, positionToYaml } from '../processStateYaml.js';
import { selectProcess, validateProcessDefinition, type ProcessDefinition, type ProcessState } from '../processDefinition.js';
import {
    orderForSlot, parseProcessChild, parseProcessHold, parseProcessProgress, parseQueuedProcess, processItemRefusal, processSlot, withHistory,
    type ProcessHistoryEntry, type SlotItem,
} from '../processItem.js';
import { QueuedProcessService, type ProcessQueueItem, type ProcessTodoRecord } from '../../services/queuedProcessService.js';
import type { TodoProcessEntry } from '../todoReleaseModel.js';
import { runActivityEntries } from '../runActivity.js';
import { planWrapper, pseudoVariables, wrapperEnd, wrapperId } from '../pseudoWrappers.js';
import { resolveTodoFieldKey } from '../todoFieldPlaceholders.js';
import { completedWrappersOf } from '../todoArchive.js';
import * as fs from 'node:fs';
import * as nodePath from 'node:path';
import { getTodoProcessState, resetTodoProcess, resolveTodoProcess, setTodoProcessState, type TodoProcessModeDeps } from '../../tools/todoProcessMode.js';

const def = (raw: Record<string, unknown>): ProcessDefinition => {
    const v = validateProcessDefinition(raw);
    assert.deepEqual(v.errors, [], String(raw.id));
    return v.definition!;
};
const TODO_MAIN = def({ id: 'todo_main', categories: ['todo-execution'], input: { kind: 'todo' }, phases: [{ id: 'a', steps: [{ id: 's1', prompt: 'One.' }, { id: 's2', prompt: 'Two.' }] }] });
const GATED = def({ id: 'gated', categories: ['todo-execution'], input: { kind: 'todo' }, phases: [
    { id: 'a', steps: [{ id: 's1', prompt: 'Work.' }, { id: 'sign', userAction: true }], gate: { id: 'g', prompt: 'Check.', decidedBy: 'user' } },
    { id: 'b', steps: [{ id: 't', prompt: 'Ship.' }] },
] });
const GROUP_MAIN = def({ id: 'group_main', categories: ['todo-execution'], input: { kind: 'group' }, phases: [{ id: 'a', steps: [{ id: 'todos', loop: { over: 'todos', process: 'todo_main' } }] }] });
const PROMPTED = def({ id: 'prompted', categories: ['queued-prompt-execution'], input: { kind: 'prompt' }, phases: [{ id: 'a', steps: [{ id: 's', prompt: 'S.' }] }] });
const OTHER = def({ id: 'other', categories: ['chat-prompt-execution'], phases: [{ id: 'a', steps: [{ id: 's', prompt: 'S.' }] }] });
const ISSUE_EVAL = def({ id: 'issue_eval', categories: ['issue-acceptance'], input: { kind: 'issue' }, runParameters: ['issue-input'], phases: [{ id: 'e', steps: [
    { id: 'rep', when: { var: 'issue-input', equals: 'report' }, prompt: 'The report.' },
    { id: 'itm', when: { var: 'issue-input', equals: 'item' }, prompt: 'The item.' },
] }] });
const DEFS = new Map([TODO_MAIN, GATED, GROUP_MAIN, PROMPTED, OTHER, ISSUE_EVAL].map((d) => [d.id, d]));

/** Memory todos of quest `q`. */
function memoryPorts(todos: Record<string, Omit<ProcessTodoRecord, 'quest' | 'id'>>) {
    const store = new Map(Object.entries(todos).map(([id, t]) => [id, { quest: 'q', id, ...t }]));
    const writes: string[] = [];
    const service = new QueuedProcessService({
        definition: (id) => DEFS.get(id),
        definitions: () => DEFS,
        readTodo: (quest, id) => { const t = store.get(id); return t && quest === 'q' ? { ...t, entries: [...t.entries] } : undefined; },
        writeEntries: (_q, id, entries) => { store.get(id)!.entries = entries; writes.push(id); },
        walkOrder: () => undefined,
        todosWithEntries: () => [...store.values()].filter((t) => t.entries.length).map((t) => ({ id: t.id, entries: t.entries })),
        now: () => new Date('2026-12-09T10:00:00Z'),
    });
    return { store, writes, service };
}
const level = (d: ProcessDefinition, phase: string, step: string, extra: Partial<ProcessState> = {}): ProcessState => ({ ...selectProcess(d), phase, step, substep: '', ...extra });
const stackOf = (entries: TodoProcessEntry[], process: string) => positionFromYaml(entries.find((e) => e.process === process)!.position);
const item = (id: string, todo: string, process = 'todo_main', extra: Partial<ProcessQueueItem> = {}): ProcessQueueItem => ({ id, status: 'sending', run: 'r1', process: { id: process, todo }, ...extra });

describe('the process item', () => {
    test('PRIT-1: the serializer', () => {
        const levels = [level(GROUP_MAIN, 'a', 'todos'), { ...level(TODO_MAIN, 'a', 's2'), inputs: { todo: 'q/m1' } }];
        const yaml = positionToYaml(levels, { queuedBy: 'item-1' });
        assert.deepEqual(positionFromYaml(JSON.parse(JSON.stringify(yaml))), { levels, queuedBy: 'item-1' });
        assert.equal('queuedBy' in positionToYaml(levels), false);
        assert.deepEqual(positionFromYaml({ process: 'todo_main', phase: 'a', step: 's1' }).levels[0].step, 's1', 'an older single level');
        assert.equal(positionFromYaml(undefined).levels[0].process, '', 'nothing readable: one empty level');
    });

    test('PRIT-2: the queue file\'s forms', () => {
        assert.deepEqual(parseQueuedProcess({ id: 'p', todo: 'q/t', input: { kind: 'prompt', text: 'x' } }), { id: 'p', todo: 'q/t', input: { kind: 'prompt', text: 'x' } });
        assert.equal(parseQueuedProcess({ id: 'p' }), undefined);
        // eslint-disable-next-line @typescript-eslint/naming-convention -- a run parameter's name
        assert.deepEqual(parseQueuedProcess({ id: 'p', todo: 'X-a', variables: { 'issue-input': 'item', bad: 3 } }), { id: 'p', todo: 'X-a', variables: { 'issue-input': 'item' } }, 'string values only');
        assert.deepEqual(parseQueuedProcess({ id: 'p', todo: 't', input: { kind: 'nonsense' } }), { id: 'p', todo: 't' });
        const progress = parseProcessProgress({ status: 'running', prompts: 2, levels: [{ process: 'p', status: 'running', prompts: 2 }, { status: 'x' }], sent: { position: 'k', answer: 'pending' }, loops: { k: { finished: { 'q/a': 'completed' }, iterations: 1 } } });
        assert.deepEqual(progress, { status: 'running', prompts: 2, levels: [{ process: 'p', status: 'running', prompts: 2 }], sent: { position: 'k', answer: 'pending' }, loops: { k: { finished: { 'q/a': 'completed' }, iterations: 1 } } });
        assert.equal(parseProcessHold({ kind: 'nope', text: 'x' }), undefined);
        assert.deepEqual(parseProcessHold({ kind: 'run-busy', text: 'x', since: 's' }), { kind: 'run-busy', text: 'x', since: 's' });
        assert.equal(parseProcessChild({ item: 'a' }), undefined);
    });

    test('PRIT-3: the refusals', () => {
        const todo = { id: 't', status: 'not-started' };
        const p = { id: 'todo_main', todo: 't' };
        assert.match(processItemRefusal({ run: 'default', process: p, def: TODO_MAIN, todo, otherLanes: ['default', 'r1', 'r2'] })!, /the lane "default" runs no process: queue the process item into another lane \(r1, r2\)/);
        assert.match(processItemRefusal({ run: undefined, process: p, def: TODO_MAIN, todo })!, /tomAi_createProcessRun/);
        assert.match(processItemRefusal({ run: 'r1', process: p, def: undefined, todo })!, /no process "todo_main"/);
        assert.match(processItemRefusal({ run: 'r1', process: p, def: TODO_MAIN, todo: undefined })!, /no todo "t"/);
        assert.equal(processItemRefusal({ run: 'r1', process: p, def: TODO_MAIN, todo }), undefined);
        assert.match(processItemRefusal({ run: 'r1', process: p, def: TODO_MAIN, todo: { id: 'g', status: 'group' } })!, /works on a todo, but g is a group/);
        assert.equal(processItemRefusal({ run: 'r1', process: p, def: GROUP_MAIN, todo: { id: 'g', status: 'group' } }), undefined);
        assert.match(processItemRefusal({ run: 'r1', process: p, def: GROUP_MAIN, todo: { id: 'rp', status: 'group', groupKind: 'release_phase' } })!, /is a release-todo/);
        assert.equal(processItemRefusal({ run: 'r1', process: p, def: PROMPTED, todo }), undefined, 'a prompt process runs on any todo');
        assert.match(processItemRefusal({ run: 'r1', process: p, def: OTHER, todo })!, /no process the queue runs/);
        // A run's own message-handling process (09_cex3): a prompt process of the category of a standard or release run.
        for (const category of ['quest-keeper', 'quest-master', 'planning', 'release-master']) {
            const own = def({ id: category, categories: [category], input: { kind: 'prompt' }, phases: [{ id: 'a', steps: [{ id: 's', prompt: 'S.' }] }] });
            assert.equal(processItemRefusal({ run: 'quest-keeper', process: p, def: own, todo }), undefined, category);
        }
    });

    test('PRIT-3b: a Tom Deploy process (dpvsx1) runs on a todo, in any lane but default, and on nothing else', () => {
        const todo = { id: 't', status: 'not-started' };
        for (const category of ['deployment', 'x-deployment']) {
            const deploy = def({ id: 'deploy_setup_fake-deployment', categories: [category], input: { kind: 'todo' }, phases: [{ id: 'a', steps: [{ id: 's', prompt: 'S.' }] }] });
            const p = { id: deploy.id, todo: 't' };
            assert.equal(processItemRefusal({ run: 'deploy-sample', process: p, def: deploy, todo }), undefined, `${category} on a todo`);
            assert.match(processItemRefusal({ run: 'deploy-sample', process: p, def: deploy, todo: { id: 'g', status: 'group' } })!, /works on a todo, but g is a group/, category);
            assert.match(processItemRefusal({ run: 'default', process: p, def: deploy, todo })!, /the lane "default" runs no process/, category);
        }
        // A deployment process with another input is no valid definition (PD-2b), so it never reaches the queue.
    });

    test('PRIT-4: the slot', () => {
        const items: SlotItem[] = [
            { id: 'p', status: 'sending', run: 'r1' },
            { id: 'next', status: 'pending', run: 'r1', sendBetween: true },
            { id: 'c1', status: 'pending', run: 'r1', processChild: { item: 'p', position: 'k' } },
            { id: 'm1', status: 'pending', run: 'r1', message: true },
            { id: 'other-lane', status: 'pending', run: 'r2', message: true },
            { id: 'c2', status: 'pending', run: 'r1', processChild: { item: 'p', position: 'k' } },
            { id: 'plain', status: 'pending', run: 'r1' },
        ];
        const slot = processSlot(items, items[0]);
        assert.deepEqual(slot.map((e) => `${e.item.id}:${e.why}`), ['c1:child', 'c2:child', 'm1:message', 'next:next']);
        assert.deepEqual(orderForSlot(items, items[0], slot.map((e) => e.item)).map((i) => i.id), ['c1', 'c2', 'm1', 'next', 'p', 'other-lane', 'plain']);
        // qslotloop1: another process item of the lane — a message, a child or a send-between — never takes the slot:
        // it would be held run-busy by the running one at once.
        const withProcess = [...items, { id: 'pm', status: 'pending', run: 'r1', message: true, process: { id: 'qk', todo: 'x' } }, { id: 'pc', status: 'pending', run: 'r1', processChild: { item: 'p', position: 'k' }, process: { id: 'qk', todo: 'y' } }] as SlotItem[];
        assert.deepEqual(processSlot(withProcess, withProcess[0]).map((e) => e.item.id), ['c1', 'c2', 'm1', 'next']);
    });

    test('PRIT-11: identical slot records collapse (qslotloop1)', () => {
        const slot = (at: string, ids: string[]): ProcessHistoryEntry => ({ at, kind: 'slot', position: 'a/s1', todo: 'q1/t1', depth: 0, items: ids.map((id) => ({ id, why: 'message' as const })) });
        let h = withHistory(undefined, slot('2026-12-31T10:00:00Z', ['m1']));
        h = withHistory(h, slot('2026-12-31T10:00:01Z', ['m1']));
        assert.equal(h.length, 1, 'the same slot again: one record');
        h = withHistory(h, slot('2026-12-31T10:00:02Z', ['m2']));
        assert.equal(h.length, 2, 'another item: its own record');
        h = withHistory(h, { at: '2026-12-31T10:00:03Z', kind: 'prompt', position: 'a/s1', todo: 'q1/t1', depth: 0, prompt: 'p', answer: 'a' } as ProcessHistoryEntry);
        h = withHistory(h, slot('2026-12-31T10:00:04Z', ['m2']));
        assert.equal(h.length, 4, 'after a prompt the same item makes a new slot');
    });

    test('PRIT-5: start, move, finish, abort, stale marks', () => {
        const { store, service } = memoryPorts({ t1: { status: 'not-started', entries: [] }, t2: { status: 'not-started', entries: [] } });
        const a = item('a', 't1');
        assert.deepEqual(service.start(a, 'q', [a], () => true), { kind: 'started', created: true });
        assert.deepEqual(stackOf(store.get('t1')!.entries, 'todo_main'), { levels: [selectProcess(TODO_MAIN)], queuedBy: 'a' });
        assert.equal(store.get('t1')!.entries[0].run, 'r1');
        // A second item on the same todo while the first is live: run-busy; the first gone: taken over.
        const b = item('b', 't1');
        const held = service.start(b, 'q', [b], (id) => id === 'a');
        assert.equal(held.kind === 'hold' && held.hold.kind, 'run-busy');
        // The runner's first action is the first prompt; answered, it moves.
        const send = service.next(a, 'q', [a], 'sess');
        assert.equal(send.kind, 'send');
        if (send.kind !== 'send') { return; }
        service.promptSent(a, service.levels(a, 'q')!.levels, send.position);
        service.answered(a, true);
        const move = service.next(a, 'q', [a], 'sess');
        assert.equal(move.kind, 'move');
        if (move.kind !== 'move') { return; }
        assert.deepEqual(service.applyMove(a, 'q', move), { ok: true });
        assert.equal(stackOf(store.get('t1')!.entries, 'todo_main').levels[0].step, 's2');
        assert.equal(a.processProgress?.prompts, 1);
        assert.equal(a.processProgress?.sent, undefined, 'the move settled what was sent');
        service.finish(a, 'q');
        assert.equal(stackOf(store.get('t1')!.entries, 'todo_main').queuedBy, undefined);
        assert.equal(a.processProgress?.status, 'finished');
        // Abort: created → removed.
        const c = item('c', 't2');
        service.start(c, 'q', [c], () => true);
        assert.equal(service.abort(c, 'q'), 'removed');
        assert.deepEqual(store.get('t2')!.entries, []);
        // Abort: continued → restored, unmarked.
        store.get('t2')!.entries = [{ process: 'todo_main', run: 'r1', position: positionToYaml([level(TODO_MAIN, 'a', 's2')]) }];
        const d = item('d', 't2');
        assert.deepEqual(service.start(d, 'q', [d], () => true), { kind: 'started', created: false });
        assert.equal(stackOf(store.get('t2')!.entries, 'todo_main').levels[0].step, 's2', 'an open entry is continued');
        assert.equal(service.abort(d, 'q'), 'restored');
        assert.deepEqual(stackOf(store.get('t2')!.entries, 'todo_main'), { levels: [level(TODO_MAIN, 'a', 's2')] });
        // Run-busy in the lane: another process item of the lane started and not finished.
        const e = item('e', 't2');
        const running = item('r', 't1', 'todo_main', { status: 'pending', processProgress: { status: 'running', prompts: 1, levels: [] } });
        const busy = service.start(e, 'q', [running, e], () => true);
        assert.equal(busy.kind === 'hold' && busy.hold.text, 'blocked by: the process item r runs todo_main in lane r1');
        // Stale marks.
        store.get('t1')!.entries = [{ process: 'todo_main', position: positionToYaml([level(TODO_MAIN, 'a', 's1')], { queuedBy: 'gone' }) }];
        assert.deepEqual(service.clearStale('q', () => false), ['t1']);
        assert.equal(stackOf(store.get('t1')!.entries, 'todo_main').queuedBy, undefined);
    });

    test('PRIT-6: decisions', () => {
        const { store, service } = memoryPorts({ t1: { status: 'not-started', entries: [{ process: 'gated', position: positionToYaml([level(GATED, 'a', 'sign')], { queuedBy: 'a' }) }] } });
        const a = item('a', 't1', 'gated');
        assert.deepEqual(service.decisionOptions(a, 'q')?.options, [{ label: 'Done', kind: 'confirm' }]);
        assert.equal(service.decide(a, 'q', 'confirm').ok, true);
        assert.equal(stackOf(store.get('t1')!.entries, 'gated').levels[0].step, 'g');
        store.get('t1')!.entries = [{ process: 'gated', position: positionToYaml([level(GATED, 'a', 'g', { decision: true })], { queuedBy: 'a' }) }];
        assert.ok(service.decisionOptions(a, 'q')!.options.some((o) => o.kind === 'gate-passed'));
        assert.equal(service.decide(a, 'q', 'nope').ok, false);
        assert.equal(service.decide(a, 'q', 'gate-passed').ok, true);
        assert.deepEqual(stackOf(store.get('t1')!.entries, 'gated'), { levels: [level(GATED, 'b', 't')], queuedBy: 'a' }, 'the item keeps driving it');
    });

    test('PRIT-7: the todo mode', () => {
        const entries: Record<string, TodoProcessEntry[]> = {
            t1: [{ process: 'gated', position: positionToYaml([level(GATED, 'a', 'g', { decision: true })], { queuedBy: 'a' }) }],
            t2: [{ process: 'gated', position: positionToYaml([level(GATED, 'a', 's1')]) }],
            t3: [{ process: 'gated', position: {} }, { process: 'todo_main', position: {} }],
        };
        const calls: string[] = [];
        let caller: ReturnType<TodoProcessModeDeps['caller']> = { itemId: 'a', processItem: { id: 'a', todo: 't1', process: 'gated' } };
        let open = [{ todoId: 't1', process: 'gated', run: 'r1', position: 'a › g' }, { todoId: 't2', process: 'gated', run: 'r1', position: 'a › s1' }];
        const deps: TodoProcessModeDeps = {
            caller: () => caller,
            windowQuest: () => 'q',
            inProgress: () => open,
            todo: (ref) => (entries[ref] ? { quest: 'q', id: ref, entries: entries[ref] } : undefined),
            item: (id) => (id === 'a' ? { status: 'todo-blocked', hold: 'ask-user: the gate to decide' } : undefined),
            definition: (id) => DEFS.get(id),
            setState: (id, change) => { calls.push(`set ${id} ${JSON.stringify(change)}`); return { ok: true, state: level(GATED, 'a', 's1') }; },
            decide: (id, choice) => { calls.push(`decide ${id} ${choice}`); return { ok: true, position: 'b › t' }; },
            abort: (id) => { calls.push(`abort ${id}`); return { ok: true, entry: 'removed' }; },
        };
        const own = resolveTodoProcess(deps, {});
        const read = getTodoProcessState(deps, own!, undefined);
        assert.deepEqual([read.todo, read.queuedBy, (read.item as { hold: string }).hold], ['t1', 'a', 'ask-user: the gate to decide'], 'the caller\'s item by default');
        // A run is a lane: refused, naming the todos in it.
        const lane = resolveTodoProcess(deps, { run: 'r1' }) as { code: string; todos: Array<{ todoId: string }>; error: string };
        assert.deepEqual([lane.code, lane.todos.map((t) => t.todoId)], ['runIsLane', ['t1', 't2']]);
        assert.match(lane.error, /t1 \(gated at a › g, lane r1\); t2/);
        assert.equal((resolveTodoProcess(deps, { todoId: 't1', run: 'r1' }) as { code: string }).code, 'runIsLane');
        // Outside a queue item: the quest's only todo with a process in progress, else `todoRequired`.
        caller = undefined;
        const required = resolveTodoProcess(deps, {}) as { code: string; todos: unknown[] };
        assert.deepEqual([required.code, required.todos.length], ['todoRequired', 2]);
        open = [open[1]];
        assert.equal((resolveTodoProcess(deps, {}) as { todo: string }).todo, 't2', 'the only one');
        open = [];
        assert.match((resolveTodoProcess(deps, {}) as { error: string }).error, /no todo with a process in progress: start one with tomAi_startProcess/);
        // A Proceed's prompt: the todo it runs for.
        caller = { itemId: 'i9', processRun: { quest: 'q', todoId: 't2', process: 'gated' } };
        assert.equal((resolveTodoProcess(deps, {}) as { todo: string }).todo, 't2');
        caller = { itemId: 'a', processItem: { id: 'a', todo: 't1', process: 'gated' } };
        assert.equal((resolveTodoProcess(deps, { todoId: 't3' }) as { code: string }).code, 'processRequired');
        assert.deepEqual(setTodoProcessState(deps, own!, { decide: 'gate-passed' }), { ok: true, todo: 'q/t1', process: 'gated', decided: 'gate-passed', position: 'b › t' });
        caller = { itemId: 'child-1', processItem: { id: 'a', todo: 't1', process: 'gated' } };
        assert.equal(setTodoProcessState(deps, resolveTodoProcess(deps, { todoId: 't1' })!, { step: 's1' }).ok, true, 'a step\'s child (the judge) may move it');
        caller = { itemId: 'stranger' };
        assert.equal(setTodoProcessState(deps, resolveTodoProcess(deps, { todoId: 't1' })!, { step: 's1' }).code, 'queuedByAnother');
        assert.equal(setTodoProcessState(deps, resolveTodoProcess(deps, { todoId: 't2' })!, { step: 's1' }).code, 'noProcessItem');
        assert.deepEqual(resetTodoProcess(deps, resolveTodoProcess(deps, { todoId: 't1' })!), { ok: true, aborted: 'a', todo: 'q/t1', process: 'gated', entry: 'removed' });
        assert.deepEqual(calls, ['decide a gate-passed', 'set a {"step":"s1"}', 'abort a']);
    });

    test('PRIT-8: the run rows', () => {
        const items = [
            { id: 'p1', status: 'todo-blocked', run: 'r1', process: { id: 'gated', todo: 't1' }, processHold: { kind: 'ask-user', text: 'the gate to decide' }, blockedOn: 'ask-user: the gate to decide' },
            { id: 'p2', status: 'todo-blocked', run: 'r2', process: { id: 'todo_main', todo: 't2' }, processHold: { kind: 'run-busy', text: 'blocked by: the process item p3 runs todo_main in lane r2' } },
            { id: 'p3', status: 'pending', run: 'r2', process: { id: 'todo_main', todo: 't3' } },
            { id: 'p4', status: 'sent', run: 'r3', process: { id: 'todo_main', todo: 't4' } },
        ];
        const rows = runActivityEntries([{ run: 'r1' }, { run: 'r2' }, { run: 'r3' }], items, [], [], { processPosition: (i) => (i.id === 'p1' ? 'a › gate: g' : undefined) });
        assert.deepEqual(rows[0].processItem, { item: 'p1', process: 'gated', todo: 't1', position: 'a › gate: g', hold: 'ask-user: the gate to decide' });
        assert.equal(rows[0].state, 'waiting for user');
        assert.equal(rows[0].detail, 'process gated: ask-user: the gate to decide');
        assert.equal(rows[1].state, 'waiting for event');
        assert.match(rows[1].detail!, /^process todo_main: run-busy: blocked by/);
        assert.equal(rows[1].processItem?.item, 'p2', 'the lane\'s first open process item');
        assert.equal(rows[2].processItem, undefined, 'a sent one is none');
    });

    test('PRIT-9: the wrapper plan', () => {
        const t = { quest: 'q', id: 't1', status: 'not-started', title: 'One' };
        const plan = planWrapper(GROUP_MAIN, t, 'akbc');
        assert.equal(plan.kind, 'wrap');
        if (plan.kind !== 'wrap') { return; }
        assert.deepEqual({ ...plan.wrapper, description: '' }, { id: 'auto_akbc-t1', title: 'One (group around t1)', description: '', status: 'group', comprised_of: ['t1'], generated: true },
            'no review flag on the todo: the wrapper has none either (default)');
        // The todo's own review flag is taken over (08_cex14); `default` or anything else is left out.
        const reviewOf = (flag: string): unknown => { const p = planWrapper(GROUP_MAIN, { ...t, reviewFlag: flag }, 'akbc'); return p.kind === 'wrap' ? p.wrapper.review : 'no wrap'; };
        assert.deepEqual([reviewOf('review'), reviewOf('no_review'), reviewOf('default'), reviewOf('yes')], ['review', 'no_review', undefined, undefined]);
        assert.equal(wrapperId('akbc', 't1', (id) => id === 'auto_akbc-t1' || id === 'auto_akbc-t1-2'), 'auto_akbc-t1-3', 'a taken id is numbered on');
        assert.deepEqual(planWrapper(GROUP_MAIN, { ...t, status: 'completed' }, 'akbc'), { kind: 'finished', reason: 'q/t1 is completed already: nothing to run' });
        assert.deepEqual(planWrapper(GROUP_MAIN, { quest: 'q', id: 'g', status: 'group' }, 'akbc'), { kind: 'none' }, 'a group runs directly');
        assert.deepEqual(planWrapper(TODO_MAIN, t, 'akbc'), { kind: 'none' });
        const releaseTodo = def({ id: 'rel_phase', categories: ['todo-execution'], input: { kind: 'release-todo' }, phases: [{ id: 'a', steps: [{ id: 's', prompt: 'S.' }] }] });
        for (const todo of [t, { quest: 'q', id: 'g', status: 'group' }]) {
            const r = planWrapper(releaseTodo, todo, 'akbc');
            assert.equal(r.kind, 'refuse');
            assert.match(r.kind === 'refuse' ? r.reason : '', /filed only by the release-todo tools/);
        }
        assert.deepEqual(planWrapper(releaseTodo, { quest: 'q', id: 'rp', status: 'group', groupKind: 'release_phase' }, 'akbc'), { kind: 'none' });
        assert.equal(processItemRefusal({ run: 'r1', process: { id: 'group_main', todo: 't1' }, def: GROUP_MAIN, todo: t }), undefined, 'a single todo through a group process is queued');
        // Its end.
        assert.equal(wrapperEnd('finish', 'completed', 2), 'complete');
        assert.equal(wrapperEnd('finish', 'in-progress', 2), 'cancel');
        assert.equal(wrapperEnd('removed', 'not-started', 0), 'delete');
        assert.equal(wrapperEnd('removed', 'completed', 1), 'cancel');
        // The variables and the placeholders.
        assert.deepEqual(pseudoVariables({ generated: true, comprisedOf: ['t1'] }), { 'todogroup-pseudo': 'true', 'todogroup-todo-count': '1' });
        const ctx = { todo: { quest: 'q', record: { id: 'auto_akbc-t1', status: 'group', generated: true, comprised_of: ['t1'] } } };
        assert.equal(resolveTodoFieldKey('todogroup-pseudo', ctx), 'true');
        assert.equal(resolveTodoFieldKey('todogroup-todo-count', ctx), '1');
        assert.equal(resolveTodoFieldKey('todogroup-pseudo', { group: { quest: 'q', record: { id: 'g', comprised_of: ['a', 'b'] } } }), 'false');
        assert.equal(resolveTodoFieldKey('todogroup-todo-count', undefined), '');
        // Archived with its member.
        const dir = fs.mkdtempSync(nodePath.join(nodePath.resolve(__dirname, '..', '..', '..', '..', '..', '..', 'ztmp'), 'vscode_extension_261209_04_cex6_archive-'));
        try {
            const file = nodePath.join(dir, 'todos.q.todo.yaml');
            fs.writeFileSync(file, [
                'todos:',
                '  - { id: t1, status: completed }',
                '  - { id: auto_akbc-t1, status: completed, generated: true, comprised_of: [t1] }',
                '  - { id: auto_akbc-t2, status: completed, generated: true, comprised_of: [t2] }',
                '  - { id: auto_akbc-t1-2, status: group, generated: true, comprised_of: [t1] }',
                '  - { id: t2, status: in-progress }',
            ].join('\n'));
            assert.deepEqual(completedWrappersOf(file, ['t1'], false), ['auto_akbc-t1'], 'a completed wrapper of the member; an open one stays');
            assert.deepEqual(completedWrappersOf(file, ['t2'], false), [], 'the member is not completed');
            assert.deepEqual(completedWrappersOf(file, ['t2'], true), ['auto_akbc-t2']);
        } finally { fs.rmSync(dir, { recursive: true, force: true }); }
    });

    test('PRIT-10: the run parameters an item sets (issue-input, 11_cex8)', () => {
        const { store, service } = memoryPorts({ 'UAM-alqaab': { status: 'in-progress', entries: [] }, 'UAM-alqabb': { status: 'in-progress', entries: [] } });
        // eslint-disable-next-line @typescript-eslint/naming-convention -- a run parameter's name
        const a = item('a', 'UAM-alqaab', 'issue_eval', { run: 'planning', process: { id: 'issue_eval', todo: 'UAM-alqaab', input: { kind: 'issue', issue: 'UAM-alqaab' }, variables: { 'issue-input': 'item', undeclared: 'x' } } });
        assert.deepEqual(service.start(a, 'q', [a], () => true), { kind: 'started', created: true });
        const entry = store.get('UAM-alqaab')!.entries[0];
        // eslint-disable-next-line @typescript-eslint/naming-convention -- a run parameter's name
        assert.deepEqual(entry.variables, { 'issue-input': 'item' }, 'only what the process declares');
        assert.equal(stackOf(store.get('UAM-alqaab')!.entries, 'issue_eval').levels[0].step, 'itm', 'the when: chooses the item\'s step');
        // eslint-disable-next-line @typescript-eslint/naming-convention -- a run parameter's name
        const b = item('b', 'UAM-alqabb', 'issue_eval', { run: 'planning', process: { id: 'issue_eval', todo: 'UAM-alqabb', variables: { 'issue-input': 'report' } } });
        service.start(b, 'q', [b], () => true);
        assert.equal(stackOf(store.get('UAM-alqabb')!.entries, 'issue_eval').levels[0].step, 'rep');
    });
});
