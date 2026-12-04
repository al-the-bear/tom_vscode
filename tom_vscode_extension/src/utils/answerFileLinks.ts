/**
 * File names in answers as links (pefix9): the file-name tokens of an answer's Markdown, the file each names (the
 * usual search order), and the Markdown with each resolved name turned into a link the pages open — `*.md` in the
 * MD Browser, anything else in the editor (services/answerFileLinksLive.ts).
 *
 * A token is a name or a relative path ending in one of {@link ANSWER_FILE_EXTENSIONS}, outside fenced code blocks,
 * existing links, autolinks and URLs; in prose a path has no spaces, an inline code span that holds nothing but a
 * path (spaces allowed) is one token as a whole. Trailing punctuation is not part of a name.
 *
 * vscode-free and pure (the file system comes in as {@link FileLinkContext}).
 */

import * as path from 'path';

/** The extensions a file name in an answer may end in, lower case — one list for the finder. */
export const ANSWER_FILE_EXTENSIONS: readonly string[] = [
    'md', 'markdown', 'txt', 'csv', 'tsv', 'json', 'jsonc', 'yaml', 'yml', 'toml', 'ini', 'cfg', 'conf', 'env', 'xml',
    'html', 'htm', 'css', 'scss', 'less', 'svg',
    'dart', 'java', 'kt', 'kts', 'scala', 'groovy', 'gradle', 'swift', 'm', 'mm',
    'ts', 'tsx', 'mts', 'cts', 'js', 'jsx', 'mjs', 'cjs', 'vue', 'svelte',
    'py', 'pyi', 'rb', 'php', 'pl', 'lua', 'r', 'go', 'rs', 'c', 'h', 'cc', 'cpp', 'cxx', 'hpp', 'hh', 'cs', 'fs', 'ex', 'exs', 'erl', 'hs', 'clj', 'elm', 'zig', 'nim',
    'sh', 'bash', 'zsh', 'fish', 'ps1', 'psm1', 'bat', 'cmd',
    'sql', 'proto', 'graphql', 'gql', 'lock', 'log', 'diff', 'patch', 'mdx', 'rst', 'adoc', 'tex', 'ipynb', 'd4rt', 'dcli',
];

/** The href scheme of a file link (`tomai-file:<absolute path, URI-encoded>`); the pages catch its clicks. */
export const FILE_LINK_SCHEME = 'tomai-file:';

/** One file-name token of a text. */
export interface FileNameToken {
    /** Offsets in the text: the whole token (an inline code span with its backticks). */
    start: number;
    end: number;
    /** The name or path as written (without backticks). */
    name: string;
    /** An inline code span: the link wraps the code. */
    inlineCode: boolean;
}

const EXT_ALT = [...ANSWER_FILE_EXTENSIONS].sort((a, b) => b.length - a.length).join('|');
/** A path character in prose: letters (any script), digits, `_ - . / \ @ + ~ #`. */
const PATH_CHAR = "[\\p{L}\\p{N}_\\-.@+~/\\\\]";
/** A prose token: path characters ending in `.<ext>`, not followed by a path character (a dot before letters too). */
const PROSE_TOKEN = new RegExp(`(?<![\\p{L}\\p{N}_\\-./\\\\@])(${PATH_CHAR}*?\\.(?:${EXT_ALT}))(?![\\p{L}\\p{N}_\\-/\\\\@])(?!\\.[\\p{L}\\p{N}])`, 'giu');
/** An inline code span's content that is a path: path characters and spaces, ending in `.<ext>`. */
const CODE_PATH = new RegExp(`^(?:${PATH_CHAR}|[ ])*\\.(?:${EXT_ALT})$`, 'iu');

/** The ranges no token may start in: fenced code blocks, links `[..](..)`, autolinks `<..>`, URLs. */
function excludedRanges(text: string): Array<[number, number]> {
    const out: Array<[number, number]> = [];
    // Fenced code blocks (``` or ~~~, to the matching fence or the end).
    const fence = /^([ \t]*)(`{3,}|~{3,})[^\n]*\n[\s\S]*?(?:^\1?\2[ \t]*$|$(?![\s\S]))/gm;
    for (const m of text.matchAll(fence)) { out.push([m.index!, m.index! + m[0].length]); }
    for (const m of text.matchAll(/!?\[[^\]\n]*\]\([^)\n]*\)/g)) { out.push([m.index!, m.index! + m[0].length]); }
    for (const m of text.matchAll(/<[a-z][a-z0-9+.-]*:[^>\s]*>/gi)) { out.push([m.index!, m.index! + m[0].length]); }
    for (const m of text.matchAll(/\b[a-z][a-z0-9+.-]*:\/\/[^\s<>()]+/gi)) { out.push([m.index!, m.index! + m[0].length]); }
    return out;
}

const inside = (ranges: Array<[number, number]>, start: number, end: number): boolean =>
    ranges.some(([a, b]) => start < b && end > a);

/** The file-name tokens of Markdown `text`, in order. */
export function findFileNameTokens(text: string): FileNameToken[] {
    const excluded = excludedRanges(text);
    const tokens: FileNameToken[] = [];
    // Inline code spans: one token when the span holds only a path; never searched for tokens inside otherwise.
    const codeSpans: Array<[number, number]> = [];
    for (const m of text.matchAll(/(`+)([^`\n]+?)\1(?!`)/g)) {
        const start = m.index!;
        const end = start + m[0].length;
        if (inside(excluded, start, end)) { continue; }
        codeSpans.push([start, end]);
        const content = m[2].trim();
        if (CODE_PATH.test(content) && !/^[a-z][a-z0-9+.-]*:\/\//i.test(content)) {
            tokens.push({ start, end, name: content, inlineCode: true });
        }
    }
    const skip = [...excluded, ...codeSpans];
    for (const m of text.matchAll(PROSE_TOKEN)) {
        const start = m.index!;
        const end = start + m[1].length;
        if (inside(skip, start, end)) { continue; }
        // A name needs more than its extension (`.md` alone is not a file), and not only dots and slashes before it.
        const name = m[1];
        if (!/[\p{L}\p{N}]/u.test(name.slice(0, name.lastIndexOf('.')))) { continue; }
        tokens.push({ start, end, name, inlineCode: false });
    }
    return tokens.sort((a, b) => a.start - b.start);
}

/** Where a name is looked for, in this order (the usual search order). */
export interface FileLinkContext {
    /** The active quest's folder (`_ai/quests/<quest>`), when there is one. */
    questFolder?: string;
    /** The workspace folder. */
    workspaceFolder?: string;
    /** The root (`.tom/tom_root.yaml`'s folder). */
    root?: string;
    /** Whether `abs` is an existing file. */
    isFile(abs: string): boolean;
    /** The first file of the workspace whose path ends in `name` (a search by name); undefined when none. */
    searchByName?(name: string): string | undefined;
}

/**
 * The file `name` names: an absolute path as it is; else relative to the quest folder, the workspace folder, the
 * root, then the workspace search by name — the first that exists. Undefined when none does.
 */
export function resolveFileName(name: string, ctx: FileLinkContext): string | undefined {
    const n = name.trim().replace(/\\/g, '/');
    if (!n) { return undefined; }
    if (path.isAbsolute(n)) { return ctx.isFile(n) ? n : undefined; }
    const rel = n.replace(/^\.\//, '');
    for (const base of [ctx.questFolder, ctx.workspaceFolder, ctx.root]) {
        if (!base) { continue; }
        const abs = path.join(base, rel);
        if (ctx.isFile(abs)) { return abs; }
    }
    return ctx.searchByName?.(rel);
}

/** A link's href for file `abs`. */
export function fileLinkHref(abs: string): string {
    return FILE_LINK_SCHEME + encodeURIComponent(abs);
}

/** The file a link's href names, or undefined for another href. */
export function fileLinkTarget(href: string): string | undefined {
    if (!href.startsWith(FILE_LINK_SCHEME)) { return undefined; }
    try { return decodeURIComponent(href.slice(FILE_LINK_SCHEME.length)); } catch { return undefined; }
}

/** Markdown-escape a link label's brackets. */
const label = (s: string): string => s.replace(/([[\]])/g, '\\$1');

/**
 * Markdown `text` with every token whose file `resolve` finds turned into a link (`[name](tomai-file:…)`; an inline
 * code span stays code inside the link). Names `resolve` does not find stay as they are; each name is resolved once.
 */
export function linkFileNames(text: string, resolve: (name: string) => string | undefined): string {
    const tokens = findFileNameTokens(text);
    if (!tokens.length) { return text; }
    const found = new Map<string, string | undefined>();
    let out = '';
    let at = 0;
    for (const t of tokens) {
        if (!found.has(t.name)) { found.set(t.name, resolve(t.name)); }
        const abs = found.get(t.name);
        if (!abs) { continue; }
        const written = text.slice(t.start, t.end);
        out += text.slice(at, t.start) + `[${t.inlineCode ? written : label(written)}](${fileLinkHref(abs)})`;
        at = t.end;
    }
    return out + text.slice(at);
}

/** The distinct files the names of `text` resolve to, in order of first mention: `{name, path}`. */
export function resolvedFileNames(text: string, resolve: (name: string) => string | undefined): Array<{ name: string; path: string }> {
    const seen = new Set<string>();
    const out: Array<{ name: string; path: string }> = [];
    for (const t of findFileNameTokens(text)) {
        if (seen.has(t.name)) { continue; }
        seen.add(t.name);
        const abs = resolve(t.name);
        if (abs) { out.push({ name: t.name, path: abs }); }
    }
    return out;
}

/** A heading of a live trail (`live-trail.md`): a prompt, an assistant message, a tool call, thinking, usage, done. */
const LIVE_TRAIL_HEADING = /^#{2,3} (?:🚀|💬|🔧|🧠|📊|✅)/u;
/** The heading of an assistant message: its section is answer text. */
const LIVE_TRAIL_ANSWER = /^### 💬 assistant\b/u;

/**
 * A live trail (`live-trail.md`, the @CHAT Logs Live Trail tab) with `link` applied to its answer text only
 * (vscimpb207): each `### 💬 assistant` section, up to the trail's next own heading (a `##` the answer itself writes
 * stays inside it). Prompts, tool calls and their output, thinking and usage are left as they are: their paths are
 * the tool's, and linking them would cost a lookup per line of output.
 */
export function linkLiveTrailAnswers(trail: string, link: (markdown: string) => string): string {
    const lines = trail.split('\n');
    const out: string[] = [];
    let answer: string[] | undefined;
    const flush = (): void => {
        if (answer) { out.push(link(answer.join('\n'))); answer = undefined; }
    };
    for (const line of lines) {
        if (LIVE_TRAIL_HEADING.test(line)) {
            flush();
            out.push(line);
            if (LIVE_TRAIL_ANSWER.test(line)) { answer = []; }
            continue;
        }
        if (answer) { answer.push(line); } else { out.push(line); }
    }
    flush();
    return out.join('\n');
}
