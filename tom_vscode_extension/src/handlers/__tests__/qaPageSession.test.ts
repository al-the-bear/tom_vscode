/**
 * The Q&A editor's page session on a remote page (src/handlers/qaPanel-handler.ts `QaPageSession`, the idea
 * remote_control part-qa), driven through a fake remote page host in a sandbox workspace of its own, and its
 * registration with the remote bridge.
 *
 *   QPS-1 started where its URL says (`?answer`): the Answers tab of the page window's quest; `ready` answers the state
 *         with `remote` and the copy texts of the entry in view; tab, search, filter and select post again; the desk's
 *         editor is not touched (no panel, its tab unchanged)
 *   QPS-2 an ask of another window answered from the phone (its window gets the answer under the real id); a second
 *         answer refused as already closed; an approval and a plan of this window answered with the desk's buttons
 *   QPS-3 Add todo of a stored answer and of a suggestion through the page host's pickers (the id field, the placement
 *         pick), Dismiss asking its reason through the host; outcomes told through the host
 *   QPS-4 the Decisions tab: writeDecision, Skip, Answer done; Delete todo and Delete all confirmed through the host
 *         first (cancelled: nothing deleted), with the spec's texts; markUnread, delete, deleteRead
 *   QPS-5 Send prompt asks its target through the page host's pickers; an entry action `run` answers "only at the
 *         desk", a `copy` copies nothing at the desk (the page copied it); a Needs attention `run` action is confirmed
 *         in the page (cancelled: nothing run, nothing recorded), then runs with its output posted as `attentionRun`,
 *         recorded, kept in the state for a page coming back, ended by `attentionStop`; its `answer` action and
 *         Dismiss record the click
 *   QPS-6 the registration: panel qaPanel, scope machine, the allow-list; the start page's Q&A link
 *         (`?scope=workspace`, rmcfollow16) starts on the workspace's quests; an MD Browser ask to its window's Asks tab,
 *         a todo link to the Todos page, bringToFront only at the desk; a session started from the page's URL
 */

/* eslint-disable @typescript-eslint/naming-convention, @typescript-eslint/no-explicit-any -- todo YAML keys; the fakes */
import { describe, test, after } from 'node:test';
import assert from 'node:assert/strict';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';

const EXT = path.resolve(__dirname, '..', '..', '..');
const SANDBOX = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'qa-page-session-')));
const WS = path.join(SANDBOX, 'ws');
const GS = path.join(SANDBOX, 'global-storage');
const QUEST = 'q1';
const QDIR = path.join(WS, '_ai', 'quests', QUEST);
fs.mkdirSync(path.join(SANDBOX, '.tom'), { recursive: true });
fs.writeFileSync(path.join(SANDBOX, '.tom', 'tom_root.yaml'), 'root: true\n');
fs.mkdirSync(QDIR, { recursive: true });
fs.mkdirSync(path.join(WS, '_ai', 'quests', 'q2'), { recursive: true });
fs.mkdirSync(path.join(WS, '.tom'), { recursive: true });
fs.mkdirSync(GS, { recursive: true });
process.env.HOME = path.join(SANDBOX, 'home');
process.env.USERPROFILE = process.env.HOME;
fs.mkdirSync(process.env.HOME, { recursive: true });

import { installVscodeStub } from '../../tools/__tests__/_vscode-stub.js';

type Json = any;
const deskCalls: string[] = [];
const vs = installVscodeStub({
    workspaceFolders: [WS],
    methodOverrides: {
        showWarningMessage: async (m: unknown) => { deskCalls.push(`warning:${String(m)}`); return undefined; },
        showErrorMessage: async (m: unknown) => { deskCalls.push(`error:${String(m)}`); return undefined; },
        showInformationMessage: async (m: unknown) => { deskCalls.push(`info:${String(m)}`); return undefined; },
    },
});
const stub = vs.stub as Json;
stub.workspace.workspaceFile = { fsPath: path.join(WS, `${QUEST}.code-workspace`), scheme: 'file' };
const clipboard: string[] = [];
stub.env.clipboard = { writeText: async (t: string) => { clipboard.push(t); } };

import { setExtensionPath } from '../handler_shared.js';
import { WsPaths } from '../../utils/workspacePaths.js';
import { configureAnswersStore, answersDir } from '../../services/userAnswersStore.js';
import { QaPageSession, deleteTodoConfirmation, qaPanelOpen, qaState, registerQaPanelRemote, setAnswerPromptTarget, resetQueuedFromAnswers } from '../qaPanel-handler.js';
import { readAnswer, writeAnswer, type UserAnswer } from '../../utils/userAnswers.js';
import { findTodoById, readAllTodos } from '../../managers/questTodoManager.js';
import * as questTodo from '../../managers/questTodoManager.js';
import { fileSuggestedTodo, listSuggestedTodos } from '../../managers/suggestedTodoStore.js';
import { setLiveAsksSource } from '../../services/qaPageData.js';
import { configureWindowRequests, publishInteractions, takeWindowRequests } from '../../services/windowRequests.js';
import { userInteractions } from '../../services/userInteractions.js';
import * as attention from '../../services/attentionStore.js';
import { remotePageRegistration } from '../remoteBridge-handler.js';
import { RemoteActionRuns, setRemoteActionRunsForTests, type RemoteRunEvents } from '../remoteActionRun.js';
import { QA_REMOTE_MESSAGES, qaPageStart } from '../../utils/qaRemoteView.js';
import type { PageHost, PagePickRequest, PageTextRequest, PageConfirmRequest } from '../../utils/pageHost.js';
import { registerLiveHostPorts } from '../hostPortsLive.js';
registerLiveHostPorts();

setExtensionPath(EXT);
assert.ok(fs.realpathSync(WsPaths.aiRoot ?? '/').startsWith(SANDBOX), `the _ai root is in the sandbox: ${WsPaths.aiRoot}`);
configureAnswersStore(GS, () => WsPaths.aiRoot);
attention.setAttentionRoot(path.join(SANDBOX, 'attention'));
const WINDOWS = path.join(SANDBOX, 'windows');
configureWindowRequests(WINDOWS, 'me');
setLiveAsksSource(() => []);
after(() => {
    setLiveAsksSource(undefined);
    configureWindowRequests(undefined, undefined);
    attention.setAttentionRoot(undefined);
    configureAnswersStore(undefined, undefined);
    fs.rmSync(SANDBOX, { recursive: true, force: true });
});

const tick = (ms = 20): Promise<void> => new Promise((r) => setTimeout(r, ms));

/** A fake remote page host: what it was posted, told, asked; its answers queued per kind. */
function fakeHost() {
    const posts: Json[] = [];
    const notes: Array<[string, string]> = [];
    const confirms: PageConfirmRequest[] = [];
    const picks: Array<PagePickRequest<unknown>> = [];
    const inputs: PageTextRequest[] = [];
    const confirmAnswers: boolean[] = [];
    const pickAnswers: Array<(r: PagePickRequest<unknown>) => unknown> = [];
    const inputAnswers: Array<(r: PageTextRequest) => string | undefined> = [];
    const host: PageHost = {
        origin: { kind: 'remote', deviceId: 'd1', deviceName: 'Phone' },
        post: (m) => { posts.push(m); return true; },
        notify: (level, text) => { notes.push([level, text]); },
        confirm: async (r) => { confirms.push(r); return confirmAnswers.shift() ?? false; },
        pick: async (r: Json) => { picks.push(r); const f = pickAnswers.shift(); return f ? f(r) as Json : undefined; },
        input: async (r) => { inputs.push(r); const f = inputAnswers.shift(); return f ? f(r) : undefined; },
    };
    const state = (): Json => [...posts].reverse().find((m) => m.type === 'state');
    return { host, posts, notes, confirms, picks, inputs, confirmAnswers, pickAnswers, inputAnswers, state };
}

/** The pick row whose label holds `text`. */
const rowWith = (text: string) => (r: PagePickRequest<unknown>): unknown => r.items.find((i) => i.label.includes(text));

const ANSWER: UserAnswer = {
    id: 'ans-1', at: new Date(Date.now() - 60_000).toISOString(), windowId: 'w-agent', quest: QUEST, run: 'r1', title: 'How to ship?',
    answer: 'Ship it on Friday.', read: false,
    suggestedPrompts: [{ label: 'Next', text: 'Do the next step' }],
    suggestedTodos: [{ quest: QUEST, todo: { id: 'ship1_alrn-friday', title: 'Ship on Friday', description: 'Ship.\n\nDONE WHEN: shipped.', status: 'not-started', priority: 'medium' } }],
    filedBy: { quest: QUEST, run: 'r1', host: 'mbp' },
    actions: [{ id: 'run1', label: 'Deploy', kind: 'run', command: 'make deploy' }, { id: 'copy1', label: 'Copy the command', kind: 'copy', command: 'make deploy' }] as Json,
};

describe('the Q&A page session on the remote', () => {
    test('QPS-1: started from its URL; ready, tab, search, filter, select', async () => {
        writeAnswer(answersDir()!, { ...ANSWER });
        const f = fakeHost();
        const s = new QaPageSession(f.host);
        s.start(qaPageStart('w-agent', QUEST, { answer: 'ans-1' }));
        await s.onMessage({ type: 'ready' });
        let st = f.state();
        assert.equal(st.remote, true);
        assert.equal(st.tab, 'answers');
        assert.deepEqual(st.filter, { scope: 'selected', selected: [QUEST] });
        assert.equal(st.selected.id, 'ans-1');
        assert.deepEqual(st.copy, { prompts: ['Do the next step'], records: [st.selected.todos[0].record] }, 'the copy texts of the entry in view');
        assert.deepEqual(st.selected.actions.slice(0, 2).map((a: Json) => [a.kind, a.copy]), [['run', undefined], ['copy', 'make deploy']], 'a copy action carries its text');
        assert.equal(readAnswer(answersDir()!, 'ans-1')!.read, true, 'read once in view on the phone');
        await s.onMessage({ type: 'tab', tab: 'decisions' });
        assert.equal(f.state().tab, 'decisions');
        await s.onMessage({ type: 'search', query: 'ship' });
        assert.equal(f.state().search, 'ship');
        await s.onMessage({ type: 'filter', filter: { scope: 'all', selected: [] } });
        assert.equal(f.state().filter.scope, 'all');
        await s.onMessage({ type: 'search', query: '' });
        await s.onMessage({ type: 'tab', tab: 'answers' });
        await s.onMessage({ type: 'select', key: 'ans-1' });
        st = f.state();
        assert.equal(st.selected.id, 'ans-1');
        assert.equal(qaPanelOpen(), false, 'the desk\'s editor is not opened');
        assert.equal(qaState({ markRead: false }).tab, 'questions', 'the desk keeps its own tab');
        assert.deepEqual(deskCalls, [], 'nothing shown at the desk');
    });

    test('QPS-2: asks answered from the phone', async () => {
        const f = fakeHost();
        const s = new QaPageSession(f.host);
        configureWindowRequests(WINDOWS, 'w2');
        publishInteractions([{ id: 'ask-77', kind: 'question', run: 'chg1', createdAt: Date.now() - 1000, title: 'Ship tonight?', data: { questions: ['Ship?'] } }] as Json);
        configureWindowRequests(WINDOWS, 'me');
        setLiveAsksSource(() => [{ windowId: 'w2', id: 'ask-77', kind: 'question', title: 'Ship tonight?', quest: QUEST, run: 'chg1', createdAt: Date.now() - 1000, data: { questions: ['Ship?'], choices: [], layout: [] } }]);
        try {
            s.start(qaPageStart('w2', QUEST, { ask: 'ask-77' }));
            await s.onMessage({ type: 'ready' });
            assert.equal(f.state().selected.interaction.id, 'ask-77', 'opened on the ask');
            await s.onMessage({ type: 'submit', requestId: 'ask-77', text: 'Yes.' });
            configureWindowRequests(WINDOWS, 'w2');
            const answered: Array<[string, Json]> = [];
            assert.equal(takeWindowRequests({ answerAsk: (id, r) => { answered.push([id, r]); return true; }, resumeRun: () => false, revealAsk: () => false }), 1);
            assert.deepEqual([answered[0][0], answered[0][1].text], ['ask-77', 'Yes.'], 'answered in its window under the real id');
            configureWindowRequests(WINDOWS, 'me');
            // The ask closed: a second answer is refused.
            setLiveAsksSource(() => []);
            await s.onMessage({ type: 'submit', requestId: 'ask-77', text: 'Again.' });
            assert.deepEqual(f.notes.at(-1), ['info', 'That question was already closed; your answer was not sent.']);
            await s.onMessage({ type: 'answerAsk', key: `${QUEST}|q-ask-77`, response: { type: 'submit', text: 'x' } });
            assert.deepEqual(f.notes.at(-1), ['warning', 'This ask is no longer open; your answer was not sent.']);
        } finally {
            setLiveAsksSource(() => []);
        }
        // An approval and a plan of this window, with the desk's buttons.
        const got: Json[] = [];
        const offApproval = userInteractions.add({ id: 'ap-1', kind: 'approval', run: 'default', createdAt: Date.now(), title: 'Tool approval: tomAi_editFile', data: { toolName: 'tomAi_editFile' }, respond: (r: Json) => got.push(r) } as Json);
        const offPlan = userInteractions.add({ id: 'pl-1', kind: 'plan', run: 'default', createdAt: Date.now(), title: 'A plan', data: { plan: '1. do' }, respond: (r: Json) => got.push(r) } as Json);
        try {
            await s.onMessage({ type: 'approval', id: 'ap-1', approved: true, approveAll: true });
            await s.onMessage({ type: 'plan', id: 'pl-1', accepted: false, feedback: 'shorter' });
            assert.deepEqual(got, [{ type: 'approval', id: 'ap-1', approved: true, approveAll: true }, { type: 'plan', id: 'pl-1', accepted: false, feedback: 'shorter' }]);
        } finally {
            offApproval?.();
            offPlan?.();
        }
        assert.deepEqual(deskCalls, []);
    });

    test('QPS-3: Add todo and Dismiss through the page host', async () => {
        const f = fakeHost();
        const s = new QaPageSession(f.host);
        s.start(qaPageStart('all', undefined, { quest: QUEST, tab: 'suggested' }));
        // Add todo of the answer's suggestion: the id field and the placement pick in the page.
        f.inputAnswers.push((r) => r.value);
        f.pickAnswers.push(rowWith('As it is'));
        await s.onMessage({ type: 'addTodo', id: 'ans-1', index: 0 });
        assert.match(f.inputs[0].title, /^Add todo to q1: its id$/);
        assert.equal(f.inputs[0].value, 'ship1_alrn-friday');
        assert.match(f.picks[0].title, /where it goes$/);
        assert.ok(findTodoById(QUEST, 'ship1_alrn-friday'), 'added');
        assert.equal(readAnswer(answersDir()!, 'ans-1')!.suggestedTodos[0].addedId, 'ship1_alrn-friday');
        assert.match(f.notes.at(-1)![1], /^Todo ship1_alrn-friday added to quest q1/);
        // A suggestion, then another dismissed with its reason asked in the page.
        for (const id of ['sug1_alrn-tab', 'sug2_alrn-gone']) {
            const r = fileSuggestedTodo(QUEST, { id, title: `Do ${id}`, description: 'x\n\nDONE WHEN: y.', status: 'not-started', priority: 'low' } as Json, { quest: 'q2', run: 'r2' } as Json, 'seen');
            assert.equal(r.ok, true, JSON.stringify(r));
        }
        f.inputAnswers.push((r) => r.value);
        f.pickAnswers.push(rowWith('As it is'));
        await s.onMessage({ type: 'addSuggested', key: `s|${QUEST}|sug1_alrn-tab` });
        assert.ok(findTodoById(QUEST, 'sug1_alrn-tab'));
        assert.deepEqual(listSuggestedTodos([QUEST], 'added').map((e) => e.todo.id), ['sug1_alrn-tab']);
        f.inputAnswers.push(() => 'not needed');
        await s.onMessage({ type: 'dismissSuggested', key: `s|${QUEST}|sug2_alrn-gone` });
        assert.match(f.inputs.at(-1)!.title, /^Dismiss the suggested todo sug2_alrn-gone of q1$/);
        assert.deepEqual(listSuggestedTodos([QUEST], 'dismissed').map((e) => [e.todo.id, e.dismissedReason]), [['sug2_alrn-gone', 'not needed']]);
        assert.deepEqual(f.notes.at(-1), ['status', 'suggestion sug2_alrn-gone dismissed.']);
        assert.deepEqual(deskCalls, []);
    });

    test('QPS-4: decisions and deletes, confirmed in the page', async () => {
        const file = path.join(QDIR, `todos.${QUEST}.todo.yaml`);
        for (const id of ['d1_alrn-one', 'd2_alrn-two', 'd3_alrn-three']) {
            questTodo.createTodoInFile(file, { id, title: id, description: 'x', status: 'decision-needed', decisions: [{ summary: 'Which', decision_needed: 'Which? (a) a (b) b' }] } as Json);
        }
        const f = fakeHost();
        const s = new QaPageSession(f.host);
        s.start(qaPageStart('all', undefined, { quest: QUEST, todo: 'd2_alrn-two' }));
        await s.onMessage({ type: 'ready' });
        assert.equal(f.state().tab, 'decisions');
        assert.equal(f.state().selectedDecision, `${QUEST}|d2_alrn-two`, 'the todo the URL named');
        await s.onMessage({ type: 'writeDecision', quest: QUEST, todoId: 'd1_alrn-one', index: 0, text: '(a)' });
        assert.equal(findTodoById(QUEST, 'd1_alrn-one')!.decisions![0].decision, '(a)');
        await s.onMessage({ type: 'releaseDecisions', quest: QUEST, todoId: 'd1_alrn-one' });
        assert.equal(findTodoById(QUEST, 'd1_alrn-one')!.status, 'not-started');
        assert.deepEqual(f.notes.at(-1), ['status', 'd1_alrn-one is not-started now.']);
        await s.onMessage({ type: 'skipDecisions', quest: QUEST, todoId: 'd3_alrn-three' });
        assert.ok(!f.state().decisions.some((d: Json) => d.todoId === 'd3_alrn-three'), 'skipped off the list');
        // Delete todo: confirmed first; cancelled, nothing deleted.
        f.confirmAnswers.push(false);
        await s.onMessage({ type: 'deleteTodo', quest: QUEST, todoId: 'd2_alrn-two' });
        assert.deepEqual(f.confirms[0], deleteTodoConfirmation(QUEST, 'd2_alrn-two'));
        assert.equal(f.confirms[0].title, 'Delete todo d2_alrn-two?');
        assert.equal(f.confirms[0].text, 'It moves to the -deleted file of quest q1, from where it can be restored.');
        assert.ok(findTodoById(QUEST, 'd2_alrn-two'), 'cancelled: kept');
        f.confirmAnswers.push(true);
        await s.onMessage({ type: 'deleteTodo', quest: QUEST, todoId: 'd2_alrn-two' });
        assert.ok(!readAllTodos(QUEST).some((t) => t.id === 'd2_alrn-two'), 'deleted');
        // The answers: mark unread, delete read, delete all (confirmed).
        writeAnswer(answersDir()!, { ...ANSWER, id: 'ans-2', title: 'Second', read: true, actions: [] });
        writeAnswer(answersDir()!, { ...ANSWER, id: 'ans-3', title: 'Third', read: true, actions: [] });
        await s.onMessage({ type: 'tab', tab: 'answers' });
        await s.onMessage({ type: 'markUnread', id: 'ans-3' });
        assert.equal(readAnswer(answersDir()!, 'ans-3')!.read, false);
        await s.onMessage({ type: 'delete', id: 'ans-3' });
        assert.equal(readAnswer(answersDir()!, 'ans-3'), undefined);
        await s.onMessage({ type: 'deleteRead', tab: 'answers' });
        assert.equal(readAnswer(answersDir()!, 'ans-2'), undefined, 'a read answer went');
        writeAnswer(answersDir()!, { ...ANSWER, id: 'ans-4', title: 'Fourth', read: false, actions: [] });
        f.confirmAnswers.push(false);
        await s.onMessage({ type: 'deleteAll', tab: 'answers' });
        assert.match(f.confirms.at(-1)!.title, /^Delete all \d+ answers listed\?$/);
        assert.equal(f.confirms.at(-1)!.confirmLabel, 'Delete all');
        assert.ok(readAnswer(answersDir()!, 'ans-4'), 'cancelled: kept');
        f.confirmAnswers.push(true);
        await s.onMessage({ type: 'deleteAll', tab: 'answers' });
        assert.equal(readAnswer(answersDir()!, 'ans-4'), undefined);
        assert.deepEqual(deskCalls, []);
    });

    test('QPS-5: prompts, entry actions and Needs attention on the remote', async () => {
        writeAnswer(answersDir()!, { ...ANSWER, id: 'ans-5', title: 'Fifth', read: false });
        const f = fakeHost();
        const s = new QaPageSession(f.host);
        s.start(qaPageStart('all', undefined, { quest: QUEST, answer: 'ans-5' }));
        await s.onMessage({ type: 'ready' });
        const key = f.state().selected.key;
        // Send prompt: its target asked with the page host's pickers.
        const asked: Json[] = [];
        setAnswerPromptTarget({
            where: async (quest, run, title, session, port) => { asked.push({ quest, run, title, port }); return { run, quest }; },
            queue: async (quest) => ({ ok: true, where: `the inbox of quest ${quest}, run r1 — queued in the inbox of ${quest}; it runs when a window of ${quest} is opened — no window is open now` }),
            template: () => undefined,
        });
        try {
            resetQueuedFromAnswers();
            await s.onMessage({ type: 'answerPrompt', kind: 'send', key, picks: {}, userText: 'go' });
            assert.equal(asked[0].port, f.host, 'asked through the page host');
            assert.deepEqual(f.posts.find((m) => m.type === 'answerPromptResult')?.ok, true);
            assert.match(f.notes.at(-1)![1], /queued in the inbox of q1; it runs when a window of q1 is opened — no window is open now/);
            await s.onMessage({ type: 'sendSuggestedPrompt', id: 'ans-5', index: 0, key });
            assert.equal(asked[1].port, f.host);
        } finally {
            setAnswerPromptTarget(undefined);
        }
        // Entry actions: `run` only at the desk; `copy` copies nothing here (the page copied it).
        await s.onMessage({ type: 'entryAction', tab: 'answers', key, action: 'run1' });
        assert.deepEqual(f.notes.at(-1), ['warning', 'only at the desk']);
        await s.onMessage({ type: 'entryAction', tab: 'answers', key, action: 'copy1' });
        assert.deepEqual(f.notes.at(-1), ['info', 'Copied: make deploy']);
        assert.deepEqual(clipboard, [], 'not the desk\'s clipboard');
        // Needs attention: a run action confirmed in the page, run with its output posted; Stop.
        const started: Array<{ events: RemoteRunEvents; interrupts: number }> = [];
        setRemoteActionRunsForTests(new RemoteActionRuns({
            startInTerminal: async (_spec, events) => { const e = { events, interrupts: 0 }; started.push(e); return { interrupt: () => { e.interrupts++; }, kill: () => undefined }; },
            startProcess: () => { throw new Error('not used'); },
            channel: () => ({ append: () => undefined, appendLine: () => undefined }),
        }, { throttleMs: 5 }));
        try {
            const item = (title: string, actions: Json[]): string => {
                const r = attention.postAttentionItem({ title, source: { host: 'mbp', quest: QUEST, script: 'ci' }, actions } as Json);
                assert.ok(r.ok);
                return (r as Json).item.id;
            };
            const id = item('CI waits', [{ id: 'fix', label: 'Fix', kind: 'run', command: 'make fix' }]);
            await s.onMessage({ type: 'attentionAction', id, action: 'fix' });
            assert.match(f.confirms.at(-1)!.text, /^Command: make fix\nFolder: .+\nShell: /);
            assert.equal(started.length, 0, 'cancelled: nothing run');
            assert.equal(attention.readAttentionAnswer(id), undefined, 'nothing recorded');
            f.confirmAnswers.push(true);
            await s.onMessage({ type: 'attentionAction', id, action: 'fix' });
            assert.equal(started.length, 1);
            assert.deepEqual(f.notes.at(-1), ['info', 'Running in a terminal of the master window: make fix']);
            assert.equal(attention.readAttentionAnswer(id)?.action, 'fix', 'recorded when it starts');
            started[0].events.data('fixed\n');
            started[0].events.exit(0);
            const run = f.posts.filter((m) => m.type === 'attentionRun').at(-1);
            assert.deepEqual([run.id, run.state, run.tail, run.exitCode], [id, 'done', 'fixed', 0]);
            await s.onMessage({ type: 'ready' });
            assert.equal(f.state().attentionRuns[id].state, 'done', 'kept for a page coming back');
            // Stop.
            const longId = item('Long', [{ id: 'wait', label: 'Wait', kind: 'run', command: 'sleep 99' }]);
            f.confirmAnswers.push(true);
            await s.onMessage({ type: 'attentionAction', id: longId, action: 'wait' });
            await s.onMessage({ type: 'attentionStop', id: longId });
            assert.equal(started[1].interrupts, 1);
            started[1].events.exit(130);
            assert.equal(f.posts.filter((m) => m.type === 'attentionRun').at(-1).state, 'stopped');
            await s.onMessage({ type: 'attentionStop', id: longId });
            assert.deepEqual(f.notes.at(-1), ['info', 'Nothing of this item runs any more.']);
        } finally {
            setRemoteActionRunsForTests(undefined);
        }
        // An answer recorded; Dismiss.
        const okItem = attention.postAttentionItem({ title: 'OK?', source: { host: 'mbp', script: 'x' }, actions: [{ id: 'ok', label: 'OK', kind: 'answer' }] } as Json);
        const okId = (okItem as Json).item.id;
        await s.onMessage({ type: 'attentionAction', id: okId, action: 'ok' });
        assert.equal(attention.readAttentionAnswer(okId)?.action, 'ok');
        const second = attention.postAttentionItem({ title: 'Look', source: { host: 'mbp', script: 'x' }, actions: [] } as Json);
        await s.onMessage({ type: 'attentionDismiss', id: (second as Json).item.id });
        assert.equal(attention.readAttentionAnswer((second as Json).item.id)?.action, 'dismiss');
        assert.deepEqual(deskCalls, []);
    });

    test('QPS-6: the registration', async () => {
        const subscriptions: Array<{ dispose(): void }> = [];
        registerQaPanelRemote({ subscriptions });
        const reg = remotePageRegistration('qaPanel')!;
        try {
            assert.equal(reg.scope, 'machine');
            assert.deepEqual([...reg.messages], [...QA_REMOTE_MESSAGES]);
            setLiveAsksSource(() => [{ windowId: 'w2', id: 'md-5', kind: 'mdBrowser', title: 'Review', quest: QUEST, run: 'chg1', createdAt: Date.now(), data: { file: 'x.md' } }]);
            assert.equal(reg.navigate!.showAsk({ type: 'showAsk', key: `${QUEST}|q-md-5` }), '/w/w2/markdownBrowser?ask=md-5');
            assert.equal(reg.navigate!.reveal({ type: 'reveal', id: 'md-5' }), '/w/w2/markdownBrowser?ask=md-5');
            assert.equal(reg.navigate!.revealTodo({ type: 'revealTodo', quest: QUEST, id: 'x1' }), '/w/all/questTodoPanel?quest=q1&todo=x1');
            assert.equal(reg.navigate!.bringToFront({ type: 'bringToFront', windowId: 'w2' }), undefined, 'only at the desk');
            assert.deepEqual(reg.compose!({ page: { windowId: 'all', panelId: 'qaPanel', params: {} }, deviceId: 'd', deviceName: 'P', ownWindowId: 'me' }), { init: { codiconsUri: '/vendor/codicon.css' } });
            const f = fakeHost();
            const session = reg.createSession(f.host, { page: { windowId: 'all', panelId: 'qaPanel', params: { quest: 'q2', attention: '' } }, deviceId: 'd', deviceName: 'P', ownWindowId: 'me', act: async () => ({ state: 'done', text: '' }) });
            await session.onMessage({ type: 'ready' }, 1);
            assert.equal(f.state().tab, 'attention');
            assert.deepEqual(f.state().filter, { scope: 'selected', selected: ['q2'] });
            session.dispose();
            await tick();
            // The start page's Q&A link (rmcfollow16): the master window's Q&A on the workspace's quests.
            const ws = fakeHost();
            const onWorkspace = reg.createSession(ws.host, { page: { windowId: 'all', panelId: 'qaPanel', params: { scope: 'workspace' } }, deviceId: 'd', deviceName: 'P', ownWindowId: 'me', act: async () => ({ state: 'done', text: '' }) });
            await onWorkspace.onMessage({ type: 'ready' }, 1);
            assert.deepEqual(ws.state().filter, { scope: 'workspace', selected: [] });
            assert.equal(ws.state().tab, 'questions');
            assert.ok((ws.state().quests as string[]).includes(QUEST), 'the workspace\'s quests are shown: ' + JSON.stringify(ws.state().quests));
            onWorkspace.dispose();
            await tick();
        } finally {
            setLiveAsksSource(() => []);
            for (const s of subscriptions) { s.dispose(); }
        }
        assert.equal(remotePageRegistration('qaPanel'), undefined, 'unregistered on dispose');
    });
});
