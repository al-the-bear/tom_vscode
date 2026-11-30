#!/usr/bin/env node
/**
 * Compile tom_md_export's binary, md_export (`bin/md_export.dart`), for THIS
 * host into the extension's bin/<platform>/, where the MD Browser's Export
 * (src/tools/readable-exchange.ts) looks for it: the HTML and PDF of a
 * readable rendition. Its HTML export renders with this extension's own MD
 * Browser (media/markdownBrowser/blocks.js and node_modules/marked, passed as
 * --md-browser); its PDF export runs Typst (the binaries layer, else typst on
 * PATH).
 *
 *   node scripts/build-md-export.cjs     (npm run mdexport:build)
 *
 * `dart compile exe` produces a standalone binary: the installed extension
 * never runs `dart run` and needs no Dart SDK; the SDK is needed here, at
 * build time, as for tomspecs (build-validate-codespecs.cjs). The package lives
 * in ai_build, two levels up from this extension's repo (tom_ai/ai_build);
 * TOM_SOM_AI_BUILD overrides that location. The binary is compiled into a
 * scratch folder first and copied into bin/<platform>/ only when it built, so
 * a failing build leaves the previous binary in place.
 *
 * Beside the binary it writes md_export.build.json: a sha256 over the source
 * it was built from (tom_md_export's lib/**\/*.dart, bin/*.dart and
 * pubspec.yaml; line endings normalised, so every host's checkout hashes
 * alike), tom_md_export's version and ai_build's HEAD. The
 * binaries layer carries it with the binary (scripts/binaries-layer.cjs
 * publish / bundle / report), so a VSIX built for another platform carries
 * that platform's md_export, and `report` says whether it is older than the
 * source here.
 *
 * md_export is optional: without it the Export writes the .readable.md and
 * says that the HTML / PDF step is not available.
 *
 * Exit codes: 0 built, 1 a step failed (the message names it).
 */
'use strict';
const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');
const { findDart, notFoundMessage } = require('./find-dart.cjs');

const crypto = require('crypto');

const EXT_ROOT = path.resolve(__dirname, '..');
/** The binary's stamp file, beside it in bin/<platform>/ and in the binaries layer. */
const MD_EXPORT_STAMP = 'md_export.build.json';
const AI_BUILD = process.env.TOM_SOM_AI_BUILD ? path.resolve(process.env.TOM_SOM_AI_BUILD) : path.resolve(EXT_ROOT, '..', '..', 'ai_build');
const PACKAGE_DIR = path.join(AI_BUILD, 'tom_md_export');
const ENTRY = path.join('bin', 'md_export.dart');

/** The files md_export is compiled from, relative to the package, sorted. */
function feedFiles(packageDir = PACKAGE_DIR) {
    const out = [];
    const walk = (rel) => {
        const abs = path.join(packageDir, rel);
        if (!fs.existsSync(abs)) { return; }
        for (const e of fs.readdirSync(abs, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name))) {
            const r = rel ? `${rel}/${e.name}` : e.name;
            if (e.isDirectory()) { walk(r); } else if (e.name.endsWith('.dart')) { out.push(r); }
        }
    };
    walk('lib');
    walk('bin');
    // Not pubspec.lock: tom_md_export does not track it, so each host's `pub get` writes its own.
    if (fs.existsSync(path.join(packageDir, 'pubspec.yaml'))) { out.push('pubspec.yaml'); }
    return out;
}

/** sha256 over md_export's source (line endings normalised) and the number of files. */
function sourceHash(packageDir = PACKAGE_DIR) {
    const files = feedFiles(packageDir);
    const hash = crypto.createHash('sha256');
    for (const rel of files) {
        hash.update(rel).update('\0').update(fs.readFileSync(path.join(packageDir, rel), 'utf8').replace(/\r\n/g, '\n')).update('\0');
    }
    return { hash: hash.digest('hex'), files: files.length };
}

/** ai_build's HEAD and whether tom_md_export is dirty; nulls outside a git checkout. */
function gitInfo(packageDir = PACKAGE_DIR) {
    try {
        const head = execFileSync('git', ['rev-parse', 'HEAD'], { cwd: packageDir, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim();
        const dirty = execFileSync('git', ['status', '--porcelain', '--', '.'], { cwd: packageDir, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim() !== '';
        return { head, dirty };
    } catch {
        return { head: null, dirty: null };
    }
}

/** The stamp of a binary built for `platform` from `packageDir`, written into `dir` (and answered). */
function writeStamp({ packageDir = PACKAGE_DIR, platform, dir, now = new Date() }) {
    const { hash, files } = sourceHash(packageDir);
    const version = (/^version:\s*(\S+)/m.exec(fs.readFileSync(path.join(packageDir, 'pubspec.yaml'), 'utf8')) || [])[1] || null;
    const stamp = {
        format: 'tom-md-export-build',
        formatVersion: 1,
        platform,
        builtAt: now.toISOString(),
        version,
        sourceHash: hash,
        sourceFiles: files,
        aiBuild: gitInfo(packageDir),
    };
    fs.writeFileSync(path.join(dir, MD_EXPORT_STAMP), `${JSON.stringify(stamp, null, 2)}\n`);
    return stamp;
}

function run(cmd, args, cwd) {
    const shell = process.platform === 'win32';
    execFileSync(shell ? `"${cmd}"` : cmd, args, { cwd, stdio: 'inherit', shell });
}

function main() {
    if (!fs.existsSync(path.join(PACKAGE_DIR, ENTRY))) {
        console.error(`❌ ${path.join(PACKAGE_DIR, ENTRY)} not found. Check out tom_ai/ai_build beside tom_ai/vscode, or set TOM_SOM_AI_BUILD.`);
        return 1;
    }
    const { found, looked, disabled } = findDart();
    if (!found) {
        console.error(`❌ ${notFoundMessage(looked, disabled)}`);
        return 1;
    }
    const platform = `${process.platform}-${process.arch}`;
    const file = process.platform === 'win32' ? 'md_export.exe' : 'md_export';
    const outDir = path.join(process.env.TOM_BINARIES_EXT_BIN ? path.resolve(process.env.TOM_BINARIES_EXT_BIN) : path.join(EXT_ROOT, 'bin'), platform);
    const scratch = path.join(EXT_ROOT, 'out', 'md-export-build', platform);
    try {
        console.log('📦 Resolving tom_md_export dependencies...');
        run(found.dart, ['pub', 'get'], PACKAGE_DIR);
        fs.rmSync(scratch, { recursive: true, force: true });
        fs.mkdirSync(scratch, { recursive: true });
        console.log(`📦 Compiling md_export for ${platform} ...`);
        run(found.dart, ['compile', 'exe', ENTRY, '-o', path.join(scratch, file)], PACKAGE_DIR);
        if (!fs.existsSync(path.join(scratch, file))) { throw new Error(`${file} was not written`); }
    } catch (e) {
        console.error(`❌ Building md_export failed: ${e.message}`);
        console.error(`   ${path.relative(EXT_ROOT, path.join(outDir, file))} is unchanged.`);
        fs.rmSync(scratch, { recursive: true, force: true });
        return 1;
    }
    const stamp = writeStamp({ platform, dir: scratch });
    fs.mkdirSync(outDir, { recursive: true });
    fs.copyFileSync(path.join(scratch, file), path.join(outDir, file));
    fs.copyFileSync(path.join(scratch, MD_EXPORT_STAMP), path.join(outDir, MD_EXPORT_STAMP));
    if (process.platform !== 'win32') { fs.chmodSync(path.join(outDir, file), 0o755); }
    fs.rmSync(scratch, { recursive: true, force: true });
    try { fs.rmdirSync(path.dirname(scratch)); } catch { /* other platforms' scratch, or already gone */ }
    console.log(`  ✔ ${path.relative(EXT_ROOT, path.join(outDir, file))} (tom_md_export ${stamp.version}, source ${stamp.sourceHash.slice(0, 12)})`);
    return 0;
}

module.exports = { MD_EXPORT_STAMP, PACKAGE_DIR, feedFiles, sourceHash, writeStamp };

if (require.main === module) {
    process.exitCode = main();
}
