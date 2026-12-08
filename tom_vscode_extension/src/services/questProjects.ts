/**
 * The projects of a quest: the project listing of the workspace folder the quest is bound to (DP-2001: the folder
 * recorded in its `config/extension_config.<quest>.yaml`, relative to the Tom root), else of the window's workspace
 * folder — the root's own listing with its nested buildkit workspaces merged in, as tomAi_listProjects answers it,
 * from the cache every window shares (services/workspaceProjects.ts). What the todo tools check `scope.projects`
 * against and what the todo panel's project picker offers.
 *
 * vscode-free.
 */

import * as path from 'path';
import { readRecordedWorkspaceFolder } from '../utils/workspaceRegistry';
import { listWorkspaceTreeProjects, type ProjectListing, type WorkspaceProject } from './workspaceProjects';

/** Where a quest's listing root is found. */
export interface QuestListingContext {
    /** The Tom root (`.tom/tom_root.yaml`); recorded folders are relative to it. */
    tomRoot?: string;
    /** The window's workspace folder: the root when the quest records none. */
    windowFolder?: string;
    /** `_ai/quests/`. */
    questsRoot?: string;
}

/** The folder whose listing holds [questId]'s projects; undefined without a recorded folder and a window folder. */
export function questListingRoot(questId: string, ctx: QuestListingContext): string | undefined {
    const recorded = ctx.questsRoot && questId ? readRecordedWorkspaceFolder(ctx.questsRoot, questId) : undefined;
    if (recorded && (ctx.tomRoot || path.isAbsolute(recorded))) { return path.resolve(ctx.tomRoot ?? '/', recorded); }
    return ctx.windowFolder;
}

/**
 * [questId]'s projects and the root they were listed in; undefined when there is no root or no listing. [list] lists
 * a root (default: the root with its nested workspaces; the tools pass tomAi_listProjects' own, which also leaves out
 * the `unmanaged:` clones).
 */
export async function questProjects(
    questId: string,
    ctx: QuestListingContext,
    list: (root: string) => Promise<ProjectListing> = (root) => listWorkspaceTreeProjects(root),
): Promise<{ root: string; projects: WorkspaceProject[] } | undefined> {
    const root = questListingRoot(questId, ctx);
    if (!root) { return undefined; }
    const listing = await list(root);
    return listing.ok ? { root, projects: listing.projects } : undefined;
}
