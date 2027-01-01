/* eslint-disable @typescript-eslint/naming-convention -- the todo schema's YAML keys (snake_case) */
/**
 * Leases in the queue and the runner (collab_execution 06_cex5; services/queueLeases.ts, utils/leasePolicy.ts)
 * through the real queue manager under the vscode stub; the lease table is an in-memory one behind fake ports (the
 * store itself: leaseStore.test.ts), the transport a stub that plays the agent.
 *
 *   QLEA-1 the mode and switch table case by case: main with the switch on claims (held while the prompt runs,
 *         released after), off only checks, releasebranch-strict claims with the switch off, releasebranch-free neither
 *   QLEA-2 a GROUP item holds its group's lease from its first member to its last; a member carrying another mode
 *         follows its group's; a member claims only what it adds; the lane's current todo (currentTodoOfRun) is the member
 *         each prompt works on
 *   QLEA-3 a conflict makes the item wait (the waiting display names the holder) and retries; Proceed anyway claims
 *         what is free and notes the rest as not protected
 *   QLEA-4 a package unknown to the listing is reported on the item
 *   QLEA-5 a process item over a group of two todos, a todo added between: each todo claimed before its first prompt
 *         and released after its last, the group's lease for the whole walk
 *   QLEA-6 abort and error: an aborted process item gives everything back; a failed item keeps its leases until it is
 *         removed
 *   QLEA-7 the run-level switch set by a process and restored after it
 *   QLEA-8 a prompt item claims and checks nothing
 *   QLEA-9 the system aspect `leases` (06_cex6) set at item level only when the item claims; the process switch in the
 *         resource log
 *   QLEA-10 a GROUP walk whose members wait for a lease another run holds (leasewalk1): on each retry the walk tries
 *         the same member again, the member is not left `in-progress` while it waits, and once the lease is free every
 *         member is sent once, in order, before the group end
 *   QLEA-11 (heldlease1) a GROUP walk whose member is blocked gives its group's leases back while held, another lane's
 *         item claims them and runs; once the blocker is completed the walk resumes, claims them again and goes on
 *   QLEA-12 (heldlease1) a lane waiting for a lease never claims its todo (its status is left alone), a todo-file change
 *         does not send it again (only its own timer, attempt after attempt, retries)
 *   QLEA-13 (heldlease1) what an agent claimed with tomAi_claimLeases for a walk's todo is released when the walk takes
 *         its next todo: nothing outlives its turn
 *
 * Per member (rmcfollow21): a group walk holds only the running member's resources by default.
 *
 *   QLEA-14 a group naming nothing of its own: no group lease; member 1 claims its own, releases them, then member 2
 *           claims its own — during member 2 only member 2's are held
 *   QLEA-15 another run waiting for member 1's resource gets it as soon as member 1 ends, while the group still runs
 *   QLEA-16 a group marked `leases: whole-group` keeps the old behaviour: its group lease from the first member to the
 *           last, the members claiming only what they add
 *   QLEA-17 skip ahead: a member waiting for a lease held elsewhere waits its first wait, then the next member whose
 *           resources are free runs first, and the waiting one runs before the group ends; with every member waiting
 *           the walk waits the retry interval and tries again; an `ordered: true` group never runs a later member first
 *   QLEA-18 (rmcfollow23) a group process (a process item whose loop runs over the group's todos) skips ahead the same
 *           way: a member waiting for a lease waits its first wait, the next free member of its phase runs first, the
 *           waiting one before the next phase; a member that depends on the waiting one never runs ahead of it; an
 *           `ordered: true` group never runs a later member first
 *   QLEA-19 (leasewait1) an agent's timed-out claim handed over: the turn ends, the walk waits at its member (not set
 *           blocked) for the resource, its holder shown, the member and its group marked waiting in the member list and
 *           the todo panel; the lease freed, the stage is sent again with the note "claimed now"; a second hand-over
 *           passed with Proceed anyway is sent again with the resource not protected, and the walk ends
 *   QLEA-20 (qmemorder1) a group process item lists its group's members (the member it runs marked as being sent, the
 *           anchor of the order actions); told to pause at a member, its run pauses before the loop starts it, the mark
 *           cleared; sending on again, the loop starts it
 *   QLEA-21 (grplease1) two lanes, group B (its member blocked by group A) and group A naming the same resource: B,
 *           reached first, holds at its blocked member without claiming the group's lease and without sending the
 *           member; A claims it and runs; A completed, B claims it and runs — no lease wait on either side
 *   QLEA-22 (grplease2) the same with B a group process (a process item whose loop runs over its group): B claims its
 *           group's lease at its start, holds at its blocked member and gives the lease back there (held, not sent);
 *           A claims it and runs; A completed, B goes on, claims the group's lease again and runs the member — no
 *           lease wait on either side
 */

import test, { after, describe } from 'node:test';
import assert from 'node:assert/strict';
import * as fs from 'fs';
import * as path from 'path';
import * as YAML from 'yaml';

const EXT_ROOT = path.resolve(__dirname, '..', '..', '..');
const SANDBOX = fs.realpathSync(fs.mkdtempSync(path.join(EXT_ROOT, '..', '..', '..', 'ztmp', 'vscode_extension_261210_06_cex5_queue-')));
const WS = path.join(SANDBOX, 'ws');
const HOME = path.join(SANDBOX, 'home');
const QUEST = 'q1';
const QDIR = path.join(WS, '_ai', 'quests', QUEST);
fs.mkdirSync(QDIR, { recursive: true });
fs.mkdirSync(path.join(SANDBOX, '.tom'), { recursive: true });
fs.writeFileSync(path.join(SANDBOX, '.tom', 'tom_root.yaml'), 'root: true\n');
fs.writeFileSync(path.join(QDIR, `overview.${QUEST}.md`), '# Q1\n');
fs.writeFileSync(path.join(SANDBOX, '.tom', 'tom_vscode_extension.json'), JSON.stringify({
    anthropic: {
        profiles: [{ id: 'sdk', name: 'SDK', systemPrompt: '', configurationId: 'c-sdk' }],
        configurations: [{ id: 'c-sdk', name: 'Agent SDK', model: 'claude-test', transport: 'agentSdk' }],
    },
}, null, 2));
fs.mkdirSync(HOME, { recursive: true });
process.env.HOME = HOME;
process.env.USERPROFILE = HOME;

/** The processes of the sandbox: a todo process, a group process walking its todos, a todo process switching leases off. */
const PROCESSES: Record<string, unknown> = {
    todo_any: { id: 'todo_any', categories: ['todo-execution'], input: { kind: 'todo' }, phases: [{ id: 'a', steps: [{ id: 's1', prompt: 'Any for ${todo-id}.' }] }] },
    group_any: { id: 'group_any', categories: ['todo-execution'], input: { kind: 'group' }, phases: [{ id: 'a', steps: [{ id: 'todos', loop: { over: 'todos', process: 'todo_any' } }] }] },
    todo_no_leases: { id: 'todo_no_leases', categories: ['todo-execution'], input: { kind: 'todo' }, settings: { leases: 'off' }, phases: [{ id: 'a', steps: [{ id: 's1', prompt: 'Unleased ${todo-id}.' }] }] },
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
import { writeQuestRevisioningMode } from '../../managers/extensionConfigStore.js';
import { registerRevisioningModeVariables } from '../revisioning-mode-tools.js';
import { updateTodoFromJson } from '../../managers/questTodoManager.js';
import { setQueueBranchCreator } from '../../services/queueBranches.js';
import { processSettingsRuntime } from '../../services/processSettingsRuntime.js';
import { setQueueLeasePorts } from '../../services/queueLeases.js';
import { liveUnitMode } from '../../services/revisioningModeLookup.js';
import { claimInTable, emptyLeaseTable, leaseConflicts, releaseInTable, type LeaseHolder, type LeaseTable } from '../../utils/leaseTable.js';
import { resolveLeaseSwitch, type LeaseNeeds } from '../../utils/leasePolicy.js';
import { configureResourceLog, resourceLog } from '../../services/resourceLog.js';
import { AnthropicHandler } from '../../handlers/anthropic-handler.js';
import { TomAiConfiguration } from '../../utils/tomAiConfiguration.js';
import { setExtensionPath } from '../../handlers/handler_shared.js';
import { runLane, settleQueue, wait, waitForQueue } from './_queueWait.js';
import { todoLeaseWaits, type QueueItemLeaseWait } from '../../utils/todoQueueMarks.js';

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
    registerRevisioningModeVariables(context);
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
const handler = AnthropicHandler.instance as Json;
const originalSend = handler.sendMessage;
after(() => { handler.sendMessage = originalSend; });

const turns: string[] = [];
let script: (text: string, n: number) => Promise<string> | string = () => 'done';
handler.sendMessage = async (opts: Json) => {
    turns.push(String(opts.userText));
    return { text: await script(String(opts.userText), turns.length), turnsUsed: 1, toolCallCount: 0 };
};
const live = (item: QueuedPrompt): QueuedPrompt => queue().getById(item.id) as QueuedPrompt;

/** Write the quest's todo file. */
function writeTodos(todos: Array<Record<string, unknown>>): void {
    fs.writeFileSync(path.join(QDIR, `todos.${QUEST}.todo.yaml`), YAML.stringify({ todos: todos.map((t) => ({ description: `do ${String(t.id)}`, priority: 'medium', created: '2026-12-09', ...t })) }));
}
function reset(): void {
    for (const f of fs.readdirSync(QDIR)) { if (/^todos-(archived|deleted)\./.test(f)) { fs.rmSync(path.join(QDIR, f)); } }
    for (const run of ['r1', 'r2', 'default']) { queue().setRunAutoSend(run, false, 'test'); }
    for (const i of [...queue().items]) { queue().remove(i.id); }
    turns.length = 0;
    script = () => 'done';
}
const enqueue = (opts: Record<string, unknown>): Promise<QueuedPrompt> =>
    queue().enqueue({ run: 'r1', runIsExplicit: true, transport: 'anthropic', anthropicProfileId: 'sdk', deferSend: true, initialStatus: 'pending', ...opts } as never);

const R = 'git://github.com/o/app';
const OTHER: LeaseHolder = { machine: 'bomber', window: 'w-2', quest: 'q2', run: 'r9', item: 'x9', todo: 't9' };
let table: LeaseTable = emptyLeaseTable();
/** The attempts the lease waits asked a retry delay for. */
const retryAttempts: number[] = [];
/** The retry delay for the n-th attempt asked for (1-based); 150 ms unless a test sets it. */
let retryDelayFor: (n: number) => number = () => 150;
let leaseN = 0;
const calls: string[] = [];
const needs: Record<string, LeaseNeeds> = {};
const need = (id: string, resources: string[], unknownPackages: string[] = []): void => { needs[id] = { resources, source: 'todo', unknownPackages }; };
/** The todos' lease flags the fake ports answer (claim_hold / claim_free / leases: whole-group / ordered). */
const flagsOf: Record<string, { claimHold?: boolean; claimFree?: boolean; wholeGroup?: boolean; ordered?: boolean }> = {};
/** The member waits of a group walk (rmcfollow21); the defaults (5 min, 15 s, 1 min) unless a test sets them. */
let memberWait: { firstMs: number; nextMs: number; retryMs: number } | undefined;
const who = (h: LeaseHolder): string => h.todo ?? (h.group ? `group ${h.group}` : h.item ? `item ${h.item}` : '-');
setQueueLeasePorts({
    claim: async (resources, holder) => {
        calls.push(`claim ${who(holder)} ${resources.join(',')}`);
        const r = claimInTable(table, holder, resources, 'work', new Date(), `l-${++leaseN}`);
        if (!r.ok) { return { ok: false, claimed: [], conflicts: r.conflicts, failures: [], notCoordinated: [] }; }
        table = r.table;
        return { ok: true, claimed: [{ repository: R, lease: r.lease }], conflicts: [], failures: [], notCoordinated: [] };
    },
    check: async (resources, holder) => {
        calls.push(`check ${who(holder)} ${resources.join(',')}`);
        return { conflicts: leaseConflicts(table, holder, resources, new Date()), failures: [], notCoordinated: [] };
    },
    release: async (holder) => {
        calls.push(`release ${who(holder)}`);
        table = releaseInTable(table, holder).table;
        return { failures: [] };
    },
    needs: (_quest, id) => needs[id] ?? { resources: [], source: 'none', unknownPackages: [] },
    flags: (_quest, id) => flagsOf[id] ?? {},
    memberWaitMs: () => memberWait ?? { firstMs: 300_000, nextMs: 15_000, retryMs: 60_000 },
    leaseSwitch: (quest, run) => resolveLeaseSwitch({ process: processSettingsRuntime.value(run, 'leases'), run: queue().runQueueSettings(run).leases }),
    mode: (quest, unit, run) => liveUnitMode(quest, unit, run).mode,
    holderBase: () => ({ machine: 'mbp', window: 'w-test' }),
    now: () => new Date(),
    retryDelayMs: (attempt) => { retryAttempts.push(attempt); return retryDelayFor(retryAttempts.length); },
});
after(() => { setQueueLeasePorts(undefined); });
setQueueBranchCreator(async (plan) => ({ worktrees: { app: `/w/app@${plan.kind}-${plan.id}` }, refused: [] }));
after(() => { setQueueBranchCreator(undefined); });

/** `t` with the other run holding `busy/`. */
function occupied(t: LeaseTable, at: Date): LeaseTable {
    const r = claimInTable(t, OTHER, [`${R}#busy/`], 'work', at, `l-other-${++leaseN}`);
    assert.ok(r.ok);
    return r.table;
}
/** The resources held now, by holder. */
const held = (): string[] => table.leases.map((l) => `${who(l.holder)}: ${l.resources.join(',')}`);
/** The agent completes the todo a prompt names, recording what is held while it works. */
const seen: string[][] = [];
function completeNamed(text: string): void {
    seen.push(held());
    const id = /^id: (\S+)$/m.exec(text)?.[1] ?? /^(?:Any for|Unleased) (\S+?)[ .]/.exec(text)?.[1];
    if (id) { try { updateTodoFromJson(QUEST, id, { status: 'completed' }); } catch { /* not a todo of the quest */ } }
}
const agent = (text: string): string => { completeNamed(text); return 'done'; };
function fresh(): void {
    reset();
    script = agent;
    table = emptyLeaseTable();
    calls.length = 0;
    seen.length = 0;
    retryAttempts.length = 0;
    retryDelayFor = () => 150;
    for (const k of Object.keys(needs)) { delete needs[k]; }
    for (const k of Object.keys(flagsOf)) { delete flagsOf[k]; }
    memberWait = undefined;
}

describe('leases in the queue', () => {
    test('setup', () => {
        queue().setDefaultTransport('anthropic', 'sdk');
    });

    test('QLEA-1: the mode and switch table', async () => {
        fresh();
        writeQuestRevisioningMode(undefined, QUEST);
        writeTodos([{ id: 't1', status: 'not-started' }, { id: 't2', status: 'not-started' }]);
        need('t1', [`${R}#a/`]);
        need('t2', [`${R}#b/`]);
        queue().setRunQueueSettings('r1', { leases: 'on' });
        await enqueue({ originalText: 'Do t1', repeatCount: 'todo:q1/t1', processChoice: 'none', workType: 'none' });
        await runLane();
        assert.deepEqual(seen[0], [`t1: ${R}#a/`], 'held while its prompt runs');
        assert.deepEqual(held(), [], 'released after');
        assert.deepEqual(calls, [`claim t1 ${R}#a/`, 'release t1']);
        // main, the switch off: only checked.
        fresh();
        need('t2', [`${R}#b/`]);
        queue().setRunQueueSettings('r1', { leases: 'off' });
        await enqueue({ originalText: 'Do t2', repeatCount: 'todo:q1/t2', processChoice: 'none', workType: 'none' });
        await runLane();
        assert.deepEqual(calls, [`check t2 ${R}#b/`]);
        assert.deepEqual(seen[0], [], 'nothing held');
        // releasebranch-strict claims whatever the switch; releasebranch-free claims nothing.
        for (const [mode, expected] of [['releasebranch-strict', [`claim t3 ${R}#c/`, 'release t3']], ['releasebranch-free', []]] as Array<[string, string[]]>) {
            fresh();
            writeQuestRevisioningMode(mode, QUEST);
            writeTodos([{ id: 'rel', title: 'Release', status: 'group', group_kind: 'release', release: 'app@1.2.0', comprised_of: ['t3'] }, { id: 't3', status: 'not-started' }]);
            need('t3', [`${R}#c/`]);
            await enqueue({ originalText: 'Do t3', repeatCount: 'todo:q1/t3', processChoice: 'none', workType: 'none' });
            await runLane();
            assert.deepEqual(calls, expected, mode);
        }
        writeQuestRevisioningMode(undefined, QUEST);
        queue().setRunQueueSettings('r1', { leases: 'inherit' as never });
    });

    test('QLEA-2: a group\'s lease; a member with another mode follows it', async () => {
        fresh();
        queue().setRunQueueSettings('r1', { leases: 'on' });
        writeTodos([
            { id: 'g1', title: 'G1', status: 'group', comprised_of: ['m1', 'm2'] },
            { id: 'm1', status: 'not-started', revisioning_mode: 'releasebranch-free' }, { id: 'm2', status: 'not-started' },
        ]);
        need('g1', [`${R}#g/`]);
        need('m1', [`${R}#g/inner/`, `${R}#m1/`]);
        need('m2', [`${R}#g/x.dart`]);
        // The todo the lane works on now, as the agent groups read it (relgroups1: a run's worked release).
        const working: Array<string | undefined> = [];
        script = (text) => { if (/^Do m\d/.test(text)) { working.push(queue().currentTodoOfRun('r1')); } return agent(text); };
        await enqueue({ originalText: 'Do ${repeatTodoId}', repeatCount: 'group:q1/g1', processChoice: 'none', workType: 'none' });
        await runLane();
        assert.deepEqual(working, ['m1', 'm2'], 'currentTodoOfRun: the member each prompt works on');
        assert.equal(queue().currentTodoOfRun('r1'), undefined, 'nothing sends: none');
        assert.deepEqual(calls.filter((c) => c.startsWith('claim')), [`claim group g1 ${R}#g/`, `claim m1 ${R}#m1/`], 'm1 claims (its own mode not applied) only what it adds; m2 adds nothing');
        const duringM1 = seen.find((s) => s.some((x) => x.startsWith('m1:')));
        assert.deepEqual(duringM1, [`group g1: ${R}#g/`, `m1: ${R}#m1/`]);
        assert.deepEqual(held(), [], 'all released at the end');
        assert.equal(calls.at(-1), 'release group g1', 'the group\'s lease last');
        queue().setRunQueueSettings('r1', { leases: 'inherit' as never });
    });

    test('QLEA-3: waiting, and Proceed anyway', async () => {
        fresh();
        queue().setRunQueueSettings('r1', { leases: 'on' });
        writeTodos([{ id: 't4', status: 'not-started' }, { id: 't5', status: 'not-started' }]);
        need('t4', [`${R}#busy/x`]);
        need('t5', [`${R}#busy/y`, `${R}#free/`]);
        const since = new Date();
        table = occupied(table, since);
        const waiting = await enqueue({ originalText: 'Do t4', repeatCount: 'todo:q1/t4', processChoice: 'none', workType: 'none' });
        await runLane();
        // A waiting item is todo-blocked between its retries, which settling counts as idle: wait for the retries.
        await waitForQueue(() => calls.filter((c) => c.startsWith('claim t4')).length >= 2, { what: 't4 claimed twice' });
        // It waits (held between its attempts, pending for a moment at each retry).
        assert.equal(live(waiting).leaseWork?.wait?.text, `waiting for leases: ${R}#busy/x held by q2/r9/t9 on bomber since ${since.toISOString()}`);
        assert.ok(['todo-blocked', 'pending', 'sending'].includes(live(waiting).status));
        assert.equal(turns.length, 0, 'nothing sent while it waits');
        assert.ok(calls.filter((c) => c.startsWith('claim t4')).length >= 2, 'it retried');
        table = releaseInTable(table, OTHER).table;
        await waitForQueue(() => turns.some((t) => t.startsWith('Do t4')), { what: 'Do t4 sent after its retry' });
        await settleQueue();
        assert.notEqual(live(waiting).status, 'todo-blocked');
        assert.ok(turns.some((t) => t.startsWith('Do t4')), 'sent once the lease was free');
        // Proceed anyway.
        table = occupied(table, new Date());
        const proceed = await enqueue({ originalText: 'Do t5', repeatCount: 'todo:q1/t5', processChoice: 'none', workType: 'none' });
        await runLane();
        assert.ok(live(proceed).leaseWork?.wait, 'it waits');
        assert.equal(turns.some((t) => t.startsWith('Do t5')), false);
        assert.equal(queue().proceedAnywayLeases(proceed.id), true);
        await waitForQueue(() => turns.some((t) => t.startsWith('Do t5')), { what: 'Do t5 sent after Proceed anyway' });
        await settleQueue();
        assert.ok(turns.some((t) => t.startsWith('Do t5')), JSON.stringify(turns));
        assert.deepEqual(live(proceed).leaseWork?.notProtected, [`${R}#busy/y`]);
        assert.deepEqual(seen.at(-1), [`t9: ${R}#busy/`, `t5: ${R}#free/`], 'the free part claimed, the other holder untouched');
        assert.match(queue().leaseSummaryOf(live(proceed)) ?? '', /not protected: git:\/\/github\.com\/o\/app#busy\/y/);
        assert.equal(queue().proceedAnywayLeases(proceed.id), false, 'no longer waiting');
        queue().setRunQueueSettings('r1', { leases: 'inherit' as never });
    });

    test('QLEA-4: a package unknown to the listing', async () => {
        fresh();
        writeTodos([{ id: 't6', status: 'not-started' }]);
        need('t6', [`${R}#a/`], ['ghost_pkg']);
        const item = await enqueue({ originalText: 'Do t6', repeatCount: 'todo:q1/t6', processChoice: 'none', workType: 'none' });
        await runLane();
        assert.deepEqual(live(item).leaseWork?.unknownPackages, ['ghost_pkg']);
        assert.match(queue().leaseSummaryOf(live(item)) ?? '', /package `ghost_pkg` not found: not claimed/);
    });

    test('QLEA-5: a process item over a group, a todo added between', async () => {
        fresh();
        queue().setRunQueueSettings('r1', { leases: 'on' });
        writeTodos([{ id: 'pg', title: 'PG', status: 'group', comprised_of: ['p1', 'p2'] }, { id: 'p1', status: 'not-started' }, { id: 'p2', status: 'not-started' }, { id: 'p3', status: 'not-started' }]);
        need('pg', [`${R}#pg/`]);
        need('p1', [`${R}#p1/`]);
        need('p2', [`${R}#p2/`]);
        need('p3', [`${R}#p3/`]);
        script = (text) => {
            // While p1 runs, the agent adds p3 to the group.
            if (text.startsWith('Any for p1')) { updateTodoFromJson(QUEST, 'pg', { comprised_of: ['p1', 'p2', 'p3'] } as never); }
            return agent(text);
        };
        await enqueue({ originalText: 'Group', repeatCount: 'group:q1/pg', processChoice: 'explicit', workType: 'group_any' });
        await runLane();
        assert.deepEqual(calls, [
            `claim group pg ${R}#pg/`, `claim p1 ${R}#p1/`, 'release p1', `claim p2 ${R}#p2/`, 'release p2', `claim p3 ${R}#p3/`, 'release p3', 'release group pg',
        ], JSON.stringify(turns));
        const duringP2 = seen.find((s) => s.some((x) => x.startsWith('p2:')));
        assert.deepEqual(duringP2, [`group pg: ${R}#pg/`, `p2: ${R}#p2/`], 'p1\'s released before p2 runs');
        queue().setRunQueueSettings('r1', { leases: 'inherit' as never });
    });

    test('QLEA-6: abort and error', async () => {
        fresh();
        queue().setRunQueueSettings('r1', { leases: 'on' });
        writeTodos([{ id: 'a1', status: 'not-started' }, { id: 'e1', status: 'not-started' }]);
        need('a1', [`${R}#a1/`]);
        need('e1', [`${R}#e1/`]);
        let abortedHeld: string[] = [];
        script = (text) => {
            if (text.startsWith('Any for a1')) {
                abortedHeld = held();
                const item = queue().items.find((i) => i.process?.todo.endsWith('a1'));
                queue().abortProcessItem(item!.id);
            }
            return 'done';
        };
        await enqueue({ originalText: 'Todo', repeatCount: 'todo:q1/a1', processChoice: 'explicit', workType: 'todo_any' });
        await runLane();
        assert.deepEqual(abortedHeld, [`a1: ${R}#a1/`]);
        assert.deepEqual(held(), [], 'released on abort');
        // A failed item keeps its leases until it is removed.
        script = () => { throw new Error('the API failed'); };
        const failing = await enqueue({ originalText: 'Do e1', repeatCount: 'todo:q1/e1', processChoice: 'none', workType: 'none' });
        await runLane();
        assert.ok(['retry', 'error'].includes(String(live(failing).status)), String(live(failing).status));
        assert.deepEqual(held(), [`e1: ${R}#e1/`], 'kept while it is in error');
        queue().remove(failing.id);
        await settleQueue({ quietMs: 100 });
        assert.deepEqual(held(), [], 'released when removed');
        queue().setRunQueueSettings('r1', { leases: 'inherit' as never });
    });

    test('QLEA-7: the run-level switch set by a process and restored', async () => {
        fresh();
        queue().setRunQueueSettings('r1', { leases: 'on' });
        writeTodos([{ id: 'u1', status: 'not-started' }, { id: 'u2', status: 'not-started' }]);
        need('u1', [`${R}#u1/`]);
        need('u2', [`${R}#u2/`]);
        let during: unknown;
        script = (text) => { if (text.startsWith('Unleased')) { during = processSettingsRuntime.value('r1', 'leases'); } return agent(text); };
        await enqueue({ originalText: 'Todo', repeatCount: 'todo:q1/u1', processChoice: 'explicit', workType: 'todo_no_leases' });
        await runLane();
        assert.equal(during, 'off', 'set for the run while the process runs');
        assert.deepEqual(calls, [`check u1 ${R}#u1/`], 'checked, not claimed');
        assert.equal(processSettingsRuntime.value('r1', 'leases'), undefined, 'restored after it');
        calls.length = 0;
        await enqueue({ originalText: 'Do u2', repeatCount: 'todo:q1/u2', processChoice: 'none', workType: 'none' });
        await runLane();
        assert.deepEqual(calls, [`claim u2 ${R}#u2/`, 'release u2'], 'the run\'s own switch again');
        queue().setRunQueueSettings('r1', { leases: 'inherit' as never });
    });

    test('QLEA-8: a prompt item claims nothing', async () => {
        fresh();
        queue().setRunQueueSettings('r1', { leases: 'on' });
        await enqueue({ originalText: 'Just a prompt' });
        await runLane();
        assert.ok(turns.some((t) => t.startsWith('Just a prompt')));
        assert.deepEqual(calls, []);
        queue().setRunQueueSettings('r1', { leases: 'inherit' as never });
    });

    test('QLEA-9: the leases aspect only when the item claims; the process switch logged', async () => {
        fresh();
        configureResourceLog(path.join(SANDBOX, 'resource-log.jsonl'));
        try {
            writeTodos([{ id: 'k1', status: 'not-started' }, { id: 'k2', status: 'not-started' }, { id: 'k3', status: 'not-started' }]);
            need('k1', [`${R}#k1/`]);
            need('k2', [`${R}#k2/`]);
            need('k3', [`${R}#k3/`]);
            queue().setRunQueueSettings('r1', { leases: 'on' });
            const on = await enqueue({ originalText: 'Do k1', repeatCount: 'todo:q1/k1', processChoice: 'none', workType: 'none' });
            await runLane();
            assert.equal(live(on).guidelines?.leases, 'on', 'claims: the aspect goes with its prompts');
            queue().setRunQueueSettings('r1', { leases: 'off' });
            const off = await enqueue({ originalText: 'Do k2', repeatCount: 'todo:q1/k2', processChoice: 'none', workType: 'none' });
            await runLane();
            assert.equal(live(off).guidelines?.leases, undefined, 'only checks: not sent');
            queue().setRunQueueSettings('r1', { leases: 'on' });
            await enqueue({ originalText: 'Todo', repeatCount: 'todo:q1/k3', processChoice: 'explicit', workType: 'todo_no_leases' });
            await runLane();
            const switches = resourceLog()!.entries({ kind: 'process-switch' }).map((e) => e.detail);
            assert.deepEqual(switches, ['leases off, set by a process', 'leases back to the run\'s own']);
        } finally {
            configureResourceLog(undefined);
            queue().setRunQueueSettings('r1', { leases: 'inherit' as never });
        }
    });
});

describe('leases in the queue: a waiting walk', () => {
    test('QLEA-10: a GROUP walk retries the member that waited; every member before the group end', async () => {
        fresh();
        queue().setRunQueueSettings('r1', { leases: 'on' });
        writeTodos([
            { id: 'wg', title: 'WG', status: 'group', comprised_of: ['w1', 'w2', 'w3'], on_done: { finished_prompt: 'Close the group.' } },
            { id: 'w1', status: 'not-started' }, { id: 'w2', status: 'not-started' }, { id: 'w3', status: 'not-started' },
        ]);
        for (const id of ['w1', 'w2', 'w3']) { need(id, [`${R}#busy/${id}`]); }
        table = occupied(table, new Date());
        const item = await enqueue({ originalText: 'Do ${repeatTodoId}', repeatCount: 'group:q1/wg', processChoice: 'none', workType: 'none' });
        // Wait, retry, retry: the other run still holds busy/.
        await runLane();
        await waitForQueue(() => calls.filter((c) => c.startsWith('claim w1')).length >= 2, { what: 'w1 claimed twice' });
        const statuses = (): Record<string, string> => {
            const doc = YAML.parse(fs.readFileSync(path.join(QDIR, `todos.${QUEST}.todo.yaml`), 'utf8')) as { todos: Array<{ id: string; status: string }> };
            return Object.fromEntries(doc.todos.filter((t) => t.id.startsWith('w') && t.id !== 'wg').map((t) => [t.id, t.status]));
        };
        assert.ok(calls.filter((c) => c.startsWith('claim w1')).length >= 2, `it retried w1: ${calls.join(' | ')}`);
        assert.equal(calls.some((c) => c.startsWith('claim w2') || c.startsWith('claim w3')), false, `the walk did not move on to w2 or w3: ${calls.join(' | ')}`);
        assert.deepEqual(statuses(), { w1: 'not-started', w2: 'not-started', w3: 'not-started' }, 'no member left in-progress while it waits');
        assert.deepEqual(turns.filter((t) => /^Do w\d/.test(t)), [], 'nothing sent while it waits');
        assert.ok(live(item).leaseWork?.wait, 'the item waits');
        // Its member list marks the member it waits at, naming the resource and the holder (qmemicons1).
        await waitForQueue(() => live(item).status === 'todo-blocked', { what: 'held between its retries' });
        const members = queue().groupMembers(item.id) ?? [];
        const w1 = members.find((m) => m.id === 'w1');
        assert.deepEqual(w1?.leaseWait?.resources, [`${R}#busy/w1`], 'w1 waits for its lease');
        assert.equal(w1?.leaseWait?.holders[0]?.run, OTHER.run, 'held by the other run');
        assert.deepEqual(members.filter((m) => m.leaseWait).map((m) => m.id), ['w1'], 'only the member it waits at');
        // The lease is free: every member once, in order, then the walk ends.
        table = releaseInTable(table, OTHER).table;
        await waitForQueue(() => turns.some((t) => /^\*\*Group end\*\*/.test(t)), { what: 'the group end sent' });
        await settleQueue();
        const sent = turns.map((t) => (/^\*\*Group start\*\*/.test(t) ? 'start' : /^\*\*Group end\*\*/.test(t) ? 'end' : /^Do (w\d)/.exec(t)?.[1] ?? t.slice(0, 40)));
        assert.deepEqual(sent, ['start', 'w1', 'w2', 'w3', 'end'], 'the start once, every member once and in order, the group end last');
        assert.deepEqual(statuses(), { w1: 'completed', w2: 'completed', w3: 'completed' });
        queue().setRunQueueSettings('r1', { leases: 'inherit' as never });
    });

    test('QLEA-11: a held GROUP walk gives its leases back; another lane claims them; the walk resumes and claims again', async () => {
        fresh();
        queue().setRunQueueSettings('r1', { leases: 'on' });
        queue().setRunQueueSettings('r2', { leases: 'on' });
        writeTodos([
            { id: 'hg', title: 'HG', status: 'group', comprised_of: ['h1', 'h2'] },
            { id: 'h1', status: 'not-started' }, { id: 'h2', status: 'not-started', blocked_by: ['hx'] },
            { id: 'hx', status: 'not-started' }, { id: 'ot', status: 'not-started' },
        ]);
        need('hg', [`${R}#grp/`]);
        need('ot', [`${R}#grp/x`]);
        const item = await enqueue({ originalText: 'Do ${repeatTodoId}', repeatCount: 'group:q1/hg', processChoice: 'none', workType: 'none' });
        await runLane();
        // h1 ran under the group's lease; h2 waits for hx: the item is held and holds nothing.
        assert.ok(turns.some((t) => /^Do h1/.test(t)), `h1 was sent: ${turns.join(' | ')}`);
        assert.equal(live(item).status, 'todo-blocked', 'held at h2');
        assert.deepEqual(live(item).leaseWork?.held ?? [], [], 'a held item holds no lease');
        assert.deepEqual(live(item).leaseWork?.givenBack?.resources, [`${R}#grp/`], 'it says what it gave back');
        assert.equal(table.leases.some((l) => l.holder.group === 'hg'), false, `the group's lease is free: ${held().join(' | ')}`);
        // Another lane's TODO item claims the resource and runs.
        const other = await enqueue({ run: 'r2', originalText: 'Do ot', repeatCount: 'todo:q1/ot', processChoice: 'none', workType: 'none' });
        await runLane('r2');
        assert.ok(calls.some((c) => c === `claim ot ${R}#grp/x`), `the other lane claimed it: ${calls.join(' | ')}`);
        assert.ok(turns.some((t) => /^Do ot/.test(t)), `the other item was sent: ${turns.join(' | ')}`);
        assert.equal(live(other).leaseWork?.wait, undefined, 'it did not wait');
        // The blocker is completed: the walk resumes, claims the group's lease again and finishes h2.
        const claimsBefore = calls.filter((c) => c.startsWith('claim group hg')).length;
        updateTodoFromJson(QUEST, 'hx', { status: 'completed' });
        queue().recheckHeldItems();
        await runLane();
        assert.ok(calls.filter((c) => c.startsWith('claim group hg')).length > claimsBefore, `claimed again: ${calls.join(' | ')}`);
        assert.ok(turns.some((t) => /^Do h2/.test(t)), `h2 was sent after the hold: ${turns.join(' | ')}`);
        assert.equal(live(item)?.leaseWork?.givenBack, undefined, 'the note goes once it holds them again');
        for (const run of ['r1', 'r2']) { queue().setRunQueueSettings(run, { leases: 'inherit' as never }); }
    });

    test('QLEA-12: a waiting lane leaves its todo alone and retries only by its own timer', async () => {
        fresh();
        queue().setRunQueueSettings('r1', { leases: 'on' });
        writeTodos([{ id: 'wa1', status: 'not-started' }, { id: 'wa2', status: 'not-started' }]);
        need('wa1', [`${R}#busy/wa1`]);
        table = occupied(table, new Date());
        const item = await enqueue({ originalText: 'Do ${repeatTodoId}', repeatCount: 'wa*', processChoice: 'none', workType: 'none' });
        const statusOf = (id: string): string => {
            const doc = YAML.parse(fs.readFileSync(path.join(QDIR, `todos.${QUEST}.todo.yaml`), 'utf8')) as { todos: Array<{ id: string; status: string; updated?: string }> };
            return doc.todos.find((t) => t.id === id)!.status;
        };
        const fileBefore = fs.readFileSync(path.join(QDIR, `todos.${QUEST}.todo.yaml`), 'utf8');
        await runLane();
        assert.ok(live(item).leaseWork?.wait, 'it waits');
        assert.equal(statusOf('wa1'), 'not-started', 'its todo is not claimed while it waits');
        assert.equal(fs.readFileSync(path.join(QDIR, `todos.${QUEST}.todo.yaml`), 'utf8'), fileBefore, 'the todo file is not written while it waits');
        // The timer retries: its first retry fires after 150 ms, the next one is 2 s away, so no timer retry falls into
        // the recheck below (a timer retry claims as a recheck would; under load the first one came inside the window).
        retryDelayFor = (n) => (n <= 1 ? 150 : 2000);
        await waitForQueue(() => retryAttempts.length >= 2, { what: 'two retries by the timer' });
        assert.ok(retryAttempts.every((a, i) => i === 0 || a > retryAttempts[i - 1]), `the attempts grow: ${retryAttempts.join(',')}`);
        // A todo-file change does not send it again: only the timer retries.
        const claims = calls.filter((c) => c.startsWith('claim wa1')).length;
        for (let i = 0; i < 5; i++) { queue().recheckHeldItems(); }
        // A fixed wait on purpose: the check after it is that something does NOT happen in this time.
        await wait(20);
        assert.equal(calls.filter((c) => c.startsWith('claim wa1')).length, claims, 'a recheck sends nothing');
        assert.equal(live(item).status, 'todo-blocked', 'still waiting');
        assert.equal(statusOf('wa1'), 'not-started', 'still not claimed');
        assert.deepEqual(turns, [], 'nothing sent while it waits');
        queue().setRunQueueSettings('r1', { leases: 'inherit' as never });
    });

    test('QLEA-13: what an agent claimed for a walk\'s todo goes when the walk takes the next', async () => {
        fresh();
        queue().setRunQueueSettings('r1', { leases: 'on' });
        writeTodos([{ id: 'tk1', status: 'not-started' }, { id: 'tk2', status: 'not-started' }]);
        const toolHolder: LeaseHolder = { machine: 'mbp', window: 'w-test', quest: QUEST, run: 'r1', item: 'tool', todo: 'tk1-tool' };
        let itemId = '';
        const duringTk2: string[][] = [];
        script = (text) => {
            if (/^Do tk1/.test(text)) {
                const r = claimInTable(table, toolHolder, [`${R}#tool/`], 'work', new Date(), `l-tool-${++leaseN}`);
                assert.ok(r.ok);
                table = r.table;
                queue().recordToolLeases(itemId, { scope: 'tool', holder: toolHolder, resources: [`${R}#tool/`], repositories: [R] });
            }
            if (/^Do tk2/.test(text)) { duringTk2.push(held()); }
            completeNamed(text);
            return 'done';
        };
        const item = await enqueue({ originalText: 'Do ${repeatTodoId}\nid: ${repeatTodoId}', repeatCount: 'tk*', processChoice: 'none', workType: 'none' });
        itemId = item.id;
        await runLane();
        assert.equal(duringTk2.length, 1, `tk2 was sent: ${turns.join(' | ')}`);
        assert.equal(duringTk2[0].some((h) => h.startsWith('tk1-tool')), false, `the tool lease of tk1 is gone during tk2: ${duringTk2[0].join(' | ')}`);
        queue().setRunQueueSettings('r1', { leases: 'inherit' as never });
    });
});

describe('leases in the queue: per member (rmcfollow21)', () => {
    const memberTurns = (): string[] => turns.map((t) => /^Do (\w+)/.exec(t)?.[1] ?? (/^\*\*Group (start|end)\*\*/.exec(t)?.[1] ?? t.slice(0, 30)));

    test('QLEA-14: each member claims its own, released before the next', async () => {
        fresh();
        queue().setRunQueueSettings('r1', { leases: 'on' });
        writeTodos([{ id: 'pm', title: 'PM', status: 'group', comprised_of: ['pm1', 'pm2'] }, { id: 'pm1', status: 'not-started' }, { id: 'pm2', status: 'not-started' }]);
        need('pm1', [`${R}#a/`]);
        need('pm2', [`${R}#b/`]);
        await enqueue({ originalText: 'Do ${repeatTodoId}', repeatCount: 'group:q1/pm', processChoice: 'none', workType: 'none' });
        await runLane();
        assert.deepEqual(calls, [`claim pm1 ${R}#a/`, 'release pm1', `claim pm2 ${R}#b/`, 'release pm2'], 'no group lease; one member at a time');
        const duringPm2 = seen.find((x) => x.some((h) => h.startsWith('pm2:')));
        assert.deepEqual(duringPm2, [`pm2: ${R}#b/`], 'during pm2 only pm2\'s');
        assert.deepEqual(held(), []);
        queue().setRunQueueSettings('r1', { leases: 'inherit' as never });
    });

    test('QLEA-15: another run gets member 1\'s resource as soon as member 1 ends', async () => {
        fresh();
        queue().setRunQueueSettings('r1', { leases: 'on' });
        queue().setRunQueueSettings('r2', { leases: 'on' });
        writeTodos([
            { id: 'sg', title: 'SG', status: 'group', comprised_of: ['sg1', 'sg2'] }, { id: 'sg1', status: 'not-started' }, { id: 'sg2', status: 'not-started' },
            { id: 'ox', status: 'not-started' },
        ]);
        need('sg1', [`${R}#shared/`]);
        need('sg2', [`${R}#own/`]);
        need('ox', [`${R}#shared/x`]);
        script = async (text) => {
            if (/^Do sg1/.test(text)) {
                // While member 1 runs, another lane wants its resource: it waits.
                await enqueue({ run: 'r2', originalText: 'Do ox', repeatCount: 'todo:q1/ox', processChoice: 'none', workType: 'none' });
                queue().setRunAutoSend('r2', true, 'test');
            }
            if (/^Do sg2/.test(text)) {
                // Member 2 runs: the other lane's item gets the resource now, while the group still runs.
                await waitForQueue(() => turns.some((t) => /^Do ox/.test(t)), { what: 'the other lane sent while member 2 runs' });
            }
            return agent(text);
        };
        await enqueue({ originalText: 'Do ${repeatTodoId}', repeatCount: 'group:q1/sg', processChoice: 'none', workType: 'none' });
        await runLane();
        await settleQueue();
        const order = memberTurns();
        assert.ok(order.indexOf('ox') > order.indexOf('sg1') && order.indexOf('ox') < order.length, `ox ran after sg1, while sg2 ran: ${order.join(' | ')}`);
        const got = calls.lastIndexOf(`claim ox ${R}#shared/x`);
        assert.ok(calls.indexOf('release sg1') < got && got < calls.indexOf('release sg2'), `ox claimed after sg1's release, before sg2's: ${calls.join(' | ')}`);
        for (const run of ['r1', 'r2']) { queue().setRunQueueSettings(run, { leases: 'inherit' as never }); queue().setRunAutoSend(run, false, 'test'); }
    });

    test('QLEA-16: leases: whole-group keeps the group lease for the whole walk', async () => {
        fresh();
        queue().setRunQueueSettings('r1', { leases: 'on' });
        writeTodos([{ id: 'wh', title: 'WH', status: 'group', leases: 'whole-group', comprised_of: ['wh1', 'wh2'] }, { id: 'wh1', status: 'not-started' }, { id: 'wh2', status: 'not-started' }]);
        flagsOf.wh = { wholeGroup: true };
        needs.wh = { resources: [R], source: 'quest', unknownPackages: [] };
        need('wh1', [`${R}#x/`]);
        need('wh2', [`${R}#y/`]);
        await enqueue({ originalText: 'Do ${repeatTodoId}', repeatCount: 'group:q1/wh', processChoice: 'none', workType: 'none' });
        await runLane();
        assert.deepEqual(calls, [`claim group wh ${R}`, 'release group wh'], 'the group\'s (the quest default\'s) for the whole walk, the members adding nothing');
        assert.ok(seen.length >= 2 && seen.every((x) => x.includes(`group wh: ${R}`)), `held while every member runs: ${JSON.stringify(seen)}`);
        // The same group without the mark: its fallback is not claimed for the group, each member claims its own.
        fresh();
        writeTodos([{ id: 'wh', title: 'WH', status: 'group', comprised_of: ['wh1', 'wh2'] }, { id: 'wh1', status: 'not-started' }, { id: 'wh2', status: 'not-started' }]);
        needs.wh = { resources: [R], source: 'quest', unknownPackages: [] };
        need('wh1', [`${R}#x/`]);
        need('wh2', [`${R}#y/`]);
        await enqueue({ originalText: 'Do ${repeatTodoId}', repeatCount: 'group:q1/wh', processChoice: 'none', workType: 'none' });
        await runLane();
        assert.deepEqual(calls, [`claim wh1 ${R}#x/`, 'release wh1', `claim wh2 ${R}#y/`, 'release wh2']);
        queue().setRunQueueSettings('r1', { leases: 'inherit' as never });
    });

    test('QLEA-17: skip ahead to a free member; the waiting one before the group ends; ordered: true never skips', async () => {
        fresh();
        queue().setRunQueueSettings('r1', { leases: 'on' });
        memberWait = { firstMs: 400, nextMs: 100, retryMs: 300 };
        const group = (extra: Record<string, unknown> = {}): void => writeTodos([
            { id: 'kg', title: 'KG', status: 'group', comprised_of: ['kg1', 'kg2'], on_done: { finished_prompt: 'Close the group.' }, ...extra },
            { id: 'kg1', status: 'not-started' }, { id: 'kg2', status: 'not-started' },
        ]);
        group();
        need('kg1', [`${R}#busy/kg1`]);
        need('kg2', [`${R}#free/`]);
        table = occupied(table, new Date());
        script = (text) => {
            // kg2 ran first; the other run gives busy/ back while it works.
            if (/^Do kg2/.test(text)) { table = releaseInTable(table, OTHER).table; }
            return agent(text);
        };
        await enqueue({ originalText: 'Do ${repeatTodoId}', repeatCount: 'group:q1/kg', processChoice: 'none', workType: 'none' });
        await runLane();
        await waitForQueue(() => turns.some((t) => /^\*\*Group end\*\*/.test(t)), { what: 'the group end', timeoutMs: 8000 });
        await settleQueue();
        assert.deepEqual(memberTurns(), ['start', 'kg2', 'kg1', 'end'], 'kg2 first while kg1 waited; kg1 before the group end');

        // Every member waits: after the first and the next waits the walk rests the retry interval, then tries again.
        fresh();
        queue().setRunQueueSettings('r1', { leases: 'on' });
        memberWait = { firstMs: 200, nextMs: 100, retryMs: 300 };
        group();
        need('kg1', [`${R}#busy/kg1`]);
        need('kg2', [`${R}#busy/kg2`]);
        table = occupied(table, new Date());
        const item = await enqueue({ originalText: 'Do ${repeatTodoId}', repeatCount: 'group:q1/kg', processChoice: 'none', workType: 'none' });
        await runLane();
        await waitForQueue(() => (live(item).leaseWork as { skip?: { restUntil?: string } } | undefined)?.skip?.restUntil !== undefined, { what: 'the walk rests', timeoutMs: 8000 });
        assert.ok(calls.some((c) => c.startsWith('claim kg2')), `kg2 was tried after kg1's first wait: ${calls.join(' | ')}`);
        assert.equal(turns.filter((t) => /^Do kg/.test(t)).length, 0, 'nothing sent');
        table = releaseInTable(table, OTHER).table;
        await waitForQueue(() => turns.some((t) => /^\*\*Group end\*\*/.test(t)), { what: 'the group end after the rest', timeoutMs: 8000 });
        await settleQueue();
        assert.deepEqual(memberTurns(), ['start', 'kg1', 'kg2', 'end'], 'in their order once free');

        // ordered: true — kg1 waits, kg2 is never run before it.
        fresh();
        queue().setRunQueueSettings('r1', { leases: 'on' });
        memberWait = { firstMs: 100, nextMs: 50, retryMs: 100 };
        group({ ordered: true });
        flagsOf.kg = { ordered: true };
        need('kg1', [`${R}#busy/kg1`]);
        need('kg2', [`${R}#free/`]);
        table = occupied(table, new Date());
        await enqueue({ originalText: 'Do ${repeatTodoId}', repeatCount: 'group:q1/kg', processChoice: 'none', workType: 'none' });
        await runLane();
        await waitForQueue(() => calls.filter((c) => c.startsWith('claim kg1')).length >= 3, { what: 'kg1 tried three times', timeoutMs: 8000 });
        assert.equal(calls.some((c) => c.startsWith('claim kg2')), false, `an ordered group never tries kg2 first: ${calls.join(' | ')}`);
        table = releaseInTable(table, OTHER).table;
        await waitForQueue(() => turns.some((t) => /^\*\*Group end\*\*/.test(t)), { what: 'the group end', timeoutMs: 8000 });
        await settleQueue();
        assert.deepEqual(memberTurns(), ['start', 'kg1', 'kg2', 'end']);
        queue().setRunQueueSettings('r1', { leases: 'inherit' as never });
    });

    test('QLEA-18: a group process skips ahead too; never into the next phase, never ahead of what it waits for; ordered never', async () => {
        const loopTurns = (): string[] => turns.map((t) => /^Any for (\S+?)\./.exec(t)?.[1] ?? t.slice(0, 30));
        const runGroup = async (group: string, members: number): Promise<void> => {
            await enqueue({ originalText: 'Group', repeatCount: `group:q1/${group}`, processChoice: 'explicit', workType: 'group_any' });
            await runLane();
            await waitForQueue(() => loopTurns().filter((t) => !t.startsWith('Group')).length >= members && queue().items.every((i) => i.status === 'sent' || i.status === 'error'),
                { what: `the ${members} members of ${group}`, timeoutMs: 10000 });
            await settleQueue();
        };
        // Phases: s1 waits for busy/, s2 (same phase, free) runs first; s1 runs before s3 (the next phase).
        fresh();
        queue().setRunQueueSettings('r1', { leases: 'on' });
        memberWait = { firstMs: 300, nextMs: 100, retryMs: 300 };
        writeTodos([
            { id: 'sg', title: 'SG', status: 'group', comprised_of: ['s1', 's2', 's3'], phases: [['s1', 's2'], ['s3']] },
            { id: 's1', status: 'not-started' }, { id: 's2', status: 'not-started' }, { id: 's3', status: 'not-started' },
        ]);
        need('s1', [`${R}#busy/s1`]);
        need('s2', [`${R}#free/s2`]);
        need('s3', [`${R}#free/s3`]);
        table = occupied(table, new Date());
        script = (text) => {
            // s2 ran first; the other run gives busy/ back while it works.
            if (/^Any for s2\./.test(text)) { table = releaseInTable(table, OTHER).table; }
            return agent(text);
        };
        await runGroup('sg', 3);
        assert.deepEqual(loopTurns(), ['s2', 's1', 's3'], 's2 first while s1 waited; s1 before the next phase');
        assert.ok(calls.indexOf(`claim s2 ${R}#free/s2`) > calls.findIndex((c) => c.startsWith('claim s1')), `s1 was tried first: ${calls.join(' | ')}`);

        // Dependencies: d2 waits for d1 (busy), so d3 runs first, then d1, then d2.
        fresh();
        queue().setRunQueueSettings('r1', { leases: 'on' });
        memberWait = { firstMs: 300, nextMs: 100, retryMs: 300 };
        writeTodos([
            { id: 'dg', title: 'DG', status: 'group', comprised_of: ['d1', 'd2', 'd3'] },
            { id: 'd1', status: 'not-started' }, { id: 'd2', status: 'not-started', dependencies: ['d1'] }, { id: 'd3', status: 'not-started' },
        ]);
        need('d1', [`${R}#busy/d1`]);
        need('d2', [`${R}#free/d2`]);
        need('d3', [`${R}#free/d3`]);
        table = occupied(table, new Date());
        script = (text) => {
            if (/^Any for d3\./.test(text)) { table = releaseInTable(table, OTHER).table; }
            return agent(text);
        };
        await runGroup('dg', 3);
        assert.deepEqual(loopTurns(), ['d3', 'd1', 'd2'], 'd2 never ahead of d1, which it depends on');
        assert.equal(calls.some((c) => c.startsWith('claim d2') && calls.indexOf(c) < calls.findIndex((x) => x.startsWith('claim d3'))), false, `d2 not tried ahead of d3: ${calls.join(' | ')}`);

        // ordered: true — o1 waits, o2 is never run before it.
        fresh();
        queue().setRunQueueSettings('r1', { leases: 'on' });
        memberWait = { firstMs: 100, nextMs: 50, retryMs: 100 };
        retryDelayFor = () => 100;
        writeTodos([
            { id: 'og', title: 'OG', status: 'group', comprised_of: ['o1', 'o2'], ordered: true },
            { id: 'o1', status: 'not-started' }, { id: 'o2', status: 'not-started' },
        ]);
        flagsOf.og = { ordered: true };
        need('o1', [`${R}#busy/o1`]);
        need('o2', [`${R}#free/o2`]);
        table = occupied(table, new Date());
        await enqueue({ originalText: 'Group', repeatCount: 'group:q1/og', processChoice: 'explicit', workType: 'group_any' });
        await runLane();
        await waitForQueue(() => calls.filter((c) => c.startsWith('claim o1')).length >= 3, { what: 'o1 tried three times', timeoutMs: 8000 });
        assert.equal(calls.some((c) => c.startsWith('claim o2')), false, `an ordered group never tries o2 first: ${calls.join(' | ')}`);
        table = releaseInTable(table, OTHER).table;
        await waitForQueue(() => loopTurns().length >= 2 && queue().items.every((i) => i.status === 'sent'), { what: 'both members', timeoutMs: 8000 });
        await settleQueue();
        assert.deepEqual(loopTurns(), ['o1', 'o2']);
        queue().setRunQueueSettings('r1', { leases: 'inherit' as never });
    });

    test('QLEA-19: an agent\'s timed-out claim handed over to the walk', async () => {
        fresh();
        queue().setRunQueueSettings('r1', { leases: 'on' });
        writeTodos([
            { id: 'hw', title: 'HW', status: 'group', comprised_of: ['v1', 'v2'] },
            { id: 'v1', status: 'not-started' }, { id: 'v2', status: 'not-started' },
        ]);
        table = occupied(table, new Date());
        let item: QueuedPrompt | undefined;
        const handOvers: Record<string, number> = {};
        script = (text) => {
            const id = /Do (v\d)/.exec(text)?.[1];
            // The first turn of each member: its claim of busy/ times out and is handed over to the item.
            if (id && !/handed over to the queue/.test(text) && !handOvers[id]) {
                handOvers[id] = 1;
                assert.equal(queue().handOverLeaseClaim(item!.id, { resources: [`${R}#busy/${id}`], reason: `the schema for ${id}`, todo: id, at: new Date().toISOString() }), true);
                return `Left for later: busy/${id}`;
            }
            if (id) { updateTodoFromJson(QUEST, id, { status: 'completed' }); }
            return 'done';
        };
        item = await enqueue({ originalText: 'Do ${repeatTodoId}', repeatCount: 'group:q1/hw', processChoice: 'none', workType: 'none' });
        await runLane();
        await waitForQueue(() => live(item!).status === 'todo-blocked' && !!live(item!).leaseWork?.wait, { what: 'waiting for the handed-over lease' });
        const w = live(item!).leaseWork!;
        assert.equal(w.wait!.todo, 'v1', 'the wait is v1\'s');
        assert.deepEqual(w.wait!.holders!.map((h) => [h.quest, h.run, h.todo]), [['q2', 'r9', 't9']], 'its holder shown');
        assert.match(live(item!).blockedOn ?? '', /^⏳ /);
        const todosNow = YAML.parse(fs.readFileSync(path.join(QDIR, `todos.${QUEST}.todo.yaml`), 'utf8')) as { todos: Array<{ id: string; status: string }> };
        assert.notEqual(todosNow.todos.find((t) => t.id === 'v1')?.status, 'blocked', 'the member is not set blocked');
        assert.deepEqual((queue().groupMembers(item!.id) ?? []).filter((m) => m.leaseWait).map((m) => m.id), ['v1'], 'the member list marks v1');
        const waits = todoLeaseWaits(queue().items as unknown as QueueItemLeaseWait[]);
        assert.match(waits.get('v1') ?? '', /^Waits for leases: .*q2\/r9/);
        assert.match(waits.get('hw') ?? '', /^Waits for leases \(at v1\): /, 'the group shows the wait');
        // The lease is freed: the stage is sent again in its session, with the note.
        table = releaseInTable(table, OTHER).table;
        await waitForQueue(() => turns.some((t) => /^\[Sent again after your lease claim was handed over/.test(t)), { what: 'v1 sent again' });
        const resent = turns.find((t) => /^\[Sent again after your lease claim/.test(t))!;
        assert.match(resent, /\(the schema for v1\): claimed now: git:\/\/github\.com\/o\/app#busy\/v1\./);
        assert.match(resent, /Do v1/, 'the stage itself follows the note');
        // v2's claim is handed over too; the user passes it with Proceed anyway.
        table = occupied(table, new Date());
        await waitForQueue(() => live(item!).status === 'todo-blocked' && live(item!).leaseWork?.wait?.todo === 'v2', { what: 'waiting at v2' });
        assert.equal(queue().proceedAnywayLeases(item!.id), true);
        await waitForQueue(() => live(item!).status === 'sent', { what: 'the walk ended' });
        const second = turns.filter((t) => /^\[Sent again after your lease claim/.test(t))[1];
        assert.match(second, /not protected \(the user chose Proceed anyway while another run holds them\): git:\/\/github\.com\/o\/app#busy\/v2/);
        const done = YAML.parse(fs.readFileSync(path.join(QDIR, `todos.${QUEST}.todo.yaml`), 'utf8')) as { todos: Array<{ id: string; status: string }> };
        assert.deepEqual(done.todos.filter((t) => t.id !== 'hw').map((t) => [t.id, t.status]), [['v1', 'completed'], ['v2', 'completed']]);
        queue().setRunQueueSettings('r1', { leases: 'inherit' as never });
    });

    test('QLEA-20: a group process pauses at a member', async () => {
        fresh();
        queue().setRunQueueSettings('r1', { leases: 'on' });
        writeTodos([{ id: 'zg', title: 'ZG', status: 'group', comprised_of: ['z1', 'z2'] }, { id: 'z1', status: 'not-started' }, { id: 'z2', status: 'not-started' }]);
        let item: QueuedPrompt | undefined;
        let listed: Array<[string, string]> = [];
        let group: unknown;
        script = (text) => {
            if (text.startsWith('Any for z1')) {
                listed = (queue().groupMembers(item!.id) ?? []).map((m) => [m.id, m.marker]);
                group = queue().groupOfItem(item!.id);
                queue().setPauseAtTodo(item!.id, 'z2');
            }
            return agent(text);
        };
        item = await enqueue({ originalText: 'Group', repeatCount: 'group:q1/zg', processChoice: 'explicit', workType: 'group_any' });
        await runLane();
        assert.deepEqual(listed, [['z1', 'sending'], ['z2', 'todo']], 'the process item lists its group');
        assert.deepEqual(group, { quest: 'q1', groupId: 'zg', running: 'z1' });
        assert.deepEqual(turns.filter((t) => t.startsWith('Any for')), ['Any for z1.'], 'paused before z2');
        assert.equal(queue().runQueueSettings('r1').autoSend, false, 'the run\'s sending is off');
        assert.equal(live(item).pauseAtTodo, undefined, 'the mark is cleared');
        queue().setRunAutoSend('r1', true, 'test');
        await waitForQueue(() => turns.some((t) => t.startsWith('Any for z2')), { what: 'z2 started' });
        await settleQueue();
        queue().setRunAutoSend('r1', false, 'test');
        queue().setRunQueueSettings('r1', { leases: 'inherit' as never });
    });

    test('QLEA-21: a walk whose next member is blocked takes no group lease', async () => {
        fresh();
        for (const run of ['r1', 'r2']) { queue().setRunQueueSettings(run, { leases: 'on' }); }
        writeTodos([
            { id: 'ga', title: 'GA', status: 'group', comprised_of: ['a1'] }, { id: 'a1', status: 'not-started' },
            { id: 'gb', title: 'GB', status: 'group', comprised_of: ['b1'] }, { id: 'b1', status: 'blocked', blocked_by: ['ga'] },
        ]);
        need('ga', [`${R}#shared/`]);
        need('gb', [`${R}#shared/`]);
        const b = await enqueue({ run: 'r2', originalText: 'Do ${repeatTodoId}', repeatCount: 'group:q1/gb', processChoice: 'none', workType: 'none' });
        await runLane('r2');
        assert.equal(live(b).status, 'todo-blocked', 'B holds at its blocked member');
        assert.equal(calls.some((c) => c.startsWith('claim group gb')), false, `B claimed nothing while blocked: ${calls.join(' | ')}`);
        assert.deepEqual(turns.filter((t) => /^Do b1/.test(t)), [], 'the blocked member is not sent');
        const a = await enqueue({ run: 'r1', originalText: 'Do ${repeatTodoId}', repeatCount: 'group:q1/ga', processChoice: 'none', workType: 'none' });
        await runLane('r1');
        assert.ok(turns.some((t) => /^Do a1/.test(t)), `A ran: ${turns.join(' | ')}`);
        assert.equal(live(a).leaseWork?.wait, undefined, 'A did not wait for a lease');
        await waitForQueue(() => live(a).status === 'sent', { what: 'A done' });
        queue().recheckHeldItems();
        await runLane('r2');
        await waitForQueue(() => turns.some((t) => /^Do b1/.test(t)), { what: 'B sends b1' });
        assert.ok(calls.some((c) => c === `claim group gb ${R}#shared/`), `B claimed it once free: ${calls.join(' | ')}`);
        assert.ok(turns.findIndex((t) => /^Do a1/.test(t)) < turns.findIndex((t) => /^Do b1/.test(t)), 'A before B');
        assert.deepEqual(retryAttempts, [], 'no lease wait on either side');
        for (const run of ['r1', 'r2']) { queue().setRunQueueSettings(run, { leases: 'inherit' as never }); }
    });

    test('QLEA-22: a group process held at a blocked member gives its group lease back, claims it again after', async () => {
        fresh();
        for (const run of ['r1', 'r2']) { queue().setRunQueueSettings(run, { leases: 'on' }); }
        writeTodos([
            { id: 'ha', title: 'HA', status: 'group', comprised_of: ['h1'] }, { id: 'h1', status: 'not-started' },
            { id: 'hb', title: 'HB', status: 'group', comprised_of: ['k1'] }, { id: 'k1', status: 'blocked', blocked_by: ['ha'] },
        ]);
        need('ha', [`${R}#shared/`]);
        need('hb', [`${R}#shared/`]);
        const b = await enqueue({ run: 'r2', originalText: 'Group', repeatCount: 'group:q1/hb', processChoice: 'explicit', workType: 'group_any' });
        await runLane('r2');
        assert.ok(live(b).process, 'B runs as a group process');
        assert.equal(live(b).processHold?.kind, 'todo-blocked', `B holds at its blocked member: ${JSON.stringify(live(b).processHold)}`);
        await waitForQueue(() => calls.includes('release group hb'), { what: 'B gives its group lease back at the hold' });
        assert.deepEqual(calls.filter((c) => /group hb/.test(c)), [`claim group hb ${R}#shared/`, 'release group hb'], 'claimed at its start, given back at the hold');
        assert.equal(live(b).leaseWork?.held.length, 0, 'B holds no lease while held');
        assert.deepEqual(turns.filter((t) => /^Any for k1/.test(t)), [], 'the blocked member is not sent');
        const a = await enqueue({ run: 'r1', originalText: 'Do ${repeatTodoId}', repeatCount: 'group:q1/ha', processChoice: 'none', workType: 'none' });
        await runLane('r1');
        assert.ok(turns.some((t) => /^Do h1/.test(t)), `A ran: ${turns.join(' | ')}`);
        assert.equal(live(a).leaseWork?.wait, undefined, 'A did not wait for a lease');
        await waitForQueue(() => live(a).status === 'sent', { what: 'A done' });
        queue().recheckHeldItems();
        await runLane('r2');
        await waitForQueue(() => turns.some((t) => /^Any for k1/.test(t)), { what: 'B runs k1' });
        const bCalls = calls.filter((c) => /group hb/.test(c));
        assert.deepEqual(bCalls.slice(0, 3), [`claim group hb ${R}#shared/`, 'release group hb', `claim group hb ${R}#shared/`], `B claimed it again as it went on: ${calls.join(' | ')}`);
        assert.ok(calls.indexOf(`claim group ha ${R}#shared/`) > calls.indexOf('release group hb'), 'A claimed after B gave it back');
        assert.ok(turns.findIndex((t) => /^Do h1/.test(t)) < turns.findIndex((t) => /^Any for k1/.test(t)), 'A before B\'s member');
        assert.deepEqual(retryAttempts, [], 'no lease wait on either side');
        await settleQueue();
        for (const run of ['r1', 'r2']) { queue().setRunQueueSettings(run, { leases: 'inherit' as never }); }
    });
});
