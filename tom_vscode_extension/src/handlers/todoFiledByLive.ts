/**
 * The context a todo filed now is attributed to (`filed_by`, managers/
 * questTodoManager.ts `currentTodoFiledBy`): the window's quest, the session,
 * the process run and the queue item the calling tool call belongs to — its
 * id (`item`), its claimed todo and, for an item another quest sent, the sender.
 *
 * Every value comes from the calling send's own context (qr5): the session
 * from its tool trail, the queue item and run from the `AsyncLocalStorage`
 * contexts the queue stage runs in — which the Agent SDK's tool handlers are
 * bound to (handlers/agent-sdk-transport.ts `bindToCallContext`) — never from
 * another session running at the same time.
 */

import { PromptQueueManager, type QueuedPrompt } from '../managers/promptQueueManager';
import type { FiledByContext } from '../utils/todoOnDone';
import { currentProcessRun } from '../services/processRunContext';
import { currentQueueItemId } from '../services/userWaits';
import { callerSession } from '../tools/session-param';
import { WsPaths } from '../utils/workspacePaths';

/** A process item's todo (`<quest>/<id>` or an id of the window's quest) as a claim. */
function processClaim(todo: string, quest: string | undefined): { quest: string; id: string } | undefined {
    const slash = todo.indexOf('/');
    if (slash > 0) { return { quest: todo.slice(0, slash), id: todo.slice(slash + 1) }; }
    return quest ? { quest, id: todo } : undefined;
}

/** The calling tool call's `filed_by` context; `lookup` finds a queue item by id (default: the live queue). */
export function liveTodoFiledByContext(
    lookup: (id: string) => Pick<QueuedPrompt, 'run' | 'todoClaim' | 'from' | 'process'> | undefined = (id) => PromptQueueManager.instance.getById(id),
): FiledByContext {
    const quest = WsPaths.getWorkspaceQuestId();
    const itemId = currentQueueItemId();
    const item = itemId ? lookup(itemId) : undefined;
    return {
        windowQuest: quest === 'default' ? undefined : quest,
        session: callerSession(),
        run: currentProcessRun()?.run ?? item?.run,
        // A walk's claimed todo; a process item's own todo (04_cex5: what its prompts filed shows under it).
        claim: item?.todoClaim ? { quest: item.todoClaim.questId, id: item.todoClaim.todoId }
            : item?.process ? processClaim(item.process.todo, quest) : undefined,
        sender: item?.from ? { quest: item.from.quest, run: item.from.run } : undefined,
        // The queue item whose turn files it (09_cex9; a chat send runs as its chat item): a resend lists what it filed.
        ...(itemId ? { item: itemId } : {}),
    };
}
