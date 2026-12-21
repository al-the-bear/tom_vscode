/**
 * The MD Browser page as a bundle for other hosts (04c_woneb2; src/handlers/mdBrowserBundle.ts,
 * scripts/md-browser-bundle.cjs, _agent_guidelines/md_browser_bundle.md).
 *
 *   MBB-1 the bundle holds the page, media/shared/, the vendored libraries, the picker, the template, the protocol
 *         as data and the documents; its manifest lists every file with its sha256, the protocol version, the
 *         source commit and the vendored versions, and nothing of the time of the build
 *   MBB-2 the build is reproducible: two writes give the same bytes; a second write into the same folder writes
 *         nothing; files the bundle no longer has are removed; the content hash does not depend on the source date
 *   MBB-3 a host shows the page from the bundle as the guideline's § 4 says: the template filled with the bundle's
 *         URL, the CSP source and a nonce, the host script first; the page renders the document and posts
 *         webviewReady with the manifest's protocol version
 *   MBB-4 the script writes a bundle, skips publishing when the release is skipped, and refuses without a
 *         tom_binaries checkout
 */

import test, { after, describe } from 'node:test';
import assert from 'node:assert/strict';
import * as fs from 'fs';
import * as path from 'path';
import { pathToFileURL } from 'url';
import { spawnSync } from 'child_process';
import { JSDOM, VirtualConsole } from 'jsdom';

import {
    MD_BROWSER_BUNDLE_MANIFEST, MD_BROWSER_BUNDLE_TOKENS, fillMdBrowserBundleTemplate, verifyMdBrowserBundle,
    writeMdBrowserBundle, type MdBrowserBundleManifest,
} from '../mdBrowserBundle.js';
import {
    MD_BROWSER_CAPABILITIES, MD_BROWSER_HOST_MESSAGES, MD_BROWSER_PAGE_MESSAGES, MD_BROWSER_PROTOCOL_VERSION,
} from '../../utils/mdBrowserProtocol.js';

const EXT = path.resolve(__dirname, '..', '..', '..');
const SANDBOX = fs.realpathSync(fs.mkdtempSync(path.join(EXT, '..', '..', '..', 'ztmp', 'vscode_extension_261222_04c_woneb2_bundle-')));
after(() => { fs.rmSync(SANDBOX, { recursive: true, force: true }); });
const SOURCE = { commit: 'a'.repeat(40), date: '2026-12-22T11:05:00+01:00' };

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Win = any;
const sleep = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms));

function tree(dir: string, prefix = ''): string[] {
    return fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
        const rel = prefix ? `${prefix}/${e.name}` : e.name;
        return e.isDirectory() ? tree(path.join(dir, e.name), rel) : [rel];
    }).sort();
}
const read = (dir: string, rel: string): Buffer => fs.readFileSync(path.join(dir, rel));
const manifestOf = (dir: string): MdBrowserBundleManifest => JSON.parse(read(dir, MD_BROWSER_BUNDLE_MANIFEST).toString('utf8'));

describe('the MD Browser page bundle', () => {
    const one = path.join(SANDBOX, 'one');
    const first = writeMdBrowserBundle(EXT, one, SOURCE);

    test('MBB-1: the bundle holds the page and a manifest of every file', () => {
        const files = tree(one);
        const m = manifestOf(one);
        assert.deepEqual(m, JSON.parse(JSON.stringify(first.manifest)), 'the manifest written is the one answered');
        assert.deepEqual(m.files.map((f) => f.path).concat(MD_BROWSER_BUNDLE_MANIFEST).sort(), files, 'the manifest lists every file');
        assert.deepEqual(verifyMdBrowserBundle(one), [], 'every file has its listed sha256');
        for (const f of fs.readdirSync(path.join(EXT, 'media', 'markdownBrowser'))) {
            assert.ok(read(one, `page/${f}`).equals(fs.readFileSync(path.join(EXT, 'media', 'markdownBrowser', f))), `page/${f}`);
        }
        for (const f of fs.readdirSync(path.join(EXT, 'media', 'shared'))) {
            assert.ok(read(one, `shared/${f}`).equals(fs.readFileSync(path.join(EXT, 'media', 'shared', f))), `shared/${f}`);
        }
        for (const f of ['vendor/marked/marked.umd.js', 'vendor/marked/LICENSE.md', 'vendor/mermaid/mermaid.min.js', 'vendor/mermaid/LICENSE',
            'vendor/codicons/codicon.css', 'vendor/codicons/codicon.ttf', 'vendor/codicons/LICENSE', 'picker/picker.html', 'picker/picker.css',
            'picker/picker.js', 'index.template.html', 'protocol.json', 'PROTOCOL.md', 'README.md']) {
            assert.ok(files.includes(f), `${f} is in the bundle`);
        }
        const version = (pkg: string): string => JSON.parse(fs.readFileSync(path.join(EXT, 'node_modules', pkg, 'package.json'), 'utf8')).version;
        assert.deepEqual(m.vendored, { marked: version('marked'), mermaid: version('mermaid'), codicons: version('@vscode/codicons') });
        assert.equal(m.protocolVersion, MD_BROWSER_PROTOCOL_VERSION);
        assert.equal(m.format, 1);
        assert.equal(m.sourceCommit, SOURCE.commit);
        assert.equal(m.sourceDate, '2026-12-22T10:05:00Z', 'the source date in UTC');
        assert.equal(m.bundleVersion, `${MD_BROWSER_PROTOCOL_VERSION}.20261222.1005+${m.contentHash.slice(0, 12)}`);
        assert.deepEqual(m.tokens, [...MD_BROWSER_BUNDLE_TOKENS]);
        assert.equal(m.entry, 'index.template.html');
        assert.doesNotMatch(read(one, MD_BROWSER_BUNDLE_MANIFEST).toString(), /builtAt|"time"|"host"/, 'no time or host of the build');
        const protocol = JSON.parse(read(one, 'protocol.json').toString());
        assert.deepEqual(protocol, {
            protocolVersion: MD_BROWSER_PROTOCOL_VERSION, capabilities: [...MD_BROWSER_CAPABILITIES], pickerPrefix: 'mdBrowser',
            pageMessages: MD_BROWSER_PAGE_MESSAGES, hostMessages: MD_BROWSER_HOST_MESSAGES,
        });
        assert.ok(read(one, 'PROTOCOL.md').equals(fs.readFileSync(path.join(EXT, 'doc', 'md_browser_page_protocol.md'))));
        assert.ok(read(one, 'README.md').equals(fs.readFileSync(path.join(EXT, '_agent_guidelines', 'md_browser_bundle.md'))));
        const template = read(one, 'index.template.html').toString();
        assert.deepEqual([...new Set(template.match(/\{\{\w+\}\}/g))].sort(), MD_BROWSER_BUNDLE_TOKENS.map((t) => `{{${t}}}`).sort(), 'the template leaves only the host\'s three tokens');
        assert.doesNotMatch(template, /vscode-(resource|webview)|acquireVsCodeApi/, 'the template names nothing of VS Code');
        for (const s of template.match(/<script\b[^>]*>/g) ?? []) { assert.match(s, /nonce="\{\{nonce\}\}"/, `${s} carries the nonce`); }
    });

    test('MBB-2: the build is reproducible', () => {
        const two = path.join(SANDBOX, 'two');
        writeMdBrowserBundle(EXT, two, SOURCE);
        assert.deepEqual(tree(two), tree(one));
        for (const rel of tree(one)) { assert.ok(read(one, rel).equals(read(two, rel)), `${rel} is byte for byte the same`); }
        const again = writeMdBrowserBundle(EXT, two, SOURCE);
        assert.deepEqual([again.written, again.removed], [[], []], 'a second write changes nothing');
        fs.mkdirSync(path.join(two, 'page', 'old'), { recursive: true });
        fs.writeFileSync(path.join(two, 'page', 'old', 'gone.js'), '');
        fs.writeFileSync(path.join(two, 'stale.txt'), '');
        const cleaned = writeMdBrowserBundle(EXT, two, SOURCE);
        assert.deepEqual(cleaned.removed, ['page/old/gone.js', 'stale.txt']);
        assert.equal(fs.existsSync(path.join(two, 'page', 'old')), false, 'the emptied folder goes too');
        assert.deepEqual(tree(two), tree(one));
        const later = writeMdBrowserBundle(EXT, path.join(SANDBOX, 'three'), { commit: 'b'.repeat(40), date: '2026-12-23T08:00:00Z' }).manifest;
        assert.equal(later.contentHash, first.manifest.contentHash, 'the content hash is the content\'s');
        assert.notEqual(later.bundleVersion, first.manifest.bundleVersion);
        fs.writeFileSync(path.join(one, 'page', 'main.js'), 'changed');
        assert.deepEqual(verifyMdBrowserBundle(one), ['page/main.js differs from the manifest']);
        writeMdBrowserBundle(EXT, one, SOURCE);
    });

    test('MBB-3: a host shows the page from the bundle as the guideline says', async (t) => {
        const m = manifestOf(one);
        const content = { type: 'mdContent', content: '# From the bundle\n\nShown by a host that is not VS Code.\n', filePath: 'bundle.md', relativePath: 'bundle.md', fileName: 'bundle.md', liveMode: false, crlf: false, lineMap: null };
        const hostScript = `window.__INIT__ = ${JSON.stringify({ protocolVersion: m.protocolVersion, capabilities: [] })};
window.__hostMessages = [];
window.__tomVscodeApi = {
    postMessage: function (msg) {
        window.__hostMessages.push(msg);
        if (msg && msg.type === 'webviewReady') { setTimeout(function () { window.postMessage(${JSON.stringify(content)}, '*'); }, 0); }
    },
    getState: function () { return {}; },
    setState: function (s) { return s; },
};`;
        const html = fillMdBrowserBundleTemplate(read(one, m.entry).toString(), {
            bundleUri: pathToFileURL(one).toString(), cspSource: 'file:', nonce: 'n0nce', hostScript,
        });
        assert.doesNotMatch(html, /\{\{\w+\}\}/, 'every token is filled');
        const file = path.join(SANDBOX, 'host.html');
        fs.writeFileSync(file, html);
        const errors: string[] = [];
        const virtualConsole = new VirtualConsole();
        virtualConsole.on('jsdomError', (e: Error) => errors.push(String(e?.message ?? e)));
        const dom = await JSDOM.fromFile(file, { runScripts: 'dangerously', resources: 'usable', pretendToBeVisual: true, virtualConsole });
        const w = dom.window as Win;
        t.after(() => w.close());
        for (let i = 0; i < 100 && !w.document.querySelector('#contentArea h1'); i++) { await sleep(50); }
        const ready = (w.__hostMessages ?? []).find((msg: Win) => msg.type === 'webviewReady');
        assert.ok(ready, `the page posted webviewReady (${errors.join('; ')})`);
        assert.equal(ready.protocolVersion, m.protocolVersion, 'the page speaks the manifest\'s protocol');
        assert.match(w.document.querySelector('#contentArea h1')?.textContent ?? '', /From the bundle/, errors.join('\n'));
        assert.equal(typeof w.marked, 'object', 'marked loaded from vendor/');
    });

    test('MBB-4: the script writes, skips with the release and refuses without tom_binaries', () => {
        const script = path.join(EXT, 'scripts', 'md-browser-bundle.cjs');
        const out = path.join(SANDBOX, 'script');
        const wrote = spawnSync(process.execPath, [script, 'write', '--out', out], { cwd: EXT, encoding: 'utf8' });
        assert.equal(wrote.status, 0, wrote.stderr);
        assert.deepEqual(verifyMdBrowserBundle(out), []);
        assert.equal(manifestOf(out).contentHash, first.manifest.contentHash, 'the script builds the same content');
        const empty = path.join(SANDBOX, 'no-binaries');
        fs.mkdirSync(empty);
        const env: NodeJS.ProcessEnv = { ...process.env };
        env.TOM_BINARIES_ROOT = empty;
        const skipped = spawnSync(process.execPath, [script, 'publish', '--precheck', 'skip --no-release given'], { cwd: EXT, encoding: 'utf8', env });
        assert.equal(skipped.status, 0);
        assert.match(skipped.stdout, /not published: --no-release given/);
        assert.deepEqual(fs.readdirSync(empty), [], 'nothing written');
        const refused = spawnSync(process.execPath, [script, 'publish', '--no-push'], { cwd: EXT, encoding: 'utf8', env });
        assert.equal(refused.status, 1);
        assert.match(refused.stderr, /No tom_binaries checkout/);
    });
});
