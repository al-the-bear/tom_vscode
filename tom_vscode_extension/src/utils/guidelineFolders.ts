/**
 * The guidelines in levels, under both folder names (workspace layout
 * convention § 5, BP-3; DP-part-root-tom-6).
 *
 * - **Levels:** the root's guidelines, then the workspace folder's
 *   (`getLayout().guidelineDirs`). A file of the same relative path in the
 *   workspace folder wins; listings show each file once, with its level.
 *   Root == workspace folder: one level, the root.
 * - **Both names:** at every level, and for project guidelines,
 *   `_agent_guidelines` and `_copilot_guidelines` are both read, the new name
 *   first: a file in both folders of one level is taken from
 *   `_agent_guidelines`.
 * - **The indexes:** each level has its own, `index_root.md` at the root and
 *   `index_workspace.md` in the workspace folder, else the level's `index.md`.
 *
 * Pure (`fs` only), so every rule is tested on temporary folders
 * (`__tests__/guidelineFolders.test.ts`).
 */

import * as fs from 'fs';
import * as path from 'path';

/** The guidelines folder's name. */
export const GUIDELINE_FOLDER = '_agent_guidelines';
/** The older name, still read. */
// legacy name, removed by 06a_wslayout-8 (if it goes: both names may stay readable)
export const LEGACY_GUIDELINE_FOLDER = '_copilot_guidelines';
/** Both names, in the order they are read. */
export const GUIDELINE_FOLDER_NAMES: readonly string[] = [GUIDELINE_FOLDER, LEGACY_GUIDELINE_FOLDER];

/** A glob matching every guideline Markdown file under either name. */
export const GUIDELINES_GLOB = `{${GUIDELINE_FOLDER},${LEGACY_GUIDELINE_FOLDER}}/**/*.md`;

export type GuidelineLevelName = 'root' | 'workspace';

/** One level: its name and the guideline folders it has (new name first), existing only. */
export interface GuidelineLevel {
    level: GuidelineLevelName;
    dirs: string[];
}

/** The index file each level names. */
export const LEVEL_INDEX_FILE: Readonly<Record<GuidelineLevelName, string>> = {
    root: 'index_root.md',
    workspace: 'index_workspace.md',
};

function isDir(p: string): boolean {
    try { return fs.statSync(p).isDirectory(); } catch { return false; }
}

function realOrSelf(p: string): string {
    try { return fs.realpathSync(p); } catch { return p; }
}

/**
 * The guideline folders of one level, existing ones only, new name first.
 * `configured` is the level's folder as the layout names it; when its name is
 * one of the two guideline names, the other name beside it is read too.
 */
export function guidelineDirsAt(configured: string): string[] {
    const base = path.basename(configured);
    if (!GUIDELINE_FOLDER_NAMES.includes(base)) {
        return isDir(configured) ? [configured] : [];
    }
    const parent = path.dirname(configured);
    return GUIDELINE_FOLDER_NAMES.map((n) => path.join(parent, n)).filter(isDir);
}

/**
 * The levels from the layout's guideline folders (root first, as
 * `TomLayout.guidelineDirs`). A level without any guideline folder is left
 * out; a level that is the same folders as an earlier one too.
 */
export function guidelineLevels(configuredDirs: readonly string[]): GuidelineLevel[] {
    const out: GuidelineLevel[] = [];
    const seen = new Set<string>();
    configuredDirs.forEach((configured, i) => {
        const level: GuidelineLevelName = i === 0 ? 'root' : 'workspace';
        const dirs = guidelineDirsAt(configured).filter((d) => {
            const key = realOrSelf(d);
            if (seen.has(key)) { return false; }
            seen.add(key);
            return true;
        });
        if (dirs.length > 0) { out.push({ level, dirs }); }
    });
    return out;
}

/** A project's guideline folders (both names, new first), existing only. Not layered. */
export function projectGuidelineDirs(projectAbs: string): string[] {
    return GUIDELINE_FOLDER_NAMES.map((n) => path.join(projectAbs, n)).filter(isDir);
}

/** A guideline file as listed: its path relative to its folder, where it is, its size. */
export interface GuidelineFile {
    /** Relative to its guidelines folder, with `/`. */
    path: string;
    /** `rootDocument`: one of the root's own Markdown documents (`listRootDocuments`). */
    level: GuidelineLevelName | 'project' | 'rootDocument';
    /** The guidelines folder it was found in. */
    dir: string;
    abs: string;
    size: number;
}

function walk(dir: string, base: string, out: Array<{ rel: string; abs: string; size: number }>): void {
    let entries: fs.Dirent[];
    try { entries = fs.readdirSync(dir, { withFileTypes: true }); } catch { return; }
    for (const e of entries) {
        if (e.name.startsWith('.')) { continue; }
        const abs = path.join(dir, e.name);
        let directory = e.isDirectory();
        if (e.isSymbolicLink()) { directory = isDir(abs); }
        if (directory) {
            walk(abs, base, out);
        } else if (e.name.endsWith('.md')) {
            try {
                out.push({ rel: path.relative(base, abs).split(path.sep).join('/'), abs, size: fs.statSync(abs).size });
            } catch { /* gone meanwhile */ }
        }
    }
}

/**
 * Every guideline file of the folders, each relative path once. Folders are
 * given lowest priority first; a later folder's file of the same path wins.
 * `sub` limits the walk to a subfolder (relative, `/`).
 */
function collect(folders: Array<{ dir: string; level: GuidelineFile['level'] }>, sub?: string): GuidelineFile[] {
    const byPath = new Map<string, GuidelineFile>();
    for (const f of folders) {
        const start = sub ? path.join(f.dir, sub) : f.dir;
        if (!isDir(start)) { continue; }
        const found: Array<{ rel: string; abs: string; size: number }> = [];
        walk(start, f.dir, found);
        for (const x of found) { byPath.set(x.rel, { path: x.rel, level: f.level, dir: f.dir, abs: x.abs, size: x.size }); }
    }
    return [...byPath.values()].sort((a, b) => a.path.localeCompare(b.path));
}

/** The folders in priority order, lowest first: root before workspace, legacy name before the new one. */
function foldersLowestFirst(levels: readonly GuidelineLevel[]): Array<{ dir: string; level: GuidelineLevelName }> {
    return levels.flatMap((l) => [...l.dirs].reverse().map((dir) => ({ dir, level: l.level })));
}

/** Every guideline file of the levels, each path once (the workspace's, the new name's winning). */
export function listLevelFiles(levels: readonly GuidelineLevel[], sub?: string): GuidelineFile[] {
    return collect(foldersLowestFirst(levels), sub);
}

/** Every file of a project's guideline folders, each path once (the new name's winning). */
export function listProjectFiles(projectDirs: readonly string[], sub?: string): GuidelineFile[] {
    return collect([...projectDirs].reverse().map((dir) => ({ dir, level: 'project' as const })), sub);
}

/** The subfolders of the folders (names, sorted, once each). */
export function subfoldersOf(dirs: readonly string[]): string[] {
    const names = new Set<string>();
    for (const d of dirs) {
        try {
            for (const e of fs.readdirSync(d, { withFileTypes: true })) {
                if (!e.name.startsWith('.') && (e.isDirectory() || (e.isSymbolicLink() && isDir(path.join(d, e.name))))) { names.add(e.name); }
            }
        } catch { /* none */ }
    }
    return [...names].sort();
}

/** How a requested guideline was found. */
export interface ResolvedGuideline {
    file: GuidelineFile;
    /** Found by its file name in another place, not at the requested path. */
    byName: boolean;
}

/**
 * Find a guideline: the exact relative path (`.md` added when missing) in the
 * highest-priority folder that has it, else a file of the same name anywhere
 * (`byName`), again by priority.
 */
export function resolveInFiles(files: readonly GuidelineFile[], relPath: string): ResolvedGuideline | undefined {
    if (!relPath) { return undefined; }
    const target = (relPath.endsWith('.md') ? relPath : `${relPath}.md`).replace(/\\/g, '/');
    const exact = files.find((f) => f.path === target);
    if (exact) { return { file: exact, byName: false }; }
    const name = path.posix.basename(target);
    const byName = files.filter((f) => path.posix.basename(f.path) === name);
    if (byName.length === 0) { return undefined; }
    // The workspace's before the root's, then the shortest path.
    const rank = (f: GuidelineFile) => (f.level === 'workspace' ? 0 : 1);
    byName.sort((a, b) => rank(a) - rank(b) || a.path.length - b.path.length || a.path.localeCompare(b.path));
    return { file: byName[0], byName: true };
}

/**
 * The root's own documents: the `*.md` files directly in the root folder (not
 * its subfolders), e.g. `repo_skills_userguide.md`. They are the last place a
 * rule heading's file name is looked up (`workspace_agents.md` § How the rules
 * are written). Sorted by name.
 */
export function listRootDocuments(root: string | undefined): GuidelineFile[] {
    if (!root) { return []; }
    let entries: fs.Dirent[];
    try { entries = fs.readdirSync(root, { withFileTypes: true }); } catch { return []; }
    const out: GuidelineFile[] = [];
    for (const e of entries) {
        if (e.name.startsWith('.') || !e.name.endsWith('.md')) { continue; }
        const abs = path.join(root, e.name);
        try {
            const st = fs.statSync(abs);
            if (st.isFile()) { out.push({ path: e.name, level: 'rootDocument', dir: root, abs, size: st.size }); }
        } catch { /* gone meanwhile */ }
    }
    return out.sort((a, b) => a.path.localeCompare(b.path));
}

/**
 * Every file of the given file name, in the order a rule heading's name is
 * looked up: the workspace folder's guidelines, then the root's (nested
 * folders included; at each level `_agent_guidelines` before
 * `_copilot_guidelines`, then the shorter path), then the root's own
 * documents. The first is the one read; the others are the name's duplicates.
 * A root guideline at the same relative path as a workspace one is not listed
 * (the workspace's overrides it, as in `listLevelFiles`), and a file reached
 * twice (a symlinked folder, root == workspace folder) is listed once.
 */
export function filesNamed(levels: readonly GuidelineLevel[], rootDocuments: readonly GuidelineFile[], fileName: string): GuidelineFile[] {
    const name = fileName.endsWith('.md') ? fileName : `${fileName}.md`;
    const out: GuidelineFile[] = [];
    const seen = new Set<string>();
    const guidelinePaths = new Set<string>();
    const take = (f: GuidelineFile) => {
        const key = realOrSelf(f.abs);
        if (seen.has(key)) { return; }
        if (f.level !== 'rootDocument') {
            if (guidelinePaths.has(f.path)) { return; }
            guidelinePaths.add(f.path);
        }
        seen.add(key);
        out.push(f);
    };
    for (const l of [...levels].reverse()) {
        for (const dir of l.dirs) {
            const found: Array<{ rel: string; abs: string; size: number }> = [];
            walk(dir, dir, found);
            found.filter((x) => path.posix.basename(x.rel) === name)
                .sort((a, b) => a.rel.length - b.rel.length || a.rel.localeCompare(b.rel))
                .forEach((x) => take({ path: x.rel, level: l.level, dir, abs: x.abs, size: x.size }));
        }
    }
    rootDocuments.filter((f) => f.path === name).forEach(take);
    return out;
}

/**
 * A rule heading's file reference split into the file name and the section
 * after `§`: `repo_skills_userguide.md § 5` → `{name: 'repo_skills_userguide.md', section: '5'}`;
 * `quest_todos.md § Chat Todo List` → section `Chat Todo List`. Square brackets
 * around the whole (`[file.md § 5]`) are dropped.
 */
export function splitSectionRef(input: string): { name: string; section?: string } {
    let s = (input ?? '').trim();
    if (s.startsWith('[') && s.endsWith(']')) { s = s.slice(1, -1).trim(); }
    const i = s.indexOf('§');
    if (i < 0) { return { name: s }; }
    const section = s.slice(i + 1).trim();
    return section ? { name: s.slice(0, i).trim(), section } : { name: s.slice(0, i).trim() };
}

/** One heading of a Markdown text (outside fenced code). */
export interface MarkdownHeading {
    level: number;
    /** The heading text without its `#` marks and DocSpecs id comment. */
    text: string;
    /** 0-based line index. */
    line: number;
}

/** The headings of a Markdown text, fenced code skipped. */
export function markdownHeadings(content: string): MarkdownHeading[] {
    const out: MarkdownHeading[] = [];
    let fence: string | undefined;
    content.split('\n').forEach((raw, i) => {
        const line = raw.replace(/\r$/, '');
        const f = /^\s{0,3}(`{3,}|~{3,})/.exec(line);
        if (f) {
            if (!fence) { fence = f[1][0]; } else if (f[1][0] === fence) { fence = undefined; }
            return;
        }
        if (fence) { return; }
        const h = /^(#{1,6})\s+(.*?)\s*#*\s*$/.exec(line);
        if (h) { out.push({ level: h[1].length, text: h[2].replace(/<!--.*?-->/g, '').trim(), line: i }); }
    });
    return out;
}

function sectionTitleKey(text: string): string {
    return text.replace(/[`*_]/g, '').replace(/\s+/g, ' ').trim().toLowerCase();
}

/**
 * The section a `§` reference names: by number (`5`, `3.1`: the heading
 * starting with that number, `## 5. Title` / `### 3.1 Title`) or by title
 * (the heading text without its number, case and emphasis ignored; else the
 * one heading that starts with it). The section runs to the next heading of
 * the same or a higher level. Undefined when no heading matches.
 */
export function extractSection(content: string, section: string): { heading: string; text: string } | undefined {
    const headings = markdownHeadings(content);
    const ref = section.trim().replace(/\.$/, '');
    let hit: MarkdownHeading | undefined;
    if (/^\d+(\.\d+)*$/.test(ref)) {
        hit = headings.find((h) => {
            const m = /^§?\s*(\d+(?:\.\d+)*)\.?(\s|$)/.exec(h.text);
            return !!m && m[1] === ref;
        });
    } else {
        const key = sectionTitleKey(ref);
        const titles = headings.map((h) => ({ h, key: sectionTitleKey(h.text.replace(/^§?\s*\d+(\.\d+)*\.?\s+/, '')) }));
        hit = titles.find((t) => t.key === key)?.h;
        if (!hit) {
            const starts = titles.filter((t) => t.key.startsWith(key));
            if (starts.length === 1) { hit = starts[0].h; }
        }
    }
    if (!hit) { return undefined; }
    const lines = content.split('\n');
    const next = headings.find((h) => h.line > hit!.line && h.level <= hit!.level);
    return { heading: hit.text, text: lines.slice(hit.line, next ? next.line : lines.length).join('\n').replace(/\s+$/, '') + '\n' };
}

/** A level's index file: `index_root.md` / `index_workspace.md`, else its `index.md`. */
export function levelIndexFile(level: GuidelineLevel): string | undefined {
    for (const name of [LEVEL_INDEX_FILE[level.level], 'index.md']) {
        for (const d of level.dirs) {
            const p = path.join(d, name);
            try { if (fs.statSync(p).isFile()) { return p; } } catch { /* next */ }
        }
    }
    return undefined;
}

/** The indexes of the levels, root first, read. */
export function levelIndexes(levels: readonly GuidelineLevel[]): Array<{ level: GuidelineLevelName; file: string; content: string }> {
    const out: Array<{ level: GuidelineLevelName; file: string; content: string }> = [];
    for (const l of levels) {
        const file = levelIndexFile(l);
        if (!file) { continue; }
        try { out.push({ level: l.level, file, content: fs.readFileSync(file, 'utf8') }); } catch { /* unreadable */ }
    }
    return out;
}

/** Where a path segment names a guideline folder (either name): the last such segment. */
export function lastGuidelineSegment(normalised: string): { before: string; after: string } | undefined {
    let best: { before: string; after: string; at: number } | undefined;
    for (const name of GUIDELINE_FOLDER_NAMES) {
        if (normalised.startsWith(`${name}/`) && !best) {
            best = { before: '', after: normalised.slice(name.length + 1), at: 0 };
        }
        const marker = `/${name}/`;
        const i = normalised.lastIndexOf(marker);
        if (i >= 0 && (!best || i + 1 > best.at)) {
            best = { before: normalised.slice(0, i), after: normalised.slice(i + marker.length), at: i + 1 };
        }
    }
    return best ? { before: best.before, after: best.after } : undefined;
}

/**
 * The Guidelines section's groups for the guideline levels: the top level's
 * first folder is `global` ("Workspace"), then the other folders as `level:<level>:<i>`, the root
 * labelled "Root"; a level with both folder names names each.
 */
export function guidelineLevelGroups(levels: readonly GuidelineLevel[]): { id: string; label: string }[] {
    const out: { id: string; label: string }[] = [];
    const top = levels[levels.length - 1];
    const ordered = top ? [top, ...levels.filter((l) => l !== top)] : [];
    for (const l of ordered) {
        const base = l.level === 'root' && levels.length > 1 ? 'Root' : 'Workspace';
        l.dirs.forEach((d, i) => {
            const id = l === top && i === 0 ? 'global' : `level:${l.level}:${i}`;
            const label = l.dirs.length > 1 ? `${base} (${path.basename(d)})` : base;
            out.push({ id, label });
        });
    }
    return out;
}

/**
 * The marker of a rule heading's project-local reference (aog4): `## [local:<project path>/_agent_guidelines/<file> § n]`,
 * the project path relative to the workspace folder. It says where the guideline is, so it is read without a search.
 */
export const LOCAL_REFERENCE_PREFIX = 'local:';

/** A `local:` reference read: the project and the file inside its guidelines folder, or why it is no reference. */
export type LocalGuidelineReference =
    | { ok: true; projectPath: string; relPath: string }
    | { ok: false; error: string };

/** Whether a rule heading's file reference (without its `§` part) is a `local:` one. */
export function isLocalGuidelineReference(name: string): boolean {
    return (name ?? '').trim().startsWith(LOCAL_REFERENCE_PREFIX);
}

/**
 * A `local:` reference (without its `§` part) split into the project path and the file inside the project's guidelines
 * folder (`.md` added when missing); undefined for a reference without the marker. The path must be relative to the
 * workspace folder, without `..`, and name a guidelines folder (either name) with a file after it.
 */
export function parseLocalGuidelineReference(name: string): LocalGuidelineReference | undefined {
    if (!isLocalGuidelineReference(name)) { return undefined; }
    const rest = name.trim().slice(LOCAL_REFERENCE_PREFIX.length).trim().replace(/\\/g, '/').replace(/^\.\//, '');
    const form = `write local:<project path>/${GUIDELINE_FOLDER}/<file>, the project path relative to the workspace folder`;
    if (!rest) { return { ok: false, error: `it names no file: ${form}` }; }
    if (rest.startsWith('/') || /^[A-Za-z]:\//.test(rest) || rest.split('/').some((seg) => seg === '..')) {
        return { ok: false, error: `the path must stay inside the workspace folder: ${form}` };
    }
    const seg = lastGuidelineSegment(rest.replace(/\/+$/, ''));
    if (!seg || !seg.before || !seg.after) { return { ok: false, error: `it names no project guidelines folder: ${form}` }; }
    return { ok: true, projectPath: seg.before, relPath: seg.after.endsWith('.md') ? seg.after : `${seg.after}.md` };
}

/**
 * Where a `local:` reference's file is: the file in each of the project's guidelines folders, in the order they are
 * read (`_agent_guidelines/`, then `_copilot_guidelines/`), whatever folder name the reference writes; the first that
 * exists is answered. `lookedFor` lists every path tried, relative to the workspace folder.
 */
export function resolveLocalGuideline(wsRoot: string, ref: { projectPath: string; relPath: string }): { file?: GuidelineFile; lookedFor: string[] } {
    const projectAbs = path.join(wsRoot, ...ref.projectPath.split('/'));
    const lookedFor: string[] = [];
    for (const name of GUIDELINE_FOLDER_NAMES) {
        const dir = path.join(projectAbs, name);
        const abs = path.join(dir, ...ref.relPath.split('/'));
        lookedFor.push(path.relative(wsRoot, abs).split(path.sep).join('/'));
        try {
            const st = fs.statSync(abs);
            if (st.isFile()) { return { file: { path: ref.relPath, level: 'project', dir, abs, size: st.size }, lookedFor }; }
        } catch { /* not there */ }
    }
    return { lookedFor };
}
