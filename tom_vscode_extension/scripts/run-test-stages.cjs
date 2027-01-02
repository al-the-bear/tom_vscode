#!/usr/bin/env node
/**
 * Run every test stage, whatever the earlier ones did.   (`npm test`)
 *
 *   node scripts/run-test-stages.cjs
 *
 * The stages are the build steps compile and typecheck:media, lint:media,
 * every `test:*` script of package.json in the order it lists them, and
 * audit:tools last — so a stage added to package.json is run without touching
 * this file. The build steps are stages (not a `pretest`) so they show in the
 * summary with their own time; when compile fails, the stages after it are
 * reported skipped instead of running against an `out/` it has wiped.
 *
 * `npm test` used to chain them with `&&`, so a failure in test:tools meant
 * utils, managers, handlers and the tool audit never ran, and the output gave
 * no sign of it: a "full suite" could report a few failures having skipped
 * half the tests. Now every stage runs, its output streams as before, and a
 * summary at the end lists each stage with its result and node:test's counts.
 *
 * The stages hold the checkout's build lock (scripts/build-lock.cjs, qrfix5):
 * while an install or a compile runs on this checkout, `npm test` refuses at
 * once, naming it, instead of running against an `out/` or `bin/` being
 * rewritten; and an install started meanwhile refuses in turn.
 *
 * Timings: every `node --test` stage gets a second reporter beside the one
 * streaming to the console (scripts/test-timing-reporter.cjs), which writes
 * each test's duration to out/test-timings/<stage>.jsonl. They are merged
 * into out/test-timings.json (the stages, every file, every test), and the
 * summary adds the slowest files overall, each stage's slowest file and each
 * stage's time outside its tests (stage time minus the sum of its files'
 * tests: process start-up and module loading). Added here, in one place, so a
 * new `test:*` stage is timed without extra code.
 *
 * Every `node --test` stage passes `--test-timeout=600000`: with file arguments node:test applies it to each test
 * file as a whole, so a file whose process does not end (a handle left pending after its last test, a run that
 * never answers) fails with "test timed out" after 10 minutes instead of holding its stage without end; its name
 * is in the output. The slowest file took 163 s under heavy load, 20-40 s otherwise (out/test-timings.json).
 *
 * Exit code: 0 when every stage passed, 1 otherwise (also when the lock is held).
 */
'use strict';

const fs = require('fs');
const path = require('path');
const { spawn } = require('child_process');

const EXT_ROOT = path.resolve(__dirname, '..');

/** The build steps, run first. */
const BUILD_STAGES = ['compile', 'typecheck:media'];
/** A failed stage of these skips the stages after it. */
const BLOCKING_STAGES = ['compile'];
/** How many of the slowest files the summary lists. */
const SLOWEST_FILES = 20;
/** Where the timings go; `out/` is wiped by compile and not committed. */
const TIMINGS_DIR = 'out/test-timings';
const TIMINGS_FILE = 'out/test-timings.json';
const TIMING_REPORTER = './scripts/test-timing-reporter.cjs';

/**
 * `test:*` scripts that are not stages: run on demand only. `test:timing-method` checks the Markdown Browser
 * timing method itself (mdBrowserTimingMethod.perf.ts) and starts a CPU burner on every core (testtiming9).
 */
const ON_DEMAND = ['test:timing-method'];

/** The stages, in order: compile, typecheck:media, lint:media, the `test:*` scripts (not the on-demand ones), audit:tools. */
function stagesOf(scripts) {
    const tests = Object.keys(scripts).filter((name) => name.startsWith('test:') && !ON_DEMAND.includes(name));
    return [
        ...BUILD_STAGES.filter((name) => scripts[name]),
        ...(scripts['lint:media'] ? ['lint:media'] : []),
        ...tests,
        ...(scripts['audit:tools'] ? ['audit:tools'] : []),
    ];
}

/**
 * node:test's closing counts — the spec reporter's `ℹ tests N` or the TAP reporter's `# tests N` (what it streams
 * into a pipe) — or null when the output has none.
 */
function parseCounts(output) {
    const count = (label) => {
        const m = new RegExp(`^(?:ℹ|#) ${label} (\\d+)\\s*$`, 'm').exec(output || '');
        return m ? Number(m[1]) : undefined;
    };
    const tests = count('tests');
    const pass = count('pass');
    const fail = count('fail');
    if (tests === undefined || pass === undefined || fail === undefined) { return null; }
    return { tests, pass, fail };
}

/**
 * Run `stages` in order with `run(stage) → {code, output}`; every stage runs,
 * whatever the ones before answered. A stage that cannot start counts as failed.
 */
async function runStages(stages, run) {
    const results = [];
    let blockedBy;
    for (const stage of stages) {
        if (blockedBy) {
            process.stderr.write(`✖ ${stage} skipped: ${blockedBy} failed\n`);
            results.push({ stage, code: 1, ms: 0, counts: null, skipped: blockedBy });
            continue;
        }
        const start = Date.now();
        let code;
        let output = '';
        try {
            ({ code, output } = await run(stage));
        } catch (err) {
            code = 1;
            output = String(err && err.message ? err.message : err);
            process.stderr.write(`✖ ${stage} could not run: ${output}\n`);
        }
        results.push({ stage, code: code === 0 ? 0 : (code || 1), ms: Date.now() - start, counts: parseCounts(output) });
        if (code !== 0 && BLOCKING_STAGES.includes(stage)) { blockedBy = stage; }
    }
    return results;
}

function exitCode(results) {
    return results.some((r) => r.code !== 0) ? 1 : 0;
}

/**
 * The command that runs a `node --test` stage with the timing reporter beside the console's (`tap`, what node:test
 * streams into a pipe, as under `npm run`), or null for any other script (run through npm as it is).
 */
function timedCommand(script, timingFile) {
    const m = /^node\s+--test(\s|$)/.exec(script || '');
    if (!m) { return null; }
    const flags = `--test-reporter=tap --test-reporter-destination=stdout --test-reporter=${TIMING_REPORTER} --test-reporter-destination=${timingFile}`;
    return `node --test ${flags}${script.slice(m[0].length - m[1].length)}`;
}

/** The timing file of a stage (`test:tools` → `out/test-timings/test_tools.jsonl`). */
function timingFileOf(stage) {
    return `${TIMINGS_DIR}/${stage.replace(/[^A-Za-z0-9_.-]/g, '_')}.jsonl`;
}

/**
 * The reporter's lines of one stage as test rows `{stage, file, test, nesting, durationMs, status}`; a line that is
 * no JSON (a stage cut off mid-line) is left out, a test without a duration has `durationMs: null`.
 */
function parseTimings(stage, text) {
    const rows = [];
    for (const line of String(text || '').split('\n')) {
        if (!line.trim()) { continue; }
        let e;
        try { e = JSON.parse(line); } catch { continue; }
        if (!e || typeof e !== 'object') { continue; }
        rows.push({
            stage,
            file: e.file || e.test || '(unknown)',
            test: e.test || '',
            nesting: Number(e.nesting) || 0,
            durationMs: typeof e.durationMs === 'number' ? e.durationMs : null,
            status: e.status || 'fail',
        });
    }
    return rows;
}

/**
 * Per stage and file: `{stage, file, durationMs, tests, status}` — the sum of its top-level tests' durations (null
 * when none has one: a file that crashed before reporting a time), its test count, and `fail` when any test failed.
 */
function fileTimings(rows) {
    const byKey = new Map();
    for (const r of rows) {
        const key = `${r.stage}\u0000${r.file}`;
        let f = byKey.get(key);
        if (!f) { f = { stage: r.stage, file: r.file, durationMs: null, tests: 0, status: 'pass' }; byKey.set(key, f); }
        if (r.nesting === 0 && r.durationMs !== null) { f.durationMs = (f.durationMs || 0) + r.durationMs; }
        if (r.status === 'fail') { f.status = 'fail'; }
        f.tests += 1;
    }
    return [...byKey.values()];
}

const seconds = (ms) => `${(ms / 1000).toFixed(1)} s`;

/** The timing part of the summary: the slowest files, and per stage its slowest file and its time outside the tests. */
function summarizeTimings(results, files, slowest = SLOWEST_FILES) {
    const timed = files.filter((f) => f.durationMs !== null);
    if (timed.length === 0) { return []; }
    const lines = ['', `Slowest ${Math.min(slowest, timed.length)} test files:`];
    const top = [...timed].sort((a, b) => b.durationMs - a.durationMs).slice(0, slowest);
    const stageWidth = Math.max(...top.map((f) => f.stage.length));
    for (const f of top) { lines.push(`  ${seconds(f.durationMs).padStart(8)}  ${f.stage.padEnd(stageWidth)}  ${f.file}${f.status === 'fail' ? '  (failed)' : ''}`); }
    lines.push('', 'Per stage (time in the tests, outside them — process start-up and loading —, slowest file):');
    const width = Math.max(...results.map((r) => r.stage.length));
    for (const r of results) {
        const own = files.filter((f) => f.stage === r.stage);
        if (own.length === 0) { continue; }
        const inTests = own.reduce((sum, f) => sum + (f.durationMs || 0), 0);
        // Files run side by side (`--test-concurrency` above 1) add up to more than the stage took: the time outside
        // the tests cannot be told then, and the stage says so instead of a misleading 0.
        const outside = inTests > r.ms ? 'outside not measurable (files ran in parallel)' : `outside ${seconds(r.ms - inTests)}`;
        const worst = own.filter((f) => f.durationMs !== null).sort((a, b) => b.durationMs - a.durationMs)[0];
        lines.push(`  ${r.stage.padEnd(width)}  ${own.length} files, tests ${seconds(inTests)}, ${outside}${worst ? `, slowest ${worst.file} ${seconds(worst.durationMs)}` : ''}`);
    }
    return lines;
}

/** One line per stage, then the verdict naming the failed stages; with `files`, the timings after the table. */
function summarize(results, files = []) {
    const width = Math.max(...results.map((r) => r.stage.length));
    const lines = ['', 'Test stages:'];
    for (const r of results) {
        const verdict = r.skipped ? 'SKIPPED' : r.code === 0 ? 'ok    ' : 'FAILED';
        const counts = r.counts ? `  ${r.counts.pass} passed, ${r.counts.fail} failed` : '';
        const secs = `${(r.ms / 1000).toFixed(1)} s`.padStart(8);
        lines.push(`  ${r.stage.padEnd(width)}  ${verdict}${secs}${counts}`);
    }
    lines.push(...summarizeTimings(results, files));
    const failed = results.filter((r) => r.code !== 0).map((r) => r.stage);
    lines.push(failed.length === 0
        ? `✔ all ${results.length} stages passed`
        : `✖ ${failed.length} of ${results.length} stages failed: ${failed.join(', ')}`);
    return `${lines.join('\n')}\n`;
}

/**
 * Run a stage, its output streamed through and kept for the counts: a `node --test` script with the timing
 * reporter added (timedCommand), anything else as `npm run <stage>`.
 */
function runStage(stage, script) {
    const timed = timedCommand(script, timingFileOf(stage));
    if (timed) {
        fs.mkdirSync(path.join(EXT_ROOT, TIMINGS_DIR), { recursive: true });
        const bin = path.join(EXT_ROOT, 'node_modules', '.bin');
        return spawnStreamed(timed, [], { shell: true, env: { ...process.env, ['PATH']: `${bin}${path.delimiter}${process.env.PATH || ''}` } });
    }
    return spawnStreamed(process.platform === 'win32' ? 'npm.cmd' : 'npm', ['run', '--silent', stage], { shell: process.platform === 'win32' });
}

/** The timings the stages wrote: `{tests, files}` read from out/test-timings/<stage>.jsonl. */
function readTimings(results) {
    const tests = [];
    for (const r of results) {
        let text;
        try { text = fs.readFileSync(path.join(EXT_ROOT, timingFileOf(r.stage)), 'utf8'); } catch { continue; }
        tests.push(...parseTimings(r.stage, text));
    }
    return { tests, files: fileTimings(tests) };
}

function spawnStreamed(command, args, options) {
    return new Promise((resolve, reject) => {
        const child = spawn(command, args, { cwd: EXT_ROOT, stdio: ['ignore', 'pipe', 'pipe'], ...options });
        let output = '';
        child.stdout.on('data', (d) => { output += d; process.stdout.write(d); });
        child.stderr.on('data', (d) => { output += d; process.stderr.write(d); });
        child.on('error', reject);
        child.on('close', (code) => resolve({ code: code === null ? 1 : code, output }));
    });
}

module.exports = { onDemand: ON_DEMAND, stagesOf, parseCounts, runStages, exitCode, summarize, timedCommand, timingFileOf, parseTimings, fileTimings, buildStages: BUILD_STAGES, slowestFiles: SLOWEST_FILES };

if (require.main === module) {
    const lock = require('./build-lock.cjs');
    const held = lock.acquire({ pid: process.pid, command: 'npm test' });
    if (!held.ok) {
        process.stderr.write(`${held.message}\n`);
        process.exitCode = 1;
    } else {
        if (held.how === 'took-over') { process.stdout.write(`${lock.tookOverMessage(held.previous)}\n`); }
        // The stages' own steps run under this lock.
        if (held.how !== 'nested') { process.env[lock.HOLDER_ENV] = String(process.pid); }
        const releaseLock = () => { if (held.how !== 'nested') { lock.release({ pid: process.pid }); } };
        process.on('exit', releaseLock);
        for (const sig of ['SIGINT', 'SIGTERM']) { process.on(sig, () => { releaseLock(); process.exit(130); }); }
        const pkg = JSON.parse(fs.readFileSync(path.join(EXT_ROOT, 'package.json'), 'utf8'));
        runStages(stagesOf(pkg.scripts), (stage) => {
            process.stdout.write(`\n▶▶ npm run ${stage}\n`);
            return runStage(stage, pkg.scripts[stage]);
        }).then((results) => {
            const timings = readTimings(results);
            if (timings.tests.length) {
                const record = { generatedAt: new Date().toISOString(), stages: results.map(({ stage, code, ms, skipped }) => ({ stage, code, ms, ...(skipped ? { skipped } : {}) })), files: timings.files, tests: timings.tests };
                try { fs.writeFileSync(path.join(EXT_ROOT, TIMINGS_FILE), `${JSON.stringify(record, null, 1)}\n`); } catch (err) { process.stderr.write(`✖ ${TIMINGS_FILE} not written: ${err.message}\n`); }
            }
            process.stdout.write(summarize(results, timings.files));
            if (timings.tests.length) { process.stdout.write(`Timings: ${TIMINGS_FILE}\n`); }
            process.exitCode = exitCode(results);
        });
    }
}
