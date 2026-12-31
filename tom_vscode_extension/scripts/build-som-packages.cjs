#!/usr/bin/env node
/**
 * Build the TomSpecs SOM TypeScript pair and drop it into vendor/tom_som/ as
 * two version-free tarballs the extension's package.json depends on.
 *
 *   node scripts/build-som-packages.cjs        (npm run som:pack)
 *
 * Why tarballs and not `file:` folder links: a folder link is a symlink in
 * node_modules, and the VSIX must carry real files — the installed extension
 * may never reach back into an ai_build checkout. tom_specs measured the route
 * (vsctsa36): `npm pack` both packages and install the two tarballs, and the
 * installed tree holds no symlink, with one runtime instance shared by the
 * facade (the runtime is the facade's peer dependency).
 *
 * Why version-free names: package.json then stays the same across model bumps;
 * the versions are recorded in vendor/tom_som/versions.json instead, with the
 * packed model's `modelHash`: a model can change under an unchanged version,
 * and only the hash says so; and with `aiBuild` (`head`, `dirty`), the ai_build
 * commit the pack was taken from, which buildkit's rule
 * `release.bundled-copies` (configured in buildkit.yaml) compares with
 * ai_build's HEAD to name what needs a repack.
 *
 * The packages live in ai_build, two levels up from this extension's repo
 * (tom_ai/ai_build). TOM_SOM_AI_BUILD overrides that location. Neither package
 * commits dist/ or a lockfile, so each is installed (`npm install`, not ci)
 * and packed; `npm pack` runs their prepack build.
 *
 * After packing, the installed copies in node_modules and their lockfile
 * entries are removed: npm keeps a `file:` tarball dependency whose name and
 * version did not change, even when its content did, so without this a
 * rebuilt runtime never reaches the extension. Run `npm install` afterwards
 * (install_extension.sh does).
 *
 * It also copies the CodeSpecs area catalogue
 * (tom_specs_model/generated-doc/codespecs/codespecs_areas.json) to
 * resources/codespecs/: the catalogue is not part of either package, and the
 * VSIX must carry it like everything else the tools load (vsctsa10). The copy
 * is gitignored build output; a guard test holds it equal to the source.
 * Beside it goes the CodeSpecs derivation contract
 * (tom_core_codespecs/doc/codespecs_derivation_contract.md, also in ai_build),
 * whose §3 entries the step-context tool hands an authoring step (vsctsa20).
 * Third goes tom_code_specs' vocabulary source
 * (tom_code_specs/lib/src/annotations/vocabulary.dart, from ai_build like the
 * catalogue): tomAi_specCodeSpecsValidate passes it as --cs-vocabulary, whose
 * hook catalogue checks 40 and 41 need (qrc5). Last go the two CodeSpecs
 * workflow guides, served by tomAi_specCodeSpecsGuide and the MCP server's
 * resources and prompts (vsctasb9): codespecs_prompt.md from
 * tom_specs_model/doc and codespecs_mapping.md from tom_core_codespecs/doc,
 * both in ai_build. Every copy comes from the same source, so `--from-head`
 * takes all of them from ai_build's committed HEAD.
 *
 * The packages are built from ai_build's WORKING TREE, and ai_build is shared
 * with other sessions: an uncommitted edit there (someone's work in progress)
 * ends up in the extension. The script lists such edits before it packs, and
 * `--from-head` packs ai_build's committed HEAD instead (exported with
 * `git archive` into <workspace>/ztmp/som-pack-head/), so the extension gets
 * only what was committed. `TOM_SOM_FROM_HEAD=1` in the environment does the
 * same, which is how an install (`TOM_SOM_FROM_HEAD=1 ./compile_and_install.sh`,
 * the .ps1 scripts alike) packs the committed state while a release is in
 * flight in ai_build.
 *
 * Exit codes: 0 built, 1 a step failed (the message names it).
 */
'use strict';

const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');

const EXT_ROOT = path.resolve(__dirname, '..');
const AI_BUILD_CHECKOUT = process.env.TOM_SOM_AI_BUILD
    ? path.resolve(process.env.TOM_SOM_AI_BUILD)
    : path.resolve(EXT_ROOT, '..', '..', 'ai_build');
const VENDOR_DIR = path.join(EXT_ROOT, 'vendor', 'tom_som');

/** The CodeSpecs area catalogue, in ai_build and in the extension. */
const CATALOG_SOURCE = path.join('tom_specs_model', 'generated-doc', 'codespecs', 'codespecs_areas.json');
const CATALOG_TARGET = path.join(EXT_ROOT, 'resources', 'codespecs', 'codespecs_areas.json');

/** tom_code_specs' vocabulary source, in ai_build and in the extension. */
const VOCABULARY_SOURCE = path.join('tom_code_specs', 'lib', 'src', 'annotations', 'vocabulary.dart');
const VOCABULARY_TARGET = path.join(EXT_ROOT, 'resources', 'codespecs', 'vocabulary.dart');

/** The CodeSpecs workflow guides, in ai_build and in the extension. */
const PROMPT_GUIDE_SOURCE = path.join('tom_specs_model', 'doc', 'codespecs_prompt.md');
const PROMPT_GUIDE_TARGET = path.join(EXT_ROOT, 'resources', 'codespecs', 'codespecs_prompt.md');

/** The CodeSpecs derivation contract, in ai_build and in the extension. */
const CONTRACT_SOURCE = path.join('tom_core_codespecs', 'doc', 'codespecs_derivation_contract.md');
const CONTRACT_TARGET = path.join(EXT_ROOT, 'resources', 'codespecs', 'codespecs_derivation_contract.md');
const MAPPING_GUIDE_SOURCE = path.join('tom_core_codespecs', 'doc', 'codespecs_mapping.md');
const MAPPING_GUIDE_TARGET = path.join(EXT_ROOT, 'resources', 'codespecs', 'codespecs_mapping.md');

/** Copy the CodeSpecs area catalogue, vocabulary, derivation contract and guides from `aiBuild` into the extension. */
function copyCodeSpecsCatalog(aiBuild) {
    const copies = [[path.join(aiBuild, CATALOG_SOURCE), CATALOG_TARGET, 'the CodeSpecs area catalogue'],
        [path.join(aiBuild, VOCABULARY_SOURCE), VOCABULARY_TARGET, "tom_code_specs' vocabulary"],
        [path.join(aiBuild, PROMPT_GUIDE_SOURCE), PROMPT_GUIDE_TARGET, 'the CodeSpecs starting prompt (guide)'],
        [path.join(aiBuild, CONTRACT_SOURCE), CONTRACT_TARGET, 'the CodeSpecs derivation contract'],
        [path.join(aiBuild, MAPPING_GUIDE_SOURCE), MAPPING_GUIDE_TARGET, 'the CodeSpecs mapping (guide)']];
    for (const [source, target, what] of copies) {
        if (!fs.existsSync(source)) {
            fail(`${what} is missing at ${source}.`);
        }
        fs.mkdirSync(path.dirname(target), { recursive: true });
        fs.copyFileSync(source, target);
        console.log(`  ✔ ${path.relative(EXT_ROOT, target)}`);
    }
}

/** In dependency order: the facade's prepack builds against the runtime. */
const PACKAGES = ['tom_som_typescript_runtime', 'tom_som_typescript_v0'];

function fail(message) {
    console.error(`❌ ${message}`);
    process.exit(1);
}

function npm(args, cwd) {
    // `shell: true` resolves npm.cmd on Windows; the arguments are fixed
    // literals and paths we built, so nothing user-supplied reaches the shell.
    return execFileSync('npm', args, {
        cwd,
        shell: process.platform === 'win32',
        stdio: ['ignore', 'pipe', 'inherit'],
        encoding: 'utf8',
    });
}

/** Uncommitted changes under the packed paths of a git checkout; [] when clean or not a git checkout. */
function uncommitted(aiBuild) {
    try {
        const out = execFileSync('git', ['-C', aiBuild, 'status', '--porcelain', '--', ...PACKAGES, CATALOG_SOURCE, VOCABULARY_SOURCE, PROMPT_GUIDE_SOURCE, CONTRACT_SOURCE, MAPPING_GUIDE_SOURCE], { encoding: 'utf8' });
        return out.split('\n').filter((l) => l.trim() !== '');
    } catch {
        return [];
    }
}

/** ai_build's committed HEAD of the packed paths, exported into the workspace's ztmp/. */
function exportHead(aiBuild) {
    const target = path.resolve(EXT_ROOT, '..', '..', '..', 'ztmp', 'som-pack-head');
    fs.rmSync(target, { recursive: true, force: true });
    fs.mkdirSync(target, { recursive: true });
    const archive = execFileSync('git', ['-C', aiBuild, 'archive', 'HEAD', ...PACKAGES, path.dirname(CATALOG_SOURCE), VOCABULARY_SOURCE, PROMPT_GUIDE_SOURCE, CONTRACT_SOURCE, MAPPING_GUIDE_SOURCE], { maxBuffer: 1 << 30 });
    execFileSync('tar', ['-x', '-C', target], { input: archive });
    console.log(`📦 packing ai_build's committed HEAD (exported to ${target})`);
    return target;
}

/**
 * Why the runtime and the facade cannot be packed together, or null: they
 * carry the model version and move together. When their manifests have
 * uncommitted changes (`dirty`: git status lines), the versions are being
 * raised in ai_build right now — another session releasing the chain, its
 * second manifest not written yet — and the message says so.
 */
function versionMismatchMessage(versions, dirty) {
    const [runtime, facade] = PACKAGES;
    if (versions[runtime] === versions[facade]) { return null; }
    const manifests = dirty.filter((l) => PACKAGES.some((pkg) => l.includes(`${pkg}/package.json`)));
    const base = `version mismatch: ${runtime} ${versions[runtime]}, ${facade} ${versions[facade]}. `
        + 'The runtime and the facade carry the model version and move together.';
    if (!manifests.length) { return `${base} Raise the other one in ai_build.`; }
    return `${base} Their package.json files have uncommitted changes in ai_build:\n`
        + manifests.map((l) => `     ${l}`).join('\n')
        + '\n   The chain is being released there right now. Run the install again once that is committed, '
        + "or pack ai_build's committed state: npm run som:pack -- --from-head (then the install's later steps).";
}

/**
 * The ai_build commit a pack is taken from: `head` of the checkout (null
 * outside a git checkout) and `dirty` — whether the packed paths held
 * uncommitted changes. A pack from HEAD (`fromHead`) is never dirty.
 */
function packedFromRecord(checkout, fromHead) {
    let head = null;
    try {
        head = execFileSync('git', ['-C', checkout, 'rev-parse', 'HEAD'], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim();
    } catch {
        head = null;
    }
    return { head, dirty: head === null ? null : (fromHead ? false : uncommitted(checkout).length > 0) };
}

function main(aiBuild, packedFrom = packedFromRecord(aiBuild, false)) {
    if (!fs.existsSync(aiBuild)) {
        fail(`ai_build not found at ${aiBuild}. The SOM packages are built from it; set TOM_SOM_aiBuild to its location.`);
    }
    const dirty = uncommitted(aiBuild);
    if (dirty.length > 0) {
        console.warn(`⚠️  ai_build has uncommitted changes in the packed paths; they will be in the extension:\n${dirty.map((l) => `     ${l}`).join('\n')}\n   Use --from-head (an install: TOM_SOM_FROM_HEAD=1) to pack only what is committed.`);
    }
    // Both versions before anything is built: a mismatch stops here, with
    // node_modules and the lockfile still as they were.
    const versions = {};
    for (const pkg of PACKAGES) {
        const manifestPath = path.join(aiBuild, pkg, 'package.json');
        if (!fs.existsSync(manifestPath)) {
            fail(`${pkg} not found at ${path.dirname(manifestPath)}.`);
        }
        versions[pkg] = JSON.parse(fs.readFileSync(manifestPath, 'utf8')).version;
    }
    const mismatch = versionMismatchMessage(versions, dirty);
    if (mismatch) { fail(mismatch); }
    fs.mkdirSync(VENDOR_DIR, { recursive: true });

    for (const pkg of PACKAGES) {
        const dir = path.join(aiBuild, pkg);
        const version = versions[pkg];
        console.log(`📦 ${pkg} ${version}: npm install + npm pack ...`);
        try {
            npm(['install', '--no-audit', '--no-fund'], dir);
            const out = npm(['pack', '--json', '--pack-destination', VENDOR_DIR], dir);
            // `npm pack --json` prints a JSON array; prepack output may precede
            // it, so take the array from its first '['.
            const packed = JSON.parse(out.slice(out.indexOf('[')));
            const produced = path.join(VENDOR_DIR, packed[0].filename);
            const target = path.join(VENDOR_DIR, `${pkg}.tgz`);
            fs.renameSync(produced, target);
            console.log(`  ✔ ${path.relative(EXT_ROOT, target)}`);
        } catch (e) {
            fail(`building ${pkg} failed in ${dir}: ${e.message}. Run 'npm install && npm pack' there to see the error.`);
        }
    }

    // The content identity of the packed model (the facade meta's `modelHash`).
    // The versions alone cannot say a model changed under an unchanged version;
    // a test holds this against ai_build's meta (CS-2b).
    const meta = JSON.parse(fs.readFileSync(path.join(aiBuild, PACKAGES[1], 'meta', 'spec_model.meta.json'), 'utf8'));
    versions.modelHash = meta.modelHash ?? null;
    // The ai_build commit the pack was taken from, and whether the packed
    // paths held uncommitted changes then: buildkit's `release.bundled-copies`
    // compares it with ai_build's HEAD and names what needs a repack.
    versions.aiBuild = packedFrom;
    fs.writeFileSync(path.join(VENDOR_DIR, 'versions.json'), `${JSON.stringify(versions, null, 2)}\n`);
    // npm does not re-extract a `file:` tarball whose name and version are
    // unchanged, even when its content changed, and reinstalling it serves the
    // old content from its cache by the integrity the lockfile recorded
    // (both measured 2026-10-13). So drop the installed copies AND their
    // lockfile entries (package-lock.json is local, gitignored); the next
    // `npm install` then takes the new tarballs and records their integrity.
    for (const pkg of PACKAGES) {
        fs.rmSync(path.join(EXT_ROOT, 'node_modules', pkg), { recursive: true, force: true });
    }
    for (const lock of ['package-lock.json', path.join('node_modules', '.package-lock.json')]) {
        const lockPath = path.join(EXT_ROOT, lock);
        if (!fs.existsSync(lockPath)) { continue; }
        const data = JSON.parse(fs.readFileSync(lockPath, 'utf8'));
        for (const pkg of PACKAGES) {
            if (data.packages) { delete data.packages[`node_modules/${pkg}`]; }
        }
        fs.writeFileSync(lockPath, `${JSON.stringify(data, null, 2)}\n`);
    }
    // Install the new tarballs at once: until then node_modules has no SOM
    // packages, and a build running meanwhile — an install in another
    // terminal, while a session ran `npm run som:pack` on its own — fails with
    // "Cannot find module 'tom_som_typescript_runtime'" (2026-11-06).
    console.log('📦 npm install (the new SOM packages) ...');
    try {
        npm(['install', '--no-audit', '--no-fund'], EXT_ROOT);
    } catch (e) {
        fail(`npm install failed in ${EXT_ROOT}: ${e.message}. node_modules has no SOM packages until it succeeds; run 'npm install' there.`);
    }
    copyCodeSpecsCatalog(aiBuild);
    console.log(`✅ TomSpecs SOM packages ${versions[PACKAGES[0]]} ready in ${path.relative(EXT_ROOT, VENDOR_DIR)}/ and installed`);
}

if (require.main === module) {
    const fromHead = process.argv.includes('--from-head') || process.env.TOM_SOM_FROM_HEAD === '1';
    const source = fromHead ? exportHead(AI_BUILD_CHECKOUT) : AI_BUILD_CHECKOUT;
    if (process.argv.includes('--catalog-only')) {
        copyCodeSpecsCatalog(source);
    } else {
        main(source, packedFromRecord(AI_BUILD_CHECKOUT, fromHead));
    }
}

// The exported names are the constants above, kept in their own case.
// eslint-disable-next-line @typescript-eslint/naming-convention
module.exports = { CATALOG_SOURCE, CATALOG_TARGET, CONTRACT_SOURCE, CONTRACT_TARGET, VOCABULARY_SOURCE, VOCABULARY_TARGET, packedFromRecord, versionMismatchMessage };
