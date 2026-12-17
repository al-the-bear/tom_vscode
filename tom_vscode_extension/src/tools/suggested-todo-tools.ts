/* eslint-disable @typescript-eslint/no-require-imports -- the live ports load the window's modules on use */
/**
 * Suggested todos for agents (sugtodos1; the store: managers/suggestedTodoStore.ts): `tomAi_suggestTodo` files a todo
 * for a quest as a suggestion the user reviews in the Q&A editor (tab Suggested todos: Add todo or Dismiss),
 * `tomAi_listSuggestedTodos` lists them, `tomAi_dismissSuggestedTodo` withdraws one. A todo for another quest that the
 * user did not ask for and no process files is a suggestion (`quest_todos.md`); tomAi_createQuestTodo still files
 * directly, for the cases that are the user's (his prompt, a process that files todos, an `on_done`).
 */

import type { SharedToolDefinition } from './shared-tool-registry';
import { ENTRY_ACTIONS_SCHEMA, entryActionRecordProblems, parseEntryActions, type EntryAction } from '../utils/entryActions';
import type { SuggestedTodoEntry, SuggestionState } from '../managers/suggestedTodoStore';
import type { NotificationDraft } from '../services/notificationLog';

/** What the tools need: the checks, the store, who files, and what tells the user. */
export interface SuggestedTodoPorts {
    /** The quests there are. */
    quests(): string[];
    /**
     * Why suggestion `todo` could not be added to `quest` (sugcheck1), or undefined: the record as given and the record
     * Add todo will create from it once stored and read back, each checked as tomAi_createQuestTodo checks one (the id
     * against the schema's rule only: it is chosen again when added).
     */
    recordProblem(quest: string, todo: Record<string, unknown>, filedBy: Record<string, string>, reason?: string): string | undefined;
    /** Who files it: the caller's `filed_by` (quest, run, session, todo, at). */
    filedBy(): Record<string, string>;
    file(quest: string, todo: Record<string, unknown>, filedBy: Record<string, string>, reason?: string, actions?: readonly EntryAction[]): { ok: true; entry: SuggestedTodoEntry } | { ok: false; error: string };
    list(quests: readonly string[], state: SuggestionState | 'all'): SuggestedTodoEntry[];
    dismiss(quest: string, id: string, reason?: string): { ok: true } | { ok: false; error: string };
    /** A new suggestion: USER NOTIFICATIONS gets its row, the Q&A editor follows. */
    told(entry: SuggestedTodoEntry): void;
}

export interface SuggestTodoInput {
    quest: string;
    todo: Record<string, unknown>;
    reason?: string;
    /** Buttons on the suggestion in the Q&A editor (qaactions1, utils/entryActions.ts). */
    actions?: unknown[];
}

export interface ListSuggestedTodosInput {
    quest?: string;
    state?: SuggestionState | 'all';
}

export interface DismissSuggestedTodoInput {
    quest: string;
    id: string;
    reason?: string;
}

const STATES = ['open', 'added', 'dismissed', 'all'] as const;

/** A suggestion as the tools answer it. */
function view(e: SuggestedTodoEntry): Record<string, unknown> {
    return {
        quest: e.quest, id: e.todo.id, title: e.todo.title ?? '', state: e.state,
        ...(e.at ? { at: e.at } : {}),
        ...(e.filedBy ? { filedBy: e.filedBy } : {}),
        ...(e.reason ? { reason: e.reason } : {}),
        ...(e.addedAs ? { addedAs: e.addedAs } : {}),
        ...(e.dismissedReason ? { dismissedReason: e.dismissedReason } : {}),
        ...(e.actions?.length ? { actions: e.actions } : {}),
        file: e.file,
        todo: e.todo,
    };
}

/** The `todoSuggested` event of a new suggestion (USER NOTIFICATIONS: its row opens the Q&A editor's Suggested todos tab). */
export function suggestionNotificationDraft(e: SuggestedTodoEntry): NotificationDraft {
    const from = e.filedBy?.quest ? `${e.filedBy.quest}${e.filedBy.todo ? `/${e.filedBy.todo}` : e.filedBy.run ? ` (run ${e.filedBy.run})` : ''}` : 'an agent';
    const description = typeof e.todo.description === 'string' ? e.todo.description.split('\n').slice(0, 6) : [];
    return {
        type: 'todoSuggested',
        ...(e.filedBy?.run ? { run: e.filedBy.run } : {}),
        user: {
            kind: 'suggestion',
            key: `${e.quest}|${String(e.todo.id)}`,
            title: `Suggested todo for ${e.quest}: ${String(e.todo.title || e.todo.id)}`,
            details: [`From ${from}${e.reason ? `: ${e.reason}` : ''}`, `Id ${String(e.todo.id)}`, ...description],
        },
    };
}

/** File a suggestion: the record checked as tomAi_createQuestTodo checks it, kept for the user's review. */
export function suggestTodoImpl(ports: SuggestedTodoPorts, input: SuggestTodoInput): Record<string, unknown> {
    const quest = typeof input?.quest === 'string' ? input.quest.trim() : '';
    if (!quest) { return { ok: false, code: 'noQuest', error: '`quest` is required: the quest the todo is suggested for.' }; }
    if (!ports.quests().includes(quest)) { return { ok: false, code: 'unknownQuest', error: `There is no quest ${quest}.` }; }
    if (!input.todo || typeof input.todo !== 'object' || Array.isArray(input.todo)) {
        return { ok: false, code: 'incompleteRecord', error: '`todo` is required: the complete record as tomAi_createQuestTodo takes it.' };
    }
    const filedBy = ports.filedBy();
    const reason = typeof input.reason === 'string' ? input.reason : undefined;
    const problem = ports.recordProblem(quest, input.todo, filedBy, reason);
    if (problem) { return { ok: false, code: 'incompleteRecord', error: problem }; }
    const actions = parseEntryActions(input.actions, { answerable: false });
    if ('error' in actions) { return { ok: false, code: 'invalidActions', error: `actions: ${actions.error}.` }; }
    const actionProblems = entryActionRecordProblems(actions.actions, quest, (q, t) => ports.recordProblem(q, t, filedBy));
    if (actionProblems.length) { return { ok: false, code: 'incompleteRecord', error: actionProblems.join('; '), problems: actionProblems }; }
    const filed = ports.file(quest, input.todo, filedBy, reason, actions.actions);
    if (!filed.ok) { return { ok: false, code: 'refused', error: filed.error }; }
    try { ports.told(filed.entry); } catch { /* the suggestion stands; the notice is extra */ }
    return {
        ok: true, suggested: true, quest, id: filed.entry.todo.id, file: filed.entry.file,
        note: 'Kept as a suggestion: the user adds it (choosing its id and group) or dismisses it in the Q&A editor\'s Suggested todos tab. It is no todo of the quest until then.',
    };
}

export function listSuggestedTodosImpl(ports: SuggestedTodoPorts, input: ListSuggestedTodosInput = {}): Record<string, unknown> {
    const state = input?.state ?? 'open';
    if (!(STATES as readonly string[]).includes(state)) { return { ok: false, code: 'invalidState', error: `\`state\` is one of ${STATES.join(', ')}.` }; }
    const quests = input?.quest ? [input.quest] : ports.quests();
    if (input?.quest && !ports.quests().includes(input.quest)) { return { ok: false, code: 'unknownQuest', error: `There is no quest ${input.quest}.` }; }
    const entries = ports.list(quests, state);
    return { ok: true, state, count: entries.length, suggestions: entries.map(view) };
}

export function dismissSuggestedTodoImpl(ports: SuggestedTodoPorts, input: DismissSuggestedTodoInput): Record<string, unknown> {
    if (!input?.quest || !input?.id) { return { ok: false, code: 'missing', error: '`quest` and `id` are required.' }; }
    const r = ports.dismiss(input.quest, input.id, input.reason);
    return r.ok ? { ok: true, quest: input.quest, id: input.id, state: 'dismissed' } : { ok: false, code: 'refused', error: r.error };
}

/**
 * Why `record` could not be created in `quest` by Add todo (sugcheck1), or undefined: tomAi_createQuestTodo's own check,
 * the id against the schema's rule only (the user picks it again when adding). The one check the suggest tools, the
 * answers' suggested todos and the Suggested todos tab run.
 */
export function liveAddProblem(quest: string, record: Record<string, unknown>, file?: string): string | undefined {
    const { createQuestTodoProblem } = require('./quest-todo-tools') as typeof import('./quest-todo-tools');
    const { liveQuestTodoDeps } = require('./chat-enhancement-tools') as typeof import('./chat-enhancement-tools');
    return createQuestTodoProblem(liveQuestTodoDeps, { questId: quest, todo: record, ...(file ? { file } : {}) } as never, { anyFreeId: true });
}

/** The live ports: the todo tool's checks, the quest folders and the window's notifications. */
export function liveSuggestedTodoPorts(): SuggestedTodoPorts {
    const store = require('../managers/suggestedTodoStore') as typeof import('../managers/suggestedTodoStore');
    const todos = require('../managers/questTodoManager') as typeof import('../managers/questTodoManager');
    return {
        quests: () => todos.listQuestIds(),
        recordProblem: (quest, todo, filedBy, reason) => {
            const given = liveAddProblem(quest, todo);
            if (given) { return given; }
            let asAdded: Record<string, unknown>;
            try { asAdded = store.suggestionAsAdded(quest, todo, filedBy, reason); } catch (e) { return (e as Error).message; }
            return liveAddProblem(quest, asAdded);
        },
        filedBy: () => todos.currentTodoFiledBy() as unknown as Record<string, string>,
        file: (quest, todo, filedBy, reason, actions) => store.fileSuggestedTodo(quest, todo, filedBy, reason, undefined, actions),
        list: (quests, state) => store.listSuggestedTodos(quests, state),
        dismiss: (quest, id, reason) => store.dismissSuggestedTodo(quest, id, reason),
        // The Q&A editor follows the quest folders it shows (a suggestion file is a `*.todo.yaml`): only the row is sent.
        told: (entry) => {
            const { emitNotifications } = require('../services/notificationLog') as typeof import('../services/notificationLog');
            emitNotifications([suggestionNotificationDraft(entry)]);
        },
    };
}

export const SUGGEST_TODO_TOOL: SharedToolDefinition<SuggestTodoInput> = {
    name: 'tomAi_suggestTodo',
    displayName: 'Suggest Todo',
    description:
        'Suggest a todo for a quest instead of filing it: kept in the quest\'s `todos-suggested.<quest>.todo.yaml`, in no todo list, no walk '
        + 'and no id group, until the user reviews it in the Q&A editor\'s Suggested todos tab (Add todo: he picks the id and where it goes — '
        + 'as it is, into an id group, a group todo or a new one; or Dismiss, with a reason). **Use it for a todo of another quest you noticed '
        + 'on your own initiative**; tomAi_createQuestTodo files directly where the user asked for the todo, a process files todos, or an '
        + '`on_done` does. `todo` is the complete record as tomAi_createQuestTodo takes it and is checked the same way — as given and as Add todo '
        + 'will create it once stored, so an accepted suggestion can be added; its id against the schema\'s rule only (not reserved, chosen '
        + 'again when it is added); `filed_by` is written from the call\'s context; `reason` why you suggest it; `actions` more buttons on it (the '
        + 'Q&A editor\'s one action set, e.g. `queueTodo`, `sendToQuestMaster`; tomAi_describeTool). USER NOTIFICATIONS tells the user. '
        + 'Refused: `noQuest`, `unknownQuest`, `incompleteRecord` (the create check\'s message), `invalidActions`, `refused` (an open suggestion with that id). '
        + 'Answers `{ok, suggested, quest, id, file}`.',
    tags: ['todo', 'quest', 'tom-ai-chat'],
    readOnly: false,
    inputSchema: {
        type: 'object',
        required: ['quest', 'todo'],
        properties: {
            quest: { type: 'string', description: 'The quest the todo is suggested for.' },
            todo: { type: 'object', description: 'The complete record as tomAi_createQuestTodo takes it (id, title, description, ...).' },
            reason: { type: 'string', description: 'Why you suggest it (shown to the user).' },
            actions: ENTRY_ACTIONS_SCHEMA,
        },
    },
    execute: async (input) => JSON.stringify(suggestTodoImpl(liveSuggestedTodoPorts(), input)),
};

export const LIST_SUGGESTED_TODOS_TOOL: SharedToolDefinition<ListSuggestedTodosInput> = {
    name: 'tomAi_listSuggestedTodos',
    displayName: 'List Suggested Todos',
    description:
        'The suggested todos (tomAi_suggestTodo) of `quest` (default every quest), newest first: `state` `open` (waiting for review; default), '
        + '`added` (with `addedAs`, the id it was added as), `dismissed` (with `dismissedReason`) or `all`. Each: quest, id, title, state, '
        + '`filedBy` (where it came from), `at`, `reason`, the record. Read-only.',
    tags: ['todo', 'quest', 'tom-ai-chat'],
    readOnly: true,
    inputSchema: {
        type: 'object',
        properties: {
            quest: { type: 'string' },
            state: { type: 'string', enum: [...STATES] },
        },
    },
    execute: async (input) => JSON.stringify(listSuggestedTodosImpl(liveSuggestedTodoPorts(), input ?? {})),
};

export const DISMISS_SUGGESTED_TODO_TOOL: SharedToolDefinition<DismissSuggestedTodoInput> = {
    name: 'tomAi_dismissSuggestedTodo',
    displayName: 'Dismiss Suggested Todo',
    description:
        'Withdraw open suggestion `id` of `quest` (one you filed with tomAi_suggestTodo that is no longer needed): it moves to '
        + '`todos-suggested-deleted.<quest>.todo.yaml` with `reason` in its notes, recoverable. Refused: `missing`, `refused` (no open '
        + 'suggestion with that id).',
    tags: ['todo', 'quest', 'tom-ai-chat'],
    readOnly: false,
    inputSchema: {
        type: 'object',
        required: ['quest', 'id'],
        properties: {
            quest: { type: 'string' },
            id: { type: 'string' },
            reason: { type: 'string' },
        },
    },
    execute: async (input) => JSON.stringify(dismissSuggestedTodoImpl(liveSuggestedTodoPorts(), input)),
};

export const SUGGESTED_TODO_TOOLS = [SUGGEST_TODO_TOOL, LIST_SUGGESTED_TODOS_TOOL, DISMISS_SUGGESTED_TODO_TOOL];
