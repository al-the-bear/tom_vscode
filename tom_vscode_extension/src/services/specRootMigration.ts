/**
 * Moving a product's spec root into the release layout (release_cycles 10_rcy1, `tomAi_migrateSpecRoot`): the
 * bundled `tomspecs :spec-root-migrate --version 1.0.0` moves the spec root into `releases/1.0.0/` and writes its
 * release document; around it, the extension turns the quest's `tom_specs` process todo into the release todo of
 * `<product>@1.0.0` and moves its lane into the release lane.
 *
 * In order — every refusal before the command runs changes nothing:
 *
 *   1. **The product** is in the quest record with a `folder` (else `unknownProduct` / `productWithoutFolder`, naming
 *      tomAi_createProduct), still in today's layout (`alreadyMigrated` once `releases/1.0.0/` exists), its repository
 *      cloned here (`repositoryNotCloned`).
 *   2. **The process todo** is the quest's todo carrying the `tom_specs` process (`noProcessTodo`; several in progress:
 *      `processTodoAmbiguous`). A quest whose `config/` still holds an old run state file is refused
 *      (`stateFileRemains`): the automatic `_ai` format migration moves it into a todo first. Its position must be one
 *      the current tom_specs process has (`positionUnknown`, naming the phases and steps it offers).
 *   3. **A step boundary and clean trees:** no queue item of the todo's lane pending or sending (`notAtStepBoundary`),
 *      no change in the product repository or in the quest's folder of `_ai` (`dirtyTree`, naming the paths). The
 *      machine-written journals and trails there (`history/`, the Q&A journals) and the rest of `_ai` do not count:
 *      other quests and sessions write them all the time, and the undo resets only the paths the migration writes.
 *   4. **The rights:** inside a process step it writes; elsewhere the call is an ask you confirm (`declined`).
 *   5. **The lease** `named://release/<product>@1.x` is claimed for the todo (`held` refuses, naming the holder).
 *   4a. **The dry run first:** the command with `--dry-run` gives the plan (the folders and files that move, the release
 *      document, the files whose references are rewritten) and with it the estimate (files, documents, reference files)
 *      the confirmation and the progress title show: a real spec root takes a long time. The plan is what the undo
 *      walks, so a run stopped without an answer is undone all the same.
 *   6. **The command** runs with `--refs <quest folder>`, `--refs <the product folder's repository>` — the release
 *      folder `releases/<version>/` is in it, and with it the published copies of the quest's idea documents, which
 *      belong to the release whose specification they start — and the providers (the quest's open todos tagged `target:`;
 *      `internalTomSpecs` when the target quest has a product with a folder, else `internalOther`); it stages the moves,
 *      the release document and the rewritten references, and relinks the links out of the moved folders. It runs
 *      with a two-hour limit (spec-checks.ts SPEC_ROOT_MIGRATE_TIMEOUT_MS, not a check's five minutes), its progress
 *      lines (`--progress`) shown in a cancellable progress notification; the answer names each stage's time.
 *   7. **The release todo:** the process todo gets `group_kind: release`, `release`, `product`, the title
 *      "Specification of <product name> 1.0.0" and a description naming its release, lane and folder; its
 *      `tom_specs` entry the variables `release-version`, `release-line`, `release-folder`, `release-kind`,
 *      `release-path`, `process-subject` and the run `rel-<product>-1_0_0`; the lane is renamed
 *      (utils/processRuns.ts `planLaneRename`: a shared lane stays, only the todo's own items move; finished items do
 *      not make it shared).
 *   8a. **Its id** (after the after-check): renamed by the release todo id rule `<product>_r1-0-0_<date code>-specification`
 *      (tom_specs_phases_and_todos.md § 3) with the rename-todo logic (references follow, a stub keeps the old id);
 *      an id that follows the rule already is kept. The lease is handed to the new id.
 *   8. **The after-check:** the release folder holds its release document and `documents/`, the todo reads back as the
 *      release todo.
 *   9. **Commits:** one in the product repository (the whole release folder with it: a file the command made there is
 *      never left staged) and one in `_ai` (with every todo file the rename changed), each by path; MD Browser panels
 *      on moved files are closed and opened again on the new paths.
 *
 * **Undone when it stops:** a timeout, a cancel, a crash or a failed check of the command, and a failed later step
 * (the release todo, the after-check, a commit) undo everything, in both repositories: the moved folders renamed back
 * (their ignored files with them: `git mv` moves a folder whole), the staged renames and the rewritten files reset to
 * HEAD by exact path (the trees were clean, so HEAD is the state to return to; nothing outside the plan's paths is
 * touched, as other sessions write `_ai` meanwhile), `releases/` removed (the command refuses a spec root that has it),
 * the todo file, the lane and the lease. The answer's `undone` says what was undone and what is still left.
 *
 * Everything outside the process reaches it through {@link RootMigrationPorts}; vscode-free.
 */

import * as path from 'path';

import { applyLaneRename, planLaneRename, releaseRunName, type LaneRenameItem, type LaneRenamePlan, type LaneRenamePorts } from '../utils/processRuns';
import type { MigrateProgress, SpecJsonRun } from './spec-checks';

/** The initial development's version a spec root moves into. */
export const MIGRATION_VERSION = '1.0.0';

/** A product of a quest as the migration needs it. */
export interface MigrationProduct {
    quest: string;
    id: string;
    name: string;
    /** The product folder (absolute), undefined when the record names none. */
    folder?: string;
    /** The folder as the record writes it (relative to the Tom root). */
    folderRel?: string;
}

/** The quest's todo carrying the tom_specs process, as read now. */
export interface MigrationProcessTodo {
    todoId: string;
    title: string;
    run: string;
    phase: string;
    step: string;
    completed: boolean;
    variables: Record<string, string>;
}

/** A provider entry the release document lists (`--providers`). */
export interface MigrationProvider {
    id: string;
    name: string;
    kind: 'internalTomSpecs' | 'internalOther';
    quest: string;
    repository?: string;
    specRoot?: string;
}

export interface GitResult { code: number; stdout: string; stderr: string }

export interface RootMigrationPorts {
    /** The Tom root: product folders and `release-folder` are relative to it. */
    root: string;
    /** The `_ai` folder (its own repository). */
    aiRoot: string;
    questFolder(quest: string): string;
    /** The product `ref` (`<product>` or `<product>@<quest>`), or the refusal. */
    product(ref: string): MigrationProduct | { code: string; error: string };
    /** The repository holding `abs` (absolute) and whether it is cloned here; undefined when repos.yaml names none. */
    repositoryOf(abs: string): { path: string; cloned: boolean } | undefined;
    exists(abs: string): boolean;
    /** The old run state files left in the quest's `config/` (file names). */
    stateFiles(quest: string): string[];
    /** The todos carrying the tom_specs process. */
    processTodos(quest: string): MigrationProcessTodo[];
    /** The phases of the current tom_specs process, each with its steps. */
    processPhases(): Array<{ id: string; steps: string[] }>;
    /** Whether the lane has a queue item pending or sending. */
    laneBusy(run: string): boolean;
    /** The open todos of the quest with their tags (for the providers). */
    openTodoTags(quest: string): string[][];
    /** The products of a quest (for the providers' kind). */
    productsOf(quest: string): Array<{ id: string; name: string; folder?: string }>;
    /** `env` is added to the process environment (the commit's `TOM_AI_WIDE_COMMIT`). */
    git(dir: string, args: string[], env?: Record<string, string>): GitResult;
    writeFile(abs: string, text: string): void;
    readFile(abs: string): string;
    removeTree(abs: string): void;
    /** The scratch folder of this run (`ztmp/…`), created. */
    scratch(): string;
    /** Remove the scratch folder (the tool calls it when the run ends). */
    cleanup?(): void;
    claimLease(product: string, line: string, owner: { quest: string; releaseTodoId: string; lane: string }): Promise<{ ok: true } | { ok: false; code: string; error: string; holder?: unknown }>;
    releaseLease(product: string, line: string, owner: { quest: string; releaseTodoId: string; lane: string }): Promise<void>;
    /**
     * Run the command; the real run reports its progress lines and is stopped by `signal`. It may reject: a timeout
     * (an error named `BinaryRunTimedOut`), a cancel (`BinaryRunCancelled`), a crash.
     */
    runMigrate(args: string[], cwd: string, options?: { onProgress?: (p: MigrateProgress) => void; signal?: AbortSignal }): Promise<SpecJsonRun>;
    /** Show a cancellable progress notification while `task` runs (none: the task runs with a signal never aborted). */
    withProgress?<T>(title: string, task: (report: (message: string) => void, signal: AbortSignal) => Promise<T>): Promise<T>;
    /**
     * Put a moved folder back: `movedTo` renamed to `original`, or, when `original` exists again, every entry of
     * `movedTo` it lacks moved into it. Ignored files go with it.
     */
    moveBack(movedTo: string, original: string): void;
    /** The clock of the stage times (default Date.now). */
    now?(): number;
    /** The file holding the todo (absolute). */
    todoFile(quest: string, todoId: string): string | undefined;
    /** Write the release todo's fields (title, description, group_kind, release, product). */
    writeReleaseFields(quest: string, todoId: string, fields: { title: string; description: string; groupKind: 'release'; release: string; product: string }): void;
    /** Today's date code (tomAi_generateIdPrefix): the release todo's id carries it. */
    dateCode(): string;
    /** Every todo file of the quests (absolute): what a todo rename may rewrite, read before it to know what it changed. */
    todoFiles(): string[];
    /** Rename todo `from` of `quest` to `to` with the rename-todo logic (its references, the stub of the old id). */
    renameTodo(quest: string, from: string, to: string): { ok: true } | { ok: false; reason: string };
    /** Write the todo's tom_specs entry: its run and variables. */
    writeProcessEntry(quest: string, todoId: string, run: string, variables: Record<string, string>): void;
    /** Read back the todo's release fields and its tom_specs run. */
    readRelease(quest: string, todoId: string): { groupKind?: string; release?: string; run?: string } | undefined;
    /** The lane's other todos, its items and the quest's sessions. */
    laneSnapshot(quest: string, run: string, todoId: string): { otherTodos: string[]; items: LaneRenameItem[]; sessions: string[] };
    lane: LaneRenamePorts;
    /** The MD Browser panels with their files (absolute). */
    mdPanels(): Array<{ panelId: string; file: string }>;
    closePanels(ids: string[]): void;
    openPanel(abs: string): void;
    inProcessStep(): boolean;
    confirm(summary: string): Promise<boolean>;
}

export interface RootMigrationInput {
    product: string;
    dryRun?: boolean;
}

type Answer = Record<string, unknown>;
const refuse = (code: string, error: string, extra: Answer = {}): Answer => ({ ok: false, code, error, ...extra });

/** The providers of the quest's open todos tagged `target:<quest>` (each target quest once). */
export function migrationProviders(ports: Pick<RootMigrationPorts, 'openTodoTags' | 'productsOf'>, quest: string): MigrationProvider[] {
    const targets = new Set<string>();
    for (const tags of ports.openTodoTags(quest)) {
        for (const t of tags) {
            const m = /^target:\s*([A-Za-z0-9_][A-Za-z0-9_.-]*)$/.exec(t.trim());
            if (m && m[1] !== quest) { targets.add(m[1]); }
        }
    }
    return [...targets].sort().map((target) => {
        const product = ports.productsOf(target).find((p) => !!p.folder);
        return product
            ? { id: product.id, name: product.name, kind: 'internalTomSpecs' as const, quest: target, specRoot: product.folder }
            : { id: target, name: target, kind: 'internalOther' as const, quest: target };
    });
}

/** The providers file the command reads (YAML list). */
function providersYaml(list: MigrationProvider[]): string {
    const q = (s: string): string => JSON.stringify(s);
    return list.length
        ? list.map((p) => `- id: ${q(p.id)}\n  name: ${q(p.name)}\n  kind: ${p.kind}\n  quest: ${q(p.quest)}\n${p.repository ? `  repository: ${q(p.repository)}\n` : ''}${p.specRoot ? `  specRoot: ${q(p.specRoot)}\n` : ''}`).join('')
        : '[]\n';
}

/**
 * The files in a quest's folder other writers change all the time (specmig2): the session trails and histories, the
 * Q&A journals. The clean-tree check passes them by; the migration writes none of them but its reference rewrite.
 */
const MACHINE_WRITTEN = [/(^|\/)history\//, /(^|\/)qa\.[^/]*\.md$/, /(^|\/)question_and_answers\//, /(^|\/)tool_timings\.md$/, /(^|\/)ai_hook_parity\.md$/];

/** The path of a `git status --porcelain` line (the new one of a rename). */
const porcelainPath = (line: string): string => { const p = line.slice(3); const arrow = p.indexOf(' -> '); return arrow >= 0 ? p.slice(arrow + 4) : p; };

/** The release todo's id by the id rule (tom_specs_phases_and_todos.md § 3): `<product>_r<version>_<date code>-specification`. */
export function releaseTodoIdFor(product: string, version: string, dateCode: string): string {
    return `${releaseTodoIdStem(product, version)}${dateCode}-specification`;
}

/** What every release todo id of `<product>@<version>` starts with: `<product>_r<version with hyphens>_`. */
function releaseTodoIdStem(product: string, version: string): string {
    return `${product}_r${version.replace(/\./g, '-')}_`;
}

/** Paths changed in a clean-tree check: `git status --porcelain` lines limited to `scope`. */
function dirtyPaths(ports: RootMigrationPorts, repo: string, scope: string | string[]): string[] {
    const r = ports.git(repo, ['status', '--porcelain', '--', ...(Array.isArray(scope) ? scope : [scope])]);
    return r.stdout.split('\n').map((l) => l.trimEnd()).filter(Boolean);
}

/**
 * The repository of `abs` by git (`rev-parse --show-toplevel`), asked in `abs` or the nearest folder above it that git
 * runs in: a file is no working directory, so a file's repository is asked in its folder.
 */
function topOf(ports: RootMigrationPorts, abs: string): string | undefined {
    for (let dir = abs; ; dir = path.dirname(dir)) {
        if (ports.exists(dir)) {
            const r = ports.git(dir, ['rev-parse', '--show-toplevel']);
            if (r.code === 0) { return r.stdout.trim(); }
        }
        if (path.dirname(dir) === dir) { return undefined; }
    }
}

/** The files the command changed, by repository: the moves (both sides), the release document, the rewritten references, the relinked files. */
export function changedByRepository(ports: RootMigrationPorts, specRoot: string, result: Answer): Map<string, string[]> {
    const abs = (rel: string): string => path.resolve(specRoot, rel);
    const files: string[] = [];
    for (const m of (result.moves as Array<{ from: string; to: string }> | undefined) ?? []) { files.push(abs(m.from), abs(m.to)); }
    for (const key of ['prm', 'prmRendition']) {
        const v = result[key];
        if (typeof v === 'string') { files.push(abs(v)); }
    }
    files.push(abs('README.md'));
    for (const f of Object.keys((result.references as Record<string, unknown> | undefined) ?? {})) { files.push(abs(f)); }
    for (const r of (result.relinked as Array<{ file: string }> | undefined) ?? []) { files.push(abs(r.file)); }
    const byRepo = new Map<string, string[]>();
    for (const f of [...new Set(files)]) {
        const top = topOf(ports, f);
        if (!top) { continue; }
        const list = byRepo.get(top) ?? [];
        list.push(path.relative(top, f) || '.');
        byRepo.set(top, list);
    }
    return byRepo;
}

/** What an undo did, and what is still left (the answer's `undone`). */
export interface MigrationUndo {
    /** The folders renamed back, relative to the spec root. */
    movedBack: string[];
    /** The paths reset to HEAD, by repository. */
    restored: Record<string, string[]>;
    /** The folders removed. */
    removed: string[];
    todoFile?: boolean;
    lane?: boolean;
    lease?: boolean;
    /** Paths of the plan that still differ from HEAD, by repository (empty when the undo is complete). */
    left: Record<string, string[]>;
}

type Plan = Answer;

/** The plan and the run's own answer together: every path either names. */
function unionPlan(plan: Plan, result: Answer | undefined): Plan {
    if (!result) { return plan; }
    const list = (key: string): unknown[] => [...((plan[key] as unknown[] | undefined) ?? []), ...((result[key] as unknown[] | undefined) ?? [])];
    return {
        ...plan, ...result,
        moves: list('moves'),
        relinked: list('relinked'),
        references: { ...((plan.references as Answer | undefined) ?? {}), ...((result.references as Answer | undefined) ?? {}) },
    };
}

/**
 * Undo the command's work by the plan (the dry run's answer, with the run's own when it gave one): the moved folders
 * back, the plan's paths reset to HEAD per repository (the trees were clean), `releases/` removed. Only the plan's
 * paths are touched.
 */
function undoCommand(ports: RootMigrationPorts, specRoot: string, plan: Plan, result: Answer | undefined): MigrationUndo {
    const all = unionPlan(plan, result);
    const undo: MigrationUndo = { movedBack: [], restored: {}, removed: [], left: {} };
    const moves = (all.moves as Array<{ from: string; to: string }> | undefined) ?? [];
    for (const m of [...moves].reverse()) {
        const from = path.resolve(specRoot, m.from);
        const to = path.resolve(specRoot, m.to);
        if (ports.exists(to)) { ports.moveBack(to, from); undo.movedBack.push(m.from); }
    }
    const byRepo = changedByRepository(ports, specRoot, all);
    const top = topOf(ports, specRoot);
    if (top) {
        const own = byRepo.get(top) ?? [];
        own.push(path.relative(top, specRoot) || '.');
        byRepo.set(top, [...new Set(own)]);
    }
    for (const [repo, rels] of byRepo) {
        ports.git(repo, ['reset', '-q', '--', ...rels]);
        const inHead = rels.filter((r) => ports.git(repo, ['cat-file', '-e', `HEAD:${r}`]).code === 0);
        if (inHead.length) { ports.git(repo, ['checkout', '-q', 'HEAD', '--', ...inHead]); }
        undo.restored[repo] = rels;
    }
    const releases = path.join(specRoot, 'releases');
    if (ports.exists(releases)) { ports.removeTree(releases); undo.removed.push(path.relative(specRoot, releases)); }
    for (const [repo, rels] of byRepo) {
        const left = dirtyPaths(ports, repo, rels);
        if (left.length) { undo.left[repo] = left; }
    }
    return undo;
}

/** Commit `rels` in `repo` by path; the error text when it fails. */
function commitByPath(ports: RootMigrationPorts, repo: string, all: string[], message: string): { commit?: string; error?: string; ignored?: string[] } {
    // Why: the reference rewrite also reaches files git ignores (in _ai, the machine's session folders under
    // quests/<quest>/history/<host>/sessions/); `git commit --only` refuses a pathspec git does not know. They stay
    // rewritten on disk and out of the commit. check-ignore reports no tracked file, so nothing tracked is dropped.
    const ci = all.length ? ports.git(repo, ['check-ignore', '--', ...all]) : { code: 1, stdout: '', stderr: '' };
    const ignored = new Set(ci.code === 0 ? ci.stdout.split('\n').map((l) => l.trim()).filter(Boolean) : []);
    const rels = all.filter((r) => !ignored.has(r));
    if (!rels.length) { return { ...(ignored.size ? { ignored: [...ignored] } : {}) }; }
    ports.git(repo, ['add', '-A', '--', ...rels]);
    // Why: the migration's _ai commit is one deliberate change that holds the quest's todo file, its trails and
    // histories; the _ai commit-scope guard refuses that mix unless told it is deliberate.
    // eslint-disable-next-line @typescript-eslint/naming-convention -- an environment variable
    const c = ports.git(repo, ['commit', '-q', '--only', '-m', message, '--', ...rels], { TOM_AI_WIDE_COMMIT: '1' });
    if (c.code !== 0) { return { error: (c.stderr || c.stdout).trim() || `git commit exited ${c.code}` }; }
    return { commit: ports.git(repo, ['rev-parse', '--short', 'HEAD']).stdout.trim(), ...(ignored.size ? { ignored: [...ignored] } : {}) };
}

/** Run the migration (see the module comment). Answers the JSON object the tool answers. */
export async function migrateSpecRoot(ports: RootMigrationPorts, input: RootMigrationInput): Promise<Answer> {
    // 1. The product.
    const p = ports.product(String(input.product ?? '').trim());
    if ('code' in p) { return refuse(p.code, `${p.error} A product is added to the quest record with tomAi_createProduct.`); }
    if (!p.folder || !p.folderRel) {
        return refuse('productWithoutFolder', `Product ${p.id} of quest ${p.quest} has no folder: set it with tomAi_updateProduct, or add the product with its folder (tomAi_createProduct).`);
    }
    const specRoot = p.folder;
    const repo = ports.repositoryOf(specRoot);
    if (repo && !repo.cloned) {
        return refuse('repositoryNotCloned', `The repository ${repo.path} holding ${p.folderRel} is not cloned on this machine: clone it first (tom_clone).`, { repository: repo.path });
    }
    const releaseFolder = path.join(specRoot, 'releases', MIGRATION_VERSION);
    if (ports.exists(releaseFolder)) { return refuse('alreadyMigrated', `${p.folderRel} is in the release layout already (releases/${MIGRATION_VERSION}/ exists).`); }
    if (!ports.exists(path.join(specRoot, 'documents'))) {
        return refuse('noDocuments', `${p.folderRel} holds no documents/: there is no spec root in today's layout to move.`);
    }

    // 2. The process todo.
    const stateFiles = ports.stateFiles(p.quest);
    if (stateFiles.length) {
        return refuse('stateFileRemains', `Quest ${p.quest} still has the old run state file${stateFiles.length > 1 ? 's' : ''} ${stateFiles.join(', ')}: the automatic _ai format migration (Upgrade the workspace, "@T: Migrate _ai Formats") moves it into a todo first.`, { stateFiles });
    }
    const todos = ports.processTodos(p.quest);
    const open = todos.filter((t) => !t.completed);
    if (!todos.length) { return refuse('noProcessTodo', `No todo of quest ${p.quest} carries the tom_specs process: its process todo becomes the release todo of ${p.id}@${MIGRATION_VERSION}.`); }
    if (open.length > 1) { return refuse('processTodoAmbiguous', `Several todos of quest ${p.quest} carry a tom_specs process in progress (${open.map((t) => t.todoId).join(', ')}).`, { todos: open.map((t) => t.todoId) }); }
    const todo = open[0] ?? todos[0];
    const phases = ports.processPhases();
    const phase = phases.find((x) => x.id === todo.phase);
    if (todo.phase && (!phase || (todo.step && !phase.steps.includes(todo.step)))) {
        return refuse('positionUnknown', `The process todo ${todo.todoId} is at ${todo.phase}/${todo.step}, a position the tom_specs process does not have; it offers ${phases.map((x) => `${x.id} (${x.steps.join(', ')})`).join('; ')}. Move it to one of them first.`,
            { position: `${todo.phase}/${todo.step}`, offers: phases.map((x) => ({ phase: x.id, steps: x.steps })) });
    }

    // 3. A step boundary and clean trees.
    if (ports.laneBusy(todo.run)) {
        return refuse('notAtStepBoundary', `The lane ${todo.run} has a queue item pending or sending: migrate at a step boundary, when its queue is idle.`, { run: todo.run });
    }
    const productRepo = topOf(ports, specRoot);
    if (!productRepo) { return refuse('notInGit', `${p.folderRel} is in no git repository.`); }
    const dirtyProduct = dirtyPaths(ports, productRepo, '.');
    // In _ai only the quest's folder, without its machine-written journals and trails (specmig2).
    const questRel = path.relative(ports.aiRoot, ports.questFolder(p.quest)).split(path.sep).join('/');
    const dirtyAi = dirtyPaths(ports, ports.aiRoot, [questRel]).filter((l) => !MACHINE_WRITTEN.some((re) => re.test(porcelainPath(l))));
    if (dirtyProduct.length || dirtyAi.length) {
        return refuse('dirtyTree', 'The product repository and _ai must have no changes: commit or move them first.', {
            ...(dirtyProduct.length ? { product: { repository: productRepo, changes: dirtyProduct.slice(0, 20) } } : {}),
            ...(dirtyAi.length ? { ai: { repository: ports.aiRoot, changes: dirtyAi.slice(0, 20) } } : {}),
        });
    }

    const release = `${p.id}@${MIGRATION_VERSION}`;
    const lane = releaseRunName(p.id, MIGRATION_VERSION);
    const scratch = ports.scratch();
    const providersFile = path.join(scratch, 'providers.yaml');
    const providers = migrationProviders(ports, p.quest);
    ports.writeFile(providersFile, providersYaml(providers));
    // The references are rewritten in the quest's folder (the idea documents where they are drafted) and in the
    // product folder's repository: the spec root's git top level, so it holds the release folder and the published
    // idea documents in it (an idea document belongs to the release whose specification it starts).
    const args = ['--spec-root', specRoot, '--version', MIGRATION_VERSION, '--product', p.id, '--refs', ports.questFolder(p.quest), '--refs', productRepo, '--providers', providersFile];
    const clock = new StageClock(ports.now ?? Date.now);

    // 4a. The dry run: the plan and its estimate.
    clock.mark('dryRun');
    let dry: SpecJsonRun;
    const progressOf = ports.withProgress ?? (<T>(_t: string, task: (report: (m: string) => void, signal: AbortSignal) => Promise<T>) => task(() => undefined, new AbortController().signal));
    try {
        dry = await progressOf(`Checking ${p.folderRel} for the migration (dry run)`, (report, signal) => ports.runMigrate([...args, '--dry-run'], specRoot, {
            signal, onProgress: (pr) => { report(progressText(pr)); },
        }));
    } catch (e) {
        return { ...answerOfError(e), dryRun: true, stages: clock.finish() };
    }
    const plan = (dry.json ?? {}) as Plan;
    const estimate = estimateOf(plan);
    if (input.dryRun || dry.outcome !== 'clean') {
        return { ...answerOfRun(dry), dryRun: true, release, releaseTodo: todo.todoId, lane, providers, estimate, stages: clock.finish() };
    }
    const size = `${estimate.files} file(s) in ${estimate.folders} folder(s), ${estimate.documents} document(s), references rewritten in ${estimate.referenceFiles} file(s)`;

    // 4. The rights.
    if (!ports.inProcessStep() && !(await ports.confirm(`move ${p.folderRel} into releases/${MIGRATION_VERSION}/ (${size}; a long run, up to two hours, with its progress shown and a Cancel button) and make ${todo.todoId} the release todo of ${release}`))) {
        return refuse('declined', 'Not migrated: you declined.', { estimate });
    }

    // 5. The lease.
    const owner = { quest: p.quest, releaseTodoId: todo.todoId, lane };
    const lease = await ports.claimLease(p.id, '1.x', owner);
    if (!lease.ok) { return refuse(lease.code, lease.error, lease.holder ? { holder: lease.holder } : {}); }

    // 6. The command, with its progress; a timeout, a cancel or a crash is caught and undone.
    const progressTitle = `Migrating ${p.folderRel} into releases/${MIGRATION_VERSION} (${size})`;
    let run: SpecJsonRun | undefined;
    let stopped: Answer | undefined;
    try {
        run = await progressOf(progressTitle, (report, signal) => ports.runMigrate(args, specRoot, {
            signal,
            onProgress: (pr) => { clock.mark(`tomspecs:${pr.stage}`); report(progressText(pr)); },
        }));
    } catch (e) { stopped = answerOfError(e); }
    const result = (run?.json ?? undefined) as Answer | undefined;
    if (stopped || !run || run.outcome !== 'clean' || result?.passed === false) {
        clock.mark('undo');
        const undone = undoCommand(ports, specRoot, plan, result);
        await ports.releaseLease(p.id, '1.x', owner);
        undone.lease = true;
        const failed = stopped ?? { ...answerOfRun(run!), code: run!.outcome === 'refused' ? codeOf(run!) : 'migrationFailed', ...(result?.failures ? { failures: result.failures } : {}) };
        return { ...failed, ok: false, undone, estimate, stages: clock.finish() };
    }
    const done = result ?? {};

    // 7. The release todo and its lane.
    clock.mark('releaseTodo');
    const todoFile = ports.todoFile(p.quest, todo.todoId);
    const todoText = todoFile ? ports.readFile(todoFile) : undefined;
    const snapshot = ports.laneSnapshot(p.quest, todo.run, todo.todoId);
    const plan2 = planLaneRename({ from: todo.run, to: lane, ...snapshot });
    let laneApplied = false;
    const undoAll = async (code: string, why: string): Promise<Answer> => {
        clock.mark('undo');
        if (todoFile && todoText !== undefined) { ports.writeFile(todoFile, todoText); }
        if (laneApplied) { applyLaneRename(ports.lane, reversePlan(plan2)); }
        const undone = undoCommand(ports, specRoot, plan, done);
        await ports.releaseLease(p.id, '1.x', owner);
        Object.assign(undone, { todoFile: todoFile !== undefined && todoText !== undefined, lane: laneApplied, lease: true });
        return refuse(code, `The migration was undone: ${why}`, { undone, estimate, stages: clock.finish() });
    };
    const folderRel = path.relative(ports.root, releaseFolder).split(path.sep).join('/');
    let laneResult: { sessionsKept: string[] } = { sessionsKept: [] };
    try {
        ports.writeReleaseFields(p.quest, todo.todoId, {
            title: `Specification of ${p.name} ${MIGRATION_VERSION}`,
            description: `The release todo of ${release}, the initial development of the specification of ${p.name}: the tom_specs process runs on it in lane ${lane}; its release folder is ${folderRel}.`,
            groupKind: 'release', release, product: p.id,
        });
        ports.writeProcessEntry(p.quest, todo.todoId, lane, {
            ...todo.variables,
            /* eslint-disable @typescript-eslint/naming-convention -- the process's variable names */
            'release-version': MIGRATION_VERSION,
            'release-line': '1.x',
            'release-folder': folderRel,
            'release-kind': 'initial',
            'release-path': 'initial',
            'process-subject': `${p.id} ${MIGRATION_VERSION} (initial)`,
            /* eslint-enable @typescript-eslint/naming-convention */
        });
        laneApplied = true;
        laneResult = applyLaneRename(ports.lane, plan2);
    } catch (e) {
        return undoAll('afterCheckFailed', `the release todo could not be written (${(e as Error).message}).`);
    }

    // 8. The after-check.
    clock.mark('afterCheck');
    const back = ports.readRelease(p.quest, todo.todoId);
    const prm = typeof done.prm === 'string' ? path.resolve(specRoot, done.prm) : path.join(releaseFolder, `${p.id}.prm.tomspecs.yaml`);
    if (!ports.exists(prm) || !ports.exists(path.join(releaseFolder, 'documents'))) { return undoAll('afterCheckFailed', `releases/${MIGRATION_VERSION}/ lacks its release document or documents/.`); }
    if (back?.groupKind !== 'release' || back.release !== release || back.run !== lane) { return undoAll('afterCheckFailed', `${todo.todoId} does not read back as the release todo of ${release} in ${lane}.`); }

    // 8a. Its id by the release todo id rule (specmig2), the lease handed to it; the todo files read before, so the
    // commit takes what the rename changed and an undo puts them back.
    clock.mark('renameTodo');
    let releaseTodoId = todo.todoId;
    const todoFilesBefore = new Map<string, string>();
    if (!todo.todoId.startsWith(releaseTodoIdStem(p.id, MIGRATION_VERSION))) {
        for (const f of ports.todoFiles()) { todoFilesBefore.set(f, ports.exists(f) ? ports.readFile(f) : ''); }
        const newId = releaseTodoIdFor(p.id, MIGRATION_VERSION, ports.dateCode());
        const renamed = ports.renameTodo(p.quest, todo.todoId, newId);
        if (!renamed.ok) { return undoAll('renameFailed', `${todo.todoId} could not be renamed to ${newId} (${renamed.reason}).`); }
        releaseTodoId = newId;
        await ports.releaseLease(p.id, '1.x', owner);
        const moved = await ports.claimLease(p.id, '1.x', { ...owner, releaseTodoId: newId });
        if (!moved.ok) {
            restoreTodoFiles();
            return undoAll('renameFailed', `the release lease could not be handed to ${newId} (${moved.error}).`);
        }
        owner.releaseTodoId = newId;
    }
    /** The todo files the rename changed, back as they were. */
    function restoreTodoFiles(): void {
        for (const [f, text] of todoFilesBefore) { if (ports.readFile(f) !== text) { ports.writeFile(f, text); } }
    }
    const renameChanged = [...todoFilesBefore].filter(([f, text]) => ports.readFile(f) !== text).map(([f]) => f);
    for (const f of ports.todoFiles()) { if (!todoFilesBefore.has(f) && releaseTodoId !== todo.todoId) { renameChanged.push(f); } }

    // 9. Commits and panels: the product repository first; a failed commit undoes everything (the product commit
    // taken back first when the _ai commit fails).
    clock.mark('commits');
    const byRepo = changedByRepository(ports, specRoot, done);
    const aiTop = topOf(ports, ports.aiRoot) ?? ports.aiRoot;
    const commits: Answer[] = [];
    const message = `spec-root-migrate: move ${p.folderRel} into releases/${MIGRATION_VERSION} (${release})`;
    // The whole release folder (specmig2): a file the command made there and staged (an ideas README) goes with it.
    const productRels = [...new Set([...(byRepo.get(productRepo) ?? []), path.relative(productRepo, releaseFolder).split(path.sep).join('/')])];
    const c1 = commitByPath(ports, productRepo, productRels, message);
    if (c1.error) { restoreTodoFiles(); return undoAll('commitFailed', `the commit in ${productRepo} failed (${c1.error}).`); }
    commits.push({ repository: productRepo, ...c1 });
    const aiRels = [...(byRepo.get(aiTop) ?? []), ...(todoFile ? [path.relative(ports.aiRoot, todoFile)] : []), ...renameChanged.map((f) => path.relative(aiTop, f))]
        .map((r) => r.split(path.sep).join('/'));
    const c2 = commitByPath(ports, aiTop, [...new Set(aiRels)], `${message}: ${releaseTodoId} is its release todo${releaseTodoId !== todo.todoId ? ` (renamed from ${todo.todoId})` : ''}`);
    if (c2.error) {
        // Why: the product commit is this run's own and not pushed; taking it back leaves the moves in the working
        // tree, which the undo then resets by path.
        ports.git(productRepo, ['reset', '-q', 'HEAD~1']);
        restoreTodoFiles();
        return undoAll('commitFailed', `the commit in ${aiTop} failed (${c2.error}); the commit ${c1.commit} in ${productRepo} was taken back.`);
    }
    commits.push({ repository: aiTop, ...c2 });
    const moves = ((done.moves as Array<{ from: string; to: string }> | undefined) ?? []).map((m) => ({ from: path.resolve(specRoot, m.from), to: path.resolve(specRoot, m.to) }));
    const reopened: string[] = [];
    const moved = ports.mdPanels().flatMap((panel) => {
        const m = moves.find((x) => panel.file === x.from || panel.file.startsWith(x.from + path.sep));
        return m ? [{ panel, to: m.to + panel.file.slice(m.from.length) }] : [];
    });
    if (moved.length) {
        ports.closePanels(moved.map((x) => x.panel.panelId));
        for (const x of moved) { if (ports.exists(x.to)) { ports.openPanel(x.to); reopened.push(x.to); } }
    }
    return {
        ok: true,
        release, folder: folderRel, releaseTodo: releaseTodoId, ...(releaseTodoId !== todo.todoId ? { renamedFrom: todo.todoId } : {}), lane, laneRenamed: !plan2.shared, ...(plan2.shared ? { movedItems: plan2.items } : {}),
        ...(laneResult.sessionsKept.length ? { sessionsKept: laneResult.sessionsKept } : {}),
        providers, commits, reopenedPanels: reopened, estimate, stages: clock.finish(), result: done,
    };
}

/** The size of a migration from its dry run's answer. */
export function estimateOf(plan: Plan): { folders: number; files: number; documents: number; referenceFiles: number; references: number } {
    const refs = (plan.references as Record<string, unknown[]> | undefined) ?? {};
    const files = (plan.files as Array<{ from: string }> | undefined) ?? [];
    const documents = typeof plan.documentCount === 'number'
        ? plan.documentCount
        : files.filter((f) => /^documents\/[^/]+\.tomspecs\.yaml$/.test(f.from)).length;
    return {
        folders: ((plan.moves as unknown[] | undefined) ?? []).length,
        files: files.length,
        documents,
        referenceFiles: Object.keys(refs).length,
        references: Object.values(refs).reduce((n, l) => n + (Array.isArray(l) ? l.length : 0), 0),
    };
}

/** The stages of `:spec-root-migrate --progress`, in order, with what each is for the user. */
const MIGRATE_STAGES: Record<string, string> = {
    before: 'validating the documents before the move',
    prm: 'writing the release document',
    references: 'reading the files for references',
    move: 'moving the files',
    write: 'writing the release document and the rewritten references',
    after: 'validating the documents after the move',
    check: 'checking that no old reference is left',
    commit: 'committing',
    relink: 'relinking the links out of the moved folders',
    done: 'done',
};

/** A progress line as the notification shows it: `step n of 10: what (done of total)`. */
export function progressText(p: MigrateProgress): string {
    const names = Object.keys(MIGRATE_STAGES);
    const n = names.indexOf(p.stage);
    const what = MIGRATE_STAGES[p.stage] ?? p.stage;
    const count = p.total > 0 ? ` (${p.done} of ${p.total}${p.message ? ` ${p.message}` : ''})` : p.message ? ` (${p.message})` : '';
    return `${n >= 0 ? `step ${n + 1} of ${names.length}: ` : ''}${what}${count}`;
}

/** How long each stage took: `mark` starts a stage (ending the one before; marking the running one again does nothing). */
class StageClock {
    private readonly stages: Array<{ stage: string; ms: number }> = [];
    private current?: { stage: string; at: number };
    constructor(private readonly now: () => number) {}
    mark(stage: string): void {
        if (this.current?.stage === stage) { return; }
        this.end();
        this.current = { stage, at: this.now() };
    }
    finish(): Array<{ stage: string; ms: number }> {
        this.end();
        return this.stages;
    }
    private end(): void {
        if (this.current) { this.stages.push({ stage: this.current.stage, ms: this.now() - this.current.at }); this.current = undefined; }
    }
}

/** A run that did not end with an answer: stopped at its limit, cancelled, or crashed. */
function answerOfError(e: unknown): Answer {
    const err = e as Error;
    const code = err?.name === 'BinaryRunTimedOut' ? 'timedOut' : err?.name === 'BinaryRunCancelled' ? 'cancelled' : 'failed';
    return { ok: false, outcome: code, code, error: err?.message ?? String(e) };
}

/** The plan that undoes `plan`. */
function reversePlan(plan: LaneRenamePlan): LaneRenamePlan {
    return { ...plan, from: plan.to, to: plan.from, sessions: plan.sessions.map((s) => ({ from: s.to, to: s.from })) };
}

function codeOf(run: SpecJsonRun): string {
    const r = run.refused as { code?: string } | undefined;
    return r?.code ?? 'refused';
}

/** A run of the command as an answer. */
function answerOfRun(run: SpecJsonRun): Answer {
    // Why: `--progress` is the extension's own option; a binary that does not know it was built before it, which is
    // no usage error of the caller's.
    if (run.outcome === 'usageError' && run.stderr.some((l) => /option named "?--progress/.test(l))) { return answerOfRun({ ...run, outcome: 'binaryOutdated' }); }
    if (run.outcome === 'clean' || run.outcome === 'findings') { return { ok: run.outcome === 'clean', outcome: run.outcome, result: run.json ?? {} }; }
    if (run.outcome === 'refused') { return { ok: false, outcome: run.outcome, code: codeOf(run), refusal: run.refused, error: run.stderr.join('\n') }; }
    if (run.outcome === 'binaryOutdated') {
        return { ok: false, outcome: run.outcome, code: run.outcome, error: `The tomspecs binary is older than this extension (it does not know \`:spec-root-migrate --progress\`): rebuild and reinstall the extension (./compile_and_install.sh), then reload the window. ${run.stderr.join('\n')}`.trim() };
    }
    return { ok: false, outcome: run.outcome, code: run.outcome, error: run.stderr.join('\n') || `tomspecs :spec-root-migrate ended ${run.outcome}` };
}
