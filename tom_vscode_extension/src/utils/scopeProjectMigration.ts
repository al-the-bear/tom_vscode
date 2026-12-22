/**
 * The `_ai` format migration's step of format version 16: a todo's `scope.project` is retired into
 * `scope.projects` (01a_cex8b).
 *
 * `scope.project` named one project, `scope.projects` the packages a todo touches; the old todo panel wrote the first
 * of `scope.projects` as `scope.project` too. From version 16 a scope names its projects in one list: every
 * `scope.project` is added to `scope.projects` (first, when the list does not hold it yet; the list made when there is
 * none) and the key removed — in every `*.todo.yaml` under `_ai`: the quests' live, archived and deleted todo files,
 * `workspace.todo.yaml`, the session todo lists. An empty `scope.project` is removed without a trace.
 *
 * A todo file's own top-level `scope` (the default of its todos) is folded the same way. The files keep their layout
 * byte for byte but for the scopes: the edits are splices into the text at the nodes' source ranges (a YAML writer
 * would re-fold every block scalar), the new `projects` in the place of `project`, a list item in the list's own
 * style. Idempotent: a second run changes nothing.
 * vscode-free.
 */

import * as fs from 'fs';
import * as path from 'path';
import { isMap, isPair, isScalar, isSeq, parseDocument, type YAMLMap } from 'yaml';

/** The format version this step brings the files to. */
export const SCOPE_PROJECT_FORMAT_VERSION = 16;

/** Folders under `_ai` the walk never enters. */
const SKIPPED = new Set(['.git', 'node_modules', 'local']);

/** Every `*.todo.yaml` under `aiRoot`, sorted. */
export function todoFilesUnder(aiRoot: string): string[] {
    const out: string[] = [];
    const walk = (dir: string): void => {
        let entries: fs.Dirent[];
        try { entries = fs.readdirSync(dir, { withFileTypes: true }); } catch { return; }
        for (const e of entries) {
            if (e.isDirectory()) {
                if (!SKIPPED.has(e.name)) { walk(path.join(dir, e.name)); }
            } else if (e.isFile() && e.name.endsWith('.todo.yaml')) {
                out.push(path.join(dir, e.name));
            }
        }
    };
    walk(aiRoot);
    return out.sort();
}

/** One todo whose `scope.project` was folded: its id and the project. */
export interface FoldedScopeProject {
    id: string;
    project: string;
    /** It was added to `scope.projects` (false: the list held it already, or it was empty). */
    added: boolean;
}

/** One edit of a todo file's text: `text` replaces `[start, end)`. */
interface Splice { start: number; end: number; text: string }

const lineStart = (text: string, at: number): number => text.lastIndexOf('\n', at - 1) + 1;
/** The end of the line `at` is on, its newline included. */
const lineEnd = (text: string, at: number): number => { const nl = text.indexOf('\n', at); return nl < 0 ? text.length : nl + 1; };
/** A project name as a YAML scalar: plain when it can be, else double-quoted. */
const scalar = (name: string): string => (/^[A-Za-z0-9_][A-Za-z0-9_.\/-]*$/.test(name) ? name : JSON.stringify(name));

/**
 * The splices that fold one scope map's `project` into its `projects`, written into the text as it stands (nothing
 * else of the file is touched): the project put first into `projects` when the list lacks it, a new `projects` in
 * the place of `project`, the `project` entry removed. Null when the map has no `project`.
 */
function scopeSplices(text: string, scope: YAMLMap): { splices: Splice[]; project: string; added: boolean } | null {
    const pair = scope.items.find((p) => isPair(p) && String(isScalar(p.key) ? p.key.value : p.key) === 'project');
    if (!pair || !isScalar(pair.key) || !pair.key.range) { return null; }
    const raw = isScalar(pair.value) ? pair.value.value : pair.value;
    const project = raw === null || raw === undefined ? '' : String(raw).trim();
    const keyStart = pair.key.range[0];
    const valueEnd = isScalar(pair.value) && pair.value.range ? pair.value.range[1] : pair.key.range[1] + 1;
    const flow = Boolean(scope.flow);
    // The `project` entry's own text: its line in a block map; `project: x` and the comma after it in a flow map.
    const removal = (): Splice => {
        if (!flow) { return { start: lineStart(text, keyStart), end: lineEnd(text, valueEnd), text: '' }; }
        const after = /^\s*,\s*/.exec(text.slice(valueEnd));
        if (after) { return { start: keyStart, end: valueEnd + after[0].length, text: '' }; }
        const before = /,\s*$/.exec(text.slice(0, keyStart));
        return { start: before ? keyStart - before[0].length : keyStart, end: valueEnd, text: '' };
    };
    const list = scope.get('projects', true);
    if (!project) { return { splices: [removal()], project, added: false }; }
    if (isSeq(list)) {
        const names = list.items.map((i) => String(isScalar(i) ? i.value : i).trim());
        if (names.includes(project)) { return { splices: [removal()], project, added: false }; }
        const first = list.items[0];
        let insert: Splice;
        if (list.flow || !first || !isScalar(first) || !first.range) {
            // `[a, b]` (or `[]`): the project first, inside the bracket.
            const open = list.range ? list.range[0] : -1;
            if (open < 0 || text[open] !== '[') { return null; }
            insert = { start: open + 1, end: open + 1, text: list.items.length ? `${scalar(project)}, ` : scalar(project) };
        } else {
            const itemLine = lineStart(text, first.range[0]);
            insert = { start: itemLine, end: itemLine, text: `${text.slice(itemLine, first.range[0])}${scalar(project)}\n` };
        }
        return { splices: [removal(), insert], project, added: true };
    }
    if (flow) { return { splices: [{ start: keyStart, end: valueEnd, text: `projects: [${scalar(project)}]` }], project, added: true }; }
    // A block map without a list: `projects` with the project as its item, in the place of `project`.
    const indent = text.slice(lineStart(text, keyStart), keyStart);
    return { splices: [{ start: lineStart(text, keyStart), end: lineEnd(text, valueEnd), text: `${indent}projects:\n${indent}  - ${scalar(project)}\n` }], project, added: true };
}

/**
 * Fold every `scope.project` of a todo file's text — its todos' and its own top-level scope's — into `scope.projects`,
 * as splices into the text (nothing else changes). Answers the new text and the scopes changed (the file's own as id
 * `(file)`); the text unchanged when none holds `project`.
 */
export function foldScopeProjectsInText(text: string): { text: string; folded: FoldedScopeProject[] } {
    const doc = parseDocument(text);
    const folded: FoldedScopeProject[] = [];
    const splices: Splice[] = [];
    const take = (id: string, scope: unknown): void => {
        if (!isMap(scope)) { return; }
        const r = scopeSplices(text, scope);
        if (!r) { return; }
        splices.push(...r.splices);
        folded.push({ id, project: r.project, added: r.added });
    };
    take('(file)', doc.get('scope', true));
    const todos = doc.get('todos', true);
    if (isSeq(todos)) {
        for (const node of todos.items) {
            if (isMap(node)) { take(String(node.get('id') ?? '?'), node.get('scope', true)); }
        }
    }
    let out = text;
    for (const s of splices.sort((a, b) => b.start - a.start || b.end - a.end)) { out = out.slice(0, s.start) + s.text + out.slice(s.end); }
    return { text: out, folded };
}

export interface ScopeProjectMigrationContext {
    aiRoot: string;
    apply: boolean;
    change(quest: string, detail: string): void;
    problem(quest: string, detail: string): void;
}

/** The quest a todo file belongs to (`quests/<quest>/…`), else `(workspace)`. */
function questOf(aiRoot: string, file: string): string {
    const parts = path.relative(aiRoot, file).split(path.sep);
    return parts[0] === 'quests' && parts.length > 2 ? parts[1] : '(workspace)';
}

/** Run the step over every todo file under `_ai`; answers the number of todos changed. */
export function migrateScopeProject(ctx: ScopeProjectMigrationContext): number {
    let count = 0;
    for (const file of todoFilesUnder(ctx.aiRoot)) {
        const text = fs.readFileSync(file, 'utf8');
        if (!/^\s*project\s*:/m.test(text)) { continue; }
        const quest = questOf(ctx.aiRoot, file);
        const rel = path.relative(ctx.aiRoot, file).split(path.sep).join('/');
        const errors = parseDocument(text).errors;
        if (errors.length) { ctx.problem(quest, `${rel}: does not parse (${errors[0].message}); scope.project left`); continue; }
        const { text: next, folded } = foldScopeProjectsInText(text);
        if (!folded.length) { continue; }
        count += folded.length;
        const added = folded.filter((f) => f.added).length;
        ctx.change(quest, `${rel}: scope.project folded into scope.projects in ${folded.length} scope(s) (${added} added to the list)`);
        if (ctx.apply) { fs.writeFileSync(file, next, 'utf8'); }
    }
    return count;
}
