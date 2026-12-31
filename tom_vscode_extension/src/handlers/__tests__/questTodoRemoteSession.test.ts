/**
 * The Quest Todos View served on the remote (handlers/questTodoPanel-handler.ts, services/todoDecisionAnswers.ts; the
 * idea remote_control, part-todos): a remote todo session on a fake page host, the real handler and todo files in a
 * sandbox, under the vscode stub.
 *
 *   QTRS-1 the decision answers, one service for the Q&A editor and the todos page: written, refused for a todo in
 *          progress, Answer done, Skip
 *   QTRS-2 a remote session starts: `qtQueueOpen` and its own queue toggles (from the desk's stored values), the quest of
 *          `?quest=` active, `?todo=` as its pending select; another quest's list carries the marks of that quest's
 *          queue entry files; the open windows and that quest's queue followed by polling
 *   QTRS-3 the view state per session: the queue toggles and the panel state kept in the session, never in the
 *          master's workspaceState
 *   QTRS-4 the status messages: `expectStatus` not matching refused ("<id> is <status> now — nothing changed", the page
 *          told `stale`), matching written after the host's confirmation; a todo a run works on confirmed naming the run
 *   QTRS-5 the decision messages through the session: `qtWriteDecision`, a refused write answered `qtDecisionBack`,
 *          `qtReleaseDecisions`, `qtSkipDecisions`
 *   QTRS-6 a message off the allow-list: "Not available on the remote", nothing done
 *   QTRS-7 the registration: panel, scope, allow-list, the VS Code-only messages mapped, the page composed in the
 *          fragment shell (the shell's `vscode`, the shared scripts, `__INIT__`, then main.js)
 *   QTRS-8 at the desk each webview is one session on the webview page host and behaves as before
 *   QTRS-9 (rmcfollow1) a list over several quests (a scope of q1 and q2, `__all_quests__`) marks each quest's todos
 *          from that quest's own queue (q2's z1 from q2's queue entry files, q1's rows not by q2's items); another
 *          quest's todo carries its process badge, its light the run's state in that quest's window state file
 *          (waiting for user: needs you), not clickable here; the same on a list of that quest alone, and idle when no
 *          window of it is open
 */

/* eslint-disable @typescript-eslint/naming-convention -- todo YAML keys */
import test, { describe } from 'node:test';
import assert from 'node:assert/strict';
import * as fs from 'fs';
import * as path from 'path';

const EXT_ROOT = path.resolve(__dirname, '..', '..', '..');
const SANDBOX = fs.realpathSync(fs.mkdtempSync(path.join(EXT_ROOT, '..', '..', '..', 'ztmp', 'vscode_extension_261226_03_rmc9_session-')));
const WS = path.join(SANDBOX, 'ws');
const GS = path.join(SANDBOX, 'global-storage');
const HOME = path.join(SANDBOX, 'home');
function put(rel: string, text: string): void {
    const abs = path.join(WS, rel);
    fs.mkdirSync(path.dirname(abs), { recursive: true });
    fs.writeFileSync(abs, text);
}
put('.tom/tom_root.yaml', 'version: 1\n');
put('_ai/quests/q1/overview.q1.md', '# Q1\n');
put('_ai/quests/q1/todos.q1.todo.yaml', [
    'todos:',
    '  - id: a1', '    title: A', '    status: not-started', '    priority: medium',
    '  - id: a2', '    title: A2', '    status: not-started', '    priority: medium',
    '  - id: p1', '    title: P', '    status: in-progress', '    priority: medium', '    processes:', '      - process: design', '        run: lane1',
    '  - id: d1', '    title: D', '    status: decision-needed', '    priority: medium', '    decisions:', '      - summary: Which', '        decision_needed: (a) or (b)',
    '  - id: d2', '    title: D2', '    status: in-progress', '    priority: medium', '    decisions:', '      - summary: Which', '        decision_needed: (a) or (b)',
    '  - id: s1', '    title: S', '    status: decision-needed', '    priority: medium', '    decisions:', '      - summary: Which', '        decision_needed: (a) or (b)',
    '',
].join('\n'));
put('_ai/quests/q2/overview.q2.md', '# Q2\n');
put('_ai/quests/q2/todos.q2.todo.yaml', 'todos:\n  - id: z1\n    title: Z\n    status: not-started\n  - id: z2\n    title: Z2\n    status: not-started\n');
// q2's queue (another window's): an item for z1 on disk.
put('_ai/queue/host_q2_261226_000000_q2.normal.entry.queue.yaml', [
    'meta:', '  id: e1', '  quest: q2', '  status: pending', '  main-prompt: P1', 'prompt-queue:', '  - id: P1', '    type: main', '    todo-id-pattern: z1', '    run: default', '',
].join('\n'));
fs.mkdirSync(GS, { recursive: true });
fs.mkdirSync(HOME, { recursive: true });
process.env.HOME = HOME;
process.env.USERPROFILE = HOME;

import { installVscodeStub } from '../../tools/__tests__/_vscode-stub.js';
const vscodeStub = installVscodeStub({ workspaceFolders: [WS] });
(vscodeStub.stub.workspace as Record<string, unknown>).workspaceFile = { fsPath: path.join(WS, 'q1.code-workspace'), scheme: 'file' };

import { setExtensionPath } from '../handler_shared.js';
import { configureAnswersStore } from '../../services/userAnswersStore.js';
import { WsPaths } from '../../utils/workspacePaths.js';
import { findTodoById, findTodoRecordById } from '../../managers/questTodoManager.js';
import { releaseTodoDecisions, skipTodoDecisions, writeTodoDecision } from '../../services/todoDecisionAnswers.js';
import {
    createRemoteTodoSession, handleQuestTodoMessage, questEntryMarksOf, questTodoRemoteRegistration, setQuestTodoContext, todoPageSessionOf, type RemoteTodoSessionDeps,
} from '../questTodoPanel-handler.js';
import { TODO_PANEL_FRESH_KEY } from '../../utils/todoPanelRunSession.js';
import { QUEST_TODO_REMOTE_MESSAGES } from '../../utils/questTodoRemote.js';
import { composeFragmentPage } from '../../utils/remotePage.js';
import { todayLocalDate } from '../../utils/todoDates.js';
import type { PageConfirmRequest, PageHost, PageNotifyLevel } from '../../utils/pageHost.js';
import { registerLiveHostPorts } from '../hostPortsLive.js';
registerLiveHostPorts();

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Json = any;
const memento = (): Json => {
    const values = new Map<string, unknown>();
    return { get: (k: string, d?: unknown) => (values.has(k) ? values.get(k) : d), update: async (k: string, v: unknown) => { if (v === undefined) { values.delete(k); } else { values.set(k, v); } }, keys: () => [...values.keys()], setKeysForSync: () => undefined };
};
const context: Json = { subscriptions: [], extensionPath: EXT_ROOT, extensionUri: { fsPath: EXT_ROOT, scheme: 'file', path: EXT_ROOT }, globalState: memento(), workspaceState: memento() };
setExtensionPath(EXT_ROOT);
setQuestTodoContext(context);
configureAnswersStore(GS, () => WsPaths.aiRoot);

/** A fake page host: what is posted, noted and asked; the confirmations answer `confirmAnswer`. */
function fakeHost(confirmAnswer = true): { host: PageHost; posted: Json[]; notes: Array<[PageNotifyLevel, string]>; confirms: PageConfirmRequest[] } {
    const posted: Json[] = [];
    const notes: Array<[PageNotifyLevel, string]> = [];
    const confirms: PageConfirmRequest[] = [];
    const host: PageHost = {
        origin: { kind: 'remote', deviceId: 'd1', deviceName: 'iPhone' },
        post: (m) => { posted.push(JSON.parse(JSON.stringify(m))); return true; },
        notify: (level, text) => { notes.push([level, text]); },
        pick: async () => undefined,
        input: async () => undefined,
        confirm: async (r) => { confirms.push(r); return confirmAnswer; },
    };
    return { host, posted, notes, confirms };
}

function remote(start: { questId?: string; select?: string }, confirmAnswer = true, deps: Partial<RemoteTodoSessionDeps> = {}) {
    const f = fakeHost(confirmAnswer);
    let poll: (() => void) | undefined;
    const r = createRemoteTodoSession(f.host, start, {
        openQuests: () => ['q1', 'q2'],
        watchTodos: () => undefined,
        every: (_ms, fn) => { poll = fn; return { dispose: () => undefined }; },
        seed: () => context.workspaceState,
        ...deps,
    });
    const send = async (m: Json): Promise<void> => { await r.onMessage({ ...m }, 1); };
    return { ...f, r, send, poll: () => poll?.() };
}

const ofType = (posted: Json[], type: string): Json[] => posted.filter((m) => m.type === type);

describe('the Quest Todos View on the remote', () => {
    test('QTRS-1: the decision answers service', () => {
        assert.deepEqual(writeTodoDecision('q1', 'd1', 0, '(b) because'), { ok: true });
        assert.equal(findTodoById('q1', 'd1')!.decisions![0].decision, '(b) because');
        assert.equal(findTodoRecordById('q1', 'd1')!.status, 'decision-needed', 'answering changes no status');
        assert.deepEqual(writeTodoDecision('q1', 'd2', 0, 'x'), { ok: false, error: 'Todo d2 is in-progress: its decisions are read-only.' });
        assert.equal(writeTodoDecision('q1', 'nope', 0, 'x').ok, false);
        assert.equal(writeTodoDecision('q1', 'd1', 4, 'x').ok, false);
        assert.deepEqual(releaseTodoDecisions('q1', 'a1'), { ok: true, status: 'not-started', changed: false });
        assert.deepEqual(skipTodoDecisions('q1', 's1'), { ok: true });
        assert.equal(skipTodoDecisions('q1', 'nope').ok, false);
    });

    test('QTRS-2: a remote session starts', async () => {
        await context.workspaceState.update(TODO_PANEL_FRESH_KEY, true);
        const s = remote({ questId: 'q2', select: 'z1' });
        await s.send({ type: 'qtInitConfig', config: { remote: false, scopeInstance: 'ws' } });
        assert.deepEqual(ofType(s.posted, 'qtQueueOpen'), [{ type: 'qtQueueOpen', quests: ['q1', 'q2'] }]);
        assert.deepEqual(ofType(s.posted, 'qtQueueToggles'), [{ type: 'qtQueueToggles', place: 'end', fresh: true }], 'the desk\'s stored values');
        await s.send({ type: 'qtGetQuests' });
        assert.equal(ofType(s.posted, 'qtQuests')[0].activeQuest, 'q2', '?quest=');
        await s.send({ type: 'qtGetPendingSelect' });
        assert.deepEqual(ofType(s.posted, 'qtPendingSelect')[0].state, { todoId: 'z1', questId: 'q2' }, '?todo=');
        s.posted.length = 0;
        await s.send({ type: 'qtGetTodos', questId: 'q2', file: 'all' });
        const list = ofType(s.posted, 'qtTodos')[0];
        assert.ok(list.todos.find((t: Json) => t.id === 'z1').queued, 'z1 is queued in q2\'s queue');
        assert.equal(list.todos.find((t: Json) => t.id === 'z2').queued, undefined);
        assert.equal(questEntryMarksOf('q2', path.join(WS, '_ai', 'queue')).length, 1);
        assert.deepEqual(questEntryMarksOf('q2', path.join(WS, 'missing')), []);
        // Polling: the open windows changed, the shown quest's queue changed.
        let open = ['q1'];
        let marks = 'a';
        const p = remote({ questId: 'q2' }, true, { openQuests: () => open, entryMarksSignature: () => marks });
        await p.send({ type: 'qtGetTodos', questId: 'q2', file: 'all' });
        p.poll();
        open = ['q1', 'q2'];
        marks = 'b';
        p.posted.length = 0;
        p.poll();
        assert.deepEqual(p.posted.map((m) => m.type), ['qtQueueOpen', 'qtQueueChanged']);
        p.posted.length = 0;
        p.poll();
        assert.deepEqual(p.posted, [], 'nothing changed: nothing posted');
        p.r.dispose();
        s.r.dispose();
    });

    test('QTRS-3: the view state per session', async () => {
        await context.workspaceState.update(TODO_PANEL_FRESH_KEY, true);
        const s = remote({ questId: 'q1' });
        await s.send({ type: 'qtInitConfig', config: {} });
        s.posted.length = 0;
        await s.send({ type: 'qtSetQueueToggle', which: 'fresh', on: false });
        assert.deepEqual(ofType(s.posted, 'qtQueueToggles'), [{ type: 'qtQueueToggles', place: 'end', fresh: false }]);
        assert.equal(context.workspaceState.get(TODO_PANEL_FRESH_KEY), true, 'the desk keeps its own');
        await s.send({ type: 'qtSetQueueToggle', which: 'place', place: 'next' });
        assert.equal(ofType(s.posted, 'qtQueueToggles').at(-1).place, 'next');
        await s.send({ type: 'qtSaveState', state: { questId: 'q2', grouped: false } });
        await s.send({ type: 'qtGetState' });
        assert.deepEqual(ofType(s.posted, 'qtState').at(-1).state, { questId: 'q2', grouped: false });
        assert.deepEqual(context.workspaceState.keys().filter((k: string) => k.includes('panelState')), [], 'nothing in the master\'s workspaceState');
        s.r.dispose();
    });

    test('QTRS-4: the status messages', async () => {
        const s = remote({ questId: 'q1' });
        await s.send({ type: 'qtInitConfig', config: {} });
        await s.send({ type: 'qtCancelTodo', questId: 'q1', file: 'all', todoId: 'a2', expectStatus: 'in-progress' });
        assert.deepEqual(s.notes.at(-1), ['warning', 'a2 is not-started now — nothing changed']);
        assert.deepEqual(ofType(s.posted, 'qtStatusResult').at(-1), { type: 'qtStatusResult', success: false, wasStack: false, stale: true });
        assert.equal(findTodoRecordById('q1', 'a2')!.status, 'not-started');
        await s.send({ type: 'qtCompleteTodo', questId: 'q1', file: 'all', todoId: 'a2', expectStatus: 'not-started', completedBy: 'me' });
        assert.deepEqual(s.confirms.at(-1), { title: `Mark a2 completed with completion date ${todayLocalDate()} by me?`, text: 'A repeated todo is not completed: it waits for its next repetition.', confirmLabel: 'Complete' });
        assert.equal(findTodoRecordById('q1', 'a2')!.status, 'completed');
        assert.equal(ofType(s.posted, 'qtStatusResult').at(-1).success, true);
        // A todo a run works on: the confirmation names the run; declined, nothing changes.
        const no = remote({ questId: 'q1' }, false);
        await no.send({ type: 'qtInitConfig', config: {} });
        await no.send({ type: 'qtCancelTodo', questId: 'q1', file: 'all', todoId: 'p1', expectStatus: 'in-progress' });
        assert.equal(no.confirms.length, 1);
        assert.match(no.confirms[0].title, /^p1 is in progress: run lane1 works on it\. Mark it cancelled\?$/);
        assert.match(no.confirms[0].text, /not stopped/);
        assert.equal(findTodoRecordById('q1', 'p1')!.status, 'in-progress');
        s.r.dispose();
        no.r.dispose();
    });

    test('QTRS-5: the decision messages', async () => {
        const s = remote({ questId: 'q1' });
        await s.send({ type: 'qtInitConfig', config: {} });
        await s.send({ type: 'qtWriteDecision', questId: 'q1', todoId: 'd1', index: 0, text: '(a)' });
        assert.equal(findTodoById('q1', 'd1')!.decisions![0].decision, '(a)');
        await s.send({ type: 'qtWriteDecision', questId: 'q1', todoId: 'd2', index: 0, text: '(a)' });
        assert.deepEqual(ofType(s.posted, 'qtDecisionBack'), [{ type: 'qtDecisionBack', questId: 'q1', todoId: 'd2' }]);
        assert.match(s.notes.at(-1)![1], /read-only/);
        await s.send({ type: 'qtReleaseDecisions', questId: 'q1', todoId: 'd1' });
        assert.equal(findTodoRecordById('q1', 'd1')!.status, 'not-started');
        assert.deepEqual(s.notes.at(-1), ['info', 'd1 is not-started now.']);
        await s.send({ type: 'qtSkipDecisions', questId: 'q1', todoId: 's1' });
        assert.match(s.notes.at(-1)![1], /left the Decisions list/);
        s.r.dispose();
    });

    test('QTRS-6: a message off the allow-list', async () => {
        const s = remote({ questId: 'q1' });
        await s.send({ type: 'qtDeleteTodo', questId: 'q1', todoId: 'a1' });
        assert.deepEqual(s.notes, [['warning', 'Not available on the remote.']]);
        assert.ok(findTodoById('q1', 'a1'), 'nothing done');
        s.r.dispose();
    });

    test('QTRS-7: the registration and the composed page', () => {
        const reg = questTodoRemoteRegistration();
        assert.equal(reg.panelId, 'questTodoPanel');
        assert.equal(reg.scope, 'machine');
        assert.deepEqual(reg.messages, QUEST_TODO_REMOTE_MESSAGES);
        assert.deepEqual(reg.readyTypes, ['qtGetQuests']);
        assert.equal(reg.navigate!.qtOpenInEditor({ type: 'qtOpenInEditor', path: path.join(WS, 'doc', 'a.md') }), '/w/all/markdownBrowser?file=doc%2Fa.md');
        assert.equal(reg.navigate!.qtOpenYaml({ type: 'qtOpenYaml' }), undefined);
        assert.equal(reg.navigate!.qtOpenTodoLink({ type: 'qtOpenTodoLink', questId: 'q2', todoId: 'z1' }), '/w/all/questTodoPanel?quest=q2&todo=z1');
        const page = { windowId: 'all', panelId: 'questTodoPanel', params: { todo: 'q2/z1' } };
        const c = reg.compose!({ page, deviceId: 'd1', deviceName: 'iPhone', ownWindowId: 'w1' });
        assert.deepEqual(c.init, { qtViewConfig: { mode: 'default', remote: true, scopeInstance: 'remote', questId: 'q2', select: 'z1' } });
        assert.match(c.fragment!, /class="qt-top-bar"/);
        const shell = fs.readFileSync(path.join(EXT_ROOT, 'media', 'remote', 'fragmentShell.html'), 'utf8');
        const html = composeFragmentPage(shell, c.fragment!, {
            panelId: 'questTodoPanel', nonce: 'N', host: 'h:1', init: c.init, extraStyleUrls: c.extraStyleUrls, extraScriptUrls: c.extraScriptUrls,
            boot: { page, nav: {} as Json, readyTypes: reg.readyTypes! },
        });
        const at = (needle: string): number => { const i = html.indexOf(needle); assert.ok(i >= 0, needle); return i; };
        const order = [at('acquireVsCodeApi()'), at('qt-top-bar'), at('/media/shared/mdOverlay.js'), at('/media/shared/aspectPicker.js'), at('/media/shared/processPicker.js'), at('/media/questTodoPanel/grouping.js'), at('window.__INIT__'), at('/media/questTodoPanel/main.js')];
        assert.deepEqual([...order].sort((a, b) => a - b), order, 'the shell\'s vscode, the fragment, the shared scripts, __INIT__, main.js');
        assert.ok(at('/vendor/codicon.css') > 0);
        assert.ok(at('/media/questTodoPanel/style.css') > 0);
    });

    test('QTRS-8: at the desk', async () => {
        const posted: Json[] = [];
        const webview: Json = { postMessage: async (m: Json) => { posted.push(m); return true; } };
        assert.equal(todoPageSessionOf(webview), todoPageSessionOf(webview), 'one session per webview');
        assert.equal(todoPageSessionOf(webview).remote, false);
        await handleQuestTodoMessage({ type: 'qtGetRuns', questId: 'q1' }, webview);
        assert.equal(posted.at(-1).type, 'qtRuns');
        await handleQuestTodoMessage({ type: 'qtGetDoneNotification' }, todoPageSessionOf(webview));
        assert.ok(posted.some((m) => m.type === 'qtDoneNotification'), 'the desk-only messages still served');
    });

    test('QTRS-9: marks and process badges for every quest a list shows', async () => {
        const q2File = path.join(WS, '_ai/quests/q2/todos.q2.todo.yaml');
        const before = fs.readFileSync(q2File, 'utf8');
        fs.appendFileSync(q2File, [
            '  - id: a1', '    title: Same id as q1\'s a1', '    status: not-started',
            '  - id: z3', '    title: Z3', '    status: in-progress', '    processes:', '      - process: design', '        run: lane2',
            '        position:', '          levels:', '            - process: design', '              phase: draft', '              phaseIteration: 1',
            '              step: write', '              stepIteration: 1', '              substep: ""', '              substepIteration: 1', '',
        ].join('\n'));
        // q2's window (another VS Code window): alive, its run lane2 waiting for the user.
        const stateFile = path.join(WS, '_ai/local/w2_host.window-state.json');
        fs.mkdirSync(path.dirname(stateFile), { recursive: true });
        fs.writeFileSync(stateFile, JSON.stringify({
            windowId: 'w2_host', workspace: 'q2', activeQuest: 'q2', status: [], heartbeat: new Date().toISOString(), pid: 1,
            runs: [{ run: 'lane2', state: 'waiting for user', pending: 1, detail: 'an open question' }],
        }));
        try {
            const posted: Json[] = [];
            const webview: Json = { postMessage: async (m: Json) => { posted.push(JSON.parse(JSON.stringify(m))); return true; } };
            const session = todoPageSessionOf(webview);
            await handleQuestTodoMessage({ type: 'qtInitConfig', config: { scopeInstance: 'rmcfollow1' } }, session);
            await handleQuestTodoMessage({ type: 'qtSetScope', scope: { kind: 'all', picked: ['q1', 'q2'] } }, session);
            posted.length = 0;
            await handleQuestTodoMessage({ type: 'qtGetTodos', questId: '__all_quests__', file: 'all' }, session);
            const list = posted.filter((m) => m.type === 'qtTodos').pop();
            assert.equal(list.questId, '__all_quests__');
            const row = (quest: string, id: string): Json => list.todos.find((t: Json) => t.id === id && String(t.sourceFile).startsWith(`${quest}/`));
            assert.ok(row('q2', 'z1').queued, 'q2\'s z1 marked from q2\'s queue entry files');
            assert.deepEqual(row('q2', 'z1').queuedRuns, ['default']);
            assert.equal(row('q2', 'z2').queued, undefined);
            assert.equal(row('q1', 'a1').queued, undefined, 'q1\'s rows not by q2\'s items');
            assert.equal(row('q2', 'a1').queued, undefined);
            const badges = row('q2', 'z3').processBadges;
            assert.equal(badges.length, 1);
            assert.deepEqual([badges[0].process, badges[0].light, badges[0].quest], ['design', 'needs-you', 'q2']);
            assert.match(badges[0].text, /needs you$/);
            assert.equal(badges[0].detail, 'the run lane2 of q2: waiting for user — an open question');
            // The list of q2 alone: the same badge; no window of q2: idle, said.
            posted.length = 0;
            await handleQuestTodoMessage({ type: 'qtGetTodos', questId: 'q2', file: 'all' }, session);
            const own = posted.filter((m) => m.type === 'qtTodos').pop();
            assert.equal(own.todos.find((t: Json) => t.id === 'z3').processBadges[0].light, 'needs-you');
            fs.rmSync(stateFile);
            posted.length = 0;
            await handleQuestTodoMessage({ type: 'qtGetTodos', questId: 'q2', file: 'all' }, session);
            const closed = posted.filter((m) => m.type === 'qtTodos').pop().todos.find((t: Json) => t.id === 'z3').processBadges[0];
            assert.deepEqual([closed.light, closed.detail], ['idle', 'no window of q2 is open']);
        } finally {
            fs.writeFileSync(q2File, before);
            fs.rmSync(stateFile, { force: true });
        }
    });
});
