#!/usr/bin/env node
/**
 * The tom build tools in the binaries layer, rebuilt when they are stale.
 *
 *   node scripts/stale-build-tools.cjs [--check] [--record <file>]
 *
 * For each build tool the VSIX bundles (binaries-layer.cjs BUILD_TOOLS:
 * buildkit, d4rtgen, reflectiongenerator, testkit, issuekit), on this host's
 * platform of the layer (tom_binaries/tom/<platform>/):
 *
 * - its build commit: from the layer binary's `--version`
 *   (`<version>+<build>.<commit>`, the versioner stamp);
 * - its source: the package whose buildkit.yaml declares it under
 *   `compiler: executables:` (every buildkit.yaml of tom_ai/), and that
 *   package's commits touching lib/, bin/ and pubspec.yaml — the versioner's
 *   own stamp file (*.versioner.dart, committed after each build) left out;
 * - stale (isStale) when the binary is missing, its build commit is not an
 *   ancestor of the package repository's HEAD, or a source commit came after
 *   it. A stale tool is rebuilt in its package with
 *   `buildkit --scan . --not-recursive :versioner --force :compiler --force` (`:pubget` first
 *   when the package has no package_config), TOM_BINARY_PATH set to the layer,
 *   so the binary and its step files land there. A package that opts out of
 *   being compiled by buildkit (`skip-compile-with-buildkit: true`, buildkit
 *   itself) gets the versioner from its source and `dart compile exe` to
 *   `<name>.new`, swapped in as the self-build of :skill-build-binaries does
 *   (the running one set aside as `<name>.old`). buildkit goes first, so the
 *   other tools are built by the current one.
 *
 * Each package's regenerated version.versioner.dart is committed in its
 * repository by path (held, and named, when it had changes before the
 * build). The summary names each tool: current, rebuilt (old → new version),
 * or failed with the tail of its build output; a failed build exits 1, and the
 * install stops, as a failed tom_bs build does. --record writes the rebuilt
 * tools ({platform, tools: [{name, project, version}]}) for `binaries-layer.cjs
 * publish`, which commits their binaries and step files with the others.
 * --check reports and rebuilds nothing.
 *
 * TOM_BINARIES_LAYER, TOM_BINARIES_HOST_PLATFORM as in binaries-layer.cjs;
 * TOM_BUILD_TOOLS_ROOT overrides the folder scanned for buildkit.yaml (default
 * <workspace>/tom_ai; tests).
 *
 * Exit codes: 0 every tool current or rebuilt, 1 a rebuild failed, 2 bad usage.
 */
'use strict';
/* eslint-disable @typescript-eslint/naming-convention -- environment variables keep their names */

const fs = require('fs');
const path = require('path');
const { spawnSync } = require('child_process');
const YAML = require('yaml');
const layerLib = require('./binaries-layer.cjs');

const EXT_ROOT = path.resolve(__dirname, '..');
const WORKSPACE_ROOT = path.resolve(EXT_ROOT, '..', '..', '..');
/** The record publish reads from bin/<platform>/ (binaries-layer.cjs REBUILT_TOOLS_RECORD). */
const RECORD_NAME = layerLib.REBUILT_TOOLS_RECORD;
/** Folders the buildkit.yaml scan never enters. */
const SKIP_DIRS = new Set(['node_modules', 'build', 'out', 'example', 'test', 'testlog', 'ztmp', 'doc']);
/** The source of a build tool: what its build commit is compared with. */
const SOURCE_PATHS = ['lib', 'bin', 'pubspec.yaml'];
/** The versioner's stamp, committed after each build: no source change. */
const VERSIONER_EXCLUDE = ':(exclude,glob)lib/**/*.versioner.dart';
const OUTPUT_TAIL = 20;

function sourcesRoot() {
    return process.env.TOM_BUILD_TOOLS_ROOT ? path.resolve(process.env.TOM_BUILD_TOOLS_ROOT) : path.join(WORKSPACE_ROOT, 'tom_ai');
}

function run(cmd, args, opts = {}) {
    const r = spawnSync(cmd, args, { encoding: 'utf8', maxBuffer: 64 << 20, ...opts });
    return { status: r.error ? -1 : r.status, out: `${r.stdout || ''}${r.stderr || ''}${r.error ? r.error.message : ''}` };
}

function gitOut(cwd, args) {
    const r = run('git', args, { cwd });
    return r.status === 0 ? r.out.trim() : null;
}

/**
 * The packages declaring the executables `names` under `compiler: executables:` in their buildkit.yaml, below
 * `root`: name → {dir, project (root-relative), selfBuilt (`skip-compile-with-buildkit`)}. A name two packages
 * declare keeps the first (sorted walk) and is named in `conflicts`.
 */
function findSources(root, names) {
    const found = {};
    const conflicts = [];
    const walk = (dir, depth) => {
        let entries;
        try { entries = fs.readdirSync(dir, { withFileTypes: true }); } catch { return; }
        if (entries.some((e) => e.isFile() && e.name === 'buildkit.yaml')) {
            readExecutables(dir).forEach((name) => {
                if (!names.includes(name)) { return; }
                if (found[name]) { conflicts.push(`${name}: ${found[name].project} and ${path.relative(root, dir)}`); return; }
                found[name] = { dir, project: path.relative(path.dirname(root), dir).split(path.sep).join('/'), selfBuilt: selfBuilt(dir) };
            });
        }
        if (depth >= 4) { return; }
        for (const e of entries.sort((a, b) => a.name.localeCompare(b.name))) {
            if (!e.isDirectory() || e.name.startsWith('.') || e.name.startsWith('zom_') || SKIP_DIRS.has(e.name)) { continue; }
            walk(path.join(dir, e.name), depth + 1);
        }
    };
    walk(root, 0);
    return { found, conflicts };
}

function readBuildkit(dir) {
    try { return YAML.parse(fs.readFileSync(path.join(dir, 'buildkit.yaml'), 'utf8')) || {}; } catch { return {}; }
}

function readExecutables(dir) {
    const compiler = readBuildkit(dir).compiler;
    const executables = compiler && compiler.executables;
    return executables && typeof executables === 'object' ? Object.keys(executables) : [];
}

function selfBuilt(dir) {
    const compiler = readBuildkit(dir).compiler;
    return Boolean(compiler && compiler['skip-compile-with-buildkit']);
}

/** `<version>+<build>.<commit>` from a binary's `--version` output, or null. */
function parseVersion(text) {
    const m = /(\d+\.\d+\.\d+[^\s+]*)\+(\d+)\.([0-9a-f]{7,40})\b/.exec(String(text || ''));
    return m ? { version: m[1], build: Number(m[2]), commit: m[3], label: `${m[1]}+${m[2]}.${m[3]}` } : null;
}

/** The build stamp of the binary at `file`: {exists, stamp (parseVersion) or null}. */
function binaryStamp(file) {
    if (!fs.existsSync(file)) { return { exists: false, stamp: null }; }
    const r = run(file, ['--version'], { timeout: 30000 });
    return { exists: true, stamp: r.status === 0 ? parseVersion(r.out) : null };
}

/**
 * The staleness rule. `facts`: {exists, commit (the build commit, or null), inHead (an ancestor of HEAD),
 * sourceAfter (the first source commit after it, or null)} → {stale, reason}.
 */
function isStale(facts) {
    if (!facts.exists) { return { stale: true, reason: 'missing from the binaries layer' }; }
    if (!facts.commit) { return { stale: true, reason: 'its --version names no build commit' }; }
    if (!facts.inHead) { return { stale: true, reason: `its build commit ${facts.commit} is not in the history of HEAD` }; }
    if (facts.sourceAfter) { return { stale: true, reason: `source commit ${facts.sourceAfter} came after its build commit ${facts.commit}` }; }
    return { stale: false, reason: `built from ${facts.commit}, no source commit since` };
}

/** The facts isStale reads, for the binary `file` built from the package in `pkgDir`. */
function staleFacts(file, pkgDir) {
    const { exists, stamp } = binaryStamp(file);
    const commit = stamp ? stamp.commit : null;
    if (!exists || !commit) { return { exists, stamp, commit, inHead: false, sourceAfter: null }; }
    const inHead = run('git', ['merge-base', '--is-ancestor', commit, 'HEAD'], { cwd: pkgDir }).status === 0;
    const sourceAfter = inHead
        ? gitOut(pkgDir, ['log', '-1', '--format=%h', `${commit}..HEAD`, '--', ...SOURCE_PATHS, VERSIONER_EXCLUDE]) || null
        : null;
    return { exists, stamp, commit, inHead, sourceAfter };
}

function tail(text, n = OUTPUT_TAIL) {
    return String(text || '').trimEnd().split('\n').slice(-n).join('\n');
}

/** The versioner's stamp files of a package (lib/**\/*.versioner.dart), package-relative. */
function versionerFiles(pkgDir) {
    const out = gitOut(pkgDir, ['ls-files', '--', ':(glob)lib/**/*.versioner.dart']);
    return out ? out.split('\n').filter(Boolean) : [];
}

function dirtyPaths(pkgDir, files) {
    if (files.length === 0) { return []; }
    const out = gitOut(pkgDir, ['diff', '--name-only', '--relative', 'HEAD', '--', ...files]) || '';
    return out.split('\n').filter(Boolean);
}

function packageConfigMissing(pkgDir) {
    return !fs.existsSync(path.join(pkgDir, '.dart_tool', 'package_config.json'));
}

/** The buildkit to build with: the layer's, else the one on PATH; null without one. */
function buildkitRunner(layerPlatformDir, platform) {
    const inLayer = path.join(layerPlatformDir, layerLib.exe(platform, 'buildkit'));
    if (fs.existsSync(inLayer)) { return inLayer; }
    return run(process.platform === 'win32' ? 'where' : 'which', ['buildkit']).status === 0 ? 'buildkit' : null;
}

/** Rebuild `name` from its package; {ok, output}. */
function rebuild(name, source, { layer, platform }) {
    const dir = source.dir;
    const platformDir = path.join(layer, platform);
    const env = { ...process.env, TOM_BINARY_PATH: layer };
    let output = '';
    const step = (cmd, args) => {
        const r = run(cmd, args, { cwd: dir, env });
        output += `$ ${[cmd, ...args].join(' ')}\n${r.out}`;
        return r.status === 0;
    };
    if (source.selfBuilt) {
        const target = path.join(platformDir, layerLib.exe(platform, name));
        const fresh = `${target}.new`;
        const aside = `${target}.old`;
        const ok = (!packageConfigMissing(dir) || step('dart', ['pub', 'get']))
            && step('dart', ['run', `bin/${name}.dart`, '--scan', '.', '--not-recursive', ':versioner'])
            && step('dart', ['compile', 'exe', `bin/${name}.dart`, '-o', fresh]);
        if (!ok) { fs.rmSync(fresh, { force: true }); return { ok: false, output }; }
        fs.rmSync(aside, { force: true });
        if (fs.existsSync(target)) { fs.renameSync(target, aside); }
        fs.renameSync(fresh, target);
        if (!platform.startsWith('win32')) { fs.chmodSync(target, 0o755); }
        return { ok: true, output };
    }
    const buildkit = buildkitRunner(platformDir, platform);
    if (!buildkit) { return { ok: false, output: 'No buildkit to build with: none in the binaries layer and none on PATH.' }; }
    // Why --force: the tool is stale by its commits, but buildkit's own input cache may still call the versioner and
    // compiler up to date (it answered "inputs unchanged" for testkit after a source commit) and write no binary.
    const commands = [...(packageConfigMissing(dir) ? [':pubget'] : []), ':versioner', '--force', ':compiler', '--force'];
    return { ok: step(buildkit, ['--scan', '.', '--not-recursive', ...commands]), output };
}

/** Commit the package's regenerated versioner stamps by path; the commit's short hash, or null. */
function commitVersioner(name, source, files, stamp) {
    const changed = dirtyPaths(source.dir, files);
    if (changed.length === 0) { return null; }
    const pkg = path.basename(source.dir);
    const message = `${pkg}: versioner after the ${name} build (${stamp ? stamp.commit : '?'})`;
    const r = run('git', ['commit', '--quiet', '--only', '-m', message, '--', ...changed], { cwd: source.dir });
    if (r.status !== 0) { throw new Error(`committing ${changed.join(', ')} in ${source.project} failed: ${tail(r.out, 3)}`); }
    return gitOut(source.dir, ['rev-parse', '--short', 'HEAD']);
}

/**
 * Check every build tool and rebuild the stale ones (not with `check`). Answers {code, results: [{name, project,
 * verdict (current | stale | rebuilt | failed | unknown), reason, from, to, output, versionerCommit, held}]}.
 */
function checkAndRebuild({ check = false, log = console.log } = {}) {
    const layer = layerLib.layerDir();
    const platform = layerLib.hostPlatform();
    const platformDir = path.join(layer, platform);
    const names = layerLib.BUILD_TOOLS;
    const { found, conflicts } = findSources(sourcesRoot(), names);
    for (const c of conflicts) { log(`  ⚠️  declared by two packages: ${c} (the first is used)`); }
    // buildkit first: the others are built by the current one.
    const ordered = [...names].sort((a, b) => (a === 'buildkit' ? -1 : b === 'buildkit' ? 1 : 0));
    const results = [];
    for (const name of ordered) {
        const source = found[name];
        if (!source) {
            results.push({ name, verdict: 'unknown', reason: 'no buildkit.yaml declares it under compiler: executables' });
            continue;
        }
        const file = path.join(platformDir, layerLib.exe(platform, name));
        const facts = staleFacts(file, source.dir);
        const verdict = isStale(facts);
        const from = facts.stamp ? facts.stamp.label : null;
        if (!verdict.stale) { results.push({ name, project: source.project, verdict: 'current', reason: verdict.reason, from }); continue; }
        if (check) { results.push({ name, project: source.project, verdict: 'stale', reason: verdict.reason, from }); continue; }
        log(`  🔨 ${name}: ${verdict.reason}; rebuilding in ${source.project}...`);
        const stampFiles = versionerFiles(source.dir);
        const held = dirtyPaths(source.dir, stampFiles);
        const built = rebuild(name, source, { layer, platform });
        const after = binaryStamp(file);
        if (!built.ok || !after.stamp || (from && after.stamp.label === from)) {
            const why = !built.ok ? 'the build failed' : !after.stamp ? 'the rebuilt binary names no build commit' : 'the build wrote no new binary';
            results.push({ name, project: source.project, verdict: 'failed', reason: why, from, output: tail(built.output) });
            break;
        }
        let versionerCommit = null;
        try {
            versionerCommit = held.length ? null : commitVersioner(name, source, stampFiles, after.stamp);
        } catch (e) {
            results.push({ name, project: source.project, verdict: 'failed', reason: e.message, from, to: after.stamp.label });
            break;
        }
        results.push({ name, project: source.project, verdict: 'rebuilt', reason: verdict.reason, from, to: after.stamp.label, versionerCommit, held });
    }
    return { code: results.some((r) => r.verdict === 'failed') ? 1 : 0, platform, results };
}

function printSummary({ results }, log = console.log) {
    log('  Build tools:');
    for (const r of results) {
        if (r.verdict === 'current') { log(`    ✔ ${r.name} ${r.from} — current`); }
        if (r.verdict === 'stale') { log(`    ⚠️  ${r.name} ${r.from || '(missing)'} — stale: ${r.reason}`); }
        if (r.verdict === 'unknown') { log(`    ⚠️  ${r.name} — not checked: ${r.reason}`); }
        if (r.verdict === 'rebuilt') {
            log(`    🔨 ${r.name} rebuilt: ${r.from || '(missing)'} → ${r.to} (${r.reason})`);
            if (r.versionerCommit) { log(`       versioner stamp committed in ${r.project}: ${r.versionerCommit}`); }
            if (r.held && r.held.length) { log(`       held (had changes before the build, not committed): ${r.held.join(', ')}`); }
        }
        if (r.verdict === 'failed') {
            log(`    ❌ ${r.name} failed${r.from ? ` (was ${r.from})` : ''}: ${r.reason}`);
            if (r.output) { log(r.output.split('\n').map((l) => `       ${l}`).join('\n')); }
        }
    }
}

/** Write the rebuilt tools for publish; removes a stale record when nothing was rebuilt. */
function writeRecord(file, { platform, results }) {
    const tools = results.filter((r) => r.verdict === 'rebuilt').map((r) => ({ name: r.name, project: r.project, version: r.to }));
    if (tools.length === 0) { fs.rmSync(file, { force: true }); return; }
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, `${JSON.stringify({ platform, tools }, null, 2)}\n`);
}

module.exports = { RECORD_NAME, isStale, staleFacts, parseVersion, findSources, checkAndRebuild, printSummary, writeRecord };

if (require.main === module) {
    const argv = process.argv.slice(2);
    const known = new Set(['--check', '--record']);
    const ri = argv.indexOf('--record');
    if (argv.some((a, i) => a.startsWith('--') && !known.has(a)) || (ri >= 0 && !argv[ri + 1])) {
        console.error('usage: stale-build-tools.cjs [--check] [--record <file>]');
        process.exitCode = 2;
    } else {
        const result = checkAndRebuild({ check: argv.includes('--check') });
        printSummary(result);
        if (ri >= 0) { writeRecord(path.resolve(argv[ri + 1]), result); }
        process.exitCode = result.code;
    }
}
