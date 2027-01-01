/**
 * The quest keeper through the real prompt queue under the vscode stub (collab_execution 02_cex4; the logic:
 * services/__tests__/questKeeper.test.ts).
 *
 *   QKQ-1 a planning item (its session based on default@quest-keeper) is held by the send gate, says why, and
 *         queues the read-in once at the front of the quest-keeper lane — in the informed session, as the
 *         quest_keeper role, kept as `keeper-kind: read-in` in its entry file; the read-in names the quest's files
 *   QKQ-2 the read-in done: its summary in the state file, the planning item free
 *   QKQ-3 a heartbeat done: the compaction queued at the front of the lane; the planning item waits for it and
 *         `tomAi_listQueue` says so; the compaction and its re-seed done: free again
 *   QKQ-4 Inform now through the live keeper; the view SESSIONS shows
 */

import test, { after, describe } from 'node:test';
import assert from 'node:assert/strict';
import * as fs from 'fs';
import * as path from 'path';

const EXT_ROOT = path.resolve(__dirname, '..', '..', '..');
const SANDBOX = fs.realpathSync(fs.mkdtempSync(path.join(EXT_ROOT, '..', '..', '..', 'ztmp', 'vscode_extension_261208_02_cex4_keeper-')));
const WS = path.join(SANDBOX, 'ws');
const HOME = path.join(SANDBOX, 'home');
const QUEST = 'q1';

function put(rel: string, text: string): void {
    const abs = path.join(WS, rel);
    fs.mkdirSync(path.dirname(abs), { recursive: true });
    fs.writeFileSync(abs, text);
}
put(`_ai/quests/${QUEST}/overview.${QUEST}.md`, '# Q1\n');
put(`_ai/quests/${QUEST}/progress.${QUEST}.md`, '# Progress\n');
put(`_ai/quests/${QUEST}/notes/quest-notes.md`, '# Notes\n');
put(`_ai/quests/${QUEST}/todos.${QUEST}.todo.yaml`, 'todos:\n  - id: a1_x-open\n    title: Open one\n    status: not-started\n  - id: a2_x-done\n    title: Done one\n    status: completed\n');
// Five days before the run, so it is inside the read-in's window (READ_IN_ARCHIVED_DAYS) whatever the date of the run.
const RECENTLY = new Date(Date.now() - 5 * 86_400_000).toISOString().slice(0, 10);
put(`_ai/quests/${QUEST}/todos-archived.${QUEST}.todo.yaml`, `todos:\n  - id: a0_x-recent\n    title: Archived lately\n    status: completed\n    archived: ${RECENTLY}\n  - id: a9_x-old\n    title: Archived long ago\n    status: completed\n    archived: 2026-01-01\n`);
put(`_ai/quests/${QUEST}/config/extension_config.${QUEST}.yaml`, 'defaultResources:\n  - git://github.com/me/libs#pkg/\n');
put('libs/pkg/README.md', '# Pkg\n');
put('libs/pkg/doc/guide.md', '# Guide\n');
put('_ai/roles/quest_keeper/role.md', '# Quest Keeper\n');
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
import { TomAiConfiguration } from '../../utils/tomAiConfiguration.js';
import { setExtensionPath } from '../../handlers/handler_shared.js';
import { getQueueFolder } from '../../storage/queueFileStorage.js';
import { createSession, readSession, saveSessionId } from '../../services/agentSdkSessionStore.js';
import { KEEPER_SESSION, keeperView } from '../../services/questKeeper.js';
import { liveKeeperPort, readKeeperState, startQuestKeeper } from '../../services/questKeeperLive.js';
import { listQueueImpl, projectQueueItem, type PromptQueueAccess } from '../prompt-queue-tools.js';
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
const keeperStart = (() => {
    createSession(HISTORY, KEEPER_SESSION, { mode: 'continue' });
    createSession(HISTORY, 'default@planning', { mode: 'per-prompt', basedOn: KEEPER_SESSION });
    for (const run of ['default', 'planning', 'quest-keeper']) { PromptQueueManager.instance.setRunQueueSettings(run, { autoSend: false }); }
    // The repository cloned here that the default resource names (02_cex7).
    return startQuestKeeper(QUEST, HISTORY, WS, () => undefined, () => [{ absolutePath: path.join(WS, 'libs'), url: 'git@github.com:me/libs.git' }]);
})();
after(() => {
    keeperStart.stop();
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
const keeperItems = (kind: string): QueuedPrompt[] => queue().items.filter((i) => i.keeperKind === kind);
/** The queue finishes `item` as its send would: its answer, then the finished hook. */
async function finish(item: QueuedPrompt, answer: string): Promise<void> {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const live = (queue() as any)._items.find((i: QueuedPrompt) => i.id === item.id) as QueuedPrompt;
    live.status = 'sent';
    live.answerText = answer;
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    await (queue() as any)._itemFinished(live, { kind: 'done' });
    await settleQueue({ quietMs: 100 });
}
const access = { items: () => queue().items.map((i) => ({ ...projectQueueItem(i), ...(queue().sendGateOf(i) ? { sendGate: queue().sendGateOf(i) } : {}) })), autoSendEnabled: () => false, pendingCount: () => 0 } as unknown as PromptQueueAccess;

let planningItem: QueuedPrompt;

describe('the quest keeper in the queue', () => {
    test('QKQ-1: a planning item waits and queues the read-in once', async () => {
        await queue().enqueue({ originalText: 'keeper lane first item', run: 'quest-keeper', initialStatus: 'pending' });
        planningItem = await queue().enqueue({ originalText: 'analyse issue 12', run: 'planning', session: 'default@planning', initialStatus: 'pending' });
        assert.match(queue().sendGateOf(planningItem)!, /waits for the read-in of default@quest-keeper/);
        await settleQueue({ quietMs: 100 });
        assert.match(queue().sendGateOf(planningItem)!, /^waits for the read-in of default@quest-keeper$/);
        const readIns = keeperItems('read-in');
        assert.equal(readIns.length, 1, 'queued once');
        const readIn = readIns[0];
        assert.deepEqual([readIn.run, readIn.session, readIn.role], ['quest-keeper', KEEPER_SESSION, 'quest_keeper']);
        const lane = queue().items.filter((i) => i.run === 'quest-keeper');
        assert.equal(lane[0].id, readIn.id, 'at the front of the quest-keeper lane');
        for (const part of ['history/trail.', 'overview.q1.md', 'progress.q1.md', 'notes/quest-notes.md', '`a1_x-open`', '`a0_x-recent`', 'libs/pkg/README.md', 'libs/pkg/doc/guide.md']) {
            assert.ok(readIn.originalText.includes(part), part);
        }
        assert.ok(!readIn.originalText.includes('a2_x-done') && !readIn.originalText.includes('a9_x-old'), 'neither completed nor archived long ago');
        queue().sendGateOf(planningItem);
        // A fixed wait on purpose: the check after it is that something does NOT happen in this time.
        await wait(50);
        assert.equal(keeperItems('read-in').length, 1, 'still once');
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        assert.ok(!(queue() as any)._laneStarts(new Set(['planning'])).some((i: QueuedPrompt) => i.id === planningItem.id), 'its lane does not start it');
        await settleQueue();
        const folder = getQueueFolder()!;
        const files = fs.readdirSync(folder).map((f) => fs.readFileSync(path.join(folder, f), 'utf8'));
        assert.ok(files.some((t) => t.includes('keeper-kind: read-in')), 'kept in its entry file');
        assert.equal(keeperView(readKeeperState(HISTORY), queue().items).state, 'reading in');
    });

    test('QKQ-2: the read-in done', async () => {
        await finish(keeperItems('read-in')[0], 'Read.\n\n## Summary\n\nOne todo open: a1.');
        const state = readKeeperState(HISTORY);
        assert.deepEqual([state.readIn?.status, state.readInSummary?.text], ['done', 'One todo open: a1.']);
        assert.equal(queue().sendGateOf(planningItem), undefined, 'free');
        assert.equal(keeperView(state, queue().items).state, 'informed');
    });

    test('QKQ-3: a heartbeat and its compaction', async () => {
        const port = liveKeeperPort(QUEST, HISTORY, WS, () => undefined);
        const { id } = await port.enqueueKeeperItem('heartbeat', 'heartbeat');
        await finish(queue().getById(id)!, 'nothing to report');
        const [compaction] = keeperItems('compaction');
        assert.ok(compaction, 'the compaction queued');
        assert.equal(queue().items.filter((i) => i.run === 'quest-keeper' && i.status === 'pending')[0].id, compaction.id, 'at the front of the lane');
        assert.equal(queue().sendGateOf(planningItem), 'waits for the compaction of default@quest-keeper');
        const listed: Json = JSON.parse(await listQueueImpl(access, {}));
        const row = listed.items.find((i: Json) => i.id === planningItem.id);
        assert.equal(row.waitsFor, 'waits for the compaction of default@quest-keeper', 'tomAi_listQueue says why');
        assert.equal(listed.items.find((i: Json) => i.id === compaction.id).keeperKind, 'compaction');
        saveSessionId(HISTORY, KEEPER_SESSION, 'sdk-keeper-1');
        await finish(compaction, '## Summary\nAll calm.');
        assert.equal(readSession(HISTORY, KEEPER_SESSION)?.sessionId, undefined, 'the conversation starts again');
        const [reseed] = keeperItems('reseed');
        assert.match(reseed.originalText, /One todo open: a1\.[\s\S]*All calm\./);
        assert.equal(queue().sendGateOf(planningItem), 'waits for the compaction of default@quest-keeper');
        await finish(reseed, 'Taken in.');
        assert.equal(queue().sendGateOf(planningItem), undefined, 'free again');
        assert.deepEqual(readKeeperState(HISTORY).summaries.map((s) => s.text), ['All calm.']);
    });

    test('QKQ-4: Inform now', async () => {
        const result = await keeperStart.keeper.informNow();
        assert.equal(result.queued, true);
        assert.equal(keeperItems('read-in').filter((i) => i.status === 'pending').length, 1);
        assert.equal((await keeperStart.keeper.informNow()).queued, false, 'not while one is open');
        const view = keeperView(readKeeperState(HISTORY), queue().items);
        assert.deepEqual([view.state, view.readInOpen, view.summary], ['reading in', true, 'One todo open: a1.']);
        assert.match(queue().sendGateOf(planningItem)!, /read-in/, 'based items wait for it');
    });
});
