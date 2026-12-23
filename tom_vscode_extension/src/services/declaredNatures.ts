/**
 * Declared natures for the JavaScript project listing (projectListingJs.ts): a TypeScript port of tom_build_base's
 * `declared_natures.dart` — a nature a chained tool or the workspace declares in `buildkit_master.yaml` (a name and
 * the tests that detect it), detected like a standard one.
 *
 * Read here: tom_build_base's built-in declarations (`d4rt`, `reflection`) and the nearest `buildkit_master.yaml` at
 * or above a folder (its `nested_tools:` entries' `natures:`, then its own `natures:`), a later declaration of a name
 * replacing an earlier one. Not read: the natures a tool brings in its own definition (`--dump-definitions`), which
 * only a running buildkit learns from the tool; the Dart listing names them once buildkit loaded the tool's wiring.
 *
 * A declaration that does not read is left out here, the others kept (the Dart listing refuses the file); the tests are
 * the same:
 * `buildkit:` key paths, `file:` globs (wildcards in the last segment) with `pattern:`, `key:` + `in:` in YAML, JSON
 * or TOML files, `dependency:` in the manifests of every language. Keep it in step with tom_build_base.
 *
 * vscode-free.
 */

import * as fs from 'fs';
import * as path from 'path';
import { parse as parseYaml } from 'yaml';

/** One entry of `when:`: its tests, all of which must hold. */
export interface NatureCondition {
    buildkit?: string;
    file?: string;
    pattern?: string;
    key?: string;
    in?: string;
    dependency?: string;
}

/** A declared nature. */
export interface NatureDeclaration {
    name: string;
    source: string;
    description?: string;
    when: NatureCondition[];
}

/** tom_build_base's `detectedNatureNames`: a declaration may not take one. */
const DETECTED_NATURE_NAMES = new Set([
    'flutter', 'dart_console', 'dart_package', 'dart', 'typescript', 'javascript', 'python', 'java', 'go', 'rust',
    'scala', 'c', 'cpp', 'git', 'buildkit', 'build_runner', 'vscode_extension', 'workspace_root',
]);
const NAME_PATTERN = /^[a-z][a-z0-9-]*$/;
const TESTS = new Set(['buildkit', 'file', 'pattern', 'key', 'in', 'dependency']);

/** tom_build_base's `builtinNatureDeclarationsYaml`. */
export const BUILTIN_NATURE_DECLARATIONS: readonly NatureDeclaration[] = [
    { name: 'd4rt', source: 'tom_build_base', when: [{ buildkit: 'd4rtgen' }] },
    {
        name: 'reflection', source: 'tom_build_base', when: [
            { buildkit: 'tom_reflection_generator' },
            { buildkit: 'tom_reflector' },
            { file: 'build.yaml', pattern: '^\\s*tom_reflection\\w*\\s*:' },
        ],
    },
];

/** The declarations of a `natures:` map, declared by `source`; a declaration that does not read is left out. */
export function parseNatureDeclarations(value: unknown, source: string): NatureDeclaration[] {
    if (!value || typeof value !== 'object' || Array.isArray(value)) { return []; }
    const out: NatureDeclaration[] = [];
    for (const [name, decl] of Object.entries(value as Record<string, unknown>)) {
        const d = parseDeclaration(name, decl, source);
        if (d) { out.push(d); }
    }
    return out;
}

function parseDeclaration(name: string, decl: unknown, source: string): NatureDeclaration | undefined {
    if (!NAME_PATTERN.test(name) || DETECTED_NATURE_NAMES.has(name)) { return undefined; }
    if (!decl || typeof decl !== 'object' || Array.isArray(decl)) { return undefined; }
    const d = decl as Record<string, unknown>;
    if (Object.keys(d).some((k) => k !== 'when' && k !== 'description')) { return undefined; }
    if (!Array.isArray(d.when) || d.when.length === 0) { return undefined; }
    const when: NatureCondition[] = [];
    for (const entry of d.when) {
        const c = parseCondition(entry);
        if (!c) { return undefined; }
        when.push(c);
    }
    const description = typeof d.description === 'string' && d.description.trim() ? d.description.trim() : undefined;
    return { name, source, when, ...(description ? { description } : {}) };
}

function parseCondition(entry: unknown): NatureCondition | undefined {
    if (!entry || typeof entry !== 'object' || Array.isArray(entry)) { return undefined; }
    const c: Record<string, string> = {};
    for (const [k, v] of Object.entries(entry as Record<string, unknown>)) {
        if (!TESTS.has(k)) { return undefined; }
        if (v === null || typeof v === 'object' || String(v).trim() === '') { return undefined; }
        c[k] = String(v).trim();
    }
    if (c.key !== undefined && c.in === undefined) { return undefined; }
    if (c.in !== undefined && c.key === undefined) { return undefined; }
    if (c.pattern !== undefined && c.file === undefined && c.in === undefined) { return undefined; }
    if (c.file?.includes('**')) { return undefined; }
    if (c.pattern !== undefined) {
        try { new RegExp(c.pattern, 'm'); } catch { return undefined; }
    }
    if (c.buildkit === undefined && c.file === undefined && c.key === undefined && c.dependency === undefined) {
        return undefined;
    }
    return c;
}

/** The declarations of a `buildkit_master.yaml`'s text: `nested_tools:` entries, then its own `natures:`. */
export function workspaceNatureDeclarations(text: string): NatureDeclaration[] {
    let yaml: unknown;
    try { yaml = parseYaml(text); } catch { return []; }
    if (!yaml || typeof yaml !== 'object') { return []; }
    const doc = yaml as Record<string, unknown>;
    const out: NatureDeclaration[] = [];
    const tools = doc.nested_tools;
    if (tools && typeof tools === 'object' && !Array.isArray(tools)) {
        for (const [tool, entry] of Object.entries(tools as Record<string, unknown>)) {
            if (!entry || typeof entry !== 'object') { continue; }
            out.push(...parseNatureDeclarations((entry as Record<string, unknown>).natures, tool));
        }
    }
    out.push(...parseNatureDeclarations(doc.natures, 'workspace'));
    return out;
}

const masterCache = new Map<string, { mtimeMs: number; natures: NatureDeclaration[] }>();

/** The `buildkit_master.yaml` at or above `dir`. */
function nearestMaster(dir: string): string | undefined {
    let d = path.resolve(dir);
    for (;;) {
        const candidate = path.join(d, 'buildkit_master.yaml');
        if (isFile(candidate)) { return candidate; }
        const parent = path.dirname(d);
        if (parent === d) { return undefined; }
        d = parent;
    }
}

/** The declarations in effect for folder `dir`, one per name (built-in, then the nearest workspace file's). */
export function natureDeclarationsFor(dir: string): NatureDeclaration[] {
    const byName = new Map<string, NatureDeclaration>();
    for (const d of BUILTIN_NATURE_DECLARATIONS) { byName.set(d.name, d); }
    const master = nearestMaster(dir);
    if (master) {
        let mtimeMs = 0;
        try { mtimeMs = fs.statSync(master).mtimeMs; } catch { /* gone meanwhile */ }
        let cached = masterCache.get(master);
        if (!cached || cached.mtimeMs !== mtimeMs) {
            cached = { mtimeMs, natures: workspaceNatureDeclarations(readText(master) ?? '') };
            masterCache.set(master, cached);
        }
        for (const d of cached.natures) { byName.set(d.name, d); }
    }
    return [...byName.values()];
}

/** The names of the declared natures that hold in `dir`, in declaration order. */
export function detectDeclaredNatures(dir: string): string[] {
    const files = new ProjectFileReader(dir);
    return natureDeclarationsFor(dir).filter((d) => d.when.some((c) => conditionHolds(c, files))).map((d) => d.name);
}

export function conditionHolds(c: NatureCondition, files: ProjectFileReader): boolean {
    if (c.buildkit !== undefined && !files.hasKeyPath('buildkit.yaml', c.buildkit)) { return false; }
    if (c.key !== undefined && !files.hasKeyPath(c.in!, c.key)) { return false; }
    if (c.file !== undefined) {
        const matches = files.glob(c.file);
        if (matches.length === 0) { return false; }
        if (c.pattern !== undefined && !matches.some((f) => files.contentMatches(f, c.pattern!))) { return false; }
    } else if (c.pattern !== undefined && !files.contentMatches(c.in!, c.pattern)) {
        return false;
    }
    if (c.dependency !== undefined && !files.dependsOn(c.dependency)) { return false; }
    return true;
}

/** The files of one folder, read once. */
export class ProjectFileReader {
    private readonly texts = new Map<string, string | undefined>();
    private readonly keyPaths = new Map<string, Set<string>>();
    private deps: Set<string> | undefined;

    constructor(readonly dir: string) {}

    text(relative: string): string | undefined {
        if (!this.texts.has(relative)) { this.texts.set(relative, readText(path.join(this.dir, relative))); }
        return this.texts.get(relative);
    }

    glob(glob: string): string[] {
        const dirPart = path.posix.dirname(glob);
        const namePart = path.posix.basename(glob);
        const folder = dirPart === '.' ? this.dir : path.join(this.dir, dirPart);
        if (!/[*?[]/.test(namePart)) { return isFile(path.join(folder, namePart)) ? [glob] : []; }
        const re = new RegExp(`^${globToRegExp(namePart)}$`);
        let names: fs.Dirent[];
        try { names = fs.readdirSync(folder, { withFileTypes: true }); } catch { return []; }
        return names.filter((e) => e.isFile() && re.test(e.name))
            .map((e) => (dirPart === '.' ? e.name : `${dirPart}/${e.name}`));
    }

    contentMatches(relative: string, pattern: string): boolean {
        const content = this.text(relative);
        return content !== undefined && new RegExp(pattern, 'm').test(content);
    }

    hasKeyPath(relative: string, keyPath: string): boolean {
        let paths = this.keyPaths.get(relative);
        if (!paths) {
            paths = readKeyPaths(relative, this.text(relative));
            this.keyPaths.set(relative, paths);
        }
        return paths.has(keyPath);
    }

    dependsOn(name: string): boolean {
        this.deps ??= projectDependencies((rel) => this.text(rel));
        return this.deps.has(name) || this.deps.has(normalizePythonName(name));
    }
}

function readKeyPaths(relative: string, content: string | undefined): Set<string> {
    const paths = new Set<string>();
    if (content === undefined) { return paths; }
    const ext = path.extname(relative).toLowerCase();
    if (ext === '.toml') { return tomlKeyPaths(content); }
    let data: unknown;
    try { data = ext === '.json' ? JSON.parse(content) : parseYaml(content); } catch { return paths; }
    const walk = (node: unknown, prefix: string): void => {
        if (!node || typeof node !== 'object' || Array.isArray(node)) { return; }
        for (const [k, v] of Object.entries(node as Record<string, unknown>)) {
            const p = prefix ? `${prefix}.${k}` : k;
            paths.add(p);
            walk(v, p);
        }
    };
    walk(data, '');
    return paths;
}

function globToRegExp(glob: string): string {
    return [...glob].map((ch) => (ch === '*' ? '[^/]*' : ch === '?' ? '[^/]' : ch.replace(/[.+^${}()|[\]\\]/g, '\\$&'))).join('');
}

/** tom_build_base's `tomlKeyPaths`: every table and its parents, every key under them. Not a TOML parser. */
export function tomlKeyPaths(text: string): Set<string> {
    const paths = new Set<string>();
    const addPath = (p: string): void => {
        const parts = p.split('.');
        for (let i = 1; i <= parts.length; i++) { paths.add(parts.slice(0, i).join('.')); }
    };
    const clean = (key: string): string => key.split('.').map((s) => s.trim().replace(/^["']|["']$/g, '')).join('.');
    let table = '';
    let depth = 0;
    for (const raw of text.split(/\r?\n/)) {
        const line = raw.replace(/\s+#.*$/, '').trim();
        if (!line || line.startsWith('#')) { continue; }
        if (depth > 0) { depth += bracketBalance(line); continue; }
        const header = /^\[\[?\s*([^\]]+?)\s*\]\]?$/.exec(line);
        if (header) { table = clean(header[1]); addPath(table); continue; }
        const assign = /^((?:"[^"]*"|'[^']*'|[A-Za-z0-9_.\- ])+?)\s*=(.*)$/.exec(line);
        if (!assign) { continue; }
        const key = clean(assign[1]);
        addPath(table ? `${table}.${key}` : key);
        depth = Math.max(0, bracketBalance(assign[2]));
    }
    return paths;
}

function bracketBalance(text: string): number {
    let balance = 0;
    for (const ch of text.replace(/"[^"]*"|'[^']*'/g, '')) {
        if (ch === '[' || ch === '{') { balance++; }
        if (ch === ']' || ch === '}') { balance--; }
    }
    return balance;
}

/** PEP 503: lower case, runs of `-`, `_`, `.` as one `-`. */
export function normalizePythonName(name: string): string {
    return name.toLowerCase().replace(/[-_.]+/g, '-');
}

function pythonRequirementName(requirement: string): string | undefined {
    const line = requirement.trim();
    if (!line || line.startsWith('#') || line.startsWith('-')) { return undefined; }
    const m = /^([A-Za-z0-9][A-Za-z0-9_.-]*)/.exec(line);
    return m ? normalizePythonName(m[1]) : undefined;
}

/** The quoted strings of the TOML array opening just before `start`, up to its closing bracket. */
function arrayStrings(text: string, start: number): string[] {
    const out: string[] = [];
    let quote: string | undefined;
    let current = '';
    for (let i = start; i < text.length; i++) {
        const ch = text[i];
        if (quote) {
            if (ch === quote) { out.push(current); current = ''; quote = undefined; } else { current += ch; }
        } else if (ch === '"' || ch === '\'') {
            quote = ch;
        } else if (ch === ']') {
            break;
        }
    }
    return out;
}

function pyprojectDependencies(text: string): string[] {
    const out: string[] = [];
    const tables: Array<{ table: string; body: string }> = [];
    let table = '';
    let body = '';
    for (const line of text.split(/\r?\n/)) {
        const header = /^\s*\[\[?\s*([^\]]+?)\s*\]\]?\s*$/.exec(line);
        if (header) { tables.push({ table, body }); table = header[1].trim(); body = ''; continue; }
        body += `${line}\n`;
    }
    tables.push({ table, body });
    for (const t of tables) {
        const arrayTables = t.table === 'project.optional-dependencies' || t.table === 'dependency-groups';
        if (t.table === 'project' || arrayTables) {
            const keys = arrayTables ? /^\s*[A-Za-z0-9_."-]+\s*=\s*\[/gm : /^\s*dependencies\s*=\s*\[/gm;
            for (const m of t.body.matchAll(keys)) {
                for (const r of arrayStrings(t.body, m.index! + m[0].length)) {
                    const name = pythonRequirementName(r);
                    if (name) { out.push(name); }
                }
            }
        }
        if (/^tool\.poetry(\.group\.[^.]+)?\.(dev-)?dependencies$/.test(t.table)) {
            for (const m of t.body.matchAll(/^\s*([A-Za-z0-9_.-]+)\s*=/gm)) {
                if (m[1] !== 'python') { out.push(normalizePythonName(m[1])); }
            }
        }
    }
    return out;
}

/** tom_build_base's `projectDependencies`: the dependencies the manifests of every language declare. */
export function projectDependencies(read: (relative: string) => string | undefined): Set<string> {
    const deps = new Set<string>();
    const keysOf = (v: unknown): string[] => (v && typeof v === 'object' && !Array.isArray(v) ? Object.keys(v) : []);

    const pubspec = read('pubspec.yaml');
    if (pubspec !== undefined) {
        try {
            const y = parseYaml(pubspec) as Record<string, unknown> | null;
            if (y && typeof y === 'object') {
                for (const k of [...keysOf(y.dependencies), ...keysOf(y.dev_dependencies)]) { deps.add(k); }
            }
        } catch { /* a broken pubspec declares nothing */ }
    }
    const packageJson = read('package.json');
    if (packageJson !== undefined) {
        try {
            const j = JSON.parse(packageJson) as Record<string, unknown>;
            for (const s of ['dependencies', 'devDependencies', 'peerDependencies', 'optionalDependencies']) {
                for (const k of keysOf(j?.[s])) { deps.add(k); }
            }
        } catch { /* a broken package.json declares nothing */ }
    }
    const pyproject = read('pyproject.toml');
    if (pyproject !== undefined) { for (const n of pyprojectDependencies(pyproject)) { deps.add(n); } }
    const requirements = read('requirements.txt');
    if (requirements !== undefined) {
        for (const line of requirements.split(/\r?\n/)) {
            const n = pythonRequirementName(line);
            if (n) { deps.add(n); }
        }
    }
    const cargo = read('Cargo.toml');
    if (cargo !== undefined) {
        const depTable = /^(?:target\..+\.)?(?:dev-|build-)?dependencies$/;
        for (const p of tomlKeyPaths(cargo)) {
            const dot = p.lastIndexOf('.');
            if (dot >= 0 && depTable.test(p.slice(0, dot))) { deps.add(p.slice(dot + 1)); }
        }
    }
    const goMod = read('go.mod');
    if (goMod !== undefined) {
        const lines: string[] = [];
        for (const m of goMod.matchAll(/require\s*\(([^)]*)\)/gm)) { lines.push(...m[1].split(/\r?\n/)); }
        for (const m of goMod.matchAll(/^require\s+(\S+\s+\S+)/gm)) { lines.push(m[1]); }
        for (const line of lines) {
            const module = line.trim().split(/\s+/)[0];
            if (!module || module.startsWith('//')) { continue; }
            deps.add(module);
            deps.add(module.split('/').pop()!);
        }
    }
    const pom = read('pom.xml');
    if (pom !== undefined) {
        for (const m of pom.matchAll(/<dependency>([\s\S]*?)<\/dependency>/g)) {
            const artifact = /<artifactId>\s*([^<\s]+)\s*<\/artifactId>/.exec(m[1])?.[1];
            const group = /<groupId>\s*([^<\s]+)\s*<\/groupId>/.exec(m[1])?.[1];
            if (!artifact) { continue; }
            deps.add(artifact);
            if (group) { deps.add(`${group}:${artifact}`); }
        }
    }
    for (const gradle of ['build.gradle.kts', 'build.gradle']) {
        const text = read(gradle);
        if (text === undefined) { continue; }
        for (const m of text.matchAll(/["']([A-Za-z0-9_.-]+):([A-Za-z0-9_.-]+)(?::[^"']*)?["']/g)) {
            deps.add(m[2]);
            deps.add(`${m[1]}:${m[2]}`);
        }
    }
    const sbt = read('build.sbt');
    if (sbt !== undefined) {
        for (const m of sbt.matchAll(/"([A-Za-z0-9_.-]+)"\s*%%?%?\s*"([A-Za-z0-9_.-]+)"/g)) {
            deps.add(m[2]);
            deps.add(`${m[1]}:${m[2]}`);
        }
    }
    const cmake = read('CMakeLists.txt');
    if (cmake !== undefined) {
        for (const m of cmake.matchAll(/\b(?:find_package|FetchContent_Declare)\s*\(\s*([A-Za-z0-9_.-]+)/gi)) { deps.add(m[1]); }
    }
    return deps;
}

function isFile(p: string): boolean {
    try { return fs.statSync(p).isFile(); } catch { return false; }
}

function readText(p: string): string | undefined {
    try { return fs.readFileSync(p, 'utf8'); } catch { return undefined; }
}
