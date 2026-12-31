/**
 * Queue item up / down move one place as the queue editor shows the items (src/utils/queueMove.ts): past the
 * nearest item of the same status, not past the array neighbour of another group.
 *
 *   QM-1 a pending item with sent items above it (a todo walk's queue) moves up past the pending one above it
 *   QM-2 down skips items of other groups the same way
 *   QM-3 first / last of its group: no move (-1)
 *   QM-4 through the queue manager: up on the second pending item makes it the first pending item
 *   QM-5 (pefix2a) a pending item and a held one (todo-blocked, decision-needed) are one group: up moves a pending
 *        item in front of a held one, down moves a held item behind the next pending one
 *   QM-6 (rmcfollow17) within its lane: a held item moves up past a pending item and past another held item, and
 *        down, never past an item of another lane; a sending item of its lane is never overtaken
 *   QM-7 (rmcfollow17) through the queue manager: a held item moves up and down, and Move to top places it right after
 *        the item sending, never before it; its status is kept
 */

import test, { after, describe } from 'node:test';
import assert from 'node:assert/strict';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';

import { queueMoveTarget } from '../queueMove';
import { laneOf } from '../queueLanes';

const items = (...statuses: string[]) => statuses.map((status, i) => ({ id: `i${i}`, status }));

describe('queue up / down', () => {
    test('QUMO-1: up past the sent items between', () => {
        const q = items('pending', 'sent', 'sent', 'pending', 'staged');
        assert.equal(queueMoveTarget(q, 3, 'up'), 0);
    });

    test('QUMO-2: down past other groups', () => {
        const q = items('pending', 'sent', 'staged', 'pending');
        assert.equal(queueMoveTarget(q, 0, 'down'), 3);
    });

    test('QUMO-3: the ends of a group', () => {
        const q = items('sent', 'pending', 'sent', 'pending', 'staged');
        assert.equal(queueMoveTarget(q, 1, 'up'), -1);
        assert.equal(queueMoveTarget(q, 3, 'down'), -1);
        assert.equal(queueMoveTarget(q, 9, 'up'), -1);
    });

    test('QUMO-5: past a held item', () => {
        for (const held of ['todo-blocked', 'decision-needed']) {
            const q = items(held, 'sent', 'pending', 'staged');
            assert.equal(queueMoveTarget(q, 2, 'up'), 0, `${held}: a pending item goes in front`);
            assert.equal(queueMoveTarget(q, 0, 'down'), 2, `${held}: the held item lets it go first`);
        }
    });
});

describe('a held item moves within its lane (rmcfollow17)', () => {
    const inLanes = (...spec: Array<[string, string]>) => spec.map(([status, run], i) => ({ id: `i${i}`, status, run }));

    test('QUMO-6: up, down, the lane\'s ends, the item sending', () => {
        const q = inLanes(['pending', 'a'], ['decision-needed', 'a'], ['pending', 'b'], ['todo-blocked', 'a'], ['pending', 'a']);
        assert.equal(queueMoveTarget(q, 3, 'up', laneOf), 1, 'past another held item, not the other lane\'s pending one');
        assert.equal(queueMoveTarget(q, 1, 'up', laneOf), 0, 'past a pending item');
        assert.equal(queueMoveTarget(q, 1, 'down', laneOf), 3);
        assert.equal(queueMoveTarget(q, 3, 'down', laneOf), 4);
        assert.equal(queueMoveTarget(q, 4, 'down', laneOf), -1, 'the last of its lane');
        assert.equal(queueMoveTarget(q, 0, 'up', laneOf), -1, 'the first of its lane');
        assert.equal(queueMoveTarget(q, 2, 'up', laneOf), -1, 'alone in its lane');
        const s = inLanes(['pending', 'a'], ['sending', 'a'], ['todo-blocked', 'a'], ['sending', 'b'], ['pending', 'b']);
        assert.equal(queueMoveTarget(s, 2, 'up', laneOf), -1, 'the item sending in its lane is not overtaken');
        assert.equal(queueMoveTarget(s, 4, 'up', laneOf), -1, 'nor in another lane');
    });
});

// ---- QM-4: the manager -----------------------------------------------------

const SANDBOX = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'queue-move-')));
const WS = path.join(SANDBOX, 'ws');
const QUEST = 'q1';
fs.mkdirSync(path.join(WS, '_ai', 'quests', QUEST), { recursive: true });
fs.writeFileSync(path.join(WS, '_ai', 'quests', QUEST, `overview.${QUEST}.md`), '# Q1\n');
fs.mkdirSync(path.join(WS, '.tom'), { recursive: true });
fs.writeFileSync(path.join(WS, '.tom', 'tom_vscode_extension.json'), '{}\n');
process.env.HOME = path.join(SANDBOX, 'home');
fs.mkdirSync(process.env.HOME, { recursive: true });

import { installVscodeStub } from '../../tools/__tests__/_vscode-stub';
const stubbed = installVscodeStub({ workspaceFolders: [WS] });
(stubbed.stub.workspace as Record<string, unknown>).workspaceFile = { fsPath: path.join(WS, `${QUEST}.code-workspace`), scheme: 'file' };

import { ChatVariablesStore } from '../../managers/chatVariablesStore';
import { TimerEngine } from '../../managers/timerEngine';
import { PromptQueueManager, type QueuedPrompt } from '../../managers/promptQueueManager';
import { TomAiConfiguration } from '../../utils/tomAiConfiguration';

const subscriptions: Array<{ dispose(): void }> = [];
(function start(): void {
    const storage = path.join(SANDBOX, 'storage');
    fs.mkdirSync(storage, { recursive: true });
    const memento = (): unknown => {
        const values = new Map<string, unknown>();
        return { get: (k: string, d?: unknown) => values.has(k) ? values.get(k) : d, update: async (k: string, v: unknown) => { values.set(k, v); }, keys: () => [...values.keys()], setKeysForSync: () => undefined };
    };
    const context = {
        subscriptions, extensionPath: SANDBOX, extensionUri: { fsPath: SANDBOX, scheme: 'file' },
        globalStorageUri: { fsPath: storage, scheme: 'file' }, storageUri: { fsPath: storage, scheme: 'file' }, logUri: { fsPath: storage, scheme: 'file' },
        globalStoragePath: storage, storagePath: storage, logPath: storage, globalState: memento(), workspaceState: memento(),
        asAbsolutePath: (rel: string) => path.join(SANDBOX, rel),
    } as never;
    TomAiConfiguration.init(context);
    ChatVariablesStore.init(context);
    TimerEngine.init(context);
    PromptQueueManager.init(context);
})();
after(() => {
    for (const stop of [() => PromptQueueManager.instance.dispose(), () => TimerEngine.instance.dispose()]) {
        try { stop(); } catch { /* not started */ }
    }
    for (const s of subscriptions.splice(0)) { try { s.dispose(); } catch { /* already gone */ } }
    stubbed.restore();
    fs.rmSync(SANDBOX, { recursive: true, force: true });
});

describe('queue up / down in the manager', () => {
    test('QUMO-4: up over a sent item', async () => {
        const qm = PromptQueueManager.instance;
        qm.autoSendEnabled = false;
        const a = await qm.enqueue({ originalText: 'A', deferSend: true, initialStatus: 'pending' });
        const s = await qm.enqueue({ originalText: 'S', deferSend: true, initialStatus: 'pending' });
        const b = await qm.enqueue({ originalText: 'B', deferSend: true, initialStatus: 'pending' });
        (qm.getById(s.id) as QueuedPrompt).status = 'sent';
        const pendingOrder = (): string[] => qm.items.filter((i) => i.status === 'pending').map((i) => i.originalText);
        assert.deepEqual(pendingOrder(), ['A', 'B']);
        qm.move(b.id, 'up');
        assert.deepEqual(pendingOrder(), ['B', 'A'], 'B is now the first pending item');
        qm.move(b.id, 'up');
        assert.deepEqual(pendingOrder(), ['B', 'A'], 'already first: no move');
        qm.move(b.id, 'down');
        assert.deepEqual(pendingOrder(), ['A', 'B']);
        for (const i of [a, s, b]) { qm.remove(i.id); }
    });

    test('QUMO-7: a held item up, down and to the top', async () => {
        const qm = PromptQueueManager.instance;
        qm.autoSendEnabled = false;
        const s = await qm.enqueue({ originalText: 'S', deferSend: true, initialStatus: 'pending' });
        const p = await qm.enqueue({ originalText: 'P', deferSend: true, initialStatus: 'pending' });
        const h = await qm.enqueue({ originalText: 'H', deferSend: true, initialStatus: 'pending' });
        const d = await qm.enqueue({ originalText: 'D', deferSend: true, initialStatus: 'pending' });
        (qm.getById(s.id) as QueuedPrompt).status = 'sending';
        (qm.getById(h.id) as QueuedPrompt).status = 'todo-blocked';
        (qm.getById(d.id) as QueuedPrompt).status = 'decision-needed';
        const order = (): string[] => qm.items.map((i) => i.originalText);
        qm.move(d.id, 'up');
        assert.deepEqual(order(), ['S', 'P', 'D', 'H'], 'past another held item');
        qm.move(d.id, 'up');
        assert.deepEqual(order(), ['S', 'D', 'P', 'H'], 'past a pending item');
        qm.move(d.id, 'up');
        assert.deepEqual(order(), ['S', 'D', 'P', 'H'], 'the item sending is not overtaken');
        qm.move(d.id, 'down');
        assert.deepEqual(order(), ['S', 'P', 'D', 'H']);
        qm.move(h.id, 'front');
        assert.deepEqual(order(), ['S', 'H', 'P', 'D'], 'to the top: right after the item sending');
        qm.move(h.id, 'front');
        assert.deepEqual(order(), ['S', 'H', 'P', 'D'], 'already there');
        assert.deepEqual([qm.getById(h.id)?.status, qm.getById(d.id)?.status], ['todo-blocked', 'decision-needed'], 'statuses kept');
        for (const i of [s, p, h, d]) { qm.remove(i.id); }
    });
});
