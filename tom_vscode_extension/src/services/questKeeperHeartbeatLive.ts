/**
 * The quest keeper's heartbeat of this window, live (02_cex6; the logic: services/questKeeperHeartbeat.ts): its
 * port over the quest's files, the queue and the informed session; the timer engine's `heartbeat` kind; the group
 * written once at window start (the marker `questKeeperHeartbeat` in the quest's machine configuration) and for a
 * new quest into its store file; the state file `history/<host>/quest-keeper.heartbeat.json`.
 */

import { listSuggestedTodos } from '../managers/suggestedTodoStore';
import { originLabel } from '../utils/suggestedTodoView';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';

import { PromptQueueManager } from '../managers/promptQueueManager';
import { TimerEngine } from '../managers/timerEngine';
import { readMachineSection, writeMachineSection } from '../managers/extensionConfigStore';
import * as questTodo from '../managers/questTodoManager';
import { LiveTrailWriter } from './live-trail';
import { hostTrailFile } from './hostTrail';
import { KEEPER_ROLE, KEEPER_RUN, KEEPER_SESSION } from './questKeeper';
import { questKeeper } from './questKeeperLive';
import { sessionLiveTrailsSince, sessionsWithStorage } from './sessionStorage';
import {
    HEARTBEAT_GROUP, HEARTBEAT_MARKER_SECTION, HEARTBEAT_TRAIL_BLOCKS, QuestKeeperHeartbeat, ensureHeartbeatGroup, heartbeatSignature,
    type HeartbeatOutcome, type HeartbeatPort, type HeartbeatState, type HeartbeatStore, type StatusCheck,
} from './questKeeperHeartbeat';
import { writeFileAtomic } from '../utils/atomicWrite';
import { hostSlugOf } from '../utils/hostSlug';
import { getStorageFolder } from '../utils/panelYamlStore';
import { buildHostPrefixedPanelFileName } from '../utils/queueStep5Utils';
import { logTimed } from '../utils/queueLogger';
import { loadSendToChatConfig } from '../utils/sendToChatConfig';
import { createTimedEntry, normalizeTimedStore, putTimerGroup } from '../utils/timedStore';
import { WsPaths } from '../utils/workspacePaths';
import { getLayout } from '../utils/workspaceLayout';
import { recordedQuestRepositories } from '../utils/questRegistry';
import { currentDartBinariesConfig, runBinaryFile } from './dartBinariesStatus';
import { resolveBuildkitBinary } from './workspaceProjects';
import { natureCheckArgs, natureCheckDays, natureCheckPaths, parseNatureCheckRecord, type NatureCheckRun } from './heartbeatNatureCheck';

/** A queue item counts as stuck after this long sending. */
export const STUCK_SENDING_MS = 6 * 3_600_000;

/** The quest's folder. */
function questFolderOf(quest: string): string {
    return WsPaths.ai('quests', quest) ?? path.join('_ai', 'quests', quest);
}

function relToRoot(file: string): string {
    const root = WsPaths.wsRoot;
    if (!root) { return file; }
    const r = path.relative(root, file);
    return r.startsWith('..') ? file : r.split(path.sep).join('/');
}

/** The quest's open suggested todos (sugtodos1), for the status check; none when they cannot be read. */
function openSuggestionsOf(quest: string): NonNullable<StatusCheck['openSuggestions']> {
    try {
        return listSuggestedTodos([quest], 'open').map((e) => {
            const from = originLabel(e.filedBy);
            return { id: String(e.todo.id), title: typeof e.todo.title === 'string' ? e.todo.title : '', ...(from ? { from } : {}) };
        });
    } catch { return []; }
}

/** The status check from the quest's todos and the queue. */
export function liveStatusCheck(quest: string, since: Date | undefined, now: Date): StatusCheck {
    const all = questTodo.readAllTodosShared(quest, questTodo.ALL_TODO_FILES);
    const live = all.filter((t) => !/-(archived|deleted)\./.test(t._sourceFile ?? ''));
    const sinceDay = since ? since.toISOString().slice(0, 10) : undefined;
    let stuck: StatusCheck['stuckItems'] = [];
    try {
        stuck = PromptQueueManager.instance.items
            .filter((i) => i.status === 'error' || i.status === 'interrupted'
                || (i.status === 'sending' && !!i.startedAt && now.getTime() - new Date(i.startedAt).getTime() > STUCK_SENDING_MS))
            .map((i) => ({
                id: i.id, run: i.run ?? 'default', status: i.status,
                why: i.status === 'sending' ? `sending since ${i.startedAt}` : (i.error ?? i.status),
            }));
    } catch { stuck = []; }
    return {
        openDecisions: live.filter((t) => t.status === 'decision-needed').map((t) => ({ id: t.id, title: t.title ?? '' })),
        blocked: live.filter((t) => t.status === 'blocked').map((t) => ({ id: t.id, title: t.title ?? '', ...(t.blocked_by?.length ? { why: `blocked by ${t.blocked_by.join(', ')}` } : {}) })),
        cancelledSince: sinceDay
            ? all.filter((t) => t.status === 'cancelled' && (t.updated ?? '') >= sinceDay).map((t) => ({ id: t.id, title: t.title ?? '' }))
            : [],
        stuckItems: stuck,
        openSuggestions: openSuggestionsOf(quest),
    };
}

/** How long one nature check may run. */
const NATURE_CHECK_TIMEOUT_MS = 10 * 60_000;

/**
 * The nature check over the quest's repositories (aog6): `buildkit :check --rule natures.declared --json` in the
 * workspace folder, over the repositories of the quest's record that lie inside it. Exit 0 or 1 is a run (1: findings);
 * anything else, or no buildkit, is a run that could not run.
 */
export async function runQuestNatureCheck(quest: string): Promise<NatureCheckRun> {
    const wsRoot = WsPaths.wsRoot;
    const aiRoot = WsPaths.aiRoot;
    if (!wsRoot || !aiRoot) { return { ok: false, error: 'no workspace folder', checked: [], outside: [] }; }
    const { inside, outside } = natureCheckPaths(getLayout()?.root ?? wsRoot, wsRoot, recordedQuestRepositories(aiRoot, quest), path.sep);
    const checked = inside.map((r) => r.repo);
    if (inside.length === 0) { return { ok: true, findings: [], checked, outside }; }
    const { binary, searched } = resolveBuildkitBinary(wsRoot, currentDartBinariesConfig());
    if (!binary) { return { ok: false, error: `buildkit not found (looked in: ${searched.join('; ')})`, checked, outside }; }
    const run = await runBinaryFile(binary, natureCheckArgs(wsRoot, inside.map((r) => r.abs)), 'buildkit :check --rule natures.declared', { cwd: wsRoot, timeoutMs: NATURE_CHECK_TIMEOUT_MS });
    if (run.exitCode !== 0 && run.exitCode !== 1) {
        return { ok: false, error: `buildkit exited ${run.exitCode}: ${(run.stderr || run.stdout).trim().split('\n').slice(-1)[0] ?? ''}`, checked, outside };
    }
    try { return { ok: true, findings: parseNatureCheckRecord(run.stdout), checked, outside }; } catch (e) {
        return { ok: false, error: `its record could not be read: ${(e as Error).message}`, checked, outside };
    }
}

/** The quest's trail and todo files: what the nothing-new check compares. */
export function watchedFiles(quest: string): Array<{ path: string; size: number; mtimeMs: number }> {
    const folder = questFolderOf(quest);
    const files = [hostTrailFile(folder, hostSlugOf())];
    try { for (const f of fs.readdirSync(folder)) { if (f.endsWith('.todo.yaml')) { files.push(path.join(folder, f)); } } } catch { /* no folder */ }
    return files.flatMap((f) => {
        try { const st = fs.statSync(f); return [{ path: f, size: st.size, mtimeMs: st.mtimeMs }]; } catch { return []; }
    });
}

function livePort(quest: string, historyFolder: string): HeartbeatPort {
    const file = path.join(historyFolder, hostSlugOf(), 'quest-keeper.heartbeat.json');
    const queue = (): PromptQueueManager => PromptQueueManager.instance;
    return {
        quest: () => quest,
        readState: () => { try { return JSON.parse(fs.readFileSync(file, 'utf8')) as HeartbeatState; } catch { return {}; } },
        writeState: (state) => { fs.mkdirSync(path.dirname(file), { recursive: true }); writeFileAtomic(file, `${JSON.stringify(state, null, 2)}\n`); },
        watchedFiles: () => watchedFiles(quest),
        itemStatus: (id) => queue().getById(id)?.status,
        ensureInformed: async (need) => questKeeper()?.ensureInformed(need),
        sessionTrailsSince: (since) => sessionLiveTrailsSince(historyFolder, since).map((t) => ({ session: t.session, file: relToRoot(t.file), modified: t.modified })),
        statusCheck: (since) => liveStatusCheck(quest, since, new Date()),
        template: () => { try { return loadSendToChatConfig()?.questKeeperHeartbeat?.prompt; } catch { return undefined; } },
        enqueue: async (text) => {
            const item = await queue().enqueue({
                originalText: text, run: KEEPER_RUN, runIsExplicit: true, session: KEEPER_SESSION, role: KEEPER_ROLE,
                keeperKind: 'heartbeat', initialStatus: 'pending', automatic: true,
            });
            return { id: item.id };
        },
        trimLiveTrails: () => {
            for (const session of sessionsWithStorage(historyFolder)) {
                try { new LiveTrailWriter(quest, undefined, session).truncateToBase(); } catch { /* best effort */ }
            }
        },
        now: () => new Date(),
        log: (line) => logTimed(line),
        natureCheck: {
            intervalDays: () => { try { return natureCheckDays(loadSendToChatConfig()?.questKeeperHeartbeat?.natureCheckDays); } catch { return natureCheckDays(undefined); } },
            run: () => runQuestNatureCheck(quest),
        },
    };
}

/** The marker in the quest's machine configuration: the group was written once. */
function marker(quest: string): { written(): boolean; write(): void } {
    return {
        written: () => !!readMachineSection<{ groupWritten?: string }>(HEARTBEAT_MARKER_SECTION, quest)?.groupWritten,
        write: () => writeMachineSection(HEARTBEAT_MARKER_SECTION, { groupWritten: new Date().toISOString() }, quest),
    };
}

let active: QuestKeeperHeartbeat | undefined;

/**
 * Start this window's heartbeat: the group written once, the nothing-new base taken when this host has none, the
 * timer's `heartbeat` kind, the end of a heartbeat item. Answers the stop function.
 */
export function startHeartbeat(quest: string, historyFolder: string): () => void {
    const port = livePort(quest, historyFolder);
    const heartbeat = new QuestKeeperHeartbeat(port);
    const engine = TimerEngine.instance;
    const store: HeartbeatStore = {
        groups: () => engine.groups,
        setGroup: (name, patch) => engine.setGroup(name, patch),
        addEntry: (spec) => engine.addEntry(spec),
        entries: () => engine.entries,
    };
    if (ensureHeartbeatGroup(store, quest, marker(quest))) { logTimed(`Heartbeat (${quest}): the timer group quest-keeper written`); }
    // The changes before this host's first heartbeat are no news: the base is what the files are now.
    const state = port.readState();
    if (state.lastSignature === undefined) { port.writeState({ ...state, lastSignature: heartbeatSignature(port.watchedFiles()) }); }
    // Every heartbeat also looks at the phase holds again (08_cex12).
    const unhandle = engine.setKindHandler('heartbeat', () => { PromptQueueManager.instance.recheckPhaseHolds(); return heartbeat.beat(); });
    const unlisten = PromptQueueManager.instance.onItemFinished((item, outcome) => {
        if (item.keeperKind === 'heartbeat') { heartbeat.finished(item.id, outcome.kind === 'done' ? 'done' : 'error'); }
    });
    active = heartbeat;
    return () => { unhandle(); unlisten(); if (active === heartbeat) { active = undefined; } };
}

/** The extra blocks a live trail keeps: {@link HEARTBEAT_TRAIL_BLOCKS} while the quest's heartbeat group is on, else 0. */
export function heartbeatTrailAllowance(): number {
    try {
        const group = TimerEngine.instance.getGroup(HEARTBEAT_GROUP);
        return group?.enabled ? HEARTBEAT_TRAIL_BLOCKS : 0;
    } catch { return 0; }
}

/** **Heartbeat now** (the queue's control item `heartbeat`): one heartbeat without the nothing-new skip. */
export async function heartbeatNow(): Promise<HeartbeatOutcome | undefined> {
    return active?.beat({ force: true });
}

/**
 * `@T: Create New Quest`: the quest keeper's group written into the new quest's timed store on this host
 * (`<host>_<quest>.timed.yaml`) and the marker into its machine configuration. Answers whether it wrote the group.
 */
export function writeHeartbeatGroupForNewQuest(quest: string): boolean {
    const folder = getStorageFolder();
    if (!folder) { return false; }
    const file = path.join(folder, buildHostPrefixedPanelFileName(os.hostname(), quest, 'timed'));
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const yaml = require('yaml') as typeof import('yaml');
    let raw: unknown;
    try { raw = fs.existsSync(file) ? yaml.parse(fs.readFileSync(file, 'utf8')) : undefined; } catch { return false; }
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const newId = (): string => (require('crypto') as typeof import('crypto')).randomUUID();
    const data = normalizeTimedStore(raw, newId);
    const store: HeartbeatStore = {
        groups: () => data.groups,
        setGroup: (name, patch) => putTimerGroup(data.groups, name, patch),
        addEntry: (spec) => { const e = createTimedEntry(spec, newId()); data.entries.push(e); return e; },
        entries: () => data.entries,
    };
    const wrote = ensureHeartbeatGroup(store, quest, marker(quest));
    if (wrote) {
        fs.mkdirSync(folder, { recursive: true });
        fs.writeFileSync(file, yaml.stringify({ updated: new Date().toISOString(), ...data }), 'utf8');
    }
    return wrote;
}
