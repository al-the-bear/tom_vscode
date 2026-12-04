/**
 * The MD Browser host's side of a document's local images (mdbimg1; src/handlers/markdownBrowser-handler.ts): the real
 * panel under the vscode stub, in a sandbox whose workspace folder `ws/` holds `_ai` as a symlink onto `ai_real/`
 * outside it (as `_ai` links onto the root's clone).
 *
 *   IH-1 the panel's image roots are the real paths: the workspace folder and `_ai`'s real folder (outside the
 *        workspace folder's real path)
 *   IH-2 `mdContent` carries `images`: for a document in the workspace folder and for one under `_ai/` (opened
 *        through the symlink), `images/x.svg` and `../images/y.png` map to the webview URIs of the real files
 */

import * as fs from 'fs';
import * as path from 'path';
import test, { after, describe } from 'node:test';
import assert from 'node:assert/strict';

import { installVscodeStub } from '../../tools/__tests__/_vscode-stub.js';

const EXT = path.join(__dirname, '..', '..', '..');
const SANDBOX = fs.realpathSync(fs.mkdtempSync(path.join(EXT, '..', '..', '..', 'ztmp', 'vscode_extension_261204_mdbimg1_ih-')));
const WS = path.join(SANDBOX, 'ws');
const AI_REAL = path.join(SANDBOX, 'ai_real');
const put = (p: string, text = 'x'): string => { fs.mkdirSync(path.dirname(p), { recursive: true }); fs.writeFileSync(p, text); return p; };
const DOC = '# Doc\n\n![X](images/x.svg)\n\n![Y](../images/y.png)\n';
put(path.join(WS, 'docs', 'images', 'x.svg'), '<svg xmlns="http://www.w3.org/2000/svg"/>');
put(path.join(WS, 'images', 'y.png'));
put(path.join(WS, 'docs', 'doc.md'), DOC);
put(path.join(AI_REAL, 'quests', 'q', 'ideas', 'images', 'x.svg'), '<svg xmlns="http://www.w3.org/2000/svg"/>');
put(path.join(AI_REAL, 'quests', 'q', 'images', 'y.png'));
put(path.join(AI_REAL, 'quests', 'q', 'ideas', 'doc.md'), DOC);
fs.symlinkSync(path.relative(WS, AI_REAL), path.join(WS, '_ai'), 'dir');

const stubbed = installVscodeStub({ workspaceFolders: [WS] });
const win = stubbed.stub.window as Record<string, unknown>;
win.registerWebviewPanelSerializer = () => ({ dispose: () => undefined });

// Safe to import after the stub is wired into the resolver.
import { disposeMarkdownBrowser, mdBrowserImageRoots, openMarkdownBrowser, registerMarkdownBrowser } from '../markdownBrowser-handler.js';
import { setExtensionPath } from '../handler_shared.js';

setExtensionPath(EXT);
const memento = () => { const m = new Map<string, unknown>(); return { get: (k: string, d?: unknown) => (m.has(k) ? m.get(k) : d), update: async (k: string, v: unknown) => { m.set(k, v); }, keys: () => [...m.keys()] }; };
const context = {
    subscriptions: [] as unknown[],
    extensionUri: (stubbed.stub.Uri as { file(p: string): unknown }).file(EXT),
    extensionPath: EXT,
    workspaceState: memento(),
    globalState: memento(),
} as never;
registerMarkdownBrowser(context);

// eslint-disable-next-line @typescript-eslint/naming-convention -- the stub's test hooks
interface StubPanel { webview: { __posted: Array<Record<string, unknown>>; __receive(m: unknown): unknown }; visible: boolean; dispose(): void }
const panels = () => win.__webviewPanels as StubPanel[];
const settle = () => new Promise((r) => setTimeout(r, 10));
async function imagesOf(file: string): Promise<Record<string, { uri?: string }>> {
    openMarkdownBrowser(context, file);
    const panel = panels()[panels().length - 1];
    await panel.webview.__receive({ type: 'webviewReady' });
    await settle();
    const content = panel.webview.__posted.filter((m) => m.type === 'mdContent').at(-1)!;
    panel.dispose();
    return content.images as Record<string, { uri?: string }>;
}
/** The file path a stub webview URI names. */
const fileOf = (uri: string | undefined): string => decodeURIComponent(String(uri).replace(/^file:\/\//, ''));

describe('MD Browser host: local images', () => {
    after(async () => {
        for (const p of panels()) { if (p.visible) { p.dispose(); } }
        await disposeMarkdownBrowser();
        fs.rmSync(SANDBOX, { recursive: true, force: true });
    });

    test('IH-1: the image roots are real paths, _ai\'s included', () => {
        const roots = mdBrowserImageRoots();
        assert.ok(roots.includes(WS), JSON.stringify(roots));
        assert.ok(roots.includes(AI_REAL), `the real _ai folder: ${JSON.stringify(roots)}`);
    });

    test('IH-2: mdContent carries the images, in the workspace folder and under _ai/', async () => {
        const inWs = await imagesOf(path.join(WS, 'docs', 'doc.md'));
        assert.deepEqual(Object.keys(inWs).sort(), ['../images/y.png', 'images/x.svg']);
        assert.equal(fileOf(inWs['images/x.svg'].uri), path.join(WS, 'docs', 'images', 'x.svg'));
        assert.equal(fileOf(inWs['../images/y.png'].uri), path.join(WS, 'images', 'y.png'));

        const underAi = await imagesOf(path.join(WS, '_ai', 'quests', 'q', 'ideas', 'doc.md'));
        assert.equal(fileOf(underAi['images/x.svg'].uri), path.join(AI_REAL, 'quests', 'q', 'ideas', 'images', 'x.svg'));
        assert.equal(fileOf(underAi['../images/y.png'].uri), path.join(AI_REAL, 'quests', 'q', 'images', 'y.png'));
    });
});
