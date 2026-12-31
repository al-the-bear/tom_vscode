/**
 * The live wiring of the `on_done` runner (services/todoOnDoneRunner.ts),
 * installed at activation: the todo files through questTodoManager, this
 * window's prompt queue for its own quest, the quest inbox for another, and
 * the completion hook of the todo writer — which leaves a completion to the
 * queue while a walk holds the todo's claim.
 */

/* eslint-disable @typescript-eslint/naming-convention -- the todo schema's YAML keys */
import { installTodoProcessRetire } from '../services/todoProcessRetire';
import * as os from 'os';

import * as questTodo from '../managers/questTodoManager';
import { PromptQueueManager } from '../managers/promptQueueManager';
import { ProcessStateStore } from '../managers/processStateStore';
import { liveQuestSendAccess } from '../tools/chat-enhancement-tools';
import { postInboxItem } from '../tools/send-to-quest-tools';
import { liveAgentMessages } from '../tools/agentMessagesLive';
import { liveRouteEvent } from '../services/todoResolverLive';
import { logQueue } from '../utils/queueLogger';
import { todayLocalDate } from '../utils/todoDates';
import { loadSendToChatConfig } from '../utils/sendToChatConfig';
import { WsPaths } from '../utils/workspacePaths';
import { currentProcessRun } from '../services/processRunContext';
import { currentQueueItemId } from '../services/userWaits';
import { deferTodoOnDone, runTodoOnDone, setTodoOnDonePorts } from '../services/todoOnDoneRunner';
import { raiseTodoEvents, setTodoEventPorts } from '../services/todoEventRunner';
import { unblockedStatus } from '../utils/todoOnDoneRun';
import type { OnDoneTarget } from '../utils/todoOnDoneRun';

function where(sourceFile: string | undefined): OnDoneTarget['where'] {
    const first = (sourceFile ?? '').split('.')[0];
    return first.endsWith('-deleted') ? 'deleted' : first.endsWith('-archived') ? 'archived' : 'live';
}

/** Install the runner's ports and the todo writer's completion hook. */
export function installTodoOnDone(): void {
    setTodoOnDonePorts({
        windowQuest: () => {
            const q = WsPaths.getWorkspaceQuestId();
            return q && q !== 'default' ? q : undefined;
        },
        findTodo: (quest, id) => {
            if (!questTodo.questExists(quest)) { return undefined; }
            // A live todo wins over a stub of the same id in a sibling.
            // Read only: the shared list, no clone of the archives (todolookup1); the decisions handed on are copied.
            const all = questTodo.readAllTodos(quest, questTodo.ALL_TODO_FILES).filter((t) => t.id === id);
            const t = all.find((x) => where(x.sourceFile) === 'live') ?? all[0];
            if (!t) { return undefined; }
            return {
                status: t.status, decisions: t.decisions?.map((d) => d.toJson()), title: t.title, where: where(t.sourceFile),
                group: t.status === 'group' || (t.comprisedOf ?? []).length > 0,
            };
        },
        notifyTemplate: () => loadSendToChatConfig()?.todoPanel?.doneNotificationTemplate?.trim() || undefined,
        writeTarget: (quest, id, status) => {
            questTodo.updateTodo(quest, id, { status });
        },
        appendNotes: (quest, id, lines) => {
            const t = questTodo.findTodoById(quest, id);
            const old = (t?.notes ?? '').replace(/\s+$/, '');
            questTodo.updateTodo(quest, id, { notes: old ? `${old}\n${lines.join('\n')}` : lines.join('\n') });
        },
        enqueueLocal: async (send) => {
            // Next in its run, between the iterations of a loop that is sending.
            await PromptQueueManager.instance.enqueueNext({
                // An automatic source: staged while the workspace is silenced (vscimpb187).
                automatic: true,
                originalText: send.text,
                run: send.run,
                runIsExplicit: true,
                ...(send.session ? { session: send.session } : {}),
            });
        },
        postToQuest: (send, from) => {
            const me = liveQuestSendAccess.sender();
            postInboxItem(liveQuestSendAccess, send.quest, {
                text: send.text,
                ...(send.run && send.run !== 'default' ? { run: send.run } : {}),
                ...(send.session ? { session: send.session } : {}),
                position: 'next',
                from: { quest: from.quest, run: from.run, windowId: me.windowId, host: me.host || os.hostname(), sentAt: new Date().toISOString() },
            });
        },
        log: (line) => logQueue(line),
        today: () => todayLocalDate(),
    });
    installTodoEvents();
    questTodo.setTodoCompletionHook((questId, todo) => {
        let queue: PromptQueueManager | undefined;
        try { queue = PromptQueueManager.instance; } catch { queue = undefined; }
        if (queue?.holdsTodoClaim(questId, todo.id)) {
            // A walk runs it: carried out where the queue settles the claim, after its answer is on the todo.
            deferTodoOnDone(questId, todo.id);
            return;
        }
        const run = currentProcessRun()?.run ?? ProcessStateStore.instance?.currentRun ?? 'default';
        // The queue item or chat send whose turn completed it: who queued it gets the done notification (vscimpb146).
        const itemId = currentQueueItemId();
        const queuedBy = itemId ? queue?.queuedByOf(itemId) : undefined;
        // The on_done runner reads the file form (utils/todoOnDoneRun.ts).
        void runTodoOnDone(questId, { ...questTodo.todoJsonOf(todo), id: todo.id, sourceFile: todo.sourceFile }, run, queuedBy ? { queuedBy } : {});
    });
}

/** The todo events' ports (services/todoEventRunner.ts) and the writer's event hook: every update raises them. */
function installTodoEvents(): void {
    const windowQuest = (): string | undefined => {
        const q = WsPaths.getWorkspaceQuestId();
        return q && q !== 'default' ? q : undefined;
    };
    setTodoEventPorts({
        currentRun: () => currentProcessRun()?.run ?? ProcessStateStore.instance?.currentRun ?? 'default',
        unblock: (quest, id) => {
            const t = questTodo.findTodoById(quest, id);
            if (!t || !['blocked', 'not-started', 'decision-needed', 'group'].includes(t.status)) { return; }
            const next = unblockedStatus({ status: t.status, decisions: t.decisions, where: 'live', group: t.status === 'group' || (t.comprisedOf ?? []).length > 0 });
            if (next !== t.status) { questTodo.updateTodo(quest, id, { status: next }); }
        },
        send: async (quest, run, text) => {
            if (quest === windowQuest()) {
                await PromptQueueManager.instance.enqueueNext({ automatic: true, originalText: text, run, runIsExplicit: true });
                return;
            }
            const me = liveQuestSendAccess.sender();
            postInboxItem(liveQuestSendAccess, quest, {
                text, ...(run && run !== 'default' ? { run } : {}), position: 'next',
                from: { quest: windowQuest() ?? 'default', run: 'default', windowId: me.windowId, host: me.host || os.hostname(), sentAt: new Date().toISOString() },
            });
        },
        // The release routing (release_cycles 02b_rcy6): the release's release_master, else the quest master. The
        // user notification of a failure is emitted by the todo writer itself (userTodoDraft: `failed`).
        route: (quest, id) => liveRouteEvent(quest, id),
        sendEvent: async (target, text, data) => {
            const messages = liveAgentMessages();
            if (!messages) { throw new Error('the agent messages are not running in this window'); }
            await messages.delivery.sendEvent({ quest: target.quest, run: target.run }, text, { data, ...(target.release ? { release: target.release } : {}) });
        },
        log: (line) => logQueue(line),
    });
    // The events read the file form (utils/todoEvents.ts).
    questTodo.setTodoEventHook((quest, before, after) => { raiseTodoEvents(quest, questTodo.todoFileFormOf(before), questTodo.todoFileFormOf(after)); });
    // A todo archived or deleted with a process in progress: the process is ended (02b_rcy1d).
    installTodoProcessRetire();
}
