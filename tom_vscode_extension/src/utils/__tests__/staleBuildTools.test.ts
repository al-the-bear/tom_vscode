/**
 * The tom build tools rebuilt when stale (scripts/stale-build-tools.cjs, called by install_extension.sh / .ps1 in a
 * from-source build): run for real against throw-away git repositories — a code repository with one package per
 * tool (buildkit.yaml `compiler: executables:`), a binaries layer whose binaries are stubs printing their
 * versioner stamp, and a stub buildkit that "compiles" by writing a new stub.
 *
 *   ST-1 the staleness rule: missing, no build commit, a build commit not in HEAD's history, a source commit after
 *        it — stale; else current
 *   ST-2 the rule on fixtures: a current binary (the versioner commit after its build does not count), one older
 *        than its source, one missing, one whose build commit is on a branch HEAD does not contain; a tool no
 *        buildkit.yaml declares is named, not checked; --check rebuilds nothing
 *   ST-3 a rebuild: the stale tools rebuilt with buildkit `:versioner --force :compiler --force` (its input cache
 *        cannot skip a build the commits call for; TOM_BINARY_PATH the layer),
 *        reported old → new, each package's versioner stamp committed by path; the record names them, and publish
 *        commits their binaries, buildkit.json and step records into the layer (and consumes the record)
 *   ST-4 a failed build: reported with its output's tail, exit 1, the tools after it not built; a versioner stamp
 *        with changes before the build is held, not committed
 *   ST-5 the install scripts: the check runs in the from-source branch before tom_bs is built, a failure stops the
 *        install, no Dart skips it with one line, the record is removed before bin.staging/ becomes bin/
 */

import test, { describe } from 'node:test';
import assert from 'node:assert/strict';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { execFileSync } from 'child_process';

const EXT = path.resolve(__dirname, '..', '..', '..');
// eslint-disable-next-line @typescript-eslint/no-require-imports
const stale = require(path.join(EXT, 'scripts', 'stale-build-tools.cjs'));
// eslint-disable-next-line @typescript-eslint/no-require-imports
const layerLib = require(path.join(EXT, 'scripts', 'binaries-layer.cjs'));

const PLATFORM = 'linux-x64';
const unix = process.platform !== 'win32';

function git(cwd: string, ...args: string[]): string {
    return execFileSync('git', args, { cwd, encoding: 'utf8' }).trim();
}

function initRepo(dir: string): void {
    fs.mkdirSync(dir, { recursive: true });
    git(dir, 'init', '-q', '-b', 'main');
    git(dir, 'config', 'user.name', 'test');
    git(dir, 'config', 'user.email', 'test@example.invalid');
    git(dir, 'config', 'commit.gpgsign', 'false');
}

function write(file: string, text: string, mode?: number): void {
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, text);
    if (mode) { fs.chmodSync(file, mode); }
}

/** A stub binary printing `<label> <version>+<build>.<commit>` for --version. */
function stub(file: string, label: string, version: string, build: number, commit: string): void {
    write(file, `#!/bin/sh\necho "${label} ${version}+${build}.${commit} (stub)"\n`, 0o755);
}

/** A stub buildkit: --version prints its own stamp; anything else "compiles" the package in its cwd. */
function stubBuildkit(file: string, commit: string): void {
    write(file, [
        '#!/bin/sh',
        `if [ "$1" = "--version" ]; then echo "BuildKit 1.0.0+1.${commit} (stub)"; exit 0; fi`,
        'name=$(basename "$PWD" | sed "s/^pkg_//")',
        'echo "buildkit $* in $name"',
        'if [ -f FAIL ]; then echo "compile error in $name"; exit 1; fi',
        // As the real buildkit: without --force its input cache may call both steps up to date and write nothing.
        'case " $* " in *":versioner --force :compiler --force"*) ;; *) echo ":compiler up to date (inputs unchanged; --force runs it)"; exit 0;; esac',
        'c=$(git rev-parse --short HEAD)',
        'printf "// stamp\\nconst gitCommit = \'%s\'; // $(date +%s%N)\\n" "$c" > lib/src/version.versioner.dart',
        'out="$TOM_BINARY_PATH/$TOM_BINARIES_HOST_PLATFORM"',
        'printf \'#!/bin/sh\\necho "%s 1.0.1+9.%s (stub)"\\n\' "$name" "$c" > "$out/$name"',
        'chmod +x "$out/$name"',
        'echo "{\\"builtAt\\": \\"now\\"}" > "$out/$name.buildkit.json"',
        'mkdir -p "$out/.buildkit/steps/tom_ai"',
        'echo "{\\"step\\": \\"$name\\"}" > "$out/.buildkit/steps/tom_ai/pkg_$name.json"',
        '',
    ].join('\n'), 0o755);
}

interface World { root: string; code: string; layerRepo: string; layer: string; dir: string; head: () => string; restore: () => void }

/** The code repository (tom_ai/) with a package per tool and the layer (a git repository holding tom/). */
function world(tools: string[]): World {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'stale-tools-'));
    const code = path.join(root, 'tom_ai');
    initRepo(code);
    for (const name of tools) {
        const pkg = path.join(code, `pkg_${name}`);
        write(path.join(pkg, 'buildkit.yaml'), `compiler:\n  executables:\n    ${name}: {release: true}\n`);
        write(path.join(pkg, 'pubspec.yaml'), `name: pkg_${name}\n`);
        write(path.join(pkg, 'bin', `${name}.dart`), 'void main() {}\n');
        write(path.join(pkg, 'lib', 'src', 'version.versioner.dart'), '// stamp\n');
        write(path.join(pkg, 'lib', `${name}.dart`), '// v1\n');
    }
    git(code, 'add', '-A');
    git(code, 'commit', '-q', '-m', 'packages');
    const layerRepo = path.join(root, 'tom_binaries');
    initRepo(layerRepo);
    const layer = path.join(layerRepo, 'tom');
    const dir = path.join(layer, PLATFORM);
    write(path.join(layerRepo, 'README.md'), 'layer\n');
    git(layerRepo, 'add', '-A');
    git(layerRepo, 'commit', '-q', '-m', 'layer');
    fs.mkdirSync(dir, { recursive: true });
    const keys = ['TOM_BINARIES_LAYER', 'TOM_BINARIES_HOST_PLATFORM', 'TOM_BUILD_TOOLS_ROOT', 'TOM_BINARIES_EXT_BIN'];
    const saved = keys.map((k) => process.env[k]);
    process.env.TOM_BINARIES_LAYER = layer;
    process.env.TOM_BINARIES_HOST_PLATFORM = PLATFORM;
    process.env.TOM_BUILD_TOOLS_ROOT = code;
    process.env.TOM_BINARIES_EXT_BIN = path.join(root, 'ext-bin');
    const restore = (): void => {
        keys.forEach((k, i) => { if (saved[i] === undefined) { delete process.env[k]; } else { process.env[k] = saved[i]; } });
        fs.rmSync(root, { recursive: true, force: true });
    };
    return { root, code, layerRepo, layer, dir, head: () => git(code, 'rev-parse', '--short', 'HEAD'), restore };
}

/** Commit `file` (code-relative) with `text`. */
function commit(w: World, file: string, text: string, message: string): string {
    write(path.join(w.code, file), text);
    git(w.code, 'add', '--', file);
    git(w.code, 'commit', '-q', '-m', message, '--', file);
    return w.head();
}

const byName = (results: Array<{ name: string }>): Record<string, any> => Object.fromEntries(results.map((r) => [r.name, r]));
const quiet = (): void => undefined;

describe('the tom build tools rebuilt when stale (stale-build-tools.cjs)', () => {
    test('ST-1: the staleness rule', () => {
        assert.deepEqual(stale.isStale({ exists: false }), { stale: true, reason: 'missing from the binaries layer' });
        assert.equal(stale.isStale({ exists: true, commit: null }).stale, true);
        assert.match(stale.isStale({ exists: true, commit: 'abc1234', inHead: false }).reason, /abc1234 is not in the history of HEAD/);
        assert.match(stale.isStale({ exists: true, commit: 'abc1234', inHead: true, sourceAfter: 'def5678' }).reason, /source commit def5678 came after its build commit abc1234/);
        assert.deepEqual(stale.isStale({ exists: true, commit: 'abc1234', inHead: true, sourceAfter: null }), { stale: false, reason: 'built from abc1234, no source commit since' });
        assert.deepEqual(stale.parseVersion('Tom IssueKit 3.3.0+124.c6c224e (2026-12-18T17:08:27Z) [Dart 3.13.7]'), { version: '3.3.0', build: 124, commit: 'c6c224e', label: '3.3.0+124.c6c224e' });
        assert.equal(stale.parseVersion('no stamp here'), null);
    });

    test('ST-2: the rule on fixtures; --check rebuilds nothing', { skip: !unix }, () => {
        const w = world(['buildkit', 'testkit', 'issuekit', 'd4rtgen']);
        try {
            const built = w.head();
            // A commit on a branch HEAD does not contain.
            git(w.code, 'checkout', '-q', '-b', 'side');
            const side = commit(w, 'pkg_d4rtgen/lib/d4rtgen.dart', '// side\n', 'side');
            git(w.code, 'checkout', '-q', 'main');
            stubBuildkit(path.join(w.dir, 'buildkit'), built);
            stub(path.join(w.dir, 'testkit'), 'Tom TestKit', '1.0.0', 3, built);
            stub(path.join(w.dir, 'd4rtgen'), 'D4rt', '1.0.0', 3, side);
            // The versioner commit after the builds does not count; a real source change of testkit does.
            commit(w, 'pkg_buildkit/lib/src/version.versioner.dart', '// stamp 2\n', 'versioner after the build');
            const source = commit(w, 'pkg_testkit/lib/testkit.dart', '// v2\n', 'testkit: a change');
            const r = stale.checkAndRebuild({ check: true, log: quiet });
            const v = byName(r.results);
            assert.equal(r.code, 0);
            assert.equal(v.buildkit.verdict, 'current', v.buildkit.reason);
            assert.equal(v.testkit.verdict, 'stale');
            assert.match(v.testkit.reason, new RegExp(`source commit ${source} came after its build commit ${built}`));
            assert.equal(v.issuekit.verdict, 'stale');
            assert.equal(v.issuekit.reason, 'missing from the binaries layer');
            assert.equal(v.d4rtgen.verdict, 'stale');
            assert.match(v.d4rtgen.reason, new RegExp(`${side} is not in the history of HEAD`));
            assert.equal(v.reflectiongenerator.verdict, 'unknown');
            assert.equal(r.results[0].name, 'buildkit', 'buildkit first');
            assert.equal(fs.existsSync(path.join(w.dir, 'issuekit')), false, 'nothing built');
        } finally { w.restore(); }
    });

    test('ST-3: a rebuild, its versioner commits and the layer commit', { skip: !unix }, () => {
        const w = world(['buildkit', 'testkit', 'issuekit']);
        try {
            const built = w.head();
            stubBuildkit(path.join(w.dir, 'buildkit'), built);
            stub(path.join(w.dir, 'testkit'), 'Tom TestKit', '1.0.0', 3, built);
            git(w.layerRepo, 'add', '-A');
            git(w.layerRepo, 'commit', '-q', '-m', 'tools');
            commit(w, 'pkg_testkit/lib/testkit.dart', '// v2\n', 'testkit: a change');
            const r = stale.checkAndRebuild({ log: quiet });
            const v = byName(r.results);
            assert.equal(r.code, 0, JSON.stringify(r.results));
            assert.equal(v.buildkit.verdict, 'current');
            assert.equal(v.testkit.verdict, 'rebuilt');
            assert.equal(v.testkit.from, `1.0.0+3.${built}`);
            assert.match(v.testkit.to, /^1\.0\.1\+9\.[0-9a-f]{7}$/);
            assert.equal(v.issuekit.verdict, 'rebuilt');
            assert.equal(v.issuekit.from, null);
            // Each package's versioner stamp committed by path, nothing else.
            assert.equal(git(w.code, 'status', '--porcelain'), '');
            assert.match(git(w.code, 'log', '-1', '--format=%s', '--', 'pkg_testkit/lib/src/version.versioner.dart'), /^pkg_testkit: versioner after the testkit build \(/);
            assert.ok(v.testkit.versionerCommit);
            const lines: string[] = [];
            stale.printSummary(r, (l: string) => lines.push(l));
            assert.ok(lines.some((l) => /✔ buildkit 1\.0\.0\+1\./.test(l)));
            assert.ok(lines.some((l) => new RegExp(`🔨 testkit rebuilt: 1\\.0\\.0\\+3\\.${built} → 1\\.0\\.1\\+9\\.`).test(l)));
            // The record, and publish commits the rebuilt tools' files into the layer.
            const record = path.join(process.env.TOM_BINARIES_EXT_BIN as string, PLATFORM, layerLib.REBUILT_TOOLS_RECORD);
            stale.writeRecord(record, r);
            assert.deepEqual(JSON.parse(fs.readFileSync(record, 'utf8')).tools.map((t: any) => t.name), ['testkit', 'issuekit']);
            const log = console.log; console.log = quiet;
            let code: number;
            try { code = layerLib.publish({ push: false }); } finally { console.log = log; }
            assert.equal(code, 0);
            assert.equal(fs.existsSync(record), false, 'the record is consumed');
            const files = git(w.layerRepo, 'show', '--name-only', '--format=', 'HEAD').split('\n').sort();
            assert.deepEqual(files, [
                `tom/${PLATFORM}/.buildkit/steps/tom_ai/pkg_issuekit.json`,
                `tom/${PLATFORM}/.buildkit/steps/tom_ai/pkg_testkit.json`,
                `tom/${PLATFORM}/issuekit`, `tom/${PLATFORM}/issuekit.buildkit.json`,
                `tom/${PLATFORM}/testkit`, `tom/${PLATFORM}/testkit.buildkit.json`,
            ]);
            assert.match(git(w.layerRepo, 'log', '-1', '--format=%s'), /^testkit 1\.0\.1\+9\.[0-9a-f]{7} \(rebuilt\), issuekit 1\.0\.1\+9\.[0-9a-f]{7} \(rebuilt\) for linux-x64$/);
            // Nothing stale any more.
            assert.ok(stale.checkAndRebuild({ check: true, log: quiet }).results.filter((x: any) => x.name !== 'reflectiongenerator' && x.name !== 'd4rtgen').every((x: any) => x.verdict === 'current'));
        } finally { w.restore(); }
    });

    test('ST-4: a failed build stops; a stamp changed before the build is held', { skip: !unix }, () => {
        const w = world(['buildkit', 'd4rtgen', 'testkit']);
        try {
            const built = w.head();
            stubBuildkit(path.join(w.dir, 'buildkit'), built);
            write(path.join(w.code, 'pkg_d4rtgen', 'lib', 'src', 'version.versioner.dart'), '// someone else\n');
            write(path.join(w.code, 'pkg_testkit', 'FAIL'), '');
            const r = stale.checkAndRebuild({ log: quiet });
            const v = byName(r.results);
            assert.equal(r.code, 1);
            assert.equal(v.d4rtgen.verdict, 'rebuilt');
            assert.deepEqual(v.d4rtgen.held, ['lib/src/version.versioner.dart']);
            assert.equal(v.d4rtgen.versionerCommit, null);
            assert.equal(v.testkit.verdict, 'failed');
            assert.match(v.testkit.output, /compile error in testkit/);
            assert.equal(v.issuekit, undefined, 'the tools after a failed build are not built');
            const lines: string[] = [];
            stale.printSummary(r, (l: string) => lines.push(l));
            assert.ok(lines.some((l) => /❌ testkit failed: the build failed/.test(l)));
            assert.ok(lines.some((l) => /held \(had changes before the build, not committed\)/.test(l)));
        } finally { w.restore(); }
    });

    test('ST-5: the install scripts run the check', () => {
        const sh = fs.readFileSync(path.join(EXT, 'install_extension.sh'), 'utf8');
        const check = sh.indexOf('node scripts/stale-build-tools.cjs --record "$BIN_STAGE/$TOOLS_PLAT/build-tools.rebuilt.json"');
        assert.ok(check > sh.indexOf('elif [ "$FROM_SOURCE" = "1" ]; then'), 'in the from-source branch');
        assert.ok(check < sh.indexOf('dart compile exe "bin/${BIN}.dart"'), 'before tom_bs is built');
        assert.match(sh.slice(check, check + 300), /\|\| \{\n\s+echo "❌ Error: rebuilding a stale build tool failed \(see above\)"\n\s+exit 1/);
        assert.match(sh, /No Dart \(\$TOM_NO_DART_REASON\): the build tools' staleness check is skipped\./);
        assert.ok(sh.indexOf('rm -f "$BIN_STAGE"/*/build-tools.rebuilt.json') < sh.indexOf('mv "$BIN_STAGE" "$SCRIPT_DIR/bin"'));
        assert.ok(sh.indexOf('rm -f "$BIN_STAGE"/*/build-tools.rebuilt.json') > sh.indexOf('node scripts/binaries-layer.cjs publish'));
        const ps = fs.readFileSync(path.join(EXT, 'install_extension.ps1'), 'utf8');
        const pcheck = ps.indexOf('node scripts/stale-build-tools.cjs --record');
        assert.ok(pcheck > ps.indexOf('} elseif ($FromSource) {') && pcheck < ps.indexOf("$GenDir = Join-Path $WorkspaceRoot 'tom_ai/d4rt/tom_d4rt_generator'"));
        assert.match(ps, /if \(\$ToolsStatus -ne 0\) \{ Write-Error "Rebuilding a stale build tool failed \(see above\)"; exit 1 \}/);
        assert.match(ps, /No Dart \(\$env:TOM_NO_DART_REASON\): the build tools' staleness check is skipped\./);
        assert.ok(ps.indexOf("-Filter 'build-tools.rebuilt.json'") > ps.indexOf('node scripts/binaries-layer.cjs publish'));
    });
});
