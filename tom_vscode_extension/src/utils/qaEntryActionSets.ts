/**
 * The actions each kind of Q&A editor entry carries (qaactions1; the actions: utils/entryActions.ts): the agent's — an
 * answer's (tomAi_answerUser `actions`), an open question's (tomAi_askUser `actions`), a suggestion's
 * (tomAi_suggestTodo `actions`), a decision's (`decisions[].actions` of a todo) — first, then the editor's own ({@link builtInEntryActions}), with the entry's quest,
 * run and `filed_by` the pickers and Add todo take. A Needs-attention item's are its own (handlers/qaAttention.ts) plus
 * the editor's. Pure.
 */

import { builtInEntryActions, parseEntryActions, type EntryAction, type EntryActionSet } from './entryActions';
import type { QaDecisionTodo, QaQuestionEntry } from './qaView';
import type { UserAnswer } from './userAnswers';

/** The actions of `raw` that read as actions (an open ask's data comes from another window too); none otherwise. */
function actionsOf(raw: unknown): EntryAction[] {
    const parsed = parseEntryActions(raw);
    return 'actions' in parsed ? parsed.actions : [];
}

/** An entry of the Questions or Answers tab: an answer given, a question (open or answered). */
export function questionEntryActionSet(e: QaQuestionEntry): EntryActionSet {
    const i = e.item;
    const answer = i.kind === 'answerGiven';
    const quest = e.stored?.quest ?? i.quest ?? e.live?.quest ?? '';
    const run = e.stored?.run ?? i.run ?? e.live?.run;
    const agent = [
        ...(e.stored?.actions ?? []),
        // An open question's buttons (askUser `actions`); a waiting Needs-attention item's are on its card.
        ...(e.live?.kind === 'question' ? actionsOf(e.live.data.actions) : []),
    ];
    const text = answer ? (e.stored?.answer ?? i.answer ?? '') : (i.questions ?? []).map((q, n) => `${n + 1}. ${q}`).join('\n');
    const own = builtInEntryActions({
        entry: answer ? 'answer' : 'question', quest, ...(e.todo ? { todo: e.todo } : {}),
        title: e.stored?.title ?? i.title ?? i.tool ?? (answer ? 'Answer' : 'Question'), text,
    });
    return { actions: [...agent, ...own], ctx: { quest, ...(run ? { run } : {}), ...(e.stored?.filedBy ? { filedBy: e.stored.filedBy } : {}) } };
}

/** A todo of the Decisions tab: Queue todo and Send to quest master. */
export function decisionEntryActionSet(t: QaDecisionTodo): EntryActionSet {
    const text = [t.descriptionSummary, ...t.decisions.map((d) => `- ${d.summary}${d.decision ? ` — answered: ${d.decision}` : ''}`)].filter(Boolean).join('\n');
    return { actions: builtInEntryActions({ entry: 'decision', quest: t.quest, todo: t.todoId, title: t.title, text }), ctx: { quest: t.quest } };
}

/**
 * Decision `index` of a todo of the Decisions tab: its own actions (tomAi_createQuestTodo / tomAi_updateQuestTodo
 * `decisions[].actions`); undefined for a decision that is not there.
 */
export function decisionItemActionSet(t: QaDecisionTodo, index: number): EntryActionSet | undefined {
    const d = t.decisions.find((x) => x.index === index);
    return d ? { actions: d.actions ?? [], ctx: { quest: t.quest } } : undefined;
}

/** A suggestion as the Suggested todos tab reads it (managers/suggestedTodoStore.ts SuggestedTodoEntry). */
export interface SuggestionLike {
    quest: string;
    todo: Record<string, unknown>;
    filedBy?: Record<string, string>;
    actions?: EntryAction[];
}

/** A suggestion of the Suggested todos tab: its own actions, File into group, Send to quest master. */
export function suggestionEntryActionSet(e: SuggestionLike): EntryActionSet {
    const title = typeof e.todo.title === 'string' && e.todo.title ? e.todo.title : String(e.todo.id ?? '');
    const own = builtInEntryActions({ entry: 'suggested', quest: e.quest, title, text: typeof e.todo.description === 'string' ? e.todo.description : '', record: e.todo });
    return { actions: [...(e.actions ?? []), ...own], ctx: { quest: e.quest, ...(e.filedBy ? { filedBy: e.filedBy } : {}) } };
}

/** Suggested todo `index` of stored answer `a`, as the Suggested todos tab lists it. */
export function answerSuggestionActionSet(a: UserAnswer, index: number): EntryActionSet | undefined {
    const t = a.suggestedTodos[index];
    if (!t) { return undefined; }
    const set = suggestionEntryActionSet({ quest: t.quest, todo: t.todo, ...(a.filedBy ? { filedBy: a.filedBy } : {}) });
    return { ...set, ctx: { ...set.ctx, run: a.run } };
}
