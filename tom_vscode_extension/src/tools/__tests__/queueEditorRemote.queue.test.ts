/**
 * The queue editor's remote page session (handlers/queueEditor-handler.ts createQueueEditorRemoteSession; the idea
 * remote_control, part-queue) with a fake page host and the real queue manager under the vscode stub.
 *
 *   QER-1 getState answered with the whole state (its items, the run contexts with the run bar's buttons), marked as
 *         the remote's; a large queue sends the unsent items and the last 20 sent
 *   QER-2 the run bar: Pause switches the run's sending off with the device as its source, Resume on again
 *   QER-3 the allowed messages reach the manager and tell through the host, never `vscode.window`: a resend of an item
 *         that is not there, a checkpoint that no longer waits, an interrupt with nothing running, a blocked todo;
 *         Hard interrupt asks first on a phone (declined: nothing); a type not on the list answers "not available on
 *         the remote"
 *   QER-4 two sessions keep their own settings run and their own collapsed details
 *   QER-5 the registration's allow-list: the four actions and the unblocking ones, the toolbar's sending switch, the
 *         item moves (rmcfollow19); nothing else that edits the queue or its other settings
 *   QER-7 (rmcfollow19) the item moves on a phone: Move up, Move down and Move to top reach the manager's move, the
 *         same path as at the desk
 *   QER-6 (rmcfollow2) the toolbar's sending switch on a phone is the run bar's Pause / Resume of the run it names (the
 *         device the source); at the desk it is not handled here (the queue setting's own toggle)
 */

import test, { after, describe } from 'node:test';
import assert from 'node:assert/strict';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';

const EXT_ROOT = path.resolve(__dirname, '..', '..', '..');
const SANDBOX = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'queue-editor-remote-')));
const WS = path.join(SANDBOX, 'ws');
const HOME = path.join(SANDBOX, 'home');
const QUEST = 'q1';
fs.mkdirSync(path.join(WS, '_ai', 'quests', QUEST), { recursive: true });
fs.mkdirSync(path.join(SANDBOX, '.tom'), { recursive: true });
fs.writeFileSync(path.join(SANDBOX, '.tom', 'tom_root.yaml'), 'root: true\n');
fs.writeFileSync(path.join(WS, '_ai', 'quests', QUEST, `overview.${QUEST}.md`), '# Q1\n');
fs.writeFileSync(path.join(SANDBOX, '.tom', 'tom_vscode_extension.json'), JSON.stringify({
    anthropic: { profiles: [{ id: 'sdk', name: 'SDK', systemPrompt: '', configurationId: 'c-sdk' }], configurations: [{ id: 'c-sdk', name: 'Agent SDK', model: 'claude-test', transport: 'agentSdk' }] },
}, null, 2));
fs.mkdirSync(HOME, { recursive: true });
process.env.HOME = HOME;
process.env.USERPROFILE = HOME;

import { installVscodeStub } from './_vscode-stub.js';
const vscodeStub = installVscodeStub({ workspaceFolders: [WS] });
(vscodeStub.stub.workspace as Record<string, unknown>).workspaceFile = { fsPath: path.join(WS, `${QUEST}.code-workspace`), scheme: 'file' };

import { ChatVariablesStore } from '../../managers/chatVariablesStore.js';
import { TimerEngine } from '../../managers/timerEngine.js';
import { PromptQueueManager } from '../../managers/promptQueueManager.js';
import { TomAiConfiguration } from '../../utils/tomAiConfiguration.js';
import { setExtensionPath } from '../../handlers/handler_shared.js';
import { QUEUE_REMOTE_MESSAGES, createQueueEditorRemoteSession, handleControlMessage, remoteQueueState, REMOTE_SENT_ITEMS } from '../../handlers/queueEditor-handler.js';
import type { PageHost, PageNotifyLevel, PageConfirmRequest } from '../../utils/pageHost.js';

const subscriptions: Array<{ dispose(): void }> = [];
(function start(): void {
    const storage = path.join(SANDBOX, 'storage');
    fs.mkdirSync(storage, { recursive: true });
    const memento = (): unknown => {
        const values = new Map<string, unknown>();
        return { get: (k: string, d?: unknown) => values.has(k) ? values.get(k) : d, update: async (k: string, v: unknown) => { values.set(k, v); }, keys: () => [...values.keys()], setKeysForSync: () => undefined };
    };
    const context = {
        subscriptions, extensionPath: EXT_ROOT, extensionUri: { fsPath: EXT_ROOT, scheme: 'file' },
        globalStorageUri: { fsPath: storage, scheme: 'file' }, storageUri: { fsPath: storage, scheme: 'file' }, logUri: { fsPath: storage, scheme: 'file' },
        globalStoragePath: storage, storagePath: storage, logPath: storage, globalState: memento(), workspaceState: memento(),
        asAbsolutePath: (rel: string) => path.join(EXT_ROOT, rel),
    } as never;
    setExtensionPath(EXT_ROOT);
    TomAiConfiguration.init(context);
    ChatVariablesStore.init(context);
    TimerEngine.init(context);
    PromptQueueManager.init(context);
})();
const sessions: Array<{ dispose(): void }> = [];
after(() => {
    for (const s of sessions) { s.dispose(); }
    for (const stop of [() => PromptQueueManager.instance.dispose(), () => TimerEngine.instance.dispose()]) {
        try { stop(); } catch { /* not started */ }
    }
    for (const s of subscriptions.splice(0)) { try { s.dispose(); } catch { /* already gone */ } }
    vscodeStub.restore();
    fs.rmSync(SANDBOX, { recursive: true, force: true });
});

function fakeHost(confirmAnswer = false) {
    const posted: Array<Record<string, unknown>> = [];
    const notes: Array<[PageNotifyLevel, string]> = [];
    const confirms: PageConfirmRequest[] = [];
    const host: PageHost = {
        origin: { kind: 'remote', deviceId: 'd1', deviceName: 'iPhone' },
        post: (m) => { posted.push(m as Record<string, unknown>); return true; },
        notify: (level, text) => { notes.push([level, text]); },
        pick: async () => undefined, input: async () => undefined,
        confirm: async (r) => { confirms.push(r); return confirmAnswer; },
    };
    return { host, posted, notes, confirms };
}
const open = (confirmAnswer = false) => {
    const h = fakeHost(confirmAnswer);
    const s = createQueueEditorRemoteSession(h.host, 'iPhone');
    sessions.push(s);
    return { ...h, s };
};
const windowNotices = () => vscodeStub.spies.calls.filter((c) => /^window\.show(Information|Warning|Error)Message$/.test(c.method));

describe('the queue editor on a phone', () => {
    test('QER-1: the state', async () => {
        await PromptQueueManager.instance.enqueue({ originalText: 'Write the draft', run: 'r1', runIsExplicit: true, deferSend: true, initialStatus: 'staged' } as never);
        const p = open();
        await p.s.onMessage({ type: 'getState' });
        const state = p.posted.at(-1)!;
        assert.equal(state.remote, true);
        assert.ok((state.items as Array<{ text?: string; originalText?: string }>).length >= 1);
        assert.ok(state.runContexts && typeof state.runContexts === 'object');
        const many = { items: [...Array.from({ length: 30 }, (_, i) => ({ id: `s${i}`, status: 'sent' })), { id: 'p', status: 'pending' }] };
        const trimmed = remoteQueueState(many).items as Array<{ id: string }>;
        assert.equal(trimmed.length, REMOTE_SENT_ITEMS + 1);
        assert.equal(trimmed[0].id, 's10', 'the last 20 sent');
        assert.equal(trimmed.at(-1)!.id, 'p', 'every unsent item');
    });

    test('QER-2: Pause and Resume from the run bar', async () => {
        const p = open();
        PromptQueueManager.instance.setRunAutoSend('r1', true, 'test');
        await p.s.onMessage({ type: 'runControl', run: 'r1', action: 'pause' });
        assert.equal(PromptQueueManager.instance.runQueueSettings('r1').autoSend, false);
        assert.equal(PromptQueueManager.instance.controlNotes.r1, 'paused by remote:iPhone', 'the source names the device');
        await p.s.onMessage({ type: 'runControl', run: 'r1', action: 'resume' });
        assert.equal(PromptQueueManager.instance.runQueueSettings('r1').autoSend, true);
        PromptQueueManager.instance.setRunAutoSend('r1', false, 'test');
    });

    test('QER-3: the allowed messages tell through the host', async () => {
        vscodeStub.spies.clear();
        const p = open();
        await p.s.onMessage({ type: 'resendLastPrompt', id: 'nope' });
        assert.match(p.notes.at(-1)![1], /^Resend failed:/);
        await p.s.onMessage({ type: 'continueCheckpoint', id: 'nope' });
        assert.deepEqual(p.notes.at(-1), ['warning', 'The checkpoint is no longer waiting.']);
        await p.s.onMessage({ type: 'interruptActiveForContinuation', run: 'r1' });
        assert.deepEqual(p.notes.at(-1), ['info', 'No prompt is currently running.']);
        await p.s.onMessage({ type: 'skipBlockedTodo', id: 'nope' });
        assert.match(p.notes.at(-1)![1], /^Nothing to continue/);
        await p.s.onMessage({ type: 'hardInterruptNow', id: 'nope' });
        assert.equal(p.confirms.length, 1, 'a hard interrupt asks first on a phone');
        assert.match(p.confirms[0].title, /Hard interrupt now\?/);
        await p.s.onMessage({ type: 'clearAll', run: 'r1' });
        assert.deepEqual(p.notes.at(-1), ['warning', 'not available on the remote']);
        assert.ok(PromptQueueManager.instance.items.length >= 1, 'nothing was cleared');
        assert.deepEqual(windowNotices(), [], 'nothing reached vscode.window');
    });

    test('QER-4: each page its own view state', async () => {
        const a = open();
        const b = open();
        await a.s.onMessage({ type: 'setSettingsRun', run: 'r1' });
        await b.s.onMessage({ type: 'setSettingsRun', run: 'r2' });
        assert.equal(a.s.session.settingsRun, 'r1');
        assert.equal(b.s.session.settingsRun, 'r2');
        await a.s.onMessage({ type: 'setDetailsExpanded', id: 'x1', expanded: false });
        assert.deepEqual([...a.s.session.collapsed], ['x1']);
        assert.deepEqual([...b.s.session.collapsed], []);
    });

    test('QER-5: the allow-list', () => {
        for (const t of ['getState', 'runControl', 'toggleAutoSend', 'proceedRun', 'resendLastPrompt', 'resetToPending', 'retryAllErrors', 'retryWaitingNow', 'retryRetryingNow',
            'continueOnProfile', 'continueCheckpoint', 'interruptActiveForContinuation', 'hardInterruptNow', 'skipBlockedTodo', 'runBlockedTodoAnyway',
            'proceedAnywayLeases', 'proceedAnywayPhaseHold', 'messageRunningItem', 'answerItemAsk', 'setSettingsRun', 'setDetailsExpanded',
            'moveUp', 'moveDown', 'moveToFront']) {
            assert.ok(QUEUE_REMOTE_MESSAGES.includes(t), t);
        }
        for (const t of ['addPrompt', 'removeItem', 'clearAll', 'clearSent', 'toggleAutoStart', 'toggleAutoPause', 'toggleAutoContinue', 'makeRunSettingsDefault', 'pickRole', 'openItemLiveTrail']) {
            assert.ok(!QUEUE_REMOTE_MESSAGES.includes(t), t);
        }
    });

    test('QER-7: the item moves on a phone', async () => {
        const qm = PromptQueueManager.instance;
        qm.setRunAutoSend('r7', false, 'test');
        const mk = (text: string) => qm.enqueue({ originalText: text, run: 'r7', runIsExplicit: true, deferSend: true, initialStatus: 'pending' } as never);
        const a = await mk('A');
        const b = await mk('B');
        const c = await mk('C');
        const order = (): string[] => qm.items.filter((i) => i.run === 'r7').map((i) => i.originalText);
        const p = open();
        await p.s.onMessage({ type: 'moveUp', id: b.id });
        assert.deepEqual(order(), ['B', 'A', 'C']);
        await p.s.onMessage({ type: 'moveDown', id: b.id });
        assert.deepEqual(order(), ['A', 'B', 'C']);
        await p.s.onMessage({ type: 'moveToFront', id: c.id });
        assert.deepEqual(order(), ['C', 'A', 'B']);
        assert.ok(!p.notes.some(([, text]) => text === 'not available on the remote'), 'not refused');
        for (const i of [a, b, c]) { qm.remove(i.id); }
    });

    test('QER-6: the toolbar\'s sending switch on a phone', async () => {
        const qm = PromptQueueManager.instance;
        const p = open();
        qm.setRunAutoSend('r1', true, 'test');
        await p.s.onMessage({ type: 'toggleAutoSend', run: 'r1' });
        assert.equal(qm.runQueueSettings('r1').autoSend, false, 'paused');
        assert.equal(qm.controlNotes.r1, 'paused by remote:iPhone', 'the device the source, as the run bar');
        await p.s.onMessage({ type: 'toggleAutoSend', run: 'r1' });
        assert.equal(qm.runQueueSettings('r1').autoSend, true, 'resumed');
        assert.ok(!p.notes.some(([, text]) => text === 'not available on the remote'), 'not refused');
        // At the desk the control path leaves it to the queue setting's own toggle.
        const desk = fakeHost();
        assert.equal(await handleControlMessage({ host: desk.host, remote: false, collapsed: new Set() } as never, { type: 'toggleAutoSend', run: 'r1' }), false);
        assert.equal(qm.runQueueSettings('r1').autoSend, true, 'unchanged by the control path');
        qm.setRunAutoSend('r1', false, 'test');
    });
});
