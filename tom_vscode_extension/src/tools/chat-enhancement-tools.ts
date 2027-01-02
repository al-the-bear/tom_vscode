/**
 * New LLM tool executors for the Chat Enhancements spec.
 *
 * Tools:
 *  - tomAi_notifyUser         §1.1
 *  - tomAi_getWorkspaceInfo   §1.2
 *  - tomAi_listTodos          §1.3
 *  - tomAi_getCombinedTodos         §1.3
 *  - tomAi_getTodo            §1.3
 *  - tomAi_createTodo         §1.3
 *  - tomAi_updateTodo         §1.3
 *  - tomAi_moveTodo           §1.3
 *  - tomAi_addSessionTodo     §1.4
 *  - tomAi_listSessionTodos    §1.4
 *  - tomAi_getAllSessionTodos  §1.4
 *  - tomAi_updateSessionTodo  §1.4
 *  - tomAi_deleteSessionTodo  §1.4
 *
 * Each tool follows the SharedToolDefinition pattern from shared-tool-registry.ts.
 */

import { layoutWorkspaceFolder } from '../utils/workspaceLayout';
import * as vscode from 'vscode';
import * as fs from 'fs';
import * as path from 'path';
import { SharedToolDefinition } from './shared-tool-registry';
import { ANSWER_USER_TOOL as ANSWER_USER_DEF, answerUserImpl, type AnswerUserDeps, type AnswerUserInput } from './answer-user-tool';
import { appendAnswerGiven } from '../services/qaJournal';
import { answersDir, fireAnswerStored } from '../services/userAnswersStore';
import { deleteAnswers, writeAnswer } from '../utils/userAnswers';
import { SessionTodoStore } from '../managers/sessionTodoStore';
import * as questTodo from '../managers/questTodoManager';
import { todoItemPromptText, todoQueueItemSpec } from '../utils/todoQueueItems';
import { effectiveGroupDefault } from '../utils/groupPrompts';
import { groupPromptDirs } from '../services/groupPromptDirs';
import { readGroupPrompts } from '../services/groupPromptStore';
import { loadSendToChatConfig, saveSendToChatConfig } from '../utils/sendToChatConfig';
import { WsPaths } from '../utils/workspacePaths';
import { activeQuestPromptFolder } from '../utils/questPrompts';
import { liveGuidelineWarnings, liveSectionsReader } from './aspect-guideline-tools';
// The panels, Telegram and the window states are the handlers': tool ports (tools/toolPorts.ts).
import { toolPort } from './toolPorts';
import { RENAME_QUEST_TODO_TOOL, RENAME_TODO_PREFIX_TOOL, renameQuestTodoImpl, renameTodoPrefixImpl, TRANSFER_TODOS_TOOL, transferTodosImpl, type RenameQuestTodoInput, type RenameTodoPrefixInput, type TransferTodosInput } from './todo-transfer-tools';

// ============================================================================
// §1.1  Notify User (Telegram)
// ============================================================================

// ============================================================================
// tomAi_notifyUser — relocated to `notify-user-tool.ts` (vscode-free impl +
// narrow `NotificationChannels` dep) by the entry #22 coverage refactor.
// The bridge wires vscode.window.showXxxMessage + Telegram fetch into the
// interface; channel selection happens in the impl based on input + the
// Telegram config.
// ============================================================================

import {
    NOTIFY_USER_TOOL as NOTIFY_USER_DEF,
    NotifyUserInput,
    type NotificationChannels,
    notifyUserImpl,
} from './notify-user-tool';


const liveNotificationChannels: NotificationChannels = {
    async showInformation(text, opts) { return vscode.window.showInformationMessage(text, { modal: opts.modal }, ...(opts.items ?? [])); },
    async showWarning(text, opts) { return vscode.window.showWarningMessage(text, { modal: opts.modal }, ...(opts.items ?? [])); },
    async showError(text, opts) { return vscode.window.showErrorMessage(text, { modal: opts.modal }, ...(opts.items ?? [])); },
    setStatusBarMessage(text, timeoutMs) { vscode.window.setStatusBarMessage(text, timeoutMs); },
    sendTelegram(text) {
        // The quest's Telegram settings (extension_config.<quest>.yaml and its host file), as tomAi_askUser
        // and the bot read them; Telegram off, no token or no default chat: null, `auto` falls back to VS Code.
        const tg = toolPort('telegramNotifyTarget')();
        if (!tg) { return null; }
        return (async () => {
            try {
                const url = `https://api.telegram.org/bot${tg.token}/sendMessage`;
                const body = JSON.stringify({ chat_id: tg.chatId, text, parse_mode: 'Markdown' });
                const resp = await fetch(url, {
                    method: 'POST',
                    // eslint-disable-next-line @typescript-eslint/naming-convention
                    headers: { 'Content-Type': 'application/json' },
                    body,
                });
                if (!resp.ok) { return { ok: false as const, reason: `HTTP ${resp.status}` }; }
                return { ok: true as const };
            } catch (e) {
                return { ok: false as const, reason: (e as Error).message };
            }
        })();
    },
};

/**
 * Notify the user through the same channels as `tomAi_notifyUser`
 * (Telegram when configured, else a VS Code message). For extension code
 * that has something to tell the user outside a tool call.
 */
export function notifyUserLive(input: NotifyUserInput): Promise<string> {
    return notifyUserImpl(liveNotificationChannels, input);
}

export const NOTIFY_USER_TOOL: SharedToolDefinition<NotifyUserInput> = {
    ...NOTIFY_USER_DEF,
    execute: (input) => notifyUserImpl(liveNotificationChannels, input),
};

// tomAi_answerUser (vscimpb171): an answer for the user, stored and shown, the turn going on.

/** The window id every store of this machine names a window by. */
function answerWindowId(): string {
    return `${vscode.env.sessionId.substring(0, 8)}_${vscode.env.machineId.substring(0, 8)}`;
}

/** A store that files an added todo as the answering agent (`filedBy`), else as the caller. */
export function questTodoDepsFiledBy(filedBy?: Record<string, string>): QuestTodoToolsDeps {
    if (!filedBy) { return liveQuestTodoDeps; }
    return {
        ...liveQuestTodoDeps,
        store: {
            ...liveQuestTodoStore,
            create(questId, todo, file): QuestTodoFull {
                return toFull(questTodo.fileTodo(questId, todo as Omit<questTodo.QuestTodoItem, '_sourceFile'>, file, filedBy));
            },
        },
    };
}

export const liveAnswerUserDeps: AnswerUserDeps = {
    context: () => {
        const session = callerSession();
        const queueItemId = currentQueueItemId();
        return {
            windowId: answerWindowId(),
            quest: WsPaths.getWorkspaceQuestId(),
            run: currentInteractionRun(),
            ...(session ? { session } : {}),
            ...(queueItemId ? { queueItemId } : {}),
            filedBy: questTodo.currentTodoFiledBy() as Record<string, string>,
        };
    },
    // As given, and as Add todo will create it once the answer is stored (JSON) and read back (sugcheck1).
    todoProblem: (quest, todo, file) => createQuestTodoProblem(liveQuestTodoDeps, { questId: quest, todo, ...(file ? { file } : {}) } as CreateQuestTodoInput, { anyFreeId: true })
        ?? createQuestTodoProblem(liveQuestTodoDeps, { questId: quest, todo: recordToCreate(JSON.parse(JSON.stringify(todo)) as Record<string, unknown>), ...(file ? { file } : {}) } as CreateQuestTodoInput, { anyFreeId: true }),
    store: (answer) => {
        const dir = answersDir();
        if (!dir) { throw new Error('no answer store: the window has no _ai folder'); }
        writeAnswer(dir, answer);
    },
    remove: (id) => {
        const dir = answersDir();
        return dir ? deleteAnswers(dir, [id]) === 1 : false;
    },
    journal: (answer) => appendAnswerGiven(answer),
    onStored: (answer) => fireAnswerStored(answer),
};

export const ANSWER_USER_TOOL: SharedToolDefinition<AnswerUserInput> = {
    ...ANSWER_USER_DEF,
    execute: (input) => answerUserImpl(liveAnswerUserDeps, input),
};

// Workspace-info tool moved to `editor-context-tools.ts` (tomAi_getWorkspaceInfo).

// ============================================================================
// §1.0  Quest / project introspection — relocated to
//       `quest-introspection-tools.ts` (vscode-free impls + narrow
//       QuestSource/ProjectSource/DocumentSource deps) by entry #23.
//       The four bridges (live QuestSource, live ProjectSource, live
//       DocumentSource) are wired further down, just before the master
//       CHAT_ENHANCEMENT_TOOLS array.
// ============================================================================

import {
    GET_ACTIVE_QUEST_TOOL as GET_ACTIVE_QUEST_DEF,
    LIST_QUESTS_TOOL as LIST_QUESTS_DEF,
    LIST_PROJECTS_TOOL as LIST_PROJECTS_DEF,
    LIST_DOCUMENTS_TOOL as LIST_DOCUMENTS_DEF,
    GetActiveQuestInput as IntroGetActiveQuestInput,
    ListQuestsInput as IntroListQuestsInput,
    ListProjectsInput as IntroListProjectsInput,
    ListDocumentsInput as IntroListDocumentsInput,
    type QuestSource,
    type ProjectSource,
    type DocumentSource,
    type DocumentCategory,
    getActiveQuestImpl,
    listQuestsImpl,
    listProjectsImpl,
    listDocumentsImpl,
} from './quest-introspection-tools';
import { listQuestProjects, listWindowTreeProjects } from './repository-tools';
import { recordToCreate } from '../utils/suggestedTodoRecord';
import { questKey, questProducts, questRepositories, absentWorkspacePaths, questShortDescription, windowWorkspaceQuests } from '../services/aiWorkspaceLive';

// — QuestSource bridge ——————————————————————————————————————————————

const liveQuestSource: QuestSource = {
    getActiveQuestId(): string { return WsPaths.getWorkspaceQuestId(); },
    questFolderExists(questId): boolean {
        if (!questId) { return false; }
        const folder = WsPaths.ai('quests', questId);
        if (!folder) { return false; }
        try { return fs.existsSync(folder) && fs.statSync(folder).isDirectory(); }
        catch { return false; }
    },
    listQuestIds(): string[] { return questTodo.listQuestIds(); },
    hasOverviewFile(questId): boolean {
        const folder = WsPaths.ai('quests', questId);
        if (!folder) { return false; }
        return fs.existsSync(path.join(folder, `overview.${questId}.md`));
    },
    listTodoFiles(questId): string[] { return questTodo.listTodoFiles(questId); },
    questFolderRelative(questId): string {
        return `${WsPaths.aiFolder}/quests/${questId}`;
    },
    workspaceQuests: () => windowWorkspaceQuests(),
    shortDescription: (questId) => questShortDescription(questId),
    repositories: (questId) => questRepositories(questId),
    absentWorkspaces: () => absentWorkspacePaths(),
    key: (questId) => questKey(questId),
    products: (questId) => questProducts(questId),
};

export const DETERMINE_QUEST_TOOL: SharedToolDefinition<IntroGetActiveQuestInput> = {
    ...GET_ACTIVE_QUEST_DEF,
    execute: (input) => getActiveQuestImpl(liveQuestSource, input),
};

// ============================================================================
// §1.3  Quest Todo Tools — relocated to `quest-todo-tools.ts` (vscode-free
//       impls + narrow `QuestTodoStoreAccess` dep). The bridge below wires
//       the live `questTodoManager.*` free functions through that interface.
// ============================================================================

import {
    LIST_QUEST_TODOS_TOOL as LIST_QUEST_TODOS_DEF,
    GET_QUEST_TODO_TOOL as GET_QUEST_TODO_DEF,
    CREATE_QUEST_TODO_TOOL as CREATE_QUEST_TODO_DEF,
    UPDATE_QUEST_TODO_TOOL as UPDATE_QUEST_TODO_DEF,
    MOVE_QUEST_TODO_TOOL as MOVE_QUEST_TODO_DEF,
    DELETE_QUEST_TODO_TOOL as DELETE_QUEST_TODO_DEF,
    ARCHIVE_QUEST_TODOS_TOOL as ARCHIVE_QUEST_TODOS_DEF,
    DELETE_QUEST_TODOS_TOOL as DELETE_QUEST_TODOS_DEF,
    ListQuestTodosInput,
    GetQuestTodoInput,
    CreateQuestTodoInput,
    UpdateQuestTodoInput,
    MoveQuestTodoInput,
    DeleteQuestTodoInput,
    ArchiveQuestTodosInput,
    DeleteQuestTodosInput,
    type QuestTodoFull,
    type QuestTodoStoreAccess,
    type QuestTodoSummary,
    type QuestTodoToolsDeps,
    type QuestTodoArchiveAccess,
    type QuestTodoArchiveToolsDeps,
    listQuestTodosImpl,
    getQuestTodoImpl,
    createQuestTodoImpl,
    createQuestTodoProblem,
    updateQuestTodoImpl,
    moveQuestTodoImpl,
    deleteQuestTodoImpl,
    archiveQuestTodosImpl,
    deleteQuestTodosImpl,
    MOVE_TO_PRODUCT_TOOL_DEF,
    moveToProductImpl,
    type MoveToProductDeps,
    type MoveToProductInput,
} from './quest-todo-tools';

// Return the record whole. The only difference between the stored item and the
// surfaced one is the name of the source-file field, so that is the only thing
// this touches.
//
// It used to be a field list, and it dropped `decisions` exactly as the create
// and update whitelists below it did — the questions were on disk and read
// correctly, and `tomAi_getQuestTodo`, which promises "every field on disk",
// returned a `decision-needed` todo with nothing to decide on it. A caller
// could see the status and not the reason for it.
//
// `toSummary` is not held to this and should not be: it is documented as the
// compact shape, so narrowing is its purpose rather than an oversight.
function toFull(t: questTodo.QuestTodoItem): QuestTodoFull {
    const { _sourceFile, ...rest } = t;
    return { ...rest, sourceFile: _sourceFile };
}

function toSummary(t: questTodo.QuestTodoItem): QuestTodoSummary {
    return {
        id: t.id,
        title: t.title,
        description: t.description,
        status: t.status,
        priority: t.priority,
        tags: t.tags,
        ...(t.due ? { due: t.due } : {}),
        ...(t.profile ? { profile: t.profile } : {}),
        ...(t.chat_variables ? { chat_variables: t.chat_variables } : {}),
        ...(t.product ? { product: t.product } : {}),
        // eslint-disable-next-line @typescript-eslint/naming-convention -- the todo schema's YAML key
        ...(t.group_kind ? { group_kind: t.group_kind } : {}),
        ...(t.ref ? { ref: t.ref } : {}),
        sourceFile: t._sourceFile,
    };
}

const liveQuestTodoStore: QuestTodoStoreAccess = {
    listFiles(questId): string[] {
        return questTodo.listTodoFiles(questId);
    },
    listTodos(questId, file): QuestTodoSummary[] {
        let items: questTodo.QuestTodoItem[];
        if (file) {
            const folder = layoutWorkspaceFolder() ?? '';
            const filePath = path.join(folder, WsPaths.aiFolder, 'quests', questId, file);
            items = questTodo.readTodoFile(filePath);
        } else {
            items = questTodo.readAllTodos(questId);
        }
        return items.map(toSummary);
    },
    findById(questId, todoId) {
        const t = questTodo.findTodoById(questId, todoId);
        return t ? toFull(t) : undefined;
    },
    // Forward the todo as one object. `questTodoManager.createTodo` builds the
    // persisted YAML node from an explicit field list of its own, so a second
    // hand-maintained whitelist here adds no safety — it only gives every field
    // added later somewhere to go missing. `decisions` did exactly that: the
    // tool accepted it, the response echoed success, and the questions never
    // reached disk, leaving todos that claimed to be waiting on a decision no
    // one could read.
    create(questId, todo, file): QuestTodoFull {
        // `fileTodo`: a new todo gets `filed_by` from the call's context.
        const created = questTodo.fileTodo(questId, todo as Omit<questTodo.QuestTodoItem, '_sourceFile'>, file);
        return toFull(created);
    },
    // Same rule as `create`: forward the patch whole. Answering a decision goes
    // through this path, so a whitelist here would have made the answers as
    // unsaveable as the questions.
    update(questId, todoId, updates) {
        const updated = questTodo.updateTodo(questId, todoId, updates as Partial<questTodo.QuestTodoItem>);
        return updated ? toFull(updated) : undefined;
    },
    move(questId, todoId, targetFile) {
        const moved = questTodo.moveTodo(questId, todoId, targetFile);
        return moved ? toFull(moved) : undefined;
    },
    delete(questId, todoId, sourceFile): boolean {
        return questTodo.deleteTodo(questId, todoId, sourceFile);
    },
};

export const liveQuestTodoDeps: QuestTodoToolsDeps = {
    store: liveQuestTodoStore,
    onMutate: () => toolPort('refreshSessionTodoPanel')(),  // shared panel updates both session + quest views
    partOf: (questId, todoId) => questTodo.todoPartOf(questId, todoId),
    // eslint-disable-next-line @typescript-eslint/no-require-imports -- the window states and every quest's files, read on use
    crossQuest: (questId) => (require('../services/crossQuestTodosLive') as typeof import('../services/crossQuestTodosLive')).liveCrossQuestMarkers(questId).markers,
    idRefusal: (id) => questTodo.todoIdRefusal(id),
    rolesDir: () => WsPaths.ai('roles'),
    aspectSections: liveSectionsReader,
    guidelineWarnings: (questId, todoId) => liveGuidelineWarnings({ questId, todoId }),
    resolvePointer: (questId, todoId) => {
        // eslint-disable-next-line @typescript-eslint/no-require-imports
        const { liveTodoResolver } = require('../services/todoResolverLive') as typeof import('../services/todoResolverLive');
        const res = liveTodoResolver().resolve(questId, todoId);
        const findings = res.findings.map((f) => `${f.code}: ${f.message}`);
        if (!res.record) { return { findings }; }
        const recordFile = path.join(WsPaths.ai('quests') ?? '', res.record.quest, res.record.fileName);
        const record = questTodo.readTodoFile(recordFile).find((t) => t.id === String(res.record!.entry.id));
        return { record: record ? toFull(record) : undefined, recordQuest: res.record.quest, findings };
    },
    questProjects: (questId) => listQuestProjects(questId),
    profileExists: (id) => {
        // eslint-disable-next-line @typescript-eslint/no-require-imports
        const { lookupProfile } = require('../utils/sessionSpecs') as typeof import('../utils/sessionSpecs');
        return !!lookupProfile(loadSendToChatConfig()?.anthropic as import('../utils/sessionSpecs').ProfileSection | undefined, id);
    },
};

/** Every todo of a quest, the `-archived` / `-deleted` siblings included. */
export function readQuestTodosIncludingTerminal(questId: string): Array<{ id: string; status?: string; tags?: string[] }> {
    // Read only: the shared list, no clone of the archives (todolookup1).
    return [...questTodo.readAllTodosShared(questId, questTodo.ALL_TODO_FILES)];
}

export const LIST_TODOS_TOOL: SharedToolDefinition<ListQuestTodosInput> = {
    ...LIST_QUEST_TODOS_DEF,
    execute: (input) => listQuestTodosImpl(liveQuestTodoDeps, input),
};

// Archive/delete-to-sibling tools (TRA05) — bridged onto the TRA01 move
// operations in questTodoManager. The impls validate questId/file/ids;
// the bridge only resolves the quest-folder absolute path.

function questTodoAbsolutePath(questId: string, file: string): string {
    const folder = layoutWorkspaceFolder() ?? '';
    return path.join(folder, WsPaths.aiFolder, 'quests', questId, file);
}

const liveQuestTodoArchiveAccess: QuestTodoArchiveAccess = {
    archiveTodos: (questId, file, todoIds) =>
        questTodo.archiveTodos(questTodoAbsolutePath(questId, file), todoIds),
    deleteTodos: (questId, file, todoIds) =>
        questTodo.deleteTodos(questTodoAbsolutePath(questId, file), todoIds),
    archiveAllCompleted: (questId, file) =>
        questTodo.archiveAllCompleted(questTodoAbsolutePath(questId, file)),
    deleteAllCancelled: (questId, file) =>
        questTodo.deleteAllCancelled(questTodoAbsolutePath(questId, file)),
};

const liveQuestTodoArchiveDeps: QuestTodoArchiveToolsDeps = {
    archive: liveQuestTodoArchiveAccess,
    onMutate: () => toolPort('refreshSessionTodoPanel')(),  // shared panel updates both session + quest views
};

export const ARCHIVE_TODOS_TOOL: SharedToolDefinition<ArchiveQuestTodosInput> = {
    ...ARCHIVE_QUEST_TODOS_DEF,
    execute: (input) => archiveQuestTodosImpl(liveQuestTodoArchiveDeps, input),
};

export const DELETE_TODOS_TO_FILE_TOOL: SharedToolDefinition<DeleteQuestTodosInput> = {
    ...DELETE_QUEST_TODOS_DEF,
    execute: (input) => deleteQuestTodosImpl(liveQuestTodoArchiveDeps, input),
};

// getCombinedTodos bridged to cross-cutting-todo-tools.ts.

import {
    GET_COMBINED_TODOS_TOOL as GET_COMBINED_TODOS_DEF,
    LIST_WORKSPACE_QUEST_TODOS_TOOL as LIST_WORKSPACE_QUEST_TODOS_DEF,
    GetCombinedTodosInput,
    ListWorkspaceQuestTodosInput,
    type CombinedQuestTodo,
    type CombinedSessionTodo,
    type CombinedTodosSource,
    type WorkspaceQuestTodo,
    type WorkspaceTodosSource,
    getCombinedTodosImpl,
    listWorkspaceQuestTodosImpl,
} from './cross-cutting-todo-tools';

const liveCombinedTodosSource: CombinedTodosSource = {
    questTodos(questId): CombinedQuestTodo[] {
        return questTodo.readAllTodos(questId).map((t) => ({
            id: t.id, title: t.title, description: t.description,
            status: t.status, priority: t.priority, tags: t.tags,
            sourceFile: t._sourceFile,
        }));
    },
    sessionTodos(): CombinedSessionTodo[] {
        try {
            return SessionTodoStore.instance.getAll().todos.map((t) => ({
                id: t.id, title: t.title, details: t.details,
                status: t.status, priority: t.priority, tags: t.tags,
                source: t.source,
            }));
        } catch {
            return [];   // session store not initialised — return empty
        }
    },
};

const liveWorkspaceTodosSource: WorkspaceTodosSource = {
    listAll(): WorkspaceQuestTodo[] {
        // Every quest under `_ai/quests/`: the quest folder as questId, the file relative to it (qr15).
        return questTodo.readWorkspaceQuestTodos().map(({ questId, sourceFile, todo: t }) => ({
            id: t.id, title: t.title, description: t.description,
            status: t.status, priority: t.priority, tags: t.tags,
            sourceFile, questId,
        }));
    },
};

export const GET_ALL_TODOS_TOOL: SharedToolDefinition<GetCombinedTodosInput> = {
    ...GET_COMBINED_TODOS_DEF,
    execute: (input) => getCombinedTodosImpl(liveCombinedTodosSource, input),
};

export const WORKSPACE_TODO_LIST_TOOL_NEW: SharedToolDefinition<ListWorkspaceQuestTodosInput> = {
    ...LIST_WORKSPACE_QUEST_TODOS_DEF,
    execute: (input) => listWorkspaceQuestTodosImpl(liveWorkspaceTodosSource, input),
};

// getTodo / createTodo / updateTodo / moveTodo bridged to quest-todo-tools.ts impls.

export const GET_TODO_TOOL: SharedToolDefinition<GetQuestTodoInput> = {
    ...GET_QUEST_TODO_DEF,
    execute: (input) => getQuestTodoImpl(liveQuestTodoDeps, input),
};

export const CREATE_TODO_TOOL: SharedToolDefinition<CreateQuestTodoInput> = {
    ...CREATE_QUEST_TODO_DEF,
    execute: (input) => createQuestTodoImpl(liveQuestTodoDeps, input),
};

export const UPDATE_TODO_TOOL: SharedToolDefinition<UpdateQuestTodoInput> = {
    ...UPDATE_QUEST_TODO_DEF,
    execute: (input) => updateQuestTodoImpl(liveQuestTodoDeps, input),
};

/** What tomAi_moveToProduct and the todo panel's Move to product… read beside the todo store (01b_rcy4). */
export const liveMoveToProductDeps: QuestTodoToolsDeps & MoveToProductDeps = {
    ...liveQuestTodoDeps,
    questProducts: (questId) => {
        // eslint-disable-next-line @typescript-eslint/no-require-imports
        const { readQuestProducts } = require('../utils/questProducts') as typeof import('../utils/questProducts');
        const questsRoot = WsPaths.ai('quests');
        return questsRoot ? readQuestProducts(questsRoot, questId).map((p) => p.id) : [];
    },
    releaseInWork: (questId, release) => {
        // eslint-disable-next-line @typescript-eslint/no-require-imports
        const { releaseInWork } = require('./product-tools') as typeof import('./product-tools');
        return questTodo.readAllTodos(questId).some((t) => (t as { group_kind?: string }).group_kind === 'release'
            && (t as { release?: string }).release === release && releaseInWork(t as never));
    },
};

export const MOVE_TO_PRODUCT_TOOL: SharedToolDefinition<MoveToProductInput> = {
    ...MOVE_TO_PRODUCT_TOOL_DEF,
    execute: (input) => moveToProductImpl(liveMoveToProductDeps, input),
};

export const TRANSFER_TODOS_LIVE_TOOL: SharedToolDefinition<TransferTodosInput> = {
    ...TRANSFER_TODOS_TOOL,
    execute: (input) => transferTodosImpl({
        questExists: (q) => questTodo.questExists(q),
        questTodoSourcePath: (q, id, file) => questTodo.questTodoSourcePath(q, id, file),
        workspaceTodoPath: () => questTodo.todoDestinationPath({ kind: 'workspace' }),
        move: (src, id, dest, origin) => questTodo.moveTodoToDestination(src, id, dest, origin),
        groupMembers: (q, ids) => questTodo.groupMembersToMove(q, ids),
        fixReferences: (from, to, moves) => questTodo.fixCrossQuestReferences(from, to, moves),
        onMutate: () => toolPort('refreshSessionTodoPanel')(),
    }, input),
};

export const RENAME_TODO_PREFIX_LIVE_TOOL: SharedToolDefinition<RenameTodoPrefixInput> = {
    ...RENAME_TODO_PREFIX_TOOL,
    execute: (input) => renameTodoPrefixImpl({
        questExists: (q) => questTodo.questExists(q),
        renameTodoPrefix: (q, from, to, opts) => questTodo.renameTodoPrefix(q, from, to, opts),
        onMutate: () => toolPort('refreshSessionTodoPanel')(),
    }, input),
};

export const RENAME_QUEST_TODO_LIVE_TOOL: SharedToolDefinition<RenameQuestTodoInput> = {
    ...RENAME_QUEST_TODO_TOOL,
    execute: (input) => renameQuestTodoImpl({
        questExists: (q) => questTodo.questExists(q),
        renameQuestTodo: (q, oldId, newId, opts) => questTodo.renameQuestTodo(q, oldId, newId, opts),
        onMutate: () => toolPort('refreshSessionTodoPanel')(),
    }, input),
};

export const MOVE_TODO_TOOL: SharedToolDefinition<MoveQuestTodoInput> = {
    ...MOVE_QUEST_TODO_DEF,
    execute: (input) => moveQuestTodoImpl(liveQuestTodoDeps, input),
};

// ============================================================================
// §1.4  Window Session Todo Tools — relocated to `session-todo-tools.ts`
//       (vscode-free impls + narrow `SessionTodoStoreAccess` dep). The
//       bridge below wires the live SessionTodoStore + side-effect hooks
//       (the tool port `refreshSessionTodoPanel`); delete moves the todo to the -deleted /
//       -archived sibling file via the tool port `deleteSessionTodo` (TRA03).
// ============================================================================

import {
    ADD_SESSION_TODO_TOOL as ADD_SESSION_TODO_DEF,
    LIST_SESSION_TODOS_TOOL as LIST_SESSION_TODOS_DEF,
    GET_ALL_SESSION_TODOS_TOOL as GET_ALL_SESSION_TODOS_DEF,
    UPDATE_SESSION_TODO_TOOL as UPDATE_SESSION_TODO_DEF,
    DELETE_SESSION_TODO_TOOL as DELETE_SESSION_TODO_DEF,
    SessionTodoAddInput,
    SessionTodoListInput,
    SessionTodoGetAllInput,
    SessionTodoUpdateInput,
    SessionTodoDeleteInput,
    type SessionTodoStoreAccess,
    type SessionTodoToolsDeps,
    addSessionTodoImpl,
    listSessionTodosImpl,
    getAllSessionTodosImpl,
    updateSessionTodoImpl,
    deleteSessionTodoImpl,
} from './session-todo-tools';

const liveSessionTodoStore: SessionTodoStoreAccess = {
    add(input) {
        const item = SessionTodoStore.instance.add(input.title, 'agent', {
            details: input.details,
            priority: input.priority,
            tags: input.tags,
        });
        // The store returns a wider SessionTodoItem; project to the tool snapshot.
        return {
            id: item.id, title: item.title, details: item.details,
            priority: item.priority, tags: item.tags, status: item.status,
            createdAt: item.createdAt, updatedAt: item.updatedAt,
        };
    },
    list(filter) {
        return SessionTodoStore.instance.list(filter).map((i) => ({
            id: i.id, title: i.title, details: i.details,
            priority: i.priority, tags: i.tags, status: i.status,
            createdAt: i.createdAt, updatedAt: i.updatedAt,
        }));
    },
    getAll() {
        const all = SessionTodoStore.instance.getAll();
        return {
            session: all.session,
            todos: all.todos.map((i) => ({
                id: i.id, title: i.title, details: i.details,
                priority: i.priority, tags: i.tags, status: i.status,
                createdAt: i.createdAt, updatedAt: i.updatedAt,
            })),
            count: all.count,
            pendingCount: all.pendingCount,
        };
    },
    update(id, updates) {
        const updated = SessionTodoStore.instance.update(id, updates);
        if (!updated) { return undefined; }
        return {
            id: updated.id, title: updated.title, details: updated.details,
            priority: updated.priority, tags: updated.tags, status: updated.status,
            createdAt: updated.createdAt, updatedAt: updated.updatedAt,
        };
    },
    // TRA03: deleting via the tool moves the todo to the -deleted / -archived
    // sibling of the session file (no soft-cancel, no backup copy).
    delete(id) { return toolPort('deleteSessionTodo')(id); },
};

const liveSessionTodoDeps: SessionTodoToolsDeps = {
    store: liveSessionTodoStore,
    onMutate: () => toolPort('refreshSessionTodoPanel')(),
};

export const SESSION_TODO_ADD_TOOL: SharedToolDefinition<SessionTodoAddInput> = {
    ...ADD_SESSION_TODO_DEF,
    execute: (input) => addSessionTodoImpl(liveSessionTodoDeps, input),
};
export const SESSION_TODO_LIST_TOOL: SharedToolDefinition<SessionTodoListInput> = {
    ...LIST_SESSION_TODOS_DEF,
    execute: (input) => listSessionTodosImpl(liveSessionTodoDeps, input),
};
export const SESSION_TODO_GET_ALL_TOOL: SharedToolDefinition<SessionTodoGetAllInput> = {
    ...GET_ALL_SESSION_TODOS_DEF,
    execute: (input) => getAllSessionTodosImpl(liveSessionTodoDeps, input),
};
export const SESSION_TODO_UPDATE_TOOL: SharedToolDefinition<SessionTodoUpdateInput> = {
    ...UPDATE_SESSION_TODO_DEF,
    execute: (input) => updateSessionTodoImpl(liveSessionTodoDeps, input),
};
export const SESSION_TODO_DELETE_TOOL: SharedToolDefinition<SessionTodoDeleteInput> = {
    ...DELETE_SESSION_TODO_DEF,
    execute: (input) => deleteSessionTodoImpl(liveSessionTodoDeps, input),
};

// ============================================================================
// Prompt Queue Tools (14) — relocated to `prompt-queue-tools.ts` (vscode-free
// impls + narrow `PromptQueueAccess` dep) by the entry #18 coverage refactor.
// The bridge below wires the live `PromptQueueManager.instance` to the
// interface so the impls work against real queue state.
// ============================================================================

import {
    ADD_QUEUE_ITEM_TOOL as ADD_QUEUE_ITEM_DEF,
    LIST_QUEUE_TOOL as LIST_QUEUE_DEF,
    SEND_QUEUED_PROMPT_TOOL as SEND_QUEUED_PROMPT_DEF,
    RESEND_QUEUE_ITEM_TOOL as RESEND_QUEUE_ITEM_DEF,
    SET_QUEUE_ITEM_STATUS_TOOL as SET_QUEUE_ITEM_STATUS_DEF,
    UPDATE_QUEUE_ITEM_TOOL as UPDATE_QUEUE_ITEM_DEF,
    REMOVE_QUEUE_ITEM_TOOL as REMOVE_QUEUE_ITEM_DEF,
    ADD_QUEUE_PRE_PROMPT_TOOL as ADD_QUEUE_PRE_PROMPT_DEF,
    UPDATE_QUEUE_PRE_PROMPT_TOOL as UPDATE_QUEUE_PRE_PROMPT_DEF,
    REMOVE_QUEUE_PRE_PROMPT_TOOL as REMOVE_QUEUE_PRE_PROMPT_DEF,
    ADD_QUEUE_FOLLOW_UP_TOOL as ADD_QUEUE_FOLLOW_UP_DEF,
    UPDATE_QUEUE_FOLLOW_UP_TOOL as UPDATE_QUEUE_FOLLOW_UP_DEF,
    REMOVE_QUEUE_FOLLOW_UP_TOOL as REMOVE_QUEUE_FOLLOW_UP_DEF,
    AddQueueItemInput,
    ListQueueInput,
    SendQueuedPromptInput,
    ResendQueueItemInput,
    SetQueueItemStatusInput,
    UpdateQueueItemInput,
    RemoveQueueItemInput,
    AddQueuePrePromptInput,
    UpdateQueuePrePromptInput,
    RemoveQueuePrePromptInput,
    AddQueueFollowUpInput,
    UpdateQueueFollowUpInput,
    RemoveQueueFollowUpInput,
    type PromptQueueAccess,
    type QueueItemSnapshot,
    type FollowUpItem,
    addQueueItemImpl,
    listQueueImpl,
    sendQueuedPromptImpl,
    resendQueueItemImpl,
    setQueueItemStatusImpl,
    updateQueueItemImpl,
    removeQueueItemImpl,
    addQueuePrePromptImpl,
    updateQueuePrePromptImpl,
    removeQueuePrePromptImpl,
    addQueueFollowUpImpl,
    updateQueueFollowUpImpl,
    removeQueueFollowUpImpl,
    projectQueueItem,
} from './prompt-queue-tools';

// Lazy-import the manager so we don't pay the module-load cost when
// the queue isn't in use. Same dynamic-import pattern the previous
// impls used.
async function getQueueManager() {
    const { PromptQueueManager } = await import('../managers/promptQueueManager.js');
    return PromptQueueManager.instance;
}

/** The queue item as the tools see it — every snapshot field (projectQueueItem holds the list). */
const projectItem = (item: object): QueueItemSnapshot => {
    const projected = projectQueueItem(item);
    // Until it starts: the work type it would get (05_cex3).
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const line = (require('../managers/promptQueueManager.js') as typeof import('../managers/promptQueueManager')).PromptQueueManager.instance?.workTypeLineOf(item as never);
    return line ? { ...projected, workTypeLine: line } : projected;
};

export const livePromptQueueAccess: PromptQueueAccess = {
    items(): QueueItemSnapshot[] {
        // Synchronous getter — read the manager once at module load and
        // proxy. Using a `Promise.resolve` here would break the interface;
        // the manager is a singleton + the module-level `instance` is
        // synchronous, so we wrap it lazily via require at call time.
        // eslint-disable-next-line @typescript-eslint/no-require-imports
        const PromptQueueManager = require('../managers/promptQueueManager.js').PromptQueueManager;
        const manager = PromptQueueManager.instance;
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        return (manager.items as any[]).map((item) => {
            const projected = projectItem(item);
            // The profile of a walk's running iteration, when its todo names one (vscimpb174).
            const iterationProfile = manager.iterationTodoProfileOf?.(item.id) as string | undefined;
            // Why the send gate holds it (02_cex4: the informed session's read-in, what-changed prompts, compaction).
            const sendGate = manager.sendGateOf?.(item) as string | undefined;
            // A process item (04_cex5): where its process stands.
            const processPosition = item.process ? manager.processPositionOf?.(item) as string | undefined : undefined;
            return { ...projected, ...(iterationProfile ? { iterationProfile } : {}), ...(sendGate ? { sendGate } : {}), ...(processPosition ? { processPosition } : {}) };
        });
    },
    autoSendEnabled() {
        // eslint-disable-next-line @typescript-eslint/no-require-imports
        return require('../managers/promptQueueManager.js').PromptQueueManager.instance.autoSendEnabled;
    },
    pendingCount() {
        // eslint-disable-next-line @typescript-eslint/no-require-imports
        return require('../managers/promptQueueManager.js').PromptQueueManager.instance.pendingCount;
    },
    getById(id) {
        // eslint-disable-next-line @typescript-eslint/no-require-imports
        const item = require('../managers/promptQueueManager.js').PromptQueueManager.instance.getById(id);
        return item ? projectItem(item) : undefined;
    },
    async enqueue(input): Promise<QueueItemSnapshot> {
        const m = await getQueueManager();
        const item = await m.enqueue(input);
        return projectItem(item);
    },
    callerQueuedBy: liveCallerQueuedBy,
    moveItemToRun(id, run) {
        // eslint-disable-next-line @typescript-eslint/no-require-imports
        return (require('../managers/promptQueueManager.js').PromptQueueManager.instance as import('../managers/promptQueueManager').PromptQueueManager).moveItemToRun(id, run);
    },
    runs() {
        // The quest's process runs: a named run must be one of them.
        // eslint-disable-next-line @typescript-eslint/no-require-imports
        const store = require('../managers/processStateStore.js').ProcessStateStore.instance as { runs(): Array<{ run: string }> } | undefined;
        return store ? store.runs().map((r) => r.run) : ['default'];
    },
    runSettings(run) {
        // eslint-disable-next-line @typescript-eslint/no-require-imports
        const m = require('../managers/promptQueueManager.js').PromptQueueManager.instance as import('../managers/promptQueueManager').PromptQueueManager;
        const name = run ?? m.windowRun;
        const known = new Set(['default', ...m.allRunQueueSettings().map((r) => r.run), ...m.items.map((i) => i.processRun?.run ?? i.run ?? 'default')]);
        return {
            run: name,
            settings: { ...m.runQueueSettings(name) },
            runs: [...known].sort().map((r) => ({ run: r, autoSend: m.runQueueSettings(r).autoSend })),
        };
    },
    remove(id) {
        // Synchronous, like the other accessors: a manager that is not running
        // throws here, so the tool answers the error instead of `ok` (and no
        // rejection is left unhandled).
        // eslint-disable-next-line @typescript-eslint/no-require-imports
        require('../managers/promptQueueManager.js').PromptQueueManager.instance.remove(id);
    },
    setStatus(id, status) {
        // eslint-disable-next-line @typescript-eslint/no-require-imports
        return require('../managers/promptQueueManager.js').PromptQueueManager.instance.setStatus(id, status);
    },
    async updateText(id, text) { await (await getQueueManager()).updateText(id, text); },
    async updateItemTemplate(id, opts) { await (await getQueueManager()).updateItemTemplate(id, opts); },
    updateItemRepetition(id, opts) {
        // eslint-disable-next-line @typescript-eslint/no-require-imports
        require('../managers/promptQueueManager.js').PromptQueueManager.instance.updateItemRepetition(id, opts);
    },
    groupMembers(id) {
        // eslint-disable-next-line @typescript-eslint/no-require-imports
        return require('../managers/promptQueueManager.js').PromptQueueManager.instance.groupMembers(id);
    },
    setGroupSelection(id, change) {
        // eslint-disable-next-line @typescript-eslint/no-require-imports
        return require('../managers/promptQueueManager.js').PromptQueueManager.instance.setGroupSelection(id, change);
    },
    letNextGoFirst(id) {
        // eslint-disable-next-line @typescript-eslint/no-require-imports
        return require('../managers/promptQueueManager.js').PromptQueueManager.instance.letNextGoFirst(id);
    },
    updateItemTransport(id, opts) {
        // eslint-disable-next-line @typescript-eslint/no-require-imports
        require('../managers/promptQueueManager.js').PromptQueueManager.instance.updateItemTransport(id, opts);
    },
    updateItemSession(id, session) {
        // eslint-disable-next-line @typescript-eslint/no-require-imports
        return require('../managers/promptQueueManager.js').PromptQueueManager.instance.updateItemSession(id, session);
    },
    checkWorkTypePin(item, pin) {
        // eslint-disable-next-line @typescript-eslint/no-require-imports
        return (require('../managers/promptQueueManager.js') as typeof import('../managers/promptQueueManager')).PromptQueueManager.instance.checkWorkTypePin(item, pin, 'agent');
    },
    updateItemWorkType(id, pin, choice) {
        // eslint-disable-next-line @typescript-eslint/no-require-imports
        return (require('../managers/promptQueueManager.js') as typeof import('../managers/promptQueueManager')).PromptQueueManager.instance.updateItemWorkType(id, pin, choice);
    },
    processChoiceRefusal(unit, run, process) {
        const quest = WsPaths.getWorkspaceQuestId() || '';
        // eslint-disable-next-line @typescript-eslint/no-require-imports
        return (require('./workTypeStartLive.js') as typeof import('./workTypeStartLive')).processChoiceRefusalFor(quest, unit, run, process);
    },
    windowRun() {
        // eslint-disable-next-line @typescript-eslint/no-require-imports
        return (require('../managers/processStateStore.js') as typeof import('../managers/processStateStore')).ProcessStateStore.instance?.currentRun ?? 'default';
    },
    updateItemRole(id, role) {
        // eslint-disable-next-line @typescript-eslint/no-require-imports
        return require('../managers/promptQueueManager.js').PromptQueueManager.instance.updateItemRole(id, role);
    },
    updateItemGuidelines(id, guidelines) {
        // eslint-disable-next-line @typescript-eslint/no-require-imports
        return require('../managers/promptQueueManager.js').PromptQueueManager.instance.updateItemGuidelines(id, guidelines);
    },
    rolesDir: () => WsPaths.ai('roles'),
    aspectSections: liveSectionsReader,
    guidelineWarnings: (itemId) => liveGuidelineWarnings({ itemId }),
    questExists(quest) {
        const folder = WsPaths.ai('quests', quest);
        return !!folder && fs.existsSync(folder) && fs.statSync(folder).isDirectory();
    },
    questRunExists(quest, run) {
        // eslint-disable-next-line @typescript-eslint/no-require-imports
        return (require('../managers/promptQueueManager.js') as typeof import('../managers/promptQueueManager')).questRunExists(quest, run);
    },
    currentQuest() {
        return WsPaths.getWorkspaceQuestId() || 'default';
    },
    crossQuestWarning(repeatCount, todoIdPattern) {
        // Another quest's live item already covering what this item queues here (xqref1).
        const quest = WsPaths.getWorkspaceQuestId() || 'default';
        // eslint-disable-next-line @typescript-eslint/no-require-imports -- read on use
        const { queueRequestOf } = require('../utils/crossQuestTodos') as typeof import('../utils/crossQuestTodos');
        const request = queueRequestOf(repeatCount, todoIdPattern, quest);
        // eslint-disable-next-line @typescript-eslint/no-require-imports -- the window states and every quest's files, read on use
        return request ? (require('../services/crossQuestTodosLive') as typeof import('../services/crossQuestTodosLive')).liveCrossQuestConflicts(quest, request).warning : undefined;
    },
    todoQueueItem(kind, id) {
        // A TODO / GROUP item of the window's quest (vscimpb127); its default text is the walk prompt.
        const quest = WsPaths.getWorkspaceQuestId() || 'default';
        const spec = todoQueueItemSpec(kind, quest, id, questTodo.findTodoById(quest, id));
        const dirs = groupPromptDirs(quest);
        const walkPrompt = effectiveGroupDefault(dirs ? readGroupPrompts(dirs) : []).text;
        return { spec, text: kind === 'todo' ? todoItemPromptText(walkPrompt) : walkPrompt };
    },
    updateItemDoneNotification(id, patch) {
        // eslint-disable-next-line @typescript-eslint/no-require-imports
        return require('../managers/promptQueueManager.js').PromptQueueManager.instance.updateItemDoneNotification(id, patch);
    },
    addPrePrompt(id, text, template, opts) {
        // eslint-disable-next-line @typescript-eslint/no-require-imports
        return require('../managers/promptQueueManager.js').PromptQueueManager.instance.addPrePrompt(id, text, template, opts);
    },
    updatePrePrompt(id, index, opts) {
        // eslint-disable-next-line @typescript-eslint/no-require-imports
        return require('../managers/promptQueueManager.js').PromptQueueManager.instance.updatePrePrompt(id, index, opts);
    },
    removePrePrompt(id, index) {
        // eslint-disable-next-line @typescript-eslint/no-require-imports
        return require('../managers/promptQueueManager.js').PromptQueueManager.instance.removePrePrompt(id, index);
    },
    addFollowUpPrompt(id, opts) {
        // eslint-disable-next-line @typescript-eslint/no-require-imports
        return require('../managers/promptQueueManager.js').PromptQueueManager.instance.addFollowUpPrompt(id, opts) as FollowUpItem | undefined;
    },
    updateFollowUpPrompt(id, fuId, opts) {
        // eslint-disable-next-line @typescript-eslint/no-require-imports
        return require('../managers/promptQueueManager.js').PromptQueueManager.instance.updateFollowUpPrompt(id, fuId, opts);
    },
    removeFollowUpPrompt(id, fuId) {
        // eslint-disable-next-line @typescript-eslint/no-require-imports
        return require('../managers/promptQueueManager.js').PromptQueueManager.instance.removeFollowUpPrompt(id, fuId);
    },
    async sendQueuedPrompt(selector) {
        const item = await (await getQueueManager()).sendQueuedPrompt(selector);
        return item ? projectItem(item) : null;
    },
    async resendLastPrompt(id) { await (await getQueueManager()).resendLastPrompt(id); },
    async continueOnProfile(id, profileId) { await (await getQueueManager()).continueOnProfile(id, profileId); },
    async retryAllWaiting(opts) { return (await getQueueManager()).retryAllWaiting(opts); },
    missingApiKeyWarnings(id) {
        // eslint-disable-next-line @typescript-eslint/no-require-imports
        return require('../managers/promptQueueManager.js').PromptQueueManager.instance.missingApiKeyWarnings(id);
    },
};

// Clone-and-override the 14 imported defs to wire the live executor.
// Names match the legacy ALL_SHARED_TOOLS spread so registration is unchanged.
export const ADD_TO_PROMPT_QUEUE_TOOL: SharedToolDefinition<AddQueueItemInput> = {
    ...ADD_QUEUE_ITEM_DEF,
    execute: (input) => addQueueItemImpl(livePromptQueueAccess, input),
};
export const QUEUE_LIST_TOOL: SharedToolDefinition<ListQueueInput> = {
    ...LIST_QUEUE_DEF,
    execute: (input) => listQueueImpl(livePromptQueueAccess, input),
};
export const SEND_QUEUED_PROMPT_TOOL: SharedToolDefinition<SendQueuedPromptInput> = {
    ...SEND_QUEUED_PROMPT_DEF,
    execute: (input) => sendQueuedPromptImpl(livePromptQueueAccess, input),
};
export const QUEUE_RESEND_TOOL: SharedToolDefinition<ResendQueueItemInput> = {
    ...RESEND_QUEUE_ITEM_DEF,
    execute: (input) => resendQueueItemImpl(livePromptQueueAccess, input),
};
export const QUEUE_SET_STATUS_TOOL: SharedToolDefinition<SetQueueItemStatusInput> = {
    ...SET_QUEUE_ITEM_STATUS_DEF,
    execute: (input) => setQueueItemStatusImpl(livePromptQueueAccess, input),
};
export const QUEUE_UPDATE_ITEM_TOOL: SharedToolDefinition<UpdateQueueItemInput> = {
    ...UPDATE_QUEUE_ITEM_DEF,
    execute: (input) => updateQueueItemImpl(livePromptQueueAccess, input),
};
export const QUEUE_REMOVE_ITEM_TOOL: SharedToolDefinition<RemoveQueueItemInput> = {
    ...REMOVE_QUEUE_ITEM_DEF,
    execute: (input) => removeQueueItemImpl(livePromptQueueAccess, input),
};
export const ADD_PRE_PROMPT_TOOL: SharedToolDefinition<AddQueuePrePromptInput> = {
    ...ADD_QUEUE_PRE_PROMPT_DEF,
    execute: (input) => addQueuePrePromptImpl(livePromptQueueAccess, input),
};
export const UPDATE_PRE_PROMPT_TOOL: SharedToolDefinition<UpdateQueuePrePromptInput> = {
    ...UPDATE_QUEUE_PRE_PROMPT_DEF,
    execute: (input) => updateQueuePrePromptImpl(livePromptQueueAccess, input),
};
export const REMOVE_PRE_PROMPT_TOOL: SharedToolDefinition<RemoveQueuePrePromptInput> = {
    ...REMOVE_QUEUE_PRE_PROMPT_DEF,
    execute: (input) => removeQueuePrePromptImpl(livePromptQueueAccess, input),
};
export const ADD_FOLLOW_UP_PROMPT_TOOL: SharedToolDefinition<AddQueueFollowUpInput> = {
    ...ADD_QUEUE_FOLLOW_UP_DEF,
    execute: (input) => addQueueFollowUpImpl(livePromptQueueAccess, input),
};
export const QUEUE_UPDATE_FOLLOW_UP_TOOL: SharedToolDefinition<UpdateQueueFollowUpInput> = {
    ...UPDATE_QUEUE_FOLLOW_UP_DEF,
    execute: (input) => updateQueueFollowUpImpl(livePromptQueueAccess, input),
};
export const QUEUE_REMOVE_FOLLOW_UP_TOOL: SharedToolDefinition<RemoveQueueFollowUpInput> = {
    ...REMOVE_QUEUE_FOLLOW_UP_DEF,
    execute: (input) => removeQueueFollowUpImpl(livePromptQueueAccess, input),
};

// ============================================================================
// tomAi_sendItemToQuest — the queue of another quest's window (send-to-quest-tools.ts)
// ============================================================================

import { queuedByFromFiledBy, type QueuedBy } from '../utils/queuedBy';
import { SEND_ITEM_TO_QUEST_TOOL as SEND_ITEM_TO_QUEST_DEF, sendItemToQuestImpl, type QuestSendAccess, type SendItemToQuestInput } from './send-to-quest-tools';

/** The calling agent's quest, run and session, as `filed_by` records them: the `queuedBy` of what it queues. */
function liveCallerQueuedBy(): QueuedBy | undefined {
    return queuedByFromFiledBy(questTodo.currentTodoFiledBy());
}

export const liveQuestSendAccess: QuestSendAccess = {
    callerQueuedBy: liveCallerQueuedBy,
    currentQuest: () => WsPaths.getWorkspaceQuestId() || undefined,
    findTodo: (quest, id) => questTodo.findTodoById(quest, id),
    processChoiceRefusal: (quest, unit, run, process) => {
        // eslint-disable-next-line @typescript-eslint/no-require-imports
        return (require('./workTypeStartLive.js') as typeof import('./workTypeStartLive')).processChoiceRefusalFor(quest, unit, run, process, false);
    },
    currentRun: () => {
        // eslint-disable-next-line @typescript-eslint/no-require-imports
        const { ProcessStateStore } = require('../managers/processStateStore') as typeof import('../managers/processStateStore');
        return ProcessStateStore.instance?.currentRun ?? 'default';
    },
    runExists: (quest, run) => {
        // eslint-disable-next-line @typescript-eslint/no-require-imports
        const { questRunExists } = require('../managers/promptQueueManager') as typeof import('../managers/promptQueueManager');
        // eslint-disable-next-line @typescript-eslint/no-require-imports
        const { pendingQuestRequests } = require('../services/windowRequests') as typeof import('../services/windowRequests');
        // eslint-disable-next-line @typescript-eslint/no-require-imports
        const { targetLaneKnown } = require('../utils/targetLanes') as typeof import('../utils/targetLanes');
        // A lane the target's window just created, or its inbox holds, counts too (lanevis1).
        return targetLaneKnown({
            storesName: questRunExists,
            sessionNames: (q) => { try { return liveQuestSendAccess.listSessions(q).map((r) => r.name); } catch { return []; } },
            windowStates: () => toolPort('windowStates')() as never,
            pendingRequests: (q) => pendingQuestRequests(q) as never,
            now: () => Date.now(),
        }, quest, run);
    },
    defaultTodoItemText: (quest, kind) => {
        // The target quest's walk prompt (its group prompts), as tomAi_addQueueItem's default for its own quest.
        const dirs = groupPromptDirs(quest);
        const walkPrompt = effectiveGroupDefault(dirs ? readGroupPrompts(dirs) : []).text;
        return kind === 'todo' ? todoItemPromptText(walkPrompt) : walkPrompt;
    },
    questExists: (quest) => {
        const folder = WsPaths.ai('quests', quest);
        return !!folder && fs.existsSync(folder) && fs.statSync(folder).isDirectory();
    },
    profileExists: (id) => {
        // eslint-disable-next-line @typescript-eslint/no-require-imports
        const { lookupProfile } = require('../utils/sessionSpecs') as typeof import('../utils/sessionSpecs');
        return !!lookupProfile(loadSendToChatConfig()?.anthropic as import('../utils/sessionSpecs').ProfileSection | undefined, id);
    },
    rolesDir: () => WsPaths.ai('roles'),
    aspectSections: liveSectionsReader,
    listSessions: (quest) => {
        // eslint-disable-next-line @typescript-eslint/no-require-imports
        const { TwoTierMemoryService } = require('../services/memory-service') as typeof import('../services/memory-service');
        // eslint-disable-next-line @typescript-eslint/no-require-imports
        const { listSessions } = require('../services/agentSdkSessionStore') as typeof import('../services/agentSdkSessionStore');
        return listSessions(TwoTierMemoryService.instance.agentSdkSessionsFolder(quest));
    },
    liveWindows: (quest) => {
        // eslint-disable-next-line @typescript-eslint/no-require-imports
        const { liveWindowsOf } = require('../utils/windowHeartbeat') as typeof import('../utils/windowHeartbeat');
        return liveWindowsOf(toolPort('windowStates')(), quest, Date.now()).map((w) => ({ windowId: w.windowId, workspace: w.workspace }));
    },
    sender: () => {
        // eslint-disable-next-line @typescript-eslint/no-require-imports
        return { windowId: answerWindowId(), host: require('os').hostname() as string };
    },
    deliver: (workspace, item) => {
        // eslint-disable-next-line @typescript-eslint/no-require-imports
        const { ensureQueueFolder } = require('../storage/queueFileStorage') as typeof import('../storage/queueFileStorage');
        // eslint-disable-next-line @typescript-eslint/no-require-imports
        const { inboxFileName, writeInboxFile } = require('../utils/questInbox') as typeof import('../utils/questInbox');
        const folder = ensureQueueFolder();
        if (!folder) { throw new Error('There is no queue folder (no workspace open).'); }
        // eslint-disable-next-line @typescript-eslint/no-require-imports
        const host = require('os').hostname() as string;
        // eslint-disable-next-line @typescript-eslint/no-require-imports
        const token = (require('crypto') as typeof import('crypto')).randomUUID().slice(0, 8);
        return writeInboxFile(folder, inboxFileName(host, workspace, new Date(), token), item);
    },
    now: () => new Date(),
};

export const SEND_ITEM_TO_QUEST_TOOL: SharedToolDefinition<SendItemToQuestInput> = {
    ...SEND_ITEM_TO_QUEST_DEF,
    execute: (input) => sendItemToQuestImpl(liveQuestSendAccess, input),
};

// ============================================================================
// tomAi_getQuestWindowStatus — the windows on this machine (quest-window-status-tools.ts)
// ============================================================================

import { GET_QUEST_WINDOW_STATUS_TOOL as GET_QUEST_WINDOW_STATUS_DEF, getQuestWindowStatusImpl, type GetQuestWindowStatusInput, type QuestWindowStatusAccess } from './quest-window-status-tools';
import { callerSession } from './session-param';
import { currentInteractionRun, currentQueueItemId } from '../services/userWaits';

const liveQuestWindowStatusAccess: QuestWindowStatusAccess = {
    questExists: (quest) => liveQuestSendAccess.questExists(quest),
    workspaceQuests: () => windowWorkspaceQuests(),
    snapshot: () => {
        // eslint-disable-next-line @typescript-eslint/no-require-imports
        const { profileKeyStates } = require('../utils/anthropicApiKeyCheck') as typeof import('../utils/anthropicApiKeyCheck');
        const section = loadSendToChatConfig()?.anthropic;
        return {
            states: toolPort('windowStates')(),
            sessionsOf: (quest) => liveQuestSendAccess.listSessions(quest),
            config: section as import('../utils/questWindowStatus').ProfileConfig | undefined,
            noApiKey: new Set(profileKeyStates(section as import('../utils/anthropicApiKeyCheck').AnthropicKeySection | undefined, process.env)
                .filter((p) => p.noApiKey).map((p) => p.id)),
            // eslint-disable-next-line @typescript-eslint/no-require-imports
            thisHost: require('os').hostname() as string,
            thisMachine: vscode.env.machineId.substring(0, 8),
            thisWindowId: answerWindowId(),
            nowMs: Date.now(),
            // eslint-disable-next-line @typescript-eslint/no-require-imports
            untakenOf: (windowId, quest) => (require('../services/windowRequests') as typeof import('../services/windowRequests')).untakenRequestCount(windowId, quest),
        };
    },
};

export const GET_QUEST_WINDOW_STATUS_TOOL: SharedToolDefinition<GetQuestWindowStatusInput> = {
    ...GET_QUEST_WINDOW_STATUS_DEF,
    execute: (input) => getQuestWindowStatusImpl(liveQuestWindowStatusAccess, input),
};

// ============================================================================
// Timed-request Tools (5) — relocated to `timed-request-tools.ts` (vscode-free
// impls + narrow `TimerEngineAccess` dep) by the entry #19 coverage refactor.
// Bridge wires the live `TimerEngine.instance` to the interface.
// ============================================================================

import {
    ADD_TIMED_REQUEST_TOOL as ADD_TIMED_REQUEST_DEF,
    LIST_TIMED_REQUESTS_TOOL as LIST_TIMED_REQUESTS_DEF,
    UPDATE_TIMED_REQUEST_TOOL as UPDATE_TIMED_REQUEST_DEF,
    REMOVE_TIMED_REQUEST_TOOL as REMOVE_TIMED_REQUEST_DEF,
    SET_TIMER_ENGINE_STATE_TOOL as SET_TIMER_ENGINE_STATE_DEF,
    AddTimedEntryInput,
    ListTimedRequestsInput,
    UpdateTimedRequestInput,
    RemoveTimedRequestInput,
    SetTimerEngineStateInput,
    type TimedQuestRouter,
    type TimerEngineAccess,
    addTimedRequestImpl,
    listTimedRequestsImpl,
    updateTimedRequestImpl,
    removeTimedRequestImpl,
    setTimerEngineStateImpl,
} from './timed-request-tools';
import { createTimedQuestRouter, projectTimedEntry } from './timedQuestRouting';

/** The timer engine of this window (managers/timerEngine.ts), loaded when first used. */
function timerEngine(): import('../managers/timerEngine').TimerEngine {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    return (require('../managers/timerEngine.js') as typeof import('../managers/timerEngine')).TimerEngine.instance;
}

/** How long a call naming another quest waits for that quest's window to answer. */
const TIMED_WINDOW_ANSWER_MS = 20_000;

/** A call naming another quest: through its open window, else into its store file (tools/timedQuestRouting.ts). */
const liveTimedQuestRouter: TimedQuestRouter = createTimedQuestRouter({
    currentQuest: () => WsPaths.getWorkspaceQuestId() || undefined,
    questExists: (quest) => liveQuestSendAccess.questExists(quest),
    windowOpen: (quest) => liveQuestSendAccess.liveWindows(quest).length > 0,
    askWindow: async (quest, tool, input) => {
        // eslint-disable-next-line @typescript-eslint/no-require-imports
        const requests = require('../services/windowRequests') as typeof import('../services/windowRequests');
        const handle = requests.postWindowRequest({ quest }, { type: 'timedRequest', tool, input }, { reply: true, watch: false });
        if (!handle) { return { error: 'the request could not be written' }; }
        const until = Date.now() + TIMED_WINDOW_ANSWER_MS;
        while (Date.now() < until) {
            await new Promise((r) => setTimeout(r, 200));
            const reply = requests.readRequestReply(handle);
            if (reply) { return reply.ok && reply.detail ? { json: reply.detail } : { error: reply.error ?? 'no answer' }; }
        }
        requests.withdrawWindowRequest(handle);
        return { error: `no answer within ${TIMED_WINDOW_ANSWER_MS / 1000} s (the request was withdrawn)` };
    },
    readStore: (quest) => {
        const file = questTimedStoreFile(quest);
        if (!file || !fs.existsSync(file)) { return undefined; }
        // eslint-disable-next-line @typescript-eslint/no-require-imports
        return (require('yaml') as typeof import('yaml')).parse(fs.readFileSync(file, 'utf8'));
    },
    writeStore: (quest, data) => {
        const file = questTimedStoreFile(quest);
        if (!file) { throw new Error('no panel storage folder: the quest\'s timed store cannot be written'); }
        fs.mkdirSync(path.dirname(file), { recursive: true });
        // eslint-disable-next-line @typescript-eslint/no-require-imports
        fs.writeFileSync(file, (require('yaml') as typeof import('yaml')).stringify({ updated: new Date().toISOString(), ...data }), 'utf8');
    },
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    newId: () => (require('crypto') as typeof import('crypto')).randomUUID(),
});

/** The store file of `quest`'s timed requests on this host (utils/panelYamlStore.ts names this window's the same way). */
function questTimedStoreFile(quest: string): string | undefined {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const { getStorageFolder } = require('../utils/panelYamlStore') as typeof import('../utils/panelYamlStore');
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const { buildHostPrefixedPanelFileName } = require('../utils/queueStep5Utils') as typeof import('../utils/queueStep5Utils');
    const folder = getStorageFolder();
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    return folder ? path.join(folder, buildHostPrefixedPanelFileName((require('os') as typeof import('os')).hostname(), quest, 'timed')) : undefined;
}

/** The timed-request tools' access to this window's timer. */
export const liveTimerEngineAccess: TimerEngineAccess = {
    entries: () => timerEngine().entries.map(projectTimedEntry),
    isTimerActivated: () => timerEngine().timerActivated,
    setTimerActivated: (v: boolean) => { timerEngine().timerActivated = v; },
    getEntry: (id: string) => {
        const e = timerEngine().getEntry(id);
        return e ? projectTimedEntry(e) : undefined;
    },
    addEntry: (spec) => projectTimedEntry(timerEngine().addEntry(spec as unknown as import('../managers/timerEngine').TimedRequestSpec)),
    updateEntry: (id: string, patch) => {
        timerEngine().updateEntry(id, patch as unknown as import('../managers/timerEngine').TimedRequestPatch);
        const updated = timerEngine().getEntry(id);
        return updated ? projectTimedEntry(updated) : undefined;
    },
    removeEntry: (id: string): boolean => {
        const existed = !!timerEngine().getEntry(id);
        timerEngine().removeEntry(id);
        return existed;
    },
    groups: () => timerEngine().groups.map((g) => ({ ...g })),
    setGroup: (name, patch) => ({ ...timerEngine().setGroup(name, patch) }),
    removeGroup: (name) => timerEngine().removeGroup(name),
    router: liveTimedQuestRouter,
};

export const ADD_TIMED_REQUEST_TOOL: SharedToolDefinition<AddTimedEntryInput> = {
    ...ADD_TIMED_REQUEST_DEF,
    execute: (input) => addTimedRequestImpl(liveTimerEngineAccess, input),
};
export const TIMED_LIST_TOOL: SharedToolDefinition<ListTimedRequestsInput> = {
    ...LIST_TIMED_REQUESTS_DEF,
    execute: (input) => listTimedRequestsImpl(liveTimerEngineAccess, input),
};
export const TIMED_UPDATE_ENTRY_TOOL: SharedToolDefinition<UpdateTimedRequestInput> = {
    ...UPDATE_TIMED_REQUEST_DEF,
    execute: (input) => updateTimedRequestImpl(liveTimerEngineAccess, input),
};
export const TIMED_REMOVE_ENTRY_TOOL: SharedToolDefinition<RemoveTimedRequestInput> = {
    ...REMOVE_TIMED_REQUEST_DEF,
    execute: (input) => removeTimedRequestImpl(liveTimerEngineAccess, input),
};
export const TIMED_SET_ENGINE_STATE_TOOL: SharedToolDefinition<SetTimerEngineStateInput> = {
    ...SET_TIMER_ENGINE_STATE_DEF,
    execute: (input) => setTimerEngineStateImpl(liveTimerEngineAccess, input),
};

// ============================================================================
// Prompt Templates (4) — relocated to `prompt-template-tools.ts` (vscode-free
// impls + narrow `PromptTemplateStore` dep) by the entry #20 coverage refactor.
// The bridge below wires `loadSendToChatConfig`/`saveSendToChatConfig` to the
// interface; each operation reloads the config so concurrent edits from other
// panels are picked up.
// ============================================================================

import {
    LIST_PROMPT_TEMPLATES_TOOL as LIST_PROMPT_TEMPLATES_DEF,
    CREATE_PROMPT_TEMPLATE_TOOL as CREATE_PROMPT_TEMPLATE_DEF,
    UPDATE_PROMPT_TEMPLATE_TOOL as UPDATE_PROMPT_TEMPLATE_DEF,
    DELETE_PROMPT_TEMPLATE_TOOL as DELETE_PROMPT_TEMPLATE_DEF,
    ListPromptTemplatesInput,
    CreatePromptTemplateInput,
    UpdatePromptTemplateInput,
    DeletePromptTemplateInput,
    type AnthropicTemplateEntry,
    type PromptTemplateStore,
    createPromptTemplateImpl,
    deletePromptTemplateImpl,
    listPromptTemplatesImpl,
    updatePromptTemplateImpl,
} from './prompt-template-tools';

interface TemplateStoreSession {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    config: any;
    anthropicList: AnthropicTemplateEntry[];
}

function openTemplateSession(): TemplateStoreSession | null {
    const config = loadSendToChatConfig();
    if (!config) { return null; }
    if (!config.anthropic) { config.anthropic = {}; }
    if (!Array.isArray(config.anthropic.userMessageTemplates)) { config.anthropic.userMessageTemplates = []; }
    return {
        config,
        anthropicList: config.anthropic.userMessageTemplates as AnthropicTemplateEntry[],
    };
}

const livePromptTemplateStore: PromptTemplateStore = {
    anthropic: {
        list() {
            const s = openTemplateSession();
            return s ? s.anthropicList : [];
        },
        find(id) {
            const s = openTemplateSession();
            return s?.anthropicList.find((t) => t.id === id);
        },
        add(entry) {
            const s = openTemplateSession();
            if (!s) { throw new Error('Send-to-chat config is not available.'); }
            s.anthropicList.push(entry);
            saveSendToChatConfig(s.config);
        },
        update(id, patch) {
            const s = openTemplateSession();
            if (!s) { return undefined; }
            const entry = s.anthropicList.find((t) => t.id === id);
            if (!entry) { return undefined; }
            if (patch.newId !== undefined && patch.newId !== entry.id) { entry.id = patch.newId; }
            if (patch.name !== undefined) { entry.name = patch.name; }
            if (patch.description !== undefined) { entry.description = patch.description || undefined; }
            if (patch.template !== undefined) { entry.template = patch.template; }
            if (patch.isDefault !== undefined) { entry.isDefault = patch.isDefault === true; }
            saveSendToChatConfig(s.config);
            return entry;
        },
        delete(id) {
            const s = openTemplateSession();
            if (!s) { return false; }
            const idx = s.anthropicList.findIndex((t) => t.id === id);
            if (idx < 0) { return false; }
            s.anthropicList.splice(idx, 1);
            saveSendToChatConfig(s.config);
            return true;
        },
        setDefault(id) {
            const s = openTemplateSession();
            if (!s) { return; }
            for (const t of s.anthropicList) { t.isDefault = (t.id === id); }
            saveSendToChatConfig(s.config);
        },
    },
};

export const LIST_PROMPT_TEMPLATES_TOOL: SharedToolDefinition<ListPromptTemplatesInput> = {
    ...LIST_PROMPT_TEMPLATES_DEF,
    execute: (input) => listPromptTemplatesImpl(livePromptTemplateStore, input),
};
export const CREATE_PROMPT_TEMPLATE_TOOL: SharedToolDefinition<CreatePromptTemplateInput> = {
    ...CREATE_PROMPT_TEMPLATE_DEF,
    execute: (input) => createPromptTemplateImpl(livePromptTemplateStore, input),
};
export const UPDATE_PROMPT_TEMPLATE_TOOL: SharedToolDefinition<UpdatePromptTemplateInput> = {
    ...UPDATE_PROMPT_TEMPLATE_DEF,
    execute: (input) => updatePromptTemplateImpl(livePromptTemplateStore, input),
};
export const DELETE_PROMPT_TEMPLATE_TOOL: SharedToolDefinition<DeletePromptTemplateInput> = {
    ...DELETE_PROMPT_TEMPLATE_DEF,
    execute: (input) => deletePromptTemplateImpl(livePromptTemplateStore, input),
};

// ============================================================================
// §1.5  Delete Quest Todo — bridged to `quest-todo-tools.ts` impl.
// ============================================================================

export const DELETE_TODO_TOOL: SharedToolDefinition<DeleteQuestTodoInput> = {
    ...DELETE_QUEST_TODO_DEF,
    execute: (input) => deleteQuestTodoImpl(liveQuestTodoDeps, input),
};

// ============================================================================
// §1.6 / §1.7 / §1.8 — List Quests / Projects / Documents
//
// Impls and tool defs live in `quest-introspection-tools.ts` (entry #23).
// Bridges below wire the vscode-bound sources:
//   - liveProjectSource runs `buildkit :projects --all --json` (services/workspaceProjects.ts).
//   - liveDocumentSource resolves the active quest's prompt folder
//     (utils/questPrompts.ts), WsPaths.ai('roles') and WsPaths.guidelines()
//     for the `guidelines` category.
//   - liveQuestSource was wired further up where DETERMINE_QUEST_TOOL is exported.
// ============================================================================

const liveProjectSource: ProjectSource = {
    readProjects(options) {
        const root = WsPaths.wsRoot;
        if (!root) { return Promise.resolve({ ok: false, error: 'no workspace folder is open' }); }
        // The root and the nested buildkit workspaces below it (vscimpb192).
        return listWindowTreeProjects(root, undefined, options);
    },
};

/** A category's folder; `prompts` is the active quest's and has none while the window has no quest. */
function categoryFolder(category: DocumentCategory): string | undefined {
    switch (category) {
        case 'prompts':    return activeQuestPromptFolder()?.dir;
        case 'roles':      return WsPaths.ai('roles');
        case 'guidelines': return WsPaths.guidelines();
    }
}

/** A category's folder relative to the workspace folder (the guidelines folder is the one in use). */
function categoryRelative(category: DocumentCategory, abs: string | undefined): string {
    if (category === 'roles') { return `${WsPaths.aiFolder}/roles`; }
    if (category === 'prompts') { return `${WsPaths.aiFolder}/quests/${activeQuestPromptFolder()?.questId ?? '<active quest>'}/prompt`; }
    const ws = WsPaths.wsRoot;
    return ws && abs ? path.relative(ws, abs).split(path.sep).join('/') : abs ?? '';
}

function walkRecursive(dir: string, prefix = ''): string[] {
    if (!fs.existsSync(dir)) { return []; }
    const results: string[] = [];
    try {
        const entries = fs.readdirSync(dir, { withFileTypes: true });
        for (const e of entries) {
            if (e.name.startsWith('.')) { continue; }
            const relPath = prefix ? prefix + '/' + e.name : e.name;
            if (e.isDirectory()) { results.push(...walkRecursive(path.join(dir, e.name), relPath)); }
            else { results.push(relPath); }
        }
    } catch { /* ignore */ }
    return results.sort();
}

const liveDocumentSource: DocumentSource = {
    resolveCategoryFolder(category) {
        const abs = categoryFolder(category);
        // Without a workspace nothing resolves; `prompts` alone may be without a folder (no active quest).
        if (!abs && (category !== 'prompts' || !WsPaths.aiRoot)) { return undefined; }
        return { absolute: abs, relative: categoryRelative(category, abs) };
    },
    listFilesRecursive(absoluteFolder) {
        if (!fs.existsSync(absoluteFolder)) { return { exists: false, files: [] }; }
        return { exists: true, files: walkRecursive(absoluteFolder) };
    },
};

export const LIST_QUESTS_TOOL: SharedToolDefinition<IntroListQuestsInput> = {
    ...LIST_QUESTS_DEF,
    execute: (input) => listQuestsImpl(liveQuestSource, input),
};

export const LIST_PROJECTS_TOOL: SharedToolDefinition<IntroListProjectsInput> = {
    ...LIST_PROJECTS_DEF,
    execute: (input) => listProjectsImpl(liveProjectSource, input),
};

export const LIST_DOCUMENTS_TOOL: SharedToolDefinition<IntroListDocumentsInput> = {
    ...LIST_DOCUMENTS_DEF,
    execute: (input) => listDocumentsImpl(liveDocumentSource, input),
};

// ============================================================================
// §1.9  Workspace-level Todos — relocated to `cross-cutting-todo-tools.ts`.
//       Aliased here to keep the existing CHAT_ENHANCEMENT_TOOLS spread name.
// ============================================================================

export const WORKSPACE_TODO_LIST_TOOL = WORKSPACE_TODO_LIST_TOOL_NEW;

// ============================================================================
// Master list of all new tools
// ============================================================================

/** All chat-enhancement tools. Add to ALL_SHARED_TOOLS in tool-executors.ts. */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export const CHAT_ENHANCEMENT_TOOLS: SharedToolDefinition<any>[] = [
    NOTIFY_USER_TOOL,
    ANSWER_USER_TOOL,
    DETERMINE_QUEST_TOOL,
    LIST_TODOS_TOOL,
    GET_ALL_TODOS_TOOL,
    GET_TODO_TOOL,
    CREATE_TODO_TOOL,
    UPDATE_TODO_TOOL,
    MOVE_TODO_TOOL,
    TRANSFER_TODOS_LIVE_TOOL,
    MOVE_TO_PRODUCT_TOOL,
    RENAME_TODO_PREFIX_LIVE_TOOL,
    RENAME_QUEST_TODO_LIVE_TOOL,
    SESSION_TODO_ADD_TOOL,
    SESSION_TODO_LIST_TOOL,
    SESSION_TODO_GET_ALL_TOOL,
    SESSION_TODO_UPDATE_TOOL,
    SESSION_TODO_DELETE_TOOL,
    ADD_TO_PROMPT_QUEUE_TOOL,
    ADD_FOLLOW_UP_PROMPT_TOOL,
    ADD_PRE_PROMPT_TOOL,
    UPDATE_PRE_PROMPT_TOOL,
    REMOVE_PRE_PROMPT_TOOL,
    SEND_QUEUED_PROMPT_TOOL,
    QUEUE_RESEND_TOOL,
    ADD_TIMED_REQUEST_TOOL,
    QUEUE_LIST_TOOL,
    QUEUE_UPDATE_ITEM_TOOL,
    QUEUE_SET_STATUS_TOOL,
    QUEUE_REMOVE_ITEM_TOOL,
    QUEUE_UPDATE_FOLLOW_UP_TOOL,
    QUEUE_REMOVE_FOLLOW_UP_TOOL,
    SEND_ITEM_TO_QUEST_TOOL,
    GET_QUEST_WINDOW_STATUS_TOOL,
    TIMED_LIST_TOOL,
    TIMED_UPDATE_ENTRY_TOOL,
    TIMED_REMOVE_ENTRY_TOOL,
    TIMED_SET_ENGINE_STATE_TOOL,
    LIST_PROMPT_TEMPLATES_TOOL,
    CREATE_PROMPT_TEMPLATE_TOOL,
    UPDATE_PROMPT_TEMPLATE_TOOL,
    DELETE_PROMPT_TEMPLATE_TOOL,
    // §1.5–§1.9 — Extended tools
    DELETE_TODO_TOOL,
    ARCHIVE_TODOS_TOOL,
    DELETE_TODOS_TO_FILE_TOOL,
    LIST_QUESTS_TOOL,
    LIST_PROJECTS_TOOL,
    LIST_DOCUMENTS_TOOL,
    WORKSPACE_TODO_LIST_TOOL,
];
