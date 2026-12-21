#!/usr/bin/env node
/**
 * The MD Browser page as a bundle for other hosts, in the binaries layer
 * (src/handlers/mdBrowserBundle.ts; _agent_guidelines/md_browser_bundle.md).
 *
 *   node scripts/md-browser-bundle.cjs write --out <dir>
 *   node scripts/md-browser-bundle.cjs publish [--no-push] [--precheck "<line>"]
 *   node scripts/md-browser-bundle.cjs check
 *
 * write   — the bundle into <dir> (a try-out: the sources may hold local changes).
 * publish — the bundle into tom_binaries/md_browser/ (TOM_BINARIES_ROOT, default
 *   the tom_binaries checkout beside tom_ai), its changed and removed files
 *   committed by path and pushed. Refused while a source of the bundle holds a
 *   local change: the manifest names a commit anyone can check out. With
 *   --precheck (the create_*_vsix scripts pass vsix-release.cjs's precheck
 *   line), anything but `ok <commit>` skips it with the reason. A push the
 *   remote refuses leaves the commit local and exits 3: push it with
 *   /tom_push_binaries.
 * check   — whether the layer's bundle is the one these sources build (exit 1
 *   naming the differences): the build is reproducible, so a layer bundle
 *   that differs is out of date or was not written by this script.
 *
 * Needs `npm run compile` first (it runs the compiled module from out/).
 */
'use strict';

const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');

const EXT_ROOT = path.resolve(__dirname, '..');
const LAYER_FOLDER = 'md_browser';

function binariesRoot() {
    return process.env.TOM_BINARIES_ROOT
        ? path.resolve(process.env.TOM_BINARIES_ROOT)
        : path.resolve(EXT_ROOT, '..', '..', '..', 'tom_binaries');
}

function git(args, cwd) {
    return execFileSync('git', args, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
}

function compiled() {
    const file = path.join(EXT_ROOT, 'out', 'handlers', 'mdBrowserBundle.js');
    if (!fs.existsSync(file)) {
        console.error(`✖ ${path.relative(process.cwd(), file)} is missing: run \`npm run compile\` first.`);
        process.exit(1);
    }
    return require(file);
}

/** The last commit that changed a source of the bundle, its date, and the sources with local changes. */
function sourceState(sources) {
    const commit = git(['log', '-1', '--format=%H', '--', ...sources], EXT_ROOT);
    const date = git(['log', '-1', '--format=%cI', commit], EXT_ROOT);
    const dirty = git(['status', '--porcelain', '--', ...sources], EXT_ROOT).split('\n').filter(Boolean);
    return { commit, date, dirty };
}

function value(args, flag) { const i = args.indexOf(flag); return i >= 0 ? args[i + 1] : undefined; }

function write(args) {
    const out = value(args, '--out');
    if (!out) { console.error('usage: node scripts/md-browser-bundle.cjs write --out <dir>'); return 2; }
    const m = compiled();
    const { commit, date, dirty } = sourceState(m.MD_BROWSER_BUNDLE_SOURCES);
    const r = m.writeMdBrowserBundle(EXT_ROOT, out, { commit, date });
    console.log(`MD Browser bundle ${r.manifest.bundleVersion} written to ${path.resolve(out)} (${r.written.length} written, ${r.removed.length} removed).`);
    if (dirty.length) { console.log(`⚠️  Sources with local changes (the manifest names ${commit.slice(0, 8)}, not them): ${dirty.length}.`); }
    return 0;
}

function publish(args) {
    const precheck = value(args, '--precheck');
    if (precheck !== undefined && !precheck.startsWith('ok ')) {
        console.log(`MD Browser bundle not published: ${precheck.replace(/^skip /, '')}.`);
        return 0;
    }
    const m = compiled();
    const repo = binariesRoot();
    if (!fs.existsSync(path.join(repo, '.git'))) {
        console.error(`❌ No tom_binaries checkout at ${repo} (check it out beside tom_ai, or set TOM_BINARIES_ROOT).`);
        return 1;
    }
    const { commit, date, dirty } = sourceState(m.MD_BROWSER_BUNDLE_SOURCES);
    if (dirty.length) {
        console.error(`❌ The MD Browser bundle's sources hold local changes; commit them first:\n${dirty.map((l) => `   ${l}`).join('\n')}`);
        return 1;
    }
    const dir = path.join(repo, LAYER_FOLDER);
    const r = m.writeMdBrowserBundle(EXT_ROOT, dir, { commit, date });
    const paths = [...r.written, ...r.removed].map((p) => `${LAYER_FOLDER}/${p}`);
    if (!paths.length) {
        console.log(`✔ tom_binaries/${LAYER_FOLDER} already holds the MD Browser bundle ${r.manifest.bundleVersion}.`);
        return 0;
    }
    const added = r.written.map((p) => `${LAYER_FOLDER}/${p}`);
    if (added.length) { git(['add', '--', ...added], repo); }
    const message = `md_browser ${r.manifest.bundleVersion} (tom_vscode ${commit.slice(0, 8)}, protocol ${r.manifest.protocolVersion})`;
    git(['commit', '--quiet', '-m', message, '--', ...paths], repo);
    console.log(`✔ tom_binaries: committed ${message}`);
    if (args.includes('--no-push')) { return 0; }
    try {
        git(['push', '--quiet', 'origin', 'HEAD'], repo);
        console.log('✔ tom_binaries pushed.');
        return 0;
    } catch (e) {
        const why = String(e.stderr || e.message).trim().split('\n').slice(-1)[0];
        console.warn(`⚠️  The tom_binaries commit stays local: the push was refused (${why}). Push it with /tom_push_binaries.`);
        return 3;
    }
}

function check() {
    const m = compiled();
    const dir = path.join(binariesRoot(), LAYER_FOLDER);
    const problems = m.verifyMdBrowserBundle(dir);
    if (problems.length) {
        console.error(`✖ tom_binaries/${LAYER_FOLDER} does not hold what its manifest lists:\n${problems.map((p) => `   ${p}`).join('\n')}`);
        return 1;
    }
    // The workspace's scratch folder (never /tmp), removed afterwards.
    const scratch = path.resolve(EXT_ROOT, '..', '..', '..', 'ztmp');
    fs.mkdirSync(scratch, { recursive: true });
    const tmp = fs.mkdtempSync(path.join(scratch, 'md-browser-bundle-check-'));
    try {
        const { commit, date } = sourceState(m.MD_BROWSER_BUNDLE_SOURCES);
        const fresh = m.writeMdBrowserBundle(EXT_ROOT, tmp, { commit, date }).manifest;
        const held = JSON.parse(fs.readFileSync(path.join(dir, m.MD_BROWSER_BUNDLE_MANIFEST), 'utf8'));
        if (held.contentHash === fresh.contentHash && held.sourceCommit === fresh.sourceCommit) {
            console.log(`✔ tom_binaries/${LAYER_FOLDER} holds the bundle these sources build: ${fresh.bundleVersion}.`);
            return 0;
        }
        console.error(`✖ tom_binaries/${LAYER_FOLDER} holds ${held.bundleVersion} (tom_vscode ${String(held.sourceCommit).slice(0, 8)}); these sources build ${fresh.bundleVersion} (${commit.slice(0, 8)}). Publish it: node scripts/md-browser-bundle.cjs publish`);
        return 1;
    } finally {
        fs.rmSync(tmp, { recursive: true, force: true });
    }
}

const [command, ...rest] = process.argv.slice(2);
const commands = { write, publish, check };
if (!commands[command]) {
    console.error('usage: node scripts/md-browser-bundle.cjs write --out <dir> | publish [--no-push] [--precheck "<line>"] | check');
    process.exit(2);
}
process.exit(commands[command](rest));
