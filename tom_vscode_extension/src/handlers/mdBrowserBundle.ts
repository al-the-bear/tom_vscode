/**
 * The MD Browser page as a platform-independent bundle for hosts other than the
 * editor (Webwork's `tom_md_browser`): what `scripts/md-browser-bundle.cjs`
 * writes into the binaries layer, `tom_binaries/md_browser/`
 * (_agent_guidelines/md_browser_bundle.md says how a host pulls and checks it).
 *
 * The bundle holds the page as the editor shows it and nothing of the editor:
 *
 *   page/                  media/markdownBrowser/ (index.html with its tokens, the scripts, the styles)
 *   shared/                media/shared/
 *   vendor/marked/         marked's UMD build and licence
 *   vendor/mermaid/        mermaid's minified build and licence
 *   vendor/codicons/       the codicons stylesheet, its font and licences
 *   picker/                the document picker's markup, styles and script, filled for the page
 *   index.template.html    the page composed with every location under `{{bundleUri}}`; a host fills
 *                          `{{bundleUri}}`, `{{cspSource}}` and `{{nonce}}` and puts its host script
 *                          first in <head> ({@link fillMdBrowserBundleTemplate})
 *   protocol.json          the protocol as data: version, capabilities, the picker's prefix, every message
 *                          with its capability (utils/mdBrowserProtocol.ts)
 *   PROTOCOL.md            doc/md_browser_page_protocol.md
 *   README.md              _agent_guidelines/md_browser_bundle.md
 *   manifest.json          {@link MdBrowserBundleManifest}
 *
 * The bundle is reproducible: the same sources give the same bytes. The
 * manifest holds no time of the build; its version is derived from the
 * protocol version, the source commit's date and the content hash.
 *
 * `fs`, `path` and `crypto` only; no `vscode`.
 */

import * as crypto from 'crypto';
import * as fs from 'fs';
import * as path from 'path';

import { getDocumentPickerCss, getDocumentPickerHtml, getDocumentPickerScript } from './documentPicker';
import { renderMdBrowserPage } from '../utils/mdBrowserPage';
import {
    MD_BROWSER_CAPABILITIES, MD_BROWSER_HOST_MESSAGES, MD_BROWSER_PAGE_MESSAGES, MD_BROWSER_PICKER_PREFIX,
    MD_BROWSER_PROTOCOL_VERSION,
} from '../utils/mdBrowserProtocol';

/** The bundle's layout version: raised when its folders, the template's tokens or the manifest change shape. */
export const MD_BROWSER_BUNDLE_FORMAT = 1;

/** The manifest's file name in the bundle. */
export const MD_BROWSER_BUNDLE_MANIFEST = 'manifest.json';

/** The tokens of `index.template.html` a host fills. */
export const MD_BROWSER_BUNDLE_TOKENS = ['bundleUri', 'cspSource', 'nonce'] as const;

/**
 * The extension's files the bundle is built from (extension-relative): the
 * source commit is the last commit that changed one of them.
 */
export const MD_BROWSER_BUNDLE_SOURCES: readonly string[] = [
    'media/markdownBrowser',
    'media/shared',
    'src/handlers/documentPicker.ts',
    'src/handlers/mdBrowserBundle.ts',
    'src/utils/mdBrowserPage.ts',
    'src/utils/mdBrowserProtocol.ts',
    'src/utils/webviewLoader.ts',
    'doc/md_browser_page_protocol.md',
    '_agent_guidelines/md_browser_bundle.md',
    'package-lock.json',
];

/** The vendored libraries: bundle folder, package, files (package-relative). */
const VENDORED: ReadonlyArray<{ name: 'marked' | 'mermaid' | 'codicons'; pkg: string; files: string[] }> = [
    { name: 'marked', pkg: 'marked', files: ['lib/marked.umd.js', 'LICENSE.md'] },
    { name: 'mermaid', pkg: 'mermaid', files: ['dist/mermaid.min.js', 'LICENSE'] },
    { name: 'codicons', pkg: '@vscode/codicons', files: ['dist/codicon.css', 'dist/codicon.ttf', 'LICENSE', 'LICENSE-CODE'] },
];

/** One file of the bundle as the manifest lists it. */
export interface MdBrowserBundleFile {
    path: string;
    size: number;
    sha256: string;
}

/** `manifest.json`: what a host reads to know which page it holds. */
export interface MdBrowserBundleManifest {
    format: number;
    /** `<protocol>.<yyyymmdd>.<hhmm>+<content hash, 12>`: orderable within a protocol version, unique per content. */
    bundleVersion: string;
    /** The page's protocol version (doc/md_browser_page_protocol.md § 2): a host answers exactly this one. */
    protocolVersion: number;
    /** The tom_vscode commit the sources are from (the last that changed {@link MD_BROWSER_BUNDLE_SOURCES}). */
    sourceCommit: string;
    /** Its committer date, UTC (`2026-12-22T10:30:00Z`). */
    sourceDate: string;
    /** The vendored libraries' versions. */
    vendored: Record<string, string>;
    /** The page to fill and its tokens. */
    entry: string;
    tokens: readonly string[];
    /** sha256 over every file's path and sha256 (sorted), the manifest left out. */
    contentHash: string;
    files: MdBrowserBundleFile[];
}

/** Where the bundle's sources stand: the commit and its date (the script asks git). */
export interface MdBrowserBundleSource {
    commit: string;
    /** ISO date, any zone; written as UTC. */
    date: string;
}

const sha256 = (data: Buffer | string): string => crypto.createHash('sha256').update(data).digest('hex');

function addTree(files: Map<string, Buffer>, from: string, to: string): void {
    for (const entry of fs.readdirSync(from, { withFileTypes: true })) {
        if (entry.name.startsWith('.')) { continue; }
        const src = path.join(from, entry.name);
        if (entry.isDirectory()) { addTree(files, src, `${to}/${entry.name}`); } else { files.set(`${to}/${entry.name}`, fs.readFileSync(src)); }
    }
}

/** The page composed for the bundle: every location under `{{bundleUri}}`, the CSP source and nonce left as tokens. */
export function mdBrowserBundleTemplate(rawIndexHtml: string, picker: { html: string; css: string; script: string }): string {
    const at = (p: string): string => `{{bundleUri}}/${p}`;
    return renderMdBrowserPage(rawIndexHtml, {
        cspSource: '{{cspSource}}',
        nonce: '{{nonce}}',
        baseUri: at('page'),
        sharedUri: at('shared'),
        markedUri: at('vendor/marked/marked.umd.js'),
        mermaidUri: at('vendor/mermaid/mermaid.min.js'),
        codiconsUri: at('vendor/codicons/codicon.css'),
        pickerHtml: picker.html,
        pickerCss: picker.css,
        pickerScript: picker.script,
    });
}

/** Every file of the bundle but the manifest, by bundle-relative path. */
export function collectMdBrowserBundle(extensionRoot: string): Map<string, Buffer> {
    const root = path.resolve(extensionRoot);
    const files = new Map<string, Buffer>();
    addTree(files, path.join(root, 'media', 'markdownBrowser'), 'page');
    addTree(files, path.join(root, 'media', 'shared'), 'shared');
    for (const v of VENDORED) {
        for (const f of v.files) { files.set(`vendor/${v.name}/${path.basename(f)}`, fs.readFileSync(path.join(root, 'node_modules', v.pkg, f))); }
    }
    const pickerConfig = { idPrefix: MD_BROWSER_PICKER_PREFIX, allowOtherFile: true, showGroupSelector: true };
    const picker = {
        html: getDocumentPickerHtml({ ...pickerConfig, groupLabel: 'Type:', fileLabel: 'File:' }),
        css: getDocumentPickerCss(),
        script: getDocumentPickerScript(pickerConfig),
    };
    files.set('picker/picker.html', Buffer.from(picker.html));
    files.set('picker/picker.css', Buffer.from(picker.css));
    files.set('picker/picker.js', Buffer.from(picker.script));
    files.set('index.template.html', Buffer.from(mdBrowserBundleTemplate(fs.readFileSync(path.join(root, 'media', 'markdownBrowser', 'index.html'), 'utf8'), picker)));
    const protocol = {
        protocolVersion: MD_BROWSER_PROTOCOL_VERSION,
        capabilities: MD_BROWSER_CAPABILITIES,
        pickerPrefix: MD_BROWSER_PICKER_PREFIX,
        pageMessages: MD_BROWSER_PAGE_MESSAGES,
        hostMessages: MD_BROWSER_HOST_MESSAGES,
    };
    files.set('protocol.json', Buffer.from(`${JSON.stringify(protocol, null, 2)}\n`));
    files.set('PROTOCOL.md', fs.readFileSync(path.join(root, 'doc', 'md_browser_page_protocol.md')));
    files.set('README.md', fs.readFileSync(path.join(root, '_agent_guidelines', 'md_browser_bundle.md')));
    return files;
}

/** The manifest of `files` built from `source`. */
export function mdBrowserBundleManifest(extensionRoot: string, files: Map<string, Buffer>, source: MdBrowserBundleSource): MdBrowserBundleManifest {
    const list = [...files.entries()]
        .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
        .map(([p, data]) => ({ path: p, size: data.length, sha256: sha256(data) }));
    const contentHash = sha256(list.map((f) => `${f.path}\0${f.sha256}\n`).join(''));
    const when = new Date(source.date);
    if (Number.isNaN(when.getTime())) { throw new Error(`The source date is no date: ${source.date}`); }
    const iso = when.toISOString().replace(/\.\d{3}Z$/, 'Z');
    const ymd = iso.slice(0, 10).replace(/-/g, '');
    const hhmm = Number(iso.slice(11, 13) + iso.slice(14, 16));
    const vendored: Record<string, string> = {};
    for (const v of VENDORED) {
        vendored[v.name] = (JSON.parse(fs.readFileSync(path.join(extensionRoot, 'node_modules', v.pkg, 'package.json'), 'utf8')) as { version: string }).version;
    }
    return {
        format: MD_BROWSER_BUNDLE_FORMAT,
        bundleVersion: `${MD_BROWSER_PROTOCOL_VERSION}.${ymd}.${hhmm}+${contentHash.slice(0, 12)}`,
        protocolVersion: MD_BROWSER_PROTOCOL_VERSION,
        sourceCommit: source.commit,
        sourceDate: iso,
        vendored,
        entry: 'index.template.html',
        tokens: MD_BROWSER_BUNDLE_TOKENS,
        contentHash,
        files: list,
    };
}

/** What a write did, by bundle-relative path. */
export interface MdBrowserBundleWrite {
    manifest: MdBrowserBundleManifest;
    /** Files new or changed (the manifest included when it changed). */
    written: string[];
    /** Files the folder held that the bundle no longer has. */
    removed: string[];
}

function listTree(dir: string, prefix = ''): string[] {
    if (!fs.existsSync(dir)) { return []; }
    return fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
        const rel = prefix ? `${prefix}/${e.name}` : e.name;
        return e.isDirectory() ? listTree(path.join(dir, e.name), rel) : [rel];
    });
}

/**
 * Write the bundle into `outDir`: changed files only, files the bundle no
 * longer has removed (with folders left empty), the manifest last.
 */
export function writeMdBrowserBundle(extensionRoot: string, outDir: string, source: MdBrowserBundleSource): MdBrowserBundleWrite {
    const files = collectMdBrowserBundle(extensionRoot);
    const manifest = mdBrowserBundleManifest(extensionRoot, files, source);
    files.set(MD_BROWSER_BUNDLE_MANIFEST, Buffer.from(`${JSON.stringify(manifest, null, 2)}\n`));
    const out = path.resolve(outDir);
    const written: string[] = [];
    const removed = listTree(out).filter((rel) => !files.has(rel)).sort();
    for (const rel of removed) { fs.rmSync(path.join(out, rel)); }
    for (const rel of removed) {
        for (let dir = path.dirname(path.join(out, rel)); dir.startsWith(out) && dir !== out; dir = path.dirname(dir)) {
            if (fs.existsSync(dir) && fs.readdirSync(dir).length === 0) { fs.rmdirSync(dir); } else { break; }
        }
    }
    const order = [...files.keys()].filter((k) => k !== MD_BROWSER_BUNDLE_MANIFEST).sort().concat(MD_BROWSER_BUNDLE_MANIFEST);
    for (const rel of order) {
        const target = path.join(out, rel);
        const data = files.get(rel)!;
        if (fs.existsSync(target) && fs.readFileSync(target).equals(data)) { continue; }
        fs.mkdirSync(path.dirname(target), { recursive: true });
        fs.writeFileSync(target, data);
        written.push(rel);
    }
    return { manifest, written, removed };
}

/** Why a bundle folder does not hold what its manifest lists (empty: it does). */
export function verifyMdBrowserBundle(dir: string): string[] {
    const file = path.join(dir, MD_BROWSER_BUNDLE_MANIFEST);
    if (!fs.existsSync(file)) { return [`${MD_BROWSER_BUNDLE_MANIFEST} is missing`]; }
    const manifest = JSON.parse(fs.readFileSync(file, 'utf8')) as MdBrowserBundleManifest;
    const problems: string[] = [];
    for (const f of manifest.files) {
        const p = path.join(dir, f.path);
        if (!fs.existsSync(p)) { problems.push(`${f.path} is missing`); continue; }
        if (sha256(fs.readFileSync(p)) !== f.sha256) { problems.push(`${f.path} differs from the manifest`); }
    }
    return problems;
}

/** What a host supplies to fill the template. */
export interface MdBrowserBundleHost {
    /** URL of the bundle folder (no trailing slash needed). */
    bundleUri: string;
    /** What the content security policy admits the page's files from. */
    cspSource: string;
    /** The page's script nonce. */
    nonce: string;
    /**
     * The host's own script, put first in <head> with the nonce: it publishes `window.__tomVscodeApi` and
     * `window.__INIT__` (protocol version, capabilities, optional first-paint content) before any page script runs.
     */
    hostScript: string;
}

/** `index.template.html` filled for a host, as _agent_guidelines/md_browser_bundle.md describes it. */
export function fillMdBrowserBundleTemplate(template: string, host: MdBrowserBundleHost): string {
    const html = template
        .split('{{bundleUri}}').join(host.bundleUri.replace(/\/$/, ''))
        .split('{{cspSource}}').join(host.cspSource)
        .split('{{nonce}}').join(host.nonce);
    return html.replace(/<head[^>]*>/i, (head) => `${head}\n    <script nonce="${host.nonce}">\n${host.hostScript}\n</script>`);
}
