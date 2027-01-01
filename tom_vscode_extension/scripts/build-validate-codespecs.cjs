#!/usr/bin/env node
/**
 * Compile tom_specs_clitool's one binary, tomspecs (`bin/tomspecs.dart`), for
 * THIS host into the extension's bin/<platform>/, where the tools look for it.
 * Its commands are what the tools run:
 *
 *   - `:codespecs-validate` (the codespecs_derivation_contract.md §6 checks,
 *     plus the `--backlinks` index) — the CodeSpecs tools;
 *   - `:spec-*` (the TomSpecs process checks, doc/process_checks.md) — the
 *     tomAi_spec* process-check tools;
 *   - `:ir-map` (Phase 4's mapping of each generation unit from the IR) —
 *     tomAi_specCodeSpecsMap.
 *
 *   node scripts/build-validate-codespecs.cjs               (npm run codespecs:build)
 *   node scripts/build-validate-codespecs.cjs --from-head   (npm run codespecs:build -- --from-head)
 *
 * `dart compile exe` produces a standalone binary (the model is embedded):
 * the installed extension never runs `dart run` and never needs a Dart SDK. The SDK is needed here, at build time, exactly as it is for
 * the tom_bs bridge binary the install scripts compile beside it.
 *
 * The package lives in ai_build, two levels up from this extension's repo
 * (tom_ai/ai_build). TOM_SOM_AI_BUILD overrides that location, as for
 * `npm run som:pack`. ai_build is shared with other sessions, so uncommitted
 * edits in tom_specs_clitool are listed before the build: the binary is built
 * from the working tree.
 *
 * `--from-head` builds from ai_build's committed HEAD instead, as `npm run
 * som:pack -- --from-head` packs it: the clitool and every sibling its
 * pubspec_overrides.yaml resolves by path are exported with `git archive HEAD`
 * into <workspace>/ztmp/codespecs-build-head/ (the overrides resolve there as
 * in the checkout), compiled there, and the export is removed afterwards. Its
 * stamp names the checkout's HEAD with `dirty: false`: another session's
 * uncommitted clitool edit never reaches a released binary. This is the form a
 * release uses (buildkit's `release.bundled-copies` names it in its repack
 * command). `TOM_SOM_FROM_HEAD=1` in the environment does the same, so an
 * install that packs the committed SOM packages (`TOM_SOM_FROM_HEAD=1
 * ./compile_and_install.sh`) builds the binary from the same commit.
 *
 * Beside the binary it writes <name>.build.json, a hash of the source it was
 * built from; `npm run codespecs:check` and the CV-8 guard test
 * compare it with the source as it is now (codespecs-binary-stamp.cjs).
 *
 * The platform folder uses VS Code's naming (darwin-arm64, linux-x64,
 * win32-x64, …), the one src/utils/executableResolver.ts resolves against.
 *
 * The binary is compiled into a scratch folder first (out/codespecs-build/
 * <platform>/) and copied, with its stamp, into bin/<platform>/ only when it
 * built: a failing build (another session's uncommitted edit that does not
 * compile, say) leaves the binary and stamp there as they were, and says so
 * (vscimpb105). A successful build also deletes the clitool binaries tomspecs
 * replaced (RETIRED_CLITOOL_BINARIES) and their stamps from bin/<platform>/.
 * TOM_BINARIES_EXT_BIN names another bin folder (the install's staging folder).
 *
 * Exit codes: 0 built, 1 a step failed (the message names it).
 */
'use strict';

const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');
const { CLITOOL_BINARIES, binaryName, overridePaths, removeRetired, stampName, writeStamp } = require('./codespecs-binary-stamp.cjs');
const { findDart, notFoundMessage } = require('./find-dart.cjs');

const EXT_ROOT = path.resolve(__dirname, '..');
const AI_BUILD_CHECKOUT = process.env.TOM_SOM_AI_BUILD
    ? path.resolve(process.env.TOM_SOM_AI_BUILD)
    : path.resolve(EXT_ROOT, '..', '..', 'ai_build');
const CLITOOL = 'tom_specs_clitool';
const CLITOOL_DIR = path.join(AI_BUILD_CHECKOUT, CLITOOL);
/** Where `--from-head` exports ai_build's HEAD: the workspace's ztmp/ (gitignored). */
const HEAD_EXPORT_DIR = path.resolve(EXT_ROOT, '..', '..', '..', 'ztmp', 'codespecs-build-head');
const entry = (name) => path.join('bin', `${name}.dart`);

/** VS Code's platform naming for this host — getCurrentPlatform() in executableResolver.ts. */
function hostPlatform() {
    return `${process.platform}-${process.arch}`;
}

function run(cmd, args, cwd) {
    // `dart` is a .bat on Windows, which needs a shell to start; quoted, since
    // the found path may hold spaces.
    const shell = process.platform === 'win32';
    execFileSync(shell ? `"${cmd}"` : cmd, args, { cwd, stdio: 'inherit', shell });
}

function listDirtyEdits() {
    try {
        const out = execFileSync('git', ['status', '--porcelain', '--', '.'], { cwd: CLITOOL_DIR, encoding: 'utf8' });
        if (out.trim()) {
            console.warn('⚠️  tom_specs_clitool has uncommitted edits; the binary is built from the working tree:');
            console.warn(out.trimEnd().split('\n').map((l) => `    ${l}`).join('\n'));
        }
    } catch {
        // Not a git checkout (a source drop): nothing to compare against.
    }
}

/**
 * Export the clitool and the siblings its pubspec_overrides.yaml resolves by
 * path, as committed at ai_build's HEAD, into `target` (emptied first), with
 * ai_build's layout kept so the overrides resolve. Answers the commit exported.
 * Throws when ai_build is no git checkout of its own, or an override points
 * outside it (it could not be exported with it).
 */
function exportHead({ aiBuild = AI_BUILD_CHECKOUT, target = HEAD_EXPORT_DIR } = {}) {
    const git = (...args) => execFileSync('git', ['-C', aiBuild, ...args], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
    let top;
    try { top = git('rev-parse', '--show-toplevel'); } catch { top = null; }
    if (!top || fs.realpathSync(top) !== fs.realpathSync(aiBuild)) {
        throw new Error(`${aiBuild} is not a git checkout of its own: --from-head needs ai_build's repository`);
    }
    const head = git('rev-parse', 'HEAD');
    const extract = (paths) => {
        const archive = execFileSync('git', ['-C', aiBuild, 'archive', head, '--', ...paths], { maxBuffer: 1 << 30 });
        execFileSync('tar', ['-x', '-C', target], { input: archive });
    };
    fs.rmSync(target, { recursive: true, force: true });
    fs.mkdirSync(target, { recursive: true });
    // The clitool first: its committed pubspec_overrides.yaml names the siblings.
    extract([CLITOOL]);
    const siblings = overridePaths(path.join(target, CLITOOL)).map((rel) => {
        const sibling = path.relative(target, path.resolve(target, CLITOOL, rel));
        if (sibling.startsWith('..') || path.isAbsolute(sibling)) {
            throw new Error(`${CLITOOL}/pubspec_overrides.yaml resolves ${rel} outside ai_build: --from-head cannot export it`);
        }
        return sibling.split(path.sep).join('/');
    });
    if (siblings.length) { extract(siblings); }
    return { head, dir: target };
}

function main() {
    for (const name of CLITOOL_BINARIES) {
        if (!fs.existsSync(path.join(CLITOOL_DIR, entry(name)))) {
            console.error(`❌ ${path.join(CLITOOL_DIR, entry(name))} not found. Check out tom_ai/ai_build beside tom_ai/vscode, or set TOM_SOM_AI_BUILD.`);
            return 1;
        }
    }
    // The Dart SDK, also when `dart` is not on PATH (find-dart.cjs).
    const { found, looked, disabled } = findDart();
    if (!found) {
        console.error(`❌ ${notFoundMessage(looked, disabled)}`);
        return 1;
    }
    const dart = found.dart;
    if (found.via !== 'PATH') { console.log(`ℹ️  Dart SDK: ${dart} (${found.via})`); }
    const fromHead = process.argv.includes('--from-head') || process.env.TOM_SOM_FROM_HEAD === '1';
    if (!fromHead) {
        listDirtyEdits();
        return buildAll({ dart });
    }
    return buildFromHead({ dart });
}

/**
 * Build from ai_build's committed HEAD (`--from-head`): export it, build there,
 * stamp the checkout's HEAD with `dirty: false`, and remove the export.
 * `buildAll` options pass through (the tests stub resolve and compile).
 */
function buildFromHead({ aiBuild = AI_BUILD_CHECKOUT, target = HEAD_EXPORT_DIR, ...options } = {}) {
    let exported;
    try {
        exported = exportHead({ aiBuild, target });
    } catch (e) {
        console.error(`❌ Exporting ai_build's HEAD failed: ${e.message}`);
        fs.rmSync(target, { recursive: true, force: true });
        return 1;
    }
    console.log(`📦 Building tomspecs from ai_build's committed HEAD ${exported.head.slice(0, 12)} (exported to ${exported.dir}); uncommitted edits are left out`);
    try {
        return buildAll({ ...options, aiBuild: exported.dir, clitool: { head: exported.head, dirty: false, fromHead: true } });
    } finally {
        fs.rmSync(target, { recursive: true, force: true });
    }
}

/** What a failed build leaves: the binaries in bin/<platform>/ as they were. */
function keptMessage(outDir) {
    const kept = fs.existsSync(outDir) ? fs.readdirSync(outDir).filter((f) => !f.endsWith('.json')) : [];
    return kept.length
        ? `   ${path.relative(EXT_ROOT, outDir) || outDir} is unchanged: the previous binaries and stamps are kept (${kept.join(', ')}).`
        : `   ${path.relative(EXT_ROOT, outDir) || outDir} is unchanged (it holds no binaries).`;
}

/**
 * Compile every CLI into a scratch folder, then copy the binaries and their
 * stamps into `outDir` — all of them, or none. `aiBuild` is the source (the
 * checkout, or the export `--from-head` made), `clitool` the commit the stamp
 * names instead of the one read there. `compile(name, outFile)` and
 * `stampFor(name, dir)` are replaceable for the tests.
 */
function buildAll({
    dart,
    aiBuild = AI_BUILD_CHECKOUT,
    clitool,
    platform = hostPlatform(),
    outDir = path.join(process.env.TOM_BINARIES_EXT_BIN ? path.resolve(process.env.TOM_BINARIES_EXT_BIN) : path.join(EXT_ROOT, 'bin'), platform),
    scratch = path.join(EXT_ROOT, 'out', 'codespecs-build', platform),
    resolve = () => run(dart, ['pub', 'get'], path.join(aiBuild, CLITOOL)),
    compile = (name, outFile) => run(dart, ['compile', 'exe', entry(name), '-o', outFile], path.join(aiBuild, CLITOOL)),
    stampFor = (name, dir) => writeStamp({ extRoot: EXT_ROOT, aiBuild, platform, name, dir, clitool }),
} = {}) {
    try {
        console.log('📦 Resolving tom_specs_clitool dependencies...');
        resolve();
    } catch (e) {
        console.error(`❌ Resolving tom_specs_clitool's dependencies failed: ${e.message}`);
        console.error(keptMessage(outDir));
        return 1;
    }
    fs.rmSync(scratch, { recursive: true, force: true });
    fs.mkdirSync(scratch, { recursive: true });
    const built = [];
    for (const name of CLITOOL_BINARIES) {
        const file = binaryName(platform, name);
        const scratchFile = path.join(scratch, file);
        try {
            console.log(`📦 Compiling ${name} for ${platform} ...`);
            compile(name, scratchFile);
            if (!fs.existsSync(scratchFile)) { throw new Error(`${file} was not written`); }
        } catch (e) {
            console.error(`❌ Building ${name} failed: ${e.message}`);
            console.error(`   Nothing was copied: ${CLITOOL_BINARIES.length === 1 ? `${CLITOOL_BINARIES[0]} is taken over only when it builds` : `${CLITOOL_BINARIES.join(', ')} are taken over only when all of them build`}.`);
            console.error(keptMessage(outDir));
            fs.rmSync(scratch, { recursive: true, force: true });
            return 1;
        }
        if (process.platform !== 'win32') { fs.chmodSync(scratchFile, 0o755); }
        // What it was built from, for the freshness guard (codespecs-binary-stamp.cjs).
        const stamp = stampFor(name, scratch);
        built.push({ name, file, stamp });
    }
    // Every one built: take them over, each binary with its stamp.
    fs.mkdirSync(outDir, { recursive: true });
    for (const { name, file, stamp } of built) {
        fs.copyFileSync(path.join(scratch, file), path.join(outDir, file));
        if (process.platform !== 'win32') { fs.chmodSync(path.join(outDir, file), 0o755); }
        const stampFile = stampName(name);
        if (fs.existsSync(path.join(scratch, stampFile))) { fs.copyFileSync(path.join(scratch, stampFile), path.join(outDir, stampFile)); }
        console.log(`  ✔ ${path.relative(EXT_ROOT, path.join(outDir, file))} (source ${String(stamp.sourceHash).slice(0, 12)}, ${stamp.sourceFiles} files)`);
    }
    // The clitool binaries tomspecs replaced go, with their stamps.
    const removed = removeRetired(outDir, platform);
    if (removed.length) { console.log(`  ✖ removed the retired ${removed.join(', ')} from ${path.relative(EXT_ROOT, outDir) || outDir}`); }
    fs.rmSync(scratch, { recursive: true, force: true });
    // The scratch's parent (out/codespecs-build/) goes too once it is empty.
    try { fs.rmdirSync(path.dirname(scratch)); } catch { /* other platforms' scratch, or already gone */ }
    return 0;
}

module.exports = { buildAll, buildFromHead, exportHead, keptMessage };

if (require.main === module) {
    process.exitCode = main();
}
