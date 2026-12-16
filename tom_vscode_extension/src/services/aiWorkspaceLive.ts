/**
 * The window's AI workspace (vscimpb144; utils/aiWorkspace.ts): its name — the
 * window's root folder as VS Code reports it (`workspaceFolders[0]`) — and its
 * quests from `_ai/workspaces/<workspace>.yaml`, for every place that lists
 * quests for a choice.
 */

import { readQuestKey, readQuestProducts, type QuestProduct } from '../utils/questProducts';
import { getLayout, layoutWorkspaceFolder } from '../utils/workspaceLayout';
import { readQuestSection, writeQuestSection } from '../managers/extensionConfigStore';
import { recordedQuestsOf, recordQuestWorkspaceFolder, relativeWorkspaceFolder } from '../utils/workspaceRegistry';
import * as fs from 'fs';
import * as path from 'path';

import { listQuestIds } from '../managers/questTodoManager';
import { aiWorkspaceName, readQuestRepositories, readQuestShortDescription, resolveWorkspaceQuests, type WorkspaceQuests } from '../utils/aiWorkspace';
import { WsPaths } from '../utils/workspacePaths';
import { composeRepos, repositoriesInAbsentWorkspaces, type RepositoryInAbsentWorkspace } from '../utils/reposCompose';

/** The window's workspace name: its root folder's name; undefined without a folder. */
export function windowAiWorkspaceName(): string | undefined {
    const root = layoutWorkspaceFolder();
    return root ? aiWorkspaceName(root) : undefined;
}

/** The window's workspace folder relative to the root (posix form, `.` standalone); undefined without a layout. */
export function windowRelativeWorkspaceFolder(): string | undefined {
    const layout = getLayout();
    return layout ? relativeWorkspaceFolder(layout.root, layout.workspaceFolder) : undefined;
}

/**
 * The window's workspace quests: the list (`_ai/workspaces/<workspace>.yaml`), else the quests whose recorded
 * workspace folder is this window's (02_wslayout-11), else every quest; undefined without `_ai` or a folder.
 */
export function windowWorkspaceQuests(): WorkspaceQuests | undefined {
    const aiRoot = WsPaths.aiRoot;
    const name = windowAiWorkspaceName();
    if (!aiRoot || !name) { return undefined; }
    const rel = windowRelativeWorkspaceFolder();
    const recorded = rel ? recordedQuestsOf(path.join(aiRoot, 'quests'), rel) : [];
    return resolveWorkspaceQuests(aiRoot, name, listQuestIds(), recorded);
}

/**
 * Record the window's quest's workspace folder in its `extension_config.<quest>.yaml` (02_wslayout-11), only when
 * it changed; nothing for `default`. Answers whether it wrote.
 */
export function recordWindowQuestWorkspaceFolder(): boolean {
    const layout = getLayout();
    if (!layout || !layout.questId || layout.questId === 'default') { return false; }
    try {
        return recordQuestWorkspaceFolder(
            { read: (key, quest) => readQuestSection(key, quest), write: (key, value, quest) => writeQuestSection(key, value, quest) },
            layout.questId,
            relativeWorkspaceFolder(layout.root, layout.workspaceFolder),
        );
    } catch {
        return false;
    }
}

/** The quests a choice offers first: the workspace's (always with `alsoQuest`, e.g. the window's own), else every quest. */
export function workspaceQuestChoices(alsoQuest?: string): { quests: string[]; all: string[]; limited: boolean } {
    const all = listQuestIds();
    const ws = windowWorkspaceQuests();
    if (!ws || ws.source === 'all') { return { quests: all, all, limited: false }; }
    const quests = alsoQuest && all.includes(alsoQuest) && !ws.quests.includes(alsoQuest) ? [alsoQuest, ...ws.quests] : ws.quests;
    return { quests, all, limited: quests.length < all.length };
}

/** A quest's short description (vscimpb145), for tooltips and lists. */
export function questShortDescription(quest: string): string | undefined {
    const root = WsPaths.ai('quests');
    return root ? readQuestShortDescription(root, quest) : undefined;
}

/** The repositories a quest's `quest.yaml` records (vscimpb154), or undefined. */
export function questRepositories(quest: string): string[] | undefined {
    const root = WsPaths.ai('quests');
    return root ? readQuestRepositories(root, quest) : undefined;
}

/** The key a quest's `quest.yaml` records (questProducts.ts), or undefined. */
export function questKey(quest: string): string | undefined {
    const root = WsPaths.ai('quests');
    return root ? readQuestKey(root, quest) : undefined;
}

/** The products a quest's `quest.yaml` records (questProducts.ts); [] without. */
export function questProducts(quest: string): QuestProduct[] {
    const root = WsPaths.ai('quests');
    return root ? readQuestProducts(root, quest) : [];
}

/** `_ai/quests` (absolute), or undefined. */
export function questsRoot(): string | undefined {
    const ai = WsPaths.aiRoot;
    return ai ? path.join(ai, 'quests') : undefined;
}

/**
 * The workspaces of the Tom root's `repos.yaml` (version 2, `kind: workspace`) that are not cloned on this machine,
 * root-relative (utils/reposCompose.ts); [] without a root or a readable `repos.yaml`.
 */
export function absentWorkspacePaths(): string[] {
    const root = getLayout()?.root;
    if (!root) { return []; }
    try {
        const composed = composeRepos(root, {
            readText: (f) => { try { return fs.readFileSync(f, 'utf8'); } catch { return undefined; } },
            isCheckout: (dir) => fs.existsSync(path.join(dir, '.git')),
        });
        return composed.entries.filter((e) => e.record.kind === 'workspace' && !e.present).map((e) => e.path);
    } catch {
        return [];
    }
}

/** The repositories a quest's `quest.yaml` records that lie in a workspace not cloned here (wsview1). */
export function questRepositoriesInAbsentWorkspaces(quest: string, absent: readonly string[] = absentWorkspacePaths()): RepositoryInAbsentWorkspace[] {
    const repositories = questRepositories(quest);
    return repositories?.length && absent.length ? repositoriesInAbsentWorkspaces(repositories, absent) : [];
}
