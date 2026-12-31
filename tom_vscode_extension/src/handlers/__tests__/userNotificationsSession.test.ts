/**
 * The USER NOTIFICATIONS page session (src/handlers/userNotifications-handler.ts `UserNotificationsSession`, the idea
 * remote_control part-notifications) on fake page hosts — a remote page and the side bar — over a sandbox notification
 * log, and its registration with the remote bridge.
 *
 *   USS-1 `ready` answered with the whole state: the rows, the open count, `remote`, the master as "this window", no
 *         frontable windows and every quest's Q&A counts on the remote; `?row` named as `openRow`
 *   USS-2 the read marker: the phone's page in front marks every row seen (`user-seen.json` beside the dismissed set)
 *         and shows them new; the side bar then shows them read; a new event seen in the side bar is new there and read
 *         on the phone; a page not in front marks nothing (only the open count follows); leaving the front ends the marks
 *   USS-3 each allowed message reaches its handler: dismiss, dismissAnswered, answerInline (another window's ask: its
 *         window gets the answer under the real id), answerDecisions, decisionsDone, skipDecisions, deleteDecisionTodo
 *         through the host's `confirm` (cancelled: kept), continueQueue and continueCheckpoint (their windows' requests);
 *         nothing reaches `vscode.window` from the remote page
 *   USS-4 the registration: panel userNotifications, scope machine, the allow-list; the navigating messages mapped to
 *         remote pages, bringToFront and openReleaseExplorer "only at the desk"; a session made from the URL; a desk-only
 *         message reaching a remote session answers "only at the desk"
 */

/* eslint-disable @typescript-eslint/naming-convention, @typescript-eslint/no-explicit-any -- todo YAML keys; the fakes */
import test, { after, describe } from 'node:test';
import assert from 'node:assert/strict';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';

const SANDBOX = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'user-notifications-session-')));
const WS = path.join(SANDBOX, 'ws');
const GS = path.join(SANDBOX, 'global-storage');
const QUEST = 'q1';
fs.mkdirSync(path.join(SANDBOX, '.tom'), { recursive: true });
fs.writeFileSync(path.join(SANDBOX, '.tom', 'tom_root.yaml'), 'root: true\n');
fs.mkdirSync(path.join(WS, '_ai', 'quests', QUEST), { recursive: true });
fs.mkdirSync(path.join(WS, '.tom'), { recursive: true });
fs.mkdirSync(GS, { recursive: true });
process.env.HOME = path.join(SANDBOX, 'home');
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
stub.window.setStatusBarMessage = (m: unknown) => { deskCalls.push(`status:${String(m)}`); return { dispose: () => undefined }; };
stub.workspace.workspaceFile = { fsPath: path.join(WS, `${QUEST}.code-workspace`), scheme: 'file' };

import { configureNotificationLog, emitNotifications, notificationLogFile } from '../../services/notificationLog.js';
import { configureWindowRequests, publishInteractions, takeWindowRequests } from '../../services/windowRequests.js';
import { createTodoInFile, findTodoById, findTodoRecordById } from '../../managers/questTodoManager.js';
import { UserNotificationsSession, DESK_USER_NOTIFICATIONS_ENV, REMOTE_USER_NOTIFICATIONS_ENV, currentUnreadCount, registerUserNotificationsRemote, userDismissedFile, userSeenFile } from '../userNotifications-handler.js';
import { remotePageRegistration } from '../remoteBridge-handler.js';
import { USER_NOTIFICATIONS_REMOTE_MESSAGES, readDismissed, readSeen } from '../../utils/userNotifications.js';
import type { PageHost, PageConfirmRequest } from '../../utils/pageHost.js';
import { registerLiveHostPorts } from '../hostPortsLive.js';
import { configureAnswersStore } from '../../services/userAnswersStore.js';
import { WsPaths } from '../../utils/workspacePaths.js';
registerLiveHostPorts();

const ME = `${String(stub.env.sessionId).substring(0, 8)}_${String(stub.env.machineId).substring(0, 8)}`;
const LOG = path.join(GS, 'notifications', 'events.jsonl');
const WINDOWS = path.join(SANDBOX, 'windows');
configureNotificationLog(LOG, { windowId: ME, quest: () => QUEST, run: () => 'default', who: () => ({ kind: 'agent' }) } as never);
configureWindowRequests(WINDOWS, ME);
// The Q and A editor's store: Skip keeps a skipped decision todo in its dismissals.
configureAnswersStore(GS, () => WsPaths.aiRoot);
after(() => {
    configureAnswersStore(undefined, undefined);
    configureNotificationLog(undefined, undefined);
    configureWindowRequests(undefined, undefined);
    fs.rmSync(SANDBOX, { recursive: true, force: true });
});
const tick = (ms = 20): Promise<void> => new Promise((r) => setTimeout(r, ms));

function fakeHost(remote: boolean) {
    const posts: Json[] = [];
    const notes: Array<[string, string]> = [];
    const confirms: PageConfirmRequest[] = [];
    const confirmAnswers: boolean[] = [];
    const host: PageHost = {
        origin: remote ? { kind: 'remote', deviceId: 'd1', deviceName: 'Phone' } : { kind: 'vscode' },
        post: (m) => { posts.push(m); return true; },
        notify: (level, text) => { notes.push([level, text]); },
        confirm: async (r) => { confirms.push(r); return confirmAnswers.shift() ?? false; },
        pick: async () => undefined,
        input: async () => undefined,
    };
    return { host, posts, notes, confirms, confirmAnswers, state: (): Json => [...posts].reverse().find((m) => m.type === 'state') };
}

/** An event of another window (written as that window writes it). */
function emitAs(windowId: string, drafts: Json[]): void {
    configureNotificationLog(LOG, { windowId, quest: () => QUEST, run: () => 'r2', who: () => ({ kind: 'agent' }) } as never);
    emitNotifications(drafts);
    configureNotificationLog(LOG, { windowId: ME, quest: () => QUEST, run: () => 'default', who: () => ({ kind: 'agent' }) } as never);
}

describe('the USER NOTIFICATIONS page session', () => {
    test('USS-1: ready answers the whole state', async () => {
        assert.equal(notificationLogFile(), LOG);
        emitNotifications([{ type: 'userNotified', user: { title: 'Build done' } }]);
        emitAs('w2', [{ type: 'askOpened', user: { kind: 'question', key: 'ask-7', title: 'Ship tonight?', details: ['Ship?'] } }]);
        const f = fakeHost(true);
        const s = new UserNotificationsSession(f.host, { env: REMOTE_USER_NOTIFICATIONS_ENV, inFront: () => true, openRow: 'e-x' });
        await s.onMessage({ type: 'ready' });
        const st = f.state();
        assert.deepEqual(st.rows.map((r: Json) => r.title).sort(), ['Build done', 'Ship tonight?']);
        assert.equal(st.open, 1);
        assert.equal(st.remote, true);
        assert.equal(st.thisWindow, ME, 'the master is this window');
        assert.deepEqual(st.frontable, [], 'no window to bring to the front on the remote');
        assert.deepEqual(Object.keys(st.qa).sort(), ['answers', 'attention', 'decisions', 'questions', 'suggested']);
        assert.equal(st.openRow, 'e-x');
        assert.deepEqual(deskCalls, []);
    });

    test('USS-2: the read marker', async () => {
        const seen = userSeenFile()!;
        assert.equal(path.dirname(seen), path.dirname(userDismissedFile()!), 'beside the dismissed set');
        fs.rmSync(seen, { force: true });
        assert.equal(currentUnreadCount(), 2, 'nothing seen yet');
        // The desk's side bar, hidden: nothing marked, only the open count.
        let open = -1;
        let visible = false;
        const desk = fakeHost(false);
        const side = new UserNotificationsSession(desk.host, { env: DESK_USER_NOTIFICATIONS_ENV, inFront: () => visible, onOpen: (n) => { open = n; } });
        side.post();
        assert.equal(open, 1);
        assert.equal(desk.posts.length, 0, 'hidden: nothing posted');
        assert.equal(fs.existsSync(seen), false, 'nothing seen while not in front');
        // The phone's page in front: every row new, and seen from now on.
        const phone = fakeHost(true);
        const page = new UserNotificationsSession(phone.host, { env: REMOTE_USER_NOTIFICATIONS_ENV, inFront: () => true });
        page.post();
        assert.deepEqual(phone.state().rows.map((r: Json) => r.unread), [true, true]);
        assert.equal(phone.state().unread, 2);
        assert.equal(readSeen(seen).size, 2);
        assert.equal(currentUnreadCount(), 0, 'the Start Page counts none');
        page.post();
        assert.equal(phone.state().unread, 2, 'still marked new on the phone while it stays in front');
        // The side bar shown: read on the phone, read at the desk.
        visible = true;
        side.shown();
        assert.deepEqual(desk.state().rows.map((r: Json) => !!r.unread), [false, false]);
        // A new event seen in the side bar: new there, read on a phone page opened afterwards.
        emitNotifications([{ type: 'userNotified', user: { title: 'Tests passed' } }]);
        side.post();
        const fresh = desk.state().rows.find((r: Json) => r.title === 'Tests passed');
        assert.equal(fresh.unread, true);
        const later = fakeHost(true);
        new UserNotificationsSession(later.host, { env: REMOTE_USER_NOTIFICATIONS_ENV, inFront: () => true }).post();
        assert.equal(later.state().unread, 0, 'seen at the desk: read on the phone');
        // Leaving the front ends the marks.
        side.leftFront();
        side.post();
        assert.equal(desk.state().unread, 0);
        page.leftFront();
        page.post();
        assert.equal(phone.state().unread, 0);
    });

    test('USS-3: each allowed message', async () => {
        const f = fakeHost(true);
        const s = new UserNotificationsSession(f.host, { env: REMOTE_USER_NOTIFICATIONS_ENV, inFront: () => true });
        s.post();
        const rowOf = (title: string): Json => f.state().rows.find((r: Json) => r.title === title);
        // dismiss, dismissAnswered.
        const build = rowOf('Build done').id;
        await s.onMessage({ type: 'dismiss', id: build });
        assert.ok(readDismissed(userDismissedFile()!).has(build), 'the dismissed set written');
        assert.equal(rowOf('Build done'), undefined, 'dismissed');
        await s.onMessage({ type: 'dismissAnswered' });
        assert.equal(rowOf('Tests passed'), undefined, 'every notice dismissed');
        assert.ok(rowOf('Ship tonight?'), 'an open ask stays');
        // answerInline: another window's ask (its window publishes its open asks), answered there under its real id.
        configureWindowRequests(WINDOWS, 'w2');
        publishInteractions([{ id: 'ask-7', kind: 'question', run: 'r2', createdAt: Date.now(), title: 'Ship tonight?', data: { questions: ['Ship?'] } }] as Json);
        configureWindowRequests(WINDOWS, ME);
        await s.onMessage({ type: 'answerInline', id: rowOf('Ship tonight?').id, response: { type: 'submit', requestId: 'ask-7', text: 'Yes' } });
        configureWindowRequests(WINDOWS, 'w2');
        const answered: Json[] = [];
        takeWindowRequests({ answerAsk: (id, r) => { answered.push([id, r]); return true; }, resumeRun: () => false, revealAsk: () => false });
        configureWindowRequests(WINDOWS, ME);
        assert.deepEqual(answered.map(([id, r]) => [id, r.text]), [['ask-7', 'Yes']]);
        assert.match(f.notes.at(-1)![1], /^Answer sent to its window \(q1\)\.$/);
        // Settled there meanwhile: a second answer is refused on the page.
        configureWindowRequests(WINDOWS, 'w2');
        publishInteractions([] as Json);
        configureWindowRequests(WINDOWS, ME);
        await s.onMessage({ type: 'answerInline', id: rowOf('Ship tonight?').id, response: { type: 'submit', requestId: 'ask-7', text: 'Again' } });
        assert.match(f.notes.at(-1)![1], /^The ask is no longer open in its window/);
        // A todo waiting for decisions: answerDecisions, decisionsDone; another for skip and delete.
        const file = path.join(WS, '_ai', 'quests', QUEST, `todos.${QUEST}.todo.yaml`);
        for (const id of ['d1_alrn-one', 'd2_alrn-two', 'd3_alrn-three']) {
            createTodoInFile(file, { id, title: id, description: 'x', status: 'decision-needed', decisions: [{ summary: 'Which', decision_needed: 'Which? (a) a (b) b' }] } as Json);
            emitNotifications([{ type: 'userTodo', user: { kind: 'decision-needed', title: `Decide ${id}` }, todo: { quest: QUEST, id, fields: [] } }]);
        }
        s.post();
        await s.onMessage({ type: 'answerDecisions', id: rowOf('Decide d1_alrn-one').id, answers: { 0: '(a)' } });
        assert.equal(findTodoById(QUEST, 'd1_alrn-one')!.decisions![0].decision, '(a)');
        await s.onMessage({ type: 'decisionsDone', id: rowOf('Decide d1_alrn-one').id, answers: {} });
        assert.equal(findTodoRecordById(QUEST, 'd1_alrn-one')!.status, 'not-started');
        assert.deepEqual(f.notes.at(-1), ['status', 'd1_alrn-one is not-started now.']);
        await s.onMessage({ type: 'skipDecisions', id: rowOf('Decide d2_alrn-two').id });
        assert.equal(rowOf('Decide d2_alrn-two'), undefined, 'skipped: its row dismissed');
        f.confirmAnswers.push(false);
        await s.onMessage({ type: 'deleteDecisionTodo', id: rowOf('Decide d3_alrn-three').id });
        assert.equal(f.confirms[0].title, 'Delete todo d3_alrn-three?');
        assert.equal(f.confirms[0].text, 'It moves to the -deleted file of quest q1, from where it can be restored.');
        assert.equal(findTodoById(QUEST, 'd3_alrn-three')?._sourceFile, 'todos.q1.todo.yaml', 'cancelled: kept');
        f.confirmAnswers.push(true);
        await s.onMessage({ type: 'deleteDecisionTodo', id: rowOf('Decide d3_alrn-three').id });
        assert.equal(findTodoById(QUEST, 'd3_alrn-three')?._sourceFile, 'todos-deleted.q1.todo.yaml', 'deleted: moved to the -deleted file');
        // continueQueue and continueCheckpoint of another window: their requests.
        emitAs('w2', [
            { type: 'queueHolding', user: { kind: 'checkpoint', title: 'Checkpoint', queueItemId: 'cp-1' } },
        ]);
        s.post();
        const cp = rowOf('Checkpoint');
        assert.deepEqual(cp.continueCheckpoint, { windowId: 'w2', itemId: 'cp-1' });
        await s.onMessage({ type: 'continueCheckpoint', id: cp.id });
        assert.match(f.notes.at(-1)![1], /^Asked its window \(q1\) to pass the checkpoint\.$/);
        // Addressed by its quest (vscimpb214: it outlives a reload of that window): taken by the window of q1.
        configureWindowRequests(WINDOWS, 'w2', QUEST);
        const checkpoints: string[] = [];
        takeWindowRequests({ answerAsk: () => false, resumeRun: () => false, revealAsk: () => false, continueCheckpoint: (itemId: string) => { checkpoints.push(itemId); return true; } } as Json);
        configureWindowRequests(WINDOWS, ME);
        assert.deepEqual(checkpoints, ['cp-1'], 'its window passes the checkpoint');
        await s.onMessage({ type: 'continueQueue', id: rowOf('Ship tonight?').id });
        assert.deepEqual(f.notes.at(-1), ['warning', 'No queue waits for this decision.'], 'a row without a held queue says so on the page');
        assert.deepEqual(deskCalls, [], 'nothing reached vscode.window');
    });

    test('USS-4: the registration', async () => {
        const subscriptions: Array<{ dispose(): void }> = [];
        registerUserNotificationsRemote({ subscriptions });
        const reg = remotePageRegistration('userNotifications')!;
        try {
            assert.equal(reg.scope, 'machine');
            assert.deepEqual([...reg.messages], [...USER_NOTIFICATIONS_REMOTE_MESSAGES]);
            const f0 = fakeHost(true);
            const probe = new UserNotificationsSession(f0.host, { env: REMOTE_USER_NOTIFICATIONS_ENV, inFront: () => true });
            probe.post();
            const ask = f0.state().rows.find((r: Json) => r.title === 'Ship tonight?');
            assert.equal(reg.navigate!.answer({ type: 'answer', id: ask.id }), '/w/w2/qaPanel?ask=ask-7');
            assert.equal(reg.navigate!.openQa({ type: 'openQa', tab: 'decisions' }), '/w/all/qaPanel?tab=decisions');
            assert.equal(reg.navigate!.revealTodo({ type: 'revealTodo', quest: QUEST, id: 'x1' }), '/w/all/questTodoPanel?quest=q1&todo=x1');
            assert.equal(reg.navigate!.bringToFront({ type: 'bringToFront', windowId: 'w2' }), undefined);
            assert.equal(reg.navigate!.openReleaseExplorer({ type: 'openReleaseExplorer', release: 'p@1.0.0' }), undefined);
            const f = fakeHost(true);
            const session = reg.createSession(f.host, { page: { windowId: 'all', panelId: 'userNotifications', params: { row: ask.id } }, deviceId: 'd', deviceName: 'P', ownWindowId: ME, act: async () => ({ state: 'done', text: '' }) });
            await session.onMessage({ type: 'ready' }, 1);
            assert.equal(f.state().openRow, ask.id);
            assert.equal(f.state().remote, true);
            session.dispose();
            // A desk-only message that reaches a remote session anyway.
            await probe.onMessage({ type: 'openReleaseExplorer', release: 'p@1.0.0' } as Json);
            assert.deepEqual(f0.notes.at(-1), ['warning', 'only at the desk']);
            await tick();
        } finally {
            for (const s of subscriptions) { s.dispose(); }
        }
        assert.equal(remotePageRegistration('userNotifications'), undefined);
        assert.deepEqual(deskCalls, []);
    });
});
