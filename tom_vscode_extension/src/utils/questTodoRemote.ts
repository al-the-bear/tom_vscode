/**
 * The Quest Todos View on the remote (the idea remote_control, part-todos): what its remote page may send, where its
 * VS Code-only messages lead, how it starts, and the confirmation for a todo a run works on. The handler
 * (handlers/questTodoPanel-handler.ts) registers the page with these and serves it on a todo page session.
 *
 * Pure: no `fs`, no `vscode`.
 */

import { machineUrl } from './remoteNav';
import { todoIdPatternMatches, type QueueItemForMarks } from './todoQueueMarks';
import type { PageConfirmRequest } from './pageHost';

/** The panel id of the remote page. */
export const QUEST_TODO_REMOTE_PANEL = 'questTodoPanel';

/** The page messages the remote serves; every other `qt…` type answers "not available on the remote". */
export const QUEST_TODO_REMOTE_MESSAGES: readonly string[] = [
    'qtInitConfig', 'qtGetQuests', 'qtGetFiles', 'qtGetTodos', 'qtGetTodo', 'qtGetState', 'qtSaveState',
    'qtGetPendingSelect', 'qtConsumePendingSelect', 'qtGetScope', 'qtSetScope', 'qtGetAllTags', 'qtGetRuns',
    'qtRenderMarkdown', 'qtSetQueueToggle', 'qtCompleteTodo', 'qtCancelTodo', 'qtReopenSelectedTodo',
    'qtWriteDecision', 'qtReleaseDecisions', 'qtSkipDecisions', 'qtQueueAsTodoItem', 'qtQueueTodoGroup',
    // The one way to create a todo on the phone (rmcfollow4): into a group the queue walks, or a group todo.
    'qtAddIntoRunningGroup',
    // A group's members: Sort by priority, Move to top (also after the blocking members), Remove completed (rmcfollow22).
    'qtGroupMemberOrder',
    // The agent answer in the page's overlay (the Q&A page has no view of a trail answer; its editor mode is the desk's).
    'qtShowAgentAnswer',
    // Check now beside a `blocked_until` condition (verblock1): the versions fetched fresh, what is met released.
    'qtCheckVersionBlocks',
];

/** The page's first message, sent again after a reconnect: it answers the whole list. */
export const QUEST_TODO_REMOTE_READY_TYPES: readonly string[] = ['qtGetQuests'];

/** What {@link questTodoNavigateUrl} needs: a path made workspace-relative, undefined when it is outside. */
export interface QuestTodoNavigateDeps {
    relativeOf(file: string): string | undefined;
}

/** The message types that open something in VS Code, mapped by {@link questTodoNavigateUrl}. */
export const QUEST_TODO_NAVIGATE_TYPES: readonly string[] = ['qtOpenInEditor', 'qtOpenYaml', 'qtOpenTodoLink', 'qtShowAgentAnswer'];

/**
 * Where a VS Code-only message of the page leads on the remote: a Markdown file to the remote MD Browser page, a todo
 * of another quest to this page on that quest; undefined is "only at the desk", null hands the message to the session
 * (the agent answer in the page's overlay).
 */
export function questTodoNavigateUrl(message: Record<string, unknown>, deps: QuestTodoNavigateDeps): string | undefined | null {
    const str = (v: unknown): string => (typeof v === 'string' ? v.trim() : '');
    switch (message.type) {
        case 'qtOpenInEditor': {
            const file = str(message.path) ? deps.relativeOf(str(message.path)) : undefined;
            return file && /\.md$/i.test(file) ? machineUrl('markdownBrowser', { file }) : undefined;
        }
        case 'qtOpenYaml':
            // A todo file is YAML: there is no remote page for it.
            return undefined;
        case 'qtOpenTodoLink': {
            const todo = str(message.todoId);
            return todo ? machineUrl(QUEST_TODO_REMOTE_PANEL, { quest: str(message.questId) || undefined, todo }) : undefined;
        }
        case 'qtShowAgentAnswer':
            return message.mode === 'editor' ? undefined : null;
        default:
            return undefined;
    }
}

/** How the remote page starts, from its URL (`?quest=`, `?todo=`) and the window's quest. */
export interface QuestTodoRemoteStart {
    questId?: string;
    select?: string;
}

/** The start of a remote page: `?quest=` wins over the window's quest; `?todo=` (an id, or `<quest>/<id>`) is opened. */
export function questTodoRemoteStart(params: Readonly<Record<string, string>>, windowQuest: string | undefined): QuestTodoRemoteStart {
    let quest = (params.quest ?? '').trim();
    let todo = (params.todo ?? '').trim();
    const slash = todo.indexOf('/');
    if (slash > 0) {
        quest = quest || todo.slice(0, slash);
        todo = todo.slice(slash + 1);
    }
    const q = quest || (windowQuest && windowQuest !== 'default' ? windowQuest : '');
    return { ...(q ? { questId: q } : {}), ...(todo ? { select: todo } : {}) };
}

/** The view config of the remote page (`qtViewConfig`). */
export function questTodoRemoteViewConfig(start: QuestTodoRemoteStart): Record<string, unknown> {
    return { mode: 'default', remote: true, scopeInstance: 'remote', ...start };
}

/** What this module reads of a todo for the run working on it. */
export interface TodoForRun {
    id: string;
    status?: string;
    processes?: ReadonlyArray<{ run?: string }>;
}

/**
 * The run working on an in-progress todo: the lane of its process, else the run of a queue item sending it; undefined
 * when neither says (a chat send, another machine).
 */
export function runWorkingOnTodo(todo: TodoForRun, items: readonly QueueItemForMarks[]): string | undefined {
    const lane = (todo.processes ?? []).map((p) => p?.run).find((r): r is string => typeof r === 'string' && !!r);
    if (lane) { return lane; }
    const sending = items.find((i) => i.status === 'sending' && typeof i.todoIdPattern === 'string' && todoIdPatternMatches(i.todoIdPattern, todo));
    return sending ? (sending.run || 'default') : undefined;
}

/** The confirmation before completing or cancelling a todo a run works on (Decisions DP-part-todos-2). */
export function inProgressStatusConfirm(todoId: string, run: string | undefined, what: string, confirmLabel: string): PageConfirmRequest {
    const who = run ? `run ${run} works on it` : 'a run works on it';
    return {
        title: `${todoId} is in progress: ${who}. Mark it ${what}?`,
        text: `The running turn is not stopped: it goes on and may still write the todo.`,
        confirmLabel,
    };
}
