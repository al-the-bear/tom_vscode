/* eslint-disable @typescript-eslint/naming-convention -- the todo schema's YAML keys (snake_case) */
/**
 * The process way of a release phase todo through the real prompt queue (collab_execution 08_cex12): one process item
 * per release phase todo running a release-todo process (`phase_main`: a loop over its groups, each through
 * `group_main` → `todo_main`), and its phase hold (services/queuedProcessService.ts `_phaseHold`, the live look in
 * tools/release-todo-queue-tools.ts, PromptQueueManager.recheckPhaseHolds / proceedAnywayPhaseHold). Only the transport
 * is a stub: it plays the agent and completes the todo each prompt names; the todo files are real (a sandbox).
 *
 *   RPW-1 own groups and a group of another quest end to end: phase 1 walked, the item held at phase 2
 *         (`process-hold` phase-hold, `⏸ phase 2 of ph4: …`, RUNS `waiting for event`, no work lease kept), the
 *         hold released by that quest's todo change (recheckPhaseHolds, as the todo watcher calls it), phase 2 walked
 *   RPW-2 a second release phase todo is held before its first phase until the first one's members are done
 *   RPW-3 a partner member is counted by its record's status (in the owner's file)
 *   RPW-4 inconsistent phases stop the item with an error, and the release's coordinator is told
 *   RPW-5 a deleted member group of another quest counts as cancelled: no hold
 *   RPW-6 Proceed anyway passes the hold: the item goes on, the pass is kept on the item and written as a hand change
 *         into the release phase todo's notes; refused for an item not at a phase hold
 *   RPW-7 a `release_master` event item runs while the hold waits, the hold still holding after it
 */

import test, { after, describe } from 'node:test';
import assert from 'node:assert/strict';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import * as YAML from 'yaml';

const EXT_ROOT = path.resolve(__dirname, '..', '..', '..');
const SANDBOX = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'release-process-way-')));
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
fs.mkdirSync(path.join(SANDBOX, '.tom'), { recursive: true });
fs.writeFileSync(path.join(SANDBOX, '.tom', 'tom_root.yaml'), 'root: true\n');
fs.writeFileSync(path.join(SANDBOX, '.tom', 'tom_vscode_extension.json'), JSON.stringify({
    anthropic: {
        profiles: [{ id: 'sdk', name: 'SDK', systemPrompt: '', configurationId: 'c-sdk' }],
        configurations: [{ id: 'c-sdk', name: 'Agent SDK', model: 'claude-test', transport: 'agentSdk' }],
    },
}, null, 2));
fs.mkdirSync(HOME, { recursive: true });
process.env.HOME = HOME;
process.env.USERPROFILE = HOME;

const PROCESSES: Record<string, unknown> = {
    todo_main: { id: 'todo_main', categories: ['todo-execution'], input: { kind: 'todo' }, phases: [{ id: 'a', steps: [{ id: 's1', prompt: 'Do ${todo-id}.' }] }] },
    group_main: { id: 'group_main', categories: ['todo-execution'], input: { kind: 'group' }, phases: [{ id: 'a', steps: [{ id: 'todos', loop: { over: 'todos', process: 'todo_main' } }] }] },
    phase_main: { id: 'phase_main', categories: ['todo-execution'], input: { kind: 'release-todo' }, phases: [{ id: 'a', steps: [{ id: 'groups', loop: { over: 'groups', process: 'group_main' } }] }] },
};
for (const [id, def] of Object.entries(PROCESSES)) {
    fs.mkdirSync(path.join(WS, '_ai', 'processes', id), { recursive: true });
    fs.writeFileSync(path.join(WS, '_ai', 'processes', id, `${id}.process.yaml`), YAML.stringify(def));
}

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
import { livePhaseHoldLook } from '../release-todo-queue-tools.js';
import { partnerPlacementsText } from '../../utils/releaseTodoMembers.js';
import { runActivityEntries } from '../../utils/runActivity.js';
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
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Json = any;
const queue = (): PromptQueueManager => PromptQueueManager.instance;
// The live look (the plan read from the todo files); the coordinator's events recorded.
const events: string[] = [];
queue().setPhaseHoldLook(livePhaseHoldLook, (quest, phaseTodo, reason) => { events.push(`${quest}/${phaseTodo}: ${reason}`); });

const handler = AnthropicHandler.instance as Json;
const originalSend = handler.sendMessage;
const turns: string[] = [];
handler.sendMessage = async (opts: Json) => {
    const text = String(opts.userText ?? '');
    turns.push(text);
    const id = /Do (\S+)\./.exec(text)?.[1];
    if (id && findTodoById(QUEST, id)) { updateTodoFromJson(QUEST, id, { status: 'completed' } as never); }
    return { text: `did ${id ?? 'it'}`, turnsUsed: 1, toolCallCount: 0 };
};
after(() => {
    handler.sendMessage = originalSend;
    for (const stop of [() => PromptQueueManager.instance.dispose(), () => TimerEngine.instance.dispose()]) {
        try { stop(); } catch { /* not started */ }
    }
    for (const s of subscriptions.splice(0)) { try { s.dispose(); } catch { /* already gone */ } }
    vscodeStub.restore();
    fs.rmSync(SANDBOX, { recursive: true, force: true });
});

const live = (item: QueuedPrompt): QueuedPrompt | undefined => queue().getById(item.id) as QueuedPrompt | undefined;
const state = (item: QueuedPrompt): string => { const i = live(item) as Json; return `${i?.status} ${i?.processHold ? `${i.processHold.kind}: ${i.processHold.text}` : ''}${i?.error ? ` (${i.error})` : ''} ${JSON.stringify(Object.fromEntries(Object.entries(i ?? {}).filter(([k]) => /err|warn|answer/i.test(k))))}`; };
async function until(what: string, cond: () => boolean, item?: QueuedPrompt, ms = 8000): Promise<void> {
    const end = Date.now() + ms;
    while (!cond()) {
        if (Date.now() > end) { throw new Error(`timed out waiting for ${what}${item ? `: ${state(item)}` : ''} — turns ${JSON.stringify(walked())}`); }
        // The poll interval of this file's wait-until loop (the condition is checked above).
        await wait(20);
    }
}
const walked = (): string[] => turns.map((t) => /Do (\S+)\./.exec(t)?.[1] ?? t.slice(0, 40));
const DW = 'Do it.\n\nDONE WHEN done.';

/** The todo files: own groups g1 (a1), g2 (a2), g3 (a3); the release todo rel1 with release phase todos ph4 and phR. */
function writeTodos(ph4: string[][], phR: string[][] = [['g3']], extra: Json[] = [], others: Record<string, Json[]> = {}): void {
    const own: Json[] = [
        { id: 'rel1', title: 'Release 1.2.0', status: 'group', group_kind: 'release', release: REL, product: 'tom_uam', comprised_of: ['ph4', 'phR'], phases: [['ph4'], ['phR']] },
        { id: 'ph4', title: 'Implementation', status: 'group', group_kind: 'release_phase', release_phase: 'phase4', comprised_of: [...new Set(ph4.flat())], phases: ph4 },
        { id: 'phR', title: 'Release step', status: 'group', group_kind: 'release_phase', release_phase: 'phaseR', comprised_of: [...new Set(phR.flat())], phases: phR },
        { id: 'g1', title: 'Views', status: 'group', review: 'no_review', comprised_of: ['a1'] },
        { id: 'a1', status: 'not-started', description: DW },
        { id: 'g2', title: 'Server', status: 'group', review: 'no_review', comprised_of: ['a2'] },
        { id: 'a2', status: 'not-started', description: DW },
        { id: 'g3', title: 'Release notes', status: 'group', review: 'no_review', comprised_of: ['a3'] },
        { id: 'a3', status: 'not-started', description: DW },
        ...extra,
    ];
    fs.writeFileSync(path.join(QUESTS, QUEST, `todos.${QUEST}.todo.yaml`), YAML.stringify({ todos: own.map((t) => ({ priority: 'medium', created: '2026-12-14', ...t })) }));
    const all: Record<string, Json[]> = { q2: [], webwork: [], ...others };
    for (const [q, todos] of Object.entries(all)) { fs.writeFileSync(path.join(QUESTS, q, `todos.${q}.todo.yaml`), YAML.stringify({ todos })); }
    for (const q of [QUEST, 'q2']) {
        for (const f of fs.readdirSync(path.join(QUESTS, q))) { if (/^todos-deleted\./.test(f)) { fs.rmSync(path.join(QUESTS, q, f)); } }
    }
    const placements = path.join(QUESTS, QUEST, 'config', `partner-placements.${QUEST}.yaml`);
    if (fs.existsSync(placements)) { fs.rmSync(placements); }
}
const setQ2 = (status: string): void => {
    fs.writeFileSync(path.join(QUESTS, 'q2', 'todos.q2.todo.yaml'), YAML.stringify({ todos: [{ id: 'dep', title: 'Dependency', status, comprised_of: ['d1'] }, { id: 'd1', status: status === 'group' ? 'not-started' : 'completed' }] }));
};

function reset(): void {
    for (const run of [LANE, 'r2']) { queue().setRunAutoSend(run, false, 'test'); }
    for (const i of [...queue().items]) { queue().remove(i.id); }
    turns.length = 0;
    events.length = 0;
    // The todo files are rewritten by hand: the plan is read again, as the todo watcher's recheck does.
    queue().recheckPhaseHolds();
}
async function processItem(todo: string, run = LANE): Promise<QueuedPrompt> {
    const item = await queue().enqueue({ originalText: '', process: { id: 'phase_main', todo }, run, runIsExplicit: true, transport: 'anthropic', anthropicProfileId: 'sdk', deferSend: true, initialStatus: 'pending' } as never);
    queue().setRunQueueSettings(run, { autoSend: true, autoPause: false });
    void queue().sendNext();
    return item;
}
const heldAtPhase = (item: QueuedPrompt): boolean => live(item)?.status === 'todo-blocked' && live(item)?.processHold?.kind === 'phase-hold';

describe('the process way of a release phase todo', () => {
    test('setup', () => { queue().setDefaultTransport('anthropic', 'sdk'); });

    test('RPW-1: own groups and a group of another quest, end to end', async () => {
        reset();
        writeTodos([['g1', 'q2/dep'], ['g2']]);
        setQ2('group');
        const item = await processItem('ph4');
        await until('the hold at phase 2', () => heldAtPhase(item), item);
        assert.deepEqual(walked(), ['a1'], 'phase 1 walked; the group of q2 is waited for, never walked');
        assert.match(live(item)!.processHold!.text, /^⏸ phase 2 of ph4: /);
        assert.match(live(item)!.processHold!.text, /q2/);
        const runs = runActivityEntries([{ run: LANE }], queue().items as never, [], queue().heldRuns)[0] as Json;
        assert.equal(runs.state, 'waiting for event');
        assert.match(String(runs.detail), /phase-hold: ⏸ phase 2 of ph4/);
        assert.ok(!(live(item)!.leaseWork?.held.length), 'no work lease kept while held');
        // That quest's group completes: the todo watcher's recheck releases the hold.
        setQ2('completed');
        queue().recheckPhaseHolds();
        await until('the item finished', () => live(item)?.status === 'sent', item);
        assert.deepEqual(walked(), ['a1', 'a2']);
        assert.equal(findTodoById(QUEST, 'g2')?.status, 'completed');
    });

    test('RPW-2: a second release phase todo waits for the first', async () => {
        reset();
        writeTodos([['g1'], ['g2']]);
        const second = await processItem('phR', 'r2');
        await until('phR held before its first phase', () => heldAtPhase(second), second);
        assert.match(live(second)!.processHold!.text, /^⏸ phase 1 of phR: /);
        assert.deepEqual(walked(), []);
        // The first release phase todo runs to its end (its own lane): then the second goes on.
        const first = await processItem('ph4');
        await until('ph4 finished', () => live(first)?.status === 'sent', first);
        queue().recheckPhaseHolds();
        await until('phR finished', () => live(second)?.status === 'sent', second);
        assert.deepEqual(walked(), ['a1', 'a2', 'a3']);
    });

    test('RPW-3: a partner member counted by its record\'s status', async () => {
        reset();
        writeTodos([['g1', 'wv'], ['g2']], [['g3']], [{ id: 'wv', title: 'Web view', status: 'not-started', description: DW }], { webwork: [{ id: 'wv', ref: 'q1/wv' }] });
        fs.mkdirSync(path.join(QUESTS, QUEST, 'config'), { recursive: true });
        fs.writeFileSync(path.join(QUESTS, QUEST, 'config', `partner-placements.${QUEST}.yaml`),
            partnerPlacementsText([{ member: 'wv', partner: 'webwork', release: REL, releaseTodo: 'rel1', placedAt: '2026-12-14T10:00:00Z', state: 'queued' }]));
        const item = await processItem('ph4');
        await until('held for the partner member', () => heldAtPhase(item), item);
        assert.match(live(item)!.processHold!.text, /partner webwork/);
        assert.deepEqual(walked(), ['a1'], 'the partner member is not walked here');
        updateTodoFromJson(QUEST, 'wv', { status: 'completed' } as never);
        queue().recheckPhaseHolds();
        await until('the item finished', () => live(item)?.status === 'sent', item);
        assert.deepEqual(walked(), ['a1', 'a2']);
    });

    test('RPW-4: inconsistent phases stop the item and tell the coordinator', async () => {
        reset();
        writeTodos([['g1'], ['g2']]);
        // Phases naming a group that is no member of the release phase todo.
        const file = path.join(QUESTS, QUEST, `todos.${QUEST}.todo.yaml`);
        const doc = YAML.parse(fs.readFileSync(file, 'utf8')) as Json;
        doc.todos.find((t: Json) => t.id === 'ph4').phases = [['g1'], ['g2', 'g9']];
        fs.writeFileSync(file, YAML.stringify(doc));
        const item = await processItem('ph4');
        await until('the item failed', () => live(item)?.status === 'error', item);
        assert.match(String(live(item)!.error), /the phase hold is inconsistent: /);
        assert.equal(events.length, 1);
        assert.match(events[0], /^q1\/ph4: /);
    });

    test('RPW-5: a deleted member group of another quest counts as cancelled', async () => {
        reset();
        writeTodos([['g1', 'q2/dep'], ['g2']]);
        fs.writeFileSync(path.join(QUESTS, 'q2', 'todos-deleted.q2.todo.yaml'), YAML.stringify({ todos: [{ id: 'dep', title: 'Dependency', status: 'group', comprised_of: [], deleted: '2026-12-14' }] }));
        const item = await processItem('ph4');
        await until('the item finished', () => live(item)?.status === 'sent', item);
        assert.deepEqual(walked(), ['a1', 'a2'], 'no hold for a deleted group');
    });

    test('RPW-6: Proceed anyway', async () => {
        reset();
        writeTodos([['g1', 'q2/dep'], ['g2']]);
        setQ2('group');
        const item = await processItem('ph4');
        await until('the hold at phase 2', () => heldAtPhase(item), item);
        assert.equal(queue().proceedAnywayPhaseHold('nope'), false);
        assert.equal(queue().proceedAnywayPhaseHold(item.id), true);
        await until('the item finished', () => live(item)?.status === 'sent', item);
        assert.deepEqual(walked(), ['a1', 'a2'], 'phase 2 walked while q2\'s group is still open');
        assert.deepEqual(live(item)!.processProgress?.phaseHoldPassed, ['ph4#1']);
        assert.match(String(findTodoById(QUEST, 'ph4')?.notes), /hand change — Proceed anyway \(by the user\) past the phase hold before phase 2 of ph4/);
        assert.equal(queue().proceedAnywayPhaseHold(item.id), false, 'no longer held');
    });

    test('RPW-7: a release_master event item runs while the hold waits', async () => {
        reset();
        writeTodos([['g1', 'q2/dep'], ['g2']]);
        setQ2('group');
        const item = await processItem('ph4');
        await until('the hold at phase 2', () => heldAtPhase(item), item);
        const event = await queue().enqueue({ originalText: 'Event: a group of q2 changed', agentMessage: { kind: 'event', from: 'extension', release: REL, data: {} }, run: LANE, runIsExplicit: true, transport: 'anthropic', anthropicProfileId: 'sdk', deferSend: true, initialStatus: 'pending' } as never);
        void queue().sendNext();
        await until('the event item sent', () => live(event)?.status === 'sent', event);
        assert.ok(turns.some((t) => /Event: a group of q2 changed/.test(t)), 'the event reached the model');
        // A fixed wait on purpose: the check after it is that something does NOT happen in this time.
        await wait(100);
        assert.ok(heldAtPhase(item), 'the hold still holds');
        assert.deepEqual(walked().filter((w) => /^a\d$/.test(w)), ['a1']);
    });
});
