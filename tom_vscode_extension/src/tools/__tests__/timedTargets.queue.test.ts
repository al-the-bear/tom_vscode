/**
 * Timed requests with a target and timer groups through the real timer engine, queue manager and timed-request
 * tools under the vscode stub (collab_execution 02_cex3; the pure rules: utils/__tests__/timerGroups.test.ts).
 *
 *   TQ-1 an entry with a target fires into its run, in its session, as an automatic timed item
 *   TQ-2 a system group fires with the global switch off; an entry of another group or none does not; the
 *        system group's own switch stops it
 *   TQ-3 a slot due while the target run is paused is skipped and recorded; nothing is queued for later; the next
 *        slot after the run resumes fires
 *   TQ-4 a missed slot (the window was closed) is skipped and recorded; a scheduled time that passed is not
 *        caught up
 *   TQ-5 another quest's entry: without its window into its store file (added, listed, removed there); with its
 *        window through a window request its timer carries out
 *   TQ-6 a timer group: listed alone, its switch set, removed with its entries
 *   TQ-7 a group with owner kind `release`: `release/<product>@<version>`, a system group, listed with its owner,
 *        removed at the release's end
 */

import test, { after, describe } from 'node:test';
import assert from 'node:assert/strict';
import * as fs from 'fs';
import * as path from 'path';

const EXT_ROOT = path.resolve(__dirname, '..', '..', '..');
const SANDBOX = fs.realpathSync(fs.mkdtempSync(path.join(EXT_ROOT, '..', '..', '..', 'ztmp', 'vscode_extension_261208_02_cex3_timers-')));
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
import { TimerEngine, type TimedRequest } from '../../managers/timerEngine.js';
import { PromptQueueManager } from '../../managers/promptQueueManager.js';
import { TomAiConfiguration } from '../../utils/tomAiConfiguration.js';
import { setExtensionPath } from '../../handlers/handler_shared.js';
import { isTimedItemOf } from '../../utils/timedQueueItems.js';
import { itemRun } from '../../utils/queueLanes.js';
import { releaseTimerGroupName } from '../../utils/timerGroups.js';
import type { TimedStoreData } from '../../utils/timedStore.js';
import { configureWindowRequests, postWindowRequest, readRequestReply, takeWindowRequests } from '../../services/windowRequests.js';
import {
    addTimedRequestImpl, listTimedRequestsImpl, removeTimedRequestImpl, setTimerEngineStateImpl, type TimerEngineAccess,
} from '../timed-request-tools.js';
import { createTimedQuestRouter, projectTimedEntry, takeTimedRequest, type TimedRouterPort } from '../timedQuestRouting.js';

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
    configureWindowRequests(undefined, undefined);
    vscodeStub.restore();
    fs.rmSync(SANDBOX, { recursive: true, force: true });
});

const queue = (): PromptQueueManager => PromptQueueManager.instance;
const engine = (): TimerEngine => TimerEngine.instance;
const wait = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms));
/** The runs the tests fire into: auto-send off, so nothing is sent to a model. */
const RUNS = ['default', 'quest-keeper', 'rel-tom_uam-1_1_0'];
function clear(): void {
    for (const run of RUNS) { queue().setRunQueueSettings(run, { autoSend: false }); }
    for (const i of [...queue().items]) { queue().remove(i.id); }
    for (const g of [...engine().groups]) { engine().removeGroup(g.name); }
    for (const e of [...engine().entries]) { engine().removeEntry(e.id); }
    engine().timerActivated = true;
    engine().setRunPausedCheck(() => false);
}
const itemsOf = (e: TimedRequest) => queue().items.filter((i) => isTimedItemOf(i, e.id));
const NOW = new Date('2026-12-08T12:00:00');
const minutesAfter = (min: number): Date => new Date(NOW.getTime() + min * 60_000);
const entry = (extra: Partial<TimedRequest> = {}): TimedRequest =>
    engine().addEntry({ enabled: true, template: '(None)', originalText: 'beat', scheduleMode: 'interval', intervalMinutes: 30, ...extra });

/** The tools' access to this window's engine (what chat-enhancement-tools.ts gives them). */
const engineAccess = (router?: TimerEngineAccess['router']): TimerEngineAccess => ({
    entries: () => engine().entries.map(projectTimedEntry),
    isTimerActivated: () => engine().timerActivated,
    setTimerActivated: (v) => { engine().timerActivated = v; },
    getEntry: (id) => { const e = engine().getEntry(id); return e ? projectTimedEntry(e) : undefined; },
    addEntry: (spec) => projectTimedEntry(engine().addEntry(spec as never)),
    updateEntry: (id, patch) => { engine().updateEntry(id, patch as never); const e = engine().getEntry(id); return e ? projectTimedEntry(e) : undefined; },
    removeEntry: (id) => { const existed = !!engine().getEntry(id); engine().removeEntry(id); return existed; },
    groups: () => engine().groups.map((g) => ({ ...g })),
    setGroup: (name, patch) => ({ ...engine().setGroup(name, patch) }),
    removeGroup: (name) => engine().removeGroup(name),
    ...(router ? { router } : {}),
});

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Json = any;

describe('timed requests with targets and timer groups', () => {
    test('TQ-1: an entry with a target fires into its run', async () => {
        clear();
        const e = entry({ run: 'quest-keeper', session: 'default@quest-keeper', process: 'quest-keeper' });
        assert.equal(await engine().runDueEntries(NOW, true), 1);
        const [item] = itemsOf(e);
        assert.ok(item, 'a timed item');
        assert.equal(itemRun(item), 'quest-keeper', 'in its run');
        assert.equal(item.session, 'default@quest-keeper', 'in its session');
        assert.equal(engine().getEntry(e.id)?.lastSlotAt, NOW.toISOString());
        const plain = entry();
        await engine().runDueEntries(NOW, true);
        assert.equal(itemRun(itemsOf(plain)[0]), 'default', 'no run given: default');
        clear();
    });

    test('TQ-2: a system group fires with the global switch off', async () => {
        clear();
        engine().setGroup('quest-keeper', { system: true, owner: { kind: 'quest-keeper', id: QUEST } });
        engine().setGroup('mine', {});
        const sys = entry({ group: 'quest-keeper', run: 'quest-keeper' });
        const own = entry({ group: 'mine' });
        const none = entry();
        engine().timerActivated = false;
        assert.equal(await engine().runDueEntries(NOW, false), 1, 'only the system group\'s entry, out of the global slots too');
        assert.deepEqual([itemsOf(sys).length, itemsOf(own).length, itemsOf(none).length], [1, 0, 0]);
        engine().setGroup('quest-keeper', { enabled: false });
        assert.equal(itemsOf(sys).length, 0, 'switching the group off removes its waiting item');
        assert.equal(await engine().runDueEntries(minutesAfter(30), true), 0, 'its own switch stops it');
        clear();
    });

    test('TQ-3: a paused run is skipped', async () => {
        clear();
        engine().setRunPausedCheck((run) => run === 'quest-keeper');
        const e = entry({ run: 'quest-keeper' });
        assert.equal(await engine().runDueEntries(NOW, true), 0);
        assert.equal(itemsOf(e).length, 0, 'nothing queued for later');
        const after1 = engine().getEntry(e.id)!;
        assert.deepEqual([after1.lastSkipReason, after1.lastSkippedAt, after1.lastSlotAt], ['run paused', NOW.toISOString(), NOW.toISOString()]);
        assert.equal(after1.lastSentAt, undefined);
        engine().setRunPausedCheck(() => false);
        assert.equal(await engine().runDueEntries(minutesAfter(10), true), 0, 'resumed: no catching up');
        assert.equal(await engine().runDueEntries(minutesAfter(30), true), 1, 'the next slot fires');
        clear();
    });

    test('TQ-4: a missed slot is skipped', async () => {
        clear();
        const e = entry();
        engine().updateEntry(e.id, { lastSentAt: minutesAfter(-95).toISOString() });
        assert.equal(await engine().runDueEntries(NOW, true), 0);
        const got = engine().getEntry(e.id)!;
        assert.deepEqual([got.lastSkipReason, got.lastSlotAt], ['missed', minutesAfter(-5).toISOString()]);
        assert.equal(await engine().runDueEntries(minutesAfter(25), true), 1, 'the next slot on the schedule fires');
        const s = entry({ scheduleMode: 'scheduled', intervalMinutes: undefined, scheduledTimes: [{ time: '11:30' }] });
        assert.equal(await engine().runDueEntries(NOW, true), 0, 'a scheduled time that passed is not caught up');
        assert.equal(itemsOf(s).length, 0);
        clear();
    });

    test('TQ-5: another quest\'s entry, with and without its window', async () => {
        clear();
        const stores = new Map<string, TimedStoreData>();
        let windowOpen = false;
        let asked = 0;
        let seq = 0;
        const port: TimedRouterPort = {
            currentQuest: () => QUEST,
            questExists: (q) => q === QUEST || q === 'q2',
            windowOpen: () => windowOpen,
            // The window of q2: the real request files, taken by "its" window (this process, configured as it).
            askWindow: async (quest, tool, input) => {
                asked++;
                const dir = path.join(SANDBOX, 'windows');
                configureWindowRequests(dir, 'wA', QUEST);
                const handle = postWindowRequest({ quest }, { type: 'timedRequest', tool, input }, { reply: true, watch: false })!;
                configureWindowRequests(dir, 'wB', quest);
                takeWindowRequests({ answerAsk: () => false, resumeRun: () => false, timedRequest: (t, i) => takeTimedRequest(engineAccess(), t, i) });
                configureWindowRequests(dir, 'wA', QUEST);
                for (let n = 0; n < 50; n++) {
                    await wait(20);
                    const reply = readRequestReply(handle);
                    if (reply) { return reply.ok && reply.detail ? { json: reply.detail } : { error: reply.error ?? '' }; }
                }
                return { error: 'no answer' };
            },
            readStore: (q) => (stores.has(q) ? JSON.parse(JSON.stringify(stores.get(q))) : undefined),
            writeStore: (q, data) => { stores.set(q, JSON.parse(JSON.stringify(data))); },
            newId: () => `n${++seq}`,
        };
        const access = engineAccess(createTimedQuestRouter(port));
        const added: Json = JSON.parse(await withTiming('tomAi_addTimedRequest:otherQuestClosed', () =>
            addTimedRequestImpl(access, { quest: 'q2', text: 'heartbeat', run: 'quest-keeper', group: 'quest-keeper', groupSystem: true, enabled: true })));
        assert.equal(added.ok, true, JSON.stringify(added));
        assert.deepEqual([added.quest, added.via, added.run, added.group.system], ['q2', 'store file', 'quest-keeper', true]);
        assert.equal(added.warning, undefined, 'a system group fires with the global switch off: no warning');
        assert.equal(stores.get('q2')?.entries[0].originalText, 'heartbeat', 'written into q2\'s store file');
        assert.equal(engine().entries.length, 0, 'not into this window\'s timer');
        const listed: Json = JSON.parse(await listTimedRequestsImpl(access, { quest: 'q2' }));
        assert.deepEqual([listed.via, listed.entries.length, listed.groups[0].name, listed.groups[0].entryCount], ['store file', 1, 'quest-keeper', 1]);
        const removed: Json = JSON.parse(await removeTimedRequestImpl(access, { quest: 'q2', group: 'quest-keeper' }));
        assert.deepEqual([removed.existed, removed.removedEntries], [true, [added.id]]);
        assert.equal(stores.get('q2')?.entries.length, 0);
        assert.equal(asked, 0, 'the store file only while no window is open');
        const unknown: Json = JSON.parse(await listTimedRequestsImpl(access, { quest: 'nope' }));
        assert.equal(unknown.code, 'unknownQuest');

        windowOpen = true;
        const viaWindow: Json = JSON.parse(await withTiming('tomAi_addTimedRequest:otherQuestOpen', () =>
            addTimedRequestImpl(access, { quest: 'q2', text: 'through its window', run: 'quest-keeper', enabled: true })));
        assert.equal(viaWindow.ok, true, JSON.stringify(viaWindow));
        assert.deepEqual([viaWindow.via, asked], ['window', 1]);
        assert.equal(engine().getEntry(viaWindow.id)?.originalText, 'through its window', 'q2\'s window\'s timer holds it');
        const own: Json = JSON.parse(await listTimedRequestsImpl(access, { quest: QUEST }));
        assert.equal(own.via, undefined, 'this window\'s quest: run here');
        clear();
    });

    test('TQ-6: a timer group listed, switched and removed', async () => {
        clear();
        const access = engineAccess();
        for (const text of ['a', 'b']) {
            await addTimedRequestImpl(access, { text, group: 'checks', enabled: true });
        }
        await addTimedRequestImpl(access, { text: 'other', enabled: true });
        const listed: Json = JSON.parse(await withTiming('tomAi_listTimedRequests:group', () => listTimedRequestsImpl(access, { group: 'checks' })));
        assert.deepEqual(listed.entries.map((e: Json) => e.textPreview), ['a', 'b']);
        assert.deepEqual(listed.groups, [{ name: 'checks', system: false, enabled: true, entryCount: 2 }]);
        assert.equal(JSON.parse(await listTimedRequestsImpl(access, { group: 'none' })).ok, false);
        const off: Json = JSON.parse(await withTiming('tomAi_setTimerEngineState:group', () => setTimerEngineStateImpl(access, { activated: false, group: 'checks' })));
        assert.deepEqual([off.group.enabled, off.wasPreviously, off.entries], [false, true, 2]);
        assert.equal(engine().timerActivated, true, 'the global switch untouched');
        const removed: Json = JSON.parse(await withTiming('tomAi_removeTimedRequest:group', () => removeTimedRequestImpl(access, { group: 'checks' })));
        assert.equal(removed.removedEntries.length, 2);
        assert.deepEqual(engine().entries.map((e) => e.originalText), ['other']);
        assert.equal(engine().getGroup('checks'), undefined);
        assert.equal(JSON.parse(await removeTimedRequestImpl(access, { group: 'checks', entryId: 'x' })).ok, false, 'not both');
        clear();
    });

    test('TQ-7: a group with owner kind release', async () => {
        clear();
        const access = engineAccess();
        const group = releaseTimerGroupName('tom_uam', '1.1.0');
        const owner = { kind: 'release' as const, id: 'tom_uam@1.1.0' };
        const added: Json = JSON.parse(await addTimedRequestImpl(access, {
            text: 'release heartbeat', run: 'rel-tom_uam-1_1_0', group, groupSystem: true, owner, enabled: true,
        }));
        assert.deepEqual(added.group, { name: 'release/tom_uam@1.1.0', system: true, enabled: true, owner });
        assert.equal(JSON.parse(await addTimedRequestImpl(access, { text: 'x', group: 'g', owner: { kind: 'feature' } as never })).ok, false, 'not an owner kind');
        const listed: Json = JSON.parse(await listTimedRequestsImpl(access, { group }));
        assert.deepEqual([listed.entries[0].owner, listed.entries[0].run, listed.groups[0].owner], [owner, 'rel-tom_uam-1_1_0', owner]);
        engine().timerActivated = false;
        assert.equal(await engine().runDueEntries(NOW, false), 1, 'a release\'s timers fire with the global switch off');
        assert.equal(JSON.parse(await removeTimedRequestImpl(access, { group })).existed, true, 'removed at the release\'s end');
        assert.equal(queue().items.filter((i) => i.type === 'timed').length, 0, 'with its waiting item');
        clear();
    });
});
