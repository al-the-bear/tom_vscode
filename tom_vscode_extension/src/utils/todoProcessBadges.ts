/**
 * Which rows of a todo list get their todo-process badge (02b_rcy3za): the position text and light of each process a
 * todo carries, drawn by the todo panel (`qtProcessBadges`), a click opening the PROCESS view pinned to it.
 *
 * These are the window quest's live badges (its processes run in this window's queue). A list of that quest gets them on
 * every row; a scoped list of several quests (`__all_quests__`: the QUEST TODOS views, a panel with a scope) gets them
 * on the rows of that quest, read from the row's `<quest>/<file>` source. Another quest's rows get theirs from
 * utils/foreignProcessBadges.ts (its runs' states in its window state file; a `quest` on the badge, no Open process
 * here). vscode-free.
 */

/** One todo process's badge, as the todo panel draws it. */
export interface ProcessBadge {
    process: string;
    owner: string;
    text: string;
    light: string;
    detail: string;
    /** Another quest's process (utils/foreignProcessBadges.ts): its light is that quest's window's; no Open process here. */
    quest?: string;
}

/** The id of a scoped list of several quests. */
export const ALL_QUESTS_LIST = '__all_quests__';

/** Whether a list posted under `listQuestId` can carry the badges of `windowQuest` at all. */
export function listGetsProcessBadges(listQuestId: string, windowQuest: string): boolean {
    return !!windowQuest && (listQuestId === windowQuest || listQuestId === ALL_QUESTS_LIST);
}

/** The badges of `row` in a list posted under `listQuestId`; undefined when it gets none. */
export function rowProcessBadges(
    listQuestId: string,
    windowQuest: string,
    row: { id: string; sourceFile?: string },
    badges: ReadonlyMap<string, ProcessBadge[]>,
): ProcessBadge[] | undefined {
    if (!listGetsProcessBadges(listQuestId, windowQuest)) { return undefined; }
    if (listQuestId === ALL_QUESTS_LIST) {
        const slash = (row.sourceFile ?? '').indexOf('/');
        if (slash <= 0 || row.sourceFile!.slice(0, slash) !== windowQuest) { return undefined; }
    }
    return badges.get(row.id);
}
