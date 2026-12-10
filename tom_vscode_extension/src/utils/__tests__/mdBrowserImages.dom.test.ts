/**
 * The MD Browser shows a document's local images (mdbimg1; src/utils/mdBrowserImages.ts, media/markdownBrowser/main.js).
 * A sandbox stands for the layout: a workspace folder `ws/` with a document in `ws/docs/`, and `ws/_ai` a symlink onto
 * `ai_real/` outside it (as `_ai` links onto the root's clone). The page runs in a JSDOM.
 *
 *   IM-1 the sources a document names: inline images (with a title, in `<…>`), reference definitions, raw HTML `<img>`
 *        (double, single, unquoted); `https:`, `data:`, an absolute path and a fragment are not resolved
 *   IM-2 resolved against the document's folder, symlinks followed: `images/x.svg` and `../images/y.png` of a document
 *        in the workspace folder and of one under `_ai/` (opened through the symlink) map to webview URIs of the real
 *        files; a file that is not there is `notFound`; one outside every root `outsideRoots`; `%20` decoded
 *   IM-3 the page: a relative Markdown image and a raw HTML one load from their URIs, an `https:` and a `data:` image
 *        stay as they are, a missing one becomes a placeholder naming its path; an image a later render adds (a
 *        patched block) is resolved too; without a map (an older host) sources stay as written
 */

import test, { after, describe } from 'node:test';
import assert from 'node:assert/strict';
import * as fs from 'fs';
import * as path from 'path';
import { JSDOM } from 'jsdom';

import { imageSources, isRelativeImageSource, resolveImages } from '../mdBrowserImages.js';

const ROOT = path.join(__dirname, '..', '..', '..');
const SANDBOX = fs.realpathSync(fs.mkdtempSync(path.join(ROOT, '..', '..', '..', 'ztmp', 'vscode_extension_261204_mdbimg1_im-')));
after(() => fs.rmSync(SANDBOX, { recursive: true, force: true }));
const put = (p: string, text = 'x'): string => { fs.mkdirSync(path.dirname(p), { recursive: true }); fs.writeFileSync(p, text); return p; };

// The layout: ws/ (a workspace folder), ai_real/ (the root's _ai clone), ws/_ai → ../ai_real.
const WS = path.join(SANDBOX, 'ws');
const AI_REAL = path.join(SANDBOX, 'ai_real');
put(path.join(WS, 'docs', 'images', 'x.svg'), '<svg xmlns="http://www.w3.org/2000/svg"/>');
put(path.join(WS, 'images', 'y.png'));
put(path.join(WS, 'docs', 'images', 'with space.svg'), '<svg xmlns="http://www.w3.org/2000/svg"/>');
put(path.join(AI_REAL, 'quests', 'q', 'ideas', 'images', 'x.svg'), '<svg xmlns="http://www.w3.org/2000/svg"/>');
put(path.join(AI_REAL, 'quests', 'q', 'images', 'y.png'));
put(path.join(SANDBOX, 'elsewhere', 'z.png'));
fs.symlinkSync(path.relative(WS, AI_REAL), path.join(WS, '_ai'), 'dir');
const DOC = '# Doc\n\n![X](images/x.svg)\n\n![Y](../images/y.png "a title")\n';
const deps = { realpath: (p: string) => fs.realpathSync(p), roots: [WS, AI_REAL], toUri: (p: string) => `https://webview.test${p}` };

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Win = any;
const asset = (file: string): string => fs.readFileSync(path.join(ROOT, 'media', 'markdownBrowser', file), 'utf-8');
function page(): Win {
    const body = asset('index.html').split('<body>')[1].split('<script')[0].replace(/\{\{[a-zA-Z]+\}\}/g, '');
    const dom = new JSDOM(`<!DOCTYPE html><body>${body}</body>`, { runScripts: 'outside-only', pretendToBeVisual: true });
    const window = dom.window as Win;
    window.acquireVsCodeApi = () => ({ postMessage: () => undefined, setState: () => undefined });
    window.eval(fs.readFileSync(path.join(ROOT, 'node_modules', 'marked', 'lib', 'marked.umd.js'), 'utf-8'));
    window.eval(fs.readFileSync(path.join(ROOT, 'media', 'shared', 'mdQuestions.js'), 'utf-8'));
    window.eval(asset('blocks.js'));
    window.eval(asset('teamReview.js'));
    window.eval(asset('main.js'));
    return window;
}
const flush = () => new Promise((r) => setTimeout(r, 20));

describe('MD Browser: local images', () => {
    test('MBI-1: the sources a document names', () => {
        const md = [
            '![a](images/a.svg)', '![b](images/b.png "title")', '![c](<images/c d.svg>)', '![r][ref]', '',
            '[ref]: images/ref.png', '',
            '<img src="html/d.svg"> <img src=\'html/e.png\'> <img alt=x src=html/f.png>',
            '![web](https://example.com/w.png) ![inline](data:image/png;base64,AAA) ![abs](/abs/p.png) ![frag](#x)',
        ].join('\n');
        assert.deepEqual(imageSources(md), ['images/a.svg', 'images/b.png', 'images/c d.svg', 'images/ref.png', 'html/d.svg', 'html/e.png', 'html/f.png']);
        assert.equal(isRelativeImageSource('../images/y.png'), true);
        assert.equal(isRelativeImageSource('C:\\x\\y.png'), false, 'a Windows absolute path');
        assert.equal(isRelativeImageSource('vscode-resource:/x'), false);
    });

    test('MBI-2: resolved against the document\'s folder, symlinks followed', () => {
        // A document in the workspace folder.
        const inWs = resolveImages(path.join(WS, 'docs', 'doc.md'), DOC, deps);
        assert.deepEqual(inWs, {
            'images/x.svg': { uri: `https://webview.test${path.join(WS, 'docs', 'images', 'x.svg')}` },
            '../images/y.png': { uri: `https://webview.test${path.join(WS, 'images', 'y.png')}` },
        });
        // A document under _ai/, opened through the symlink: the real files, inside the _ai root.
        const underAi = resolveImages(path.join(WS, '_ai', 'quests', 'q', 'ideas', 'doc.md'), DOC, deps);
        assert.deepEqual(underAi, {
            'images/x.svg': { uri: `https://webview.test${path.join(AI_REAL, 'quests', 'q', 'ideas', 'images', 'x.svg')}` },
            '../images/y.png': { uri: `https://webview.test${path.join(AI_REAL, 'quests', 'q', 'images', 'y.png')}` },
        });
        // Not there; outside every root; an escaped space.
        const odd = resolveImages(path.join(WS, 'docs', 'doc.md'), '![m](images/missing.svg) ![o](../../elsewhere/z.png) ![s](images/with%20space.svg)', deps);
        assert.deepEqual(odd['images/missing.svg'], { missing: 'notFound', path: path.join(WS, 'docs', 'images', 'missing.svg') });
        assert.deepEqual(odd['../../elsewhere/z.png'], { missing: 'outsideRoots', path: path.join(SANDBOX, 'elsewhere', 'z.png') });
        assert.deepEqual(odd['images/with%20space.svg'], { uri: `https://webview.test${path.join(WS, 'docs', 'images', 'with space.svg')}` });
    });

    test('MBI-3: the page swaps the sources, shows a placeholder for a missing one', async () => {
        const window = page();
        const text = [
            '# Doc', '', '![X](images/x.svg)', '', '<p><img src="../images/y.png" alt="Y"></p>', '',
            '![web](https://example.com/w.png)', '', '![inline](data:image/png;base64,AAA)', '', '![gone](images/missing.svg)', '',
        ].join('\n');
        const images = {
            'images/x.svg': { uri: 'https://webview.test/x.svg' },
            '../images/y.png': { uri: 'https://webview.test/y.png' },
            'images/missing.svg': { missing: 'notFound', path: '/ws/docs/images/missing.svg' },
        };
        window.dispatchEvent(new window.MessageEvent('message', { data: { type: 'mdContent', content: text, filePath: '/ws/docs/doc.md', relativePath: 'docs/doc.md', crlf: false, images } }));
        await flush();
        const srcs = [...window.document.querySelectorAll('#contentArea img')].map((i: Win) => i.getAttribute('src'));
        assert.deepEqual(srcs, ['https://webview.test/x.svg', 'https://webview.test/y.png', 'https://example.com/w.png', 'data:image/png;base64,AAA']);
        const missing = window.document.querySelector('#contentArea .mdb-image-missing');
        assert.ok(missing, 'a placeholder');
        assert.match(missing.textContent, /gone — not found: \/ws\/docs\/images\/missing\.svg/);
        // An image a later render adds (a block patched after an edit) is resolved as well.
        const added = window.document.createElement('img');
        added.setAttribute('src', 'images/x.svg');
        window.document.querySelector('#contentArea p').appendChild(added);
        await flush();
        assert.equal(added.getAttribute('src'), 'https://webview.test/x.svg');

        // An older host sends no map: the sources stay as written.
        const old = page();
        old.dispatchEvent(new old.MessageEvent('message', { data: { type: 'mdContent', content: '![X](images/x.svg)\n', filePath: '/ws/d.md', relativePath: 'd.md', crlf: false } }));
        await flush();
        assert.equal(old.document.querySelector('#contentArea img').getAttribute('src'), 'images/x.svg');
    });
});
