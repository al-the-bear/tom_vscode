#!/usr/bin/env node
/**
 * The extension's Dart-built binaries in the binaries layer (tom_binaries).
 *
 *   node scripts/binaries-layer.cjs publish [--no-push]
 *   node scripts/binaries-layer.cjs bundle [--platforms a,b,...]
 *   node scripts/binaries-layer.cjs require [--platforms a,b,...]
 *   node scripts/binaries-layer.cjs tools [--platforms a,b,...]
 *   node scripts/binaries-layer.cjs report [--platforms a,b,...]
 *   node scripts/binaries-layer.cjs unpushed
 *   node scripts/binaries-layer.cjs sync [--platforms a,b,...]
 *   node scripts/binaries-layer.cjs typst <version> [--no-push]
 *
 * The extension carries three binaries per platform, built with the Dart SDK:
 * tom_bs (the DartScript bridge), tom_specs_clitool's tomspecs (the
 * TomSpecs process checks, CodeSpecs validation and mapping) — the clitool
 * binary of codespecs-binary-stamp.cjs (CLITOOL_BINARIES) — and, optional,
 * tom_md_export's md_export (the MD Browser's HTML and PDF export,
 * build-md-export.cjs, with its md_export.build.json). The clitool
 * binaries tomspecs replaced (RETIRED_CLITOOL_BINARIES there) are deleted,
 * with their stamps: by publish from the layer's folder of this platform (the
 * deletion committed with the build), by bundle from each bin/<platform>/ it
 * fills. A Dart binary can only be built on its own platform, so a VSIX
 * for several platforms takes the others' from the layer,
 * `tom_binaries/tom/<platform>/`, where every host that builds them leaves
 * its own.
 *
 * publish — after a from-source build (install_extension.* with
 *   TOM_BRIDGE_FROM_SOURCE=1, so compile_and_install.*, create_macos_vsix.sh,
 *   create_linux_vsix.sh, create_windows_vsix.ps1 and the binaries-only
 *   build): copy this host's bin/<platform>/tom_bs[.exe] and
 *   each clitool binary with its <name>.build.json into the layer,
 *   write tom_bs.build.json (the versioner stamp tom_bs prints on start, with
 *   the build time and host), commit exactly those files — and the build
 *   tools stale-build-tools.cjs rebuilt into the layer this install (named by
 *   bin/<platform>/build-tools.rebuilt.json, which publish consumes): each
 *   binary with its <name>.buildkit.json and its project's step record
 *   (.buildkit/steps/<project>.json) — and push. A push the
 *   remote refuses (the layer is behind it) leaves the commit local, says so
 *   and exits 3: the install goes on, and nothing pulls the layer on its own.
 *   --no-push commits only.
 * bundle — copy each platform's tom_bs and clitool binaries from the layer
 *   into the extension's bin/<platform>/ for packaging, with their build
 *   stamps (.vscodeignore keeps the stamps out of the VSIX; in the checkout
 *   they say what the binaries were built from — `npm run codespecs:check`,
 *   the CV-8 test). Default platforms: the ones the binaries are built for
 *   (DEFAULT_PLATFORMS: darwin-arm64, linux-x64, win32-x64) that the layer has.
 * tools — copy the tom build tools the VSIX bundles as the last fallback
 *   (BUILD_TOOLS: buildkit, d4rtgen, reflectiongenerator, testkit, issuekit;
 *   src/services/buildTools.ts) from the layer into bin/<platform>/, each with
 *   a `<name>.bundle.json` stamp: the file, its size and sha256, and the layer
 *   commit that last changed it (.vscodeignore keeps the stamps out of the
 *   VSIX). They are built by their own repositories (tom_build_kit,
 *   tom_d4rt_generator, tom_reflection_generator, tom_test_kit, tom_issue_kit), not here
 *   (a from-source install rebuilds the stale ones into the layer first:
 *   stale-build-tools.cjs), so every VSIX — from source or from the layer —
 *   takes them from the layer.
 *   The same way it copies the external tools (EXTERNAL_TOOLS: typst, the PDF
 *   engine md_export runs), which nobody here builds: `typst` puts them into
 *   the layer.
 *   Default platforms: DEFAULT_PLATFORMS. A tool or a platform the layer does
 *   not have, or no layer at all, is named and passed: the VSIX goes without
 *   it (exit 0).
 * require — every listed platform (default DEFAULT_PLATFORMS) has its
 *   required binaries in the layer: tom_bs and the clitool binaries
 *   (md_export is optional). Names each missing one and exits 1, else 0
 *   (create_all_vsix.* refuses to pack then).
 * report — per platform: each binary's build stamp and whether it is older
 *   than the sources here (tom_bs: the bridge files changed since the commit
 *   it was built from, check-tom-bs-provenance.cjs; a clitool binary: the
 *   source hash of its stamp against the clitool source now,
 *   codespecs-binary-stamp.cjs; md_export: against tom_md_export,
 *   build-md-export.cjs), and the external tools' versions.
 * typst <version> — download Typst <version>'s official release
 *   (github.com/typst/typst) for each of DEFAULT_PLATFORMS, check each archive
 *   against the release's sha256 digest, put `typst[.exe]` with its
 *   `typst.source.json` (version, asset, url, sha256) into
 *   tom_binaries/tom/<platform>/, commit exactly those files and push
 *   (--no-push: commit only). Run again with a newer version to update it.
 *
 * unpushed — the closing lines of an install: when the layer holds commits its
 *   remote does not (refused pushes pile up there, one per install, and the
 *   refusal itself scrolls past mid-build), say how many, how far the remote
 *   is ahead, and to push them with /tom_push_binaries. It fetches to count,
 *   and never merges, rebases or pushes: bringing the layer level is the
 *   user's step. Silent when the layer is level or absent; always exit 0.
 *
 * sync — before packaging from the layer (create_all_vsix.*, so
 *   install_extension.* with TOM_LAYER_BINARIES=1): bring the layer checkout
 *   level with its remote by a fast-forward, nothing else — never a merge, a
 *   rebase or a push, never another repository. Refused (exit 1, with what to
 *   do): no layer or no repository, uncommitted changes in a packed platform's
 *   folder (dirty; `--platforms`, default DEFAULT_PLATFORMS — the build tools'
 *   bookkeeping elsewhere in the layer, e.g. `.buildkit/`, does not count),
 *   no upstream, a fetch that fails, a layer that moved on both sides
 *   (diverged), a fast-forward git refuses. Behind: fast-forwarded. Commits of its own only (a refused
 *   publish push): packed as they are, named, left for /tom_push_binaries.
 *   Level: nothing to do. Exit 0 when the layer may be packed.
 *
 * TOM_BINARIES_LAYER overrides the layer folder (default
 * <workspace>/tom_binaries/tom), TOM_BINARIES_EXT_BIN the extension's bin/
 * folder and TOM_BINARIES_HOST_PLATFORM the host platform (tests).
 *
 * Exit codes: 0 done, 1 a step failed, 2 bad usage, 3 published but not pushed.
 */
'use strict';
/* eslint-disable @typescript-eslint/naming-convention -- exported constants and environment variables keep their names */

const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const { execFileSync, spawnSync } = require('child_process');
const provenance = require('./check-tom-bs-provenance.cjs');
const codespecsStamp = require('./codespecs-binary-stamp.cjs');
const mdExport = require('./build-md-export.cjs');

const EXT_ROOT = path.resolve(__dirname, '..');
/** The platforms the binaries are built for and a VSIX carries them for: macOS ARM, Linux x64, Windows x64 (create_all_vsix.* packs one VSIX each). */
const DEFAULT_PLATFORMS = ['darwin-arm64', 'linux-x64', 'win32-x64'];
const CLITOOL_BINARIES = codespecsStamp.CLITOOL_BINARIES;
/** Built here like tomspecs, but optional: a platform without it lacks only the MD Browser's HTML / PDF export. */
const OPTIONAL_BINARIES = ['md_export'];
const BINARIES = ['tom_bs', ...CLITOOL_BINARIES, ...OPTIONAL_BINARIES];
const MD_EXPORT_STAMP = mdExport.MD_EXPORT_STAMP;
const TOM_BS_STAMP = 'tom_bs.build.json';
/** The tom build tools a VSIX bundles from the layer as the last fallback (src/services/buildTools.ts BUILD_TOOLS). */
const BUILD_TOOLS = ['buildkit', 'd4rtgen', 'reflectiongenerator', 'testkit', 'issuekit'];
/** Tools nobody here builds, put into the layer from their official releases (`typst <version>`) and bundled like the build tools. */
const EXTERNAL_TOOLS = ['typst'];
/** The release assets of an external tool per platform: Typst's archive names on github.com/typst/typst. */
const TYPST_ASSETS = {
    'darwin-arm64': 'typst-aarch64-apple-darwin.tar.xz',
    'darwin-x64': 'typst-x86_64-apple-darwin.tar.xz',
    'linux-x64': 'typst-x86_64-unknown-linux-musl.tar.xz',
    'linux-arm64': 'typst-aarch64-unknown-linux-musl.tar.xz',
    'win32-x64': 'typst-x86_64-pc-windows-msvc.zip',
};
/** An external tool's source record beside it in the layer. */
/**
 * Put `src` at `dst` as a new file: copied to `<dst>.new`, made executable when
 * asked, then renamed into place. Never copied over `dst`: on macOS writing
 * over an executable a running process maps hangs every exec of it (and a git
 * add reading it) in state UE; the rename gives the path a new inode, and a
 * process still running the old file keeps it.
 */
function installFile(src, dst, { executable = false } = {}) {
    const tmp = `${dst}.new`;
    fs.copyFileSync(src, tmp);
    if (executable) { fs.chmodSync(tmp, 0o755); }
    fs.renameSync(tmp, dst);
}

function sourceStampName(name) { return `${name}.source.json`; }
/** The build tools stale-build-tools.cjs rebuilt into the layer this install, in bin/<platform>/: publish commits their files. */
const REBUILT_TOOLS_RECORD = 'build-tools.rebuilt.json';
/** A bundled build tool's stamp file. */
function toolStampName(name) { return `${name}.bundle.json`; }
const CLITOOL_STAMPS = CLITOOL_BINARIES.map((name) => codespecsStamp.stampName(name));
const RETIRED_BINARIES = codespecsStamp.RETIRED_CLITOOL_BINARIES;

function layerDir() {
    return process.env.TOM_BINARIES_LAYER
        ? path.resolve(process.env.TOM_BINARIES_LAYER)
        : path.resolve(EXT_ROOT, '..', '..', '..', 'tom_binaries', 'tom');
}

function extBinDir() {
    return process.env.TOM_BINARIES_EXT_BIN ? path.resolve(process.env.TOM_BINARIES_EXT_BIN) : path.join(EXT_ROOT, 'bin');
}

function hostPlatform() {
    return process.env.TOM_BINARIES_HOST_PLATFORM || `${process.platform}-${process.arch}`;
}

function exe(platform, name) {
    return platform.startsWith('win32') ? `${name}.exe` : name;
}

function git(args, cwd, opts = {}) {
    return execFileSync('git', args, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], ...opts }).trim();
}

const BRIDGE_DIR = path.resolve(EXT_ROOT, '..', 'tom_vscode_bridge');

/**
 * sha256 over the bridge sources tom_bs is compiled from, as they are in the
 * working tree: lib/ and bin/ *.dart and pubspec.yaml, without the versioner
 * stamp file and the generators' `// Generated:` lines (each build rewrites
 * them), line endings normalised (a Windows checkout has CRLF). The same
 * content gives the same hash on every host.
 */
function bridgeSourceHash(bridgeDir = BRIDGE_DIR) {
    const files = [];
    const walk = (dir) => {
        if (!fs.existsSync(dir)) { return; }
        for (const e of fs.readdirSync(dir, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name))) {
            const abs = path.join(dir, e.name);
            if (e.isDirectory()) { walk(abs); } else if (e.name.endsWith('.dart')) { files.push(abs); }
        }
    };
    walk(path.join(bridgeDir, 'lib'));
    walk(path.join(bridgeDir, 'bin'));
    files.push(path.join(bridgeDir, 'pubspec.yaml'));
    const hash = crypto.createHash('sha256');
    for (const abs of files) {
        const rel = path.relative(bridgeDir, abs).split(path.sep).join('/');
        if (rel === 'lib/src/version.versioner.dart' || !fs.existsSync(abs)) { continue; }
        const text = fs.readFileSync(abs, 'utf8').replace(/\r\n/g, '\n').split('\n').filter((l) => !l.startsWith('// Generated: ')).join('\n');
        hash.update(rel).update('\0').update(text).update('\0');
    }
    return hash.digest('hex');
}

/**
 * tom_bs's build stamp as written beside it: the versioner stamp, the bridge
 * source hash, when it was built and for which platform. No host name: the
 * layer is a public repository.
 */
function tomBsStamp(binary, platform, now = new Date()) {
    const stamp = provenance.readStamp(binary);
    return {
        format: 'tom-bs-build',
        formatVersion: 1,
        platform,
        // The versioner's time is when this build ran; publishing can come later.
        builtAt: stamp && stamp.buildTime ? new Date(stamp.buildTime).toISOString() : now.toISOString(),
        publishedAt: now.toISOString(),
        version: stamp ? stamp.version : null,
        build: stamp ? stamp.build : null,
        commit: stamp ? stamp.commit : null,
        versionerTime: stamp ? stamp.buildTime : null,
        dart: stamp ? stamp.dart : null,
        bridgeSourceHash: fs.existsSync(BRIDGE_DIR) ? bridgeSourceHash() : null,
    };
}

function publish({ push = true } = {}) {
    const platform = hostPlatform();
    const srcDir = path.join(extBinDir(), platform);
    const dstDir = path.join(layerDir(), platform);
    const present = [exe(platform, 'tom_bs'), ...CLITOOL_BINARIES.map((b) => exe(platform, b)), ...CLITOOL_STAMPS, ...OPTIONAL_BINARIES.map((b) => exe(platform, b)), MD_EXPORT_STAMP]
        .filter((f) => fs.existsSync(path.join(srcDir, f)));
    const rebuiltTools = readRebuiltTools(path.join(srcDir, REBUILT_TOOLS_RECORD), platform);
    if (!present.some((f) => !f.endsWith('.json')) && rebuiltTools.length === 0) {
        console.log(`ℹ No binaries in bin/${platform}/ to put into the binaries layer.`);
        return 0;
    }
    if (!fs.existsSync(path.dirname(dstDir))) {
        console.error(`❌ No binaries layer at ${path.dirname(dstDir)} (check out tom_binaries beside tom_ai).`);
        return 1;
    }
    let repo;
    try {
        repo = git(['rev-parse', '--show-toplevel'], path.dirname(dstDir));
    } catch (e) {
        console.error(`❌ Binaries layer: ${e.message.split('\n')[0]}`);
        return 1;
    }
    fs.mkdirSync(dstDir, { recursive: true });
    // An unchanged tom_bs keeps its stamp: rewriting it (new build time) would
    // commit a change that is none.
    const tomBsName = exe(platform, 'tom_bs');
    const sameTomBs = present.includes(tomBsName)
        && fs.existsSync(path.join(dstDir, tomBsName)) && fs.existsSync(path.join(dstDir, TOM_BS_STAMP))
        && Boolean((readJson(path.join(dstDir, TOM_BS_STAMP)) || {}).bridgeSourceHash)
        && fs.readFileSync(path.join(srcDir, tomBsName)).equals(fs.readFileSync(path.join(dstDir, tomBsName)));
    const written = [];
    for (const f of present) {
        installFile(path.join(srcDir, f), path.join(dstDir, f), { executable: !f.endsWith('.json') && !platform.startsWith('win32') });
        written.push(f);
    }
    // The retired clitool binaries go from the layer, with their stamps; a
    // committed one is removed in the same commit.
    const realDst = fs.realpathSync(dstDir);
    const toRel = (f) => path.relative(repo, path.join(realDst, f)).split(path.sep).join('/');
    const removed = [];
    try {
        for (const f of codespecsStamp.retiredFiles(platform)) {
            if (!fs.existsSync(path.join(dstDir, f))) { continue; }
            if (git(['ls-files', '--', toRel(f)], repo) !== '') {
                git(['rm', '--quiet', '--force', '--', toRel(f)], repo);
                removed.push(f);
            } else {
                fs.rmSync(path.join(dstDir, f), { force: true });
            }
        }
    } catch (e) {
        console.error(`❌ Removing the retired binaries from the binaries layer failed: ${(e.stderr || e.message).toString().trim()}`);
        return 1;
    }
    let tomBs = null;
    if (present.includes(tomBsName)) {
        if (sameTomBs) {
            tomBs = readJson(path.join(dstDir, TOM_BS_STAMP));
        } else {
            tomBs = tomBsStamp(path.join(dstDir, tomBsName), platform);
            fs.writeFileSync(path.join(dstDir, TOM_BS_STAMP), `${JSON.stringify(tomBs, null, 2)}\n`);
        }
        written.push(TOM_BS_STAMP);
    }
    // Against the real folder: git names the repository by its real path (a
    // symlinked parent would otherwise put the files "outside" it).
    const added = [...written.map(toRel), ...rebuiltToolFiles(dstDir, platform, rebuiltTools).map(toRelOfLayer(repo))];
    const rel = [...added, ...removed.map(toRel)];
    try {
        git(['add', '--', ...added], repo);
        const changed = spawnSync('git', ['diff', '--cached', '--quiet', '--', ...rel], { cwd: repo }).status !== 0;
        if (!changed) {
            console.log(`✔ The binaries layer already holds this build for ${platform}.`);
            return 0;
        }
        const parts = [];
        if (tomBs) { parts.push(`tom_bs ${tomBs.version ?? '?'}+${tomBs.build ?? '?'}${tomBs.commit ? ` (${tomBs.commit})` : ''}`); }
        for (const name of CLITOOL_BINARIES) {
            if (!present.includes(exe(platform, name))) { continue; }
            const cs = readJson(path.join(dstDir, codespecsStamp.stampName(name)));
            const head = cs && cs.clitool && cs.clitool.head ? ` (clitool ${String(cs.clitool.head).slice(0, 8)}${cs.clitool.dirty ? ', dirty' : ''})` : '';
            parts.push(`${name}${head}`);
        }
        if (present.includes(exe(platform, 'md_export'))) {
            const ms = readJson(path.join(dstDir, MD_EXPORT_STAMP));
            parts.push(`md_export${ms && ms.version ? ` ${ms.version}` : ''}${ms && ms.sourceHash ? ` (source ${String(ms.sourceHash).slice(0, 8)})` : ''}`);
        }
        for (const t of rebuiltTools) { parts.push(`${t.name} ${t.version || '?'} (rebuilt)`); }
        const retiredNames = RETIRED_BINARIES.filter((name) => removed.includes(exe(platform, name)));
        if (retiredNames.length) { parts.push(`removed ${retiredNames.join(', ')}`); }
        const message = `${parts.join(', ')} for ${platform}`;
        git(['commit', '--quiet', '-m', message, '--', ...rel], repo);
        console.log(`✔ Binaries layer: committed ${message}`);
    } catch (e) {
        console.error(`❌ Committing the binaries layer failed: ${(e.stderr || e.message).toString().trim()}`);
        return 1;
    }
    if (!push) { return 0; }
    try {
        git(['push', '--quiet', 'origin', 'HEAD'], repo);
        console.log('✔ Binaries layer pushed.');
        return 0;
    } catch (e) {
        const why = (e.stderr || e.message).toString().trim().split('\n').slice(-1)[0];
        console.warn(`⚠️  The binaries layer commit stays local: the push was refused (${why}). Push it after the next reconcile (/tom_push_binaries).`);
        return 3;
    }
}

/** The tools the record names (stale-build-tools.cjs --record) for `platform`; the record is consumed. */
function readRebuiltTools(file, platform) {
    const record = readJson(file);
    fs.rmSync(file, { force: true });
    if (!record || record.platform !== platform || !Array.isArray(record.tools)) { return []; }
    return record.tools.filter((t) => t && BUILD_TOOLS.includes(t.name));
}

/**
 * A rebuilt tool's files in the layer (absolute): the binary, its `<name>.buildkit.json` and its project's step
 * record (`.buildkit/steps/<project>.json`, in the platform folder or the layer's), those that exist.
 */
function rebuiltToolFiles(dstDir, platform, tools) {
    const files = [];
    for (const t of tools) {
        const steps = t.project ? [path.join(dstDir, '.buildkit', 'steps', `${t.project}.json`), path.join(path.dirname(dstDir), '.buildkit', 'steps', `${t.project}.json`)] : [];
        for (const f of [path.join(dstDir, exe(platform, t.name)), path.join(dstDir, `${t.name}.buildkit.json`), ...steps]) {
            if (fs.existsSync(f)) { files.push(f); }
        }
    }
    return files;
}

/** An absolute layer path relative to the repository `repo`, through the real path (see publish). */
function toRelOfLayer(repo) {
    return (abs) => path.relative(repo, path.join(fs.realpathSync(path.dirname(abs)), path.basename(abs))).split(path.sep).join('/');
}

function readJson(file) {
    try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch { return null; }
}

function platformsArg(argv) {
    const i = argv.indexOf('--platforms');
    if (i < 0) { return null; }
    return String(argv[i + 1] || '').split(',').map((s) => s.trim()).filter(Boolean);
}

function bundle(platforms) {
    const layer = layerDir();
    const list = platforms || DEFAULT_PLATFORMS;
    let count = 0;
    for (const platform of list) {
        const srcDir = path.join(layer, platform);
        const found = BINARIES.map((b) => exe(platform, b)).filter((f) => fs.existsSync(path.join(srcDir, f)));
        if (found.length === 0) {
            console.log(`  ⚠️  ${platform}: none of ${BINARIES.join(', ')} in the binaries layer`);
            continue;
        }
        const dstDir = path.join(extBinDir(), platform);
        fs.mkdirSync(dstDir, { recursive: true });
        codespecsStamp.removeRetired(dstDir, platform);
        for (const f of found) {
            installFile(path.join(srcDir, f), path.join(dstDir, f), { executable: !platform.startsWith('win32') });
            count++;
        }
        for (const stamp of [TOM_BS_STAMP, ...CLITOOL_STAMPS, MD_EXPORT_STAMP]) {
            if (fs.existsSync(path.join(srcDir, stamp))) { fs.copyFileSync(path.join(srcDir, stamp), path.join(dstDir, stamp)); }
        }
        const missing = BINARIES.map((b) => exe(platform, b)).filter((f) => !found.includes(f));
        console.log(`  ✔ ${platform}: ${found.join(', ')}${missing.length ? ` (no ${missing.join(', ')})` : ''}`);
    }
    console.log(`  Bundled ${count} binaries from the binaries layer`);
    return 0;
}

/** One platform's binaries in the layer: their stamps and freshness against the sources here. */
function describePlatform(platform, { layer = layerDir(), aiBuild = codespecsStamp.aiBuildCheckout(), currentHashes = {}, currentBridgeHash, currentMdExportHash } = {}) {
    const dir = path.join(layer, platform);
    const out = { platform, tomBs: null, clitool: Object.fromEntries(CLITOOL_BINARIES.map((name) => [name, null])), mdExport: null, tools: {} };
    if (fs.existsSync(path.join(dir, exe(platform, 'md_export')))) {
        const s = readJson(path.join(dir, MD_EXPORT_STAMP));
        if (!s || !s.sourceHash) {
            out.mdExport = { state: 'unknown', text: 'md_export: no build stamp: its source is unknown' };
        } else if (!currentMdExportHash) {
            out.mdExport = { state: 'unknown', text: `md_export ${s.version ?? ''} (built ${s.builtAt.slice(0, 16).replace('T', ' ')}): no tom_md_export source here to compare with` };
        } else {
            const state = s.sourceHash === currentMdExportHash ? 'fresh' : 'stale';
            out.mdExport = { state, text: `md_export ${s.version ?? ''} (built ${s.builtAt.slice(0, 16).replace('T', ' ')}): ${label(state)}` };
        }
    }
    for (const name of EXTERNAL_TOOLS) {
        if (!fs.existsSync(path.join(dir, exe(platform, name)))) { continue; }
        const src = readJson(path.join(dir, sourceStampName(name)));
        out.tools[name] = { state: 'fresh', text: `${name} ${src && src.version ? src.version : '(version unknown)'} (external, ${src && src.asset ? src.asset : 'no source record'})` };
    }
    if (fs.existsSync(path.join(dir, exe(platform, 'tom_bs')))) {
        const s = readJson(path.join(dir, TOM_BS_STAMP));
        if (!s || !s.commit) {
            const mtime = fs.statSync(path.join(dir, exe(platform, 'tom_bs'))).mtime.toISOString();
            out.tomBs = { state: 'unknown', text: `tom_bs: no build stamp (file from ${mtime.slice(0, 10)}): its source is unknown` };
        } else if (s.bridgeSourceHash && currentBridgeHash && s.bridgeSourceHash === currentBridgeHash) {
            // Built from exactly the bridge sources here, uncommitted edits included.
            out.tomBs = { state: 'fresh', text: `tom_bs ${s.version}+${s.build} (${s.commit}, built ${s.builtAt.slice(0, 16).replace('T', ' ')}): ${label('fresh')}` };
        } else {
            const changed = provenance.changedSince(s.commit);
            const verdict = provenance.judgeProvenance({
                stamp: { version: s.version, build: s.build, commit: s.commit, buildTime: s.builtAt, dart: s.dart },
                changedFiles: changed,
            });
            out.tomBs = { state: verdict.state, text: `tom_bs ${s.version}+${s.build} (${s.commit}, built ${s.builtAt.slice(0, 16).replace('T', ' ')}): ${label(verdict.state, changed)}` };
        }
    }
    for (const name of CLITOOL_BINARIES) {
        if (!fs.existsSync(path.join(dir, exe(platform, name)))) { continue; }
        const s = readJson(path.join(dir, codespecsStamp.stampName(name)));
        const currentHash = currentHashes[name];
        if (!s || !s.sourceHash) {
            out.clitool[name] = { state: 'unknown', text: `${name}: no build stamp: its source is unknown` };
        } else if (!currentHash) {
            out.clitool[name] = { state: 'unknown', text: `${name} (built ${s.builtAt.slice(0, 16).replace('T', ' ')}): no clitool source at ${aiBuild} to compare with` };
        } else {
            const state = s.sourceHash === currentHash ? 'fresh' : 'stale';
            const head = s.clitool && s.clitool.head ? `clitool ${String(s.clitool.head).slice(0, 8)}${s.clitool.dirty ? ', dirty' : ''}, ` : '';
            out.clitool[name] = { state, text: `${name} (${head}built ${s.builtAt.slice(0, 16).replace('T', ' ')}): ${label(state)}` };
        }
    }
    return out;
}

function label(state, changed) {
    if (state === 'fresh') { return '✔ built from the current sources'; }
    if (state === 'stale') { return `⚠️  older than the sources${changed && changed.length ? ` (${changed.length} bridge file(s) changed since)` : ''}`; }
    return 'ℹ freshness unknown';
}

function report(platforms) {
    const layer = layerDir();
    const list = platforms || DEFAULT_PLATFORMS;
    const aiBuild = codespecsStamp.aiBuildCheckout();
    const currentHashes = {};
    for (const name of CLITOOL_BINARIES) {
        if (fs.existsSync(path.join(aiBuild, 'tom_specs_clitool', 'bin', `${name}.dart`))) {
            currentHashes[name] = codespecsStamp.sourceHash(aiBuild, name).hash;
        }
    }
    const currentBridgeHash = fs.existsSync(BRIDGE_DIR) ? bridgeSourceHash() : null;
    const currentMdExportHash = fs.existsSync(path.join(mdExport.PACKAGE_DIR, 'bin', 'md_export.dart')) ? mdExport.sourceHash().hash : null;
    console.log('Binaries in the layer (tom_binaries/tom/<platform>/), against the sources here:');
    let stale = 0;
    for (const platform of list) {
        const d = describePlatform(platform, { layer, aiBuild, currentHashes, currentBridgeHash, currentMdExportHash });
        const entries = [d.tomBs, ...CLITOOL_BINARIES.map((name) => d.clitool[name]), d.mdExport, ...EXTERNAL_TOOLS.map((name) => d.tools[name])];
        if (entries.every((e) => !e)) {
            console.log(`  ${platform}: none`);
            continue;
        }
        console.log(`  ${platform}:`);
        for (const entry of entries) {
            if (!entry) { continue; }
            if (entry.state !== 'fresh') { stale++; }
            console.log(`    ${entry.text}`);
        }
    }
    if (stale > 0) {
        console.log(`  ${stale} binary(ies) are older than the sources or of unknown source: the host of that platform rebuilds them (create_macos_vsix.sh, create_linux_vsix.sh, create_windows_vsix.ps1 or compile_and_install there).`);
    }
    return 0;
}

/** The closing lines' warning about layer commits the remote does not have (see the header). */
function unpushed() {
    let repo;
    try {
        if (!fs.existsSync(layerDir())) { return 0; }
        repo = git(['rev-parse', '--show-toplevel'], layerDir());
    } catch {
        return 0;
    }
    try {
        // Only to count: a fetch updates the remote-tracking refs and touches nothing else.
        git(['fetch', '--quiet', 'origin'], repo, { timeout: 30000 });
    } catch {
        // Offline: count against what is known.
    }
    let upstream; let ahead; let behind;
    try {
        upstream = git(['rev-parse', '--abbrev-ref', '--symbolic-full-name', '@{u}'], repo);
        ahead = Number(git(['rev-list', '--count', `${upstream}..HEAD`], repo));
        behind = Number(git(['rev-list', '--count', `HEAD..${upstream}`], repo));
    } catch {
        return 0;
    }
    if (ahead === 0) { return 0; }
    console.log('');
    console.log(`⚠️  The binaries layer (${repo}) has ${ahead} binaries layer commit(s) not on ${upstream}${behind > 0 ? `, and is behind it by ${behind} (another host's)` : ''}.`);
    console.log('   Other hosts and layer-built VSIXs still get the older binaries. Push them with /tom_push_binaries (or a reconcile).');
    return 0;
}

/**
 * `sync`: the layer level with its remote by a fast-forward before packaging (see the header).
 * Answers `{status, code}`: code 0 when the layer may be packed, 1 when it is refused.
 */
function sync(platforms = DEFAULT_PLATFORMS) {
    const refuse = (status, lines) => {
        for (const line of lines) { console.error(line); }
        return { status, code: 1 };
    };
    const dir = layerDir();
    let repo;
    if (!fs.existsSync(dir)) { return refuse('no layer', [`❌ No binaries layer at ${dir}: check out tom_binaries beside tom_ai, or give --layer <dir> / --clone.`]); }
    try {
        repo = git(['rev-parse', '--show-toplevel'], dir);
    } catch {
        return refuse('not a repository', [`❌ The binaries layer ${dir} is no git checkout: it cannot be brought level with its remote.`]);
    }
    let dirty;
    try { dirty = git(['status', '--porcelain', '--untracked-files=all', '--', ...platforms], dir); } catch (e) { dirty = `? ${firstLine(e)}`; }
    if (dirty) {
        const files = dirty.split('\n').filter(Boolean);
        return refuse('dirty', [
            `❌ The binaries layer has ${files.length} uncommitted change(s) (${files.slice(0, 5).map((l) => l.slice(3)).join(', ')}${files.length > 5 ? ', …' : ''}).`,
            '   Commit and push them (/tom_push_binaries) or remove them, then run the script again: the VSIX packs only what the remote holds.',
        ]);
    }
    try {
        git(['fetch', '--quiet', 'origin'], repo, { timeout: 60000 });
    } catch (e) {
        return refuse('offline', [`❌ The binaries layer could not be fetched (${firstLine(e)}): it cannot be brought level with its remote.`]);
    }
    let upstream; let ahead; let behind;
    try {
        upstream = git(['rev-parse', '--abbrev-ref', '--symbolic-full-name', '@{u}'], repo);
        ahead = Number(git(['rev-list', '--count', `${upstream}..HEAD`], repo));
        behind = Number(git(['rev-list', '--count', `HEAD..${upstream}`], repo));
    } catch {
        return refuse('no upstream', ['❌ The binaries layer\'s branch has no upstream: it cannot be brought level with its remote.']);
    }
    if (ahead > 0 && behind > 0) {
        return refuse('diverged', [
            `❌ The binaries layer has diverged: ${ahead} commit(s) of its own, ${behind} on ${upstream} it lacks.`,
            '   Bring it level with /tom_push_binaries (or a reconcile), then run the script again; nothing is merged here.',
        ]);
    }
    if (behind > 0) {
        try {
            git(['merge', '--ff-only', '--quiet', upstream], repo);
        } catch (e) {
            return refuse('failed', [`❌ The binaries layer could not be fast-forwarded (${firstLine(e)}).`]);
        }
        console.log(`  ↻ binaries layer fast-forwarded by ${behind} commit(s) to ${upstream} (the other hosts' binaries)`);
        return { status: 'pulled', code: 0 };
    }
    if (ahead > 0) {
        console.log(`  ⚠️  binaries layer: ${ahead} commit(s) of this host not on ${upstream}, packed as they are; push them with /tom_push_binaries.`);
        return { status: 'ahead', code: 0 };
    }
    console.log(`  ✔ binaries layer level with ${upstream}`);
    return { status: 'level', code: 0 };
}

/** `require`: the required binaries of every listed platform in the layer; names each missing one. */
function requireBinaries(platforms) {
    const dir = layerDir();
    const list = platforms || DEFAULT_PLATFORMS;
    const missing = [];
    for (const platform of list) {
        for (const name of ['tom_bs', ...CLITOOL_BINARIES]) {
            if (!fs.existsSync(path.join(dir, platform, exe(platform, name)))) { missing.push(`${platform}/${exe(platform, name)}`); }
        }
    }
    if (missing.length) {
        console.error(`❌ The binaries layer (${dir}) lacks ${missing.join(', ')}.`);
        console.error('   A platform\'s binaries are put there by its own host (create_macos_vsix.sh, create_linux_vsix.sh, create_windows_vsix.ps1 or compile_and_install there); nothing is packed without them.');
        return 1;
    }
    console.log(`  ✔ binaries layer: tom_bs and ${CLITOOL_BINARIES.join(', ')} for ${list.join(', ')}`);
    return 0;
}

function firstLine(e) {
    return String((e && (e.stderr || e.message)) || e).split('\n').map((l) => l.trim()).find(Boolean) || 'error';
}

/** The layer commit that last changed `rel` (relative to the layer folder): {commit, committedAt}, or null. */
function layerCommitOf(layer, rel) {
    try {
        const line = git(['log', '-1', '--format=%H %cI', '--', rel], layer);
        if (!line) { return null; }
        const [commit, committedAt] = line.split(' ');
        return { commit, committedAt };
    } catch { return null; }
}

/** The stamp of a build tool copied from the layer: what it is and where it came from. */
function toolStamp(layer, platform, name, now = new Date()) {
    const file = exe(platform, name);
    const abs = path.join(layer, platform, file);
    const data = fs.readFileSync(abs);
    const from = layerCommitOf(layer, `${platform}/${file}`);
    return {
        format: 'tom-build-tool-bundle',
        formatVersion: 1,
        name,
        platform,
        file,
        size: data.length,
        sha256: crypto.createHash('sha256').update(data).digest('hex'),
        source: 'binaries layer',
        ...(from ? { layerCommit: from.commit, layerCommittedAt: from.committedAt } : {}),
        bundledAt: now.toISOString(),
    };
}

/** Copy the build tools of `platforms` from the layer into bin/<platform>/ with their stamps; always 0. */
function tools(platforms) {
    const layer = layerDir();
    const list = platforms || DEFAULT_PLATFORMS;
    if (!fs.existsSync(layer)) {
        console.log(`  ⚠️  No binaries layer at ${layer}: the VSIX carries no build tools (${BUILD_TOOLS.join(', ')}).`);
        return 0;
    }
    let count = 0;
    for (const platform of list) {
        const srcDir = path.join(layer, platform);
        const all = [...BUILD_TOOLS, ...EXTERNAL_TOOLS];
        const found = all.filter((t) => fs.existsSync(path.join(srcDir, exe(platform, t))));
        const missing = all.filter((t) => !found.includes(t));
        if (found.length === 0) {
            console.log(`  ⚠️  ${platform}: none of the build tools (${all.join(', ')}) in the binaries layer`);
            continue;
        }
        const dstDir = path.join(extBinDir(), platform);
        fs.mkdirSync(dstDir, { recursive: true });
        for (const name of found) {
            const file = exe(platform, name);
            installFile(path.join(srcDir, file), path.join(dstDir, file), { executable: !platform.startsWith('win32') });
            const stamp = toolStamp(layer, platform, name);
            const src = EXTERNAL_TOOLS.includes(name) ? readJson(path.join(srcDir, sourceStampName(name))) : null;
            if (src) { stamp.release = { version: src.version, asset: src.asset, url: src.url }; }
            fs.writeFileSync(path.join(dstDir, toolStampName(name)), `${JSON.stringify(stamp, null, 2)}\n`);
            count++;
        }
        console.log(`  ✔ ${platform}: ${found.map((t) => exe(platform, t)).join(', ')}${missing.length ? ` (not in the layer: ${missing.join(', ')})` : ''}`);
    }
    console.log(`  Bundled ${count} build tools from the binaries layer`);
    return 0;
}

/** The sha256 of a file. */
function sha256Of(file) { return crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex'); }

/**
 * Put Typst `version`'s official release for each of `platforms` into the layer (see the header): download,
 * check against the release's sha256 digest, unpack the one binary, write its source record, commit those
 * files, push. `fetch(url, file)` and `releaseOf(version)` are replaceable for the tests.
 */
function typst(version, {
    platforms = DEFAULT_PLATFORMS, push = true, scratch = path.join(EXT_ROOT, 'out', 'typst-fetch'),
    releaseOf = (v) => JSON.parse(execFileSync('curl', ['-sfL', `https://api.github.com/repos/typst/typst/releases/tags/v${v}`], { encoding: 'utf8', maxBuffer: 32 << 20 })),
    fetch = (url, file) => execFileSync('curl', ['-sfL', '-o', file, url], { stdio: 'inherit' }),
} = {}) {
    if (!/^\d+\.\d+\.\d+$/.test(String(version || ''))) {
        console.error('usage: binaries-layer.cjs typst <version>   (e.g. 0.15.1)');
        return 2;
    }
    const layer = layerDir();
    if (!fs.existsSync(layer)) {
        console.error(`❌ No binaries layer at ${layer} (check out tom_binaries beside tom_ai).`);
        return 1;
    }
    let release;
    try { release = releaseOf(version); } catch (e) {
        console.error(`❌ Typst ${version}: the release could not be read (${firstLine(e)}).`);
        return 1;
    }
    fs.rmSync(scratch, { recursive: true, force: true });
    const written = [];
    try {
        for (const platform of platforms) {
            const assetName = TYPST_ASSETS[platform];
            const asset = assetName && (release.assets || []).find((a) => a.name === assetName);
            if (!asset) { console.log(`  ⚠️  ${platform}: no Typst ${version} asset (${assetName || 'unknown platform'})`); continue; }
            const dir = path.join(scratch, platform);
            fs.mkdirSync(dir, { recursive: true });
            const archive = path.join(dir, assetName);
            fetch(asset.browser_download_url, archive);
            const sha256 = sha256Of(archive);
            const expected = String(asset.digest || '').replace(/^sha256:/, '');
            if (expected && expected !== sha256) { throw new Error(`${assetName}: sha256 ${sha256} is not the release's ${expected}`); }
            execFileSync(assetName.endsWith('.zip') ? 'unzip' : 'tar', assetName.endsWith('.zip') ? ['-q', '-o', archive, '-d', dir] : ['-xJf', archive, '-C', dir]);
            const binName = exe(platform, 'typst');
            const found = [];
            const walk = (d) => { for (const e of fs.readdirSync(d, { withFileTypes: true })) { const a = path.join(d, e.name); if (e.isDirectory()) { walk(a); } else if (e.name === binName) { found.push(a); } } };
            walk(dir);
            if (found.length !== 1) { throw new Error(`${assetName}: ${found.length} ${binName} files in the archive`); }
            const dst = path.join(layer, platform);
            fs.mkdirSync(dst, { recursive: true });
            installFile(found[0], path.join(dst, binName), { executable: !platform.startsWith('win32') });
            const record = { format: 'tom-external-tool', formatVersion: 1, name: 'typst', version, platform, asset: assetName, url: asset.browser_download_url, archiveSha256: sha256, sha256: sha256Of(path.join(dst, binName)), license: 'Apache-2.0' };
            fs.writeFileSync(path.join(dst, sourceStampName('typst')), `${JSON.stringify(record, null, 2)}\n`);
            written.push(path.join(dst, binName), path.join(dst, sourceStampName('typst')));
            console.log(`  ✔ ${platform}: typst ${version} (${assetName}, sha256 ${sha256.slice(0, 12)}${expected ? ', matches the release' : ''})`);
        }
    } catch (e) {
        console.error(`❌ Typst ${version}: ${firstLine(e)}`);
        return 1;
    } finally {
        fs.rmSync(scratch, { recursive: true, force: true });
    }
    if (written.length === 0) { return 1; }
    let repo;
    try {
        repo = git(['rev-parse', '--show-toplevel'], layer);
        const real = fs.realpathSync(layer);
        const rel = written.map((f) => path.relative(repo, path.join(real, path.relative(layer, f))).split(path.sep).join('/'));
        git(['add', '--', ...rel], repo);
        if (spawnSync('git', ['diff', '--cached', '--quiet', '--', ...rel], { cwd: repo }).status === 0) {
            console.log(`✔ The binaries layer already holds Typst ${version}.`);
            return 0;
        }
        git(['commit', '--quiet', '-m', `typst ${version} (official release) for ${platforms.filter((p) => TYPST_ASSETS[p]).join(', ')}`, '--', ...rel], repo);
        console.log(`✔ Binaries layer: committed Typst ${version}`);
    } catch (e) {
        console.error(`❌ Committing Typst into the binaries layer failed: ${firstLine(e)}`);
        return 1;
    }
    if (!push) { return 0; }
    try {
        git(['push', '--quiet', 'origin', 'HEAD'], repo);
        console.log('✔ Binaries layer pushed.');
        return 0;
    } catch (e) {
        console.warn(`⚠️  The binaries layer commit stays local: the push was refused (${firstLine(e)}). Push it with /tom_push_binaries.`);
        return 3;
    }
}

module.exports = { DEFAULT_PLATFORMS, installFile, BUILD_TOOLS, REBUILT_TOOLS_RECORD, exe, EXTERNAL_TOOLS, OPTIONAL_BINARIES, TYPST_ASSETS, MD_EXPORT_STAMP, typst, RETIRED_BINARIES, retiredFiles: codespecsStamp.retiredFiles, toolStampName, toolStamp, tools, layerDir, hostPlatform, bridgeSourceHash, tomBsStamp, publish, bundle, describePlatform, report, unpushed, sync, requireBinaries };

if (require.main === module) {
    const [cmd, ...argv] = process.argv.slice(2);
    if (cmd === 'publish') {
        process.exitCode = publish({ push: !argv.includes('--no-push') });
    } else if (cmd === 'bundle') {
        process.exitCode = bundle(platformsArg(argv));
    } else if (cmd === 'tools') {
        process.exitCode = tools(platformsArg(argv));
    } else if (cmd === 'report') {
        process.exitCode = report(platformsArg(argv));
    } else if (cmd === 'unpushed') {
        process.exitCode = unpushed();
    } else if (cmd === 'sync') {
        process.exitCode = sync(platformsArg(argv) || undefined).code;
    } else if (cmd === 'require') {
        process.exitCode = requireBinaries(platformsArg(argv));
    } else if (cmd === 'typst') {
        process.exitCode = typst(argv.find((a) => !a.startsWith('--')), { push: !argv.includes('--no-push') });
    } else {
        console.error('usage: binaries-layer.cjs publish [--no-push] | bundle [--platforms a,b] | require [--platforms a,b] | tools [--platforms a,b] | report [--platforms a,b] | unpushed | sync | typst <version> [--no-push]');
        process.exitCode = 2;
    }
}
