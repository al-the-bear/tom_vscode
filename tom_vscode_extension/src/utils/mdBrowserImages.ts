/**
 * The local images of a document the MD Browser shows (mdbimg1): which relative image sources the document names
 * and where each lies. The page cannot load them itself — its base is the extension's own `media/markdownBrowser/`,
 * and its CSP takes only webview URIs — so the host resolves each source against the document's folder (symlinks
 * followed: a document under `_ai/` lies outside the workspace folder's real path) and sends the page a map from
 * the source as written to its webview URI, or to why it is not shown. The page swaps the `src` of every rendered
 * `<img>` with a relative source (Markdown images and raw HTML alike) and shows a placeholder naming the path for
 * one it cannot load. The text the page renders stays the file's own: its editing works by file line.
 *
 * vscode-free: the file system and the conversion to a webview URI are passed in.
 */

import * as path from 'path';

/** What the page gets per source: the URI to load, or why it is not shown (with the path it looked at). */
export type MdImageTarget =
    | { uri: string }
    | { missing: 'notFound' | 'outsideRoots'; path: string };

/** Whether `src` is a relative path (no scheme, no `//host`, no root, no fragment): the sources the host resolves. */
export function isRelativeImageSource(src: string): boolean {
    const s = src.trim();
    if (!s || s.startsWith('#') || s.startsWith('/') || s.startsWith('\\') || s.startsWith('//')) { return false; }
    // A scheme (https:, data:, file:, vscode-resource:) — but a Windows drive letter is a path, and absolute.
    if (/^[a-zA-Z]:[\\/]/.test(s)) { return false; }
    return !/^[a-zA-Z][a-zA-Z0-9+.-]*:/.test(s);
}

/** The image sources a Markdown text names: `![alt](src "title")`, `![alt](<src>)`, reference definitions, `<img src>`. */
export function imageSources(markdown: string): string[] {
    const found = new Set<string>();
    const add = (raw: string | undefined): void => {
        if (!raw) { return; }
        const s = raw.trim().replace(/^<|>$/g, '');
        if (s) { found.add(s); }
    };
    // Inline images: the destination up to a space (a title follows) or the closing parenthesis; `<…>` may hold spaces.
    for (const m of markdown.matchAll(/!\[[^\]]*\]\(\s*(<[^>]*>|[^\s)]+)(?:\s+(?:"[^"]*"|'[^']*'|\([^)]*\)))?\s*\)/g)) { add(m[1]); }
    // Reference definitions (`[ref]: images/x.svg`): a reference image uses one; a link's target is harmless here.
    for (const m of markdown.matchAll(/^ {0,3}\[[^\]]+\]:\s*(<[^>]*>|\S+)/gm)) { add(m[1]); }
    // Raw HTML.
    for (const m of markdown.matchAll(/<img\b[^>]*?\bsrc\s*=\s*("([^"]*)"|'([^']*)'|([^\s>]+))/gi)) { add(m[2] ?? m[3] ?? m[4]); }
    return [...found].filter(isRelativeImageSource);
}

/** The file system and the webview, as {@link resolveImages} needs them. */
export interface MdImageDeps {
    /** The real path (symlinks resolved); throws when it does not exist. */
    realpath(p: string): string;
    /** The real paths of the folders the panel may load from (its `localResourceRoots`). */
    roots: readonly string[];
    /** The webview URI of a real file path. */
    toUri(realPath: string): string;
}

/** Whether `p` is `root` or lies below it. */
function within(p: string, root: string): boolean {
    const rel = path.relative(root, p);
    return rel === '' || (!rel.startsWith('..') && !path.isAbsolute(rel));
}

/**
 * Each relative image source of `markdown` resolved against `documentPath`'s folder: its webview URI when the file
 * exists inside a root, else why not. A source's `%20`-style escapes are decoded first (marked keeps them).
 */
export function resolveImages(documentPath: string, markdown: string, deps: MdImageDeps): Record<string, MdImageTarget> {
    const out: Record<string, MdImageTarget> = {};
    const folder = path.dirname(documentPath);
    for (const src of imageSources(markdown)) {
        let decoded = src;
        try { decoded = decodeURI(src); } catch { /* a stray % stays as written */ }
        const file = path.resolve(folder, decoded.split(/[?#]/)[0]);
        let real: string;
        try { real = deps.realpath(file); } catch { out[src] = { missing: 'notFound', path: file }; continue; }
        out[src] = deps.roots.some((r) => within(real, r)) ? { uri: deps.toUri(real) } : { missing: 'outsideRoots', path: real };
    }
    return out;
}
