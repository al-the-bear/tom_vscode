/**
 * The Q&A editor after a window reload (rmcfollow12; handlers/qaPanel-handler.ts, utils/qaView.ts `restoredQaView`):
 * VS Code hands its tab back through the panel serializer, and the page comes back on the quest filter and the tab
 * it had, kept in workspace state per window and quest.
 *
 *   QPR-1 a serializer is registered for `tomAiAnswers`; the restored panel becomes the page's panel (its page, its
 *         state), Show Q&A then reveals it — no second tab —, and a second restored panel is closed
 *   QPR-2 a changed filter and tab are stored and come back for a new panel; a tab the call names wins
 *   QPR-3 a stored filter naming a quest that no longer exists falls back to the default filter (its tab kept)
 *   QPR-4 a remote page starts from its URL and leaves the desk's stored view as it is
 *   QPR-5 restoredQaView: nothing stored, a malformed value, the normalised tab and filter
 */

import test, { after, describe } from 'node:test';
import assert from 'node:assert/strict';
import * as fs from 'fs';
import * as path from 'path';

const EXT = path.resolve(__dirname, '..', '..', '..');
const SANDBOX = fs.realpathSync(fs.mkdtempSync(path.join(EXT, '..', '..', '..', 'ztmp', 'vscode_extension_261231_rmcfollow12_qarestore-')));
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
const vs = installVscodeStub({ workspaceFolders: [WS], methodOverrides: { showWarningMessage: async () => undefined } });
const stub = vs.stub as Json;
stub.workspace.workspaceFile = { fsPath: path.join(WS, `${QUEST}.code-workspace`), scheme: 'file' };

import { setExtensionPath } from '../handler_shared.js';
import { WsPaths } from '../../utils/workspacePaths.js';
import { configureAnswersStore } from '../../services/userAnswersStore.js';
import { configureNotificationLog } from '../../services/notificationLog.js';
import { initQaPanel, QA_VIEW_TYPE, QaPageSession, showAnswers } from '../qaPanel-handler.js';
import { DEFAULT_QA_FILTER, restoredQaView } from '../../utils/qaView.js';
import { registerLiveHostPorts } from '../hostPortsLive.js';
import type { PageHost } from '../../utils/pageHost.js';
registerLiveHostPorts();

setExtensionPath(EXT);
configureAnswersStore(GS, () => WsPaths.aiRoot);
configureNotificationLog(path.join(GS, 'notifications.jsonl'), { windowId: () => 'w-test', quest: () => QUEST, run: () => 'default', who: () => ({ kind: 'agent' }) } as never);
const store = new Map<string, unknown>();
const workspaceState = { get: (k: string, d?: unknown) => (store.has(k) ? store.get(k) : d), update: async (k: string, v: unknown) => { if (v === undefined) { store.delete(k); } else { store.set(k, v); } }, keys: () => [...store.keys()] };
const context = { subscriptions: [] as Array<{ dispose(): void }>, extensionPath: EXT, globalStorageUri: { fsPath: GS }, workspaceState };
initQaPanel(context as never);
after(() => {
    for (const s of context.subscriptions) { s.dispose(); }
    configureAnswersStore(undefined, undefined);
    configureNotificationLog(undefined, undefined);
    vs.restore();
    fs.rmSync(SANDBOX, { recursive: true, force: true });
});

const KEY = `tomAi.qaPage.view.${QUEST}`;
const tick = (ms = 20): Promise<void> => new Promise((r) => setTimeout(r, ms));
const panels = (): Json[] => stub.window.__webviewPanels as Json[];
const page = (): Json => panels()[panels().length - 1];
const lastState = (p: Json = page()): Json => [...p.webview.__posted].reverse().find((m: Json) => m.type === 'state');
const send = async (m: Json, p: Json = page()): Promise<void> => { p.webview.__receive(m); await tick(); };
const serializer = (): Json => (stub.window.__serializers as Map<string, Json>).get(QA_VIEW_TYPE);
/** A panel as VS Code hands it back after a reload. */
const restoredPanel = (): Json => stub.window.createWebviewPanel(QA_VIEW_TYPE, 'Q&A');
/** Close the page's panel (the window "reloads"). */
const closePage = (): void => { for (const p of panels()) { if (p.visible) { p.dispose(); } } };

describe('the Q&A editor after a window reload (rmcfollow12)', () => {
    test('QPR-1: the serializer restores the tab as the page\'s panel', async () => {
        assert.equal(QA_VIEW_TYPE, 'tomAiAnswers');
        assert.ok(serializer(), 'registered at activation');
        const restored = restoredPanel();
        await serializer().deserializeWebviewPanel(restored);
        assert.match(restored.webview.html, /qaPanel/, 'the page');
        assert.equal(restored.webview.options.enableScripts, true);
        await send({ type: 'ready' }, restored);
        assert.ok(lastState(restored), 'its state');
        const count = panels().length;
        showAnswers();
        assert.equal(panels().length, count, 'Show Q&A reveals it: no second tab');
        const second = restoredPanel();
        await serializer().deserializeWebviewPanel(second);
        assert.equal(second.visible, false, 'a second restored panel is closed');
        closePage();
    });

    test('QPR-2: a changed filter and tab come back for a new panel', async () => {
        store.clear();
        showAnswers();
        await send({ type: 'filter', filter: { scope: 'selected', selected: ['q2'] } });
        await send({ type: 'tab', tab: 'decisions' });
        assert.deepEqual(store.get(KEY), { tab: 'decisions', filter: { scope: 'selected', selected: ['q2'] } }, 'stored per window and quest');
        closePage();
        // After the reload: the tab VS Code hands back.
        const restored = restoredPanel();
        await serializer().deserializeWebviewPanel(restored);
        await send({ type: 'ready' }, restored);
        assert.equal(lastState(restored).tab, 'decisions');
        assert.deepEqual(lastState(restored).filter, { scope: 'selected', selected: ['q2'] });
        closePage();
        // A new panel opened by the command: the same.
        showAnswers();
        await send({ type: 'ready' });
        assert.deepEqual([lastState().tab, lastState().filter.scope], ['decisions', 'selected']);
        closePage();
        // A tab the call names wins over the stored one.
        showAnswers({ tab: 'answers' });
        await send({ type: 'ready' });
        assert.deepEqual([lastState().tab, lastState().filter.scope], ['answers', 'selected']);
        closePage();
    });

    test('QPR-3: a stored filter of a quest that is gone falls back to the default', async () => {
        store.set(KEY, { tab: 'suggested', filter: { scope: 'selected', selected: ['q2', 'gone'] } });
        showAnswers();
        await send({ type: 'ready' });
        assert.equal(lastState().tab, 'suggested', 'the tab kept');
        assert.deepEqual(lastState().filter, DEFAULT_QA_FILTER);
        closePage();
    });

    test('QPR-4: a remote page leaves the desk\'s stored view alone', async () => {
        store.set(KEY, { tab: 'decisions', filter: { scope: 'workspace', selected: [] } });
        const posted: Json[] = [];
        const host: PageHost = {
            origin: { kind: 'remote', deviceId: 'd1', deviceName: 'iPhone' },
            post: (m) => { posted.push(m); return true; },
            notify: () => undefined,
            pick: async () => undefined, input: async () => undefined, confirm: async () => false,
        };
        const remote = new QaPageSession(host);
        remote.start({ tab: 'attention', filter: { scope: 'all', selected: [] } });
        await remote.onMessage({ type: 'filter', filter: { scope: 'selected', selected: ['q1'] } });
        await remote.onMessage({ type: 'tab', tab: 'answers' });
        assert.deepEqual([remote.tab, remote.filter.scope], ['answers', 'selected'], 'the remote page follows its own');
        assert.deepEqual(store.get(KEY), { tab: 'decisions', filter: { scope: 'workspace', selected: [] } }, 'the desk\'s view unchanged');
        remote.host = undefined;
    });

    test('QPR-5: restoredQaView', () => {
        assert.equal(restoredQaView(undefined, ['q1']), undefined);
        assert.equal(restoredQaView('x', ['q1']), undefined);
        assert.deepEqual(restoredQaView({ tab: 'nope', filter: { scope: 'weird' } }, ['q1']), { tab: 'questions', filter: DEFAULT_QA_FILTER });
        assert.deepEqual(restoredQaView({ tab: 'attention', filter: { scope: 'selected', selected: ['q1', 'q1'] } }, ['q1']), { tab: 'attention', filter: { scope: 'selected', selected: ['q1'] } });
        assert.deepEqual(restoredQaView({ tab: 'answers', filter: { scope: 'selected', selected: ['gone'] } }, ['q1']), { tab: 'answers', filter: DEFAULT_QA_FILTER });
    });
});
