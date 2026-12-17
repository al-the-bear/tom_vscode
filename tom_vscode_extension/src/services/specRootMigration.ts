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
 *      no change in the product repository or in `_ai` (`dirtyTree`, naming the paths).
 *   4. **The rights:** inside a process step it writes; elsewhere the call is an ask you confirm (`declined`).
 *   5. **The lease** `named://release/<product>@1.x` is claimed for the todo (`held` refuses, naming the holder).
 *   6. **The command** runs with `--refs <quest folder>`, `--refs <the product folder's repository>` — the release
 *      folder `releases/<version>/` is in it, and with it the published copies of the quest's idea documents, which
 *      belong to the release whose specification they start — and the providers (the quest's open todos tagged `target:`;
 *      `internalTomSpecs` when the target quest has a product with a folder, else `internalOther`); it stages the moves,
 *      the release document and the rewritten references, and relinks the links out of the moved folders.
 *   7. **The release todo:** the process todo gets `group_kind: release`, `release`, `product` and the title
 *      "Specification of `<product name>` 1.0.0"; its `tom_specs` entry the variables `release-version`,
 *      `release-line`, `release-folder`, `release-kind`, `release-path`, `process-subject` and the run
 *      `rel-<product>-1_0_0`; the lane is renamed (utils/processRuns.ts `planLaneRename`: a shared lane stays, only
 *      the todo's own items move).
 *   8. **The after-check:** the release folder holds its release document and `documents/`, the todo reads back as the
 *      release todo. A failed command or after-check undoes everything: the moves and rewrites by path (the trees were
 *      clean), the todo file, the lane, the lease.
 *   9. **Commits:** one in the product repository and one in `_ai`, each by path; MD Browser panels on moved files are
 *      closed and opened again on the new paths.
 *
 * Everything outside the process reaches it through {@link RootMigrationPorts}; vscode-free.
 */

import * as path from 'path';

import { applyLaneRename, planLaneRename, releaseRunName, type LaneRenameItem, type LaneRenamePlan, type LaneRenamePorts } from '../utils/processRuns';
import type { SpecJsonRun } from './spec-checks';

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
    git(dir: string, args: string[]): GitResult;
    writeFile(abs: string, text: string): void;
    readFile(abs: string): string;
    removeTree(abs: string): void;
    /** The scratch folder of this run (`ztmp/…`), created. */
    scratch(): string;
    /** Remove the scratch folder (the tool calls it when the run ends). */
    cleanup?(): void;
    claimLease(product: string, line: string, owner: { quest: string; releaseTodoId: string; lane: string }): Promise<{ ok: true } | { ok: false; code: string; error: string; holder?: unknown }>;
    releaseLease(product: string, line: string, owner: { quest: string; releaseTodoId: string; lane: string }): Promise<void>;
    runMigrate(args: string[], cwd: string): Promise<SpecJsonRun>;
    /** The file holding the todo (absolute). */
    todoFile(quest: string, todoId: string): string | undefined;
    /** Write the release todo's fields (title, group_kind, release, product). */
    writeReleaseFields(quest: string, todoId: string, fields: { title: string; groupKind: 'release'; release: string; product: string }): void;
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

/** Paths changed in a clean-tree check: `git status --porcelain` lines limited to `dir`. */
function dirtyPaths(ports: RootMigrationPorts, repo: string, scope: string): string[] {
    const r = ports.git(repo, ['status', '--porcelain', '--', scope]);
    return r.stdout.split('\n').map((l) => l.trimEnd()).filter(Boolean);
}

/** The repository of `abs` by git (`rev-parse --show-toplevel`). */
function topOf(ports: RootMigrationPorts, abs: string): string | undefined {
    let dir = abs;
    while (!ports.exists(dir) && path.dirname(dir) !== dir) { dir = path.dirname(dir); }
    const r = ports.git(dir, ['rev-parse', '--show-toplevel']);
    return r.code === 0 ? r.stdout.trim() : undefined;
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

/** Undo the command's work by path: the trees were clean, so each path goes back to HEAD; the new release folder goes. */
function undoCommand(ports: RootMigrationPorts, specRoot: string, releaseFolder: string, result: Answer | undefined): void {
    const byRepo = result ? changedByRepository(ports, specRoot, result) : new Map<string, string[]>();
    const top = topOf(ports, specRoot);
    if (top) {
        const own = byRepo.get(top) ?? [];
        own.push(path.relative(top, specRoot) || '.');
        byRepo.set(top, own);
    }
    for (const [repo, rels] of byRepo) {
        ports.git(repo, ['reset', '-q', '--', ...rels]);
        ports.git(repo, ['checkout', '-q', 'HEAD', '--', ...rels.filter((r) => ports.git(repo, ['cat-file', '-e', `HEAD:${r}`]).code === 0)]);
    }
    if (ports.exists(releaseFolder)) { ports.removeTree(releaseFolder); }
}

/** Commit `rels` in `repo` by path; the error text when it fails. */
function commitByPath(ports: RootMigrationPorts, repo: string, rels: string[], message: string): { commit?: string; error?: string } {
    ports.git(repo, ['add', '-A', '--', ...rels]);
    const c = ports.git(repo, ['commit', '-q', '--only', '-m', message, '--', ...rels]);
    if (c.code !== 0) { return { error: (c.stderr || c.stdout).trim() || `git commit exited ${c.code}` }; }
    return { commit: ports.git(repo, ['rev-parse', '--short', 'HEAD']).stdout.trim() };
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
    const dirtyAi = dirtyPaths(ports, ports.aiRoot, '.');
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

    if (input.dryRun) {
        const run = await ports.runMigrate([...args, '--dry-run'], specRoot);
        return { ...answerOfRun(run), dryRun: true, release, releaseTodo: todo.todoId, lane, providers };
    }

    // 4. The rights.
    if (!ports.inProcessStep() && !(await ports.confirm(`move ${p.folderRel} into releases/${MIGRATION_VERSION}/ and make ${todo.todoId} the release todo of ${release}`))) {
        return refuse('declined', 'Not migrated: you declined.');
    }

    // 5. The lease.
    const owner = { quest: p.quest, releaseTodoId: todo.todoId, lane };
    const lease = await ports.claimLease(p.id, '1.x', owner);
    if (!lease.ok) { return refuse(lease.code, lease.error, lease.holder ? { holder: lease.holder } : {}); }

    // 6. The command.
    const run = await ports.runMigrate(args, specRoot);
    const result = (run.json ?? {}) as Answer;
    if (run.outcome !== 'clean' || result.passed === false) {
        undoCommand(ports, specRoot, releaseFolder, run.json ? result : undefined);
        await ports.releaseLease(p.id, '1.x', owner);
        return { ...answerOfRun(run), ok: false, code: run.outcome === 'refused' ? codeOf(run) : 'migrationFailed', undone: true, ...(result.failures ? { failures: result.failures } : {}) };
    }

    // 7. The release todo and its lane.
    const todoFile = ports.todoFile(p.quest, todo.todoId);
    const todoText = todoFile ? ports.readFile(todoFile) : undefined;
    const snapshot = ports.laneSnapshot(p.quest, todo.run, todo.todoId);
    const plan = planLaneRename({ from: todo.run, to: lane, ...snapshot });
    const undoAll = async (why: string): Promise<Answer> => {
        if (todoFile && todoText !== undefined) { ports.writeFile(todoFile, todoText); }
        applyLaneRename(ports.lane, reversePlan(plan));
        undoCommand(ports, specRoot, releaseFolder, result);
        await ports.releaseLease(p.id, '1.x', owner);
        return refuse('afterCheckFailed', `The migration was undone: ${why}`, { undone: true });
    };
    const folderRel = path.relative(ports.root, releaseFolder).split(path.sep).join('/');
    let laneResult: { sessionsKept: string[] } = { sessionsKept: [] };
    try {
        ports.writeReleaseFields(p.quest, todo.todoId, { title: `Specification of \`${p.name}\` ${MIGRATION_VERSION}`, groupKind: 'release', release, product: p.id });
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
        laneResult = applyLaneRename(ports.lane, plan);
    } catch (e) {
        return undoAll(`the release todo could not be written (${(e as Error).message}).`);
    }

    // 8. The after-check.
    const back = ports.readRelease(p.quest, todo.todoId);
    const prm = typeof result.prm === 'string' ? path.resolve(specRoot, result.prm) : path.join(releaseFolder, `${p.id}.prm.tomspecs.yaml`);
    if (!ports.exists(prm) || !ports.exists(path.join(releaseFolder, 'documents'))) { return undoAll(`releases/${MIGRATION_VERSION}/ lacks its release document or documents/.`); }
    if (back?.groupKind !== 'release' || back.release !== release || back.run !== lane) { return undoAll(`${todo.todoId} does not read back as the release todo of ${release} in ${lane}.`); }

    // 9. Commits and panels.
    const byRepo = changedByRepository(ports, specRoot, result);
    const commits: Answer[] = [];
    const message = `spec-root-migrate: move ${p.folderRel} into releases/${MIGRATION_VERSION} (${release})`;
    const productRels = byRepo.get(productRepo) ?? [];
    const c1 = commitByPath(ports, productRepo, productRels, message);
    commits.push({ repository: productRepo, ...c1 });
    const aiRels = [...(byRepo.get(ports.aiRoot) ?? []), ...(todoFile ? [path.relative(ports.aiRoot, todoFile)] : [])];
    const c2 = commitByPath(ports, ports.aiRoot, [...new Set(aiRels)], `${message}: ${todo.todoId} is its release todo`);
    commits.push({ repository: ports.aiRoot, ...c2 });
    const moves = ((result.moves as Array<{ from: string; to: string }> | undefined) ?? []).map((m) => ({ from: path.resolve(specRoot, m.from), to: path.resolve(specRoot, m.to) }));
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
        ok: !c1.error && !c2.error, ...(c1.error || c2.error ? { code: 'commitFailed' } : {}),
        release, folder: folderRel, releaseTodo: todo.todoId, lane, laneRenamed: !plan.shared, ...(plan.shared ? { movedItems: plan.items } : {}),
        ...(laneResult.sessionsKept.length ? { sessionsKept: laneResult.sessionsKept } : {}),
        providers, commits, reopenedPanels: reopened, result,
    };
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
    if (run.outcome === 'clean' || run.outcome === 'findings') { return { ok: run.outcome === 'clean', outcome: run.outcome, result: run.json ?? {} }; }
    if (run.outcome === 'refused') { return { ok: false, outcome: run.outcome, code: codeOf(run), refusal: run.refused, error: run.stderr.join('\n') }; }
    return { ok: false, outcome: run.outcome, code: run.outcome, error: run.stderr.join('\n') || `tomspecs :spec-root-migrate ended ${run.outcome}` };
}
