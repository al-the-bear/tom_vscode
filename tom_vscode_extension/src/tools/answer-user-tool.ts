/**
 * `tomAi_answerUser` (vscimpb171): give the user an answer without waiting.
 *
 * A prompt often asks for work and also asks questions. The answers used to
 * end up in the trail, where they are lost among the items that run after.
 * With this tool the agent hands each answer to the extension — a title, the
 * Markdown answer, optionally the question quoted, prompts to continue with
 * and complete todos to add — and goes on with its turn: the call returns at
 * once. The answers are stored for the machine (utils/userAnswers.ts), written
 * to the quest's Q&A journal (services/questionsAndAnswers.ts) and shown in the Q&A
 * page's Questions tab, where a suggested todo is added on a click
 * (exactly the record given, checked here as tomAi_createQuestTodo checks it)
 * and a suggested prompt is copied to the clipboard.
 *
 * The opposite direction — a question to the user — stays tomAi_askUser.
 *
 * vscode-free: storing, the context and what follows a stored answer come in
 * as {@link AnswerUserDeps}.
 */

import type { SharedToolDefinition } from './shared-tool-registry';
import { ENTRY_ACTIONS_SCHEMA, entryActionRecordProblems, parseEntryActions } from '../utils/entryActions';
import { markTodoAdded, newAnswerId, readAnswer, type SuggestedPrompt, type SuggestedTodo, type UserAnswer } from '../utils/userAnswers';

export interface AnswerUserInput {
    title: string;
    answer: string;
    question?: string;
    suggestedPrompts?: Array<{ label?: string; text?: string }>;
    suggestedTodos?: Array<{ quest?: string; file?: string; todo?: Record<string, unknown> }>;
    /** The id of an earlier answer this one replaces (Give me more details): that answer leaves this machine's store. */
    replaces?: string;
    /** Buttons on the answer in the Q&A editor (qaactions1, utils/entryActions.ts). */
    actions?: unknown[];
}

/** Where a call runs, recorded with the answer. */
export interface AnswerContext {
    windowId: string;
    quest: string;
    run: string;
    session?: string;
    queueItemId?: string;
    /** The `filed_by` a todo filed in this call would get. */
    filedBy?: Record<string, string>;
}

export interface AnswerUserDeps {
    context(): AnswerContext;
    /** Why tomAi_createQuestTodo would refuse this todo in `quest`, or undefined. */
    todoProblem(quest: string, todo: Record<string, unknown>, file?: string): string | undefined;
    /** Store the answer (throws when it cannot). */
    store(answer: UserAnswer): void;
    /** Remove the stored answer `id` (the one a new answer replaces); false when it is not stored. */
    remove?(id: string): boolean;
    /** Write it to the quest's Q&A journal (best effort; never fails the call). */
    journal?(answer: UserAnswer): void;
    /** After it is stored: the notification, the Q&A page, the over-limit notice. Never fails the call. */
    onStored?(answer: UserAnswer): void;
    now?(): Date;
}

const err = (error: string, extra: Record<string, unknown> = {}): string => JSON.stringify({ ok: false, error, ...extra });

/**
 * The input's suggested prompts and todos, checked: the problems found (each
 * naming its entry), and the entries as they are stored.
 */
export function checkSuggestions(deps: Pick<AnswerUserDeps, 'todoProblem'>, input: AnswerUserInput, defaultQuest: string): { problems: string[]; prompts: SuggestedPrompt[]; todos: SuggestedTodo[] } {
    const problems: string[] = [];
    const prompts: SuggestedPrompt[] = [];
    const todos: SuggestedTodo[] = [];
    if (input.suggestedPrompts !== undefined && !Array.isArray(input.suggestedPrompts)) { problems.push('`suggestedPrompts` must be a list of {label, text}.'); }
    (Array.isArray(input.suggestedPrompts) ? input.suggestedPrompts : []).forEach((p, i) => {
        const text = typeof p?.text === 'string' ? p.text : '';
        if (!text.trim()) { problems.push(`suggestedPrompts[${i}]: \`text\` is required (the prompt to copy).`); return; }
        const label = typeof p.label === 'string' && p.label.trim() ? p.label.trim() : text.trim().split('\n')[0].slice(0, 60);
        prompts.push({ label, text });
    });
    if (input.suggestedTodos !== undefined && !Array.isArray(input.suggestedTodos)) { problems.push('`suggestedTodos` must be a list of {quest?, todo, file?}.'); }
    const seen = new Set<string>();
    (Array.isArray(input.suggestedTodos) ? input.suggestedTodos : []).forEach((s, i) => {
        const at = `suggestedTodos[${i}]`;
        const todo = s?.todo;
        if (!todo || typeof todo !== 'object' || Array.isArray(todo)) { problems.push(`${at}: \`todo\` is required: the complete todo record, as tomAi_createQuestTodo takes it.`); return; }
        const quest = typeof s.quest === 'string' && s.quest.trim() ? s.quest.trim() : defaultQuest;
        if (!quest || quest === 'default') { problems.push(`${at}: no quest: name it in \`quest\` (no quest is open in this window).`); return; }
        const file = typeof s.file === 'string' && s.file.trim() ? s.file.trim() : undefined;
        const problem = deps.todoProblem(quest, todo, file);
        if (problem) { problems.push(`${at} (${String(todo.id ?? 'no id')}): ${problem}`); return; }
        const key = `${quest}/${String(todo.id)}`;
        if (seen.has(key)) { problems.push(`${at}: the id ${String(todo.id)} is suggested twice for quest ${quest}.`); return; }
        seen.add(key);
        todos.push({ quest, ...(file ? { file } : {}), todo: todo as SuggestedTodo['todo'] });
    });
    return { problems, prompts, todos };
}

export async function answerUserImpl(deps: AnswerUserDeps, input: AnswerUserInput): Promise<string> {
    try {
        const title = typeof input?.title === 'string' ? input.title.trim() : '';
        const answer = typeof input?.answer === 'string' ? input.answer : '';
        if (!title) { return err('`title` is required: the question this answers, in a few words.'); }
        if (!answer.trim()) { return err('`answer` is required (Markdown).'); }
        const replaces = typeof input.replaces === 'string' && input.replaces.trim() ? input.replaces.trim() : undefined;
        if (input.replaces !== undefined && typeof input.replaces !== 'string') { return err('`replaces` must be the id of the answer it replaces.'); }
        const ctx = deps.context();
        const checked = checkSuggestions(deps, input, ctx.quest);
        const actions = parseEntryActions(input.actions, { answerable: false });
        if ('error' in actions) { checked.problems.push(`actions: ${actions.error}.`); }
        else { checked.problems.push(...entryActionRecordProblems(actions.actions, ctx.quest, (q, t, f) => deps.todoProblem(q, t, f)).map((p) => `${p}.`)); }
        if (checked.problems.length) {
            return err(`Nothing was stored: ${checked.problems.length === 1 ? 'a suggestion is' : `${checked.problems.length} suggestions are`} not complete. ${checked.problems.join(' ')}`, { problems: checked.problems });
        }
        const now = deps.now?.() ?? new Date();
        const stored: UserAnswer = {
            id: newAnswerId(now),
            at: now.toISOString(),
            windowId: ctx.windowId,
            quest: ctx.quest,
            run: ctx.run,
            ...(ctx.session ? { session: ctx.session } : {}),
            ...(ctx.queueItemId ? { queueItemId: ctx.queueItemId } : {}),
            title,
            ...(typeof input.question === 'string' && input.question.trim() ? { question: input.question.trim() } : {}),
            answer,
            suggestedPrompts: checked.prompts,
            suggestedTodos: checked.todos,
            ...('actions' in actions && actions.actions.length ? { actions: actions.actions } : {}),
            read: false,
            ...(ctx.filedBy && Object.keys(ctx.filedBy).length ? { filedBy: ctx.filedBy } : {}),
        };
        deps.store(stored);
        // The answer it replaces leaves the store once the new one is in (the journal and the trail keep both).
        let replaced: boolean | undefined;
        if (replaces && replaces !== stored.id) {
            try { replaced = deps.remove?.(replaces) ?? false; } catch { replaced = false; }
        }
        try { deps.journal?.(stored); } catch { /* the journal is a record, not a participant */ }
        try { deps.onStored?.(stored); } catch { /* showing it never fails the call */ }
        return JSON.stringify({
            ok: true,
            id: stored.id,
            stored: true,
            suggestedPrompts: stored.suggestedPrompts.length,
            suggestedTodos: stored.suggestedTodos.length,
            ...(stored.actions?.length ? { actions: stored.actions.length } : {}),
            ...(replaces ? { replaces, replaced: replaced === true } : {}),
            note: 'The user finds the answer in the Q&A editor (@T: Questions and Answers, Answers tab) and in USER NOTIFICATIONS. Nothing waits for it: go on with your work. Suggested todos are not created until the user adds them.',
        });
    } catch (e) {
        return err(`The answer was not stored: ${(e as Error).message}`);
    }
}

/** What adding a suggested todo did. */
export type AddSuggestedTodoResult =
    | { ok: true; todoId: string; quest: string; warning?: string }
    | { ok: false; error: string; alreadyAdded?: string };

/**
 * Add suggested todo `index` of answer `id` (the Q&A page's **Add todo**):
 * exactly the record the answer holds, created through `create` — the todo
 * tool's own create (tomAi_createQuestTodo), given the answering agent's
 * `filed_by` — and marked added in the answer. One that was added already is
 * not added again.
 */
export async function addSuggestedTodo(
    dir: string,
    id: string,
    index: number,
    create: (quest: string, todo: Record<string, unknown>, file: string | undefined, filedBy: Record<string, string> | undefined) => Promise<string>,
): Promise<AddSuggestedTodoResult> {
    const answer = readAnswer(dir, id);
    const suggestion = answer?.suggestedTodos[index];
    if (!answer || !suggestion) { return { ok: false, error: 'This answer or its suggested todo is no longer stored.' }; }
    if (suggestion.addedId) { return { ok: false, error: `Already added as ${suggestion.addedId}.`, alreadyAdded: suggestion.addedId }; }
    let result: { ok?: boolean; error?: string; todo?: { id?: string }; warning?: string };
    try {
        result = JSON.parse(await create(suggestion.quest, suggestion.todo, suggestion.file, answer.filedBy)) as typeof result;
    } catch (e) {
        return { ok: false, error: (e as Error).message };
    }
    if (!result.ok) { return { ok: false, error: result.error ?? 'The todo was not created.' }; }
    const todoId = String(result.todo?.id ?? suggestion.todo.id);
    markTodoAdded(dir, id, index, todoId);
    return { ok: true, todoId, quest: suggestion.quest, ...(result.warning ? { warning: result.warning } : {}) };
}

export const ANSWER_USER_DESCRIPTION =
    'Give the user an answer WITHOUT waiting: for a question he asked in a prompt that also asks for work. `title`: the question in a few ' +
    'words; `answer`: Markdown; `question`: his question quoted (optional). Returns at once; call it once per question. The answer is kept ' +
    'out of the trail: in the quest\'s Q&A journal, the Q&A page and USER NOTIFICATIONS. `suggestedPrompts` `[{label, text}]`: prompts ' +
    'to continue with (copied on a click). `suggestedTodos` `[{quest?, todo, file?}]`: todos he may add with one click; `todo` is the ' +
    'COMPLETE record as tomAi_createQuestTodo takes it, checked as it checks one (an incomplete one refuses the whole call, nothing ' +
    'stored); `quest` defaults to this window\'s. A suggested todo is NOT created until he adds it. Decisions go into `answer` as ' +
    'question blocks in the review syntax: `> **❓ <ID> — <topic>:** <question>`, options `> - (a) …` (recommended bold), ' +
    '`> **Answer (<who>):** (b) — why` for the one taken (`> **Answer:**` empty when open); the Q&A page shows their options as buttons, ' +
    'with Send prompt and Give me more details. `actions`: more buttons (entry actions; tomAi_describeTool). `replaces`: the id of your ' +
    'earlier answer this one replaces. To ask the user, use ' +
    'tomAi_askUser instead.';

export const ANSWER_USER_TOOL: SharedToolDefinition<AnswerUserInput> = {
    name: 'tomAi_answerUser',
    displayName: 'Answer User',
    description: ANSWER_USER_DESCRIPTION,
    tags: ['notification', 'user', 'tom-ai-chat'],
    readOnly: false,
    inputSchema: {
        type: 'object',
        required: ['title', 'answer'],
        properties: {
            title: { type: 'string', description: 'The question this answers, short (the list shows it).' },
            answer: { type: 'string', description: 'The answer, Markdown.' },
            question: { type: 'string', description: 'The user\'s question, quoted.' },
            replaces: { type: 'string', description: 'The id of an earlier answer this one replaces (the `id` that call answered, which a Give me more details prompt names).' },
            suggestedPrompts: {
                type: 'array',
                description: 'Prompts to continue with; the user queues one where he picks (run and session) or copies it — never queued by themselves.',
                items: { type: 'object', required: ['text'], properties: { label: { type: 'string' }, text: { type: 'string' } } },
            },
            actions: ENTRY_ACTIONS_SCHEMA,
            suggestedTodos: {
                type: 'array',
                description: 'Todos the user may add on a click: each `todo` the complete record as tomAi_createQuestTodo takes it.',
                items: {
                    type: 'object',
                    required: ['todo'],
                    properties: {
                        quest: { type: 'string', description: 'The quest it goes to. Default: this window\'s quest.' },
                        file: { type: 'string', description: 'Target `*.todo.yaml` in that quest. Default: the quest\'s own.' },
                        todo: { type: 'object', description: 'The complete todo record (id, description, title, status, decisions, references …).' },
                    },
                },
            },
        },
    },
    execute: async () => '{"ok":false,"error":"execute() must be installed by tool-executors.ts"}',
};
