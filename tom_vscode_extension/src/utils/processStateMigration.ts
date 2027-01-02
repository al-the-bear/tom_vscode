/**
 * The run state files of the old process engine moved into todos (release_cycles 02b_rcy2; format version 14, the
 * `_ai` format migration's step `process-state-into-todos`, aiFormatMigration.ts). For each
 * `config/process-state.<quest>[.<run>].yaml` of a quest:
 *
 *   - **its top level names a process:** a todo `proc<n>_<date code>-<run>` is created in the quest's
 *     `todos.<quest>.todo.yaml` — titled by the run's `process-subject`, else `<process> (run <run>)`; `in-progress`
 *     (`completed` when the position is); `migrated_from` the file's path in the quest folder; a `notes` line — with
 *     one `processes` entry: the whole stack as `position` (processStateYaml.ts), the process's declared
 *     `runParameters` found in this machine's run variable file as `variables`, the run's name as its lane `run`
 *     (the `default` file's process: the lane named after the process, as defaultRunMigration.ts names it);
 *     this machine's staged and pending queue items of the process are linked to the todo
 *     ({@link linkProcessQueueItems}); the file moves to `config/migrated/` (never deleted);
 *   - **no process, or a path a todo's `migrated_from` names already** (a file a reconcile brought back): the file
 *     moves to `config/migrated/` without a todo;
 *   - **a file that does not parse** stays where it is and is reported; a todo write that fails leaves the file in
 *     place, so the next try migrates it (services/processStateFillIn.ts tries again at every start).
 *
 * The todo file is written under its lock (`<file>.lock`, lockedConfigWrite.ts), and the check that the state file
 * is still there and not migrated yet is made again under it, so two windows starting at once create one todo. One
 * entry in the quest's Q&A journal lists what moved.
 *
 * vscode-free.
 */

import * as fs from 'fs';
import * as path from 'path';
import { isSeq, parse as parseYaml, parseDocument, type YAMLSeq } from 'yaml';

import { acquireConfigLock } from './lockedConfigWrite';
import { buildIdPrefix } from './idPrefix';
import { PROCESS_SUBJECT_VARIABLE, parseProcessStateStack, parseProcessYaml, type ProcessState } from './processDefinition';
import { DEFAULT_RUN } from './processRuns';
import { positionToYaml } from './processStateYaml';
import { questConfigFolder } from './questConfigFiles';
import { runOfStateFile } from './legacyProcessStateFiles';
import { runNameForProcess } from './defaultRunMigration';
import { todoIdRuleError } from './todoIdRule';
import { forceBlockStyle } from './todoYamlDocument';
import { writeTodoFileText } from './todoFileWrites';
import { appendQaBlocks, processDecisionBlock } from './qaJournalBlocks';
import type { TodoProcessEntry } from './todoReleaseModel';
import { todoYamlText } from './todoYamlDocument';

/** Where a migrated state file goes, in the quest's `config/` folder. */
export const MIGRATED_STATE_FOLDER = 'migrated';

/** The todo field naming the state file a todo was migrated from (relative to the quest folder). */
export const MIGRATED_FROM_FIELD = 'migrated_from';

/** What happened to one state file. */
export interface MigratedStateFile {
    quest: string;
    /** The file, relative to the quest folder (`config/process-state.<quest>.<run>.yaml`). */
    file: string;
    /** The run the file was the state of. */
    run: string;
    /**
     * `todo`: a todo created; `noProcess` / `alreadyMigrated`: moved without a todo; `unparsable` / `writeFailed`: left
     * in place.
     */
    outcome: 'todo' | 'noProcess' | 'alreadyMigrated' | 'unparsable' | 'writeFailed';
    process?: string;
    todoId?: string;
    title?: string;
    lane?: string;
    variables?: string[];
    queueItems?: string[];
    /** The todo naming the file already (`alreadyMigrated`), or why it failed. */
    detail?: string;
}

export interface ProcessStateMigrationContext {
    /** The `_ai` folder. */
    aiRoot: string;
    quest: string;
    /** This machine's host slug (its run variable files `<quest>.<host>[.<run>].chatvariable.yaml`). */
    hostSlug: string;
    /** false: list what would be done, write nothing. */
    apply: boolean;
    /** The time recorded (ids, notes, journal); default now. */
    now?: Date;
    /**
     * The file a config file is read from: on a dry run of the format migration a state file may still be where the
     * step `config-files` (formatV11/configFiles.ts) would have moved it from. Default: the file itself.
     */
    configInput?(configFile: string): string;
    /** Write the quest's Q&A journal entry (default true when applying). */
    journal?: boolean;
}

const isObject = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);

function list(folder: string): string[] {
    try { return fs.readdirSync(folder).sort(); } catch { return []; }
}

/** `YYYY-MM-DD` of `d`, local time. */
function localDay(d: Date): string {
    const pad = (n: number) => String(n).padStart(2, '0');
    return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

/** A plain copy (no shared objects: the YAML writer would write anchors and aliases for them). */
function plain<T>(v: T): T {
    return JSON.parse(JSON.stringify(v)) as T;
}

/** The todos of every todo file of the quest folder (live, archived, deleted). */
function questTodos(questFolder: string): Array<Record<string, unknown>> {
    const out: Array<Record<string, unknown>> = [];
    for (const name of list(questFolder).filter((n) => n.endsWith('.todo.yaml'))) {
        try {
            const doc = parseYaml(fs.readFileSync(path.join(questFolder, name), 'utf8')) as { todos?: unknown } | null;
            if (Array.isArray(doc?.todos)) { out.push(...doc!.todos.filter(isObject)); }
        } catch { /* a file that does not read names nothing */ }
    }
    return out;
}

/** The slug of a run in a todo id: lower case, every character but letters, digits and `-` as `-`. */
export function runIdSlug(run: string): string {
    return run.toLowerCase().replace(/[^a-z0-9-]+/g, '-').replace(/^-+|-+$/g, '') || 'run';
}

/** `proc<n>_<date code>-<slug of run>`, `<n>` one above the highest `proc<n>` of `ids`. */
export function nextProcessTodoId(ids: Iterable<string>, run: string, now: Date): string {
    let n = 0;
    for (const id of ids) {
        const m = /^proc(\d+)_/.exec(id);
        if (m) { n = Math.max(n, Number(m[1])); }
    }
    return `proc${n + 1}_${buildIdPrefix(now)}-${runIdSlug(run)}`;
}

/** This machine's custom chat variables of `run` of `quest` (`default`: the window file). */
export function runVariables(aiRoot: string, quest: string, hostSlug: string, run: string): Record<string, string> {
    const name = run === DEFAULT_RUN ? `${quest}.${hostSlug}.chatvariable.yaml` : `${quest}.${hostSlug}.${run}.chatvariable.yaml`;
    try {
        const doc = parseYaml(fs.readFileSync(path.join(aiRoot, 'chat_variables', name), 'utf8')) as { custom?: unknown } | null;
        if (!isObject(doc?.custom)) { return {}; }
        return Object.fromEntries(Object.entries(doc!.custom).filter(([, v]) => typeof v === 'string' || typeof v === 'number' || typeof v === 'boolean').map(([k, v]) => [k, String(v)]));
    } catch { return {}; }
}

/** The `runParameters` process `id` declares (none when its definition is gone or does not read). */
export function declaredRunParameters(aiRoot: string, id: string): string[] {
    try {
        const def = parseProcessYaml(fs.readFileSync(path.join(aiRoot, 'processes', id, `${id}.process.yaml`), 'utf8')).definition;
        return [...(def?.runParameters ?? [])];
    } catch { return []; }
}

/** The declared parameters of `process` among `vars`. */
export function processVariablesOf(aiRoot: string, process: string, vars: Record<string, string>): Record<string, string> {
    const out: Record<string, string> = {};
    for (const k of declaredRunParameters(aiRoot, process)) { if (vars[k] !== undefined) { out[k] = vars[k]; } }
    return out;
}

/** A free name for `name` in `folder`: the name, else `<stem>.<n>.yaml`. */
function freeTarget(folder: string, name: string): string {
    if (!fs.existsSync(path.join(folder, name))) { return path.join(folder, name); }
    const stem = name.replace(/\.yaml$/, '');
    for (let n = 2; ; n++) {
        const candidate = path.join(folder, `${stem}.${n}.yaml`);
        if (!fs.existsSync(candidate)) { return candidate; }
    }
}

/**
 * Move a state file into `config/migrated/` (same name; a file of that name with the same text there already: the
 * file is removed, with another text: `<stem>.<n>.yaml`). Never deletes a text that is not kept.
 */
export function moveToMigrated(stateFile: string): string {
    const folder = path.join(path.dirname(stateFile), MIGRATED_STATE_FOLDER);
    fs.mkdirSync(folder, { recursive: true });
    const same = path.join(folder, path.basename(stateFile));
    if (fs.existsSync(same) && fs.readFileSync(same, 'utf8') === fs.readFileSync(stateFile, 'utf8')) {
        fs.unlinkSync(stateFile);
        return same;
    }
    const target = freeTarget(folder, path.basename(stateFile));
    fs.renameSync(stateFile, target);
    return target;
}

/** The queue item a link names. */
export interface ProcessQueueLink {
    aiRoot: string;
    quest: string;
    /** The run the items were queued in. */
    run: string;
    /** The lane they go to now (the run, or the `default` file's process lane). */
    lane: string;
    process: string;
    todoId: string;
    /** The position the items belong to (the stack's top), for an item that names none. */
    top: ProcessState;
    apply: boolean;
}

/**
 * This machine's staged and pending queue items of `process` in `run` of `quest` linked to todo `todoId`: an item
 * whose `process-run` names the process, a process-move marker, a process item. Each gets `processRun.todoId` and
 * `process`; an item of the `default` run's process goes to the process's lane. An item already linked is left
 * alone. Answers the ids of the items linked (or, on a dry run, that would be).
 */
export function linkProcessQueueItems(o: ProcessQueueLink): string[] {
    const queueFolder = path.join(o.aiRoot, 'queue');
    const linked: string[] = [];
    for (const name of list(queueFolder)) {
        if (!name.endsWith('.entry.queue.yaml') || !name.includes(`_${o.quest}.`)) { continue; }
        const file = path.join(queueFolder, name);
        let doc;
        try { doc = parseDocument(fs.readFileSync(file, 'utf8')); } catch { continue; }
        // eslint-disable-next-line @typescript-eslint/naming-convention -- the queue file's YAML key
        const data = doc.toJS() as { meta?: { quest?: string; status?: string; id?: string }; 'prompt-queue'?: Array<Record<string, unknown>> } | null;
        if (data?.meta?.quest !== o.quest || !['staged', 'pending'].includes(String(data.meta.status))) { continue; }
        const prompts = data['prompt-queue'] ?? [];
        const index = prompts.findIndex((p) => p.type === 'main');
        if (index < 0) { continue; }
        const main = prompts[index];
        const itemRun = typeof main.run === 'string' && main.run ? main.run : DEFAULT_RUN;
        if (itemRun !== o.run) { continue; }
        const pr = isObject(main['process-run']) ? main['process-run'] : undefined;
        if (pr && typeof pr.todoId === 'string' && pr.todoId) { continue; }
        const prProcess = pr && isObject(pr.state) && typeof pr.state.process === 'string' ? pr.state.process : undefined;
        const marker = main['process-move'] !== undefined || (isObject(main.control) && main.control.kind === 'process-move');
        const ofProcess = pr
            ? pr.quest === o.quest && prProcess === o.process
            // Without a position: a marker or a process item of a run (only its process ran there); never on `default`.
            : o.run !== DEFAULT_RUN && (marker || main['process-item'] === true);
        if (!ofProcess) { continue; }
        linked.push(String(data.meta.id ?? name));
        if (!o.apply) { continue; }
        const laneOf = o.lane !== DEFAULT_RUN ? { run: o.lane } : {};
        if (pr) {
            doc.setIn(['prompt-queue', index, 'process-run', 'todoId'], o.todoId);
            doc.setIn(['prompt-queue', index, 'process-run', 'process'], o.process);
            if (o.lane !== itemRun) { doc.setIn(['prompt-queue', index, 'process-run', 'run'], o.lane); }
        } else {
            doc.setIn(['prompt-queue', index, 'process-run'], plain({ quest: o.quest, todoId: o.todoId, process: o.process, ...laneOf, state: o.top }));
        }
        if (o.lane !== itemRun) { doc.setIn(['prompt-queue', index, 'run'], o.lane); }
        fs.writeFileSync(file, doc.toString(), 'utf8');
    }
    return linked;
}

/** Append `todo` to the quest's `todos.<quest>.todo.yaml` (created when missing). */
function appendTodo(todoFile: string, quest: string, todo: Record<string, unknown>, today: string): void {
    const doc = fs.existsSync(todoFile)
        ? parseDocument(fs.readFileSync(todoFile, 'utf8'))
        : parseDocument(`quest: "${quest}"\ncreated: "${today}"\ntodos: []\n`);
    if (doc.errors.length) { throw new Error(`${path.basename(todoFile)} does not parse: ${doc.errors[0].message}`); }
    let todos = doc.get('todos', true);
    if (!isSeq(todos)) {
        doc.set('todos', doc.createNode([]));
        todos = doc.get('todos', true);
    }
    const node = doc.createNode(plain(todo));
    forceBlockStyle(node);
    (todos as YAMLSeq).add(node);
    forceBlockStyle(todos);
    doc.set('updated', today);
    writeTodoFileText(todoFile, todoYamlText(doc));
    // Read back: the migration moves the state file only once its todo is on disk.
    const back = parseYaml(fs.readFileSync(todoFile, 'utf8')) as { todos?: Array<{ id?: unknown }> } | null;
    if (!back?.todos?.some((t) => t?.id === todo.id)) { throw new Error(`todo ${String(todo.id)} is not in ${path.basename(todoFile)} after the write`); }
}

/** The state files of the quest's `config/` folder (on a dry run also those still at the quest folder's top). */
function stateFiles(ctx: ProcessStateMigrationContext, questFolder: string): Array<{ file: string; run: string }> {
    const config = questConfigFolder(questFolder);
    const names = new Set(list(config).filter((n) => runOfStateFile(ctx.quest, n) !== null));
    if (!ctx.apply) { for (const n of list(questFolder)) { if (runOfStateFile(ctx.quest, n) !== null) { names.add(n); } } }
    return [...names].sort().map((n) => ({ file: path.join(config, n), run: runOfStateFile(ctx.quest, n)! }));
}

/** Migrate the run state files of `ctx.quest` (or, with `apply: false`, list what would be done). */
export function migrateProcessStateFiles(ctx: ProcessStateMigrationContext): MigratedStateFile[] {
    const { aiRoot, quest, apply } = ctx;
    const now = ctx.now ?? new Date();
    const today = localDay(now);
    const questFolder = path.join(aiRoot, 'quests', quest);
    const todoFile = path.join(questFolder, `todos.${quest}.todo.yaml`);
    const input = (f: string): string => ctx.configInput?.(f) ?? f;
    const out: MigratedStateFile[] = [];
    // The ids a dry run has handed out already (it writes none, so the next one must not take them again).
    const planned: string[] = [];

    for (const { file, run } of stateFiles(ctx, questFolder)) {
        const source = input(file);
        if (!fs.existsSync(source)) { continue; }
        const rel = `config/${path.basename(file)}`;
        const base: MigratedStateFile = { quest, file: rel, run, outcome: 'unparsable' };
        let text: string;
        let raw: unknown;
        try {
            text = fs.readFileSync(source, 'utf8');
            raw = parseYaml(text);
        } catch (e) {
            out.push({ ...base, detail: (e as Error).message.split('\n')[0] });
            continue;
        }
        if (!isObject(raw)) {
            out.push({ ...base, detail: 'it holds no process state' });
            continue;
        }
        const stack = parseProcessStateStack(text);
        const process = stack.levels[0]?.process ?? '';

        let release: () => void = () => undefined;
        if (apply) {
            try { release = acquireConfigLock(todoFile); } catch (e) {
                out.push({ ...base, outcome: 'writeFailed', ...(process ? { process } : {}), detail: (e as Error).message });
                continue;
            }
        }
        try {
            // Again under the lock: another window may have moved it meanwhile.
            if (apply && !fs.existsSync(source)) { continue; }
            const todos = questTodos(questFolder);
            const named = todos.find((t) => t[MIGRATED_FROM_FIELD] === rel);
            if (named || !process) {
                const r: MigratedStateFile = named
                    ? { ...base, outcome: 'alreadyMigrated', ...(process ? { process } : {}), detail: String(named.id) }
                    : { ...base, outcome: 'noProcess' };
                if (apply) { moveToMigrated(source); }
                out.push(r);
                continue;
            }

            const lane = run === DEFAULT_RUN ? runNameForProcess(process) : run;
            const vars = runVariables(aiRoot, quest, ctx.hostSlug, run);
            const variables = processVariablesOf(aiRoot, process, vars);
            const title = vars[PROCESS_SUBJECT_VARIABLE]?.trim() || `${process} (run ${run})`;
            const todoId = nextProcessTodoId([...todos.map((t) => String(t.id ?? '')), ...planned], run, now);
            planned.push(todoId);
            const refused = todoIdRuleError(todoId, aiRoot);
            if (refused) {
                out.push({ ...base, outcome: 'writeFailed', process, detail: refused });
                continue;
            }
            const completed = stack.levels[0]?.completed === true;
            const position = positionToYaml(stack.levels);
            const entry: TodoProcessEntry = {
                process,
                run: lane,
                position,
                ...(Object.keys(variables).length ? { variables } : {}),
                history: [{ position, at: now.toISOString(), by: 'tool' }],
            };
            /* eslint-disable @typescript-eslint/naming-convention -- the todo schema's YAML keys */
            const todo: Record<string, unknown> = {
                id: todoId,
                description: `The process ${process} of the run ${run}, moved from its run state file ${rel} by the _ai format migration: its position lives in this todo's \`processes\` entry, its queue items go to the lane ${lane}.`,
                status: completed ? 'completed' : 'in-progress',
                title,
                priority: 'medium',
                notes: `[${today}] Migrated from ${rel} by the _ai format migration (process-state-into-todos).`,
                created: today,
                updated: today,
                ...(completed ? { completed_date: today } : {}),
                [MIGRATED_FROM_FIELD]: rel,
                processes: [entry],
            };
            /* eslint-enable @typescript-eslint/naming-convention */
            const top = stack.levels[stack.levels.length - 1];
            const r: MigratedStateFile = { ...base, outcome: 'todo', process, todoId, title, lane, variables: Object.keys(variables), queueItems: [] };
            if (apply) {
                try {
                    appendTodo(todoFile, quest, todo, today);
                } catch (e) {
                    out.push({ ...base, outcome: 'writeFailed', process, detail: (e as Error).message });
                    continue;
                }
            }
            r.queueItems = linkProcessQueueItems({ aiRoot, quest, run, lane, process, todoId, top, apply });
            if (apply) { moveToMigrated(source); }
            out.push(r);
        } finally {
            release();
        }
    }

    if (apply && ctx.journal !== false) { journalMigration(questFolder, quest, ctx.hostSlug, out, now); }
    return out;
}

/** One line of what happened to a file. */
export function migratedLine(r: MigratedStateFile): string {
    switch (r.outcome) {
        case 'todo': return `run ${r.run} (${r.process}) -> todo ${r.todoId} "${r.title}", lane ${r.lane}${r.variables?.length ? `, variables ${r.variables.join(', ')}` : ''}${r.queueItems?.length ? `, queue items linked: ${r.queueItems.join(', ')}` : ''}; ${r.file} -> config/${MIGRATED_STATE_FOLDER}/`;
        case 'noProcess': return `run ${r.run}: no process; ${r.file} -> config/${MIGRATED_STATE_FOLDER}/`;
        case 'alreadyMigrated': return `run ${r.run}: migrated already (todo ${r.detail}); ${r.file} -> config/${MIGRATED_STATE_FOLDER}/`;
        case 'unparsable': return `${r.file} does not parse (${r.detail}): left in place`;
        case 'writeFailed': return `run ${r.run} (${r.process}): the todo could not be written (${r.detail}); ${r.file} left in place, tried again at the next start`;
    }
}

/** The quest's Q&A journal entry: every file moved; nothing moved, no entry. */
function journalMigration(questFolder: string, quest: string, host: string, results: readonly MigratedStateFile[], now: Date): void {
    const moved = results.filter((r) => r.outcome === 'todo' || r.outcome === 'noProcess' || r.outcome === 'alreadyMigrated');
    if (!moved.length) { return; }
    const lines = [
        `## ${now.toISOString()} — the run state files moved into todos`,
        '',
        ...results.map((r) => `- ${migratedLine(r)}`),
        '',
    ];
    appendQaBlocks(questFolder, quest, host, [processDecisionBlock(lines.join('\n'), { host, now })]);
}
