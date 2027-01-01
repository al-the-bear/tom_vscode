/**
 * Suggested todos (sugtodos1): a todo an agent proposes for a quest on its own initiative waits for the user's review
 * instead of landing in the quest's list. Each quest keeps them in `todos-suggested.<quest>.todo.yaml` beside its todo
 * files — the complete record as tomAi_createQuestTodo takes it, with `filed_by` (the quest, run, session and todo it
 * came from) and `created`. The file is none of the quest's todo files (utils/todoArchiveNames.ts
 * `isSuggestedTodoFile`): no list, walk or id group reads it, and a suggestion reserves no id. The files are found and
 * read through tom_aiom_ts_api's todos module (`readSuggestedTodos`, the sibling names), the records through the todo
 * manager.
 *
 * - **Added** (the Q&A editor's Add todo): the suggestion moves to `todos-suggested-archived.<quest>.todo.yaml`, its
 *   notes naming the id it was added as.
 * - **Dismissed**: it moves to `todos-suggested-deleted.<quest>.todo.yaml` with the reason in its notes (recoverable;
 *   the suggesting agent can see it was declined).
 *
 * The notes carry the store's own lines, each on a line of its own: `[suggestion] <reason>` (why it was suggested),
 * `[dismissed <date>] <reason>`, `[added as <id> <date>]`, `[suggestion-actions] <JSON>` (its buttons in the Q&A editor,
 * qaactions1), `[qa-archive <at> <remind at | none>]` (in the Q&A editor's TODO Archive, relevt2).
 *
 * - **Archived** ({@link archiveSuggestedTodo}): an open suggestion in the TODO Archive stays in its file with the
 *   archive line; at its reminder ({@link releaseDueSuggestionReminders}) the line goes and it is on the Suggested
 *   todos tab again.
 */

import * as fs from 'fs';
import * as path from 'path';

import { questFolder, readSuggestedTodos, todoFileNameOf, todoSiblingName, type TodoSibling } from 'tom_aiom_ts_api';

import { listQuestIds } from './questTodoManager';
import * as questTodo from './questTodoManager';
import { archiveTodos, deleteTodos } from '../utils/todoFileWrites';
import { suggestedTodoFileName } from '../utils/todoArchiveNames';
import { pomContext } from '../utils/pomContext';
import { localDateOf } from '../utils/todoDates';
import type { EntryAction } from '../utils/entryActions';
import { recordToCreate, splitSuggestionNotes, suggestionActionsLine } from '../utils/suggestedTodoRecord';
import { archiveNoteLine, ARCHIVE_NOTE_LINE, reminderDue, type ArchiveMark } from '../utils/qaArchive';
import { originLabel, suggestedByNote } from '../utils/suggestedTodoView';

/** Open (waiting for review), added (filed as a todo) or dismissed. */
export type SuggestionState = 'open' | 'added' | 'dismissed';

/** A suggested todo as the page and the tools see it. */
export interface SuggestedTodoEntry {
    quest: string;
    state: SuggestionState;
    /** The record as it is stored, the store's own note lines taken out of `notes`. */
    todo: Record<string, unknown>;
    /** Where it came from: `filed_by` (quest, run, session, todo, at). */
    filedBy?: Record<string, string>;
    /** When it was suggested (`filed_by.at`, else `created`). */
    at?: string;
    /** Why it was suggested. */
    reason?: string;
    /** Why it was dismissed. */
    dismissedReason?: string;
    /** The id it was added as. */
    addedAs?: string;
    /** The file it is in (its name). */
    file: string;
    /** Its buttons in the Q&A editor (qaactions1). */
    actions?: EntryAction[];
    /** In the Q&A editor's TODO Archive (relevt2): since when, and its reminder. */
    archive?: ArchiveMark;
}


/** The sibling a suggestion in state `state` is kept in. */
const SIBLING_OF: Readonly<Record<SuggestionState, TodoSibling>> = { open: 'live', added: 'archived', dismissed: 'deleted' };

/** The file of a quest's suggestions in state `state` (it may not exist yet). */
export function suggestionFilePath(quest: string, state: SuggestionState = 'open'): string {
    const open = path.join(questFolder(pomContext(), quest), suggestedTodoFileName(quest));
    if (state === 'added') { return todoSiblingName(open, 'archive'); }
    if (state === 'dismissed') { return todoSiblingName(open, 'delete'); }
    return open;
}

/** `notes` with a line appended (a blank line between when it holds text). */
function withNote(notes: unknown, line: string): string {
    const text = typeof notes === 'string' ? notes.trimEnd() : '';
    return text ? `${text}\n${line}` : line;
}

/** A stored record as an entry. */
function entryOf(quest: string, state: SuggestionState, file: string, item: questTodo.QuestTodoRecord): SuggestedTodoEntry {
    // The store's entries are the file form: what the tools take and the Q&A page shows.
    const record = questTodo.todoJsonOf(item);
    const split = splitSuggestionNotes(record.notes);
    const todo: Record<string, unknown> = { ...record };
    if (split.notes) { todo.notes = split.notes; } else { delete todo.notes; }
    const filedBy = record.filed_by && typeof record.filed_by === 'object' ? record.filed_by as Record<string, string> : undefined;
    // A record read back carries `filed_by` as written: it is the suggestion's origin, never the todo's to set.
    delete todo.filed_by;
    return {
        quest, state, todo, file: path.basename(file),
        ...(filedBy ? { filedBy } : {}),
        ...(filedBy?.at ?? record.created ? { at: String(filedBy?.at ?? record.created) } : {}),
        ...(split.reason ? { reason: split.reason } : {}),
        ...(split.dismissedReason ? { dismissedReason: split.dismissedReason } : {}),
        ...(split.addedAs ? { addedAs: split.addedAs } : {}),
        ...(split.actions ? { actions: split.actions } : {}),
        ...(split.archive ? { archive: split.archive } : {}),
    };
}

/** The suggestions of `quests` (default every quest) in `state` (default open; `all` every state), newest first. */
export function listSuggestedTodos(quests: readonly string[] = listQuestIds(), state: SuggestionState | 'all' = 'open'): SuggestedTodoEntry[] {
    const states: SuggestionState[] = state === 'all' ? ['open', 'added', 'dismissed'] : [state];
    const out: SuggestedTodoEntry[] = [];
    for (const quest of quests) {
        for (const s of states) {
            // The quest's suggestion file of that sibling, as the API finds it (none when it does not exist).
            const files = readSuggestedTodos(pomContext(), quest, [SIBLING_OF[s]]).files.filter((f) => todoFileNameOf(f.path).quest === quest);
            for (const file of files) {
                let items: questTodo.QuestTodoRecord[] = [];
                try { items = questTodo.readTodoFile(file.path); } catch { continue; }
                for (const item of items) { out.push(entryOf(quest, s, file.path, item)); }
            }
        }
    }
    return out.sort((a, b) => String(b.at ?? '').localeCompare(String(a.at ?? '')));
}

/** The open suggestion `id` of `quest`. */
export function findSuggestedTodo(quest: string, id: string, state: SuggestionState = 'open'): SuggestedTodoEntry | undefined {
    return listSuggestedTodos([quest], state).find((e) => e.todo.id === id);
}

/**
 * File suggestion `todo` for `quest` (its record checked by the caller as tomAi_createQuestTodo checks one): written
 * into the quest's suggestion file with `filed_by` (`filedBy`, its `at` the time) and the reason in its notes.
 * Refused: an unknown quest, an id an open suggestion of the quest has.
 */
export function fileSuggestedTodo(
    quest: string,
    todo: Record<string, unknown>,
    filedBy: Record<string, string>,
    reason?: string,
    now: Date = new Date(),
    actions: readonly EntryAction[] = [],
): { ok: true; entry: SuggestedTodoEntry } | { ok: false; error: string } {
    if (!listQuestIds().includes(quest)) { return { ok: false, error: `There is no quest ${quest}.` }; }
    const id = String(todo.id ?? '');
    if (findSuggestedTodo(quest, id)) { return { ok: false, error: `Quest ${quest} already has an open suggestion ${id}.` }; }
    questTodo.createTodoFromJson(quest, suggestionRecord(todo, filedBy, reason, now, actions) as questTodo.TodoJson, suggestedTodoFileName(quest));
    return { ok: true, entry: findSuggestedTodo(quest, id)! };
}

/** The record the store writes for suggestion `todo`: its status, the reason in its notes, `filed_by` with its time. */
function suggestionRecord(todo: Record<string, unknown>, filedBy: Record<string, string>, reason: string | undefined, now: Date, actions: readonly EntryAction[] = []): Record<string, unknown> {
    const record: Record<string, unknown> = { ...todo, status: todo.status ?? 'not-started' };
    if (reason && reason.trim()) { record.notes = withNote(record.notes, `[suggestion] ${reason.trim().replace(/\s*\n\s*/g, ' ')}`); }
    if (actions.length) { record.notes = withNote(record.notes, suggestionActionsLine(actions)); }
    // eslint-disable-next-line @typescript-eslint/naming-convention -- the todo schema's YAML key
    record.filed_by = { ...filedBy, at: filedBy.at ?? now.toISOString().slice(0, 16) };
    return record;
}

/**
 * The todo Add todo will create from an entry (sugcheck1): its record as read back, built by
 * utils/suggestedTodoRecord.ts `recordToCreate` with the add time's `[suggested by <origin>]`.
 */
export function addRecordOf(entry: Pick<SuggestedTodoEntry, 'todo' | 'filedBy'>): Record<string, unknown> {
    const origin = originLabel(entry.filedBy);
    return recordToCreate(entry.todo, origin ? suggestedByNote(origin) : undefined);
}

/**
 * Suggestion `todo` as Add todo will create it, before it is filed (sugcheck1): written as {@link fileSuggestedTodo}
 * writes it, read back as the Suggested todos tab reads it, built with {@link addRecordOf}. The suggest check runs the
 * add check on this record, so an accepted suggestion can be added. Throws what the store's write throws.
 */
export function suggestionAsAdded(quest: string, todo: Record<string, unknown>, filedBy: Record<string, string>, reason?: string, now: Date = new Date()): Record<string, unknown> {
    const read = questTodo.todoAsWrittenAndRead(suggestionRecord(todo, filedBy, reason, now) as questTodo.TodoJson);
    return addRecordOf(entryOf(quest, 'open', suggestionFilePath(quest), read));
}

/** Dismiss open suggestion `id` of `quest`: moved to the `-deleted` sibling with `reason` in its notes. */
export function dismissSuggestedTodo(quest: string, id: string, reason?: string, now: Date = new Date()): { ok: true } | { ok: false; error: string } {
    const file = suggestionFilePath(quest);
    const item = fs.existsSync(file) ? questTodo.findTodoByIdInFile(file, id) : undefined;
    if (!item) { return { ok: false, error: `Quest ${quest} has no open suggestion ${id}.` }; }
    const date = localDateOf(now);
    questTodo.updateTodoInFile(file, id, { notes: withNote(item.notes, `[dismissed ${date}] ${(reason ?? '').trim().replace(/\s*\n\s*/g, ' ')}`.trimEnd()) });
    const r = deleteTodos(file, [id], { anyStatus: true });
    if (r.error || !r.moved.includes(id)) { return { ok: false, error: r.error ?? r.skipped.find((s) => s.id === id)?.reason ?? `Suggestion ${id} was not dismissed.` }; }
    return { ok: true };
}

/** `notes` without the archive line. */
function withoutArchiveLine(notes: unknown): string {
    return (typeof notes === 'string' ? notes : '').split('\n').filter((l) => !ARCHIVE_NOTE_LINE.test(l.trim())).join('\n').trimEnd();
}

/** Move open suggestion `id` of `quest` to the TODO Archive with `mark` (relevt2); a mark it has is replaced. */
export function archiveSuggestedTodo(quest: string, id: string, mark: ArchiveMark): { ok: true } | { ok: false; error: string } {
    const file = suggestionFilePath(quest);
    const item = fs.existsSync(file) ? questTodo.findTodoByIdInFile(file, id) : undefined;
    if (!item) { return { ok: false, error: `Quest ${quest} has no open suggestion ${id}.` }; }
    questTodo.updateTodoInFile(file, id, { notes: withNote(withoutArchiveLine(item.notes), archiveNoteLine(mark)) });
    return { ok: true };
}

/** Take open suggestion `id` of `quest` out of the TODO Archive (Restore, or its reminder). */
export function restoreSuggestedTodo(quest: string, id: string): { ok: true } | { ok: false; error: string } {
    const file = suggestionFilePath(quest);
    const item = fs.existsSync(file) ? questTodo.findTodoByIdInFile(file, id) : undefined;
    if (!item || !splitSuggestionNotes(item.notes).archive) { return { ok: false, error: `Quest ${quest} has no archived suggestion ${id}.` }; }
    const notes = withoutArchiveLine(item.notes);
    questTodo.updateTodoInFile(file, id, { notes });
    return { ok: true };
}

/** The archived suggestions of `quests` whose reminder has come at `now`: back on the Suggested todos tab. Answers `<quest>/<id>`s. */
export function releaseDueSuggestionReminders(quests: readonly string[], now: Date = new Date()): string[] {
    const out: string[] = [];
    for (const e of listSuggestedTodos(quests, 'open')) {
        if (!e.archive || !reminderDue(e.archive, now)) { continue; }
        if (restoreSuggestedTodo(e.quest, String(e.todo.id)).ok) { out.push(`${e.quest}/${String(e.todo.id)}`); }
    }
    return out;
}

/** Mark open suggestion `id` of `quest` added as `addedAs`: moved to the `-archived` sibling, its notes naming the id. */
export function markSuggestionAdded(quest: string, id: string, addedAs: string, now: Date = new Date()): { ok: true } | { ok: false; error: string } {
    const file = suggestionFilePath(quest);
    const item = fs.existsSync(file) ? questTodo.findTodoByIdInFile(file, id) : undefined;
    if (!item) { return { ok: false, error: `Quest ${quest} has no open suggestion ${id}.` }; }
    questTodo.updateTodoInFile(file, id, { notes: withNote(item.notes, `[added as ${addedAs} ${localDateOf(now)}]`) });
    const r = archiveTodos(file, [id], { anyStatus: true });
    if (r.error || !r.moved.includes(id)) { return { ok: false, error: r.error ?? r.skipped.find((s) => s.id === id)?.reason ?? `Suggestion ${id} was not marked added.` }; }
    return { ok: true };
}
