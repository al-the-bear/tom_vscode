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
 * md_export is optional: without it the Export writes the .readable.md and
 * says that the HTML / PDF step is not available. It is built for this host
 * only; the VSIX of other platforms does not carry it yet.
 *
 * Exit codes: 0 built, 1 a step failed (the message names it).
 */
'use strict';
const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');
const { findDart, notFoundMessage } = require('./find-dart.cjs');

const EXT_ROOT = path.resolve(__dirname, '..');
const AI_BUILD = process.env.TOM_SOM_AI_BUILD ? path.resolve(process.env.TOM_SOM_AI_BUILD) : path.resolve(EXT_ROOT, '..', '..', 'ai_build');
const PACKAGE_DIR = path.join(AI_BUILD, 'tom_md_export');
const ENTRY = path.join('bin', 'md_export.dart');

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
    fs.mkdirSync(outDir, { recursive: true });
    fs.copyFileSync(path.join(scratch, file), path.join(outDir, file));
    if (process.platform !== 'win32') { fs.chmodSync(path.join(outDir, file), 0o755); }
    fs.rmSync(scratch, { recursive: true, force: true });
    try { fs.rmdirSync(path.dirname(scratch)); } catch { /* other platforms' scratch, or already gone */ }
    console.log(`  ✔ ${path.relative(EXT_ROOT, path.join(outDir, file))}`);
    return 0;
}

if (require.main === module) {
    process.exitCode = main();
}
