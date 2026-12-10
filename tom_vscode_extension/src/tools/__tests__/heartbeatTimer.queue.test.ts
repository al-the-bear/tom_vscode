/**
 * The quest keeper's heartbeat through the real timer engine, prompt queue and quest configuration under the vscode
 * stub (collab_execution 02_cex6; the logic: services/__tests__/questKeeperHeartbeat.test.ts).
 *
 *   HT-1 the setup of an existing quest at window start: the system group `quest-keeper` with its two heartbeat
 *        entries, and the marker in the quest's machine configuration
 *   HT-2 firing at its slot with the global timer switch off: a heartbeat item in the quest-keeper lane, in the
 *        informed session; the entry records it
 *   HT-3 the nothing-new skip: after a heartbeat, the next slot with nothing new queues nothing and records it
 *   HT-4 a paused run skipped; a missed slot skipped
 *   HT-5 the deleted-group marker: a group you deleted is not written again at the next start
 *   HT-6 the setup of a new quest (`@T: Create New Quest`): the group in its timed store file, the marker; once
 */

import test, { after, describe } from 'node:test';
import assert from 'node:assert/strict';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';

const EXT_ROOT = path.resolve(__dirname, '..', '..', '..');
const SANDBOX = fs.realpathSync(fs.mkdtempSync(path.join(EXT_ROOT, '..', '..', '..', 'ztmp', 'vscode_extension_261208_02_cex6_heartbeat-')));
const WS = path.join(SANDBOX, 'ws');
const HOME = path.join(SANDBOX, 'home');
const QUEST = 'q1';

function put(rel: string, text: string): void {
    const abs = path.join(WS, rel);
    fs.mkdirSync(path.dirname(abs), { recursive: true });
    fs.writeFileSync(abs, text);
}
put(`_ai/quests/${QUEST}/overview.${QUEST}.md`, '# Q1\n');
put(`_ai/quests/${QUEST}/todos.${QUEST}.todo.yaml`, 'todos:\n  - id: a1_x-t\n    title: One\n    status: decision-needed\n');
put('_ai/quests/q2/overview.q2.md', '# Q2\n');
put('.tom/tom_vscode_extension.json', '{}\n');
fs.mkdirSync(HOME, { recursive: true });
process.env.HOME = HOME;
process.env.USERPROFILE = HOME;

import { installVscodeStub } from './_vscode-stub.js';
const vscodeStub = installVscodeStub({ workspaceFolders: [WS] });
(vscodeStub.stub.workspace as Record<string, unknown>).workspaceFile = { fsPath: path.join(WS, `${QUEST}.code-workspace`), scheme: 'file' };

import { ChatVariablesStore } from '../../managers/chatVariablesStore.js';
import { ProcessStateStore } from '../../managers/processStateStore.js';
import { TimerEngine, type TimedRequest } from '../../managers/timerEngine.js';
import { PromptQueueManager } from '../../managers/promptQueueManager.js';
import { readMachineSection } from '../../managers/extensionConfigStore.js';
import { TomAiConfiguration } from '../../utils/tomAiConfiguration.js';
import { setExtensionPath } from '../../handlers/handler_shared.js';
import { HEARTBEAT_GROUP, HEARTBEAT_MARKER_SECTION } from '../../services/questKeeperHeartbeat.js';
import { startHeartbeat, writeHeartbeatGroupForNewQuest } from '../../services/questKeeperHeartbeatLive.js';
import { getStorageFolder } from '../../utils/panelYamlStore.js';
import { buildHostPrefixedPanelFileName } from '../../utils/queueStep5Utils.js';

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
TimerEngine.instance.setRunPausedCheck(() => false);
let stop = startHeartbeat(QUEST, HISTORY);
after(() => {
    stop();
    for (const s of [() => PromptQueueManager.instance.dispose(), () => TimerEngine.instance.dispose()]) {
        try { s(); } catch { /* not started */ }
    }
    for (const s of subscriptions.splice(0)) { try { s.dispose(); } catch { /* already gone */ } }
    vscodeStub.restore();
    fs.rmSync(SANDBOX, { recursive: true, force: true });
});

const engine = (): TimerEngine => TimerEngine.instance;
const queue = (): PromptQueueManager => PromptQueueManager.instance;
const beats = (): TimedRequest[] => engine().entries.filter((e) => e.kind === 'heartbeat');
const heartbeatItems = () => queue().items.filter((i) => i.keeperKind === 'heartbeat');
/** Local time on 2026-12-08. */
const at = (hh: number, mm: number): Date => new Date(2026, 11, 8, hh, mm, 0);
/** Something new: a todo file written. */
function touchTodos(): void {
    const f = path.join(WS, '_ai', 'quests', QUEST, `todos.${QUEST}.todo.yaml`);
    fs.appendFileSync(f, '');
    const t = new Date(Date.now() + 5_000);
    fs.utimesSync(f, t, t);
}

describe('the heartbeat in the timer and the queue', () => {
    test('HTQ-1: the setup of an existing quest', () => {
        const group = engine().getGroup(HEARTBEAT_GROUP);
        assert.deepEqual(group, { name: 'quest-keeper', system: true, enabled: true, owner: { kind: 'quest-keeper', id: QUEST } });
        assert.deepEqual(beats().map((e) => [e.run, e.session, e.scheduledTimes?.[0].time]), [
            ['quest-keeper', 'default@quest-keeper', '12:30'], ['quest-keeper', 'default@quest-keeper', '21:00'],
        ]);
        assert.ok(readMachineSection<{ groupWritten?: string }>(HEARTBEAT_MARKER_SECTION, QUEST)?.groupWritten, 'the marker');
    });

    test('HTQ-2: firing with the global switch off', async () => {
        engine().timerActivated = false;
        touchTodos();
        assert.equal(await engine().runDueEntries(at(12, 30), false), 1, 'a system group: out of the global slots too');
        const [item] = heartbeatItems();
        assert.ok(item, 'a heartbeat item');
        assert.deepEqual([item.run, item.session, item.role], ['quest-keeper', 'default@quest-keeper', 'quest_keeper']);
        assert.match(item.originalText, /\*\*Status check:\*\*[\s\S]*`a1_x-t` — One/);
        const entry = beats().find((e) => e.scheduledTimes?.[0].time === '12:30')!;
        assert.equal(entry.sentCount, 1);
    });

    test('HTQ-3: nothing new', async () => {
        const [item] = heartbeatItems();
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        const live = (queue() as any)._items.find((i: { id: string }) => i.id === item.id);
        live.status = 'sent';
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        await (queue() as any)._itemFinished(live, { kind: 'done' });
        assert.equal(await engine().runDueEntries(at(21, 0), true), 0);
        assert.equal(heartbeatItems().filter((i) => i.status === 'pending').length, 0, 'nothing queued');
        const evening = beats().find((e) => e.scheduledTimes?.[0].time === '21:00')!;
        assert.equal(evening.lastSkipReason, 'nothing new');
    });

    test('HTQ-4: a paused run and a missed slot', async () => {
        touchTodos();
        engine().setRunPausedCheck((run) => run === 'quest-keeper');
        assert.equal(await engine().runDueEntries(new Date(2026, 11, 9, 12, 30), true), 0);
        assert.equal(beats().find((e) => e.scheduledTimes?.[0].time === '12:30')!.lastSkipReason, 'run paused');
        engine().setRunPausedCheck(() => false);
        assert.equal(await engine().runDueEntries(new Date(2026, 11, 9, 13, 5), true), 0, 'the 12:30 slot passed while closed: not caught up');
        assert.equal(heartbeatItems().filter((i) => i.status === 'pending').length, 0);
    });

    test('HTQ-5: a deleted group stays deleted', () => {
        engine().removeGroup(HEARTBEAT_GROUP);
        stop();
        stop = startHeartbeat(QUEST, HISTORY);
        assert.equal(engine().getGroup(HEARTBEAT_GROUP), undefined, 'not written again');
        assert.equal(beats().length, 0);
    });

    test('HTQ-6: a new quest', () => {
        assert.equal(writeHeartbeatGroupForNewQuest('q2'), true);
        const file = path.join(getStorageFolder()!, buildHostPrefixedPanelFileName(os.hostname(), 'q2', 'timed'));
        const text = fs.readFileSync(file, 'utf8');
        assert.match(text, /name: quest-keeper\n\s+system: true/);
        assert.equal((text.match(/kind: heartbeat/g) ?? []).length, 2);
        assert.ok(readMachineSection<{ groupWritten?: string }>(HEARTBEAT_MARKER_SECTION, 'q2')?.groupWritten);
        assert.equal(writeHeartbeatGroupForNewQuest('q2'), false, 'once');
    });
});
