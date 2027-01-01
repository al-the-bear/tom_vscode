/**
 * The record a suggested todo is created as (sugcheck1): ONE function, {@link recordToCreate}, used where the todo is
 * added (handlers/todoAddFlow.ts) and where a suggestion is checked before it is accepted (tomAi_suggestTodo,
 * tomAi_answerUser's `suggestedTodos`, the Q&A editor's Suggested todos tab). Both checks then run on the same record,
 * so a suggestion that is accepted can be added.
 *
 * A suggestion is stored and read back before it is added: the store adds what it owns (`filed_by`, `created`,
 * `updated`, its note lines; an `-archived` / `-deleted` stamp), and the reader adds its own (`_extra`, `_sourceFile`,
 * and keys it fills with undefined, e.g. a reference's absent `type`). None of it is the todo's: it is taken out here.
 * Pure (no vscode, no file access).
 */

import { parseEntryActions, type EntryAction } from './entryActions';
import { parseArchiveNoteLine, type ArchiveMark } from './qaArchive';
import { toTodoDate } from './todoDates';

/** What the suggestion store and the todo reader own: never part of the todo created from a suggestion. */
export const STORE_OWNED_FIELDS: readonly string[] = ['filed_by', 'created', 'updated', 'deleted', 'archived', '_extra', '_sourceFile'];

/** The date fields of the record to create, written as `YYYY-MM-DD`. */
const DATE_FIELDS = ['due', 'completed_date'] as const;

/** The store's own note lines: why it was suggested, why it was dismissed, the id it was added as. */
export const SUGGESTION_REASON_LINE = /^\[suggestion\] ?(.*)$/;
export const SUGGESTION_DISMISSED_LINE = /^\[dismissed (\S+)\] ?(.*)$/;
export const SUGGESTION_ADDED_LINE = /^\[added as (\S+) (\S+)\]$/;
/** The suggestion's buttons in the Q&A editor (qaactions1): the actions as JSON, one line. */
export const SUGGESTION_ACTIONS_LINE = /^\[suggestion-actions\] (\[.*\])$/;

/** The note line that stores a suggestion's actions. */
export function suggestionActionsLine(actions: readonly EntryAction[]): string {
    return `[suggestion-actions] ${JSON.stringify(actions)}`;
}

/** The store's own lines of a suggestion's notes, read. */
export interface SuggestionNotes {
    notes?: string;
    reason?: string;
    dismissedReason?: string;
    addedAs?: string;
    actions?: EntryAction[];
    /** In the Q&A editor's TODO Archive (relevt2): the `[qa-archive ...]` line. */
    archive?: ArchiveMark;
}

/** A record's notes without the store's own lines, and those lines read. */
export function splitSuggestionNotes(notes: unknown): SuggestionNotes {
    if (typeof notes !== 'string') { return {}; }
    const keep: string[] = [];
    const out: SuggestionNotes = {};
    for (const line of notes.split('\n')) {
        const archived = parseArchiveNoteLine(line);
        if (archived) { out.archive = archived; continue; }
        const act = SUGGESTION_ACTIONS_LINE.exec(line);
        if (act) {
            // A line that no longer reads as actions is dropped with the store's other lines: never part of the todo.
            try { const parsed = parseEntryActions(JSON.parse(act[1])); if ('actions' in parsed && parsed.actions.length) { out.actions = parsed.actions; } } catch { /* not JSON */ }
            continue;
        }
        const r = SUGGESTION_REASON_LINE.exec(line);
        if (r) { out.reason = r[1]; continue; }
        const d = SUGGESTION_DISMISSED_LINE.exec(line);
        if (d) { out.dismissedReason = d[2] || undefined; continue; }
        const a = SUGGESTION_ADDED_LINE.exec(line);
        if (a) { out.addedAs = a[1]; continue; }
        keep.push(line);
    }
    const rest = keep.join('\n').trim();
    if (rest) { out.notes = rest; }
    return out;
}

/** `value` without undefined keys (nested too) and with a Date as its `YYYY-MM-DD`: what a YAML or JSON write keeps. */
function plain(value: unknown): unknown {
    if (value instanceof Date) { return value.toISOString().slice(0, 10); }
    if (Array.isArray(value)) { return value.filter((v) => v !== undefined).map(plain); }
    if (value && typeof value === 'object') {
        const out: Record<string, unknown> = {};
        for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
            if (v !== undefined) { out[k] = plain(v); }
        }
        return out;
    }
    return value;
}

/**
 * The todo to create from suggested record `stored` (as stored, or as read back): without what the store and the
 * reader own ({@link STORE_OWNED_FIELDS}, every `_` key, keys left undefined) and without the store's note lines;
 * `addNote` (the add time's `[suggested by <origin>]`) appended to its notes; the dates as `YYYY-MM-DD`.
 */
export function recordToCreate(stored: Record<string, unknown>, addNote?: string): Record<string, unknown> {
    const todo: Record<string, unknown> = {};
    for (const [key, value] of Object.entries(stored)) {
        if (key.startsWith('_') || STORE_OWNED_FIELDS.includes(key) || value === undefined) { continue; }
        todo[key] = plain(value);
    }
    const notes = splitSuggestionNotes(todo.notes).notes;
    const withAdd = [notes, addNote].filter((n): n is string => !!n && !!n.trim()).join('\n');
    if (withAdd) { todo.notes = withAdd; } else { delete todo.notes; }
    for (const field of DATE_FIELDS) {
        const v = todo[field];
        if (typeof v === 'string' && v) {
            try { todo[field] = toTodoDate(field, v); } catch { /* not a date: the create check names it */ }
        }
    }
    return todo;
}
