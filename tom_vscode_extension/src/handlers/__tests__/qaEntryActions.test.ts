/**
 * The Q&A editor's one action set on every kind of entry (qaactions1): the runner (handlers/entryActionRunner.ts) and
 * each tab of the page (handlers/qaPanel-handler.ts `entryAction`, handlers/qaAttention.ts), the pickers stood in by
 * fake ports that record what they are asked.
 *
 *   QEA-1 the runner, kind by kind: Add todo (the entry's quest and filed_by), File into group (the group preset, or
 *         picked), Queue todo (the todo's quest; the entry's run only when the entry is of that quest; the action's
 *         place), Send prompt and Send to quest master (asked with the place step; the action's quest and run, else
 *         the entry's; `quest-master`), an answer, run, copy; a cancelled pick queues nothing; a target in another
 *         quest with each place goes there
 *   QEA-2 the Answers tab: an answer's actions (tomAi_answerUser `actions`, checked; an incomplete record refused)
 *         and the editor's Send to quest master, each run with the answer's quest and run preselected; cancel: nothing
 *   QEA-3 the Questions tab: an open question's actions (askUser `actions`, carried by the pending ask; a list that
 *         does not read asks nothing); its `answer` answers the ask with its label; a queuing action leaves it open
 *   QEA-4 the Decisions tab: Queue todo (its todo, the queue-place switch) and Send to quest master; cancel: nothing
 *   QEA-5 the Suggested todos tab: a suggestion's actions (tomAi_suggestTodo `actions`, checked, stored with it), File into group (marks the
 *         suggestion added; cancelled: it stays), an answer's suggested todo filed into a group (marked added there)
 *   QEA-7 every kind on every tab: each of the eight kinds attached to an answer (tomAi_answerUser; `answer` refused:
 *         nothing to answer), an open question (tomAi_askUser; `answer` answers it), a decision (tomAi_createQuestTodo
 *         `decisions[].actions`, checked; `answer` writes the decision), a suggestion (`answer` refused) and a
 *         Needs-attention item (`answer` recorded) runs the same way: Add todo, File into group (the group preset), Queue
 *         todo, Send prompt and Send to quest master (asked with the place step, the entry's quest preselected), run, copy
 *   QEA-6 the Needs attention tab: the item's actions of the new kinds and the editor's Send to quest master (which
 *         answers nothing and leaves the item open); a todo record of an action is checked when posted
 */

/* eslint-disable @typescript-eslint/naming-convention -- todo YAML keys */
import { describe, test, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import * as fs from 'fs';
import * as path from 'path';

const EXT = path.resolve(__dirname, '..', '..', '..');
const SANDBOX = fs.realpathSync(fs.mkdtempSync(path.join(EXT, '..', '..', '..', 'ztmp', 'vscode_extension_261217_qaactions1_')));
const WS = path.join(SANDBOX, 'ws');
const GS = path.join(SANDBOX, 'global-storage');
const QUEST = 'q1';
fs.mkdirSync(path.join(SANDBOX, '.tom'), { recursive: true });
fs.writeFileSync(path.join(SANDBOX, '.tom', 'tom_root.yaml'), 'root: true\n');
for (const q of [QUEST, 'q2']) { fs.mkdirSync(path.join(WS, '_ai', 'quests', q), { recursive: true }); }
fs.mkdirSync(path.join(WS, '.tom'), { recursive: true });
fs.mkdirSync(GS, { recursive: true });
process.env.HOME = path.join(SANDBOX, 'home');
process.env.USERPROFILE = process.env.HOME;
fs.mkdirSync(process.env.HOME, { recursive: true });

import { installVscodeStub } from '../../tools/__tests__/_vscode-stub.js';

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Json = any;
const vs = installVscodeStub({ workspaceFolders: [WS], methodOverrides: { showWarningMessage: async () => undefined, showErrorMessage: async () => undefined } });
const stub = vs.stub as Json;
stub.workspace.workspaceFile = { fsPath: path.join(WS, `${QUEST}.code-workspace`), scheme: 'file' };

import { setExtensionPath } from '../handler_shared.js';
import { WsPaths } from '../../utils/workspacePaths.js';
import { configureAnswersStore, answersDir } from '../../services/userAnswersStore.js';
import { configureNotificationLog } from '../../services/notificationLog.js';
import { ANSWER_USER_TOOL } from '../../tools/chat-enhancement-tools.js';
import { initQaPanel, showAnswers } from '../qaPanel-handler.js';
import { readAnswer } from '../../utils/userAnswers.js';
import { createTodoFromJson, todoFileFormOf } from '../../managers/questTodoManager.js';
import { fileSuggestedTodo, listSuggestedTodos } from '../../managers/suggestedTodoStore.js';
import { userInteractions } from '../../services/userInteractions.js';
import { registerLiveHostPorts } from '../hostPortsLive.js';
import { performEntryAction, setEntryActionPorts, type EntryActionPorts } from '../entryActionRunner.js';
import * as attention from '../../services/needsAttention.js';
import { needsAttentionImpl, type NeedsAttentionPorts } from '../../tools/needs-attention-tools.js';
import type { EntryAction } from '../../utils/entryActions.js';
import { askUserImpl, type AskUserDeps } from '../../tools/ask-user-tool.js';
import { AskUserRegistry, type PendingAsk } from '../../services/askUserRegistry.js';
import { suggestTodoImpl, type SuggestedTodoPorts } from '../../tools/suggested-todo-tools.js';
import { liveQuestTodoDeps } from '../../tools/chat-enhancement-tools.js';
import { createQuestTodoImpl } from '../../tools/quest-todo-tools.js';
import { findTodoById } from '../../managers/questTodoManager.js';
registerLiveHostPorts();

setExtensionPath(EXT);
assert.ok(fs.realpathSync(WsPaths.aiRoot ?? '/').startsWith(SANDBOX), `the _ai root is in the sandbox: ${WsPaths.aiRoot}`);
configureAnswersStore(GS, () => WsPaths.aiRoot);
configureNotificationLog(path.join(GS, 'notifications.jsonl'), { windowId: () => 'w-test', quest: () => QUEST, run: () => 'default', who: () => ({ kind: 'agent' }) } as never);
const context = { subscriptions: [] as Array<{ dispose(): void }>, extensionPath: EXT, globalStorageUri: { fsPath: GS } };
initQaPanel(context as never);
after(() => {
    setEntryActionPorts(undefined);
    for (const s of context.subscriptions) { s.dispose(); }
    configureAnswersStore(undefined, undefined);
    configureNotificationLog(undefined, undefined);
    fs.rmSync(SANDBOX, { recursive: true, force: true });
});

const tick = (ms = 20): Promise<void> => new Promise((r) => setTimeout(r, ms));
const panels = (): Json[] => stub.window.__webviewPanels as Json[];
const page = (): Json => panels()[panels().length - 1];
const lastState = (): Json => [...page().webview.__posted].reverse().find((m: Json) => m.type === 'state');
const send = async (m: Json): Promise<void> => { page().webview.__receive(m); await tick(); };

/** What the pickers were asked, and what they answer. */
const calls: Json[][] = [];
let whereAnswer: (quest: string, run: string) => Json = (quest, run) => ({ quest, run });
let todoAnswer: Json = { ok: true, where: 'queued' };
let addAnswer: Json = { ok: true, todoId: 'x9_alql-added', quest: QUEST, where: 'a member of the group todo g1' };
const ports: EntryActionPorts = {
    runInTerminal: (a) => { calls.push(['run', a.command, a.cwd]); },
    copy: async (t) => { calls.push(['copy', t]); },
    where: async (quest, run, title, opts) => { calls.push(['where', quest, run, title, opts]); return whereAnswer(quest, run); },
    queuePrompt: async (quest, choice, text) => { calls.push(['queuePrompt', quest, choice, text]); return { ok: true, where: `${quest}/${choice.run}` }; },
    queueTodo: async (quest, id, run, position) => { calls.push(['queueTodo', quest, id, run, position]); return todoAnswer; },
    addTodo: async (source, preset) => { calls.push(['addTodo', source.quest, source.todo.id, source.filedBy, preset]); return addAnswer; },
    who: () => ({ window: 'w-test', host: 'h' }),
    windowQuest: () => QUEST,
    // The quest master's instruction (qmtextarea1): the page's text area, left empty here (the entry alone).
    askInstruction: async () => '',
};
setEntryActionPorts(ports);
beforeEach(() => {
    calls.length = 0;
    whereAnswer = (quest, run) => ({ quest, run });
    todoAnswer = { ok: true, where: 'queued' };
    addAnswer = { ok: true, todoId: 'x9_alql-added', quest: QUEST, where: 'a member of the group todo g1' };
});

const RECORD = (id: string): Json => ({ id, title: `Todo ${id}`, description: `Do ${id}.\n\nDONE WHEN: done.`, status: 'not-started', priority: 'medium' });
const click = (tab: string, key: string, action: string): Promise<void> => send({ type: 'entryAction', tab, key, action });
const ids = (actions: Json[]): string[] => actions.map((a: Json) => `${a.id}:${a.kind}`);

describe('the Q&A editor\'s entry actions (qaactions1)', () => {
    test('QEA-1: the runner, kind by kind', async () => {
        const ctx = { quest: QUEST, run: 'r3', filedBy: { quest: QUEST, run: 'r3' } };
        const run = (a: Json, c: Json = ctx): Promise<Json> => performEntryAction(a as EntryAction, c, ports);
        assert.match((await run({ id: 'a', label: 'Add', kind: 'suggestTodo', record: RECORD('s1') })).message, /Todo x9_alql-added added to quest q1/);
        assert.deepEqual(calls.pop(), ['addTodo', QUEST, 's1', ctx.filedBy, undefined], 'Add todo\'s pickers, filed as the entry\'s agent filed it');
        await run({ id: 'b', label: 'G', kind: 'fileIntoGroup', record: RECORD('s2'), group: 'g1', quest: 'q2' });
        assert.deepEqual(calls.pop(), ['addTodo', 'q2', 's2', ctx.filedBy, { groupTodo: true, group: 'g1' }]);
        await run({ id: 'b', label: 'G', kind: 'fileIntoGroup', record: RECORD('s3') });
        assert.deepEqual(calls.pop(), ['addTodo', QUEST, 's3', ctx.filedBy, { groupTodo: true }], 'no group: picked');
        addAnswer = { ok: false, cancelled: true };
        assert.deepEqual(await run({ id: 'b', label: 'G', kind: 'fileIntoGroup', record: RECORD('s3') }), { ok: false, cancelled: true, message: 'Not added.' });
        // Queue todo: the entry's run only in the todo's own quest; the action's place.
        await run({ id: 'c', label: 'Q', kind: 'queueTodo', todo: 'q1/t1' });
        assert.deepEqual(calls.pop(), ['queueTodo', 'q1', 't1', 'r3', undefined]);
        await run({ id: 'c', label: 'Q', kind: 'queueTodo', todo: 'q2/t1', position: 'top' });
        assert.deepEqual(calls.pop(), ['queueTodo', 'q2', 't1', undefined, 'top'], 'another quest\'s todo: its own default run; the place given');
        todoAnswer = { cancelled: true };
        const cancelledTodo = await run({ id: 'c', label: 'Q', kind: 'queueTodo', todo: 'q1/t1' });
        assert.equal(cancelledTodo.cancelled, true);
        // Send prompt: the place step; the action's quest and run, else the entry's.
        await run({ id: 'd', label: 'P', kind: 'sendPrompt', prompt: 'go', position: 'next' });
        assert.deepEqual(calls.slice(-2), [['where', QUEST, 'r3', 'Send prompt: P', { askPosition: true, position: 'next' }], ['queuePrompt', QUEST, { quest: QUEST, run: 'r3' }, 'go']]);
        await run({ id: 'd', label: 'P', kind: 'sendPrompt', prompt: 'go', quest: 'q2', run: 'r5' });
        assert.deepEqual(calls[calls.length - 2], ['where', 'q2', 'r5', 'Send prompt: P', { askPosition: true }]);
        // Send to quest master: the quest-master run preselected; another quest's place.
        whereAnswer = () => ({ quest: 'q2', run: 'quest-master', position: 'top' });
        await run({ id: 'e', label: 'M', kind: 'sendToQuestMaster', prompt: 'look' });
        assert.deepEqual(calls.slice(-2), [['where', QUEST, 'quest-master', `Send to the quest master of ${QUEST}`, { askPosition: true }], ['queuePrompt', 'q2', { quest: 'q2', run: 'quest-master', position: 'top' }, 'look']]);
        for (const position of ['next', undefined]) {
            whereAnswer = () => ({ quest: 'q2', run: 'r7', ...(position ? { position } : {}) });
            await run({ id: 'd', label: 'P', kind: 'sendPrompt', prompt: 'x' });
            assert.deepEqual(calls[calls.length - 1], ['queuePrompt', 'q2', { quest: 'q2', run: 'r7', ...(position ? { position } : {}) }, 'x'], `another quest at ${position ?? 'the end'}`);
        }
        whereAnswer = () => undefined;
        const before = calls.length;
        assert.equal((await run({ id: 'e', label: 'M', kind: 'sendToQuestMaster', prompt: 'look' })).cancelled, true);
        assert.equal(calls.length, before + 1, 'cancelled: asked, nothing queued');
        assert.match((await run({ id: 'e', label: 'M', kind: 'sendToQuestMaster', prompt: 'x' }, {}, )).message, /no target picked|No quest/);
        // The others.
        assert.deepEqual(await run({ id: 'f', label: 'Yes', kind: 'answer' }), { ok: true, answered: true, message: 'Answered: Yes.' });
        await run({ id: 'g', label: 'R', kind: 'run', command: 'make', cwd: '/w' });
        assert.deepEqual(calls.pop(), ['run', 'make', '/w']);
        await run({ id: 'h', label: 'C', kind: 'copy', command: 'make' });
        assert.deepEqual(calls.pop(), ['copy', 'make']);
        const noAdd = { ...ports, addTodo: undefined };
        assert.equal((await performEntryAction({ id: 'a', label: 'A', kind: 'suggestTodo', record: RECORD('s4') }, ctx, noAdd)).ok, false);
    });

    test('QEA-2: the Answers tab', async () => {
        const bad = JSON.parse(await ANSWER_USER_TOOL.execute({ title: 'Bad', answer: 'x', actions: [{ id: 'a', label: 'A', kind: 'suggestTodo', record: { id: 'nodesc1' } }] } as never) as string);
        assert.equal(bad.ok, false, 'an incomplete record refuses the answer');
        assert.match(bad.error, /action a \(nodesc1\)/);
        const badKind = JSON.parse(await ANSWER_USER_TOOL.execute({ title: 'Bad', answer: 'x', actions: [{ id: 'a', label: 'A', kind: 'reboot' }] } as never) as string);
        assert.match(badKind.error, /actions: action a: `kind` is one of/);
        const r = JSON.parse(await ANSWER_USER_TOOL.execute({
            title: 'Why slow?', answer: 'Because of x.',
            actions: [
                { id: 'go', label: 'Go on', kind: 'sendPrompt', prompt: 'Go on with x.', position: 'top' },
                { id: 'q', label: 'Queue it', kind: 'queueTodo', todo: 'q1/t9' },
                { id: 'add', label: 'Add it', kind: 'suggestTodo', record: RECORD('a1_alql-from-answer') },
            ],
        } as never) as string);
        assert.equal(r.ok, true, JSON.stringify(r));
        assert.equal(r.actions, 3);
        const stored = readAnswer(answersDir()!, r.id)!;
        assert.equal(stored.actions?.length, 3);
        showAnswers({ id: r.id });
        await tick();
        await send({ type: 'tab', tab: 'answers' });
        const sel = lastState().selected;
        assert.equal(sel.title, 'Why slow?');
        assert.deepEqual(ids(sel.actions), ['go:sendPrompt', 'q:queueTodo', 'add:suggestTodo', 'builtin-questMaster:sendToQuestMaster'], 'the agent\'s, then the editor\'s');
        assert.match(sel.actions[0].detail, /at the top of the queue/);
        await click('questions', sel.key, 'go');
        assert.deepEqual(calls.slice(-2), [['where', QUEST, stored.run, 'Send prompt: Go on', { askPosition: true, position: 'top' }], ['queuePrompt', QUEST, { quest: QUEST, run: stored.run }, 'Go on with x.']], 'the answer\'s quest and run preselected');
        await click('questions', sel.key, 'q');
        assert.deepEqual(calls[calls.length - 1], ['queueTodo', 'q1', 't9', stored.run, undefined]);
        await click('questions', sel.key, 'add');
        assert.deepEqual(calls[calls.length - 1].slice(0, 3), ['addTodo', QUEST, 'a1_alql-from-answer']);
        assert.deepEqual(calls[calls.length - 1][3], stored.filedBy, 'filed by the answering agent');
        await click('questions', sel.key, 'builtin-questMaster');
        assert.deepEqual(calls[calls.length - 2].slice(0, 3), ['where', QUEST, 'quest-master']);
        assert.match(calls[calls.length - 1][3], /forwards an answer[\s\S]*> Because of x\./);
        whereAnswer = () => undefined;
        const n = calls.length;
        await click('questions', sel.key, 'go');
        assert.equal(calls.length, n + 1, 'cancel: nothing queued');
        await click('questions', sel.key, 'gone');
        assert.equal(calls.length, n + 1, 'an action the entry does not carry runs nothing');
    });

    test('QEA-3: the Questions tab — an open question\'s actions', async () => {
        const got: Json[] = [];
        const close = userInteractions.add({
            id: 'ask-qea3', kind: 'question', run: 'r2', createdAt: Date.now(), title: 'Go on?',
            data: { requestId: 'ask-qea3', questions: ['Go on?'], actions: [{ id: 'yes', label: 'Yes, go', kind: 'answer' }, { id: 'q', label: 'Queue', kind: 'queueTodo', todo: 'q1/t1' }] },
            respond: (m: Json) => { got.push(m); },
        } as never);
        try {
            await send({ type: 'tab', tab: 'questions' });
            const row = lastState().questions.find((q: Json) => q.title === 'Go on?');
            await send({ type: 'select', key: row.key });
            const sel = lastState().selected;
            assert.equal(sel.live.mine, true);
            assert.deepEqual(ids(sel.actions), ['yes:answer', 'q:queueTodo', 'builtin-questMaster:sendToQuestMaster']);
            await click('questions', sel.key, 'q');
            assert.deepEqual(calls[calls.length - 1], ['queueTodo', 'q1', 't1', 'r2', undefined], 'the ask\'s run preselected');
            assert.equal(got.length, 0, 'a queuing action answers nothing');
            await click('questions', sel.key, 'yes');
            assert.equal(got.length, 1);
            assert.deepEqual([got[0].type, got[0].requestId, got[0].text], ['submit', 'ask-qea3', 'Yes, go'], 'answered with its label');
        } finally {
            close();
        }
        // tomAi_askUser: its actions reach the ask; a list that does not read asks nothing.
        const registry = new AskUserRegistry({ setTimer: () => 0 as never, clearTimer: () => undefined, genId: () => 'ask-x', now: () => 0 });
        const opened: PendingAsk[] = [];
        const deps: AskUserDeps = { registry, loadConfig: () => ({ maxWaitMinutes: 0, fallbackPrompt: 'F' }), onOpen: (p) => { opened.push(p); }, onResolve: () => undefined };
        assert.match(await askUserImpl(deps, { questions: ['Go?'], actions: [{ id: 'a', label: 'A', kind: 'reboot' }] }), /^askUser error: actions: action a: `kind` is one of/);
        assert.equal(opened.length, 0);
        const call = askUserImpl(deps, { questions: ['Go?'], actions: [{ id: 'yes', label: 'Yes', kind: 'answer' }] });
        assert.deepEqual(opened[0].actions, [{ id: 'yes', label: 'Yes', kind: 'answer' }]);
        registry.submit('ask-x', 'Yes', 'vscode');
        assert.equal(await call, 'Yes');
    });

    test('QEA-4: the Decisions tab', async () => {
        createTodoFromJson(QUEST, { ...RECORD('d1_alql-pick'), status: 'decision-needed', decisions: [{ summary: 'Which way', decision_needed: 'Which way? (a) left (b) right' }] } as never);
        await send({ type: 'tab', tab: 'decisions' });
        const t = lastState().decisions.find((d: Json) => d.todoId === 'd1_alql-pick');
        assert.deepEqual(ids(t.actions), ['builtin-queueTodo:queueTodo', 'builtin-questMaster:sendToQuestMaster']);
        await click('decisions', t.key, 'builtin-queueTodo');
        assert.deepEqual(calls[calls.length - 1], ['queueTodo', QUEST, 'd1_alql-pick', undefined, undefined], 'its todo, the queue-place switch');
        await click('decisions', t.key, 'builtin-questMaster');
        assert.match(calls[calls.length - 1][3], /forwards a todo waiting for decisions[\s\S]*\(todo d1_alql-pick\)[\s\S]*> - Which way/);
        todoAnswer = { cancelled: true };
        whereAnswer = () => undefined;
        const n = calls.length;
        await click('decisions', t.key, 'builtin-queueTodo');
        await click('decisions', t.key, 'builtin-questMaster');
        assert.deepEqual(calls.slice(n).map((c) => c[0]), ['queueTodo', 'where'], 'cancelled: asked, nothing queued');
    });

    test('QEA-5: the Suggested todos tab', async () => {
        assert.equal(fileSuggestedTodo('q2', RECORD('s5_alql-sug'), { quest: QUEST, run: 'r4' }, 'seen', undefined,
            [{ id: 'm', label: 'Ask the master', kind: 'sendToQuestMaster', prompt: 'Is this needed?' }]).ok, true);
        const entry = listSuggestedTodos(['q2'], 'open').find((e) => e.todo.id === 's5_alql-sug')!;
        assert.deepEqual(entry.actions?.map((a) => a.id), ['m'], 'stored with the suggestion');
        assert.equal(entry.todo.notes, undefined, 'its note line is the store\'s, never the todo\'s');
        await send({ type: 'filter', filter: { scope: 'all', selected: [] } });
        await send({ type: 'tab', tab: 'suggested' });
        let row = lastState().suggested.find((r: Json) => r.id === 's5_alql-sug');
        assert.deepEqual(ids(row.actions), ['m:sendToQuestMaster', 'builtin-fileIntoGroup:fileIntoGroup', 'builtin-questMaster:sendToQuestMaster']);
        await click('suggested', row.key, 'm');
        assert.deepEqual(calls.slice(-2).map((c) => c.slice(0, 3)), [['where', 'q2', 'quest-master'], ['queuePrompt', 'q2', { quest: 'q2', run: 'quest-master' }]]);
        addAnswer = { ok: false, cancelled: true };
        await click('suggested', row.key, 'builtin-fileIntoGroup');
        const filed = calls[calls.length - 1];
        assert.deepEqual([filed[0], filed[1], filed[2], filed[3].quest, filed[3].run, filed[4]], ['addTodo', 'q2', 's5_alql-sug', QUEST, 'r4', { groupTodo: true }], 'filed by the suggesting agent, into a group todo');
        assert.ok(lastState().suggested.some((r: Json) => r.id === 's5_alql-sug'), 'cancelled: it stays');
        addAnswer = { ok: true, todoId: 's5_alql-sug', quest: 'q2', where: 'a member of the group todo g1' };
        await click('suggested', row.key, 'builtin-fileIntoGroup');
        assert.equal(lastState().suggested.some((r: Json) => r.id === 's5_alql-sug'), false, 'filed: the suggestion is marked added');
        assert.equal(listSuggestedTodos(['q2'], 'added').find((e) => e.todo.id === 's5_alql-sug')?.addedAs, 's5_alql-sug');
        // tomAi_suggestTodo: its actions go to the store, checked; a record of an action checked in its quest.
        const filedWith: Json[] = [];
        const sugPorts = {
            quests: () => [QUEST, 'q2'], filedBy: () => ({ quest: QUEST }),
            recordProblem: (_q: string, todo: Json) => (todo.id === 'nope' ? 'no description' : undefined),
            file: (quest: string, todo: Json, _f: Json, _r: Json, actions: Json) => { filedWith.push([quest, todo.id, actions]); return { ok: true, entry: { quest, todo, file: 'f', state: 'open' } }; },
            told: () => undefined,
        } as unknown as SuggestedTodoPorts;
        assert.equal(suggestTodoImpl(sugPorts, { quest: 'q2', todo: RECORD('s7'), actions: [{ id: 'a', label: 'A', kind: 'reboot' }] }).code, 'invalidActions');
        assert.equal(suggestTodoImpl(sugPorts, { quest: 'q2', todo: RECORD('s7'), actions: [{ id: 'a', label: 'A', kind: 'fileIntoGroup', record: { id: 'nope' } }] }).code, 'incompleteRecord');
        assert.equal(filedWith.length, 0);
        assert.equal(suggestTodoImpl(sugPorts, { quest: 'q2', todo: RECORD('s7'), actions: [{ id: 'q', label: 'Q', kind: 'queueTodo', todo: 'q2/t1' }] }).ok, true);
        assert.deepEqual(filedWith, [['q2', 's7', [{ id: 'q', label: 'Q', kind: 'queueTodo', todo: 'q2/t1' }]]]);
        // An answer's suggested todo, filed into a group.
        const r = JSON.parse(await ANSWER_USER_TOOL.execute({ title: 'With a todo', answer: 'x', suggestedTodos: [{ todo: RECORD('s6_alql-ans') }] } as never) as string);
        assert.equal(r.ok, true, JSON.stringify(r));
        await send({ type: 'tab', tab: 'suggested' });
        row = lastState().suggested.find((x: Json) => x.id === 's6_alql-ans');
        assert.equal(row.key, `a|${r.id}|0`);
        addAnswer = { ok: true, todoId: 's6_alql-ans', quest: QUEST, where: 'a member of the group todo g1' };
        await click('suggested', row.key, 'builtin-fileIntoGroup');
        assert.equal(readAnswer(answersDir()!, r.id)!.suggestedTodos[0].addedId, 's6_alql-ans');
    });

    test('QEA-6: the Needs attention tab', async () => {
        const posted = attention.postAttentionItem({
            title: 'Pick up', text: 'Something to do.', mode: 'notify', source: { host: 'h', quest: QUEST, run: 'r6', script: 'x' },
            actions: [
                { id: 'sug', label: 'Add the fix', kind: 'suggestTodo', record: RECORD('n1_alql-fix') },
                { id: 'qm', label: 'Ask the master', kind: 'sendToQuestMaster', prompt: 'Look at it.', position: 'next' },
            ],
        });
        assert.ok(posted.ok, JSON.stringify(posted));
        const id = posted.ok ? posted.item.id : '';
        await send({ type: 'tab', tab: 'attention' });
        const row = lastState().attention.find((x: Json) => x.id === id);
        assert.deepEqual(ids(row.actions), ['sug:suggestTodo', 'qm:sendToQuestMaster', 'builtin-createTodo:suggestTodo', 'builtin-questMaster:sendToQuestMaster']);
        await send({ type: 'attentionAction', id, action: 'builtin-questMaster' });
        assert.deepEqual(calls[calls.length - 2].slice(0, 3), ['where', QUEST, 'quest-master']);
        assert.equal(attention.readAttentionAnswer(id), undefined, 'the editor\'s own action answers nothing');
        assert.equal(attention.readAttentionEntry(id)?.closed, false, 'and leaves the item open');
        await send({ type: 'attentionAction', id, action: 'qm' });
        assert.deepEqual(calls[calls.length - 2], ['where', QUEST, 'quest-master', `Send to the quest master of ${QUEST}`, { askPosition: true, position: 'next' }]);
        assert.equal(attention.readAttentionAnswer(id)?.action, 'qm', 'the item\'s action is its answer');
        // A todo record of an action is checked when posted (tomAi_needsAttention).
        const checks: string[] = [];
        const toolPorts = {
            source: () => ({ host: 'h', quest: QUEST }),
            post: (p: Json) => attention.postAttentionItem(p),
            recordProblem: (quest: string, record: Json) => { checks.push(`${quest}/${String(record.id)}`); return record.id === 'nope' ? 'no description' : undefined; },
            told: () => undefined,
        } as unknown as NeedsAttentionPorts;
        const refused = await needsAttentionImpl(toolPorts, { title: 'T', actions: [{ id: 'a', label: 'A', kind: 'fileIntoGroup', record: { id: 'nope' } }] });
        assert.equal(refused.code, 'incompleteRecord');
        assert.deepEqual(checks, ['q1/nope']);
        const kindless = await needsAttentionImpl(toolPorts, { title: 'T', actions: [{ id: 'a', label: 'A', kind: 'reboot' }] });
        assert.equal(kindless.code, 'invalidItem');
    });

    test('QEA-7: every kind on every tab', async () => {
        const all = (tag: string, answerable: boolean): Json[] => [
            { id: 'k-sug', label: 'Add', kind: 'suggestTodo', record: RECORD(`m7${tag}_alql-sug`) },
            { id: 'k-grp', label: 'Group', kind: 'fileIntoGroup', record: RECORD(`m7${tag}_alql-grp`), group: 'g7' },
            { id: 'k-q', label: 'Queue', kind: 'queueTodo', todo: 'q2/t7', position: 'next' },
            { id: 'k-p', label: 'Prompt', kind: 'sendPrompt', prompt: `prompt ${tag}`, position: 'top' },
            { id: 'k-m', label: 'Master', kind: 'sendToQuestMaster', prompt: `master ${tag}` },
            { id: 'k-r', label: 'Run', kind: 'run', command: `make ${tag}` },
            { id: 'k-c', label: 'Copy', kind: 'copy', command: `copy ${tag}` },
            ...(answerable ? [{ id: 'k-a', label: `Yes ${tag}`, kind: 'answer' }] : []),
        ];
        /** What a click of each kind must have asked of the ports (the last calls). */
        const expectKind = (kind: string, tag: string, quest: string): void => {
            const last = calls[calls.length - 1];
            const where = calls[calls.length - 2];
            switch (kind) {
                case 'suggestTodo': assert.deepEqual([last[0], last[1], last[2], last[4]], ['addTodo', quest, `m7${tag}_alql-sug`, undefined], `${tag} ${kind}`); break;
                case 'fileIntoGroup': assert.deepEqual([last[0], last[2], last[4]], ['addTodo', `m7${tag}_alql-grp`, { groupTodo: true, group: 'g7' }], `${tag} ${kind}`); break;
                case 'queueTodo': assert.deepEqual([last[0], last[1], last[2], last[4]], ['queueTodo', 'q2', 't7', 'next'], `${tag} ${kind}`); break;
                case 'sendPrompt':
                    assert.deepEqual([where[0], where[1], where[4]], ['where', quest, { askPosition: true, position: 'top' }], `${tag} ${kind}: the entry's quest preselected`);
                    assert.deepEqual([last[0], last[3]], ['queuePrompt', `prompt ${tag}`]);
                    break;
                case 'sendToQuestMaster':
                    assert.deepEqual([where[0], where[1], where[2]], ['where', quest, 'quest-master'], `${tag} ${kind}`);
                    assert.deepEqual([last[0], last[3]], ['queuePrompt', `master ${tag}`]);
                    break;
                case 'run': assert.deepEqual(last.slice(0, 2), ['run', `make ${tag}`], `${tag} ${kind}`); break;
                case 'copy': assert.deepEqual(last, ['copy', `copy ${tag}`], `${tag} ${kind}`); break;
            }
        };
        const NON_ANSWER = ['k-sug', 'k-grp', 'k-q', 'k-p', 'k-m', 'k-r', 'k-c'];
        const kindOf = (id: string): string => all('x', true).find((a) => a.id === id).kind;

        // Answers: an answer given has nothing to answer.
        const refused = JSON.parse(await ANSWER_USER_TOOL.execute({ title: 'M', answer: 'x', actions: all('a', true) } as never) as string);
        assert.match(refused.error, /nothing to answer/);
        const ans = JSON.parse(await ANSWER_USER_TOOL.execute({ title: 'Matrix answer', answer: 'x', actions: all('a', false) } as never) as string);
        assert.equal(ans.ok, true, JSON.stringify(ans));
        showAnswers({ id: ans.id });
        await tick();
        await send({ type: 'tab', tab: 'answers' });
        const aKey = lastState().selected.key;
        for (const id of NON_ANSWER) { await click('questions', aKey, id); expectKind(kindOf(id), 'a', QUEST); }

        // Questions: an open question's `answer` answers it.
        const got: Json[] = [];
        const close = userInteractions.add({
            id: 'ask-qea7', kind: 'question', run: 'r7', createdAt: Date.now(), title: 'Matrix ask',
            data: { requestId: 'ask-qea7', questions: ['Go?'], actions: all('q', true) }, respond: (m: Json) => { got.push(m); },
        } as never);
        try {
            await send({ type: 'tab', tab: 'questions' });
            const qKey = lastState().questions.find((r: Json) => r.title === 'Matrix ask').key;
            for (const id of NON_ANSWER) { await click('questions', qKey, id); expectKind(kindOf(id), 'q', QUEST); }
            assert.equal(got.length, 0);
            await click('questions', qKey, 'k-a');
            assert.deepEqual([got[0]?.type, got[0]?.text], ['submit', 'Yes q']);
        } finally {
            close();
        }

        // Decisions: the decision's own actions, checked by the todo tool; `answer` writes the decision.
        const badTodo = JSON.parse(await createQuestTodoImpl(liveQuestTodoDeps, { questId: QUEST, todo: { ...RECORD('m7d_alql-bad'), status: 'decision-needed', decisions: [{ summary: 'S', actions: [{ id: 'x', label: 'X', kind: 'reboot' }] }] } } as never));
        assert.match(badTodo.error, /decisions\[0\]\.actions: action x/);
        const made = JSON.parse(await createQuestTodoImpl(liveQuestTodoDeps, { questId: QUEST, todo: { ...RECORD('m7d_alql-dec'), status: 'decision-needed', decisions: [{ summary: 'Which way', decision_needed: 'Which? (a) left (b) right', actions: all('d', true) }] } } as never));
        assert.equal(made.ok, true, JSON.stringify(made));
        await send({ type: 'tab', tab: 'decisions' });
        const t = lastState().decisions.find((d: Json) => d.todoId === 'm7d_alql-dec');
        assert.deepEqual(t.decisions[0].actions.map((a: Json) => a.id), all('d', true).map((a) => a.id), 'shown under the decision');
        const dKey = `${t.key}#0`;
        for (const id of NON_ANSWER) { await click('decisions', dKey, id); expectKind(kindOf(id), 'd', QUEST); }
        await click('decisions', dKey, 'k-a');
        const decided = todoFileFormOf(findTodoById(QUEST, 'm7d_alql-dec')) as Json;
        assert.equal(decided.decisions[0].decision, 'Yes d', 'answer writes its label as the decision');
        assert.equal(decided.decisions[0].actions.length, 8, 'the actions stay with it');
        assert.equal(decided.status, 'decision-needed', 'the status is left alone');

        // Suggested todos: a suggestion has nothing to answer.
        const sugPorts = {
            quests: () => [QUEST, 'q2'], filedBy: () => ({ quest: QUEST }), recordProblem: () => undefined,
            file: () => ({ ok: true, entry: {} }), told: () => undefined,
        } as unknown as SuggestedTodoPorts;
        assert.match(String(suggestTodoImpl(sugPorts, { quest: 'q2', todo: RECORD('m7s'), actions: all('s', true) }).error), /nothing to answer/);
        assert.equal(fileSuggestedTodo('q2', RECORD('m7s_alql-sugg'), { quest: QUEST }, 'm', undefined, all('s', false) as EntryAction[]).ok, true);
        await send({ type: 'filter', filter: { scope: 'all', selected: [] } });
        await send({ type: 'tab', tab: 'suggested' });
        const sKey = lastState().suggested.find((r: Json) => r.id === 'm7s_alql-sugg').key;
        for (const id of NON_ANSWER) { await click('suggested', sKey, id); expectKind(kindOf(id), 's', 'q2'); }

        // Needs attention: one item per kind (a click closes a notify item); `answer` is recorded.
        for (const a of all('n', true)) {
            const posted = attention.postAttentionItem({ title: `Matrix ${a.id}`, text: '', mode: 'notify', source: { host: 'h', quest: QUEST, run: 'r8' }, actions: [a] });
            assert.ok(posted.ok, JSON.stringify(posted));
            const id = posted.ok ? posted.item.id : '';
            await send({ type: 'attentionAction', id, action: a.id });
            if (a.kind === 'answer') { assert.equal(attention.readAttentionAnswer(id)?.action, 'k-a'); continue; }
            expectKind(a.kind, 'n', QUEST);
            assert.equal(attention.readAttentionAnswer(id)?.action, a.id, 'recorded');
        }
    });
});

