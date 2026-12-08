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
import { readQuestConfigOverlay, updateQuestConfigOverlay } from '../managers/extensionConfigStore';
import * as questTodo from '../managers/questTodoManager';
import { liveQuestSendAccess } from '../tools/chat-enhancement-tools';
import { postInboxItem } from '../tools/send-to-quest-tools';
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

const SETTINGS_KEY = 'questKeeperNotifications';

/** The switches: the workspace layer, then the quest's (`extension_config.<quest>.yaml`), the quest winning. */
export function whatChangedSettings(quest: string): WhatChangedSettings {
    let workspace: Record<string, unknown> | undefined;
    let questLayer: Record<string, unknown> | undefined;
    try { workspace = loadSendToChatConfig()?.questKeeperNotifications as Record<string, unknown> | undefined; } catch { workspace = undefined; }
    try { questLayer = readQuestConfigOverlay('quest', quest)[SETTINGS_KEY] as Record<string, unknown> | undefined; } catch { questLayer = undefined; }
    return effectiveWhatChangedSettings(workspace, questLayer);
}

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

/** The quests whose default resources (`defaultResources` of their quest layer or file) lie in `repository`. */
function questsNaming(repository: string): string[] {
    const quests = WsPaths.ai('quests');
    const root = WsPaths.tomRoot ?? WsPaths.wsRoot;
    const wsRoot = WsPaths.wsRoot;
    if (!quests || !root || !wsRoot || !fs.existsSync(quests)) { return []; }
    const repoDir = path.resolve(root, repository);
    const out: string[] = [];
    for (const quest of fs.readdirSync(quests)) {
        let raw: Record<string, unknown> | undefined;
        try {
            // eslint-disable-next-line @typescript-eslint/no-require-imports
            raw = (require('yaml') as typeof import('yaml')).parse(fs.readFileSync(path.join(quests, quest, 'config', `extension_config.${quest}.yaml`), 'utf8')) as Record<string, unknown>;
        } catch { continue; }
        const list = raw?.defaultResources ?? (raw?.config as Record<string, unknown> | undefined)?.defaultResources;
        const paths = (Array.isArray(list) ? list : []).map((e) => (typeof e === 'string' ? e : (e as { path?: unknown })?.path)).filter((p): p is string => typeof p === 'string');
        if (paths.some((p) => { const abs = path.resolve(wsRoot, p); return abs === repoDir || abs.startsWith(repoDir + path.sep); })) { out.push(quest); }
    }
    return out;
}

/** The port over this window. */
function livePort(quest: string, historyFolder: string): WhatChangedPort {
    const file = path.join(historyFolder, hostSlugOf(), 'what-changed.state.json');
    const queue = (): PromptQueueManager => PromptQueueManager.instance;
    return {
        quest: () => quest,
        settings: () => whatChangedSettings(quest),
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
export function completionEvent(quest: string, todo: questTodo.QuestTodoItem, item: { startedAt?: string } | undefined, lastPromptAt: string | undefined): WhatChangedEvent {
    const members = todo.comprised_of ?? [];
    if (todo.status === 'completed' && members.length) {
        const all = questTodo.readAllTodos(quest, questTodo.ALL_TODO_FILES);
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
    const unlistenTodos = questTodo.onTodoCompleted((questId, todo) => {
        let queue: PromptQueueManager | undefined;
        try { queue = PromptQueueManager.instance; } catch { queue = undefined; }
        // The item whose turn completed it: a walk holding its claim, else the item whose turn runs now.
        const current = currentQueueItemId();
        const item = queue?.todoClaimHolder(questId, todo.id) ?? (current ? queue?.getById(current) : undefined);
        const event = completionEvent(questId, todo, item, whatChanged.lastPromptAt());
        void whatChanged.notify(event, item?.processItem ? { processItem: item.id } : {})
            .then((r) => logQueue(`What changed: ${questId}/${todo.id} — ${r.sent ? `in ${r.itemId}` : r.reason}`))
            .catch((err) => logQueue(`What changed: ${questId}/${todo.id} not sent: ${String(err)}`));
    });
    const unlistenQueue = PromptQueueManager.instance.onItemFinished((item) => {
        if (!item.processItem) { return; }
        void whatChanged.walkEnded(item.id).catch((err) => logQueue(`What changed: the walk of ${item.id} not sent: ${String(err)}`));
    });
    return () => { unlistenTodos(); unlistenQueue(); if (active?.whatChanged === whatChanged) { active = undefined; } };
}

/**
 * Raise an event from the parts that see it — the process engine (a release phase finished), the release step
 * (a release tagged), the revisioning and manual-way merges. Without a running window quest nothing is sent.
 */
export async function raiseWhatChanged(event: WhatChangedEvent): Promise<WhatChangedResult> {
    if (!active) { return { sent: false, reason: 'no quest window runs the what-changed prompts' }; }
    return active.whatChanged.notify(event);
}
