/**
 * The quest keeper of this window, live (02_cex4; the logic: services/questKeeper.ts): its port over the quest's
 * files, the sessions, the prompt queue; the queue's send gate and finished listener; the state file
 * `_ai/quests/<quest>/history/<host>/quest-keeper.state.json`.
 */

import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';

import { PromptQueueManager } from '../managers/promptQueueManager';
import { readTodoFile } from '../managers/questTodoManager';
import { WsPaths } from '../utils/workspacePaths';
import { createSession, readSession, unpinAutomaticSessionProfiles } from './agentSdkSessionStore';
import { clearSessionConversation } from './directSessionHistory';
import { postAttentionItem } from './attentionStore';
import { guardKeeperEnqueue } from './questKeeperAttention';
import { configuredDefaultProfiles, lookupProfile, type ProfileSection } from '../utils/sessionSpecs';
import { pickAnthropicProfile } from '../utils/anthropicApiKeyCheck';
import { sessionRun } from '../utils/runSessions';
import { loadSendToChatConfig } from '../utils/sendToChatConfig';
import { hostTrailFile } from './hostTrail';
import { hostSlugOf } from '../utils/hostSlug';
import { writeFileAtomic } from '../utils/atomicWrite';
import { readDefaultResources } from '../managers/extensionConfigStore';
import { localFolderOfResource, type ResourceRepository } from '../utils/defaultResources';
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
 * The documentation of the folders the quest's default resources name (utils/defaultResources.ts): each one cloned
 * on this machine gives its `README.md` and `doc/*.md`. A resource not cloned here, or no `git://` one, names none.
 */
function resourceDocs(quest: string, root: string | undefined, repositories: () => ResourceRepository[]): string[] {
    const resources = readDefaultResources(quest);
    if (!resources.length) { return []; }
    const repos = repositories();
    const docs: string[] = [];
    for (const resource of resources) {
        const dir = localFolderOfResource(resource, repos);
        if (!dir || !fs.existsSync(dir) || !fs.statSync(dir).isDirectory()) { continue; }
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
export function liveReadInSources(quest: string, historyFolder: string, now: Date, root: string | undefined, repositories: () => ResourceRepository[] = () => []): ReadInSources {
    const folder = questFolder(quest);
    const existing = (name: string): string | undefined => (fs.existsSync(path.join(folder, name)) ? rel(root, path.join(folder, name)) : undefined);
    const todoFiles = fs.existsSync(folder) ? fs.readdirSync(folder).filter((f) => f.endsWith('.todo.yaml')).sort() : [];
    const live = todoFiles.filter((f) => !/-(archived|deleted)\./.test(f) && !f.startsWith('todos-suggested'));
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
        resourceDocs: resourceDocs(quest, root, repositories),
    };
}

/** The keeper's port over this window's queue and the quest's files. */
export function liveKeeperPort(quest: string, historyFolder: string, root: string | undefined, log: (line: string) => void, repositories: () => ResourceRepository[] = () => []): KeeperPort {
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
        // Both kinds of conversation (keeperkind1): the SDK session id and our own history files, kept aside.
        clearKeeperConversation: () => { clearSessionConversation(historyFolder, KEEPER_SESSION); },
        // The kind of the profile the informed session runs with now and the slot its last turn used (profkind1).
        keeperKinds: () => {
            const section = loadSendToChatConfig()?.anthropic as ProfileSection | undefined;
            const choice = queue().runProfileChoice(KEEPER_RUN, KEEPER_SESSION).id;
            const id = pickAnthropicProfile((section?.profiles ?? []) as Array<{ id?: string; isDefault?: boolean }>, choice, (section as { defaultProfileId?: string } | undefined)?.defaultProfileId)?.id;
            const profile = lookupProfile(section, id)?.continuity;
            const conversation = readSession(historyFolder, KEEPER_SESSION)?.conversation;
            return { ...(profile ? { profile } : {}), ...(conversation ? { conversation } : {}) };
        },
        items: () => queue().items.map((i) => ({
            id: i.id, status: i.status, ...(i.run ? { run: i.run } : {}),
            ...(i.keeperKind ? { keeperKind: i.keeperKind } : {}),
            ...(i.answerText ? { answerText: i.answerText } : {}),
        })),
        // A refusal (e.g. a session its profile cannot continue) leaves a Needs-attention entry, once (keeperkind1).
        enqueueKeeperItem: guardKeeperEnqueue(async (text, kind) => {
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
        }, { quest, session: KEEPER_SESSION, attention: (title, text) => postKeeperAttention(quest, title, text, log), reported: reportedKeeperRefusals }),
        readInSources: (now) => liveReadInSources(quest, historyFolder, now, root, repositories),
        kick: () => { void queue().sendNext(); },
        now: () => new Date(),
        log,
    };
}

/** The keeper's refusals reported already (per window: the heartbeat retries them). */
const reportedKeeperRefusals = new Set<string>();

/** A Needs-attention entry of the quest keeper. */
function postKeeperAttention(quest: string, title: string, text: string, log: (line: string) => void): void {
    const posted = postAttentionItem({ title, text, source: { host: os.hostname(), quest, run: KEEPER_RUN, script: 'quest keeper (keeperkind1)', pid: process.pid } });
    if (!posted.ok) { log(`Quest keeper: the Needs attention entry could not be written: ${posted.error}`); }
}

/**
 * At the start (profkind1): the session profiles an older build wrote by itself are unpinned, once — a record with a
 * `profileId` and no pin decision yet whose profile equals its base's, the run default of its run, the quest default
 * or the workspace default. Any other stays pinned (it was chosen). Logged once.
 */
export function unpinSessionsAtStart(historyFolder: string, log: (line: string) => void): { unpinned: string[]; pinned: string[] } {
    try {
        const section = loadSendToChatConfig()?.anthropic as (ProfileSection & { defaultProfileId?: string; profiles?: Array<{ id?: string; isDefault?: boolean } | null> }) | undefined;
        const defaults = configuredDefaultProfiles(section);
        const queue = PromptQueueManager.instance;
        const result = unpinAutomaticSessionProfiles(historyFolder, (r) => {
            const base = r.basedOn ? readSession(historyFolder, r.basedOn) : undefined;
            const candidates = [
                base?.profileId,
                queue.runQueueSettings(sessionRun(r.name)).defaultAnthropicProfileId,
                queue.runQueueSettings(undefined).defaultAnthropicProfileId,
                defaults.questDefault,
                defaults.workspaceDefault,
            ];
            return candidates.includes(r.profileId);
        });
        if (result.unpinned.length || result.pinned.length) {
            log(`Sessions: profiles written by an older build unpinned (they now follow the run / quest default): ${result.unpinned.join(', ') || 'none'}; chosen ones kept pinned: ${result.pinned.join(', ') || 'none'}`);
        }
        return result;
    } catch (err) {
        log(`Sessions: the session profiles were not checked: ${String(err)}`);
        return { unpinned: [], pinned: [] };
    }
}

/**
 * Start this window's quest keeper: the queue's send gate (items based on the informed session wait) and the
 * finished listener (read-in, compaction). Answers the keeper and the stop function.
 */
export function startQuestKeeper(
    quest: string, historyFolder: string, root: string | undefined, log: (line: string) => void,
    repositories: () => ResourceRepository[] = () => [],
): { keeper: QuestKeeper; stop: () => void } {
    unpinSessionsAtStart(historyFolder, log);
    const keeper = new QuestKeeper(liveKeeperPort(quest, historyFolder, root, log, repositories));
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
