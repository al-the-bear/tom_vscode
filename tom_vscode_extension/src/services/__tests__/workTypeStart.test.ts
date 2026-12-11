/**
 * The work type applied when a queue item starts (collab_execution 05_cex3, services/workTypeStart.ts).
 *
 *   WTS-1 a TODO item with a todo process becomes a process item on its todo; a GROUP item takes its group's own
 *         `work_type` over the run's
 *   WTS-2 a queued prompt with a queued-prompt process becomes a process item on a prompt todo holding its text; a
 *         chat Send routed through the queue takes the chat-prompt process
 *   WTS-3 none, a run following a user-led process (prompts skipped), an excluded item: the item runs as it is
 *   WTS-4 an invalid work type stops it with an error and a USER NOTIFICATIONS entry
 *   WTS-5 looked up once: an item that has started keeps what it got
 *   WTS-7 a message item (07_cex2): work type none — as it is; a queued-prompt process — through it; between a long
 *         item's prompts — as it is (DP-401)
 *   WTS-6 the pin check: refused where nothing is looked up and where it does not fit; an agent's TODO pin that
 *         differs is a proposal the user picks (dismissed: not pinned); a user's pin and a prompt's are taken as given
 */

/* eslint-disable @typescript-eslint/naming-convention -- process definition and todo keys */

import test, { describe } from 'node:test';
import assert from 'node:assert/strict';

import { checkWorkTypePin, startWithWorkType, type WorkTypePinPorts, type WorkTypeStartItem, type WorkTypeStartPorts } from '../workTypeStart';
import type { WorkTypeProcess, WorkTypeSettings } from '../../utils/workType';

const P = (id: string, categories: string[], kind?: string): WorkTypeProcess =>
    ({ id, categories, ...(kind ? { input: { kind } } : {}) } as unknown as WorkTypeProcess);
const PROCESSES = [
    P('group_flow', ['todo-execution'], 'group'), P('todo_flow', ['todo-execution'], 'todo'),
    P('prompt_qa', ['queued-prompt-execution'], 'prompt'), P('chat_qa', ['chat-prompt-execution'], 'prompt'), P('design', ['user-process']),
];

function ports(o: { run?: WorkTypeSettings; quest?: WorkTypeSettings; lane?: string[]; todos?: Record<string, { work_type?: string; partOf: string[] }>; pick?: string } = {}) {
    const notes: Array<[string, string]> = [];
    const made: Array<{ itemId: string; prompt: string; session?: string }> = [];
    const picks: Array<{ title: string; items: string[] }> = [];
    const p: WorkTypeStartPorts & WorkTypePinPorts = {
        processes: () => PROCESSES,
        questMode: () => undefined,
        laneProcesses: () => o.lane ?? [],
        runWorkType: () => o.run,
        questWorkType: () => o.quest,
        todo: (q, id) => o.todos?.[`${q}/${id}`] ?? { partOf: [] },
        createPromptTodo: (itemId, prompt, session) => { made.push({ itemId, prompt, session }); return `prompt_abcd-${itemId}`; },
        notify: (title, message) => { notes.push([title, message]); },
        pick: async (x) => { picks.push({ title: x.title, items: x.items.map((i) => i.value) }); return o.pick; },
    };
    return { p, notes, made, picks };
}
const item = (o: Partial<WorkTypeStartItem>): WorkTypeStartItem => ({ id: 'i1', originalText: 'Do it', status: 'pending', run: 'chg1', repeatCount: 1, ...o });

describe('the work type at an item\'s start', () => {
    test('WTS-1: TODO and GROUP items', () => {
        const { p } = ports({ run: { todo: 'todo_flow' }, todos: { 'q/g1': { work_type: 'group_flow', partOf: [] } } });
        const todo = startWithWorkType(p, item({ repeatCount: 'todo:q/x1' }), 'q');
        assert.equal(todo.kind, 'process');
        assert.deepEqual(todo.kind === 'process' && todo.process, { id: 'todo_flow', todo: 'q/x1' });
        assert.equal(todo.kind === 'process' && todo.applied, 'todo_flow');
        const group = startWithWorkType(p, item({ repeatCount: 'group:q/g1' }), 'q');
        assert.deepEqual(group.kind === 'process' && group.process, { id: 'group_flow', todo: 'q/g1' }, 'the group\'s own work_type beats the run\'s');
        assert.equal(group.work.source, 'group');
    });

    test('WTS-2: a queued prompt and a chat Send', () => {
        const { p, made } = ports({ run: { queuedPrompt: 'prompt_qa' }, quest: { chatPrompt: 'chat_qa' } });
        const queued = startWithWorkType(p, item({ session: 'default@chg1' }), 'q');
        assert.equal(queued.kind, 'process');
        assert.deepEqual(queued.kind === 'process' && queued.process, { id: 'prompt_qa', todo: 'q/prompt_abcd-i1', input: { kind: 'prompt', text: 'Do it' } });
        assert.equal(queued.kind === 'process' && queued.promptTodo, 'prompt_abcd-i1');
        assert.deepEqual(made, [{ itemId: 'i1', prompt: 'Do it', session: 'default@chg1' }]);
        const chat = startWithWorkType(p, item({ id: 'c1', workTypeCategory: 'chatPrompt' }), 'q');
        assert.equal(chat.kind === 'process' && chat.process.id, 'chat_qa');
    });

    test('WTS-3: the item runs as it is', () => {
        const none = startWithWorkType(ports().p, item({ repeatCount: 'todo:q/x1' }), 'q');
        assert.deepEqual([none.kind, none.kind === 'plain' && none.applied], ['plain', 'none']);
        const { p, made } = ports({ run: { queuedPrompt: 'prompt_qa' }, lane: ['design'] });
        const skipped = startWithWorkType(p, item({}), 'q');
        assert.deepEqual([skipped.kind, skipped.kind === 'plain' && skipped.applied], ['plain', 'skipped']);
        assert.equal(made.length, 0, 'no prompt todo');
        const excluded = startWithWorkType(ports({ run: { queuedPrompt: 'prompt_qa' } }).p, item({ run: 'default' }), 'q');
        assert.deepEqual([excluded.kind, excluded.kind === 'plain' && excluded.applied], ['plain', undefined]);
    });

    test('WTS-7: a message item (07_cex2)', () => {
        const message = { message: true } as Partial<WorkTypeStartItem>;
        const none = startWithWorkType(ports().p, item({ ...message }), 'q');
        assert.deepEqual([none.kind, none.kind === 'plain' && none.applied], ['plain', 'none'], 'work type none: a plain prompt');
        const { p } = ports({ run: { queuedPrompt: 'prompt_qa' } });
        const processed = startWithWorkType(p, item({ ...message, id: 'm1' }), 'q');
        assert.equal(processed.kind === 'process' && processed.process.id, 'prompt_qa', 'under a queued-prompt process: through the lane\'s work type like any prompt');
        const inSlot = startWithWorkType(ports({ run: { queuedPrompt: 'prompt_qa' } }).p, item({ ...message, id: 'm2', inProcessSlot: true }), 'q');
        assert.deepEqual([inSlot.kind, inSlot.kind === 'plain' && inSlot.applied], ['plain', undefined], 'between a long item\'s prompts: a plain prompt (DP-401)');
    });

    test('WTS-4: an invalid work type', () => {
        const { p, notes } = ports({ run: { todo: 'gone' } });
        const r = startWithWorkType(p, item({ repeatCount: 'todo:q/x1' }), 'q');
        assert.equal(r.kind, 'error');
        assert.match(r.kind === 'error' ? r.message : '', /gone/);
        assert.equal(notes.length, 1);
        assert.match(notes[0][0], /invalid work type/);
        const pinned = startWithWorkType(ports().p, item({ workType: 'todo_flow' }), 'q');
        assert.equal(pinned.kind, 'error', 'a todo process pinned on a prompt');
    });

    test('WTS-5: looked up once', () => {
        const r = startWithWorkType(ports({ run: { todo: 'todo_flow' } }).p, item({ repeatCount: 'todo:q/x1', workTypeApplied: 'none' }), 'q');
        assert.deepEqual([r.kind, r.kind === 'plain' && r.applied], ['plain', undefined]);
    });

    test('WTS-6: the pin check', async () => {
        const base = { run: { todo: 'todo_flow' } as WorkTypeSettings };
        assert.equal((await checkWorkTypePin(ports(base).p, item({ run: 'default' }), 'q', 'prompt_qa', 'agent')).ok, false);
        const unfit = await checkWorkTypePin(ports(base).p, item({}), 'q', 'todo_flow', 'agent');
        assert.deepEqual([unfit.ok, !unfit.ok && unfit.code], [false, 'invalidWorkType']);
        const asked = ports({ ...base, pick: 'group_flow' });
        const proposal = await checkWorkTypePin(asked.p, item({ repeatCount: 'todo:q/x1' }), 'q', 'group_flow', 'agent');
        assert.deepEqual(proposal, { ok: true, value: 'group_flow', proposal: 'group_flow', asked: true });
        assert.equal(asked.picks[0].items[0], 'group_flow', 'the proposal first');
        assert.ok(asked.picks[0].items.includes('todo_flow') && asked.picks[0].items.includes('none'));
        const declined = await checkWorkTypePin(ports(base).p, item({ repeatCount: 'todo:q/x1' }), 'q', 'group_flow', 'agent');
        assert.deepEqual([declined.ok, !declined.ok && declined.code], [false, 'declined']);
        const same = ports(base);
        assert.deepEqual(await checkWorkTypePin(same.p, item({ repeatCount: 'todo:q/x1' }), 'q', 'todo_flow', 'agent'), { ok: true, value: 'todo_flow' });
        assert.equal(same.picks.length, 0, 'the same value asks nothing');
        const user = ports(base);
        assert.deepEqual(await checkWorkTypePin(user.p, item({ repeatCount: 'todo:q/x1' }), 'q', 'group_flow', 'user'), { ok: true, value: 'group_flow' });
        assert.deepEqual(await checkWorkTypePin(ports(base).p, item({}), 'q', 'prompt_qa', 'agent'), { ok: true, value: 'prompt_qa' }, 'a prompt pin is no proposal');
    });
});
