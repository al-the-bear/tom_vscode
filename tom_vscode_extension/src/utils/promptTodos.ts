/**
 * Prompt todos (collab_execution 05_cex3): a queued prompt (or a chat panel Send routed through the queue) whose work
 * type is a process runs as a process item, and a process item belongs to a todo. The prompt is put into a todo of its
 * own — in the session todo list of the session the item runs in (`history/<host>/sessions/<session>/
 * session-todos.todo.yaml`, services/sessionTodoFiles.ts), never in the quest's todo files — holding the prompt as its
 * description and the process's position in its `processes` entry. It is erased once the item's process has finished
 * or the item is removed; on an error it stays, so the item can be reset and run again.
 *
 * Its id is `prompt_<date code>-<item id>` (lower case): the process item's ports find it by that prefix in the quest's
 * session todo files. vscode-free (fs and yaml).
 */

import * as fs from 'fs';
import * as path from 'path';
import { isMap, isSeq, parse as parseYaml, parseDocument, type YAMLSeq } from 'yaml';

import { buildIdPrefix } from './idPrefix';
import { forceBlockStyle } from './todoYamlDocument';
import { writeTodoFileText } from './todoFileWrites';
import type { TodoProcessEntry } from './todoReleaseModel';
import { todoYamlText } from './todoYamlDocument';

/** The id prefix of a prompt todo. */
export const PROMPT_TODO_PREFIX = 'prompt_';

/** The id of the prompt todo of queue item `itemId`. */
export function promptTodoId(itemId: string, now: Date): string {
    const tail = itemId.toLowerCase().replace(/[^a-z0-9-]+/g, '-').replace(/^-+|-+$/g, '') || 'item';
    return `${PROMPT_TODO_PREFIX}${buildIdPrefix(now)}-${tail}`;
}

/** Whether `id` is a prompt todo's. */
export function isPromptTodoId(id: string): boolean {
    return id.startsWith(PROMPT_TODO_PREFIX);
}

/** A prompt todo as read back. */
export interface PromptTodo {
    id: string;
    title: string;
    description: string;
    status: string;
    processes: TodoProcessEntry[];
}

type Raw = Record<string, unknown>;

function readTodos(file: string): Raw[] {
    try {
        const doc = parseYaml(fs.readFileSync(file, 'utf8')) as { todos?: unknown } | null;
        return Array.isArray(doc?.todos) ? (doc!.todos as unknown[]).filter((t): t is Raw => typeof t === 'object' && t !== null) : [];
    } catch { return []; }
}

function asPromptTodo(t: Raw): PromptTodo {
    return {
        id: String(t.id), title: String(t.title ?? ''), description: String(t.description ?? ''), status: String(t.status ?? 'in-progress'),
        processes: Array.isArray(t.processes) ? (t.processes as TodoProcessEntry[]) : [],
    };
}

/** The prompt todo `id` in one of `files`, with its file; undefined when none holds it. */
export function findPromptTodo(files: readonly string[], id: string): { file: string; todo: PromptTodo } | undefined {
    for (const file of files) {
        const t = readTodos(file).find((x) => x.id === id);
        if (t) { return { file, todo: asPromptTodo(t) }; }
    }
    return undefined;
}

/** The index of todo `id` in the list node; -1 when absent. */
function indexOfTodo(todos: YAMLSeq, id: string): number {
    return todos.items.findIndex((n) => isMap(n) && n.get('id') === id);
}

/** Edit the todo list of `file` (created when missing) and write it back. */
function editFile(file: string, edit: (todos: YAMLSeq, doc: ReturnType<typeof parseDocument>) => void): void {
    const doc = fs.existsSync(file) ? parseDocument(fs.readFileSync(file, 'utf8')) : parseDocument('todos: []\n');
    if (doc.errors.length) { throw new Error(`${path.basename(file)} does not parse: ${doc.errors[0].message}`); }
    let todos = doc.get('todos', true);
    if (!isSeq(todos)) { doc.set('todos', doc.createNode([])); todos = doc.get('todos', true); }
    edit(todos as YAMLSeq, doc);
    fs.mkdirSync(path.dirname(file), { recursive: true });
    writeTodoFileText(file, todoYamlText(doc));
}

/** Put the prompt into a todo of `file` (the session's todo list). */
export function createPromptTodo(file: string, o: { id: string; prompt: string; origin: string; now: Date }): PromptTodo {
    const firstLine = o.prompt.split('\n').find((l) => l.trim())?.trim() ?? '';
    const title = `Prompt: ${firstLine.length > 70 ? `${firstLine.slice(0, 69)}…` : firstLine || '(empty)'}`;
    const todo = {
        id: o.id, title, description: o.prompt, status: 'in-progress', priority: 'medium',
        tags: ['prompt-todo'], notes: `The prompt of ${o.origin}, run through its work type's process; erased once processed.`,
        created: o.now.toISOString().slice(0, 10),
    };
    editFile(file, (todos, doc) => {
        const node = doc.createNode(todo);
        forceBlockStyle(node);
        todos.add(node);
        forceBlockStyle(todos);
    });
    return { id: o.id, title, description: o.prompt, status: 'in-progress', processes: [] };
}

/** Write the prompt todo's `processes` (the process item's position). */
export function writePromptTodoEntries(file: string, id: string, entries: TodoProcessEntry[]): void {
    editFile(file, (todos, doc) => {
        const index = indexOfTodo(todos, id);
        if (index < 0) { throw new Error(`no prompt todo "${id}" in ${path.basename(file)}`); }
        doc.setIn(['todos', index, 'processes'], doc.createNode(JSON.parse(JSON.stringify(entries))));
    });
}

/** Erase the prompt todo `id` from `file`; false when it was not there. */
export function erasePromptTodo(file: string, id: string): boolean {
    if (!fs.existsSync(file)) { return false; }
    let erased = false;
    editFile(file, (todos) => {
        const index = indexOfTodo(todos, id);
        if (index >= 0) { todos.items.splice(index, 1); erased = true; }
    });
    return erased;
}
