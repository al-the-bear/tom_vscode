/**
 * Tom Scripting API Bridge Handler
 *
 * Handles bridge requests from Dart scripts for:
 * - todo.* - TODO CRUD operations
 * - queue.* - Prompt queue operations  
 * - timed.* - Timed request operations
 * - doc.* - Document access operations
 * - workspace.* - Workspace/project/quest operations
 */

import { listLevelFiles, resolveInFiles } from '../utils/guidelineFolders';
import { layoutWorkspaceFolder } from '../utils/workspaceLayout';
import * as vscode from 'vscode';
import * as fs from 'fs';
import * as path from 'path';
import { WsPaths } from '../utils/workspacePaths';
import { NO_QUEST_PROMPTS_MESSAGE, activeQuestPromptFolder } from '../utils/questPrompts';
import * as questTodo from '../managers/questTodoManager.js';
import { SessionTodoStore } from '../managers/sessionTodoStore.js';
import { PromptQueueManager } from '../managers/promptQueueManager';
import { TimerEngine, TimedRequest } from '../managers/timerEngine';
import { ChatVariablesStore } from '../managers/chatVariablesStore.js';
import { listedProjects, scriptingProjectInfo, scriptingProjectType } from '../services/workspaceProjects';
import { findHostTrailTurn, hostTrailFile, newestHostTrailTurns, type HostTrailTurn } from '../services/hostTrailTurns';
import { hostSlugOf } from '../utils/hostSlug';

// ============================================================================
// Singleton Manager
// ============================================================================

let _instance: TomScriptingBridgeHandler | undefined;

export function initTomScriptingBridgeHandler(): void {
    _instance = new TomScriptingBridgeHandler();
}

export function getTomScriptingBridgeHandler(): TomScriptingBridgeHandler | undefined {
    return _instance;
}

// ============================================================================
// Handler Class
// ============================================================================

/**
 * The answer of a todo delete: `{success: true, movedTo}` with the sibling file
 * it went to, or `{success: false, error}` naming why nothing moved.
 */
function deleteResult(result: questTodo.TodoMoveResult, todoId: string): { success: boolean; movedTo?: string; error?: string } {
    if (result.moved.length > 0) {
        return { success: true, movedTo: result.targetFile };
    }
    const reason = result.error ?? result.skipped.find((sk) => sk.id === todoId)?.reason ?? 'not found';
    return { success: false, error: `${todoId}: ${reason}` };
}

/**
 * `_ai/notes/` and the `_ai/clarifications…` folders are gone from the `_ai` format (al_the_bear ai_format_migration AC-17,
 * AC-18): the scripting API's calls on them are refused with where their content lives now.
 */
const REMOVED_AI_FOLDER_MESSAGE = (folder: string): string =>
    `_ai/${folder} is no longer part of the workspace: notes are the quest's (_ai/quests/<quest>/notes/, QUEST NOTES) ` +
    'or the workspace notes (_ai/workspaces/<workspace>.notes.md, WORKSPACE NOTES); a document belongs in its quest folder (doc.listQuestDocsVce).';

/** The `_ai` folders a script may no longer name (`doc.listVce`), each with where its content went. */
const REMOVED_DOC_FOLDERS: Readonly<Record<string, string>> = {
    // eslint-disable-next-line @typescript-eslint/naming-convention -- folder names
    bot_conversations: '_ai/bot_conversations is no longer part of the workspace: the bot conversation logs were machine-local and were removed with the _ai cleanup.',
    // eslint-disable-next-line @typescript-eslint/naming-convention -- folder names
    send_to_chat: '_ai/send_to_chat is no longer part of the workspace: nothing writes it; send a prompt with TomChatApi.sendToChat (chat.sendToChatVce).',
};

/** The default number of turns `doc.listTrailVce` answers (a turn holds the whole prompt and answer). */
const DEFAULT_TRAIL_LIMIT = 20;

/**
 * The trail wire contract (`doc.listTrailVce`, `doc.getTrailEntryVce`,
 * `doc.findTrailByRequestIdVce`, read by tom_vscode_scripting_api's
 * TomDocumentApi): the turns of the quest's host trail
 * `_ai/quests/<quest>/history/trail.<host>.md` (services/hostTrailTurns.ts). A turn
 * is `{id, questId, file, time, host, session, profile, model, prompt,
 * answer}`, `id` the request id it was sent with. The list answers this host's
 * turns, newest first, after `since`, at most `limit` (default 20), with
 * `totalCount` (every turn after `since`), `questId` and `host`; the lookups
 * answer the turn with that id from any host's trail of the quest, or `null`.
 * `questId` defaults to the window's quest; without one the call is refused.
 */
function trailEntryWire(turn: HostTrailTurn, questId: string, file: string): Record<string, string> {
    return { id: turn.id, questId, file, time: turn.time, host: turn.host, session: turn.session, profile: turn.profile, model: turn.model, prompt: turn.prompt, answer: turn.answer };
}

/**
 * The todo wire contract (`todo.*Vce`, read by tom_vscode_scripting_api's
 * TomTodoApi):
 *
 * - `get{Quest,Workspace,Session}Vce` answer the todo, or `null` when there is
 *   none; never an error for a missing todo.
 * - `file` names one todo file: for a quest a bare name in the quest folder (or
 *   absolute, or relative to the workspace root when it holds a `/`), for the
 *   workspace a path relative to the workspace root (as
 *   `listWorkspaceFilesVce` answers it) or absolute. With `file` only that
 *   file is read or written.
 * - `delete{Quest,Workspace,Session}Vce` move the todo to its file's
 *   `-deleted` sibling (`-archived` when completed) and answer
 *   `{success, movedTo}` or `{success: false, error}`.
 * - `update*Vce` of a todo that does not exist throws `Todo not found: <id>`.
 * - Session todos: `createSessionVce` takes `status: done | pending`;
 *   `updateSessionVce` updates title, details, priority, status and tags, and
 *   leaves a field it is not given as it is.
 */
export class TomScriptingBridgeHandler {
    /**
     * Handle bridge requests from Dart scripts.
     * Routes to appropriate handler based on method prefix.
     */
    async handleBridgeRequest(method: string, params: any): Promise<any> {
        if (method.startsWith('todo.')) {
            return this.handleTodoRequest(method, params);
        }
        if (method.startsWith('queue.')) {
            return this.handleQueueRequest(method, params);
        }
        if (method.startsWith('timed.')) {
            return this.handleTimedRequest(method, params);
        }
        if (method.startsWith('doc.')) {
            return this.handleDocRequest(method, params);
        }
        if (method.startsWith('workspace.')) {
            return this.handleWorkspaceRequest(method, params);
        }
        throw new Error(`Unknown Tom scripting method: ${method}`);
    }

    // ========================================================================
    // TODO Handlers
    // ========================================================================

    private async handleTodoRequest(method: string, params: any): Promise<any> {
        switch (method) {
            // Quest TODO operations
            case 'todo.listFilesVce':
                return this.todoListFiles(params.questId);
            case 'todo.listQuestVce':
                return this.todoListQuest(params.questId, params.file);
            case 'todo.getQuestVce':
                return this.todoGetQuest(params.questId, params.todoId, params.file);
            case 'todo.createQuestVce':
                return this.todoCreateQuest(params.questId, params.todo, params.file);
            case 'todo.updateQuestVce':
                return this.todoUpdateQuest(params.questId, params.todo, params.file);
            case 'todo.deleteQuestVce':
                return this.todoDeleteQuest(params.questId, params.todoId, params.file);

            // Workspace TODO operations
            case 'todo.listWorkspaceFilesVce':
                return this.todoListWorkspaceFiles();
            case 'todo.listWorkspaceVce':
                return this.todoListWorkspace(params.file);
            case 'todo.getWorkspaceVce':
                return this.todoGetWorkspace(params.todoId, params.file);
            case 'todo.createWorkspaceVce':
                return this.todoCreateWorkspace(params.todo, params.file);
            case 'todo.updateWorkspaceVce':
                return this.todoUpdateWorkspace(params.todo, params.file);
            case 'todo.deleteWorkspaceVce':
                return this.todoDeleteWorkspace(params.todoId, params.file);

            // Session TODO operations
            case 'todo.listSessionVce':
                return this.todoListSession();
            case 'todo.getSessionVce':
                return this.todoGetSession(params.todoId);
            case 'todo.createSessionVce':
                return this.todoCreateSession(params.todo);
            case 'todo.updateSessionVce':
                return this.todoUpdateSession(params.todo);
            case 'todo.deleteSessionVce':
                return this.todoDeleteSession(params.todoId);

            // Combined query
            case 'todo.listAllVce':
                return this.todoListAll(params);

            default:
                throw new Error(`Unknown todo method: ${method}`);
        }
    }

    private async todoListFiles(questId: string): Promise<any> {
        // Enumeration primitive — scripts get the full picture, including the
        // archive/delete siblings; the aggregating reads stay live-only.
        const files = questTodo.listTodoFiles(questId, questTodo.ALL_TODO_FILES);
        return { files, questId };
    }

    private async todoListQuest(questId: string, file?: string): Promise<any> {
        if (file) {
            const todos = questTodo.readTodoFile(questTodo.questTodoFilePath(questId, file)).map(questTodo.todoFileFormOf);
            return { todos, questId, file };
        }
        const todos = questTodo.readAllTodos(questId).map(questTodo.todoFileFormOf);
        return { todos, questId };
    }

    /** The todo, or `null` when there is none (see the wire contract in the class doc). */
    private async todoGetQuest(questId: string, todoId: string, file?: string): Promise<any> {
        const todos = file
            ? questTodo.readTodoFile(questTodo.questTodoFilePath(questId, file)).map(questTodo.todoFileFormOf)
            : questTodo.readAllTodos(questId).map(questTodo.todoFileFormOf);
        return todos.find((t: any) => t.id === todoId) ?? null;
    }

    private async todoCreateQuest(questId: string, todo: any, file?: string): Promise<any> {
        return questTodo.todoFileFormOf(questTodo.createTodoFromJsonInFile(questTodo.questTodoFilePath(questId, file), todo, { quest: questId }));
    }

    private async todoUpdateQuest(questId: string, todo: any, file?: string): Promise<any> {
        const updated = questTodo.updateTodoFromJsonInFile(questTodo.questTodoFilePath(questId, file), todo.id, todo);
        if (!updated) {
            throw new Error(`Todo not found: ${todo.id}`);
        }
        return questTodo.todoFileFormOf(updated);
    }

    /**
     * Recoverable, like the todo panel and the todo tools: the todo moves to
     * its file's `-deleted` sibling (`-archived` when completed). Without a
     * `file` the quest file holding the todo is used.
     */
    private async todoDeleteQuest(questId: string, todoId: string, file?: string): Promise<any> {
        const filePath = file
            ? questTodo.questTodoFilePath(questId, file)
            : questTodo.questTodoSourcePath(questId, todoId);
        if (!filePath) {
            return { success: false, error: `Todo not found in quest ${questId}: ${todoId}` };
        }
        return deleteResult(questTodo.moveTodoToSiblingByStatus(filePath, todoId), todoId);
    }

    private async todoListWorkspaceFiles(): Promise<any> {
        const files = questTodo.listWorkspaceTodoFiles();
        return { files };
    }

    /** One file when `file` is given (nothing else is read), else every workspace todo file. */
    private async todoListWorkspace(file?: string): Promise<any> {
        if (file) {
            return { todos: questTodo.readTodoFile(questTodo.workspaceTodoFilePath(file)).map(questTodo.todoFileFormOf), file };
        }
        return { todos: questTodo.readWorkspaceTodos().map(questTodo.todoFileFormOf) };
    }

    /** The todo (in `file` when given), or `null` when there is none. */
    private async todoGetWorkspace(todoId: string, file?: string): Promise<any> {
        const todos = file
            ? questTodo.readTodoFile(questTodo.workspaceTodoFilePath(file)).map(questTodo.todoFileFormOf)
            : questTodo.readWorkspaceTodos().map(questTodo.todoFileFormOf);
        return todos.find((t: any) => t.id === todoId) ?? null;
    }

    private async todoCreateWorkspace(todo: any, file?: string): Promise<any> {
        return questTodo.todoFileFormOf(questTodo.createTodoFromJsonInFile(questTodo.workspaceTodoFilePath(file), todo, {}));
    }

    private async todoUpdateWorkspace(todo: any, file?: string): Promise<any> {
        const updated = questTodo.updateTodoFromJsonInFile(questTodo.workspaceTodoFilePath(file), todo.id, todo);
        if (!updated) {
            throw new Error(`Todo not found: ${todo.id}`);
        }
        return questTodo.todoFileFormOf(updated);
    }

    /** Recoverable, as {@link todoDeleteQuest}: the todo moves to its file's `-deleted` (or `-archived`) sibling. */
    private async todoDeleteWorkspace(todoId: string, file?: string): Promise<any> {
        return deleteResult(questTodo.moveTodoToSiblingByStatus(questTodo.workspaceTodoFilePath(file), todoId), todoId);
    }

    private async todoListSession(): Promise<any> {
        const store = SessionTodoStore.instance;
        const result = store.getAll();
        return { todos: result.todos, count: result.count, pendingCount: result.pendingCount };
    }

    /** The todo, or `null` when there is none. */
    private async todoGetSession(todoId: string): Promise<any> {
        return SessionTodoStore.instance.get(todoId) ?? null;
    }

    /** Status `done` creates the todo done; anything else pending. */
    private async todoCreateSession(todo: any): Promise<any> {
        return SessionTodoStore.instance.add(todo.title || todo.description, 'agent', {
            details: todo.details || todo.description,
            priority: todo.priority,
            tags: todo.tags,
            status: todo.status === 'done' ? 'done' : 'pending',
        });
    }

    /** Title, details, priority, status and tags; a field left out stays as it is. */
    private async todoUpdateSession(todo: any): Promise<any> {
        const updated = SessionTodoStore.instance.update(todo.id, {
            title: todo.title,
            details: todo.details,
            priority: todo.priority,
            status: todo.status === 'done' || todo.status === 'pending' ? todo.status : undefined,
            tags: Array.isArray(todo.tags) ? todo.tags.map(String) : undefined,
        });
        if (!updated) {
            throw new Error(`Session todo not found: ${todo.id}`);
        }
        return updated;
    }

    /** Recoverable, as the session-todo tool does it: to the session file's `-deleted` (or `-archived`) sibling. */
    private async todoDeleteSession(todoId: string): Promise<any> {
        return deleteResult(questTodo.moveTodoToSiblingByStatus(SessionTodoStore.instance.filePath, todoId), todoId);
    }

    private async todoListAll(params: any): Promise<any> {
        const todos: any[] = [];

        if (params.includeQuest) {
            const questId = params.questId || WsPaths.getWorkspaceQuestId();
            if (questId && questId !== 'default') {
                const questTodos = questTodo.readAllTodos(questId).map(questTodo.todoFileFormOf);
                todos.push(...questTodos.map((t: any) => ({ ...t, _scope: 'quest' })));
            }
        }

        if (params.includeWorkspace) {
            const wsTodos = questTodo.readWorkspaceTodos().map(questTodo.todoFileFormOf);
            todos.push(...wsTodos.map((t: any) => ({ ...t, _scope: 'workspace' })));
        }

        if (params.includeSession) {
            const store = SessionTodoStore.instance;
            const result = store.getAll();
            todos.push(...result.todos.map((t: any) => ({ ...t, _scope: 'session' })));
        }

        return { todos };
    }

    // ========================================================================
    // Queue Handlers
    // ========================================================================

    private async handleQueueRequest(method: string, params: any): Promise<any> {
        const qm = PromptQueueManager.instance;

        switch (method) {
            case 'queue.listVce': {
                const items = [...qm.items];
                const pending = items.filter(i => i.status !== 'sent');
                const sent = items.filter(i => i.status === 'sent');
                return {
                    items: params.includeSent ? items : pending,
                    totalCount: items.length,
                    pendingCount: pending.length,
                    sentCount: sent.length,
                };
            }

            case 'queue.getVce': {
                const item = qm.getById(params.itemId);
                return item || null;
            }

            case 'queue.addVce': {
                const item = await qm.enqueue({
                    originalText: params.promptText,
                    template: params.template || '(None)',
                    // Queued right after the item when it is done or fails for good (src/utils/doneNotification.ts).
                    ...(typeof params.doneNotificationPrompt === 'string' && params.doneNotificationPrompt.trim()
                        ? { doneNotificationPrompt: params.doneNotificationPrompt } : {}),
                });
                return item;
            }

            case 'queue.removeVce': {
                qm.remove(params.itemId);
                return { success: true };
            }

            case 'queue.clearPendingVce': {
                const items = [...qm.items].filter(i => i.status !== 'sent');
                let count = 0;
                for (const item of items) {
                    qm.remove(item.id);
                    count++;
                }
                return { removedCount: count };
            }

            case 'queue.clearSentVce': {
                const items = [...qm.items].filter(i => i.status === 'sent');
                let count = 0;
                for (const item of items) {
                    qm.remove(item.id);
                    count++;
                }
                return { removedCount: count };
            }

            case 'queue.updateStatusVce': {
                qm.setStatus(params.itemId, params.status);
                const item = qm.getById(params.itemId);
                return item || null;
            }

            case 'queue.updateTextVce': {
                await qm.updateText(params.itemId, params.text);
                const item = qm.getById(params.itemId);
                return item || null;
            }

            case 'queue.moveToVce': {
                // moveTo is not directly supported - use move('up'/'down') multiple times
                // For now, just return the current position
                return { success: false, reason: 'moveTo not supported, use moveUp/moveDown' };
            }

            case 'queue.moveUpVce': {
                qm.move(params.itemId, 'up');
                return { success: true };
            }

            case 'queue.moveDownVce': {
                qm.move(params.itemId, 'down');
                return { success: true };
            }

            case 'queue.addFollowUpVce': {
                const followUp = qm.addFollowUpPrompt(params.itemId, {
                    originalText: params.promptText,
                    template: params.template,
                });
                return followUp;
            }

            case 'queue.removeFollowUpVce': {
                const success = qm.removeFollowUpPrompt(params.itemId, params.followUpId);
                return { success };
            }

            case 'queue.updateFollowUpVce': {
                const success = qm.updateFollowUpPrompt(params.itemId, params.followUpId, {
                    originalText: params.text,
                    template: params.template,
                });
                return { success };
            }

            case 'queue.sendNextVce': {
                // Send the first pending item
                const pending = [...qm.items].find(i => i.status === 'pending' || i.status === 'staged');
                if (pending) {
                    await qm.sendNow(pending.id);
                    return { sent: true, itemId: pending.id };
                }
                return { sent: false };
            }

            case 'queue.pauseVce': {
                // Pause/resume is not a built-in feature of PromptQueueManager
                // Could be implemented via a separate flag
                return { success: false, reason: 'pause not implemented' };
            }

            case 'queue.resumeVce': {
                return { success: false, reason: 'resume not implemented' };
            }

            case 'queue.isPausedVce': {
                return { paused: false };
            }

            default:
                throw new Error(`Unknown queue method: ${method}`);
        }
    }

    // ========================================================================
    // Timed Request Handlers
    // ========================================================================

    private async handleTimedRequest(method: string, params: any): Promise<any> {
        const te = TimerEngine.instance;

        switch (method) {
            case 'timed.listVce': {
                const entries = [...te.entries];
                const active = entries.filter(e => e.enabled && e.status === 'active');
                const paused = entries.filter(e => !e.enabled || e.status === 'paused');
                return {
                    entries,
                    totalCount: entries.length,
                    activeCount: active.length,
                    pausedCount: paused.length,
                    timerActivated: te.timerActivated,
                };
            }

            case 'timed.getVce': {
                const entry = te.getEntry(params.entryId);
                return entry || null;
            }

            case 'timed.createVce': {
                const entry = te.addEntry({
                    enabled: true,
                    template: params.template || '(None)',
                    originalText: params.promptText,
                    scheduleMode: params.scheduleMode || 'interval',
                    intervalMinutes: params.intervalMinutes,
                    scheduledTimes: params.scheduledTimes,
                });
                return entry;
            }

            case 'timed.updateVce': {
                const updates: Partial<TimedRequest> = {};
                if (params.promptText !== undefined) { updates.originalText = params.promptText; }
                if (params.template !== undefined) { updates.template = params.template; }
                if (params.scheduleMode !== undefined) { updates.scheduleMode = params.scheduleMode; }
                if (params.intervalMinutes !== undefined) { updates.intervalMinutes = params.intervalMinutes; }
                if (params.scheduledTimes !== undefined) { updates.scheduledTimes = params.scheduledTimes; }
                if (params.enabled !== undefined) { updates.enabled = params.enabled; }
                te.updateEntry(params.entryId, updates);
                return te.getEntry(params.entryId) || null;
            }

            case 'timed.deleteVce': {
                te.removeEntry(params.entryId);
                return { success: true };
            }

            case 'timed.enableVce': {
                te.updateEntry(params.entryId, { enabled: true });
                return te.getEntry(params.entryId) || null;
            }

            case 'timed.disableVce': {
                te.updateEntry(params.entryId, { enabled: false });
                return te.getEntry(params.entryId) || null;
            }

            case 'timed.isActivatedVce': {
                return { activated: te.timerActivated };
            }

            case 'timed.activateVce': {
                te.timerActivated = true;
                return { success: true };
            }

            case 'timed.deactivateVce': {
                te.timerActivated = false;
                return { success: true };
            }

            case 'timed.triggerCheckVce': {
                // Manual trigger is not directly supported by TimerEngine
                // The timer runs automatically at CHECK_INTERVAL_MS
                return { processedCount: 0, reason: 'manual trigger not supported' };
            }

            default:
                throw new Error(`Unknown timed method: ${method}`);
        }
    }

    // ========================================================================
    // Document Handlers
    // ========================================================================

    private async handleDocRequest(method: string, params: any): Promise<any> {
        const wsRoot = layoutWorkspaceFolder() ?? '';

        switch (method) {
            case 'doc.listVce': {
                const folderPath = this.getDocFolderPath(params.folder, params.subfolder);
                return this.listDocuments(folderPath, params.pattern, params.recursive);
            }

            case 'doc.readVce': {
                return this.readDocument(params.path);
            }

            case 'doc.writeVce': {
                return this.writeDocument(params.path, params.content);
            }

            case 'doc.deleteVce': {
                return this.deleteDocument(params.path);
            }

            case 'doc.existsVce': {
                const exists = fs.existsSync(params.path);
                return { exists };
            }

            case 'doc.listPromptsVce': {
                const promptDir = this.questPromptDir();
                return this.listDocuments(promptDir, params.pattern, false);
            }

            case 'doc.readPromptVce': {
                const promptDir = this.questPromptDir();
                const filePath = path.join(promptDir, params.filename);
                return this.readDocument(filePath);
            }

            case 'doc.createPromptVce': {
                const promptDir = this.questPromptDir();
                const filename = params.filename || `prompt_${Date.now()}.prompt.md`;
                const filePath = path.join(promptDir, filename);
                await this.writeDocument(filePath, params.content);
                return { path: filePath };
            }

            case 'doc.listTrailVce': {
                return this.listTrailEntries(params.questId, params.limit, params.since);
            }

            case 'doc.getTrailEntryVce': {
                return this.findTrailTurn(params.entryId, params.questId);
            }

            case 'doc.findTrailByRequestIdVce': {
                return this.findTrailTurn(params.requestId, params.questId);
            }

            case 'doc.listGuidelinesVce': {
                return this.listGuidelines(params.category);
            }

            case 'doc.readGuidelineVce': {
                return this.readGuideline(params.name);
            }

            case 'doc.listNotesVce':
            case 'doc.readNoteVce':
            case 'doc.writeNoteVce':
                throw new Error(REMOVED_AI_FOLDER_MESSAGE('notes'));

            case 'doc.listQuestDocsVce': {
                const questDir = WsPaths.ai('quests', params.questId) || path.join(wsRoot, '_ai', 'quests', params.questId);
                return this.listDocuments(questDir, params.pattern, false);
            }

            case 'doc.readQuestDocVce': {
                const questDir = WsPaths.ai('quests', params.questId) || path.join(wsRoot, '_ai', 'quests', params.questId);
                const filePath = path.join(questDir, params.filename);
                return this.readDocument(filePath);
            }

            case 'doc.writeQuestDocVce': {
                const questDir = WsPaths.ai('quests', params.questId) || path.join(wsRoot, '_ai', 'quests', params.questId);
                const filePath = path.join(questDir, params.filename);
                return this.writeDocument(filePath, params.content);
            }

            default:
                throw new Error(`Unknown doc method: ${method}`);
        }
    }

    /** The saved prompts' folder: the active quest's `prompt/` (utils/questPrompts.ts); refused in a window without a quest. */
    private questPromptDir(): string {
        const folder = activeQuestPromptFolder();
        if (!folder) { throw new Error(NO_QUEST_PROMPTS_MESSAGE); }
        return folder.dir;
    }

    private getDocFolderPath(folder: string, subfolder?: string): string {
        const wsRoot = layoutWorkspaceFolder() ?? '';
        let basePath: string;

        if (folder === 'notes' || folder.startsWith('clarifications')) { throw new Error(REMOVED_AI_FOLDER_MESSAGE(folder)); }
        if (Object.prototype.hasOwnProperty.call(REMOVED_DOC_FOLDERS, folder)) { throw new Error(REMOVED_DOC_FOLDERS[folder]); }
        switch (folder) {
            case 'prompt':
                basePath = this.questPromptDir();
                break;
            case 'answers':
                // The Copilot answer files are gone with the Copilot transport (al_the_bear ai_format_migration AC-1).
                throw new Error('_ai/answers is no longer part of the workspace: the Copilot answer files are gone with the Copilot transport.');
            case 'trail':
                basePath = WsPaths.ai('trail') || path.join(wsRoot, '_ai', 'trail');
                break;
            case 'guidelines':
                basePath = WsPaths.guidelines() || path.join(wsRoot, WsPaths.guidelinesFolder);
                break;
            case 'quest':
                basePath = WsPaths.ai('quests') || path.join(wsRoot, '_ai', 'quests');
                break;
            default:
                basePath = path.join(wsRoot, '_ai', folder);
        }

        if (subfolder) {
            basePath = path.join(basePath, subfolder);
        }

        return basePath;
    }

    private async listDocuments(dirPath: string, pattern?: string, recursive?: boolean): Promise<any> {
        const wsRoot = layoutWorkspaceFolder() ?? '';
        const documents: any[] = [];

        if (!fs.existsSync(dirPath)) {
            return { documents, folder: dirPath };
        }

        const entries = fs.readdirSync(dirPath, { withFileTypes: true });
        for (const entry of entries) {
            const fullPath = path.join(dirPath, entry.name);
            const relativePath = path.relative(wsRoot, fullPath);

            if (pattern) {
                const regex = new RegExp(pattern.replace(/\*/g, '.*'), 'i');
                if (!regex.test(entry.name)) { continue; }
            }

            const stat = fs.statSync(fullPath);
            documents.push({
                name: entry.name,
                path: fullPath,
                relativePath,
                isDirectory: entry.isDirectory(),
                size: entry.isDirectory() ? undefined : stat.size,
                modified: stat.mtime.toISOString(),
                created: stat.birthtime.toISOString(),
            });

            if (recursive && entry.isDirectory()) {
                const subDocs = await this.listDocuments(fullPath, pattern, true);
                documents.push(...subDocs.documents);
            }
        }

        return { documents, folder: dirPath };
    }

    private async readDocument(filePath: string): Promise<any> {
        if (!fs.existsSync(filePath)) {
            throw new Error(`File not found: ${filePath}`);
        }

        const content = fs.readFileSync(filePath, 'utf-8');
        const stat = fs.statSync(filePath);

        return {
            path: filePath,
            content,
            encoding: 'utf-8',
            size: stat.size,
            modified: stat.mtime.toISOString(),
        };
    }

    private async writeDocument(filePath: string, content: string): Promise<any> {
        const dir = path.dirname(filePath);
        if (!fs.existsSync(dir)) {
            fs.mkdirSync(dir, { recursive: true });
        }

        fs.writeFileSync(filePath, content, 'utf-8');
        return { success: true };
    }

    private async deleteDocument(filePath: string): Promise<any> {
        if (!fs.existsSync(filePath)) {
            return { success: false };
        }

        fs.unlinkSync(filePath);
        return { success: true };
    }

    /** The quest a trail call works on and its folder: `questId`, else the window's quest; refused without one. */
    private trailQuest(questId?: string): { questId: string; folder: string } {
        const quest = questId || WsPaths.getWorkspaceQuestId();
        if (!quest || quest === 'default') {
            throw new Error('No quest: pass questId, or run the script in a quest\'s window (the trail is the quest\'s host trail, _ai/quests/<quest>/history/trail.<host>.md).');
        }
        const folder = WsPaths.ai('quests', quest) || path.join(layoutWorkspaceFolder() ?? '', '_ai', 'quests', quest);
        return { questId: quest, folder };
    }

    /** This host's turns of the quest, newest first (the trail wire contract above). */
    private async listTrailEntries(questId?: string, limit?: number, since?: string): Promise<any> {
        if (since !== undefined && since !== null && Number.isNaN(Date.parse(since))) {
            throw new Error(`since must be an ISO date-time: ${since}`);
        }
        const quest = this.trailQuest(questId);
        const host = hostSlugOf();
        const { turns, total } = newestHostTrailTurns(quest.folder, host, { limit: limit ?? DEFAULT_TRAIL_LIMIT, since: since ?? undefined });
        const file = hostTrailFile(quest.folder, host);
        return { entries: turns.map((t) => trailEntryWire(t, quest.questId, file)), totalCount: total, questId: quest.questId, host };
    }

    /** The turn with request id `id` from any host's trail of the quest, or null. */
    private async findTrailTurn(id: string, questId?: string): Promise<any> {
        const quest = this.trailQuest(questId);
        const found = findHostTrailTurn(quest.folder, String(id ?? ''), hostSlugOf());
        return found ? trailEntryWire(found.turn, quest.questId, found.file) : null;
    }

    /** Every guideline of both levels (root, workspace folder; either folder name), each path once. */
    private async listGuidelines(category?: string): Promise<any> {
        const wsRoot = layoutWorkspaceFolder() ?? '';
        const files = listLevelFiles(WsPaths.guidelineLevels());
        const categories = new Set<string>();
        const guidelines: any[] = [];
        for (const f of files) {
            const parts = f.path.split('/');
            const cat = parts.length > 1 ? parts[0] : undefined;
            if (cat) { categories.add(cat); }
            if (category && category !== cat) { continue; }
            guidelines.push({
                name: parts[parts.length - 1],
                path: f.abs,
                relativePath: path.relative(wsRoot, f.abs),
                category: cat,
                level: f.level,
            });
        }
        return { guidelines, categories: Array.from(categories).sort() };
    }

    /** One guideline by path or name: the workspace folder's, else the root's (exact path, then by name). */
    private async readGuideline(name: string): Promise<any> {
        const found = resolveInFiles(listLevelFiles(WsPaths.guidelineLevels()), name);
        if (found) {
            return this.readDocument(found.file.abs);
        }
        throw new Error(`Guideline not found: ${name}`);
    }

    // ========================================================================
    // Workspace Handlers
    // ========================================================================

    private async handleWorkspaceRequest(method: string, params: any): Promise<any> {
        const wsRoot = layoutWorkspaceFolder() ?? '';

        switch (method) {
            case 'workspace.getInfoVce': {
                return this.getWorkspaceInfo();
            }

            case 'workspace.getRootPathVce': {
                return { rootPath: wsRoot };
            }

            case 'workspace.getWindowIdVce': {
                const windowId = vscode.env.sessionId;
                return { windowId };
            }

            case 'workspace.listProjectsVce': {
                return this.listProjects(params.type, params.includeSubWorkspaces);
            }

            case 'workspace.getProjectVce': {
                return this.getProject(params.projectId);
            }

            case 'workspace.findProjectsVce': {
                return this.findProjects(params.pattern);
            }

            case 'workspace.listQuestsVce': {
                return this.listQuests(params.includeTodoCounts);
            }

            case 'workspace.getQuestVce': {
                return this.getQuest(params.questId);
            }

            case 'workspace.getActiveQuestVce': {
                const questId = WsPaths.getWorkspaceQuestId();
                if (questId === 'default') { return null; }
                return this.getQuest(questId);
            }

            case 'workspace.setActiveQuestVce': {
                // Quest is determined by workspace file - this is now a no-op
                return { success: false, message: 'Quest is determined by the .code-workspace filename' };
            }

            case 'workspace.listChatVariablesVce': {
                return this.listChatVariables();
            }

            case 'workspace.getChatVariableVce': {
                const value = ChatVariablesStore.instance?.getRaw(params.name);
                return value !== undefined ? { name: params.name, value } : null;
            }

            case 'workspace.setChatVariableVce': {
                ChatVariablesStore.instance?.set(params.name, params.value, 'agent');
                return { success: true };
            }

            case 'workspace.getConfigVce': {
                const config = vscode.workspace.getConfiguration(params.section);
                const configObj: Record<string, any> = {};
                // Get all top-level keys for the section
                for (const key of Object.keys(config)) {
                    if (typeof config[key] !== 'function') {
                        configObj[key] = config.get(key);
                    }
                }
                return { config: configObj };
            }

            case 'workspace.updateConfigVce': {
                const config = vscode.workspace.getConfiguration(params.section);
                for (const [key, value] of Object.entries(params.values)) {
                    await config.update(key, value, vscode.ConfigurationTarget.Workspace);
                }
                return { success: true };
            }

            default:
                throw new Error(`Unknown workspace method: ${method}`);
        }
    }

    /** The workspace root the project calls list (the first folder). */
    private projectsRoot(): string {
        return layoutWorkspaceFolder() ?? '';
    }

    /** The workspace's projects as the scripting API reads them (buildkit's listing, services/workspaceProjects.ts). */
    private async scriptingProjects(): Promise<Array<Record<string, unknown>>> {
        const root = this.projectsRoot();
        if (!root) { return []; }
        return (await listedProjects(root)).map((p) => scriptingProjectInfo(p, root));
    }

    private async getWorkspaceInfo(): Promise<any> {
        const wsRoot = layoutWorkspaceFolder() ?? '';
        const wsFile = vscode.workspace.workspaceFile?.fsPath;
        const questIds = questTodo.listQuestIds();
        const projects = await this.scriptingProjects();
        const activeQuest = WsPaths.getWorkspaceQuestId();
        const windowId = vscode.env.sessionId;

        return {
            name: vscode.workspace.name || path.basename(wsRoot),
            rootPath: wsRoot,
            workspaceFile: wsFile,
            projectCount: projects.length,
            questCount: questIds.length,
            activeQuestId: activeQuest,
            windowId,
        };
    }

    private async listProjects(type?: string, includeSubWorkspaces?: boolean): Promise<any> {
        const root = this.projectsRoot();
        const listed = root ? await listedProjects(root) : [];
        // `type` names the scripting API's type (dart, flutter, node, python, other), or a nature, a language or a
        // listing type (dart_package, typescript, ...).
        const mapped = listed
            .filter((p) => !type || scriptingProjectType(p) === type || p.type === type || p.language === type || p.natures.includes(type))
            .map((p) => scriptingProjectInfo(p, root));

        return {
            projects: includeSubWorkspaces === false
                ? mapped.filter((p) => p.isSubWorkspace !== true)
                : mapped,
            totalCount: mapped.length,
        };
    }

    private async getProject(projectId: string): Promise<any> {
        const projects = await this.scriptingProjects();
        // By the project id (buildkit.yaml project_id, else the name), then by the name.
        return projects.find((p) => p.id === projectId) ?? projects.find((p) => p.name === projectId) ?? null;
    }

    private async findProjects(pattern: string): Promise<any> {
        const projects = await this.scriptingProjects();
        const regex = new RegExp(pattern.replace(/\*/g, '.*'), 'i');

        const filtered = projects.filter((p) => regex.test(String(p.name)) || regex.test(String(p.path)));

        return { projects: filtered, totalCount: filtered.length };
    }

    private async listQuests(includeTodoCounts?: boolean): Promise<any> {
        const questIds = questTodo.listQuestIds();
        const wsRoot = layoutWorkspaceFolder() ?? '';
        const activeQuest = WsPaths.getWorkspaceQuestId();
        const quests: any[] = [];

        for (const questId of questIds) {
            const questDir = WsPaths.ai('quests', questId) || path.join(wsRoot, '_ai', 'quests', questId);
            const overviewPath = path.join(questDir, `overview.${questId}.md`);
            const hasOverview = fs.existsSync(overviewPath);
            const todoFiles = questTodo.listTodoFiles(questId);
            const hasTodos = todoFiles.length > 0;

            let todoCount: number | undefined;
            let completedTodoCount: number | undefined;

            if (includeTodoCounts && hasTodos) {
                try {
                    const todos = questTodo.readAllTodos(questId);
                    todoCount = todos.length;
                    completedTodoCount = todos.filter((t) => t.status === 'completed').length;
                } catch { /* ignore */ }
            }

            quests.push({
                id: questId,
                name: questId.replace(/_/g, ' ').replace(/\b\w/g, c => c.toUpperCase()),
                path: questDir,
                hasOverview,
                hasTodos,
                todoCount,
                completedTodoCount,
            });
        }

        return { quests, totalCount: quests.length, activeQuestId: activeQuest };
    }

    private async getQuest(questId: string): Promise<any> {
        const wsRoot = layoutWorkspaceFolder() ?? '';
        const questDir = WsPaths.ai('quests', questId) || path.join(wsRoot, '_ai', 'quests', questId);

        if (!fs.existsSync(questDir)) {
            return null;
        }

        const overviewPath = path.join(questDir, `overview.${questId}.md`);
        const hasOverview = fs.existsSync(overviewPath);
        const todoFiles = questTodo.listTodoFiles(questId);
        const hasTodos = todoFiles.length > 0;

        let todoCount: number | undefined;
        let completedTodoCount: number | undefined;

        if (hasTodos) {
            try {
                const todos = questTodo.readAllTodos(questId);
                todoCount = todos.length;
                completedTodoCount = todos.filter((t) => t.status === 'completed').length;
            } catch { /* ignore */ }
        }

        return {
            id: questId,
            name: questId.replace(/_/g, ' ').replace(/\b\w/g, c => c.toUpperCase()),
            path: questDir,
            hasOverview,
            hasTodos,
            todoCount,
            completedTodoCount,
        };
    }

    private async listChatVariables(): Promise<any> {
        const store = ChatVariablesStore.instance;
        if (!store) {
            return { variables: [] };
        }

        const variables: any[] = [];
        const snap = store.snapshot();
        // Add built-in variables
        variables.push({ name: 'quest', value: snap.quest });
        variables.push({ name: 'role', value: snap.role });
        variables.push({ name: 'activeProjects', value: snap.activeProjects.join(', ') });
        variables.push({ name: 'todo', value: snap.todo });
        variables.push({ name: 'todoFile', value: snap.todoFile });
        // Add custom variables
        for (const [name, value] of Object.entries(snap.custom)) {
            variables.push({ name: `custom.${name}`, value });
        }

        return { variables, activeQuestId: snap.quest };
    }
}
