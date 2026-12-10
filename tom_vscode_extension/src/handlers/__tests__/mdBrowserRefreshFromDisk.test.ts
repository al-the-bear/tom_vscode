/**
 * The MD Browser sends its file again only when the text changed (vscimpb204b; src/handlers/markdownBrowser-handler.ts
 * `_refreshFromDisk`): the real panel under the vscode stub, the file watcher fired by hand, the mtime poll and the
 * watcher's debounce on node's mocked timers.
 *
 *   RD-1 the file only touched (its time changed, its text the same): neither the mtime poll nor the watcher sends it
 *        again; a tool's write notice and a reveal with the same text neither
 *   RD-2 the panel's own save: sent once with the edit's reply; the watcher and the poll that follow send nothing
 *   RD-3 a real change on disk: the poll sends the new text once; the watcher after it nothing more
 *   RD-4 ten minutes with the panel open and nobody saving: nothing written, nothing sent
 */

import * as fs from 'fs';
import * as path from 'path';
import test, { after, before, describe, mock } from 'node:test';
import assert from 'node:assert/strict';

import { installVscodeStub, stubFileWatchers } from '../../tools/__tests__/_vscode-stub.js';

const EXT = path.join(__dirname, '..', '..', '..');
const ws = fs.realpathSync(fs.mkdtempSync(path.join(EXT, '..', '..', '..', 'ztmp', 'vscode_extension_261204_vscimpb204b_rd-')));
const stubbed = installVscodeStub({ workspaceFolders: [ws] });
const win = stubbed.stub.window as Record<string, unknown>;
win.registerWebviewPanelSerializer = () => ({ dispose: () => undefined });

// Safe to import after the stub is wired into the resolver.
import { disposeMarkdownBrowser, openMarkdownBrowser, registerMarkdownBrowser } from '../markdownBrowser-handler.js';
import { setExtensionPath } from '../handler_shared.js';
import { notifyDocumentWritten } from '../../services/documentWrites.js';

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
interface StubWebview { __posted: Array<Record<string, unknown>>; __receive(m: unknown): unknown }
interface StubPanel { webview: StubWebview; visible: boolean; dispose(): void }
const panels = () => win.__webviewPanels as StubPanel[];
const lastPanel = () => panels()[panels().length - 1];
const DOC = '# Decisions\n\n> **❓ Q-1 — Storage:** Where?\n>\n> **Answer:**\n';
const contents = (p: StubPanel) => p.webview.__posted.filter((m) => m.type === 'mdContent');
/** Let the panel's promises run (setImmediate is not mocked). */
const settle = () => new Promise((r) => setImmediate(r));
/** Advance the mocked clock in one-second steps, so the poll runs at each. */
async function advance(ms: number): Promise<void> {
    for (let t = 0; t < ms; t += 1000) { mock.timers.tick(Math.min(1000, ms - t)); await settle(); }
}
/** Move the file's time forward without changing its text. */
function touch(file: string, seconds: number): void {
    const t = new Date(Date.now() + seconds * 1000);
    fs.utimesSync(file, t, t);
}
let counter = 0;
async function openOn(text: string): Promise<{ file: string; panel: StubPanel }> {
    const file = path.join(ws, `doc-${++counter}.md`);
    fs.writeFileSync(file, text);
    openMarkdownBrowser(context, file);
    const panel = lastPanel();
    await panel.webview.__receive({ type: 'webviewReady' });
    await settle();
    assert.equal(contents(panel).length, 1, 'the first rendering');
    return { file, panel };
}
const watcherOf = (file: string) => stubFileWatchers().filter((w) => !w.disposed && String((w.pattern as { pattern?: string }).pattern) === path.basename(file)).at(-1)!;

describe('MD Browser: a refresh from disk only for a changed text', () => {
    // The runtime's form ({apis}); @types/node here still declares the older array form.
    before(() => { (mock.timers.enable as unknown as (o: { apis: string[] }) => void)({ apis: ['setInterval', 'setTimeout'] }); });
    after(async () => {
        mock.timers.reset();
        for (const p of panels()) { if (p.visible) { p.dispose(); } }
        await disposeMarkdownBrowser();
        fs.rmSync(ws, { recursive: true, force: true });
    });

    test('MBRFD-1: the file only touched', async () => {
        const { file, panel } = await openOn(DOC);
        touch(file, 60);
        await advance(3000);
        assert.equal(contents(panel).length, 1, 'the mtime poll sends nothing');
        watcherOf(file).fireChange();
        await advance(1000);
        assert.equal(contents(panel).length, 1, 'the watcher neither');
        notifyDocumentWritten(file);
        await settle();
        openMarkdownBrowser(context, file, { show: {} });
        await settle();
        assert.equal(contents(panel).length, 1, 'a tool\'s notice and a reveal neither');
        panel.dispose();
    });

    test('MBRFD-2: the panel\'s own save', async () => {
        const { file, panel } = await openOn(DOC);
        await panel.webview.__receive({ type: 'applyEdit', filePath: file, startLine: 4, endLine: 5, expected: '> **Answer:**', replacement: '> **Answer:** (a)', editId: 7 });
        await settle();
        const reply = panel.webview.__posted.find((m) => m.type === 'editResult');
        assert.equal(reply?.ok, true, String(reply?.error));
        assert.match(fs.readFileSync(file, 'utf8'), /> \*\*Answer:\*\* \(a\)/);
        assert.equal(contents(panel).length, 2, 'sent once, with the save');
        watcherOf(file).fireChange();
        await advance(3000);
        assert.equal(contents(panel).length, 2, 'the watcher and the poll after it send nothing');
        panel.dispose();
    });

    test('MBRFD-3: a real change on disk', async () => {
        const { file, panel } = await openOn(DOC);
        fs.writeFileSync(file, DOC.replace('> **Answer:**', '> **Answer:** (b) written elsewhere'));
        touch(file, 120);
        await advance(1000);
        assert.equal(contents(panel).length, 2, 'the poll sends the new text');
        assert.match(String(contents(panel)[1].content), /written elsewhere/);
        watcherOf(file).fireChange();
        await advance(1000);
        assert.equal(contents(panel).length, 2, 'the watcher after it: the same text, nothing more');
        panel.dispose();
    });

    test('MBRFD-4: ten minutes, nobody saving', async () => {
        const { file, panel } = await openOn(DOC);
        const before = fs.statSync(file).mtimeMs;
        await advance(10 * 60 * 1000);
        assert.equal(fs.statSync(file).mtimeMs, before, 'nothing written');
        assert.equal(fs.readFileSync(file, 'utf8'), DOC);
        assert.equal(contents(panel).length, 1, 'nothing sent');
        panel.dispose();
    });
});
