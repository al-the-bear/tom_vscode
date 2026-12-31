/**
 * The manual way of a release phase todo through the real prompt queue (collab_execution 08_cex11;
 * utils/releaseManualLane.ts, services/releaseManualLane.ts, the manager's `phase-hold` items, the live lane ports in
 * tools/release-todo-queue-tools.ts). Only the transport is a stub: it plays the agent and completes the todo each
 * walk sends; the todo files, the notification store and the plan are real (a sandbox).
 *
 *   RML-1 own groups in two phases end to end: the run's variables `release` / `releaseTodoId` set, the group walks
 *         (work type none, the per-iteration session based on `default@quest-keeper`) followed by their Notifies, the
 *         Wait before phase 2 released by phase 1's Notify, the phase hold released (phase 1 done), the second
 *         phase's walk, `Notify done-<release phase todo>` and `Notify done-<release todo>` in the store
 *   RML-2 the phase hold waits for a group of another quest and a partner member (`⏸ phase 2 of ph4: …`), holding its
 *         lane, and goes on once both are completed in their todo files
 *   RML-3 a re-plan: a member added to the running lane's second phase — the unsent items taken out, the lane built
 *         again from the current phase on, the sent ones kept, the new member's walk and Notify queued
 *   RML-4 a run work type naming a process does not change the lane: its walks run as walks (work type none)
 *   RML-5 the phase-hold kind: refused from the tools, read back from the queue file, its label and text; an
 *         inconsistent hold is the item's error
 */

/* eslint-disable @typescript-eslint/naming-convention -- YAML keys */
import test, { after, describe } from 'node:test';
import assert from 'node:assert/strict';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import YAML from 'yaml';

const EXT_ROOT = path.resolve(__dirname, '..', '..', '..');
const SANDBOX = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'release-manual-lane-')));
const WS = path.join(SANDBOX, 'ws');
const HOME = path.join(SANDBOX, 'home');
const QUEST = 'q1';
const QUESTS = path.join(WS, '_ai', 'quests');
const LANE = 'rel-tom_uam-1_2_0';
const REL = 'tom_uam@1.2.0';
for (const q of [QUEST, 'q2', 'webwork']) {
    fs.mkdirSync(path.join(QUESTS, q), { recursive: true });
    fs.writeFileSync(path.join(QUESTS, q, `overview.${q}.md`), `# ${q}\n`);
}
fs.mkdirSync(path.join(WS, '.tom'), { recursive: true });
fs.writeFileSync(path.join(WS, '.tom', 'tom_vscode_extension.json'), JSON.stringify({
    anthropic: {
        profiles: [{ id: 'sdk', name: 'SDK', systemPrompt: '', configurationId: 'c-sdk' }],
        configurations: [{ id: 'c-sdk', name: 'Agent SDK', model: 'claude-test', transport: 'agentSdk' }],
    },
}, null, 2));
fs.mkdirSync(HOME, { recursive: true });
process.env.HOME = HOME;
process.env.USERPROFILE = HOME;

import { installVscodeStub } from './_vscode-stub.js';
const vscodeStub = installVscodeStub({ workspaceFolders: [WS] });
(vscodeStub.stub.workspace as Record<string, unknown>).workspaceFile = { fsPath: path.join(WS, `${QUEST}.code-workspace`), scheme: 'file' };

import { ChatVariablesStore } from '../../managers/chatVariablesStore.js';
import { TimerEngine } from '../../managers/timerEngine.js';
import { PromptQueueManager, type QueuedPrompt } from '../../managers/promptQueueManager.js';
import { AnthropicHandler } from '../../handlers/anthropic-handler.js';
import { findTodoById, updateTodoFromJson } from '../../managers/questTodoManager.js';
import { TomAiConfiguration } from '../../utils/tomAiConfiguration.js';
import { setExtensionPath } from '../../handlers/handler_shared.js';
import { NotificationStore, setNotificationStore } from '../../services/notificationStore.js';
import { queueManualLane, rebuildManualLane } from '../../services/releaseManualLane.js';
import { liveManualLanePorts } from '../release-todo-queue-tools.js';
import { livePlanLookup } from '../release-todo-tools.js';
import { phaseHoldVerdict, readReleaseTodoPlan } from '../../utils/releaseTodoPlan.js';
import { partnerPlacementsText } from '../../utils/releaseTodoMembers.js';
import { controlLabel, controlText, readStoredControl, validateQueueControl } from '../../utils/queueControlItems.js';
import type { LaneSlot } from '../../utils/releaseManualLane.js';
import { wait } from './_queueWait.js';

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
const store = new NotificationStore(path.join(SANDBOX, 'storage', 'collab', 'notifications.jsonl'));
setNotificationStore(store);
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Json = any;
const queue = (): PromptQueueManager => PromptQueueManager.instance;
(queue() as unknown as { _controlPollMs: number })._controlPollMs = 10;
// The phase hold read from the todo files on disk, every look (the live one keeps a verdict for 10 s).
let holdClosed = false;
queue().setPhaseHoldLook((quest, c) => holdClosed ? { verdict: 'wait', text: 'held for the test' } : phaseHoldVerdict(readReleaseTodoPlan(quest, c.releaseTodo ?? '', livePlanLookup()), { phaseTodo: c.phaseTodo ?? '', phase: c.phase ?? 0 }));

const handler = AnthropicHandler.instance as Json;
const originalSend = handler.sendMessage;
const turns: Json[] = [];
const promptOf = (opts: Json): string => String(opts.userText ?? opts.prompt ?? opts.userMessage ?? '');
// The agent: completes the todo the walk sends (its record is appended to the prompt).
handler.sendMessage = async (opts: Json) => {
    turns.push(opts);
    const id = /^id: (\S+)$/m.exec(promptOf(opts))?.[1];
    if (id && findTodoById(QUEST, id)) { updateTodoFromJson(QUEST, id, { status: 'completed' } as never); }
    return { text: `did ${id}`, turnsUsed: 1, toolCallCount: 0 };
};
after(() => {
    handler.sendMessage = originalSend;
    setNotificationStore(undefined);
    for (const stop of [() => PromptQueueManager.instance.dispose(), () => TimerEngine.instance.dispose()]) {
        try { stop(); } catch { /* not started */ }
    }
    for (const s of subscriptions.splice(0)) { try { s.dispose(); } catch { /* already gone */ } }
    vscodeStub.restore();
    fs.rmSync(SANDBOX, { recursive: true, force: true });
});

async function until(what: string, cond: () => boolean, ms = 8000): Promise<void> {
    const end = Date.now() + ms;
    while (!cond()) {
        if (Date.now() > end) { throw new Error(`timed out waiting for ${what}: ${queue().items.map((i) => `${i.id} ${i.status}${i.error ? ` (${i.error})` : ''}${i.controlWait ? ` [${i.controlWait}]` : ''}`).join('; ')} — turns ${turns.length} ${JSON.stringify(walked())} autoSend ${queue().runQueueSettings(LANE).autoSend} paused ${JSON.stringify((queue() as Json).heldRuns ?? null)}`); }
        // The poll interval of this file's wait-until loop (the condition is checked above).
        await wait(20);
    }
}
const byId = (id: string): QueuedPrompt | undefined => queue().items.find((i) => i.id === id);
const walked = (): string[] => turns.map((t) => /^id: (\S+)$/m.exec(promptOf(t))?.[1] ?? '?');
const names = (): string[] => store.entries().map((e) => e.name);

/** Write the todo files: own groups g1 (a1), g2 (a2), g3 (a3), the release todo, its release phase todo with `phases`. */
function writeTodos(phases: string[][], extra: Json[] = [], others: Record<string, Json[]> = {}): void {
    const own: Json[] = [
        { id: 'rel1', title: 'Release 1.2.0', status: 'group', group_kind: 'release', release: REL, product: 'tom_uam', comprised_of: ['ph4'], phases: [['ph4']] },
        { id: 'ph4', title: 'Implementation', status: 'group', group_kind: 'release_phase', release_phase: 'phase4', comprised_of: phases.flat(), phases },
        { id: 'g1', title: 'Views', status: 'group', review: 'no_review', comprised_of: ['a1'] },
        { id: 'a1', title: 'view one', status: 'not-started', description: 'Do it.\n\nDONE WHEN done.' },
        { id: 'g2', title: 'Server', status: 'group', review: 'no_review', comprised_of: ['a2'] },
        { id: 'a2', title: 'server one', status: 'not-started', description: 'Do it.\n\nDONE WHEN done.' },
        { id: 'g3', title: 'Docs', status: 'group', review: 'no_review', comprised_of: ['a3'] },
        { id: 'a3', title: 'docs one', status: 'not-started', description: 'Do it.\n\nDONE WHEN done.' },
        ...extra,
    ];
    fs.writeFileSync(path.join(QUESTS, QUEST, `todos.${QUEST}.todo.yaml`), YAML.stringify({ todos: own }));
    for (const [q, todos] of Object.entries(others)) {
        fs.writeFileSync(path.join(QUESTS, q, `todos.${q}.todo.yaml`), YAML.stringify({ todos }));
    }
}

function reset(): void {
    for (const i of [...queue().items]) { queue().remove(i.id); }
    queue().setRunQueueSettings(LANE, { autoSend: false });
    turns.length = 0;
    if (fs.existsSync(store.file)) { fs.rmSync(store.file); }
}

async function queueLane(): Promise<LaneSlot[]> {
    const lookup = livePlanLookup();
    const plan = readReleaseTodoPlan(QUEST, 'rel1', lookup);
    assert.deepEqual(plan.findings.filter((f) => f.severity === 'error'), [], 'the plan passes its checks');
    return queueManualLane(liveManualLanePorts(lookup), plan, 'ph4', LANE);
}
const start = (): void => { queue().setRunQueueSettings(LANE, { autoSend: true, autoPause: false }); void queue().sendNext(); };

describe('the manual way of a release phase todo', () => {
    test('RML-1: own groups in two phases, end to end', async () => {
        reset();
        writeTodos([['g1'], ['g2']]);
        const lane = await queueLane();
        assert.deepEqual(lane.map((s) => s.key), [
            'group:q1/g1', 'notify:g1-ph4', 'wait:ph4#1', 'hold:ph4#1', 'group:q1/g2', 'notify:g2-ph4', 'notify:done-ph4', 'notify:done-rel1',
        ]);
        assert.equal(ChatVariablesStore.instance.customOf(LANE, 'release'), REL);
        assert.equal(ChatVariablesStore.instance.customOf(LANE, 'releaseTodoId'), 'rel1');
        const g1 = byId(lane[0].item)!;
        assert.deepEqual([g1.workType, g1.processChoice, g1.run], ['none', 'none', LANE], 'never through a work type');
        assert.deepEqual(byId(lane[2].item)!.control, { kind: 'wait-notifications', names: ['g1-ph4'], release: REL });
        assert.deepEqual(byId(lane[3].item)!.control, { kind: 'phase-hold', releaseTodo: 'rel1', phaseTodo: 'ph4', phase: 1 });
        start();
        await until('the lane through', () => lane.every((s) => byId(s.item)?.status === 'sent'));
        assert.deepEqual(walked(), ['a1', 'a2']);
        assert.deepEqual(names(), ['g1-ph4', 'g2-ph4', 'done-ph4', 'done-rel1']);
        assert.equal(byId(lane[2].item)!.answerText, 'notified: g1-ph4', 'the Wait released by the Notify');
        assert.equal(byId(lane[3].item)!.answerText, 'phase 2 of ph4 may start');
        assert.equal(findTodoById(QUEST, 'g2')!.status, 'completed', 'the walk completed its group');
    });

    test('RML-2: the phase hold waits for another quest\'s group and a partner member', async () => {
        reset();
        writeTodos([['g1', 'q2/dep', 'wv'], ['g2']], [{ id: 'wv', title: 'web view', status: 'not-started', description: 'x\n\nDONE WHEN y' }], {
            q2: [{ id: 'dep', title: 'Dependency', status: 'group', comprised_of: ['d1'] }, { id: 'd1', status: 'not-started' }],
            webwork: [{ id: 'wv', ref: 'q1/wv' }],
        });
        fs.mkdirSync(path.join(QUESTS, QUEST, 'config'), { recursive: true });
        fs.writeFileSync(path.join(QUESTS, QUEST, 'config', `partner-placements.${QUEST}.yaml`),
            partnerPlacementsText([{ member: 'wv', partner: 'webwork', release: REL, releaseTodo: 'rel1', placedAt: '2026-12-14T10:00:00Z', state: 'queued' }]));
        const lane = await queueLane();
        assert.deepEqual(lane.map((s) => s.key), ['group:q1/g1', 'notify:g1-ph4', 'wait:ph4#1', 'hold:ph4#1', 'group:q1/g2', 'notify:g2-ph4', 'notify:done-ph4', 'notify:done-rel1'],
            'members of other quests and partner members get no item: the phase hold waits for them');
        start();
        const hold = lane[3].item;
        await until('the hold waiting', () => /^⏸ phase 2 of ph4: /.test(byId(hold)?.controlWait ?? ''));
        assert.equal(byId(hold)!.status, 'sending');
        assert.equal(byId(lane[4].item)!.status, 'pending', 'its lane holds');
        assert.deepEqual(walked(), ['a1']);
        const yamlOf = (q: string): Json => YAML.parse(fs.readFileSync(path.join(QUESTS, q, `todos.${q}.todo.yaml`), 'utf8'));
        const q2 = yamlOf('q2');
        q2.todos[0].status = 'completed';
        fs.writeFileSync(path.join(QUESTS, 'q2', 'todos.q2.todo.yaml'), YAML.stringify(q2));
        queue().wakeControlWaits();
        // A fixed wait on purpose: the check after it is that something does NOT happen in this time.
        await wait(150);
        assert.equal(byId(hold)!.status, 'sending', 'the partner member is still open');
        updateTodoFromJson(QUEST, 'wv', { status: 'completed' } as never);
        queue().wakeControlWaits();
        await until('the lane through', () => lane.every((s) => byId(s.item)?.status === 'sent'));
        assert.deepEqual(walked(), ['a1', 'a2']);
        fs.rmSync(path.join(QUESTS, QUEST, 'config', `partner-placements.${QUEST}.yaml`));
        fs.writeFileSync(path.join(QUESTS, 'webwork', 'todos.webwork.todo.yaml'), 'todos: []\n');
        fs.writeFileSync(path.join(QUESTS, 'q2', 'todos.q2.todo.yaml'), 'todos: []\n');
    });

    test('RML-3: a re-plan rebuilds the lane from the current phase on', async () => {
        reset();
        writeTodos([['g1'], ['g2']]);
        const lane = await queueLane();
        // Phase 1 runs; the phase hold keeps phase 2 back (running) while the re-plan comes.
        holdClosed = true;
        start();
        await until('the hold reached', () => byId(lane[3].item)?.status === 'sending');
        // The re-plan: g3 joins phase 2 (as tomAi_updateReleaseTodo writes it).
        const file = path.join(QUESTS, QUEST, `todos.${QUEST}.todo.yaml`);
        const doc = YAML.parse(fs.readFileSync(file, 'utf8')) as Json;
        const ph4 = doc.todos.find((t: Json) => t.id === 'ph4');
        ph4.phases = [['g1'], ['g2', 'g3']];
        ph4.comprised_of = ['g1', 'g2', 'g3'];
        fs.writeFileSync(file, YAML.stringify(doc));
        const sent = lane.filter((s) => byId(s.item)?.status === 'sent').map((s) => s.key);
        const lookup = livePlanLookup();
        const r = await rebuildManualLane(liveManualLanePorts(lookup), readReleaseTodoPlan(QUEST, 'rel1', lookup), 'ph4', LANE, lane);
        assert.deepEqual(r.removed, lane.slice(4).map((s) => s.item), 'the unsent items of the running phase taken out');
        assert.ok(r.lane.some((s) => s.key === 'hold:ph4#1' && s.item === lane[3].item), 'the running hold kept');
        assert.ok(r.removed.every((id) => !byId(id)), 'gone from the queue');
        assert.deepEqual(r.lane.slice(0, sent.length).map((s) => s.key), sent, 'the sent ones kept');
        assert.deepEqual(r.added.map((s) => s.key), ['group:q1/g2', 'notify:g2-ph4', 'group:q1/g3', 'notify:g3-ph4', 'notify:done-ph4', 'notify:done-rel1']);
        assert.equal(queue().runQueueSettings(LANE).autoSend, true, 'the run\'s auto-send put back');
        assert.ok(r.added.some((s) => s.key === 'group:q1/g3') && r.added.some((s) => s.key === 'notify:g3-ph4'), 'the new member queued');
        assert.ok(!r.added.some((s) => s.key === 'group:q1/g1'), 'no done work again');
        holdClosed = false;
        queue().wakeControlWaits();
        await until('the rebuilt lane through', () => r.lane.every((s) => byId(s.item)?.status === 'sent'));
        assert.deepEqual(walked(), ['a1', 'a2', 'a3']);
        assert.ok(names().includes('g3-ph4') && names().includes('done-rel1'));
    });

    test('RML-4: a run work type naming a process does not change the lane', async () => {
        reset();
        writeTodos([['g1'], ['g2']]);
        queue().setRunQueueSettings(LANE, { workType: { todo: 'some_release_process' } } as never);
        const lane = await queueLane();
        start();
        await until('the lane through', () => lane.every((s) => byId(s.item)?.status === 'sent'));
        assert.deepEqual(walked(), ['a1', 'a2'], 'walked as walks');
        assert.ok(lane.filter((s) => s.key.startsWith('group:')).every((s) => byId(s.item)!.workType === 'none' && !byId(s.item)!.process));
        queue().setRunQueueSettings(LANE, { workType: undefined } as never);
    });

    test('RML-5: the phase-hold kind', async () => {
        const refused = validateQueueControl({ kind: 'phase-hold', releaseTodo: 'rel1', phaseTodo: 'ph4', phase: 1 });
        assert.equal(refused.ok, false);
        assert.match(refused.ok ? '' : refused.error, /queued by the manual way of a release phase todo only/);
        const hold = { kind: 'phase-hold' as const, releaseTodo: 'rel1', phaseTodo: 'ph4', phase: 1 };
        assert.deepEqual(readStoredControl({ ...hold }, undefined), { control: hold });
        assert.deepEqual(readStoredControl({ kind: 'phase-hold', phaseTodo: 'ph4' }, undefined), {}, 'incomplete: not read');
        assert.equal(controlLabel(hold), 'CONTROL · PHASE HOLD ph4 #2');
        assert.equal(controlText(hold), '⏸ phase hold before phase 2 of ph4');
        // Inconsistent: the release phase todo is gone from the plan.
        reset();
        writeTodos([['g1'], ['g2']]);
        const item = await queue().enqueue({ originalText: controlText(hold), control: { ...hold, phaseTodo: 'nope' }, run: LANE, runIsExplicit: true, initialStatus: 'pending', deferSend: true });
        start();
        await until('the hold failed', () => byId(item.id)?.status === 'error');
        assert.match(String(byId(item.id)!.error), /^the phase hold is inconsistent: nope is no release phase todo of q1\/rel1/);
    });
});
