/* eslint-disable @typescript-eslint/naming-convention -- the process variables and file paths as keys */
/**
 * tomAi_migrateSpecRoot (tools/release-wide-tools.ts, services/specRootMigration.ts, release_cycles 10_rcy1) on fake
 * ports, and the lane rename (utils/processRuns.ts) it uses.
 *
 *   RWM-1  the lane rename plan: a lane only the todo uses is renamed whole (settings and role, sessions `<x>@<run>`,
 *          every item); a shared lane — another todo's process, another todo's item, a standard run — stays, and only
 *          the todo's own items move; applyLaneRename goes through its ports and names the sessions it could not rename
 *   RWM-2  the refusals before anything changes: an unknown product and one without a folder (naming
 *          tomAi_createProduct), a repository not cloned, already migrated, an old run state file, no process todo,
 *          several, a position the process lacks (naming what it offers), not at a step boundary, a dirty product
 *          repository or `_ai`, declined outside a process step, the release lease held
 *   RWM-3  the migration: `:spec-root-migrate --version 1.0.0 --refs <quest folder> --refs <the product folder's
 *          repository> --providers` — the release folder, which holds the published copies of the quest's idea
 *          documents, lies under a `--refs` folder (the providers from
 *          `target:` todos, `internalTomSpecs` / `internalOther`); the process todo becomes the release todo (fields,
 *          variables, run `rel-<product>-1_0_0`), the lane renamed, the lease claimed, one commit per repository by
 *          path, the MD Browser panels on moved files reopened on the new paths; `dryRun` runs the before-checks only
 *   RWM-4  a shared lane: not renamed, only the todo's items moved
 *   RWM-5  a failed command or after-check undoes everything: the moves by path, the todo file, the lane, the lease
 *   RWM-7  (specmig2) finished items of other todos do not make a lane shared: a lane holding only sent items of
 *          earlier steps is renamed whole; an unfinished item of another todo still keeps it
 *   RWM-8  the release todo renamed by the id rule `<product>_r<version>_<date code>-specification` (its references and
 *          stub by the rename), the lease handed to the new id, every todo file the rename changed in the _ai commit;
 *          an id that follows the rule already is kept; a refused rename undoes the migration
 *   RWM-9  the title `Specification of <product name> 1.0.0` without code quotes, and the release todo's description
 *   RWM-10 the product commit holds the whole release folder: a file the command made and staged there (an ideas
 *          README) is committed, none is left staged
 *   RWM-11 the clean-tree check in _ai covers the migrated quest's folder only, and there not the machine-written
 *          journals and trails: unrelated dirty files elsewhere in _ai do not stop it
 */

import { describe, test } from 'node:test';
import assert from 'node:assert/strict';

import { installVscodeStub } from './_vscode-stub.js';
installVscodeStub();

import { withTiming } from './_timing.js';
import { migrateSpecRootImpl } from '../release-wide-tools.js';
import { migrationProviders, type MigrationProcessTodo, type RootMigrationPorts } from '../../services/specRootMigration.js';
import type { SpecJsonRun } from '../../services/spec-checks.js';
import { applyLaneRename, planLaneRename, type LaneRenameItem } from '../../utils/processRuns.js';

type Json = Record<string, unknown>;
const ROOT = '/r';
const SPEC = '/r/repo/products/app';
const AI = '/r/_ai';

interface World {
    ports: RootMigrationPorts;
    files: Map<string, string>;
    exists: Set<string>;
    gitCalls: Array<{ dir: string; args: string[]; env?: Record<string, string> }>;
    dirty: Map<string, string[]>;
    lease: { claimed: number; released: number; held?: boolean };
    lane: Array<[string, string, readonly string[], boolean]>;
    sessionsRenamed: Array<[string, string]>;
    release: { groupKind?: string; release?: string; run?: string; title?: string; description?: string };
    renamed: Array<[string, string]>;
    leaseOwners: string[];
    variables?: Record<string, string>;
    closed: string[];
    opened: string[];
    migrateArgs: string[][];
    movedBack: Array<[string, string]>;
}

function world(o: {
    todos?: MigrationProcessTodo[]; stateFiles?: string[]; busy?: boolean; inStep?: boolean; confirm?: boolean; runOutcome?: SpecJsonRun['outcome'];
    passed?: boolean; items?: LaneRenameItem[]; otherTodos?: string[]; product?: Json; cloned?: boolean; failReadBack?: boolean;
    ignoredRefs?: string[]; renameRefused?: string;
} = {}): World {
    const w: World = {
        files: new Map([[`${AI}/quests/q/todos.q.todo.yaml`, 'ORIGINAL']]),
        exists: new Set([SPEC, `${SPEC}/documents`]),
        gitCalls: [], dirty: new Map(), lease: { claimed: 0, released: 0 }, lane: [], sessionsRenamed: [], release: {}, closed: [], opened: [], migrateArgs: [], movedBack: [], renamed: [], leaseOwners: [],
        ports: undefined as unknown as RootMigrationPorts,
    };
    const todos = o.todos ?? [{ todoId: 'proc1_aa-specs', title: 'Specs', run: 'specs', phase: 'phase2', step: 'deepening', completed: false, variables: { 'process-subject': 'old' } }];
    w.ports = {
        root: ROOT, aiRoot: AI,
        questFolder: (q) => `${AI}/quests/${q}`,
        product: () => (o.product ?? { quest: 'q', id: 'app', name: 'App', folder: SPEC, folderRel: 'repo/products/app' }) as ReturnType<RootMigrationPorts['product']>,
        repositoryOf: () => ({ path: 'repo', cloned: o.cloned ?? true }),
        exists: (abs) => w.exists.has(abs) || abs === `${AI}/quests/q`,
        stateFiles: () => o.stateFiles ?? [],
        processTodos: () => todos,
        processPhases: () => [{ id: 'phase0', steps: ['start'] }, { id: 'phase2', steps: ['deepening', 'review'] }],
        laneBusy: () => o.busy === true,
        openTodoTags: () => [['target:core'], ['target:other', 'x'], []],
        productsOf: (q) => (q === 'core' ? [{ id: 'core', name: 'Core', folder: 'core/products/core' }] : []),
        git: (dir, args, env) => {
            w.gitCalls.push({ dir, args, ...(env ? { env } : {}) });
            if (args[0] === 'rev-parse' && args[1] === '--show-toplevel') { return { code: 0, stdout: dir.startsWith(AI) ? AI : '/r/repo', stderr: '' }; }
            if (args[0] === 'check-ignore') {
                const hit = args.slice(2).filter((a) => (o.ignoredRefs ?? []).some((i) => a === `quests/q/${i}`));
                return { code: hit.length ? 0 : 1, stdout: hit.join('\n'), stderr: '' };
            }
            if (args[0] === 'status') {
                // Limited to the pathspec after `--`, as git limits it.
                const scope = args.slice(args.indexOf('--') + 1);
                const inScope = (l: string): boolean => scope.some((sp) => sp === '.' || l.slice(3) === sp || l.slice(3).startsWith(`${sp.replace(/\/$/, '')}/`));
                return { code: 0, stdout: (w.dirty.get(dir) ?? []).filter(inScope).join('\n'), stderr: '' };
            }
            if (args[0] === 'rev-parse') { return { code: 0, stdout: 'abc123\n', stderr: '' }; }
            return { code: 0, stdout: '', stderr: '' };
        },
        writeFile: (abs, text) => { w.files.set(abs, text); },
        readFile: (abs) => w.files.get(abs) ?? '',
        removeTree: (abs) => { for (const e of [...w.exists]) { if (e === abs || e.startsWith(`${abs}/`)) { w.exists.delete(e); } } },
        moveBack: (to, from) => { w.movedBack.push([to, from]); for (const e of [...w.exists]) { if (e === to || e.startsWith(`${to}/`)) { w.exists.delete(e); w.exists.add(from + e.slice(to.length)); } } },
        scratch: () => '/r/ztmp/q_261217_spec-root-migrate',
        claimLease: async (_p, _l, owner) => { if (w.lease.held) { return { ok: false, code: 'held', error: 'held by rel-app-1_0_0 of quest x', holder: { quest: 'x' } }; } w.lease.claimed++; w.leaseOwners.push(`+${owner.releaseTodoId}`); return { ok: true }; },
        releaseLease: async (_p, _l, owner) => { w.lease.released++; w.leaseOwners.push(`-${owner.releaseTodoId}`); },
        dateCode: () => 'baae',
        todoFiles: () => [...w.files.keys()].filter((f) => f.endsWith('.todo.yaml')),
        renameTodo: (_q, from, to) => {
            if (o.renameRefused) { return { ok: false, reason: o.renameRefused }; }
            w.renamed.push([from, to]);
            w.files.set(`${AI}/quests/q/todos.q.todo.yaml`, 'RENAMED');
            w.files.set(`${AI}/quests/q/todos-deleted.q.todo.yaml`, 'STUB');
            w.files.set(`${AI}/quests/other/todos.other.todo.yaml`, 'REFERENCE REWRITTEN');
            return { ok: true };
        },
        runMigrate: async (args) => {
            w.migrateArgs.push(args);
            const dry = args.includes('--dry-run');
            if (!dry && (o.runOutcome ?? 'clean') === 'clean') {
                w.exists.add(`${SPEC}/releases`); w.exists.add(`${SPEC}/releases/1.0.0`); w.exists.add(`${SPEC}/releases/1.0.0/documents`); w.exists.add(`${SPEC}/releases/1.0.0/app.prm.tomspecs.yaml`);
                w.exists.delete(`${SPEC}/documents`);
            }
            const json = {
                files: [{ from: 'documents/app.sbp.tomspecs.yaml' }, { from: 'documents/app.rsp.tomspecs.yaml' }, { from: 'phase2_solution_blueprint/a.md' }],
                moves: [{ from: 'documents', to: 'releases/1.0.0/documents' }, { from: 'phase2_solution_blueprint', to: 'releases/1.0.0/phase2_solution_blueprint' }],
                prm: 'releases/1.0.0/app.prm.tomspecs.yaml', prmRendition: 'releases/1.0.0/app.prm.tomspecs.md',
                references: Object.fromEntries([['../../../_ai/quests/q/overview.q.md', [{ line: 3 }]], ...(o.ignoredRefs ?? []).map((i) => [`../../../_ai/quests/q/${i}`, [{ line: 1 }]])]), relinked: [{ file: 'releases/1.0.0/documents/README.md' }],
                passed: o.passed ?? true, failures: o.passed === false ? ['a reference to documents/ is left'] : [],
            };
            return { command: 'root-migrate', exitCode: o.runOutcome === 'refused' ? 2 : 0, stderr: [], outcome: o.runOutcome ?? 'clean', json, ...(o.runOutcome === 'refused' ? { refused: { code: 'dirtyTree' } } : {}) } as SpecJsonRun;
        },
        todoFile: () => `${AI}/quests/q/todos.q.todo.yaml`,
        writeReleaseFields: (_q, _id, f) => { w.release = { ...w.release, groupKind: f.groupKind, release: f.release, title: f.title, description: f.description }; w.files.set(`${AI}/quests/q/todos.q.todo.yaml`, 'CHANGED'); },
        writeProcessEntry: (_q, _id, run, variables) => { w.release.run = run; w.variables = variables; },
        readRelease: () => (o.failReadBack ? { groupKind: 'release' } : { groupKind: w.release.groupKind, release: w.release.release, run: w.release.run }),
        laneSnapshot: () => ({ otherTodos: o.otherTodos ?? [], items: o.items ?? [{ id: 'i1', run: 'specs', ofTodo: true }], sessions: ['default@specs', 'author@specs', 'default@default'] }),
        lane: {
            moveQueueLane: (from, to, ids, settings) => { w.lane.push([from, to, ids, settings]); },
            renameSession: (from, to) => { w.sessionsRenamed.push([from, to]); return true; },
            renameChatVariables: () => undefined,
        },
        mdPanels: () => [{ panelId: 'p1', file: `${SPEC}/documents/app.sbp.tomspecs.md` }, { panelId: 'p2', file: `${AI}/quests/q/notes.md` }],
        closePanels: (ids) => { w.closed.push(...ids); },
        openPanel: (abs) => { w.opened.push(abs); },
        inProcessStep: () => o.inStep ?? true,
        confirm: async () => o.confirm ?? true,
    };
    return w;
}

const migrate = async (w: World, input: Json = { product: 'app' }): Promise<Json> =>
    JSON.parse(await migrateSpecRootImpl({ migration: () => w.ports }, input as { product: string })) as Json;

describe('tomAi_migrateSpecRoot (10_rcy1)', () => {
    test('RWM-1: the lane rename plan', () => {
        const items: LaneRenameItem[] = [{ id: 'a', run: 'specs', ofTodo: true }, { id: 'b', run: 'specs', ofTodo: true }, { id: 'c', run: 'other', ofTodo: false }];
        const whole = planLaneRename({ from: 'specs', to: 'rel-app-1_0_0', otherTodos: [], items, sessions: ['default@specs', 'author@specs', 'x@other', 'specs'] });
        assert.deepEqual(whole, {
            from: 'specs', to: 'rel-app-1_0_0', shared: false, items: ['a', 'b'], settings: true,
            sessions: [{ from: 'default@specs', to: 'default@rel-app-1_0_0' }, { from: 'author@specs', to: 'author@rel-app-1_0_0' }],
        });
        const byTodo = planLaneRename({ from: 'specs', to: 'rel-app-1_0_0', otherTodos: ['t2'], items, sessions: ['default@specs'] });
        assert.deepEqual([byTodo.shared, byTodo.items, byTodo.settings, byTodo.sessions], [true, ['a', 'b'], false, []]);
        const byItem = planLaneRename({ from: 'specs', to: 'rel-app-1_0_0', otherTodos: [], items: [...items, { id: 'd', run: 'specs', ofTodo: false }], sessions: [] });
        assert.deepEqual([byItem.shared, byItem.items], [true, ['a', 'b']]);
        assert.equal(planLaneRename({ from: 'planning', to: 'rel-app-1_0_0', otherTodos: [], items: [], sessions: [] }).shared, true, 'a standard run is shared');
        const moved: unknown[] = [];
        const kept = applyLaneRename({
            moveQueueLane: (...a) => { moved.push(a); },
            renameSession: (from) => from !== 'author@specs',
            renameChatVariables: (...a) => { moved.push(['vars', ...a]); },
        }, whole);
        assert.deepEqual(kept.sessionsKept, ['author@specs']);
        assert.deepEqual(moved, [['specs', 'rel-app-1_0_0', ['a', 'b'], true], ['vars', 'specs', 'rel-app-1_0_0']]);
    });

    test('RWM-2: the refusals before anything changes', async () => {
        const code = async (w: World, input?: Json): Promise<string> => {
            const r = await migrate(w, input);
            assert.equal(w.migrateArgs.filter((a) => !a.includes('--dry-run')).length, 0, 'the command did not run');
            assert.equal(w.lease.claimed, 0);
            return String(r.code);
        };
        const unknown = world({ product: { code: 'unknownProduct', error: 'Quest q has no product "x".' } });
        const r = await migrate(unknown);
        assert.equal(r.code, 'unknownProduct');
        assert.match(String(r.error), /tomAi_createProduct/);
        const noFolder = await migrate(world({ product: { quest: 'q', id: 'app', name: 'App' } }));
        assert.equal(noFolder.code, 'productWithoutFolder');
        assert.match(String(noFolder.error), /tomAi_createProduct/);
        assert.equal(await code(world({ cloned: false })), 'repositoryNotCloned');
        const done = world(); done.exists.add(`${SPEC}/releases/1.0.0`);
        assert.equal(await code(done), 'alreadyMigrated');
        const state = await migrate(world({ stateFiles: ['process-state.q.yaml'] }));
        assert.equal(state.code, 'stateFileRemains');
        assert.match(String(state.error), /Migrate _ai Formats/);
        assert.equal(await code(world({ todos: [] })), 'noProcessTodo');
        const two: MigrationProcessTodo = { todoId: 'b', title: 'b', run: 'x', phase: 'phase0', step: 'start', completed: false, variables: {} };
        assert.equal(await code(world({ todos: [two, { ...two, todoId: 'c' }] })), 'processTodoAmbiguous');
        const pos = await migrate(world({ todos: [{ ...two, phase: 'phase9', step: 'nowhere' }] }));
        assert.equal(pos.code, 'positionUnknown');
        assert.deepEqual(pos.offers, [{ phase: 'phase0', steps: ['start'] }, { phase: 'phase2', steps: ['deepening', 'review'] }]);
        assert.equal(await code(world({ busy: true })), 'notAtStepBoundary');
        const dirty = world(); dirty.dirty.set(AI, [' M quests/q/notes.md']);
        const d = await migrate(dirty);
        assert.equal(d.code, 'dirtyTree');
        assert.deepEqual((d.ai as Json).changes, [' M quests/q/notes.md']);
        assert.equal(await code(world({ inStep: false, confirm: false })), 'declined');
        const held = world(); held.lease.held = true;
        assert.equal(await code(held), 'held');
    });

    test('RWM-3: the migration', async () => {
        assert.deepEqual(migrationProviders(world().ports, 'q'), [
            { id: 'core', name: 'Core', kind: 'internalTomSpecs', quest: 'core', specRoot: 'core/products/core' },
            { id: 'other', name: 'other', kind: 'internalOther', quest: 'other' },
        ]);
        const w = world();
        const r = await withTiming('tomAi_migrateSpecRoot:typical', () => migrate(w));
        assert.equal(r.ok, true, JSON.stringify(r));
        assert.deepEqual(w.migrateArgs[0].slice(0, 10), ['--spec-root', SPEC, '--version', '1.0.0', '--product', 'app', '--refs', `${AI}/quests/q`, '--refs', '/r/repo']);
        // The published copies of the idea documents live in the release folder: a --refs folder holds it.
        const refs = w.migrateArgs[0].flatMap((a, i, all) => (all[i - 1] === '--refs' ? [a] : []));
        const releaseFolder = `${SPEC}/releases/1.0.0/ideas/idea.md`;
        assert.ok(refs.some((r) => releaseFolder.startsWith(`${r}/`)), `the release folder's idea copies under one of ${refs.join(', ')}`);
        assert.match(w.files.get(w.migrateArgs[0][11])!, /kind: internalTomSpecs/);
        assert.deepEqual([w.release.groupKind, w.release.release, w.release.run], ['release', 'app@1.0.0', 'rel-app-1_0_0']);
        assert.deepEqual(w.variables, {
            'process-subject': 'app 1.0.0 (initial)', 'release-version': '1.0.0', 'release-line': '1.x', 'release-folder': 'repo/products/app/releases/1.0.0',
            'release-kind': 'initial', 'release-path': 'initial',
        });
        assert.deepEqual(w.lane, [['specs', 'rel-app-1_0_0', ['i1'], true]]);
        assert.deepEqual(w.sessionsRenamed, [['default@specs', 'default@rel-app-1_0_0'], ['author@specs', 'author@rel-app-1_0_0']]);
        assert.deepEqual(w.leaseOwners, ['+proc1_aa-specs', '-proc1_aa-specs', '+app_r1-0-0_baae-specification'], 'claimed, then handed to the renamed release todo');
        const commits = w.gitCalls.filter((c) => c.args[0] === 'commit');
        assert.deepEqual(commits.map((c) => c.dir), ['/r/repo', AI], 'one commit per repository');
        for (const c of commits) { assert.ok(c.args.includes('--only'), 'by path'); }
        for (const c of commits) { assert.equal(c.env?.TOM_AI_WIDE_COMMIT, '1', 'one deliberate change: the _ai commit-scope guard told so'); }
        assert.ok(commits[1].args.includes('quests/q/todos.q.todo.yaml'), 'the todo file in the _ai commit');
        assert.ok(commits[1].args.includes('quests/q/overview.q.md'), 'the rewritten reference in the _ai commit');
        assert.deepEqual(w.closed, ['p1']);
        assert.deepEqual(r.reopenedPanels, []);
        assert.equal(r.laneRenamed, true);

        const dry = world();
        const dr = await migrate(dry, { product: 'app', dryRun: true });
        assert.equal(dr.dryRun, true);
        assert.ok(dry.migrateArgs[0].includes('--dry-run'));
        assert.equal(dry.lease.claimed, 0);
        assert.deepEqual(dry.release, {});
    });

    test('RWM-3b: files git ignores (the machine\'s session folders) are rewritten but left out of the commit', async () => {
        const session = 'history/host/sessions/default@x/live-trail.md';
        const w = world({ ignoredRefs: [session] });
        const r = await migrate(w);
        assert.equal(r.ok, true, JSON.stringify(r));
        const commits = w.gitCalls.filter((c) => c.args[0] === 'commit');
        assert.equal(commits.length, 2);
        assert.ok(commits[1].args.includes('quests/q/overview.q.md'), 'the tracked reference committed');
        assert.equal(commits[1].args.includes(`quests/q/${session}`), false, 'the ignored file not in the pathspec');
        const adds = w.gitCalls.filter((c) => c.args[0] === 'add' && c.dir === AI);
        assert.equal(adds.some((c) => c.args.includes(`quests/q/${session}`)), false, 'nor staged');
    });

    test('RWM-4: a shared lane keeps its name', async () => {
        const w = world({ otherTodos: ['proc2_aa-other'], items: [{ id: 'mine', run: 'specs', ofTodo: true }, { id: 'theirs', run: 'specs', ofTodo: false }] });
        const r = await migrate(w);
        assert.equal(r.ok, true, JSON.stringify(r));
        assert.equal(r.laneRenamed, false);
        assert.deepEqual(r.movedItems, ['mine']);
        assert.deepEqual(w.lane, [['specs', 'rel-app-1_0_0', ['mine'], false]]);
        assert.deepEqual(w.sessionsRenamed, []);
    });

    test('RWM-5: a failure undoes everything', async () => {
        const failed = world({ passed: false });
        const r = await migrate(failed);
        assert.equal(r.code, 'migrationFailed');
        const undone = r.undone as Json;
        assert.deepEqual(undone.movedBack, ['documents'], 'the moved folder renamed back');
        assert.deepEqual(failed.movedBack, [[`${SPEC}/releases/1.0.0/documents`, `${SPEC}/documents`]]);
        assert.deepEqual(undone.removed, ['releases']);
        assert.equal(undone.lease, true);
        assert.ok(failed.exists.has(`${SPEC}/documents`));
        assert.equal(failed.exists.has(`${SPEC}/releases`), false);
        assert.ok(failed.gitCalls.some((c) => c.args[0] === 'reset' && c.args.includes('products/app')), 'the moves reset by path');
        assert.ok(failed.gitCalls.some((c) => c.args[0] === 'checkout' && c.args.includes('HEAD')), 'and checked out by path');
        assert.equal(failed.lease.released, 1);
        assert.deepEqual(failed.release, {});

        const back = world({ failReadBack: true });
        const b = await migrate(back);
        assert.equal(b.code, 'afterCheckFailed');
        assert.deepEqual([(b.undone as Json).todoFile, (b.undone as Json).lane, (b.undone as Json).lease], [true, true, true]);
        assert.equal(back.files.get(`${AI}/quests/q/todos.q.todo.yaml`), 'ORIGINAL', 'the todo file restored');
        assert.deepEqual(back.lane, [['specs', 'rel-app-1_0_0', ['i1'], true], ['rel-app-1_0_0', 'specs', ['i1'], true]], 'the lane renamed back');
        assert.equal(back.lease.released, 1);
        assert.equal(back.exists.has(`${SPEC}/releases/1.0.0`), false, 'the release folder removed');
        assert.equal(back.gitCalls.filter((c) => c.args[0] === 'commit').length, 0);

        for (const [name, err] of [['BinaryRunTimedOut', 'timedOut'], ['BinaryRunCancelled', 'cancelled'], ['Error', 'failed']] as const) {
            const stopped = world();
            const run = stopped.ports.runMigrate;
            stopped.ports.runMigrate = async (args, cwd, opt) => {
                if (args.includes('--dry-run')) { return run(args, cwd, opt); }
                stopped.exists.add(`${SPEC}/releases`); stopped.exists.add(`${SPEC}/releases/1.0.0/documents`); stopped.exists.delete(`${SPEC}/documents`);
                const e = new Error(`tomspecs stopped (${name})`); e.name = name; throw e;
            };
            const s = await migrate(stopped);
            assert.equal(s.code, err, `${name} answers ${err}`);
            assert.ok(stopped.exists.has(`${SPEC}/documents`) && !stopped.exists.has(`${SPEC}/releases`), `${name}: undone`);
            assert.equal(stopped.lease.released, 1);
            assert.ok(Array.isArray(s.stages) && (s.stages as Json[]).some((x) => x.stage === 'undo'));
        }
    });

    test('RWM-6: the dry run first, its estimate and the stage times', async () => {
        const w = world({ inStep: false });
        let asked = '';
        w.ports.confirm = async (summary) => { asked = summary; return true; };
        const r = await migrate(w);
        assert.equal(r.ok, true, JSON.stringify(r));
        assert.ok(w.migrateArgs[0].includes('--dry-run') && !w.migrateArgs[1].includes('--dry-run'), 'the dry run before the move');
        assert.deepEqual(r.estimate, { folders: 2, files: 3, documents: 2, referenceFiles: 1, references: 1 });
        assert.match(asked, /3 file\(s\) in 2 folder\(s\), 2 document\(s\)/);
        assert.match(asked, /two hours/);
        assert.deepEqual((r.stages as Json[]).map((x) => x.stage), ['dryRun', 'releaseTodo', 'afterCheck', 'renameTodo', 'commits']);
    });
    test('RWM-7: finished items of other todos do not make a lane shared', async () => {
        const sent: LaneRenameItem[] = [{ id: 's1', run: 'specs', ofTodo: false, finished: true }, { id: 's2', run: 'specs', ofTodo: false, finished: true }];
        const whole = planLaneRename({ from: 'specs', to: 'rel-app-1_0_0', otherTodos: [], items: sent, sessions: ['default@specs'] });
        assert.deepEqual([whole.shared, whole.items, whole.settings], [false, ['s1', 's2'], true], 'only sent items: renamed whole, the sent items with it');
        const open = planLaneRename({ from: 'specs', to: 'rel-app-1_0_0', otherTodos: [], items: [...sent, { id: 'p1', run: 'specs', ofTodo: false }], sessions: [] });
        assert.equal(open.shared, true, 'an unfinished item of another todo keeps it shared');
        const w = world({ items: sent });
        const r = await migrate(w);
        assert.equal(r.ok, true, JSON.stringify(r));
        assert.equal(r.laneRenamed, true);
        assert.equal(r.movedItems, undefined);
        assert.deepEqual(w.lane, [['specs', 'rel-app-1_0_0', ['s1', 's2'], true]]);
        assert.deepEqual(w.sessionsRenamed.map(([f]) => f), ['default@specs', 'author@specs']);
    });

    test('RWM-8: the release todo renamed by the id rule', async () => {
        const w = world();
        const r = await migrate(w);
        assert.equal(r.ok, true, JSON.stringify(r));
        assert.deepEqual(w.renamed, [['proc1_aa-specs', 'app_r1-0-0_baae-specification']]);
        assert.equal(r.releaseTodo, 'app_r1-0-0_baae-specification');
        assert.equal(r.renamedFrom, 'proc1_aa-specs');
        assert.deepEqual(w.leaseOwners, ['+proc1_aa-specs', '-proc1_aa-specs', '+app_r1-0-0_baae-specification'], 'the lease handed to the new id');
        const ai = w.gitCalls.filter((c) => c.args[0] === 'commit' && c.dir === AI)[0];
        for (const f of ['quests/q/todos.q.todo.yaml', 'quests/q/todos-deleted.q.todo.yaml', 'quests/other/todos.other.todo.yaml']) {
            assert.ok(ai.args.includes(f), `${f} in the _ai commit`);
        }
        // An id that follows the rule already is kept.
        const kept = world({ todos: [{ todoId: 'app_r1-0-0_aaaa-specification', title: 'S', run: 'specs', phase: 'phase2', step: 'deepening', completed: false, variables: {} }] });
        const k = await migrate(kept);
        assert.equal(k.ok, true, JSON.stringify(k));
        assert.deepEqual(kept.renamed, []);
        assert.equal(k.releaseTodo, 'app_r1-0-0_aaaa-specification');
        // A refused rename undoes the migration.
        const refused = world({ renameRefused: 'an id the quest has' });
        const f = await migrate(refused);
        assert.equal(f.code, 'renameFailed');
        assert.match(String(f.error), /an id the quest has/);
        assert.equal(refused.files.get(`${AI}/quests/q/todos.q.todo.yaml`), 'ORIGINAL');
        assert.equal(refused.gitCalls.filter((c) => c.args[0] === 'commit').length, 0);
    });

    test('RWM-9: the title and the description', async () => {
        const w = world({ product: { quest: 'q', id: 'app', name: 'Tom App', folder: SPEC, folderRel: 'repo/products/app' } });
        const r = await migrate(w);
        assert.equal(r.ok, true, JSON.stringify(r));
        assert.equal(w.release.title, 'Specification of Tom App 1.0.0', 'no code quotes');
        assert.match(String(w.release.description), /^The release todo of app@1\.0\.0, the initial development of the specification of Tom App: the tom_specs process runs on it in lane rel-app-1_0_0; its release folder is repo\/products\/app\/releases\/1\.0\.0\.$/);
    });

    test('RWM-10: the whole release folder in the product commit', async () => {
        const w = world();
        const r = await migrate(w);
        assert.equal(r.ok, true, JSON.stringify(r));
        const product = w.gitCalls.filter((c) => c.args[0] === 'commit' && c.dir === '/r/repo')[0];
        assert.ok(product.args.includes('products/app/releases/1.0.0'), `the release folder committed whole: ${product.args.join(' ')}`);
        const add = w.gitCalls.filter((c) => c.args[0] === 'add' && c.dir === '/r/repo')[0];
        assert.ok(add.args.includes('products/app/releases/1.0.0'), 'and added whole');
    });

    test('RWM-11: the clean-tree check covers the migrated quest', async () => {
        const w = world();
        w.dirty.set(AI, [
            ' M quests/other/qa.host.other.md', ' M quests/vscode_extension/tool_timings.md', ' M quests/al_the_bear/history/host/ai_hook_parity.md',
            ' M quests/q/history/trail.host.md', ' M quests/q/history/host/sessions/default/live-trail.md', ' M quests/q/qa.host.q.md', '?? quests/q/question_and_answers/x.qa.yaml',
        ]);
        const r = await migrate(w);
        assert.equal(r.ok, true, `unrelated and machine-written files do not stop it: ${JSON.stringify(r)}`);
        const status = w.gitCalls.find((c) => c.args[0] === 'status' && c.dir === AI)!;
        assert.deepEqual(status.args.slice(status.args.indexOf('--') + 1), ['quests/q'], 'the quest folder only');
        const dirty = world();
        dirty.dirty.set(AI, [' M quests/q/todos.q.todo.yaml']);
        assert.equal((await migrate(dirty)).code, 'dirtyTree', 'its own todo file still does');
    });
});
