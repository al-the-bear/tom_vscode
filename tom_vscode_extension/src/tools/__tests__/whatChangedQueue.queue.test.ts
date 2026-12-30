/**
 * The what-changed prompts through the real todo writer and prompt queue under the vscode stub (collab_execution
 * 02_cex5; the mechanism: services/__tests__/whatChanged.test.ts).
 *
 *   WCQ-1 a todo completed by hand (no queue item): a what-changed item at the front of the quest-keeper lane, in the
 *         informed session, "no commits recorded"; a cancelled todo sends nothing
 *   WCQ-2 a todo completed in an item's turn is combined into the waiting prompt, with its commits (none here)
 *   WCQ-3 the todos of a process item's walk: nothing one by one, one prompt when the item is finished
 *   WCQ-4 the Prompt Queue toggle: the quest's master switch off in its quest layer, then nothing is sent
 */

import test, { after, describe } from 'node:test';
import assert from 'node:assert/strict';
import * as fs from 'fs';
import * as path from 'path';

const EXT_ROOT = path.resolve(__dirname, '..', '..', '..');
const SANDBOX = fs.realpathSync(fs.mkdtempSync(path.join(EXT_ROOT, '..', '..', '..', 'ztmp', 'vscode_extension_261208_02_cex5_whatchanged-')));
const WS = path.join(SANDBOX, 'ws');
const HOME = path.join(SANDBOX, 'home');
const QUEST = 'q1';

function put(rel: string, text: string): void {
    const abs = path.join(WS, rel);
    fs.mkdirSync(path.dirname(abs), { recursive: true });
    fs.writeFileSync(abs, text);
}
const todos = ['a1', 'a2', 'a3', 'p1', 'p2', 'c1', 'z1'].map((id) => `  - id: ${id}_x-t\n    title: Todo ${id}\n    status: in-progress\n`).join('');
put(`_ai/quests/${QUEST}/overview.${QUEST}.md`, '# Q1\n');
put(`_ai/quests/${QUEST}/todos.${QUEST}.todo.yaml`, `todos:\n${todos}`);
put('.tom/tom_vscode_extension.json', '{}\n');
fs.mkdirSync(HOME, { recursive: true });
process.env.HOME = HOME;
process.env.USERPROFILE = HOME;

import { installVscodeStub } from './_vscode-stub.js';
const vscodeStub = installVscodeStub({ workspaceFolders: [WS] });
(vscodeStub.stub.workspace as Record<string, unknown>).workspaceFile = { fsPath: path.join(WS, `${QUEST}.code-workspace`), scheme: 'file' };

import { ChatVariablesStore } from '../../managers/chatVariablesStore.js';
import { ProcessStateStore } from '../../managers/processStateStore.js';
import { TimerEngine } from '../../managers/timerEngine.js';
import { PromptQueueManager, type QueuedPrompt } from '../../managers/promptQueueManager.js';
import * as questTodo from '../../managers/questTodoManager.js';
import { TomAiConfiguration } from '../../utils/tomAiConfiguration.js';
import { setExtensionPath } from '../../handlers/handler_shared.js';
import { runAsQueueItem } from '../../services/userWaits.js';
import { KEEPER_SESSION } from '../../services/questKeeper.js';
import { setWhatChangedEnabled, startWhatChanged, whatChangedSettings } from '../../handlers/whatChangedLive.js';
import { settleQueue, wait } from './_queueWait.js';

const HISTORY = path.join(WS, '_ai', 'quests', QUEST, 'history');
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
    ProcessStateStore.init(context);
    TimerEngine.init(context);
    PromptQueueManager.init(context);
})();
for (const run of ['default', 'quest-keeper']) { PromptQueueManager.instance.setRunQueueSettings(run, { autoSend: false }); }
const stop = startWhatChanged(QUEST, HISTORY);
after(() => {
    stop();
    for (const s of [() => PromptQueueManager.instance.dispose(), () => TimerEngine.instance.dispose()]) {
        try { s(); } catch { /* not started */ }
    }
    for (const s of subscriptions.splice(0)) { try { s.dispose(); } catch { /* already gone */ } }
    vscodeStub.restore();
    fs.rmSync(SANDBOX, { recursive: true, force: true });
});

const queue = (): PromptQueueManager => PromptQueueManager.instance;
const whatChangedItems = (): QueuedPrompt[] => queue().items.filter((i) => i.keeperKind === 'what-changed');
const complete = (id: string, status: questTodo.QuestTodoStatus = 'completed'): void => { questTodo.updateTodo(QUEST, `${id}_x-t`, { status }); };
/** Make `item` the one sending, its work begun. */
function sending(item: QueuedPrompt): QueuedPrompt {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const live = (queue() as any)._items.find((i: QueuedPrompt) => i.id === item.id) as QueuedPrompt;
    live.status = 'sending';
    live.startedAt = new Date().toISOString();
    return live;
}

describe('what-changed prompts in the queue', () => {
    test('WCQ-1: a todo completed by hand', async () => {
        await queue().enqueue({ originalText: 'the keeper is busy', run: 'quest-keeper', initialStatus: 'pending' });
        complete('a1');
        await settleQueue({ quietMs: 100 });
        const [item] = whatChangedItems();
        assert.ok(item, 'a what-changed item');
        assert.deepEqual([item.run, item.session, item.role], ['quest-keeper', KEEPER_SESSION, 'quest_keeper']);
        assert.equal(queue().items.filter((i) => i.run === 'quest-keeper')[0].id, item.id, 'at the front of the lane');
        assert.match(item.originalText, /Todo completed:\*\* `a1_x-t` — Todo a1\n {2}- no commits recorded \(completed by hand\)/);
        complete('c1', 'cancelled');
        // A fixed wait on purpose: the check after it is that something does NOT happen in this time.
        await wait(100);
        assert.ok(!whatChangedItems()[0].originalText.includes('c1_x-t'), 'a cancelled todo sends nothing');
    });

    test('WCQ-2: completed in an item\'s turn, combined', async () => {
        const worker = sending(await queue().enqueue({ originalText: 'work a2', run: 'default', initialStatus: 'pending' }));
        await runAsQueueItem(worker.id, async () => { complete('a2'); });
        await settleQueue({ quietMs: 100 });
        assert.equal(whatChangedItems().length, 1, 'combined into the waiting prompt');
        const text = whatChangedItems()[0].originalText;
        assert.match(text, /`a1_x-t`[\s\S]*`a2_x-t` — Todo a2\n {2}- no commits/);
        assert.ok(!/a2_x-t[^\n]*\n {2}- no commits recorded/.test(text), 'not by hand');
    });

    test('WCQ-3: a process item\'s walk sends one prompt at its end', async () => {
        // The waiting prompt goes out: the walk's prompt is a new one.
        sending(whatChangedItems()[0]);
        const walk = sending(await queue().enqueue({ originalText: 'the step\'s walk', run: 'default', initialStatus: 'pending', processItem: true }));
        await runAsQueueItem(walk.id, async () => { complete('p1'); complete('p2'); });
        // A fixed wait on purpose: the check after it is that something does NOT happen in this time.
        await wait(100);
        assert.equal(whatChangedItems().filter((i) => i.status === 'pending').length, 0, 'nothing one by one');
        walk.status = 'sent';
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        await (queue() as any)._itemFinished(walk, { kind: 'done' });
        await settleQueue({ quietMs: 100 });
        const pending = whatChangedItems().filter((i) => i.status === 'pending');
        assert.equal(pending.length, 1, 'one prompt');
        assert.match(pending[0].originalText, new RegExp(`the walk of the process item ${walk.id} ended[\\s\\S]*p1_x-t[\\s\\S]*p2_x-t`));
    });

    test('WCQ-4: the Prompt Queue toggle', async () => {
        assert.equal(whatChangedSettings(QUEST).enabled, true, 'on by default');
        setWhatChangedEnabled(QUEST, false);
        assert.equal(whatChangedSettings(QUEST).enabled, false);
        const file = fs.readFileSync(path.join(WS, '_ai', 'quests', QUEST, 'config', `extension_config.${QUEST}.yaml`), 'utf8');
        assert.match(file, /questKeeperNotifications:\n\s+enabled: false/, 'in the quest layer');
        const before = whatChangedItems().map((i) => i.originalText).join('\n');
        complete('z1');
        // A fixed wait on purpose: the check after it is that something does NOT happen in this time.
        await wait(100);
        assert.equal(whatChangedItems().map((i) => i.originalText).join('\n'), before, 'nothing sent');
        setWhatChangedEnabled(QUEST, true);
        assert.equal(whatChangedSettings(QUEST).enabled, true);
    });
});
