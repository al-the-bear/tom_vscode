/**
 * The quest keeper of this window, live (02_cex4; the logic: services/questKeeper.ts): its port over the quest's
 * files, the sessions, the prompt queue; the queue's send gate and finished listener; the state file
 * `_ai/quests/<quest>/history/<host>/quest-keeper.state.json`.
 */

import * as fs from 'fs';
import * as path from 'path';

import { PromptQueueManager } from '../managers/promptQueueManager';
import { readTodoFile } from '../managers/questTodoManager';
import { WsPaths } from '../utils/workspacePaths';
import { clearSessionId, createSession, readSession } from './agentSdkSessionStore';
import { hostTrailFile } from './hostTrail';
import { hostSlugOf } from '../utils/hostSlug';
import { writeFileAtomic } from '../utils/atomicWrite';
import { questFolderNotesEntries } from '../utils/notesFiles';
import {
    KEEPER_ROLE, KEEPER_RUN, KEEPER_SESSION, QuestKeeper, READ_IN_ARCHIVED_DAYS, emptyKeeperState, normalizeKeeperState,
    type KeeperPort, type KeeperState, type ReadInSources,
} from './questKeeper';

/** The quest's folder `_ai/quests/<quest>`. */
function questFolder(quest: string): string {
    return WsPaths.ai('quests', quest) ?? path.join('_ai', 'quests', quest);
}

/** The keeper's state file on this host. */
export function keeperStateFile(historyFolder: string): string {
    return path.join(historyFolder, hostSlugOf(), 'quest-keeper.state.json');
}

/** The keeper's state on this host (an empty state without a file). */
export function readKeeperState(historyFolder: string): KeeperState {
    try { return normalizeKeeperState(JSON.parse(fs.readFileSync(keeperStateFile(historyFolder), 'utf8'))); } catch { return emptyKeeperState(); }
}

const CLOSED = new Set(['completed', 'cancelled']);

/** `path` relative to `root` with `/`, or as it is outside it. */
function rel(root: string | undefined, file: string): string {
    if (!root) { return file; }
    const r = path.relative(root, file);
    return r.startsWith('..') ? file : r.split(path.sep).join('/');
}

/**
 * The documentation of the projects the quest's default resources name: `defaultResources` of
 * `config/extension_config.<quest>.yaml` (paths relative to the workspace root, or `{path}`), each project's
 * `README.md` and `doc/*.md`.
 */
function resourceDocs(quest: string, root: string | undefined): string[] {
    const file = path.join(questFolder(quest), 'config', `extension_config.${quest}.yaml`);
    let entries: unknown[] = [];
    try {
        // eslint-disable-next-line @typescript-eslint/no-require-imports
        const raw = (require('yaml') as typeof import('yaml')).parse(fs.readFileSync(file, 'utf8')) as Record<string, unknown> | undefined;
        const list = raw?.defaultResources ?? (raw?.config as Record<string, unknown> | undefined)?.defaultResources;
        entries = Array.isArray(list) ? list : [];
    } catch { return []; }
    const docs: string[] = [];
    for (const e of entries) {
        const p = typeof e === 'string' ? e : (e && typeof e === 'object' && typeof (e as { path?: unknown }).path === 'string' ? (e as { path: string }).path : undefined);
        if (!p || !root) { continue; }
        const dir = path.resolve(root, p);
        if (!fs.existsSync(dir) || !fs.statSync(dir).isDirectory()) { continue; }
        if (fs.existsSync(path.join(dir, 'README.md'))) { docs.push(rel(root, path.join(dir, 'README.md'))); }
        try {
            for (const f of fs.readdirSync(path.join(dir, 'doc')).filter((n) => n.endsWith('.md')).sort()) { docs.push(rel(root, path.join(dir, 'doc', f))); }
        } catch { /* no doc/ folder */ }
    }
    return docs;
}

/** A YAML date (a `Date` or text) as `YYYY-MM-DD`; '' when none. */
function isoDay(value: unknown): string {
    if (value instanceof Date) { return Number.isNaN(value.getTime()) ? '' : value.toISOString().slice(0, 10); }
    return typeof value === 'string' ? value.slice(0, 10) : '';
}

/** A todo's `archived` date: the read todo keeps the fields it does not model in `_extra`. */
function archivedOf(t: object): unknown {
    const r = t as { archived?: unknown; _extra?: Record<string, unknown> };
    return r.archived ?? r._extra?.archived;
}

/** What the read-in names, from the quest's files. */
export function liveReadInSources(quest: string, historyFolder: string, now: Date, root: string | undefined): ReadInSources {
    const folder = questFolder(quest);
    const existing = (name: string): string | undefined => (fs.existsSync(path.join(folder, name)) ? rel(root, path.join(folder, name)) : undefined);
    const todoFiles = fs.existsSync(folder) ? fs.readdirSync(folder).filter((f) => f.endsWith('.todo.yaml')).sort() : [];
    const live = todoFiles.filter((f) => !/-(archived|deleted)\./.test(f));
    const archived = todoFiles.filter((f) => /-archived\./.test(f));
    const since = new Date(now.getTime() - READ_IN_ARCHIVED_DAYS * 86_400_000).toISOString().slice(0, 10);
    const openTodos = live.flatMap((f) => readTodoFile(path.join(folder, f)))
        .filter((t) => !CLOSED.has(String(t.status ?? 'not-started')))
        .map((t) => ({ id: String(t.id), title: String(t.title ?? ''), status: String(t.status ?? 'not-started') }));
    const archivedTodos = archived.flatMap((f) => readTodoFile(path.join(folder, f)))
        .map((t) => ({ id: String(t.id), title: String(t.title ?? ''), archived: isoDay(archivedOf(t) ?? t.completed_date) }))
        .filter((t) => t.archived >= since);
    return {
        quest,
        compactTrail: rel(root, hostTrailFile(path.dirname(historyFolder), hostSlugOf())),
        ...(existing(`overview.${quest}.md`) ? { overview: existing(`overview.${quest}.md`) } : {}),
        ...(existing(`progress.${quest}.md`) ? { progress: existing(`progress.${quest}.md`) } : {}),
        notes: questFolderNotesEntries(folder).map((n) => rel(root, path.join(folder, n))),
        openTodos,
        archivedTodos,
        resourceDocs: resourceDocs(quest, root),
    };
}

/** The keeper's port over this window's queue and the quest's files. */
export function liveKeeperPort(quest: string, historyFolder: string, root: string | undefined, log: (line: string) => void): KeeperPort {
    const queue = (): PromptQueueManager => PromptQueueManager.instance;
    return {
        quest: () => quest,
        readState: () => readKeeperState(historyFolder),
        writeState: (state) => {
            const file = keeperStateFile(historyFolder);
            fs.mkdirSync(path.dirname(file), { recursive: true });
            writeFileAtomic(file, `${JSON.stringify(state, null, 2)}\n`);
        },
        sessionBase: (name) => {
            const r = readSession(historyFolder, name);
            return r ? { ...(r.basedOn ? { basedOn: r.basedOn } : {}) } : undefined;
        },
        ensureKeeperSession: () => {
            if (!readSession(historyFolder, KEEPER_SESSION)) { createSession(historyFolder, KEEPER_SESSION, { mode: 'continue' }); }
        },
        clearKeeperConversation: () => clearSessionId(historyFolder, KEEPER_SESSION),
        items: () => queue().items.map((i) => ({
            id: i.id, status: i.status, ...(i.run ? { run: i.run } : {}),
            ...(i.keeperKind ? { keeperKind: i.keeperKind } : {}),
            ...(i.answerText ? { answerText: i.answerText } : {}),
        })),
        enqueueKeeperItem: async (text, kind) => {
            const item = await queue().enqueue({
                originalText: text,
                run: KEEPER_RUN,
                runIsExplicit: true,
                session: KEEPER_SESSION,
                role: KEEPER_ROLE,
                keeperKind: kind,
                message: true,
                initialStatus: 'pending',
                automatic: true,
            });
            return { id: item.id };
        },
        readInSources: (now) => liveReadInSources(quest, historyFolder, now, root),
        kick: () => { void queue().sendNext(); },
        now: () => new Date(),
        log,
    };
}

/**
 * Start this window's quest keeper: the queue's send gate (items based on the informed session wait) and the
 * finished listener (read-in, compaction). Answers the keeper and the stop function.
 */
export function startQuestKeeper(quest: string, historyFolder: string, root: string | undefined, log: (line: string) => void): { keeper: QuestKeeper; stop: () => void } {
    const keeper = new QuestKeeper(liveKeeperPort(quest, historyFolder, root, log));
    const queue = PromptQueueManager.instance;
    const ungate = queue.setSendGate((_item, session) => keeper.waitReason(session));
    const unlisten = queue.onItemFinished((item, outcome) => {
        if (!item.keeperKind) { return; }
        void keeper.itemFinished({ id: item.id, status: item.status, keeperKind: item.keeperKind, ...(item.answerText ? { answerText: item.answerText } : {}) }, outcome)
            .catch((err) => log(`Quest keeper: ${item.id} not recorded: ${String(err)}`));
    });
    activeKeeper = keeper;
    return { keeper, stop: () => { ungate(); unlisten(); if (activeKeeper === keeper) { activeKeeper = undefined; } } };
}

let activeKeeper: QuestKeeper | undefined;

/** This window's quest keeper, once started. */
export function questKeeper(): QuestKeeper | undefined {
    return activeKeeper;
}
