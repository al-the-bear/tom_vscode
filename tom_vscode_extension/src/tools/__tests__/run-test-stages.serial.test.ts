/**
 * `npm test` runs every stage (scripts/run-test-stages.cjs, qrd3).
 *
 * The old chain (`a && b && c …`) stopped at the first failing stage, so a
 * failure in test:tools meant utils, managers, handlers and the audit never
 * ran — and the output gave no sign of it.
 *
 *   RS-1 the stages: compile and typecheck:media first, lint:media, every `test:*` script of package.json in its
 *        order, audit:tools last; the on-demand `test:timing-method` is no stage
 *   RS-2 a failing stage does not stop the run: every stage runs, the exit code is 1; all passing → 0; a failed
 *        compile skips the stages after it (reported SKIPPED)
 *   RS-3 node:test's summary lines give each stage's counts (the spec reporter's `ℹ` and the TAP reporter's `#`); a
 *        stage without them reports none
 *   RS-4 the summary lists every stage with its result and names the failed ones
 *   RS-5 `npm test` is the runner; no `pretest` runs the build a second time
 *   RS-6 (testtiming1) a `node --test` stage gets the timing reporter beside the console's TAP reporter, any other
 *        script none; each stage its own file under out/test-timings/
 *   RS-7 the reporter's lines become `{stage, file, durationMs}` rows: a file's time is the sum of its top-level
 *        tests', a file that crashed with no duration has null and counts as failed; a cut-off line is left out
 *   RS-8 the summary lists the N slowest files in descending order and each stage's time outside its tests and its
 *        slowest file (not measurable when its files ran side by side); without timings the summary is the same as before
 *   RS-9 the reporter itself writes one line per test with its file, name, nesting, duration and status
 *   RS-10 (testtiming6) every test:* script loads scripts/test-preload.cjs and none uses --test-force-exit (it
 *         dropped results: the process ended before its last ones reached the runner); with the preload, a file
 *         whose jsdom window holds a 20 s timer ends at once and reports all its tests
 *   RS-11 (testtiming11) test:tools and test:handlers run four files at a time and leave out the `*.serial.test.js`
 *         files, which test:tools-serial and test:handlers-serial (right after them) run one at a time: every compiled
 *         test file of the two folders is in exactly one of the two stages
 *   RS-12 (testflake1) every `node --test` stage has `--test-timeout=600000`, a limit per file: a file whose process
 *         never ends after its last test fails with "test timed out", named, within its limit, instead of holding the
 *         stage without end
 *
 * Runs in test:tools-serial, one file at a time (testtiming11): RS-10 bounds real time (a file must end long before its window's 20 s timer), which files running beside it would stretch.
 */

import test, { describe } from 'node:test';
import assert from 'node:assert/strict';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { spawnSync } from 'child_process';

const EXT_ROOT = path.resolve(__dirname, '..', '..', '..');
// eslint-disable-next-line @typescript-eslint/no-require-imports
const runner = require(path.join(EXT_ROOT, 'scripts', 'run-test-stages.cjs')) as {
    stagesOf(scripts: Record<string, string>): string[];
    runStages(stages: string[], run: (stage: string) => Promise<{ code: number; output: string }>): Promise<StageResult[]>;
    parseCounts(output: string): { tests: number; pass: number; fail: number } | null;
    summarize(results: StageResult[], files?: FileTiming[]): string;
    exitCode(results: StageResult[]): number;
    timedCommand(script: string, timingFile: string): string | null;
    timingFileOf(stage: string): string;
    parseTimings(stage: string, text: string): TestTiming[];
    fileTimings(rows: TestTiming[]): FileTiming[];
    slowestFiles: number;
    onDemand: string[];
};
interface StageResult { stage: string; code: number; ms: number; counts: { tests: number; pass: number; fail: number } | null; skipped?: string }
interface TestTiming { stage: string; file: string; test: string; nesting: number; durationMs: number | null; status: string }
interface FileTiming { stage: string; file: string; durationMs: number | null; tests: number; status: string }

const PKG = JSON.parse(fs.readFileSync(path.join(EXT_ROOT, 'package.json'), 'utf8')) as { scripts: Record<string, string> };

const NODE_TEST_TAIL = 'ℹ tests 12\nℹ suites 3\nℹ pass 11\nℹ fail 1\nℹ cancelled 0\nℹ skipped 0\n';

describe('run-test-stages', () => {
    test('RS-1: the stages come from package.json', () => {
        // A scripts block as package.json has it: names with colons, in the order written.
        const scripts = Object.fromEntries(['lint:media', 'test:b', 'compile', 'test:a', 'audit:tools', 'typecheck:media', 'watch'].map((name) => [name, 'x']));
        const stages = runner.stagesOf(scripts);
        assert.deepEqual(stages, ['compile', 'typecheck:media', 'lint:media', 'test:b', 'test:a', 'audit:tools']);
        assert.deepEqual(runner.stagesOf(Object.fromEntries([['test:a', 'x']])), ['test:a'], 'a missing build step is no stage');
        const real = runner.stagesOf(PKG.scripts);
        assert.deepEqual(real.slice(0, 3), ['compile', 'typecheck:media', 'lint:media']);
        assert.equal(real[real.length - 1], 'audit:tools');
        for (const name of Object.keys(PKG.scripts).filter((k) => k.startsWith('test:') && k !== 'test:timing-method')) {
            assert.ok(real.includes(name), `${name} is a stage`);
        }
        assert.ok(PKG.scripts['test:timing-method'], 'the timing method has its own script');
        assert.equal(real.includes('test:timing-method'), false, 'run on demand, not in every npm test');
        assert.deepEqual(runner.stagesOf(Object.fromEntries([['test:a', 'x'], ['test:timing-method', 'y']])), ['test:a']);
    });

    test('RS-2: a failure does not stop the run', async () => {
        const ran: string[] = [];
        const results = await runner.runStages(['a', 'b', 'c'], async (stage) => {
            ran.push(stage);
            return { code: stage === 'a' ? 1 : 0, output: '' };
        });
        assert.deepEqual(ran, ['a', 'b', 'c'], 'every stage ran after the first failed');
        assert.deepEqual(results.map((r) => r.code), [1, 0, 0]);
        assert.equal(runner.exitCode(results), 1);
        const ok = await runner.runStages(['a', 'b'], async () => ({ code: 0, output: '' }));
        assert.equal(runner.exitCode(ok), 0);
        const broken = await runner.runStages(['a', 'b'], async (s) => { if (s === 'a') { throw new Error('spawn failed'); } return { code: 0, output: '' }; });
        assert.deepEqual(broken.map((r) => r.code), [1, 0], 'a stage that cannot start counts as failed, and the run goes on');
        const ranAfter: string[] = [];
        const noBuild = await runner.runStages(['compile', 'typecheck:media', 'test:a'], async (stage) => { ranAfter.push(stage); return { code: stage === 'compile' ? 2 : 0, output: '' }; });
        assert.deepEqual(ranAfter, ['compile'], 'nothing runs against an out/ a failed compile wiped');
        assert.deepEqual(noBuild.map((r) => [r.code, r.skipped]), [[2, undefined], [1, 'compile'], [1, 'compile']]);
        assert.match(runner.summarize(noBuild), /test:a\s+SKIPPED/);
        const typecheckFailed = await runner.runStages(['typecheck:media', 'test:a'], async (stage) => ({ code: stage === 'typecheck:media' ? 1 : 0, output: '' }));
        assert.deepEqual(typecheckFailed.map((r) => r.code), [1, 0], 'only compile blocks');
    });

    test('RS-3: the counts', () => {
        assert.deepEqual(runner.parseCounts(`noise\n${NODE_TEST_TAIL}`), { tests: 12, pass: 11, fail: 1 });
        assert.deepEqual(runner.parseCounts('ok 1 - a\n1..1\n# tests 4\n# suites 0\n# pass 3\n# fail 1\n'), { tests: 4, pass: 3, fail: 1 }, 'TAP, what node:test streams into a pipe');
        assert.equal(runner.parseCounts('✖ 712 problems (0 errors, 712 warnings)'), null);
    });

    test('RS-4: the summary', async () => {
        const results = await runner.runStages(['lint:media', 'test:tools', 'test:utils'], async (stage) =>
            stage === 'test:tools' ? { code: 1, output: NODE_TEST_TAIL } : { code: 0, output: '' });
        const text = runner.summarize(results);
        for (const stage of ['lint:media', 'test:tools', 'test:utils']) { assert.match(text, new RegExp(stage)); }
        assert.match(text, /test:tools.*FAILED.*11 passed, 1 failed/);
        assert.match(text, /test:utils.*ok/);
        assert.match(text, /1 of 3 stages failed: test:tools/);
        assert.match(runner.summarize(results.filter((r) => r.code === 0)), /all 2 stages passed/);
    });

    test('RS-5: npm test is the runner', () => {
        assert.equal(PKG.scripts.test, 'node scripts/run-test-stages.cjs');
        assert.equal(PKG.scripts.pretest, undefined, 'compile and typecheck:media are stages, not a pretest');
    });

    test('RS-6: the timing reporter goes into every node --test stage', () => {
        const file = runner.timingFileOf('test:tools');
        assert.equal(file, 'out/test-timings/test_tools.jsonl');
        assert.equal(runner.timedCommand('node --test --test-concurrency=1 out/tools/__tests__/*.test.js', file),
            'node --test --test-reporter=tap --test-reporter-destination=stdout --test-reporter=./scripts/test-timing-reporter.cjs '
            + '--test-reporter-destination=out/test-timings/test_tools.jsonl --test-concurrency=1 out/tools/__tests__/*.test.js');
        assert.equal(runner.timedCommand('eslint media --ext js', file), null);
        assert.equal(runner.timedCommand('node scripts/audit-tool-coverage.cjs', file), null);
        for (const [name, script] of Object.entries(PKG.scripts).filter(([k]) => k.startsWith('test:') && !runner.onDemand.includes(k))) {
            assert.ok(runner.timedCommand(script, runner.timingFileOf(name)), `${name} is timed`);
        }
    });

    const LINES = [
        { file: 'out/a.test.js', test: 'A-1', nesting: 0, durationMs: 150, status: 'pass' },
        { file: 'out/a.test.js', test: 'suite', nesting: 0, durationMs: 250, status: 'fail' },
        { file: 'out/a.test.js', test: 'A-2', nesting: 1, durationMs: 240, status: 'fail' },
        { file: 'out/b.test.js', test: 'B-1', nesting: 0, durationMs: 4000, status: 'pass' },
        { file: 'out/crash.test.js', test: 'out/crash.test.js', nesting: 0, status: 'fail' },
    ].map((l) => JSON.stringify(l)).join('\n') + '\n{"file": "out/cut';

    test('RS-7: the reporter lines become file rows', () => {
        const rows = runner.parseTimings('test:x', LINES);
        assert.equal(rows.length, 5, 'the cut-off last line is left out');
        assert.deepEqual(rows[4], { stage: 'test:x', file: 'out/crash.test.js', test: 'out/crash.test.js', nesting: 0, durationMs: null, status: 'fail' });
        const files = runner.fileTimings(rows);
        assert.deepEqual(files, [
            { stage: 'test:x', file: 'out/a.test.js', durationMs: 400, tests: 3, status: 'fail' },
            { stage: 'test:x', file: 'out/b.test.js', durationMs: 4000, tests: 1, status: 'pass' },
            { stage: 'test:x', file: 'out/crash.test.js', durationMs: null, tests: 1, status: 'fail' },
        ]);
        assert.deepEqual(runner.parseTimings('test:x', ''), []);
    });

    test('RS-8: the slowest files and each stage\'s overhead', async () => {
        const results = await runner.runStages(['compile', 'test:x', 'test:y'], async () => ({ code: 0, output: '' }));
        results[1].ms = 10_000;
        results[2].ms = 30_000;
        const many = Array.from({ length: 25 }, (_, i) => JSON.stringify({ file: `out/y${i}.test.js`, test: 't', nesting: 0, durationMs: (i + 1) * 1000, status: 'pass' })).join('\n');
        const files = runner.fileTimings([...runner.parseTimings('test:x', LINES), ...runner.parseTimings('test:y', many)]);
        const text = runner.summarize(results, files);
        const listed = [...text.matchAll(/^\s+([\d.]+) s\s+(test:\S+)\s+(\S+)/gm)].map((m) => [Number(m[1]), m[2], m[3]]);
        assert.equal(listed.length, runner.slowestFiles);
        assert.deepEqual(listed[0], [25, 'test:y', 'out/y24.test.js']);
        assert.ok(listed.every((row, i) => i === 0 || (row[0] as number) <= (listed[i - 1][0] as number)), 'descending');
        assert.match(text, /test:x\s+3 files, tests 4\.4 s, outside 5\.6 s, slowest out\/b\.test\.js 4\.0 s/);
        assert.match(text, /test:y\s+25 files, tests 325\.0 s, outside not measurable \(files ran in parallel\), slowest out\/y24\.test\.js 25\.0 s/,
            'files run side by side: more test time than stage time, no outside time to tell');
        assert.doesNotMatch(text, /compile\s+\d+ files/, 'a stage without timings has no line');
        assert.equal(runner.summarize(results, []), runner.summarize(results), 'without timings, the summary as before');
        assert.doesNotMatch(runner.summarize(results), /Slowest|Per stage/);
    });

    test('RS-9: the reporter', async () => {
        // eslint-disable-next-line @typescript-eslint/no-require-imports
        const reporter = require(path.join(EXT_ROOT, 'scripts', 'test-timing-reporter.cjs')) as (source: AsyncIterable<unknown>) => AsyncIterable<string>;
        /* eslint-disable @typescript-eslint/naming-convention -- node:test's event fields */
        async function* events() {
            yield { type: 'test:start', data: { name: 'x', nesting: 0 } };
            yield { type: 'test:pass', data: { name: 'A-1', nesting: 1, file: path.join(EXT_ROOT, 'out', 'a.test.js'), details: { duration_ms: 12.5 } } };
            yield { type: 'test:pass', data: { name: 'S', nesting: 0, file: path.join(EXT_ROOT, 'out', 'a.test.js'), skip: true, details: { duration_ms: 0.1 } } };
            yield { type: 'test:fail', data: { name: 'out/crash.test.js', nesting: 0, details: {} } };
        }
        /* eslint-enable @typescript-eslint/naming-convention */
        const out: unknown[] = [];
        for await (const line of reporter(events())) { out.push(JSON.parse(line)); }
        assert.deepEqual(out, [
            { file: 'out/a.test.js', test: 'A-1', nesting: 1, durationMs: 12.5, status: 'pass' },
            { file: 'out/a.test.js', test: 'S', nesting: 0, durationMs: 0.1, status: 'skip' },
            { file: null, test: 'out/crash.test.js', nesting: 0, durationMs: null, status: 'fail' },
        ]);
    });

    test('RS-10: the preload closes jsdom windows; no force exit', () => {
        for (const [name, script] of Object.entries(PKG.scripts).filter(([k]) => k.startsWith('test:'))) {
            assert.match(script, / --require \.\/scripts\/test-preload\.cjs /, `${name} loads the preload`);
            assert.doesNotMatch(script, /--test-force-exit/, `${name}: --test-force-exit drops results`);
        }
        const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'rs10-'));
        try {
            const file = path.join(dir, 'held.test.js');
            fs.writeFileSync(file, [
                "const { test } = require('node:test');",
                "const { JSDOM } = require('jsdom');",
                "test('one', () => { const w = new JSDOM('<p>x</p>', { runScripts: 'outside-only' }).window; w.eval('setTimeout(() => {}, 20000)'); });",
                "test('two', () => {});",
            ].join('\n'));
            const started = Date.now();
            // A runner of its own, not a child of this one: without the context this process runs in.
            const env: NodeJS.ProcessEnv = { ...process.env };
            delete env.NODE_TEST_CONTEXT;
            env['NODE_PATH'] = path.join(EXT_ROOT, 'node_modules');
            const r = spawnSync(process.execPath, ['--test', '--require', path.join(EXT_ROOT, 'scripts', 'test-preload.cjs'), file],
                { encoding: 'utf8', env, timeout: 60_000 });
            assert.equal(r.status, 0, r.stdout + r.stderr);
            assert.match(r.stdout, /^# tests 2$/m, 'both tests reported');
            assert.ok(Date.now() - started < 15_000, `ended without waiting for the window's 20 s timer (${Date.now() - started} ms)`);
        } finally {
            fs.rmSync(dir, { recursive: true, force: true });
        }
    });

    test('RS-11: tools and handlers run four files at a time, their *.serial files one at a time', () => {
        // fs.globSync is Node 22's, as `node --test` reads the patterns; the @types/node this build has predates it.
        const globSync = (fs as unknown as { globSync(pattern: string, options: { cwd: string }): string[] }).globSync;
        const stages = runner.stagesOf(PKG.scripts);
        for (const dir of ['tools', 'handlers']) {
            const main = PKG.scripts[`test:${dir}`];
            const serial = PKG.scripts[`test:${dir}-serial`];
            assert.match(main, / --test-concurrency=4 /, `test:${dir}`);
            assert.ok(main.endsWith(` "out/${dir}/__tests__/!(*.serial).test.js"`), main);
            assert.match(serial, / --test-concurrency=1 /, `test:${dir}-serial`);
            assert.ok(serial.endsWith(` "out/${dir}/__tests__/*.serial.test.js"`), serial);
            assert.equal(stages.indexOf(`test:${dir}-serial`), stages.indexOf(`test:${dir}`) + 1, 'the serial stage right after its stage');
            const inMain = new Set(globSync(`out/${dir}/__tests__/!(*.serial).test.js`, { cwd: EXT_ROOT }));
            const inSerial = new Set(globSync(`out/${dir}/__tests__/*.serial.test.js`, { cwd: EXT_ROOT }));
            assert.ok(inSerial.size > 0 && inMain.size > inSerial.size, `${dir}: ${inMain.size} files at four, ${inSerial.size} at one`);
            for (const file of globSync(`out/${dir}/__tests__/*.test.js`, { cwd: EXT_ROOT })) {
                assert.equal(Number(inMain.has(file)) + Number(inSerial.has(file)), 1, `${file} runs in exactly one stage`);
            }
        }
    });

    test('RS-12: a file whose process never ends fails within its limit', () => {
        const stages = runner.stagesOf(PKG.scripts).filter((n: string) => /^node --test /.test(PKG.scripts[n] ?? ''));
        assert.ok(stages.length >= 7, stages.join(', '));
        for (const name of stages) { assert.match(PKG.scripts[name], / --test-timeout=600000 /, `${name} has the per-file limit`); }
        const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'rs12-'));
        try {
            const file = path.join(dir, 'never-ends.test.js');
            fs.writeFileSync(file, [
                "const { test } = require('node:test');",
                "test('passes, then leaves a handle that keeps the process alive', () => { setInterval(() => {}, 1000); });",
            ].join('\n'));
            const env: NodeJS.ProcessEnv = { ...process.env };
            delete env.NODE_TEST_CONTEXT;
            const started = Date.now();
            const r = spawnSync(process.execPath, ['--test', '--test-timeout=1500', file], { encoding: 'utf8', env, timeout: 60_000 });
            assert.notEqual(r.status, 0, 'the stage fails');
            assert.match(r.stdout, /test timed out after 1500ms/);
            assert.match(r.stdout, /never-ends\.test\.js/, 'the file is named');
            assert.ok(Date.now() - started < 20_000, `ended at its limit (${Date.now() - started} ms)`);
        } finally {
            fs.rmSync(dir, { recursive: true, force: true });
        }
    });
});
