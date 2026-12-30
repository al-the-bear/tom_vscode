/**
 * The queue-position rule and `confirmNeeded` through the real queue manager and the queue tools under the vscode stub
 * (collab_execution 02_cex2; the rule itself: utils/__tests__/queuePositionRule.test.ts).
 *
 *   QPM-1 a turn's own items: queued while a sending item's turn runs (runAsQueueItem), they go right after it in the
 *         order queued, ahead of the lane's other items, with `queuedByItem` recorded and kept in the item's file;
 *         queued outside a turn, at the end; an explicit position wins
 *   QPM-2 tomAi_addQueueItem: into `planning` by hand answers confirmNeeded and queues nothing; `confirm: true` queues;
 *         a planning item's own items pass
 *   QPM-3 tomAi_sendItemToQuest: confirmNeeded for the target's `planning` run; `confirm: true` delivers
 */

import test, { after, describe } from 'node:test';
import assert from 'node:assert/strict';
import * as fs from 'fs';
import * as path from 'path';

const EXT_ROOT = path.resolve(__dirname, '..', '..', '..');
const SANDBOX = fs.realpathSync(fs.mkdtempSync(path.join(EXT_ROOT, '..', '..', '..', 'ztmp', 'vscode_extension_261208_02_cex2_position-')));
const WS = path.join(SANDBOX, 'ws');
const HOME = path.join(SANDBOX, 'home');
const QUEST = 'q1';

function put(rel: string, text: string): void {
    const abs = path.join(WS, rel);
    fs.mkdirSync(path.dirname(abs), { recursive: true });
    fs.writeFileSync(abs, text);
}
put(`_ai/quests/${QUEST}/overview.${QUEST}.md`, '# Q1\n');
put('_ai/quests/q2/overview.q2.md', '# Q2\n');
put('.tom/tom_vscode_extension.json', '{}\n');
fs.mkdirSync(HOME, { recursive: true });
process.env.HOME = HOME;
process.env.USERPROFILE = HOME;

import { installVscodeStub } from './_vscode-stub.js';
import { withTiming } from './_timing.js';
const vscodeStub = installVscodeStub({ workspaceFolders: [WS] });
(vscodeStub.stub.workspace as Record<string, unknown>).workspaceFile = { fsPath: path.join(WS, `${QUEST}.code-workspace`), scheme: 'file' };

import { ChatVariablesStore } from '../../managers/chatVariablesStore.js';
import { ProcessStateStore } from '../../managers/processStateStore.js';
import { TimerEngine } from '../../managers/timerEngine.js';
import { PromptQueueManager } from '../../managers/promptQueueManager.js';
import { TomAiConfiguration } from '../../utils/tomAiConfiguration.js';
import { setExtensionPath } from '../../handlers/handler_shared.js';
import { getQueueFolder } from '../../storage/queueFileStorage.js';
import { runAsQueueItem } from '../../services/userWaits.js';
import { addQueueItemImpl, type PromptQueueAccess } from '../prompt-queue-tools.js';
import { sendItemToQuestImpl, type QuestSendAccess } from '../send-to-quest-tools.js';
import { waitForQueue } from './_queueWait.js';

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
after(() => {
    for (const stop of [() => PromptQueueManager.instance.dispose(), () => TimerEngine.instance.dispose()]) {
        try { stop(); } catch { /* not started */ }
    }
    for (const s of subscriptions.splice(0)) { try { s.dispose(); } catch { /* already gone */ } }
    vscodeStub.restore();
    fs.rmSync(SANDBOX, { recursive: true, force: true });
});

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Json = any;
const queue = (): PromptQueueManager => PromptQueueManager.instance;
const order = (): string[] => queue().items.map((i) => i.originalText);
const clear = (): void => { for (const i of [...queue().items]) { queue().remove(i.id); } };

describe('the queue-position rule in the manager and confirmNeeded in the tools', () => {
    test('QPQ-1: a turn\'s own items go right after it', async () => {
        clear();
        queue().autoSendEnabled = false;
        const a = await queue().enqueue({ originalText: 'a', run: 'default', deferSend: true });
        await queue().enqueue({ originalText: 'x', run: 'default', deferSend: true });
        // a's turn runs (its dispatch is not under test: its status is set as the manager would).
        (queue() as Json)._items.find((i: Json) => i.id === a.id).status = 'sending';
        const a1 = await runAsQueueItem(a.id, () => queue().enqueue({ originalText: 'a1', run: 'default', deferSend: true }));
        await runAsQueueItem(a.id, () => queue().enqueue({ originalText: 'a2', run: 'default', deferSend: true }));
        assert.deepEqual(order(), ['a', 'a1', 'a2', 'x'], 'in the order queued, ahead of x');
        assert.equal(queue().getById(a1.id)?.queuedByItem, a.id);
        const folder = getQueueFolder()!;
        const entryTexts = (): string[] => fs.readdirSync(folder).filter((f) => f.endsWith('.entry.queue.yaml')).map((f) => fs.readFileSync(path.join(folder, f), 'utf8'));
        await waitForQueue(() => entryTexts().filter((t) => t.includes(`queued-by-item: ${a.id}`)).length >= 2, { what: 'a1 and a2 written to their entry files' });
        const texts = entryTexts();
        assert.equal(texts.filter((t) => t.includes(`queued-by-item: ${a.id}`)).length, 2, 'kept in the files of a1 and a2');
        await queue().enqueue({ originalText: 'z', run: 'default', deferSend: true });
        assert.equal(order().at(-1), 'z', 'outside a turn: the end');
        await runAsQueueItem(a.id, () => queue().enqueue({ originalText: 'p', run: 'default', deferSend: true, position: 0 }));
        assert.equal(order()[0], 'p', 'an explicit position wins');
    });

    test('QPQ-2: tomAi_addQueueItem answers confirmNeeded', async () => {
        clear();
        let caller = { quest: QUEST, run: 'default' };
        const access = {
            enqueue: (o: Json) => queue().enqueue(o),
            items: () => queue().items,
            callerQueuedBy: () => caller,
        } as unknown as PromptQueueAccess;
        const refused = JSON.parse(await withTiming('tomAi_addQueueItem:confirmNeeded', () => addQueueItemImpl(access, { text: 'plan it', run: 'planning' })));
        assert.equal(refused.ok, false);
        assert.equal(refused.code, 'confirmNeeded');
        assert.equal(refused.warning, 'planningRun');
        assert.match(refused.error, /confirm: true/);
        assert.equal(queue().items.length, 0, 'nothing queued');
        const queued = JSON.parse(await addQueueItemImpl(access, { text: 'plan it', run: 'planning', confirm: true }));
        assert.equal(queued.ok, true, JSON.stringify(queued));
        caller = { quest: QUEST, run: 'planning' };
        const own = JSON.parse(await addQueueItemImpl(access, { text: 'a planning item\'s own', run: 'planning' }));
        assert.equal(own.ok, true, 'a planning item\'s own items pass');
        assert.equal(JSON.parse(await addQueueItemImpl(access, { text: 'plain', run: 'default' })).ok, true);
    });

    test('QPQ-3: tomAi_sendItemToQuest answers confirmNeeded', async () => {
        const delivered: Json[] = [];
        const access: QuestSendAccess = {
            currentQuest: () => QUEST,
            currentRun: () => 'default',
            runExists: () => true,
            questExists: (q) => q === 'q2' || q === QUEST,
            profileExists: () => true,
            listSessions: () => [],
            liveWindows: () => [],
            sender: () => ({ windowId: 'w1', host: 'h' }),
            deliver: (_ws, item) => { delivered.push(item); return '/inbox/x.yaml'; },
            now: () => new Date('2026-12-08T12:00:00Z'),
        };
        const refused = JSON.parse(await sendItemToQuestImpl(access, { quest: 'q2', text: 'plan this', run: 'planning' }));
        assert.equal(refused.code, 'confirmNeeded');
        assert.equal(delivered.length, 0);
        const sent = JSON.parse(await sendItemToQuestImpl(access, { quest: 'q2', text: 'plan this', run: 'planning', confirm: true }));
        assert.equal(sent.ok, true, JSON.stringify(sent));
        assert.equal(delivered.length, 1);
    });
});
