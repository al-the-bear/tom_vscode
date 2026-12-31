/**
 * The what-changed prompts of this window, live (collab_execution 02_cex5; the mechanism: services/whatChanged.ts):
 * its port over the queue, the quest's files, git and the quest inbox; the todo writer's completion listener (a
 * completed todo or group); the queue's finished listener (the end of a process item's walk); the quest's master
 * switch the Prompt Queue panel toggles; and the calls the release and merge parts make.
 */

import { execFileSync } from 'child_process';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';

import { PromptQueueManager } from '../managers/promptQueueManager';
import { readDefaultResources, readQuestConfigOverlay, updateQuestConfigOverlay } from '../managers/extensionConfigStore';
import * as questTodo from '../managers/questTodoManager';
import { liveQuestSendAccess } from '../tools/chat-enhancement-tools';
import { postInboxItem } from '../tools/send-to-quest-tools';
import { liveRepositorySource, readReposFile } from '../tools/repository-tools';
import { resourceInRepository } from '../utils/defaultResources';
import { KEEPER_ROLE, KEEPER_RUN, KEEPER_SESSION } from '../services/questKeeper';
import { currentQueueItemId } from '../services/userWaits';
import {
    WhatChanged, effectiveWhatChangedSettings, normalizeWhatChangedState,
    type RepoCommits, type WhatChangedEvent, type WhatChangedPort, type WhatChangedResult, type WhatChangedSettings,
} from '../services/whatChanged';
import { writeFileAtomic } from '../utils/atomicWrite';
import { hostSlugOf } from '../utils/hostSlug';
import { logQueue } from '../utils/queueLogger';
import { recordedQuestRepositories } from '../utils/questRegistry';
import { loadSendToChatConfig } from '../utils/sendToChatConfig';
import { WsPaths } from '../utils/workspacePaths';
import { normalizeRun } from '../utils/processRuns';
import { processSettingsRuntime, type ProcessSettingApplier } from '../services/processSettingsRuntime';
import { onBranchMerged } from '../services/branches';

const SETTINGS_KEY = 'questKeeperNotifications';

/**
 * The switches: the workspace layer, then the quest's (`extension_config.<quest>.yaml`), then — for an event in run
 * `run` — the `whatChanged` settings of the process item running there (04_cex7), the later winning.
 */
export function whatChangedSettings(quest: string, run?: string): WhatChangedSettings {
    let workspace: Record<string, unknown> | undefined;
    let questLayer: Record<string, unknown> | undefined;
    try { workspace = loadSendToChatConfig()?.questKeeperNotifications as Record<string, unknown> | undefined; } catch { workspace = undefined; }
    try { questLayer = readQuestConfigOverlay('quest', quest)[SETTINGS_KEY] as Record<string, unknown> | undefined; } catch { questLayer = undefined; }
    const runLayer = run ? runOverrides.get(normalizeRun(run)) : undefined;
    return effectiveWhatChangedSettings(workspace, questLayer, runLayer);
}

/** The runs' `whatChanged` overrides, as the process settings runtime applies them (04_cex7). */
const runOverrides = new Map<string, Record<string, unknown>>();

/** The what-changed triggers' mechanism for a process's `settings.whatChanged` (services/processSettingsRuntime.ts). */
export const WHAT_CHANGED_APPLIER: ProcessSettingApplier = {
    apply: (run, value) => {
        if (value && typeof value === 'object') { runOverrides.set(normalizeRun(run), { ...(value as Record<string, unknown>) }); }
    },
    restore: (run, remaining) => {
        if (remaining && typeof remaining === 'object') { runOverrides.set(normalizeRun(run), { ...(remaining as Record<string, unknown>) }); } else { runOverrides.delete(normalizeRun(run)); }
    },
};

/** The Prompt Queue panel's toggle: the quest's master switch, written into the quest layer. */
export function setWhatChangedEnabled(quest: string, enabled: boolean): void {
    updateQuestConfigOverlay('quest', (config) => {
        const current = config[SETTINGS_KEY] && typeof config[SETTINGS_KEY] === 'object' ? { ...(config[SETTINGS_KEY] as Record<string, unknown>) } : {};
        config[SETTINGS_KEY] = { ...current, enabled };
        return config;
    }, quest);
}

/** The quest's repositories' commits since `since` (ISO), one line each: `git log` per repository the quest records. */
function commitsSince(quest: string, since: string | undefined): RepoCommits[] {
    const aiRoot = WsPaths.aiRoot;
    const root = WsPaths.tomRoot ?? WsPaths.wsRoot;
    if (!since || !aiRoot || !root) { return []; }
    const out: RepoCommits[] = [];
    for (const repo of recordedQuestRepositories(aiRoot, quest)) {
        const dir = path.resolve(root, repo);
        if (!fs.existsSync(path.join(dir, '.git'))) { continue; }
        try {
            const text = execFileSync('git', ['-C', dir, 'log', `--since=${since}`, '--format=%h %s'], { encoding: 'utf8', timeout: 10_000 });
            out.push({ repository: repo, commits: text.split('\n').map((l) => l.trim()).filter(Boolean) });
        } catch { /* a repository git cannot read lists nothing */ }
    }
    return out;
}

/**
 * The quests whose default resources (utils/defaultResources.ts) lie in `repository` (a path of repos.yaml, relative
 * to the Tom root): matched by the repository's remote.
 */
function questsNaming(repository: string): string[] {
    const quests = WsPaths.ai('quests');
    if (!quests || !fs.existsSync(quests)) { return []; }
    const repos = readReposFile(liveRepositorySource);
    const url = repos.ok ? (repository === '.' ? repos.rootRepository.url : repos.entries.find((e) => e.path === repository)?.url) : undefined;
    if (!url) { return []; }
    return fs.readdirSync(quests, { withFileTypes: true })
        .filter((e) => e.isDirectory() && !e.name.startsWith('.'))
        .map((e) => e.name)
        .filter((quest) => readDefaultResources(quest).some((r) => resourceInRepository(r, url)));
}

/** The port over this window. */
function livePort(quest: string, historyFolder: string): WhatChangedPort {
    const file = path.join(historyFolder, hostSlugOf(), 'what-changed.state.json');
    const queue = (): PromptQueueManager => PromptQueueManager.instance;
    return {
        quest: () => quest,
        settings: (run) => whatChangedSettings(quest, run),
        readState: () => { try { return normalizeWhatChangedState(JSON.parse(fs.readFileSync(file, 'utf8'))); } catch { return normalizeWhatChangedState(undefined); } },
        writeState: (state) => { fs.mkdirSync(path.dirname(file), { recursive: true }); writeFileAtomic(file, `${JSON.stringify(state, null, 2)}\n`); },
        itemStatus: (id) => queue().getById(id)?.status,
        enqueue: async (text) => {
            const item = await queue().enqueue({
                originalText: text, run: KEEPER_RUN, runIsExplicit: true, session: KEEPER_SESSION, role: KEEPER_ROLE,
                keeperKind: 'what-changed', message: true, initialStatus: 'pending', automatic: true,
            });
            return { id: item.id };
        },
        updateText: async (id, text) => {
            if (queue().getById(id)?.status !== 'pending') { return false; }
            await queue().updateText(id, text);
            return queue().getById(id)?.originalText === text;
        },
        postToQuest: (target, text) => {
            const me = liveQuestSendAccess.sender();
            postInboxItem(liveQuestSendAccess, target, {
                text, run: KEEPER_RUN, session: KEEPER_SESSION, role: KEEPER_ROLE, keeperKind: 'what-changed',
                from: { quest, run: KEEPER_RUN, windowId: me.windowId, host: me.host || os.hostname(), sentAt: new Date().toISOString() },
            });
        },
        questsNaming,
        now: () => new Date(),
        log: (line) => logQueue(line),
    };
}

let active: { quest: string; whatChanged: WhatChanged } | undefined;

/** The event a completed todo raises: a group, or a todo with its commits (none recorded when completed by hand). */
export function completionEvent(quest: string, todo: questTodo.QuestTodoRecord, item: { startedAt?: string } | undefined, lastPromptAt: string | undefined): WhatChangedEvent {
    const members = todo.comprisedOf ?? [];
    if (todo.status === 'completed' && members.length) {
        const all = questTodo.readAllTodoRecords(quest, questTodo.ALL_TODO_FILES);
        return {
            kind: 'finishedGroup', quest, groupId: todo.id, title: todo.title ?? '',
            members: members.map((id) => ({ id, status: all.find((t) => t.id === id)?.status ?? 'unknown' })),
            commits: commitsSince(quest, item?.startedAt ?? lastPromptAt),
        };
    }
    return {
        kind: 'finishedTodo', quest, todoId: todo.id, title: todo.title ?? '',
        groups: questTodo.todoPartOf(quest, todo.id),
        ...(item ? { commits: commitsSince(quest, item.startedAt ?? lastPromptAt) } : { byHand: true }),
    };
}

/**
 * Start this window's what-changed prompts: a completed todo or group of any quest (the todo writer's listener),
 * the end of a process item's walk (the queue's finished listener). Answers the stop function.
 */
export function startWhatChanged(quest: string, historyFolder: string): () => void {
    const whatChanged = new WhatChanged(livePort(quest, historyFolder));
    active = { quest, whatChanged };
    const unregister = processSettingsRuntime.register('whatChanged', WHAT_CHANGED_APPLIER);
    const unlistenTodos = questTodo.onTodoCompleted((questId, todo) => {
        let queue: PromptQueueManager | undefined;
        try { queue = PromptQueueManager.instance; } catch { queue = undefined; }
        // The item whose turn completed it: a walk holding its claim, else the item whose turn runs now.
        const current = currentQueueItemId();
        const item = queue?.todoClaimHolder(questId, todo.id) ?? (current ? queue?.getById(current) : undefined);
        const event = completionEvent(questId, questTodo.todoRecordOf(todo), item, whatChanged.lastPromptAt());
        // The run it happened in: a process item's settings override the switches there (04_cex7).
        const run = item ? normalizeRun(item.processRun?.run ?? item.run) : undefined;
        void whatChanged.notify(event, { ...(item?.processItem ? { processItem: item.id } : {}), ...(run ? { run } : {}) })
            .then((r) => logQueue(`What changed: ${questId}/${todo.id} — ${r.sent ? `in ${r.itemId}` : r.reason}`))
            .catch((err) => logQueue(`What changed: ${questId}/${todo.id} not sent: ${String(err)}`));
    });
    const unlistenQueue = PromptQueueManager.instance.onItemFinished((item) => {
        if (!item.processItem) { return; }
        void whatChanged.walkEnded(item.id).catch((err) => logQueue(`What changed: the walk of ${item.id} not sent: ${String(err)}`));
    });
    // A branch merged into its line's branch (06_cex3): the merge trigger, in the run the merge ran in.
    const unlistenMerges = onBranchMerged((e) => {
        const run = normalizeRun(e.record.run);
        void whatChanged.notify({ kind: 'merge', quest, repository: e.record.repository, branch: e.into, commits: e.commits }, { run })
            .then((r) => logQueue(`What changed: merge of ${e.record.branch} into ${e.into} in ${e.record.repository} — ${r.sent ? `in ${r.itemId}` : r.reason}`))
            .catch((err) => logQueue(`What changed: the merge of ${e.record.branch} not sent: ${String(err)}`));
    });
    return () => { unlistenTodos(); unlistenQueue(); unlistenMerges(); unregister(); if (active?.whatChanged === whatChanged) { active = undefined; } };
}

/**
 * Raise an event from the parts that see it — the process engine (a release phase finished), the release step
 * (a release tagged), the revisioning and manual-way merges. Without a running window quest nothing is sent.
 */
export async function raiseWhatChanged(event: WhatChangedEvent): Promise<WhatChangedResult> {
    if (!active) { return { sent: false, reason: 'no quest window runs the what-changed prompts' }; }
    return active.whatChanged.notify(event);
}
