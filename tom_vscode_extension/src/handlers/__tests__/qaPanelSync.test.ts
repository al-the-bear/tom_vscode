/**
 * The Q&A editor follows the stores another window writes (vscimpb216): a suggested todo dismissed and a
 * Needs-attention item dismissed outside this panel leave its page by themselves (the folders' watchers, real
 * `fs.watch`), in every quest filter.
 *
 *   QSY-1 a suggestion of the filtered quest dismissed outside the panel: the page re-posts without it
 *   QSY-2 a Needs-attention item dismissed outside the panel: the page re-posts without it
 *   QSY-3 the failing case: the watchers lost (a dropped FSEvents event, a watcher gone without a word), a suggestion
 *         and a Needs-attention item dismissed outside the panel: the visible page's stamp check re-posts without them;
 *         a hidden page reads nothing until it is shown, then posts
 *   QSY-4 watchers that fail are made again: the page follows the stores after them
 */

import { describe, test, after } from 'node:test';
import assert from 'node:assert/strict';
import * as fs from 'fs';
import * as path from 'path';

const EXT = path.resolve(__dirname, '..', '..', '..');
const SANDBOX = fs.realpathSync(fs.mkdtempSync(path.join(EXT, '..', '..', '..', 'ztmp', 'vscode_extension_261217_vscimpb216_')));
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
const vs = installVscodeStub({ workspaceFolders: [WS] });
const stub = vs.stub as Json;
stub.workspace.workspaceFile = { fsPath: path.join(WS, `${QUEST}.code-workspace`), scheme: 'file' };

import { setExtensionPath } from '../handler_shared.js';
import { WsPaths } from '../../utils/workspacePaths.js';
import { configureAnswersStore } from '../../services/userAnswersStore.js';
import { configureNotificationLog } from '../../services/notificationLog.js';
import { dropQaWatchersForTests, failQaWatchersForTests, initQaPanel, setQaStampCheckForTests, showAnswers } from '../qaPanel-handler.js';
import { dismissSuggestedTodo, fileSuggestedTodo } from '../../managers/suggestedTodoStore.js';
import * as attention from '../../services/attentionStore.js';
import { registerLiveHostPorts } from '../hostPortsLive.js';
registerLiveHostPorts();

setExtensionPath(EXT);
configureAnswersStore(GS, () => WsPaths.aiRoot);
configureNotificationLog(path.join(GS, 'notifications.jsonl'), { windowId: () => 'w-test', quest: () => QUEST, run: () => 'default', who: () => ({ kind: 'agent' }) } as never);
const context = { subscriptions: [] as Array<{ dispose(): void }>, extensionPath: EXT, globalStorageUri: { fsPath: GS } };
initQaPanel(context as never);
after(() => {
    for (const s of context.subscriptions) { s.dispose(); }
    configureAnswersStore(undefined, undefined);
    configureNotificationLog(undefined, undefined);
    fs.rmSync(SANDBOX, { recursive: true, force: true });
});

const tick = (ms = 20): Promise<void> => new Promise((r) => setTimeout(r, ms));
const panels = (): Json[] => stub.window.__webviewPanels as Json[];
const page = (): Json => panels()[panels().length - 1];
const states = (): Json[] => page().webview.__posted.filter((m: Json) => m.type === 'state');
const lastState = (): Json => states()[states().length - 1];
const send = async (m: Json): Promise<void> => { page().webview.__receive(m); await tick(); };
/** Wait until the page re-posts a state that `ok` accepts (the watcher's debounce is 250 ms). */
async function reposted(ok: (s: Json) => boolean, ms = 3000): Promise<boolean> {
    const end = Date.now() + ms;
    while (Date.now() < end) {
        if (ok(lastState())) { return true; }
        await tick(50);
    }
    return false;
}
const RECORD = (id: string): Json => ({ id, title: `Todo ${id}`, description: `Do ${id}.\n\nDONE WHEN: done.`, status: 'not-started', priority: 'medium' });

describe('the Q&A editor follows another window\'s dismissals (vscimpb216)', () => {
    test('QSY-1: a suggestion dismissed outside the panel', async () => {
        assert.equal(fileSuggestedTodo(QUEST, RECORD('sy1_alqm-one'), { quest: 'q2' }, 'seen').ok, true);
        showAnswers({ tab: 'suggested' });
        await send({ type: 'ready' });
        assert.ok(lastState().suggested.some((r: Json) => r.id === 'sy1_alqm-one'));
        await tick(300);
        // Another window dismisses it: the store's write only, nothing tells this panel.
        assert.equal(dismissSuggestedTodo(QUEST, 'sy1_alqm-one', 'another window').ok, true);
        assert.ok(await reposted((s) => !s.suggested.some((r: Json) => r.id === 'sy1_alqm-one')), 'the page re-posts without it');
    });

    test('QSY-2: a Needs-attention item dismissed outside the panel', async () => {
        const posted = attention.postAttentionItem({ title: 'Sync me', text: '', mode: 'notify', source: { host: 'h', quest: QUEST }, actions: [] });
        assert.ok(posted.ok);
        const id = posted.ok ? posted.item.id : '';
        await send({ type: 'tab', tab: 'attention' });
        assert.ok(await reposted((s) => s.attention.some((r: Json) => r.id === id)));
        await tick(300);
        attention.writeAttentionAnswer(id, 'dismiss', { window: 'other', host: 'h' });
        attention.closeAttentionItem(id);
        assert.ok(await reposted((s) => !s.attention.some((r: Json) => r.id === id)), 'the page re-posts without it');
    });

    test('QSY-3: the watchers lost, both stores dismissed outside the panel', async () => {
        setQaStampCheckForTests(100);
        try {
            assert.equal(fileSuggestedTodo(QUEST, RECORD('sy3_alqm-lost'), { quest: 'q2' }, 'seen').ok, true);
            const posted = attention.postAttentionItem({ title: 'Lost one', text: '', mode: 'notify', source: { host: 'h', quest: QUEST }, actions: [] });
            const id = posted.ok ? posted.item.id : '';
            showAnswers({ tab: 'suggested' });
            await send({ type: 'tab', tab: 'suggested' });
            assert.ok(await reposted((s) => s.suggested.some((r: Json) => r.id === 'sy3_alqm-lost')));
            // Every event lost from here on (the late events of the writes above settled first).
            dropQaWatchersForTests();
            await tick(1200);
            page().visible = true;
            assert.equal(dismissSuggestedTodo(QUEST, 'sy3_alqm-lost', 'another window').ok, true);
            assert.ok(await reposted((s) => !s.suggested.some((r: Json) => r.id === 'sy3_alqm-lost')), 'the stamp check re-posts without the suggestion');
            await send({ type: 'tab', tab: 'attention' });
            assert.ok(lastState().attention.some((r: Json) => r.id === id));
            dropQaWatchersForTests();
            await tick(1200);
            // Hidden: nothing is read until it is shown.
            page().visible = false;
            attention.writeAttentionAnswer(id, 'dismiss', { window: 'other', host: 'h' });
            attention.closeAttentionItem(id);
            const before = states().length;
            await tick(400);
            assert.equal(states().length, before, 'hidden: no re-read');
            page().visible = true;
            page().__fireViewState?.();
            assert.ok(await reposted((s) => !s.attention.some((r: Json) => r.id === id)), 'visible again: the page re-posts without the item');
        } finally {
            setQaStampCheckForTests(undefined);
        }
    });

    test('QSY-4: watchers that fail are made again', async () => {
        showAnswers({ tab: 'suggested' });
        await send({ type: 'tab', tab: 'suggested' });
        await tick(300);
        failQaWatchersForTests();
        await tick(400);
        assert.equal(fileSuggestedTodo(QUEST, RECORD('sy4_alqm-again'), { quest: 'q2' }, 'seen').ok, true);
        assert.ok(await reposted((s) => s.suggested.some((r: Json) => r.id === 'sy4_alqm-again')));
        await tick(300);
        assert.equal(dismissSuggestedTodo(QUEST, 'sy4_alqm-again', 'another window').ok, true);
        assert.ok(await reposted((s) => !s.suggested.some((r: Json) => r.id === 'sy4_alqm-again')), 'the watchers made again follow the dismissal');
    });
});
