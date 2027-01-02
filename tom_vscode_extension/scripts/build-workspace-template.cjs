#!/usr/bin/env node
/**
 * Build the workspace template: the files a new root and its workspace folders
 * are set up from (@T: Setup New Workspace Folder), packed into one zip in two
 * parts (workspace layout BP-22 (a)).
 *
 *   node scripts/build-workspace-template.cjs [--root <dir>] [--workspace <dir>] [--out <zip>] [--copy-to <dir>]
 *   (npm run template:build)
 *
 * **`root/`**, read from the root (`--root`; default the nearest folder above
 * this extension with `.tom/tom_root.yaml`, as the layout resolver finds it):
 *   - .tom/tom_root.yaml, .tom/tom_vscode_extension.json (its repositories and
 *     command lines emptied: genericConfig), .tom/json-schema/workspaces/ (the
 *     schemas the extension does not write itself; its own are generated at
 *     start, utils/generatedSchemas.ts)
 *   - the root guidelines folder (`_agent_guidelines/`, else `_copilot_guidelines/`), its
 *     `aspects/` (aspect choices as guideline files) included, and `_ai/aspect_guidelines/`
 *     with the shared `workspace_agents.md`
 *   - CLAUDE.md, and AGENTS.md as a generic stub the build writes (ROOT_AGENTS_STUB)
 *   - _ai/roles/, role-types/, processes/, schemas/, format-version.yaml,
 *     quests/tomai_introduction/ (without the files its use on this machine writes)
 *   - the root's skills, `.claude/skills/` (vscimpb212: README, install.sh, `_lib`, every `tom_` skill folder with
 *     `tom_setup_workspace`; `node_modules` and `__pycache__` left out), and the schemas they validate
 *     against, `.tom/json-schema/fleet/` and `.tom/json-schema/repos/`. The skills read the workspace's own
 *     setup — `.tom/fleet.yaml` (its machines) and `repos.yaml` (its repositories, the root URL) — which the
 *     template never carries (SETUP_FILES): every skill but tom_clone and tom_setup_workspace stops without it
 *     and names /tom_setup_workspace. An executable source file is packed executable (mode 0755).
 * **`workspace/`**, read from a workspace folder (`--workspace`; default three
 * levels above this extension, the container):
 *   - an empty .tom/
 *   - AGENTS.md (the folder's own rules, packed as its generic part) and
 *     CLAUDE.md, whose import of the shared file is written with the token
 *     `{{root}}` (WORKSPACE_ROOT_TOKEN): `@{{root}}/_agent_guidelines/workspace_agents.md`;
 *     Setup replaces it with the path from the new workspace folder to its root
 *   - the workspace guidelines folder, without the transition copies of root
 *     guidelines (a file the root's guidelines folder has at the same path,
 *     except index.md): the root part carries those, and links to them point
 *     to the root's copy through the token
 * plus `root/.tom/workspace_template.json` (TEMPLATE_INFO_PATH): the template's
 * type, version, the parts with their files, and the token.
 *
 * Markdown is packed without its `<!-- workspace-specific -->` blocks and without
 * list items / table rows linking to a left-out file (templateFileData).
 * `.github/copilot-instructions.md` is not packed.
 *
 * Every rule heading's bracket (`## [file.md § n] …`) in the packed Markdown must
 * name a file inside the template (checkRuleBrackets): a workspace-part file in the
 * workspace guidelines, the root's guidelines or the root's documents, a root-part
 * file in the root's — the lookup tomAi_readGlobalGuideline makes. One that names
 * nothing stops the build.
 *
 * No packed text file may name this fleet (checkPrivateNames, over both parts): the private names of the building
 * root's own `.tom/fleet.yaml` — its hosts, users, addresses, roots, `private_names` — as the skills' own release check
 * derives them (`python3 .claude/skills/_lib/fleet_setup.py private-re <root>`); the generic placeholder
 * `/Users/me/` of the examples is allowed. A root without that file, or without python3, has no
 * names to check, and the build says so.
 *
 * Before writing, every file is checked: inside its part's list, nothing personal
 * or machine-bound (`config/extension_config.<host>.<quest>.yaml`, `session-todo.*`, a
 * `history/` folder; in the introduction quest these are left out instead) and
 * no literal secret in any text file (an Anthropic key `sk-ant-…`, a GitHub
 * token `ghp_…` / `github_pat_…`, a Telegram bot token `<digits>:<35 chars>`).
 * A finding stops the build and writes nothing.
 *
 * The zip goes to resources/workspace_template.zip (packed into the VSIX);
 * `--copy-to` also writes it there. It is deterministic: entries sorted, fixed
 * times, so unchanged sources give the same bytes. Node only (zlib, an own
 * CRC-32). The extension reads it with src/utils/zipArchive.ts.
 *
 * Exit codes: 0 written, 1 a check refused the content or a source is missing.
 */
'use strict';

const fs = require('fs');
const path = require('path');
const zlib = require('zlib');

const EXT_ROOT = path.resolve(__dirname, '..');
const DEFAULT_WORKSPACE = path.resolve(EXT_ROOT, '..', '..', '..');
const DEFAULT_OUT = path.join(EXT_ROOT, 'resources', 'workspace_template.zip');

/** The nearest folder at or above `from` with `.tom/tom_root.yaml`; `from`'s workspace default when there is none. */
function findRoot(from) {
    for (let dir = path.resolve(from); ; dir = path.dirname(dir)) {
        if (fs.existsSync(path.join(dir, '.tom', 'tom_root.yaml'))) { return dir; }
        if (path.dirname(dir) === dir) { return undefined; }
    }
}

/** The template's format version: 2 = the two parts. */
const TEMPLATE_VERSION = 2;
const TEMPLATE_TYPE = 'dart';
/** Where the template describes itself (inside the root part). */
const TEMPLATE_INFO_PATH = 'root/.tom/workspace_template.json';
/** The token the workspace part's CLAUDE.md names the root by. */
const WORKSPACE_ROOT_TOKEN = '{{root}}';

/** The root's AGENTS.md as the template carries it: the root's own rules are the new root's to write. */
const ROOT_AGENTS_STUB = [
    '# AGENTS.md — this root',
    '',
    'The rules for every session under this root. What every Tom workspace has in common is in',
    '`_agent_guidelines/workspace_agents.md`, which CLAUDE.md imports together with this file.',
    '',
    'Write the rules of this root below: what holds for every workspace folder under it.',
    '',
    '## How to commit and push',
    '',
    '*When* to commit is the aspect guideline `commit` in the prompt (`per-todo`, `per-group`, `none`);',
    'when no `commit` guideline is in the prompt, commit and push at the end of every prompt. *How*:',
    'commit your own changes by path (`git commit --only -- <paths>`, never `git add -A` or',
    '`git commit -a`), each repository on its own, and push each.',
    '',
].join('\n');

/** The guidelines folder of `dir`: `_agent_guidelines` before `_copilot_guidelines`; undefined without one. */
function guidelinesFolderOf(dir) {
    return ['_agent_guidelines', '_copilot_guidelines'].find((n) => fs.existsSync(path.join(dir, n)));
}

/**
 * What each part carries, relative to its source folder. `optional`: packed
 * when present, named when not; `generated`: the build writes it (`data`).
 */
/** The workspace aspect level's files and the CLAUDE aspects template, in each part when the folder has them (gsel27). */
const WORKSPACE_ASPECT_FILES = [
    { path: 'workspace_aspects.md', kind: 'file', optional: true },
    { path: 'workspace_aspects.yaml', kind: 'file', optional: true },
    { path: 'CLAUDE-aspects-template.md', kind: 'file', optional: true },
];

/** The workspace part's files whose `@<path>` lines may import from the root: CLAUDE.md and its aspects template, the workspace aspect file. */
const ROOT_IMPORTING_FILES = new Set(['CLAUDE.md', 'CLAUDE-aspects-template.md', 'workspace_aspects.md']);

function partSources(rootDir) {
    const rootGuidelines = guidelinesFolderOf(rootDir) ?? '_agent_guidelines';
    return {
        root: [
            { path: '.tom/tom_root.yaml', kind: 'file' },
            { path: '.tom/tom_vscode_extension.json', kind: 'file' },
            // The schema of _ai/workspaces/<workspace>.yaml (vscimpb144); the extension's own schemas are generated at start.
            { path: '.tom/json-schema/workspaces', kind: 'dir', optional: true },
            { path: rootGuidelines, kind: 'dir' },
            { path: `${rootGuidelines}/workspace_agents.md`, kind: 'file' },
            // Aspect choices as guideline files (gsel17): packed with the guidelines; named so a template without them says so.
            { path: `${rootGuidelines}/aspects`, kind: 'dir', optional: true },
            { path: 'CLAUDE.md', kind: 'file' },
            // The workspace aspect level and the CLAUDE.md for Claude Code on its own (gsel26 / gsel27).
            ...WORKSPACE_ASPECT_FILES,
            { path: 'AGENTS.md', kind: 'file', generated: ROOT_AGENTS_STUB },
            { path: '_ai/roles', kind: 'dir' },
            { path: '_ai/role-types', kind: 'dir', optional: true },
            { path: '_ai/processes', kind: 'dir' },
            // The aspect definitions (aspect.yaml) and own texts the guideline files belong to.
            { path: '_ai/aspect_guidelines', kind: 'dir', optional: true },
            { path: '_ai/schemas', kind: 'dir' },
            { path: '_ai/format-version.yaml', kind: 'file' },
            // A quest that is used on this machine collects files of its use: left out, not refused.
            { path: '_ai/quests/tomai_introduction', kind: 'dir', optional: true, leaveOutUse: true },
            // The root's skills (vscimpb212) and the schemas they validate the workspace's setup files against.
            { path: '.claude/skills', kind: 'dir', optional: true },
            { path: '.tom/json-schema/fleet', kind: 'dir', optional: true },
            { path: '.tom/json-schema/repos', kind: 'dir', optional: true },
        ],
        workspace: [
            { path: '.tom', kind: 'emptyDir' },
            { path: 'AGENTS.md', kind: 'file' },
            { path: 'CLAUDE.md', kind: 'file' },
            ...WORKSPACE_ASPECT_FILES,
            { path: '_copilot_guidelines', kind: 'dir', alt: '_agent_guidelines' },
        ],
    };
}

/** The files a quest's use writes into its folder, relative to the quest folder. */
const QUEST_USE_RULES = [
    /^history\//,
    /^session-todo[^/]*$/,
    /^config\/extension_config\.[^/]+\.[^/]+\.yaml$/,
    /^config\/process-state\.[^/]+\.yaml$/,
];

/** The config inside the template (root part). */
const CONFIG_PATH = '.tom/tom_vscode_extension.json';

/**
 * The template's copy of the workspace config: the live config without what is
 * this workspace's own — the issue and test panels' repositories
 * (`issuePanels.*.additionalRepos` / `excludeRepos`) and the command lines
 * (`commandlines`) are emptied; everything else is kept as it is. The live
 * file is not changed. Same 2-space JSON and final newline as the source.
 * @param {Buffer} data
 */
/** The configuration schema: the template's config keeps only the keys it declares. */
const CONFIG_SCHEMA_FILE = path.join(__dirname, '..', 'src', 'config', 'tom_vscode_extension.schema.json');

const isPlainObject = (v) => typeof v === 'object' && v !== null && !Array.isArray(v);

/** `node` with its `$ref` (to `#/…`) followed. */
function resolveSchemaRef(node, root) {
    let cur = node;
    for (let i = 0; isPlainObject(cur) && typeof cur.$ref === 'string' && i < 10; i++) {
        let target = root;
        for (const seg of cur.$ref.replace(/^#\//, '').split('/')) { target = isPlainObject(target) ? target[seg] : undefined; }
        cur = target;
    }
    return cur;
}

/**
 * `value` without the keys its schema does not declare (an object with `properties`; a map, whose
 * `additionalProperties` is a schema, keeps every key). Such a key is one the extension does not read — an older
 * place it no longer reads, or a misspelt one — and a new workspace should not start with it.
 */
function withoutUnknownKeys(value, node, root) {
    const n = resolveSchemaRef(node, root);
    if (!isPlainObject(value) || !isPlainObject(n)) { return value; }
    const props = isPlainObject(n.properties) ? n.properties : null;
    const free = isPlainObject(n.additionalProperties) ? n.additionalProperties : null;
    if (!props && !free) { return value; }
    const out = {};
    for (const [k, v] of Object.entries(value)) {
        if (props && k in props) { out[k] = withoutUnknownKeys(v, props[k], root); } else if (free) { out[k] = withoutUnknownKeys(v, free, root); } else if (!props) { out[k] = v; }
    }
    return out;
}

function genericConfig(data) {
    const text = data.toString('utf8');
    const schema = JSON.parse(fs.readFileSync(CONFIG_SCHEMA_FILE, 'utf8'));
    const config = withoutUnknownKeys(JSON.parse(text), schema, schema);
    for (const panel of Object.values(config.issuePanels ?? {})) {
        if (!panel || typeof panel !== 'object') { continue; }
        if (Array.isArray(panel.additionalRepos)) { panel.additionalRepos = []; }
        if (Array.isArray(panel.excludeRepos)) { panel.excludeRepos = []; }
    }
    if (Array.isArray(config.commandlines)) { config.commandlines = []; }
    // The networks the root's MCP servers serve without the key are its fleet's (a VPN range): a new root trusts
    // only its own machine until it names its own (vscimpb215).
    if (config.mcpServer && typeof config.mcpServer === 'object') {
        delete config.mcpServer.keylessNetworks;
        if (!Object.keys(config.mcpServer).length) { delete config.mcpServer; }
    }
    return Buffer.from(JSON.stringify(config, null, 2) + (text.endsWith('\n') ? '\n' : ''), 'utf8');
}

/** Text without its `<!-- workspace-specific -->` blocks (markers included); throws on unbalanced markers. */
function stripWorkspaceSpecific(text, file) {
    const out = [];
    let open = 0;
    text.split('\n').forEach((line, i) => {
        if (SPECIFIC_OPEN.test(line)) {
            if (open) { throw new Error(`${file}:${i + 1}: <!-- workspace-specific --> inside an open one (line ${open})`); }
            open = i + 1;
            return;
        }
        if (SPECIFIC_CLOSE.test(line)) {
            if (!open) { throw new Error(`${file}:${i + 1}: <!-- /workspace-specific --> without an opening marker`); }
            open = 0;
            return;
        }
        if (!open) { out.push(line); }
    });
    if (open) { throw new Error(`${file}:${open}: <!-- workspace-specific --> never closed`); }
    return out.join('\n').replace(/\n{3,}/g, '\n\n');
}

/** Text without its list items and table rows that link to one of `excluded` (paths relative to the workspace). */
function dropLinksTo(text, file, excluded) {
    const dir = path.posix.dirname(file);
    const targets = (line) => [...line.matchAll(/\]\(([^)#\s]+)(?:#[^)]*)?\)/g)]
        .map((m) => m[1])
        .filter((t) => !/^[a-z]+:/i.test(t))
        .map((t) => path.posix.normalize(path.posix.join(dir, decodeURI(t))));
    return text.split('\n')
        .filter((line) => !(/^\s*(?:[-*+] |\d+\. |\|)/.test(line) && targets(line).some((t) => excluded.has(t))))
        .join('\n');
}

/** Files never worth carrying (OS litter, VCS folders, Python byte code). */
const IGNORED_NAMES = new Set(['.DS_Store', 'Thumbs.db', '.git', 'node_modules', '__pycache__']);
const IGNORED_EXTENSIONS = new Set(['.pyc']);

/**
 * Files of the sources that are this workspace's own and stay out of the
 * template: the guidelines on this workspace's projects and its `_bin/` checks
 * (the template carries no `_bin/`), the guidelines that only point into this
 * workspace's packages, and the Tom analyzer's schema. Passages of other files that point into this workspace are
 * marked `<!-- workspace-specific -->` in the files themselves. List items and table rows linking to them are
 * dropped from the packed Markdown (dropLinksTo).
 */
const EXCLUDED_PATHS = withGuidelineAliases([
    '_copilot_guidelines/projects_and_repos.md',
    '_copilot_guidelines/workspace_checks.md',
    // Written around this workspace's packages: the D4rt pointer files, and the
    // README guideline whose exemplars are this workspace's D4rt files.
    '_copilot_guidelines/component_module_readme_example.md',
    '_copilot_guidelines/d4rt/BRIDGING_GUIDE.md',
    '_copilot_guidelines/d4rt/generator_strategies.md',
    '_copilot_guidelines/d4rt/d4rt_interpreter_vs_d4rt_generator.md',
    '_ai/schemas/yaml/tom_analyzer_analysis.schema.json',
    // The layout guard's exceptions are this _ai's own paths (its quests' old files); a new root's _ai has none, and
    // the guard and the sweep read a missing list as empty.
    '_ai/schemas/ai_layout_exceptions.txt',
    // This workspace's D4rt rules as an aspect choice (gsel24): they named this workspace's packages
    // (inside the workspace-specific block of AGENTS.md before), so the template leaves them out.
    '_copilot_guidelines/aspects/d4rt/rules.md',
    '_ai/aspect_guidelines/d4rt/aspect.yaml',
    // The fleet rules as an aspect choice (gsel24): this root's machines and repositories (the root's
    // AGENTS.md, which the template carries as a stub), so the template leaves the aspect out.
    '_agent_guidelines/aspects/fleet/rules.md',
    '_ai/aspect_guidelines/fleet/aspect.yaml',
    // The TypeScript rules of this workspace's VS Code extension (gsel25): its only choice, so the aspect stays out too.
    '_copilot_guidelines/aspects/js_ts/vscode_extension.md',
    '_ai/aspect_guidelines/js_ts/aspect.yaml',
    // The index group of this workspace's _bin/ checks (gsel26): all of it is workspace-specific.
    '_copilot_guidelines/index_checks_group.md',
    '_copilot_guidelines/aspects/index_checks/all.md',
    '_ai/aspect_guidelines/index_checks/aspect.yaml',
]);

/**
 * The excluded paths with each workspace guideline named under both folder
 * names: the workspace guidelines folder is `_agent_guidelines/` (the older
 * `_copilot_guidelines/` still read), and the part walks the one that exists.
 */
function withGuidelineAliases(paths) {
    const out = new Set(paths);
    for (const p of paths) { if (p.startsWith('_copilot_guidelines/')) { out.add(`_agent_guidelines/${p.slice('_copilot_guidelines/'.length)}`); } }
    return out;
}

/** Markdown between these marker lines is this workspace's own: the template leaves it out (CLAUDE.md, AGENTS.md, guidelines). */
const SPECIFIC_OPEN = /^\s*<!--\s*workspace-specific\s*-->\s*$/;
const SPECIFIC_CLOSE = /^\s*<!--\s*\/workspace-specific\s*-->\s*$/;

/** Paths that are personal or bound to one machine. */
const PERSONAL_PATH_RULES = [
    { re: /(^|\/)extension_config\.[^/]+\.[^/]+\.yaml$/, what: 'a host-specific quest config (extension_config.<host>.<quest>.yaml)' },
    { re: /(^|\/)session-todo[^/]*$/, what: 'a session todo file (session-todo.*)' },
    { re: /(^|\/)history\//, what: 'a history folder' },
];

/**
 * A workspace's own setup (vscimpb212): what the skills read of the user's machines and repositories. Never packed,
 * whatever the lists say.
 */
const SETUP_FILES = new Set(['.tom/fleet.yaml', '.tom/machine_id', 'repos.yaml']);

/** The generic placeholder of the examples (`/Users/me/Code/root`), allowed by the private-name check. */
const PRIVATE_NAME_PLACEHOLDERS = [/^\/Users\/me\/$/];

/**
 * The private names of the building root's fleet as one regular expression (vscimpb212): the skills' own derivation
 * from `.tom/fleet.yaml` (`fleet_setup.py private-re`, what tom_release refuses). Undefined, with the reason, when
 * the root has no fleet file, no skills or no python3.
 * @returns {{ re?: RegExp, reason?: string }}
 */
function privateNamesOf(rootDir) {
    const script = path.join(rootDir, '.claude', 'skills', '_lib', 'fleet_setup.py');
    if (!fs.existsSync(path.join(rootDir, '.tom', 'fleet.yaml'))) { return { reason: 'the root has no .tom/fleet.yaml' }; }
    if (!fs.existsSync(script)) { return { reason: 'the root has no .claude/skills/_lib/fleet_setup.py' }; }
    try {
        const out = require('child_process').execFileSync('python3', [script, 'private-re', rootDir], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
        return out ? { re: new RegExp(out) } : { reason: 'the fleet file names no private names' };
    } catch (e) {
        return { reason: `fleet_setup.py private-re failed: ${String(e.message || e).split('\n')[0]}` };
    }
}

/**
 * The packed text files that name this fleet (vscimpb212, every text file of both parts since vscimpb213): each line
 * matching `re` (the placeholder aside).
 * @param {Array<{ path: string, data: Buffer }>} entries
 * @param {RegExp | undefined} re
 */
function checkPrivateNames(entries, re) {
    if (!re) { return []; }
    const global = new RegExp(re.source, re.flags.includes('g') ? re.flags : `${re.flags}g`);
    const findings = [];
    for (const e of entries) {
        if (e.path.endsWith('/') || !TEXT_EXTENSIONS.has(path.extname(e.path))) { continue; }
        e.data.toString('utf8').split('\n').forEach((line, i) => {
            for (const m of line.matchAll(global)) {
                if (PRIVATE_NAME_PLACEHOLDERS.some((p) => p.test(m[0]))) { continue; }
                findings.push(`${e.path}:${i + 1}: names this fleet (${m[0]})`);
                return;
            }
        });
    }
    return findings;
}

/** The skills' Markdown whose links may name the root's own documents (vscimpb212). */
const SKILLS_MARKDOWN = /^root\/\.claude\/skills\/.+\.md$/;

/**
 * A link in the skills' Markdown to a file the template does not carry (the root's own documents, its setup files)
 * is written as its text: the skills' documentation names them, a new root has none of them (vscimpb212).
 * @param {Array<{ path: string, data: Buffer }>} entries all entries of the template
 */
function unlinkUnpacked(entries) {
    const all = new Set(entries.map((e) => e.path.replace(/\/$/, '')));
    for (const e of entries) {
        if (!SKILLS_MARKDOWN.test(e.path)) { continue; }
        let fence = false;
        const lines = e.data.toString('utf8').split('\n').map((line) => {
            if (/^\s*```/.test(line)) { fence = !fence; return line; }
            if (fence) { return line; }
            return line.replace(/\[([^\]]*)\]\(([^)#\s]+)(#[^)]*)?\)/g, (whole, label, target) => {
                if (/^[a-z]+:/i.test(target)) { return whole; }
                const resolved = path.posix.normalize(path.posix.join(path.posix.dirname(e.path), decodeURI(target))).replace(/\/$/, '');
                if (all.has(resolved) || [...all].some((p) => p.startsWith(`${resolved}/`))) { return whole; }
                return label;
            });
        });
        e.data = Buffer.from(lines.join('\n'), 'utf8');
    }
}

/** Literal secrets: the config names environment variables instead. */
const SECRET_RULES = [
    { re: /sk-ant-[A-Za-z0-9_-]{20,}/, what: 'an Anthropic API key (sk-ant-…)' },
    { re: /\bghp_[A-Za-z0-9]{30,}/, what: 'a GitHub token (ghp_…)' },
    { re: /\bgithub_pat_[A-Za-z0-9_]{20,}/, what: 'a GitHub token (github_pat_…)' },
    { re: /\b\d{8,10}:[A-Za-z0-9_-]{35}\b/, what: 'a Telegram bot token (<digits>:<35 chars>)' },
];

const TEXT_EXTENSIONS = new Set(['.md', '.json', '.yaml', '.yml', '.txt', '.ts', '.js', '.cjs', '.dart', '.sh', '.ps1', '.py', '.code-workspace', '']);

/** Every file under `rel` (a directory, symlinks followed), posix paths relative to the workspace, sorted. */
function walk(root, rel) {
    const out = [];
    const visit = (r) => {
        for (const name of fs.readdirSync(path.join(root, r)).sort()) {
            if (IGNORED_NAMES.has(name) || IGNORED_EXTENSIONS.has(path.extname(name))) { continue; }
            const childRel = `${r}/${name}`;
            const st = fs.statSync(path.join(root, childRel));
            if (st.isDirectory()) { visit(childRel); } else if (st.isFile()) { out.push(childRel); }
        }
    };
    visit(rel);
    return out;
}

// ── Zip writing ───────────────────────────────────────────────────────────────

const CRC_TABLE = (() => {
    const t = new Uint32Array(256);
    for (let n = 0; n < 256; n++) {
        let c = n;
        for (let k = 0; k < 8; k++) { c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; }
        t[n] = c >>> 0;
    }
    return t;
})();

function crc32(buf) {
    let c = 0xffffffff;
    for (let i = 0; i < buf.length; i++) { c = CRC_TABLE[(c ^ buf[i]) & 0xff] ^ (c >>> 8); }
    return (c ^ 0xffffffff) >>> 0;
}

/** A fixed DOS date and time (2026-01-01 00:00), so the zip does not change with file times. */
const DOS_TIME = 0;
const DOS_DATE = ((2026 - 1980) << 9) | (1 << 5) | 1;

/**
 * A zip of `entries` (deflated; stored when deflate does not help), UTF-8 names,
 * Unix mode 0644. Small enough for the classic format (no zip64).
 * @param {Array<{ path: string, data: Buffer }>} entries
 */
function writeZip(entries) {
    const locals = [];
    const centrals = [];
    let offset = 0;
    for (const e of entries) {
        const name = Buffer.from(e.path, 'utf8');
        const deflated = zlib.deflateRawSync(e.data, { level: 9 });
        const stored = deflated.length >= e.data.length;
        const body = stored ? e.data : deflated;
        const crc = crc32(e.data);
        const local = Buffer.alloc(30);
        local.writeUInt32LE(0x04034b50, 0);
        local.writeUInt16LE(20, 4);
        local.writeUInt16LE(0x0800, 6); // UTF-8 names
        local.writeUInt16LE(stored ? 0 : 8, 8);
        local.writeUInt16LE(DOS_TIME, 10);
        local.writeUInt16LE(DOS_DATE, 12);
        local.writeUInt32LE(crc, 14);
        local.writeUInt32LE(body.length, 18);
        local.writeUInt32LE(e.data.length, 22);
        local.writeUInt16LE(name.length, 26);
        locals.push(local, name, body);
        const central = Buffer.alloc(46);
        central.writeUInt32LE(0x02014b50, 0);
        central.writeUInt16LE((3 << 8) | 20, 4); // made by Unix
        central.writeUInt16LE(20, 6);
        central.writeUInt16LE(0x0800, 8);
        central.writeUInt16LE(stored ? 0 : 8, 10);
        central.writeUInt16LE(DOS_TIME, 12);
        central.writeUInt16LE(DOS_DATE, 14);
        central.writeUInt32LE(crc, 16);
        central.writeUInt32LE(body.length, 20);
        central.writeUInt32LE(e.data.length, 24);
        central.writeUInt16LE(name.length, 28);
        central.writeUInt32LE(((e.executable ? 0o100755 : 0o100644) << 16) >>> 0, 38);
        central.writeUInt32LE(offset, 42);
        centrals.push(central, name);
        offset += local.length + name.length + body.length;
    }
    const cd = Buffer.concat(centrals);
    const eocd = Buffer.alloc(22);
    eocd.writeUInt32LE(0x06054b50, 0);
    eocd.writeUInt16LE(entries.length, 8);
    eocd.writeUInt16LE(entries.length, 10);
    eocd.writeUInt32LE(cd.length, 12);
    eocd.writeUInt32LE(offset, 16);
    return Buffer.concat([...locals, cd, eocd]);
}


// ── The build ─────────────────────────────────────────────────────────────────

/**
 * The workspace part's CLAUDE.md: its import of the root's shared rules
 * (`@<path>/<guidelines>/workspace_agents.md`, any path) written with the
 * root token, so Setup can point it at the new folder's root.
 */
function tokenizeRootImport(text, rootRel) {
    let out = text.replace(/^@(?:[^\s]*\/)?(_agent_guidelines|_copilot_guidelines)\/workspace_agents\.md\s*$/gm,
        (_m, folder) => `@${WORKSPACE_ROOT_TOKEN}/${folder}/workspace_agents.md`);
    // Any other import of a root file (gsel27): the workspace folder's path to the root becomes the token.
    if (rootRel && rootRel !== '.') {
        const prefix = `@${rootRel}/`;
        out = out.split('\n').map((line) => (line.startsWith(prefix) ? `@${WORKSPACE_ROOT_TOKEN}/${line.slice(prefix.length)}` : line)).join('\n');
    }
    return out;
}

/**
 * `@<path>` import lines naming a file of `rewrites` (a transition copy the
 * part leaves out) pointed at the root's copy, `@{{root}}/…` (gsel27).
 */
function rewriteImports(text, file, rewrites) {
    const dir = path.posix.dirname(file);
    return text.split('\n').map((line) => {
        const m = /^@(\S+)\s*$/.exec(line);
        if (!m || m[1].startsWith(WORKSPACE_ROOT_TOKEN) || m[1].startsWith('~') || m[1].startsWith('/')) { return line; }
        const to = rewrites.get(path.posix.normalize(path.posix.join(dir, m[1])));
        return to ? `@${to}` : line;
    }).join('\n');
}

/**
 * Links to the files of `rewrites` (paths in the part) pointed at their new
 * target (`{{root}}/<root guidelines>/<file>`, relative to the linking file).
 */
function rewriteLinks(text, file, rewrites) {
    const dir = path.posix.dirname(file);
    return text.replace(/\]\(([^)#\s]+)((?:#[^)]*)?)\)/g, (m, target, anchor) => {
        if (/^[a-z]+:/i.test(target)) { return m; }
        const resolved = path.posix.normalize(path.posix.join(dir, decodeURI(target)));
        const to = rewrites.get(resolved);
        return to ? `](${path.posix.relative(dir, to)}${anchor})` : m;
    });
}

/**
 * The workspace guidelines index with a link to the root's index (through the
 * root token), under its "Root guidelines" heading, else at its end; kept as
 * it is when it links one already.
 */
function withRootIndexLink(text) {
    if (/\]\([^)]*_agent_guidelines\/index\.md\)/.test(text)) { return text; }
    const line = `The guidelines every workspace folder shares are indexed in the root's [_agent_guidelines/index.md](../${WORKSPACE_ROOT_TOKEN}/_agent_guidelines/index.md).`;
    const heading = /^## Root guidelines[ \t]*$/m;
    if (heading.test(text)) { return text.replace(heading, (h) => `${h}\n\n${line}`); }
    return `${text.replace(/\n*$/, '')}\n\n${line}\n`;
}

/**
 * A source file as the template packs it: the config through genericConfig;
 * Markdown without its workspace-specific blocks and its links to `excluded`
 * files; the workspace CLAUDE.md with the root token; everything else as it is.
 * @param {string} file path relative to the part's source folder (posix)
 * @param {Buffer} data
 * @param {Set<string>} [excluded] files left out of the part (default EXCLUDED_PATHS)
 * @param {'root' | 'workspace'} [part]
 * @param {Map<string, string>} [rewrites] link targets (paths in the part) to point elsewhere: the transition copies, onto the root's
 * @param {string} [rootRel] the workspace folder's path to the root (`../../..`): its imports of root files become `{{root}}/…`
 */
function templateFileData(file, data, excluded = EXCLUDED_PATHS, part, rewrites, rootRel) {
    if (file === CONFIG_PATH) { return genericConfig(data); }
    // Its schema line names this folder's depth below the root (gsel27): the unpacked folder may sit at another.
    if (part === 'workspace' && file === 'workspace_aspects.yaml') { return Buffer.from(data.toString('utf8').replace(/^# yaml-language-server:.*\n/m, ''), 'utf8'); }
    if (!file.endsWith('.md')) { return data; }
    let text = stripWorkspaceSpecific(data.toString('utf8'), file);
    text = dropLinksTo(text, file, excluded);
    if (rewrites && rewrites.size > 0) { text = rewriteImports(rewriteLinks(text, file, rewrites), file, rewrites); }
    if (part === 'workspace' && ROOT_IMPORTING_FILES.has(file)) { text = tokenizeRootImport(text, rootRel); }
    if (part === 'workspace' && /^_(agent|copilot)_guidelines\/index\.md$/.test(file)) { text = withRootIndexLink(text); }
    return Buffer.from(text, 'utf8');
}

/**
 * The files of one part.
 * @returns {{ files: Array<{ path: string, generated?: string }>, dirs: string[], missing: string[], skipped: string[], leftOut: string[], excluded: Set<string>, rewrites: Map<string, string> }}
 */
function collectPart(part, dir, sources, rootDir) {
    const files = [];
    const dirs = [];
    const missing = [];
    const skipped = [];
    const leftOut = [];
    const excluded = new Set(EXCLUDED_PATHS);
    const rewrites = new Map();
    // Transition copies: a workspace guideline the root's guidelines folder has at the same path (its index aside).
    const rootGuidelines = guidelinesFolderOf(rootDir);
    for (const src of sources) {
        if (src.generated !== undefined) { files.push({ path: src.path, generated: src.generated }); continue; }
        if (src.kind === 'emptyDir') { dirs.push(src.path); continue; }
        let rel = src.path;
        if (!fs.existsSync(path.join(dir, rel)) && src.alt && fs.existsSync(path.join(dir, src.alt))) { rel = src.alt; }
        if (!fs.existsSync(path.join(dir, rel))) { (src.optional ? skipped : missing).push(`${part}/${src.path}`); continue; }
        if (src.kind !== 'dir') { files.push({ path: rel }); continue; }
        for (const f of walk(dir, rel)) {
            if (EXCLUDED_PATHS.has(f)) { continue; }
            const inSource = f.slice(rel.length + 1);
            if (part === 'workspace' && rootGuidelines && inSource !== 'index.md'
                && /^_(agent|copilot)_guidelines$/.test(rel) && fs.existsSync(path.join(rootDir, rootGuidelines, inSource))) {
                // Not packed; links to it point to the root's copy.
                rewrites.set(f, `${WORKSPACE_ROOT_TOKEN}/${rootGuidelines}/${inSource}`);
                continue;
            }
            if (src.leaveOutUse && QUEST_USE_RULES.some((re) => re.test(inSource))) { leftOut.push(f); } else { files.push({ path: f }); }
        }
    }
    const seen = new Set();
    const unique = files.filter((f) => (seen.has(f.path) ? false : (seen.add(f.path), true))).sort((a, b) => (a.path < b.path ? -1 : 1));
    return { files: unique, dirs, missing, skipped, leftOut, excluded, rewrites };
}

/** Whether `rel` (a zip path, with its part) is inside what the parts allow. */
function isAllowed(rel, sources) {
    if (rel === TEMPLATE_INFO_PATH) { return true; }
    const m = /^(root|workspace)\/(.*)$/.exec(rel);
    if (!m) { return false; }
    const inPart = m[2].replace(/\/$/, '');
    return sources[m[1]].some((s) => {
        const names = [s.path, ...(s.alt ? [s.alt] : [])];
        return names.some((n) => (s.kind === 'dir' ? inPart.startsWith(`${n}/`) : inPart === n));
    });
}

/**
 * The findings over the entries to pack: outside the parts' lists, personal
 * paths, literal secrets in text files. Empty when the template may be written.
 * @param {Array<{ path: string, data: Buffer }>} entries zip paths with their part
 */
function checkTemplate(entries, sources = partSources(findRoot(EXT_ROOT) ?? DEFAULT_WORKSPACE)) {
    const findings = [];
    for (const e of entries) {
        if (SETUP_FILES.has(e.path.replace(/^(root|workspace)\//, ''))) { findings.push(`${e.path}: the workspace's own setup (never in the template)`); continue; }
        if (!isAllowed(e.path, sources)) { findings.push(`${e.path}: outside the template's list`); continue; }
        for (const rule of PERSONAL_PATH_RULES) {
            if (rule.re.test(e.path)) { findings.push(`${e.path}: ${rule.what}`); }
        }
        if (TEXT_EXTENSIONS.has(path.extname(e.path))) {
            const text = e.data.toString('utf8');
            for (const rule of SECRET_RULES) {
                if (rule.re.test(text)) { findings.push(`${e.path}: contains ${rule.what}`); }
            }
        }
    }
    return findings;
}

/** A rule heading: `## [file.md § 3] The rule` (workspace_agents.md, "Reading a rule's detail file"). */
const RULE_HEADING = /^#{1,6}\s+\[([^\]]+)\]/;

/**
 * The rule headings of the packed Markdown whose bracket names no file inside the template (vscimpb204): a bracket
 * names its detail file (and a section after `§`), looked up as tomAi_readGlobalGuideline does — in the workspace
 * folder's guidelines, then the root's, then the root's own documents; a name with a `/` as a path relative to a
 * guidelines folder or the root. A workspace-part file resolves in both parts, a root-part file in the root part
 * only (a root without workspace folders must stand on its own). A `local:` bracket names a guideline of a project
 * (`[local:<project path>/_agent_guidelines/<file>]`, aog4), which the template carries none of: it belongs inside
 * `<!-- workspace-specific -->` markers. Fenced code is not read. Empty when every bracket resolves.
 * @param {Array<{ path: string, data: Buffer }>} entries zip paths with their part
 */
function checkRuleBrackets(entries) {
    const md = entries.filter((e) => e.path.endsWith('.md') && !e.path.endsWith('/'));
    const isGuidelines = (rel) => /^(_agent_guidelines|_copilot_guidelines)\//.test(rel);
    /** Per part: the guideline files (path below the guidelines folder) and the top-level documents. */
    const index = { root: { guidelines: new Set(), docs: new Set() }, workspace: { guidelines: new Set(), docs: new Set() } };
    for (const e of md) {
        const slash = e.path.indexOf('/');
        const part = e.path.slice(0, slash);
        const rel = e.path.slice(slash + 1);
        if (!index[part]) { continue; }
        if (isGuidelines(rel)) { index[part].guidelines.add(rel.slice(rel.indexOf('/') + 1)); } else { index[part].docs.add(rel); }
    }
    const names = (set) => new Set([...set].map((p) => p.split('/').pop()));
    const has = (part, target) => {
        const ix = index[part];
        if (target.includes('/')) {
            const t = target.replace(/^(_agent_guidelines|_copilot_guidelines)\//, '');
            return ix.guidelines.has(t) || ix.docs.has(target);
        }
        // A bare name: a guideline file of that name at any depth, or a top-level document of the root.
        return names(ix.guidelines).has(target) || (part === 'root' && [...ix.docs].some((d) => !d.includes('/') && d === target));
    };
    const findings = [];
    for (const e of md) {
        const part = e.path.slice(0, e.path.indexOf('/'));
        if (!index[part]) { continue; }
        let inFence = false;
        e.data.toString('utf8').split('\n').forEach((line, i) => {
            if (/^\s*(```|~~~)/.test(line)) { inFence = !inFence; return; }
            if (inFence) { return; }
            const m = RULE_HEADING.exec(line);
            if (!m) { return; }
            const target = m[1].split('§')[0].trim();
            if (target.startsWith('local:')) {
                findings.push(`${e.path}:${i + 1}: the rule heading's [${m[1].trim()}] names a project's local guideline, which the template does not carry: put it inside <!-- workspace-specific --> markers`);
                return;
            }
            if (!/\.md$/i.test(target)) { return; }
            const ok = part === 'workspace' ? has('workspace', target) || has('root', target) : has('root', target);
            if (!ok) { findings.push(`${e.path}:${i + 1}: the rule heading's [${m[1].trim()}] names no file inside the template (${part === 'workspace' ? 'the workspace guidelines, the root guidelines or the root\'s documents' : 'the root guidelines or the root\'s documents'})`); }
        });
    }
    return findings;
}

/**
 * Collect, check and zip the template from the root `rootDir` and the
 * workspace folder `workspaceDir`.
 * @returns {{ ok: true, zip: Buffer, files: string[], skipped: string[], leftOut: string[], info: object } | { ok: false, errors: string[] }}
 */
function buildTemplate(rootDir, workspaceDir) {
    if (!rootDir) { return { ok: false, errors: ['no root: no folder with .tom/tom_root.yaml above the extension (pass --root)'] }; }
    const sources = partSources(rootDir);
    const rootRelOf = path.relative(workspaceDir, rootDir).split(path.sep).join('/') || '.';
    const parts = { root: collectPart('root', rootDir, sources.root, rootDir), workspace: collectPart('workspace', workspaceDir, sources.workspace, rootDir) };
    const missing = [...parts.root.missing.map((m) => `${m}: missing in ${rootDir}`), ...parts.workspace.missing.map((m) => `${m}: missing in ${workspaceDir}`)];
    if (missing.length > 0) { return { ok: false, errors: missing }; }
    const entries = [];
    const markerErrors = [];
    for (const [part, dir] of [['root', rootDir], ['workspace', workspaceDir]]) {
        const p = parts[part];
        for (const d of p.dirs) { entries.push({ path: `${part}/${d}/`, data: Buffer.alloc(0) }); }
        for (const f of p.files) {
            try {
                const data = f.generated !== undefined ? Buffer.from(f.generated, 'utf8') : templateFileData(f.path, fs.readFileSync(path.join(dir, f.path)), p.excluded, part, p.rewrites, rootRelOf);
                // A script of the skills is run as it is: its executable bit travels (vscimpb212).
                const executable = f.generated === undefined && (fs.statSync(path.join(dir, f.path)).mode & 0o111) !== 0;
                entries.push({ path: `${part}/${f.path}`, data, ...(executable ? { executable: true } : {}) });
            } catch (e) { markerErrors.push(`${part}/${e.message}`); }
        }
    }
    if (markerErrors.length > 0) { return { ok: false, errors: markerErrors }; }
    const info = {
        type: TEMPLATE_TYPE,
        version: TEMPLATE_VERSION,
        parts: {
            root: parts.root.files.map((f) => f.path),
            workspace: [...parts.workspace.dirs.map((d) => `${d}/`), ...parts.workspace.files.map((f) => f.path)],
        },
        tokens: { [WORKSPACE_ROOT_TOKEN]: 'the path from the workspace folder to its root (`.` standalone): the workspace part\'s CLAUDE.md import and its guidelines index link' },
    };
    entries.push({ path: TEMPLATE_INFO_PATH, data: Buffer.from(`${JSON.stringify(info, null, 2)}\n`, 'utf8') });
    entries.sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0));
    unlinkUnpacked(entries);
    const privateNames = privateNamesOf(rootDir);
    const findings = [...checkTemplate(entries, sources), ...checkRuleBrackets(entries), ...checkPrivateNames(entries, privateNames.re)];
    if (findings.length > 0) { return { ok: false, errors: findings }; }
    return {
        ok: true, zip: writeZip(entries), files: entries.map((e) => e.path), info,
        privateNameCheck: privateNames.re ? 'checked' : `not checked: ${privateNames.reason}`,
        skipped: [...parts.root.skipped, ...parts.workspace.skipped], leftOut: [...parts.root.leftOut, ...parts.workspace.leftOut],
    };
}

function parseArgs(argv) {
    const args = { root: undefined, workspace: DEFAULT_WORKSPACE, out: DEFAULT_OUT, copyTo: undefined };
    for (let i = 0; i < argv.length; i++) {
        const a = argv[i];
        if (a === '--root') { args.root = path.resolve(argv[++i]); } else if (a === '--workspace') { args.workspace = path.resolve(argv[++i]); } else if (a === '--out') { args.out = path.resolve(argv[++i]); } else if (a === '--copy-to') {
            args.copyTo = path.resolve(argv[++i]);
        } else { throw new Error(`unknown argument ${a} (usage: build-workspace-template.cjs [--root <dir>] [--workspace <dir>] [--out <zip>] [--copy-to <dir>])`); }
    }
    if (!args.root) { args.root = findRoot(EXT_ROOT); }
    return args;
}

function main() {
    let args;
    try { args = parseArgs(process.argv.slice(2)); } catch (e) { console.error(`❌ ${e.message}`); return 1; }
    const result = buildTemplate(args.root, args.workspace);
    if (!result.ok) {
        console.error('❌ The workspace template was not written:');
        for (const e of result.errors) { console.error(`   ${e}`); }
        return 1;
    }
    fs.mkdirSync(path.dirname(args.out), { recursive: true });
    fs.writeFileSync(args.out, result.zip);
    console.log(`✅ Workspace template (${TEMPLATE_TYPE}, v${TEMPLATE_VERSION}): root/ ${result.info.parts.root.length} files, workspace/ ${result.info.parts.workspace.length} entries, ${(result.zip.length / 1024).toFixed(0)} KB → ${args.out}`);
    for (const s of result.skipped) { console.log(`   ℹ not there yet, left out: ${s}`); }
    if (result.leftOut.length > 0) { console.log(`   ℹ left out ${result.leftOut.length} file(s) of the introduction quest's use on this machine (history, session todos, host config, process state)`); }
    console.log(`   ℹ private names of the root's fleet: ${result.privateNameCheck}`);
    if (args.copyTo) {
        const copy = path.join(args.copyTo, path.basename(args.out));
        fs.copyFileSync(args.out, copy);
        console.log(`   copy: ${copy}`);
    }
    return 0;
}

/* eslint-disable @typescript-eslint/naming-convention -- the exported constants keep their constant names */
module.exports = {
    partSources, findRoot, QUEST_USE_RULES, CONFIG_PATH, EXCLUDED_PATHS, ROOT_AGENTS_STUB, WORKSPACE_ROOT_TOKEN, TEMPLATE_VERSION,
    genericConfig, stripWorkspaceSpecific, dropLinksTo, rewriteLinks, rewriteImports, templateFileData, tokenizeRootImport, withRootIndexLink, TEMPLATE_INFO_PATH, TEMPLATE_TYPE,
    collectPart, checkTemplate, checkRuleBrackets, checkPrivateNames, unlinkUnpacked, privateNamesOf, SETUP_FILES, isAllowed, writeZip, buildTemplate, crc32,
};
/* eslint-enable @typescript-eslint/naming-convention */

if (require.main === module) {
    process.exitCode = main();
}
