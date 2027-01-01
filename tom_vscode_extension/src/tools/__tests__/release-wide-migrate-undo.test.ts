/* eslint-disable @typescript-eslint/naming-convention -- environment variable names */
/**
 * tomAi_migrateSpecRoot run against real git repositories with a stubbed tomspecs (services/specRootMigration.ts,
 * services/spec-checks.ts runSpecRootMigrate, services/dartBinariesStatus.ts runBinaryFileStreaming, the live
 * moveTreeBack of tools/releaseWideLive.ts): the long limit, the progress, and the undo when it stops.
 *
 *   RWU-1  the migration's limit is two hours, not a check's five minutes: a stub that runs past a shortened check
 *          limit times out under it and completes under the migration's; the progress lines reach `onProgress` and
 *          are left out of the run's stderr
 *   RWU-4  a tomspecs built before `--progress` is refused as `binaryOutdated` (naming the reinstall) before anything
 *          moves
 *   RWU-2  a run past the old limit completes: both commits made, progress reported to the notification, the
 *          answer's estimate and stage times
 *   RWU-3  a timeout (a shortened limit), a cancel and a crash each leave both repositories and the quest's todo file
 *          exactly as before: HEAD, the index, the working tree, the ignored files where they were; the lease released
 */

import { describe, test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'child_process';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';

import { installVscodeStub } from './_vscode-stub.js';
installVscodeStub();

import { migrateSpecRootImpl } from '../release-wide-tools.js';
import { moveTreeBack } from '../releaseWideLive.js';
import { type RootMigrationPorts } from '../../services/specRootMigration.js';
import { readSpecJsonRun, runSpecRootMigrate, SPEC_CHECKS_TIMEOUT_MS, SPEC_ROOT_MIGRATE_TIMEOUT_MS, type MigrateProgress } from '../../services/spec-checks.js';

type Json = Record<string, unknown>;

/** The stub tomspecs: a dry run answers the plan; a real run moves and writes as tomspecs does, then by STUB_MODE. */
const STUB = String.raw`#!/usr/bin/env node
const { execFileSync } = require('child_process');
const fs = require('fs');
const path = require('path');
const args = process.argv.slice(2);
const opt = (n) => args[args.indexOf(n) + 1];
const root = opt('--spec-root');
const quest = opt('--refs');
const overview = path.join(quest, 'overview.q.md');
const ref = path.relative(root, overview);
const plan = {
  moves: [{ from: 'documents', to: 'releases/1.0.0/documents' }, { from: 'phase2_x', to: 'releases/1.0.0/phase2_x' }],
  files: [{ from: 'documents/app.sbp.tomspecs.yaml', to: 'releases/1.0.0/documents/app.sbp.tomspecs.yaml' }, { from: 'phase2_x/step.md', to: 'releases/1.0.0/phase2_x/step.md' }],
  documentCount: 1, prm: 'releases/1.0.0/app.prm.tomspecs.yaml', prmRendition: 'releases/1.0.0/app.prm.tomspecs.md',
  references: { 'README.md': [{ line: 1 }], [ref]: [{ line: 1 }] }, relinked: [], passed: true, failures: [],
};
const progress = (stage, done, total, message) => process.stderr.write('PROGRESS ' + JSON.stringify({ stage, done, total, message }) + '\n');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
(async () => {
  if (args.includes('--dry-run')) { progress('before', 0, 1, 'validating'); console.log(JSON.stringify({ ...plan, dryRun: true })); return; }
  progress('before', 0, 2, 'validating app.sbp.tomspecs.yaml');
  const git = (...a) => execFileSync('git', a, { cwd: root });
  fs.mkdirSync(path.join(root, 'releases/1.0.0'), { recursive: true });
  progress('move', 0, 2, 'moving documents (1 of 2)');
  git('mv', '--', 'documents', 'releases/1.0.0/documents');
  git('mv', '--', 'phase2_x', 'releases/1.0.0/phase2_x');
  progress('move', 2, 2, 'moved');
  fs.writeFileSync(path.join(root, plan.prm), 'prm: 1\n'); fs.writeFileSync(path.join(root, plan.prmRendition), '# PRM\n');
  git('add', '--', plan.prm, plan.prmRendition);
  fs.writeFileSync(path.join(root, 'README.md'), 'See releases/1.0.0/documents/\n'); git('add', '--', 'README.md');
  fs.writeFileSync(overview, 'The spec: releases/1.0.0/documents/\n');
  execFileSync('git', ['add', '--', 'overview.q.md'], { cwd: quest });
  progress('write', 2, 2, 'files written');
  const mode = process.env.STUB_MODE;
  if (mode === 'crash') { process.stderr.write('Unhandled exception: boom\n'); process.exit(255); }
  await sleep(mode === 'slow' ? 60000 : Number(process.env.STUB_DELAY || 0));
  progress('done', 0, 0, 'passed');
  console.log(JSON.stringify(plan));
})();
`;

const GIT_ENV = { ...process.env, GIT_CONFIG_GLOBAL: '/dev/null', GIT_CONFIG_NOSYSTEM: '1', GIT_AUTHOR_NAME: 't', GIT_AUTHOR_EMAIL: 't@t', GIT_COMMITTER_NAME: 't', GIT_COMMITTER_EMAIL: 't@t' };
function git(dir: string, args: string[]): { code: number; stdout: string; stderr: string } {
    const r = spawnSync('git', args, { cwd: dir, encoding: 'utf8', env: GIT_ENV });
    return { code: r.status ?? 1, stdout: r.stdout ?? '', stderr: r.stderr ?? '' };
}
function write(file: string, text: string): void { fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, text); }

/** Every file under `dir` (but `.git`) with its text: the whole state, ignored files included. */
function snapshot(dir: string): Record<string, string> {
    const out: Record<string, string> = {};
    const walk = (d: string): void => {
        for (const e of fs.readdirSync(d, { withFileTypes: true })) {
            if (e.name === '.git') { continue; }
            const abs = path.join(d, e.name);
            if (e.isDirectory()) { walk(abs); } else { out[path.relative(dir, abs)] = fs.readFileSync(abs, 'utf8'); }
        }
    };
    walk(dir);
    return out;
}
const state = (repo: string): Json => ({
    head: git(repo, ['rev-parse', 'HEAD']).stdout.trim(),
    status: git(repo, ['status', '--porcelain', '--ignored', '--untracked-files=all']).stdout,
    files: snapshot(repo),
});

let tmp: string;
let stub: string;

/** A Tom root with the product repository (its spec root with ignored files under a moved folder) and `_ai`. */
function makeRoot(name: string): { root: string; repo: string; spec: string; ai: string; todoFile: string } {
    const root = path.join(tmp, name);
    const repo = path.join(root, 'repo');
    const spec = path.join(repo, 'products', 'app');
    const ai = path.join(root, '_ai');
    write(path.join(repo, '.gitignore'), '*.log\n.dart_tool/\n');
    write(path.join(spec, 'README.md'), 'See documents/\n');
    write(path.join(spec, 'documents', 'app.sbp.tomspecs.yaml'), 'sbp: 1\n');
    write(path.join(spec, 'phase2_x', 'step.md'), '# Step\n');
    write(path.join(ai, 'quests', 'q', 'overview.q.md'), 'The spec: documents/\n');
    const todoFile = path.join(ai, 'quests', 'q', 'todos.q.todo.yaml');
    write(todoFile, 'todos:\n  - id: proc1_aa-specs\n    status: in-progress\n');
    for (const r of [repo, ai]) {
        git(r, ['init', '-q', '-b', 'main']);
        git(r, ['add', '-A']);
        git(r, ['commit', '-q', '-m', 'init']);
    }
    // Ignored files under the folders that move: git mv takes them along.
    write(path.join(spec, 'documents', 'spike.log'), 'a test log\n');
    write(path.join(spec, 'phase2_x', '.dart_tool', 'cache.json'), '{}\n');
    return { root, repo, spec, ai, todoFile };
}

interface Run { answer: Json; reports: string[]; lease: { claimed: number; released: number }; release: Json }

async function migrateIn(r: ReturnType<typeof makeRoot>, o: { mode?: string; delay?: number; timeoutMs?: number; cancelOn?: RegExp }): Promise<Run> {
    const reports: string[] = [];
    const lease = { claimed: 0, released: 0 };
    let release: Json = {};
    const env = { STUB_MODE: o.mode ?? '', STUB_DELAY: String(o.delay ?? 0) };
    const ports: RootMigrationPorts = {
        root: r.root, aiRoot: r.ai,
        questFolder: (q) => path.join(r.ai, 'quests', q),
        product: () => ({ quest: 'q', id: 'app', name: 'App', folder: r.spec, folderRel: 'repo/products/app' }),
        repositoryOf: () => ({ path: 'repo', cloned: true }),
        exists: (abs) => fs.existsSync(abs),
        stateFiles: () => [],
        processTodos: () => [{ todoId: 'proc1_aa-specs', title: 'Specs', run: 'specs', phase: 'phase2', step: 'deepening', completed: false, variables: {} }],
        processPhases: () => [{ id: 'phase2', steps: ['deepening'] }],
        laneBusy: () => false,
        openTodoTags: () => [],
        productsOf: () => [],
        git,
        writeFile: (abs, text) => write(abs, text),
        readFile: (abs) => fs.readFileSync(abs, 'utf8'),
        removeTree: (abs) => fs.rmSync(abs, { recursive: true, force: true }),
        moveBack: moveTreeBack,
        scratch: () => { const d = path.join(tmp, `${path.basename(r.root)}-scratch`); fs.mkdirSync(d, { recursive: true }); return d; },
        claimLease: async () => { lease.claimed++; return { ok: true }; },
        releaseLease: async () => { lease.released++; },
        runMigrate: async (args, cwd, options) => {
            const saved = { ...process.env };
            Object.assign(process.env, env);
            try {
                return readSpecJsonRun('root-migrate', await runSpecRootMigrate([...args, '--json'], {
                    cwd, binary: stub, ...(o.timeoutMs ? { timeoutMs: o.timeoutMs } : {}),
                    ...(options?.signal ? { signal: options.signal } : {}), ...(options?.onProgress ? { onProgress: options.onProgress } : {}),
                }));
            } finally { process.env = saved; }
        },
        withProgress: async (_title, task) => {
            const abort = new AbortController();
            return task((message) => { reports.push(message); if (o.cancelOn?.test(message)) { abort.abort(); } }, abort.signal);
        },
        todoFile: () => r.todoFile,
        writeReleaseFields: (_q, _id, f) => {
            release = { ...release, groupKind: f.groupKind, release: f.release };
            fs.appendFileSync(r.todoFile, `    group_kind: release\n    release: ${f.release}\n`);
        },
        writeProcessEntry: (_q, _id, run) => { release.run = run; },
        dateCode: () => 'baae',
        todoFiles: () => [r.todoFile],
        renameTodo: () => ({ ok: true }),
        readRelease: () => release as { groupKind?: string; release?: string; run?: string },
        laneSnapshot: () => ({ otherTodos: [], items: [], sessions: [] }),
        lane: { moveQueueLane: () => undefined, renameSession: () => true, renameChatVariables: () => undefined },
        mdPanels: () => [],
        closePanels: () => undefined,
        openPanel: () => undefined,
        inProcessStep: () => true,
        confirm: async () => true,
    };
    const answer = JSON.parse(await migrateSpecRootImpl({ migration: () => ports }, { product: 'app' })) as Json;
    return { answer, reports, lease, release };
}

describe('tomAi_migrateSpecRoot on real repositories (specmig1)', () => {
    before(() => {
        // realpath: git answers the real path (/private/var on macOS), the migration compares paths with it.
        tmp = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'spec-root-migrate-')));
        stub = path.join(tmp, 'tomspecs-stub');
        fs.writeFileSync(stub, STUB, { mode: 0o755 });
    });
    after(() => { fs.rmSync(tmp, { recursive: true, force: true }); });

    test('RWU-1: the migration has its own two-hour limit, and its progress lines', async () => {
        assert.ok(SPEC_ROOT_MIGRATE_TIMEOUT_MS >= 2 * 60 * 60_000, 'two hours');
        assert.ok(SPEC_ROOT_MIGRATE_TIMEOUT_MS > SPEC_CHECKS_TIMEOUT_MS, 'longer than a check');
        const r = makeRoot('rwu1');
        const args = ['--spec-root', r.spec, '--refs', path.join(r.ai, 'quests', 'q'), '--json'];
        const saved = { ...process.env };
        Object.assign(process.env, { STUB_MODE: '', STUB_DELAY: '1200' });
        try {
            // A check's limit, scaled down to 600 ms: the run takes longer and is stopped.
            await assert.rejects(runSpecRootMigrate(args, { cwd: r.spec, binary: stub, timeoutMs: 600 }), (e: Error) => e.name === 'BinaryRunTimedOut');
            git(r.repo, ['reset', '-q', '--hard']); fs.rmSync(path.join(r.spec, 'releases'), { recursive: true, force: true });
            git(path.join(r.ai), ['reset', '-q', '--hard']);
            // The migration's own limit (the default): the same run completes.
            const progress: MigrateProgress[] = [];
            const run = await runSpecRootMigrate(args, { cwd: r.spec, binary: stub, onProgress: (p) => progress.push(p) });
            assert.equal(run.exitCode, 0, run.stderr);
            assert.deepEqual([...new Set(progress.map((p) => p.stage))], ['before', 'move', 'write', 'done']);
            assert.equal(run.stderr.includes('PROGRESS'), false, 'the progress lines are not in stderr');

        } finally { process.env = saved; }
    });

    test('RWU-2: a run past the old limit completes, with its progress, estimate and stage times', async () => {
        const r = makeRoot('rwu2');
        const { answer, reports, lease } = await migrateIn(r, { delay: 1200 });
        assert.equal(answer.ok, true, JSON.stringify(answer));
        assert.equal((answer.commits as Json[]).length, 2);
        assert.equal(git(r.repo, ['log', '--oneline']).stdout.trim().split('\n').length, 2);
        assert.ok(fs.existsSync(path.join(r.spec, 'releases', '1.0.0', 'documents', 'app.sbp.tomspecs.yaml')));
        assert.ok(reports.some((m) => /moving the files \(2 of 2/.test(m)), reports.join('\n'));
        assert.deepEqual(answer.estimate, { folders: 2, files: 2, documents: 1, referenceFiles: 2, references: 2 });
        const stages = (answer.stages as Array<{ stage: string; ms: number }>).map((s) => s.stage);
        assert.deepEqual(stages, ['dryRun', 'tomspecs:before', 'tomspecs:move', 'tomspecs:write', 'tomspecs:done', 'releaseTodo', 'afterCheck', 'renameTodo', 'commits']);
        assert.ok((answer.stages as Array<{ stage: string; ms: number }>).find((s) => s.stage === 'tomspecs:write')!.ms >= 1000, 'the stage times');
        assert.deepEqual([lease.claimed, lease.released], [2, 1], 'claimed, then handed to the renamed release todo (specmig2)');
    });

    test('RWU-4: a tomspecs built before --progress: binaryOutdated, nothing moved', async () => {
        const r = makeRoot('rwu4');
        const before = { repo: state(r.repo), ai: state(r.ai) };
        const old = path.join(tmp, 'tomspecs-old');
        fs.writeFileSync(old, '#!/bin/sh\necho \'error: Could not find an option named "--progress".\' >&2\nexit 2\n', { mode: 0o755 });
        const saved = stub;
        stub = old;
        try {
            const { answer, lease } = await migrateIn(r, {});
            assert.equal(answer.code, 'binaryOutdated', JSON.stringify(answer));
            assert.match(String(answer.error), /compile_and_install/);
            assert.deepEqual({ repo: state(r.repo), ai: state(r.ai) }, before);
            assert.equal(lease.claimed, 0);
        } finally { stub = saved; }
    });

    for (const [name, o, code] of [
        ['a timeout', { mode: 'slow', timeoutMs: 2500 }, 'timedOut'],
        ['a cancel', { mode: 'slow', cancelOn: /writing/ }, 'cancelled'],
        ['a crash', { mode: 'crash' }, 'migrationFailed'],
    ] as const) {
        test(`RWU-3: ${name} leaves both repositories and the todo file exactly as before`, async () => {
            const r = makeRoot(`rwu3-${code}`);
            const before = { repo: state(r.repo), ai: state(r.ai) };
            assert.ok((before.repo.files as Json)['products/app/documents/spike.log'], 'the ignored file is there');
            const { answer, reports, lease } = await migrateIn(r, o);
            assert.equal(answer.code, code, JSON.stringify(answer));
            assert.equal(answer.ok, false);
            assert.deepEqual({ repo: state(r.repo), ai: state(r.ai) }, before, 'HEAD, index, working tree and ignored files as before');
            const undone = answer.undone as Json;
            assert.deepEqual(undone.movedBack, ['phase2_x', 'documents']);
            assert.deepEqual(undone.removed, ['releases']);
            assert.deepEqual(undone.left, {}, 'nothing left');
            assert.equal(undone.lease, true);
            assert.deepEqual(lease, { claimed: 1, released: 1 });
            assert.ok(reports.length > 0, 'progress was reported');
        });
    }
});
