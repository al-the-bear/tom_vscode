/**
 * Naming helpers for the todo archive/delete file rule (TRA01).
 *
 * The archive/delete sibling of a todo file is derived by suffixing the
 * FIRST dot-separated segment of the file name with `-archived` /
 * `-deleted`:
 *
 *   todos.vscode_extension.todo.yaml
 *     -> todos-archived.vscode_extension.todo.yaml   (archive)
 *     -> todos-deleted.vscode_extension.todo.yaml    (delete)
 *
 * A file whose first segment already ends in `-archived` or `-deleted`
 * is TERMINAL: it can never be the source of an archive/delete move, and
 * the editor shows no archive/delete buttons for it. The derivation
 * helpers throw when given a terminal name — callers are expected to
 * guard with `isArchivedOrDeletedTodoFile` first.
 *
 * All helpers accept either a bare file name or a full path; only the
 * basename is inspected/transformed.
 */

import * as path from 'path';

const ARCHIVED_SUFFIX = '-archived';
const DELETED_SUFFIX = '-deleted';
/** The suggested todos of a quest (sugtodos1): `todos-suggested.<quest>.todo.yaml` and its own siblings. */
const SUGGESTED_STEM = 'todos-suggested';

/** First dot-separated segment of the basename. */
function firstSegment(fileName: string): string {
    const base = path.basename(fileName);
    const dot = base.indexOf('.');
    return dot === -1 ? base : base.slice(0, dot);
}

/**
 * True when the file holds suggested todos (sugtodos1): `todos-suggested.<quest>.todo.yaml` (open suggestions), or its
 * `-archived` (added) or `-deleted` (dismissed) sibling. Such a file is none of a quest's todo files: no listing scope
 * but `showSuggestedFiles` admits it, so a suggestion is in no todo list, no walk and no id group, and reserves no id.
 */
export function isSuggestedTodoFile(fileName: string): boolean {
    const first = firstSegment(fileName);
    return first === SUGGESTED_STEM || first === SUGGESTED_STEM + ARCHIVED_SUFFIX || first === SUGGESTED_STEM + DELETED_SUFFIX;
}

/** The file of a quest's open suggested todos: `todos-suggested.<quest>.todo.yaml`. */
export function suggestedTodoFileName(questId: string): string {
    return `${SUGGESTED_STEM}.${questId}.todo.yaml`;
}

/** True when the file is a terminal ARCHIVE file (`-archived` first segment) of a quest's todos (never a suggestion file). */
export function isArchivedTodoFile(fileName: string): boolean {
    return firstSegment(fileName).endsWith(ARCHIVED_SUFFIX) && !isSuggestedTodoFile(fileName);
}

/** True when the file is a terminal DELETE file (`-deleted` first segment) of a quest's todos (never a suggestion file). */
export function isDeletedTodoFile(fileName: string): boolean {
    return firstSegment(fileName).endsWith(DELETED_SUFFIX) && !isSuggestedTodoFile(fileName);
}

/**
 * True when no todo may be moved OUT of the file: an `-archived` / `-deleted` sibling, of a quest's todos or of its
 * suggestions.
 */
export function isTerminalTodoFile(fileName: string): boolean {
    const first = firstSegment(fileName);
    return first.endsWith(ARCHIVED_SUFFIX) || first.endsWith(DELETED_SUFFIX);
}

/** True when the file is one of a quest's live todo files: no terminal sibling, no suggestion file. */
export function isLiveQuestTodoFile(fileName: string): boolean {
    return fileName.endsWith('.todo.yaml') && !isArchivedOrDeletedTodoFile(fileName) && !isSuggestedTodoFile(fileName);
}

/**
 * True when the file is a terminal archive/delete file — i.e. the first
 * dot-separated segment of its basename ends in `-archived` or `-deleted`.
 */
export function isArchivedOrDeletedTodoFile(fileName: string): boolean {
    return isArchivedTodoFile(fileName) || isDeletedTodoFile(fileName);
}

/**
 * Which classes of todo file a listing should include (TRA13).
 *
 * A todo file is exactly one of three kinds, decided by its first
 * dot-segment: `-archived` (archive sibling), `-deleted` (delete sibling),
 * or otherwise NORMAL — which covers both the quest todo files and the
 * session todo files, since neither is terminal.
 *
 * The defaults answer the question "what does the caller mean by *the*
 * todos of this quest": the live ones. Archived and deleted todos are
 * deliberately retired, so counting or iterating over them is virtually
 * always a bug — see the `<prefix>*` repeat count, which used to inflate
 * its iteration count with todos the user had archived. Callers that
 * genuinely need the retired files (the file picker, find-by-id lookups
 * that must still resolve an archived todo) opt back in explicitly.
 */
export interface TodoFileScope {
    /** Include non-terminal files (quest + session todos). Default `true`. */
    showNormalFiles?: boolean;
    /** Include `-archived` siblings. Default `false`. */
    showArchiveFiles?: boolean;
    /** Include `-deleted` siblings. Default `false`. */
    showDeletedFiles?: boolean;
    /** Include the suggested-todo files (sugtodos1). Default `false`; {@link ALL_TODO_FILES} leaves them out too. */
    showSuggestedFiles?: boolean;
}

/** Scope that admits every todo file, for callers that must see retired ones. */
export const ALL_TODO_FILES: TodoFileScope = Object.freeze({
    showNormalFiles: true,
    showArchiveFiles: true,
    showDeletedFiles: true,
});

/** True when `fileName` belongs to the classes admitted by `scope`. */
export function matchesTodoFileScope(fileName: string, scope?: TodoFileScope): boolean {
    if (isSuggestedTodoFile(fileName)) { return scope?.showSuggestedFiles === true; }
    if (isArchivedTodoFile(fileName)) { return scope?.showArchiveFiles === true; }
    if (isDeletedTodoFile(fileName)) { return scope?.showDeletedFiles === true; }
    return scope?.showNormalFiles !== false;
}

function derivedName(fileName: string, suffix: string): string {
    const first = firstSegment(fileName);
    if (first.endsWith(ARCHIVED_SUFFIX) || first.endsWith(DELETED_SUFFIX)) {
        throw new Error(
            `Cannot derive an archive/delete sibling for terminal todo file: ${path.basename(fileName)}`,
        );
    }
    const dir = path.dirname(fileName);
    const base = path.basename(fileName);
    const dot = base.indexOf('.');
    const newBase = dot === -1
        ? base + suffix
        : base.slice(0, dot) + suffix + base.slice(dot);
    // path.dirname('name.yaml') === '.' — return the bare name in that case.
    return dir === '.' && !fileName.includes(path.sep) && !fileName.includes('/')
        ? newBase
        : path.join(dir, newBase);
}

/** Archive sibling name (first segment suffixed with `-archived`). */
export function archivedTodoFileName(fileName: string): string {
    return derivedName(fileName, ARCHIVED_SUFFIX);
}

/** Delete sibling name (first segment suffixed with `-deleted`). */
export function deletedTodoFileName(fileName: string): string {
    return derivedName(fileName, DELETED_SUFFIX);
}

/**
 * The live file a terminal sibling came from: the `-archived` / `-deleted`
 * suffix taken off its first segment (`todos-archived.q.todo.yaml` →
 * `todos.q.todo.yaml`). A live file name is answered as it is.
 */
export function liveTodoFileName(fileName: string): string {
    const dir = path.dirname(fileName);
    const base = path.basename(fileName);
    const dot = base.indexOf('.');
    const first = dot === -1 ? base : base.slice(0, dot);
    const rest = dot === -1 ? '' : base.slice(dot);
    const live = first.replace(/-(archived|deleted)$/, '') + rest;
    return dir === '.' && !fileName.includes(path.sep) && !fileName.includes('/') ? live : path.join(dir, live);
}
