/**
 * The Q&A editor's Add and queue, the quest master's instruction and Needs attention's Create todo (rmcfollow8), on real
 * todo files in a sandbox: the entry-action runner (handlers/entryActionRunner.ts) with Add todo's real pickers
 * (handlers/todoAddFlow.ts) answered by a scripted picker port, the real walk lookup (utils/runningGroupTargets.ts
 * `walkTakingTodo`) over a stand-in queue, and a recording Queue todo.
 *
 *   AQ-1 Add and queue into an id group a queued `<prefix>*` walk walks: the todo gets the group's next free number and
 *        joins the walk — no second item queued
 *   AQ-2 File into group and queue into a group todo a queued GROUP item walks: in its `comprised_of`, joins the walk —
 *        no second item
 *   AQ-3 Add and queue into no walked group: queued as a TODO item where the user picks (the entry's run preselected,
 *        the queue-place switch); a dismissed pick leaves it filed and says so; Add todo alone queues nothing
 *   AQ-4 Send to quest master asks the user's instruction first: it stands above the prompt; an empty one leaves the
 *        prompt as it was; a cancelled one sends nothing
 *   AQ-5 Create todo on a Needs-attention item: title and description prefilled (the item's text and where it came
 *        from), edited, filed with Add todo's pickers; Close the item (preselected) closes it with the todo's id noted;
 *        Keep it open leaves it open with the note shown on its row; Create and queue queues the todo too; cancelled at
 *        any step: nothing written, the item as it was
 */

/* eslint-disable @typescript-eslint/naming-convention -- todo YAML keys */
import test, { after, beforeEach, describe } from 'node:test';
import assert from 'node:assert/strict';
import * as fs from 'fs';
import * as path from 'path';

const EXT_ROOT = path.resolve(__dirname, '..', '..', '..');
const SANDBOX = fs.realpathSync(fs.mkdtempSync(path.join(EXT_ROOT, '..', '..', '..', 'ztmp', 'vscode_extension_261230_rmcfollow8_addqueue-')));
const WS = path.join(SANDBOX, 'ws');
const HOME = path.join(SANDBOX, 'home');
function put(rel: string, text: string): void {
    const abs = path.join(WS, rel);
    fs.mkdirSync(path.dirname(abs), { recursive: true });
    fs.writeFileSync(abs, text);
}
put('.tom/tom_root.yaml', 'version: 1\n');
put('_ai/quests/q3/overview.q3.md', '# Q3\n');
put('_ai/quests/q3/todos.q3.todo.yaml', [
    'todos:',
    '  - id: grp1_x', '    title: Build work', '    status: group', '    priority: medium', '    comprised_of:', '      - m1_x',
    '  - id: m1_x', '    title: M1', '    status: in-progress', '    priority: medium',
    '  - id: wk1_x', '    title: W1', '    status: completed', '    priority: medium',
    '  - id: wk2_x', '    title: W2', '    status: not-started', '    priority: medium',
    '',
].join('\n'));
fs.mkdirSync(HOME, { recursive: true });
process.env.HOME = HOME;
process.env.USERPROFILE = HOME;

import { installVscodeStub } from '../../tools/__tests__/_vscode-stub.js';
const vscodeStub = installVscodeStub({ workspaceFolders: [WS] });
(vscodeStub.stub.workspace as Record<string, unknown>).workspaceFile = { fsPath: path.join(WS, 'q3.code-workspace'), scheme: 'file' };

import { setExtensionPath } from '../handler_shared.js';
import { findTodoById, readAllTodos } from '../../managers/questTodoManager.js';
import { addTodoWithPickers } from '../todoAddFlow.js';
import { performEntryAction, setEntryActionPorts, type EntryActionPorts } from '../entryActionRunner.js';
import { attentionRows, performAttentionAction } from '../qaAttention.js';
import * as attention from '../../services/attentionStore.js';
import { CREATE_TODO_ACTION_ID, withUserInstruction, type EntryAction } from '../../utils/entryActions.js';
import { walkTakingTodo } from '../../utils/runningGroupTargets.js';
import type { PickerPort } from '../../utils/pageHost.js';
import type { QueueItemForMarks } from '../../utils/todoQueueMarks.js';
import { registerLiveHostPorts } from '../hostPortsLive.js';
registerLiveHostPorts();
setExtensionPath(EXT_ROOT);
attention.setAttentionRoot(path.join(SANDBOX, 'attention'));

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Json = any;

/**
 * A picker port answering from a script: a pick by label part (`.`: the preselected row), a text by its value (`=`: the
 * prefilled one); undefined cancels. Every request recorded.
 */
function scripted(script: Array<string | undefined>, asked: Json[]): PickerPort {
    return {
        pick: async (req: Json) => {
            asked.push({ kind: 'pick', title: req.title, labels: req.items.map((i: Json) => i.label), active: req.items.find((i: Json) => i.active)?.label });
            const a = script.shift();
            if (a === undefined) { return undefined; }
            return a === '.' ? req.items.find((i: Json) => i.active) : req.items.find((i: Json) => !i.separator && String(i.label).includes(a));
        },
        input: async (req: Json) => {
            asked.push({ kind: 'input', title: req.title, value: req.value, multiline: req.multiline === true });
            const a = script.shift();
            if (a === undefined) { return undefined; }
            return a === '=' ? req.value : a;
        },
        confirm: async () => true,
    };
}

let queueItems: QueueItemForMarks[] = [];
const queued: Json[] = [];
const prompts: Json[] = [];
let queueAnswer: Json = { ok: true, where: 'run default of q3, at the end' };
let asked: Json[] = [];
let script: Array<string | undefined> = [];
const ports: EntryActionPorts = {
    runInTerminal: () => undefined,
    copy: async () => undefined,
    where: async (quest, run) => ({ quest, run }),
    queuePrompt: async (quest, choice, text) => { prompts.push({ quest, run: choice.run, text }); return { ok: true, where: `${quest}/${choice.run}` }; },
    queueTodo: async (quest, id, run, position) => { queued.push([quest, id, run, position]); return queueAnswer; },
    addTodo: (source, preset) => addTodoWithPickers(source, preset, ports.picker!()),
    walkTaking: (quest, id) => walkTakingTodo(quest, id, queueItems, readAllTodos(quest)),
    picker: () => scripted(script, asked),
    who: () => ({ window: 'w', host: 'h' }),
    windowQuest: () => 'q3',
};
setEntryActionPorts(ports);
beforeEach(() => { queueItems = []; queued.length = 0; prompts.length = 0; asked = []; script = []; queueAnswer = { ok: true, where: 'run default of q3, at the end' }; });
after(() => {
    setEntryActionPorts(undefined);
    attention.setAttentionRoot(undefined);
    vscodeStub.restore();
    fs.rmSync(SANDBOX, { recursive: true, force: true });
});

const suggest = (id: string, title: string): EntryAction => ({ id: 'add', label: 'Add it', kind: 'suggestTodo', quest: 'q3', record: { id, title, description: `${title}. DONE WHEN done.`, status: 'not-started', priority: 'medium' } });

describe('Add and queue, the quest master\'s instruction, Create todo', () => {
    test('AQ-1: into an id group a queued <prefix>* walk walks — joins the walk, no second item', async () => {
        queueItems = [{ id: 'i1', status: 'sending', repeatCount: 'wk*' }];
        script = ['=', 'Into an id group', 'wk'];
        const r = await performEntryAction(suggest('fix_alßk-parser', 'Fix the parser'), { quest: 'q3', run: 'default' }, ports, undefined, { andQueue: true });
        assert.ok(r.ok, JSON.stringify(r));
        assert.match(r.todoId ?? '', /^wk3-fix_alßk-parser$/, 'the group\'s next free number, the rest of its id kept');
        assert.ok(findTodoById('q3', r.todoId!), 'filed');
        assert.match(r.message, /It joined the walk of the id group wk\* \(running · #1 run default\): not queued again\./);
        assert.deepEqual(queued, [], 'no second item');
    });

    test('AQ-2: into a group todo a queued GROUP item walks — in comprised_of, no second item', async () => {
        queueItems = [{ id: 'i2', status: 'pending', repeatCount: 'group:q3/grp1_x' }];
        script = ['='];
        const action: EntryAction = { ...suggest('grp2_alßk-follow', 'Follow up'), id: 'grp', kind: 'fileIntoGroup', group: 'grp1_x' };
        const r = await performEntryAction(action, { quest: 'q3' }, ports, undefined, { andQueue: true });
        assert.ok(r.ok, JSON.stringify(r));
        assert.deepEqual(findTodoById('q3', 'grp1_x')!.comprised_of, ['m1_x', 'grp2_alßk-follow']);
        assert.match(r.message, /It joined the walk of the group todo grp1_x "Build work" \(queued · #1 run default\): not queued again\./);
        assert.deepEqual(queued, []);
    });

    test('AQ-3: into no walked group — queued as a TODO item where picked; Add alone queues nothing', async () => {
        queueItems = [{ id: 'i1', status: 'sending', repeatCount: 'wk*' }];
        script = ['=', 'As it is'];
        const r = await performEntryAction(suggest('solo_alßk-alone', 'Alone'), { quest: 'q3', run: 'r7' }, ports, undefined, { andQueue: true });
        assert.ok(r.ok, JSON.stringify(r));
        assert.deepEqual(queued, [['q3', 'solo_alßk-alone', 'r7', undefined]], 'the entry\'s run preselected, the queue-place switch');
        assert.match(r.message, /Todo solo_alßk-alone added to quest q3 \(as it is\)\. Queued in run default of q3, at the end\./);
        queueAnswer = { cancelled: true };
        script = ['=', 'As it is'];
        const kept = await performEntryAction(suggest('solo_alßk-kept', 'Kept'), { quest: 'q3' }, ports, undefined, { andQueue: true });
        assert.ok(kept.ok, 'filed all the same');
        assert.match(kept.message, /It was not queued \(no target picked\)\./);
        queued.length = 0;
        script = ['=', 'As it is'];
        const plain = await performEntryAction(suggest('solo_alßk-plain', 'Plain'), { quest: 'q3' }, ports);
        assert.ok(plain.ok);
        assert.deepEqual(queued, [], 'Add todo alone queues nothing');
    });

    test('AQ-4: Send to quest master asks the user\'s instruction first', async () => {
        const action: EntryAction = { id: 'qm', label: 'Ask the master', kind: 'sendToQuestMaster', quest: 'q3', prompt: 'Look at it.' };
        script = ['File a todo for it\nand queue it after the current group'];
        const r = await performEntryAction(action, {}, ports);
        assert.ok(r.ok, JSON.stringify(r));
        assert.deepEqual([asked[0].kind, asked[0].value, asked[0].multiline], ['input', '', true], 'a multi-line text, empty at first');
        assert.equal(prompts[0].run, 'quest-master');
        assert.equal(prompts[0].text, '**The user\'s instruction:**\n\nFile a todo for it\nand queue it after the current group\n\n---\n\nLook at it.');
        assert.equal(prompts[0].text, withUserInstruction('Look at it.', 'File a todo for it\nand queue it after the current group'));
        script = [''];
        await performEntryAction(action, {}, ports);
        assert.equal(prompts[1].text, 'Look at it.', 'an empty instruction: the prompt as it was');
        script = [undefined];
        const cancelled = await performEntryAction(action, {}, ports);
        assert.deepEqual([cancelled.ok, prompts.length], [false, 2], 'cancelled: nothing sent');
    });

    test('AQ-5: Create todo on a Needs-attention item', async () => {
        const post = (title: string): string => {
            const p = attention.postAttentionItem({ title, text: 'The build is **red**.', mode: 'notify', source: { host: 'bigbeast', quest: 'q3', run: 'r5', script: 'tom_ci' } });
            assert.ok(p.ok, JSON.stringify(p));
            return p.ok ? p.item.id : '';
        };
        const id = post('CI is red');
        const row = attentionRows().find((r) => r.id === id)!;
        assert.ok(row.actions.some((a) => a.id === CREATE_TODO_ACTION_ID && a.label === 'Create todo…'), 'the built-in action');
        script = ['=', '=', '.', 'ci1_alßk-red', 'As it is'];
        const r = await performAttentionAction(id, CREATE_TODO_ACTION_ID, () => 'w');
        assert.ok(r.ok, JSON.stringify(r));
        assert.deepEqual(asked.slice(0, 3).map((a) => a.kind), ['input', 'input', 'pick']);
        assert.equal(asked[0].value, 'CI is red', 'the title prefilled');
        assert.match(asked[1].value, /^The build is \*\*red\*\*\.\n\nFrom the Needs-attention item .* \(.*; host bigbeast, quest q3, run r5, script tom_ci\)\.$/, 'the description: its text and where it came from');
        assert.equal(asked[1].multiline, true);
        assert.equal(asked[2].active, '$(check) Close the item', 'Close the item preselected');
        const todo = findTodoById('q3', 'ci1_alßk-red')!;
        assert.deepEqual([todo.title, todo.status, todo.priority], ['CI is red', 'not-started', 'medium']);
        assert.match(String(todo.description), /host bigbeast, quest q3, run r5, script tom_ci/);
        const closed = attention.readAttentionEntry(id)!;
        assert.equal(closed.closed, true, 'the item is closed');
        assert.deepEqual(closed.item.todos, ['ci1_alßk-red'], 'with the todo\'s id noted');
        assert.match(r.message, /The item is closed\./);
        assert.deepEqual(queued, []);

        // Create and queue, the item kept open: the note shows on its row.
        const open = post('Disk full');
        script = ['Free the disk', 'Remove old builds. DONE WHEN 20 GB free.', 'Keep it open', 'disk1_alßk-free', 'As it is'];
        const q = await performAttentionAction(open, CREATE_TODO_ACTION_ID, () => 'w', undefined, { andQueue: true });
        assert.ok(q.ok, JSON.stringify(q));
        assert.equal(findTodoById('q3', 'disk1_alßk-free')!.description, 'Remove old builds. DONE WHEN 20 GB free.', 'edited');
        assert.deepEqual(queued, [['q3', 'disk1_alßk-free', 'r5', undefined]], 'queued, the item\'s run preselected');
        assert.equal(attention.readAttentionEntry(open)!.closed, false, 'kept open');
        assert.deepEqual(attentionRows().find((x) => x.id === open)!.todos, ['disk1_alßk-free'], 'the row shows it was taken up');
        assert.match(q.message, /Queued in run default of q3, at the end\. The item stays open\./);

        // Cancelled at any step: nothing written, the item as it was.
        const before = readAllTodos('q3').length;
        for (const s of [[undefined], ['=', undefined], ['=', '=', undefined], ['=', '=', '.', undefined]]) {
            const keep = post(`Cancel ${s.length}`);
            script = [...s];
            const c = await performAttentionAction(keep, CREATE_TODO_ACTION_ID, () => 'w');
            assert.deepEqual([c.ok, c.cancelled], [false, true], JSON.stringify(s));
            assert.equal(attention.readAttentionEntry(keep)!.closed, false);
            assert.equal(attention.readAttentionEntry(keep)!.item.todos, undefined);
        }
        assert.equal(readAllTodos('q3').length, before, 'nothing written');
    });
});
