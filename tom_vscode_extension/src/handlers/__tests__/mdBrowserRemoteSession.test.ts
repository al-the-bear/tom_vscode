/**
 * The MD Browser's session on a remote page (handlers/markdownBrowser-handler.ts `MdBrowserSession`,
 * `createRemoteMdBrowserSession`, `registerMdBrowserRemote`; the idea remote_control, part-mdbrowser) under the vscode
 * stub, with a fake remote page host recording what is posted and told.
 *
 *   MBRS-1 the page opens a workspace file by its URL (`?file`, `?anchor`): `webviewReady` is answered with the
 *          document; a file outside the workspace or not Markdown is refused in its place, and so is a picker path
 *   MBRS-2 from the phone, each written to the file with the desk's line checks: a question answered, a proposed
 *          answer accepted, a comment written, a block edited (`applyEdit`), a review mark accepted (`reviewMark`);
 *          a stale edit refused with the field back (`editResult` ok false) and the file untouched; a file with
 *          unsaved changes in an editor refused
 *   MBRS-3 every notice reaches the page host's `notify`, never `vscode.window`: a refusal, a review decision's
 *          summary (without the desk's Undo button), Save as default (only at the desk), a desk-only message, a link
 *          to a code file ("only at the desk"); a Markdown link opens in place
 *   MBRS-4 the registration: panel `markdownBrowser`, scope `machine`; the allow-list without the desk-only
 *          messages, which answer "only at the desk"; a todo link mapped to the remote todo view; the page composed
 *          with the vendored libraries and the remote capabilities (no `desk`, no `readableExchange`)
 *   MBRS-6 the window's Asks tab (`/w/<window>/markdownBrowser`): a generated read-only document, "No open asks in this
 *          window" without any, regenerated on Reload; `?ask=` of an ask no window lists says so; `?review=` of a run
 *          not at a review says so; the ask bar's clicks go to the remote ask, never to this window's slot
 *   MBRS-5 the panel in VS Code is unchanged: it declares every capability (`desk` included) and answers
 *          `openInEditor`
 */

import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import test, { after, describe } from 'node:test';
import assert from 'node:assert/strict';

import { installVscodeStub, fakeTextDocument } from '../../tools/__tests__/_vscode-stub.js';

const ws = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'md-browser-remote-')));
const outside = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'md-browser-outside-')));
const stubbed = installVscodeStub({ workspaceFolders: [ws] });
const win = stubbed.stub.window as Record<string, unknown>;
win.registerWebviewPanelSerializer = () => ({ dispose: () => undefined });

// Safe to import after the stub is wired into the resolver.
import { createRemoteMdBrowserSession, disposeMarkdownBrowser, openMarkdownBrowser, registerMarkdownBrowser } from '../markdownBrowser-handler.js';
import { remotePageRegistration, ONLY_AT_DESK } from '../remoteBridge-handler.js';
import { setExtensionPath } from '../handler_shared.js';
import type { PageHost, PageNotifyLevel } from '../../utils/pageHost.js';

const EXT = path.join(__dirname, '..', '..', '..');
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

const tick = (ms = 10) => new Promise((r) => setTimeout(r, ms));
type Msg = Record<string, unknown>;

/** A fake remote page host: what is posted and told. */
function fakeHost(): PageHost & { posted: Msg[]; notes: Array<[PageNotifyLevel, string]> } {
    const posted: Msg[] = [];
    const notes: Array<[PageNotifyLevel, string]> = [];
    return {
        origin: { kind: 'remote', deviceId: 'd1', deviceName: 'iPhone' },
        posted, notes,
        post: (m) => { posted.push(m as Msg); return true; },
        notify: (level, text) => { notes.push([level, text]); },
        pick: async () => undefined,
        input: async () => undefined,
        confirm: async () => false,
    };
}

const REVIEW = [
    '# A review',
    '',
    'First paragraph.',
    '',
    '> **❓ Q-1 — the colour:** Which colour?',
    '> - (a) red',
    '> - **(b)** blue',
    '>',
    '> **Answer:**',
    '',
    '> **❓ Q-2 — the size:** Which size?',
    '>',
    '> **Answer:**',
    '>',
    '> **Proposed answer** (agent, 2026-12-26): large',
    '',
    'Some {++added++} text.',
    '',
    'See [the other](other.md) and [code](src/x.ts).',
    '',
].join('\n');

const sessions: Array<{ dispose(): void }> = [];
function open(params: Record<string, string>) {
    const host = fakeHost();
    const s = createRemoteMdBrowserSession(context, host, params);
    sessions.push(s);
    return { host, s };
}
const shown = (host: ReturnType<typeof fakeHost>) => host.posted.filter((m) => m.type === 'mdContent');
const windowNotices = () => stubbed.spies.calls.filter((c) => /^window\.show(Information|Warning|Error)Message$|^window\.setStatusBarMessage$/.test(c.method));

describe('the MD Browser on a remote page', () => {
    after(async () => {
        for (const s of sessions) { s.dispose(); }
        await disposeMarkdownBrowser();
        fs.rmSync(ws, { recursive: true, force: true });
        fs.rmSync(outside, { recursive: true, force: true });
    });

    test('MBRS-1: a workspace file opens by its URL; others are refused', async () => {
        fs.mkdirSync(path.join(ws, 'doc'), { recursive: true });
        fs.writeFileSync(path.join(ws, 'doc', 'review.md'), REVIEW);
        fs.writeFileSync(path.join(ws, 'doc', 'other.md'), '# Other\n');
        fs.writeFileSync(path.join(outside, 'secret.md'), '# Secret\n');
        fs.writeFileSync(path.join(ws, 'notes.txt'), 'plain\n');
        fs.mkdirSync(path.join(ws, 'doc', 'src'), { recursive: true });
        fs.writeFileSync(path.join(ws, 'doc', 'src', 'x.ts'), 'export {};\n');

        const { host, s } = open({ file: 'doc/review.md', anchor: 'a-review' });
        await s.onMessage({ type: 'webviewReady', protocolVersion: 1 });
        const content = shown(host)[0];
        assert.equal(content.filePath, path.join(ws, 'doc', 'review.md'));
        assert.equal(content.anchor, 'a-review');
        assert.match(String(content.content), /Which colour\?/);

        for (const [file, why] of [[path.join(outside, 'secret.md'), /not in the workspace/], ['notes.txt', /no Markdown file/], ['doc/none.md', /File not found/]] as const) {
            const r = open({ file });
            await r.s.onMessage({ type: 'webviewReady', protocolVersion: 1 });
            assert.equal(shown(r.host).length, 1, file);
            assert.match(String(shown(r.host)[0].error), why, file);
        }
        const none = open({});
        await none.s.onMessage({ type: 'webviewReady', protocolVersion: 1 });
        assert.match(String(shown(none.host)[0].error), /No document/);

        // The picker's typed path goes through the same guard.
        const before = shown(host).length;
        await s.onMessage({ type: 'mdBrowserLoadFile', group: 'other', file: path.join(outside, 'secret.md') });
        assert.equal(shown(host).length, before, 'nothing shown');
        assert.match(host.notes.at(-1)![1], /not in the workspace/);
    });

    test('MBRS-2: edits from the phone, with the desk\'s line checks', async () => {
        const file = path.join(ws, 'doc', 'edits.md');
        fs.writeFileSync(file, REVIEW);
        const { host, s } = open({ file: 'doc/edits.md' });
        await s.onMessage({ type: 'webviewReady', protocolVersion: 1 });
        const lines = () => fs.readFileSync(file, 'utf8').split('\n');
        const results = () => host.posted.filter((m) => m.type === 'editResult');
        const edit = async (editId: string, startLine: number, endLine: number, expected: string, replacement: string): Promise<Msg> => {
            await s.onMessage({ type: 'applyEdit', editId, filePath: file, startLine, endLine, expected, replacement });
            return results().find((m) => m.editId === editId)!;
        };

        // A question answered (its Answer line).
        assert.equal((await edit('e1', 8, 9, '> **Answer:**', '> **Answer:** (b) blue')).ok, true);
        assert.equal(lines()[8], '> **Answer:** (b) blue');
        // A proposed answer accepted: the Answer takes it, the proposal goes.
        assert.equal((await edit('e2', 12, 15, '> **Answer:**\n>\n> **Proposed answer** (agent, 2026-12-26): large', '> **Answer:** large')).ok, true);
        assert.equal(lines()[12], '> **Answer:** large');
        assert.ok(!fs.readFileSync(file, 'utf8').includes('Proposed answer'));
        // A comment written after the first paragraph (an insertion).
        assert.equal((await edit('e3', 3, 3, '', '> ⬆️ **C-1** (Alexis): shorter, please\n')).ok, true);
        assert.equal(lines()[3], '> ⬆️ **C-1** (Alexis): shorter, please');
        // A block edited.
        assert.equal((await edit('e4', 2, 3, 'First paragraph.', 'The first paragraph, edited on the phone.')).ok, true);
        assert.equal(lines()[2], 'The first paragraph, edited on the phone.');
        // A stale edit: the lines do not hold what the phone rendered — refused, the field stays, the file untouched.
        const text = fs.readFileSync(file, 'utf8');
        const stale = await edit('e5', 2, 3, 'First paragraph.', 'lost');
        assert.equal(stale.ok, false);
        assert.match(String(stale.error), /changed since it was shown here/);
        assert.equal(fs.readFileSync(file, 'utf8'), text);
        // A review mark accepted.
        const markLine = lines().indexOf('Some {++added++} text.');
        await s.onMessage({ type: 'reviewMark', filePath: file, startLine: markLine, endLine: markLine + 1, expected: 'Some {++added++} text.', markup: '{++added++}', occurrence: 0, decision: 'accept' });
        assert.equal(lines()[markLine], 'Some added text.');
        assert.ok(host.posted.some((m) => m.type === 'actionDone'));
        // Unsaved changes in an editor of the master window: refused.
        stubbed.setTextDocuments([fakeTextDocument(file, 'x', { isDirty: true })]);
        const dirty = await edit('e6', 0, 1, '# A review', '# Renamed');
        stubbed.setTextDocuments([]);
        assert.equal(dirty.ok, false);
        assert.match(String(dirty.error), /unsaved changes in an editor/);
        assert.equal(lines()[0], '# A review');
    });

    test('MBRS-3: notices reach the page host, never vscode.window', async () => {
        const file = path.join(ws, 'doc', 'notices.md');
        fs.writeFileSync(file, REVIEW);
        const { host, s } = open({ file: 'doc/notices.md' });
        await s.onMessage({ type: 'webviewReady', protocolVersion: 1 });
        stubbed.spies.clear();

        // A review decision's summary (the desk offers Undo; the phone gets the text).
        await s.onMessage({ type: 'reviewAllChanges', filePath: file, decision: 'accept' });
        assert.match(host.notes.at(-1)![1], /Accepted 1 change in notices\.md/);
        // A refusal (the file no longer the shown one).
        await s.onMessage({ type: 'reviewMark', filePath: '/elsewhere.md', startLine: 0, endLine: 1, expected: '', markup: 'x', decision: 'accept' });
        assert.equal(host.notes.at(-1)![0], 'warning');
        // Save as default stays at the desk.
        await s.onMessage({ type: 'panelSettings', settings: { indentOn: true, indentSize: 2, searchScope: 'all', readingModes: {} }, saveAsDefault: true });
        assert.match(host.notes.at(-1)![1], new RegExp(`Save as default is ${ONLY_AT_DESK}`));
        assert.equal((context as { globalState: { get(k: string): unknown } }).globalState.get('tomAi.mdBrowser.defaultSettings'), undefined);
        // A desk-only message, should one arrive.
        await s.onMessage({ type: 'openInEditor' });
        assert.match(host.notes.at(-1)![1], new RegExp(ONLY_AT_DESK));
        // A link to a code file: only at the desk; a Markdown link opens in place.
        await s.onMessage({ type: 'navigateLink', href: 'src/x.ts', filePath: file });
        assert.match(host.notes.at(-1)![1], new RegExp(`opens ${ONLY_AT_DESK}`));
        await s.onMessage({ type: 'navigateLink', href: 'other.md', filePath: file, newPanel: true });
        assert.equal(shown(host).at(-1)!.filePath, path.join(ws, 'doc', 'other.md'), 'opened in this page');
        assert.ok(host.posted.some((m) => m.type === 'navState' && m.canGoBack === true));
        assert.deepEqual(windowNotices(), [], 'nothing reached vscode.window');
    });

    test('MBRS-4: the registration', () => {
        const reg = remotePageRegistration('markdownBrowser');
        assert.ok(reg, 'registered');
        assert.equal(reg.scope, 'machine');
        for (const t of ['applyEdit', 'reviewMark', 'reviewAllChanges', 'reviewAuthorChanges', 'editHolder', 'navigateLink', 'goBack', 'mdBrowserLoadFile', 'webviewReady', 'editState']) {
            assert.ok(reg.messages.includes(t), t);
        }
        for (const t of ['openInEditor', 'openExternal', 'openMarkdownPreview', 'mdBrowserBrowseFile', 'readableExport', 'readableImport', 'readableImportApply']) {
            assert.ok(!reg.messages.includes(t), t);
            assert.equal(reg.navigate?.[t]?.({ type: t }), undefined, `${t}: only at the desk`);
        }
        assert.equal(reg.navigate?.revealTodo?.({ type: 'revealTodo', quest: 'q', id: 't1' }), '/w/all/questTodoPanel?quest=q&todo=t1');
        const composed = reg.compose!({ page: { panelId: 'markdownBrowser', windowId: 'all', params: {} }, deviceId: 'd1', deviceName: 'iPhone', ownWindowId: 'w1' } as never);
        assert.match(composed.html ?? '', /\/vendor\/marked\.umd\.js/);
        assert.match(composed.html ?? '', /\/vendor\/mermaid\.min\.js/);
        assert.match(composed.html ?? '', /id="mdbMenuBtn"/);
        const caps = (composed.init as { capabilities: string[] }).capabilities;
        assert.deepEqual(caps, ['editing', 'reviewMarks', 'teamReview', 'assists', 'askBar', 'navigation']);
        // A link to a remote page opens in the browser; any other link goes to the session (null).
        assert.equal(reg.navigate?.navigateLink?.({ type: 'navigateLink', href: '/w/w1/markdownBrowser?ask=a1' }), '/w/w1/markdownBrowser?ask=a1');
        assert.equal(reg.navigate?.navigateLink?.({ type: 'navigateLink', href: 'other.md' }), null);
    });

    test('MBRS-6: the Asks tab, an ask and a review page', async () => {
        const index = createRemoteMdBrowserSession(context, fakeHost(), {}, { windowId: 'w9', ownWindowId: 'w1', windowName: 'ws' });
        sessions.push(index);
        const host = (index.session as unknown as { _host: ReturnType<typeof fakeHost> })._host;
        await index.onMessage({ type: 'webviewReady', protocolVersion: 1 });
        const doc = shown(host).at(-1)!;
        assert.equal(doc.fileName, 'Asks');
        assert.match(String(doc.content), /No open asks in this window\./);
        await index.onMessage({ type: 'reload' });
        assert.equal(shown(host).length, 2, 'regenerated on Reload');
        // An edit on the generated document is refused (no file behind it).
        await index.onMessage({ type: 'applyEdit', editId: 'g1', filePath: String(doc.filePath), startLine: 0, endLine: 1, expected: '# Asks — ws', replacement: 'x' });
        assert.equal(host.posted.find((m) => m.type === 'editResult' && m.editId === 'g1')?.ok, false);

        const gone = open({ ask: 'mdask_none' });
        await gone.s.onMessage({ type: 'webviewReady', protocolVersion: 1 });
        assert.match(String(shown(gone.host)[0].error), /no longer open in any window/);
        // Its bar's clicks go to the remote ask: a closed ask is said closed, the window's own slot is not asked.
        await gone.s.onMessage({ type: 'askAnswer', requestId: 'mdask_none', button: 'finish', keepFile: true });
        assert.equal(gone.host.notes.at(-1)![1], 'This ask is closed.');

        const review = open({ review: 'nope' });
        await review.s.onMessage({ type: 'webviewReady', protocolVersion: 1 });
        assert.match(String(shown(review.host)[0].error), /not waiting at a review/);
    });

    test('MBRS-5: the panel in VS Code keeps every capability', async () => {
        const file = path.join(ws, 'doc', 'desk.md');
        fs.writeFileSync(file, '# Desk\n');
        openMarkdownBrowser(context, file);
        // eslint-disable-next-line @typescript-eslint/naming-convention -- the stub's test hooks
        const panels = win.__webviewPanels as Array<{ webview: { html: string; __posted: Msg[]; __receive(m: unknown): void }; dispose(): void }>;
        const panel = panels[panels.length - 1];
        const init = /window\.__INIT__ = (\{.*?\});/s.exec(panel.webview.html)?.[1] ?? '';
        assert.match(init, /"desk"/);
        assert.match(init, /"readableExchange"/);
        panel.webview.__receive({ type: 'webviewReady', protocolVersion: 1 });
        await tick();
        stubbed.spies.clear();
        panel.webview.__receive({ type: 'openInEditor' });
        await tick();
        assert.ok(stubbed.spies.calls.some((c) => c.method === 'window.showTextDocument'), 'opened in the editor');
        panel.dispose();
    });
});
