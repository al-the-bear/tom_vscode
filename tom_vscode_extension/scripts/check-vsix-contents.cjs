#!/usr/bin/env node
/**
 * Check that a packaged VSIX is self-contained for the TomSpecs SOM runtime.
 *
 *   node scripts/check-vsix-contents.cjs [path/to/extension.vsix] [--target <platform>]
 *   (default: the newest *.vsix in the extension root)
 *
 * --target: a per-platform VSIX (scripts/vsix-split.cjs, `vsce package
 * --target`): it may carry bin/<platform>/ for that platform only, and the
 * binary report lists that platform (instead of this host).
 *
 * The installed extension must never reach back into an ai_build checkout, so
 * the VSIX has to carry tom_som_typescript_runtime and tom_som_typescript_v0 as
 * real files. vsce packages what it finds in node_modules; a `file:` folder
 * dependency would be a symlink there, which either goes missing from the VSIX
 * or travels as a link that resolves nowhere on another machine.
 *
 * Checked, from the zip's central directory (no unzip, no dependency, the same
 * on every platform):
 *   - every REQUIRED entry is present;
 *   - no entry under the SOM packages is a symlink (a Unix-made zip entry whose
 *     mode is S_IFLNK);
 *   - no symlink anywhere in the VSIX (reported; vsctsa1 forbids them);
 *   - no provider SDK (`node_modules/@anthropic-ai/…`, a bundled Claude CLI):
 *     the extension installs them on request (Provider SDKs page), it never
 *     carries them.
 *
 * Reported, not checked: which Dart-built binaries (tom_bs, tomspecs and the
 * optional md_export) and which tools bundled from the binaries layer — the tom
 * build tools as the last fallback (buildkit, d4rtgen, reflectiongenerator,
 * testkit, issuekit; src/services/buildTools.ts) and typst, md_export's PDF engine
 * the VSIX carries for which platform. A VSIX built without a Dart SDK has none
 * for its host and is still a valid package: the extension then runs without
 * DartScript and CodeSpecs validation on that platform.
 *
 * Exit codes: 0 ok, 1 a check failed (each failure is listed), 2 no VSIX or an
 * unreadable zip.
 */
'use strict';

const fs = require('fs');
const path = require('path');

const EXT_ROOT = path.resolve(__dirname, '..');

/** The Dart-built binaries under bin/<platform>/, reported per platform. */
const DART_BINARIES = ['tom_bs', 'tomspecs', 'md_export'];
/** The tom build tools under bin/<platform>/ (scripts/binaries-layer.cjs tools), reported per platform. */
const BUILD_TOOLS = ['buildkit', 'd4rtgen', 'reflectiongenerator', 'testkit', 'issuekit'];
/** External tools bundled from the binaries layer (binaries-layer.cjs EXTERNAL_TOOLS): typst, md_export's PDF engine. */
const EXTERNAL_TOOLS = ['typst'];
const HOST_PLATFORM = `${process.platform}-${process.arch}`;

/** Entries the extension loads at run time (the SOM and CodeSpecs tools, the tool docs, the merge drivers, …). */
const REQUIRED = [
    'extension/node_modules/tom_som_typescript_runtime/package.json',
    'extension/node_modules/tom_som_typescript_runtime/dist/src/index.js',
    'extension/node_modules/tom_som_typescript_v0/package.json',
    'extension/node_modules/tom_som_typescript_v0/dist/tom_som_typescript_v0.js',
    'extension/node_modules/tom_som_typescript_v0/dist/tom_som_typescript_v0_schemas.js',
    'extension/node_modules/tom_som_typescript_v0/meta/spec_model.meta.json',
    'extension/node_modules/tom_som_typescript_v0/schemas/solution-blueprint/solution-blueprint.1.0.docspecs-schema.yaml',
    'extension/out/services/som-model-service.js',
    'extension/out/services/som-document-store.js',
    'extension/out/services/som-document-io-vscode.js',
    'extension/resources/codespecs/codespecs_areas.json',
    'extension/resources/codespecs/codespecs_derivation_contract.md',
    'extension/resources/codespecs/vocabulary.dart',
    'extension/resources/codespecs/codespecs_prompt.md',
    'extension/resources/codespecs/codespecs_mapping.md',
    'extension/out/services/codespecs-validator.js',
    'extension/out/services/codespecs-contract.js',
    // tomAi_describeTool reads the tool documentation at run time.
    'extension/doc/llm_tools.md',
    'extension/out/tools/describe-tool.js',
    // The page a window shows when a Dart-built binary is missing on its platform
    // (src/handlers/dartBinariesHelp-handler.ts).
    'extension/resources/dart_binaries/missing_dart_binaries.md',
    // The page the Agent SDK transport points to when the provider SDK or its CLI is not installed.
    'extension/resources/agent_sdk/missing_agent_sdk_cli.md',
    // What the Provider SDKs page installs (scripts/build-provider-manifest.cjs) and the page itself.
    'extension/resources/providers/providers.json',
    'extension/media/providerSdks/main.js',
    'extension/out/services/providerInstaller.js',
    // What @T: Setup New Workspace Folder unpacks (scripts/build-workspace-template.cjs).
    'extension/resources/workspace_template.zip',
    // The _ai merge drivers (tom_binaries/merge_drivers/, scripts/copy-merge-drivers.cjs): the migration merges with
    // them and git runs them (src/utils/aiMergeDriversBundle.ts).
    'extension/out/merge_drivers/ai_merge_drivers.cjs',
    'extension/out/merge_drivers/ai_merge_drivers.build.json',
];

const SOM_PREFIXES = [
    'extension/node_modules/tom_som_typescript_runtime/',
    'extension/node_modules/tom_som_typescript_v0/',
];

const S_IFMT = 0o170000;
const S_IFLNK = 0o120000;
const HOST_UNIX = 3;

function newestVsix() {
    const vsix = fs.readdirSync(EXT_ROOT)
        .filter((f) => f.endsWith('.vsix'))
        .map((f) => path.join(EXT_ROOT, f))
        .sort((a, b) => fs.statSync(b).mtimeMs - fs.statSync(a).mtimeMs);
    return vsix[0];
}

/**
 * The zip's central directory: one {name, isSymlink} per entry. Handles the
 * zip64 end record, because a VSIX with node_modules can be large.
 */
function readCentralDirectory(buf) {
    // End of central directory: signature 0x06054b50, within the last 64 KiB.
    let eocd = -1;
    for (let i = buf.length - 22; i >= Math.max(0, buf.length - 65557); i--) {
        if (buf.readUInt32LE(i) === 0x06054b50) { eocd = i; break; }
    }
    if (eocd < 0) { throw new Error('no end-of-central-directory record (not a zip?)'); }
    let count = buf.readUInt16LE(eocd + 10);
    let offset = buf.readUInt32LE(eocd + 16);
    if (count === 0xffff || offset === 0xffffffff) {
        const locator = eocd - 20;
        if (locator < 0 || buf.readUInt32LE(locator) !== 0x07064b50) {
            throw new Error('zip64 values without a zip64 locator');
        }
        const z64 = Number(buf.readBigUInt64LE(locator + 8));
        if (buf.readUInt32LE(z64) !== 0x06064b50) { throw new Error('bad zip64 end record'); }
        count = Number(buf.readBigUInt64LE(z64 + 32));
        offset = Number(buf.readBigUInt64LE(z64 + 48));
    }
    const entries = [];
    let p = offset;
    for (let n = 0; n < count; n++) {
        if (buf.readUInt32LE(p) !== 0x02014b50) { throw new Error(`bad central directory entry #${n}`); }
        const madeBy = buf.readUInt16LE(p + 4) >> 8;
        const nameLen = buf.readUInt16LE(p + 28);
        const extraLen = buf.readUInt16LE(p + 30);
        const commentLen = buf.readUInt16LE(p + 32);
        const mode = buf.readUInt32LE(p + 38) >>> 16;
        const name = buf.toString('utf8', p + 46, p + 46 + nameLen);
        entries.push({ name, isSymlink: madeBy === HOST_UNIX && (mode & S_IFMT) === S_IFLNK });
        p += 46 + nameLen + extraLen + commentLen;
    }
    return entries;
}

/**
 * Which Dart-built binaries the VSIX carries, per platform: the platforms that
 * have a `extension/bin/<platform>/` entry, plus `host` (always listed).
 *
 * @returns {Array<{ platform: string, binaries: Record<string, boolean>, buildTools: Record<string, boolean> }>}
 */
function dartBinaryReport(names, host = HOST_PLATFORM) {
    const platforms = new Set([host]);
    for (const name of names) {
        const m = /^extension\/bin\/([^/]+)\//.exec(name);
        if (m) { platforms.add(m[1]); }
    }
    return [...platforms].sort().map((platform) => {
        const exe = platform.startsWith('win32') ? '.exe' : '';
        const binaries = {};
        for (const bin of DART_BINARIES) { binaries[bin] = names.has(`extension/bin/${platform}/${bin}${exe}`); }
        const buildTools = {};
        for (const tool of [...BUILD_TOOLS, ...EXTERNAL_TOOLS]) { buildTools[tool] = names.has(`extension/bin/${platform}/${tool}${exe}`); }
        return { platform, binaries, buildTools };
    });
}

function printDartBinaryReport(report, host = HOST_PLATFORM, mark = 'this host') {
    console.log('   Dart-built binaries (informational):');
    for (const { platform, binaries } of report) {
        const cells = DART_BINARIES.map((bin) => `${bin} ${binaries[bin] ? '✔' : '— missing'}`).join(', ');
        console.log(`     ${platform}${platform === host ? ` (${mark})` : ''}: ${cells}`);
    }
    console.log('   Build tools, the last fallback (informational):');
    for (const { platform, buildTools } of report) {
        const cells = [...BUILD_TOOLS, ...EXTERNAL_TOOLS].map((tool) => `${tool} ${buildTools && buildTools[tool] ? '✔' : '— missing'}`).join(', ');
        console.log(`     ${platform}${platform === host ? ` (${mark})` : ''}: ${cells}`);
    }
}

/**
 * Entries of provider SDKs the VSIX must not carry (the extension installs
 * them on request; their licences do not let it redistribute them): anything
 * under a provider package prefix, or a Claude CLI bundled as a binary.
 */
const PROVIDER_PREFIXES = ['extension/node_modules/@anthropic-ai/'];

function providerSdkEntries(names) {
    return [...names].filter((n) => PROVIDER_PREFIXES.some((p) => n.startsWith(p)) || /^extension\/bin\/[^/]+\/claude(\.exe)?$/.test(n)).sort();
}

/** Entries under another platform's bin/ folder than `target` (a per-platform VSIX carries its own only). */
function otherPlatformEntries(names, target) {
    return [...names].filter((n) => { const m = /^extension\/bin\/([^/]+)\//.exec(n); return m && m[1] !== target; }).sort();
}

function main() {
    const argv = process.argv.slice(2);
    const ti = argv.indexOf('--target');
    const target = ti >= 0 ? argv[ti + 1] : undefined;
    const file = argv.find((a, i) => !a.startsWith('--') && !(ti >= 0 && i === ti + 1));
    const vsixPath = file ? path.resolve(file) : newestVsix();
    if (!vsixPath || !fs.existsSync(vsixPath)) {
        console.error('❌ No VSIX found. Package the extension first (install_extension.sh).');
        process.exit(2);
    }
    let entries;
    try {
        entries = readCentralDirectory(fs.readFileSync(vsixPath));
    } catch (e) {
        console.error(`❌ ${path.basename(vsixPath)}: ${e.message}`);
        process.exit(2);
    }
    const names = new Set(entries.map((e) => e.name));
    const failures = [];
    for (const required of REQUIRED) {
        if (!names.has(required)) { failures.push(`missing: ${required}`); }
    }
    const providerEntries = providerSdkEntries(names);
    if (providerEntries.length > 0) {
        failures.push(`provider SDK in the VSIX (it is installed on request, never packaged): ${providerEntries.length} entries, e.g. ${providerEntries[0]}`);
    }
    if (target) {
        // A per-platform VSIX (scripts/vsix-split.cjs): bin/ holds that platform only.
        const others = otherPlatformEntries(names, target);
        if (others.length > 0) { failures.push(`another platform's binaries in the ${target} VSIX: ${others.length} entries, e.g. ${others[0]}`); }
    }
    for (const e of entries.filter((x) => x.isSymlink)) {
        const som = SOM_PREFIXES.some((prefix) => e.name.startsWith(prefix));
        failures.push(`symlink${som ? ' in a SOM package' : ''}: ${e.name}`);
    }
    const somFiles = entries.filter((e) => SOM_PREFIXES.some((prefix) => e.name.startsWith(prefix))).length;
    if (failures.length > 0) {
        console.error(`❌ ${path.basename(vsixPath)} is not self-contained:`);
        for (const f of failures) { console.error(`   ${f}`); }
        process.exit(1);
    }
    console.log(`✅ ${path.basename(vsixPath)}: SOM runtime + facade bundled as real files (${somFiles} entries), no symlinks, no provider SDK${target ? `, binaries for ${target} only` : ''}.`);
    printDartBinaryReport(dartBinaryReport(names, target || HOST_PLATFORM), target || HOST_PLATFORM, target ? 'this VSIX\'s platform' : 'this host');
}

if (require.main === module) {
    main();
}

module.exports = { readCentralDirectory, dartBinaryReport, providerSdkEntries, otherPlatformEntries, REQUIRED, BUILD_TOOLS, EXTERNAL_TOOLS, DART_BINARIES };
