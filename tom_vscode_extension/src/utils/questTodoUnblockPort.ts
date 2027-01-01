/**
 * The live quest-todo store as a {@link TodoUnblockPort}: the todos of a
 * quest's live files with their block conditions (`blocked_by` and
 * `blocked_until`), and a status write supplied by the caller (the queue
 * passes its claim's write).
 *
 * A `blocked_until` condition is judged from the versions the version check
 * knows (verblock1); one not known yet asks the version check for a round.
 *
 * questTodoManager is loaded lazily, as elsewhere in the queue, so the
 * manager stays out of the queue's import graph.
 */

import type { BlockableTodo, TodoUnblockPort } from './queueStep3Utils';
import { blockedUntilVerdict, knownVersion, questStatusIndex, requestVersionCheck } from './todoBlockingCascade';
import { todoQuestsRoot } from './todoFileWrites';
import { WsPaths } from './workspacePaths';

export function questTodoUnblockPort(writeStatus: TodoUnblockPort['writeStatus']): TodoUnblockPort {
    return {
        readTodos(questId: string): BlockableTodo[] {
            try {
                // eslint-disable-next-line @typescript-eslint/no-require-imports
                const { readAllTodos } = require('../managers/questTodoManager') as typeof import('../managers/questTodoManager');
                return readAllTodos(questId).map((t) => ({
                    id: t.id,
                    status: t.status,
                    // A GROUP item's walk releases the blocked members of its group (vscimpb127).
                    ...(t.comprisedOf?.length ? { comprisedOf: [...t.comprisedOf] } : {}),
                    ...(t.blockedBy?.length ? { blockedBy: [...t.blockedBy] } : {}),
                    ...(t.blockedUntil?.length ? { blockedUntil: [...t.blockedUntil] } : {}),
                }));
            } catch {
                return [];
            }
        },
        writeStatus,
        archivedStatus(questId: string, todoId: string): string | undefined {
            // The writers' quests folder, else the workspace's (nothing was written yet in this window).
            const root = todoQuestsRoot() ?? WsPaths.ai('quests');
            return root ? questStatusIndex(root).statusOf(questId, todoId) : undefined;
        },
        untilVerdict(condition: string) {
            const verdict = blockedUntilVerdict(condition, knownVersion);
            if (verdict === 'unknown') { requestVersionCheck(); }
            return verdict;
        },
    };
}
