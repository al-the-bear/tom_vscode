/**
 * The host conformance suite of the MD Browser page against the extension's host (04c_woneb1;
 * doc/md_browser_page_protocol.md § 8, conformance/md_browser/, src/utils/mdBrowserConformance.ts): the real panel
 * (markdownBrowser-handler.ts) under the vscode stub, whose webview panels record what the host posts and take what
 * the page posts.
 *
 *   MC-1 the suite covers the protocol: every page → host message is sent by a case, every host → page message is
 *        expected by one, each case names its message's capability as the protocol module does, and every expected
 *        file exists
 *   MC-2 every case passes against the VS Code host: the answers it expects follow, those it forbids do not, and the
 *        document is left as the case says
 *
 * Runs in test:handlers-serial, one file at a time (testtiming11): MC-2 waits for the host to go quiet, 120 ms of real time without a message, which files running beside it would stretch.
 */

import * as fs from 'fs';
import * as path from 'path';
import test, { after, describe } from 'node:test';
import assert from 'node:assert/strict';

import { installVscodeStub } from '../../tools/__tests__/_vscode-stub.js';

const EXT = path.join(__dirname, '..', '..', '..');
const ws = fs.realpathSync(fs.mkdtempSync(path.join(EXT, '..', '..', '..', 'ztmp', 'vscode_extension_261221_04c_woneb1_mc-')));
const stubbed = installVscodeStub({ workspaceFolders: [ws] });
const win = stubbed.stub.window as Record<string, unknown>;
win.registerWebviewPanelSerializer = () => ({ dispose: () => undefined });
/** The answer the host's file dialog gives the running case (`setup.dialog`); undefined: cancelled. */
let dialogAnswer: string | null | undefined;
const uri = (stubbed.stub.Uri as { file(p: string): unknown }).file;
win.showOpenDialog = async () => (dialogAnswer ? [uri(dialogAnswer)] : undefined);

// Safe to import after the stub is wired into the resolver.
import { disposeMarkdownBrowser, openMarkdownBrowser, registerMarkdownBrowser } from '../markdownBrowser-handler.js';
import { setExtensionPath } from '../handler_shared.js';
import { ASK_IN_MD_BROWSER_TOOL } from '../../tools/ask-in-md-browser-tool.js';
import { assistProgress } from '../../services/assistProgress.js';
import '../../tools/tool-executors.js';
import { MD_BROWSER_HOST_MESSAGES, MD_BROWSER_PAGE_MESSAGES, type MdBrowserRevealItem } from '../../utils/mdBrowserProtocol.js';
import {
    loadConformanceSuite, runConformanceCase, uncoveredMessages,
    type ConformanceHost, type ProtocolMessage,
} from '../../utils/mdBrowserConformance.js';

setExtensionPath(EXT);
const memento = () => { const m = new Map<string, unknown>(); return { get: (k: string, d?: unknown) => (m.has(k) ? m.get(k) : d), update: async (k: string, v: unknown) => { m.set(k, v); }, keys: () => [...m.keys()] }; };
const context = {
    subscriptions: [] as unknown[],
    extensionUri: uri(EXT),
    extensionPath: EXT,
    workspaceState: memento(),
    globalState: memento(),
} as never;
registerMarkdownBrowser(context);

// eslint-disable-next-line @typescript-eslint/naming-convention -- the stub's test hooks
interface StubWebview { __posted: ProtocolMessage[]; __receive(m: unknown): unknown }
interface StubPanel { webview: StubWebview; visible: boolean; dispose(): void }
const panels = (): StubPanel[] => win.__webviewPanels as StubPanel[];
const pause = (ms: number) => new Promise((r) => setTimeout(r, ms));
/** How long the host must post nothing before its answers are taken, and how often that is looked at. */
const QUIET_MS = 120;
const QUIET_POLL_MS = 20;

const SUITE = loadConformanceSuite(path.join(EXT, 'conformance', 'md_browser'));

/**
 * The extension's host as a ConformanceHost: a fresh panel per case (or the panel an ask opens), the page's
 * messages delivered to it, its posts read from the stub. The answers are taken once the host has posted nothing
 * for a while (the SOM comments come from a worker thread).
 */
function vscodeHost(): ConformanceHost {
    let panel: StubPanel | undefined;
    let seen = 0;
    let ask: Promise<string> | undefined;
    let assistRun: string | undefined;
    // Quiet: nothing posted for QUIET_MS. An expected answer that comes later (the SOM comments of a large document,
    // from a worker thread) is waited for by the runner itself, until the case's waitMs; this window only has to
    // outlast the host's own immediate answers, so it is short (a long one cost 45 cases × 2 × 600 ms).
    const quiet = async (): Promise<void> => {
        const posted = (): number => (panel ? panel.webview.__posted.length : 0);
        let last = posted();
        let since = Date.now();
        for (const started = Date.now(); Date.now() - started < 20_000;) {
            await pause(QUIET_POLL_MS);
            const n = posted();
            if (n !== last) { last = n; since = Date.now(); } else if (Date.now() - since >= QUIET_MS) { return; }
        }
    };
    return {
        async open(file, setup) {
            dialogAnswer = setup?.dialog;
            if (setup?.assistRun) { assistRun = assistProgress.start({ ...setup.assistRun, filePath: file, file: path.relative(ws, file) }); }
            const before = panels().length;
            if (setup?.openAsk) {
                ask = ASK_IN_MD_BROWSER_TOOL.execute({ filePath: path.relative(ws, file), buttons: setup.openAsk.buttons }) as Promise<string>;
                for (let i = 0; i < 100 && panels().length === before; i++) { await pause(20); }
            } else {
                openMarkdownBrowser(context, file, setup?.reveal ? { reveal: setup.reveal as MdBrowserRevealItem } : undefined);
            }
            panel = panels()[panels().length - 1];
            seen = panel.webview.__posted.length;
        },
        async send(message) {
            await panel!.webview.__receive(message);
        },
        async takeAnswers() {
            await quiet();
            const posted = panel!.webview.__posted.slice(seen);
            seen = panel!.webview.__posted.length;
            return posted;
        },
        nameOf: (file) => file,
        async close() {
            for (const p of panels()) { if (p.visible) { p.dispose(); } }
            if (ask) { await ask; ask = undefined; }
            if (assistRun) { assistProgress.end(assistRun); assistRun = undefined; }
            panel = undefined;
            dialogAnswer = undefined;
        },
    };
}

describe('the MD Browser page: host conformance', () => {
    after(async () => {
        for (const p of panels()) { if (p.visible) { p.dispose(); } }
        await disposeMarkdownBrowser();
        fs.rmSync(ws, { recursive: true, force: true });
    });

    test('MC-1: the suite covers every protocol message', () => {
        const missing = uncoveredMessages(SUITE, Object.keys(MD_BROWSER_PAGE_MESSAGES), Object.keys(MD_BROWSER_HOST_MESSAGES));
        assert.deepEqual(missing, { page: [], host: [] }, 'every page → host message sent by a case, every host → page message expected by one');
        for (const c of SUITE.cases) {
            assert.equal(c.send.type, c.message, `${c.id}: message names what it sends`);
            const declared = MD_BROWSER_PAGE_MESSAGES[c.message];
            // A case about an answer (reviewTeam, the SOM answers) names that answer's capability.
            assert.ok(c.capability === declared || c.message === 'webviewReady', `${c.id}: capability ${c.capability} is ${declared}`);
            const eq = c.expect.file?.equals;
            if (eq) { assert.ok(fs.existsSync(path.join(SUITE.root, eq)), `${c.id}: ${eq} exists`); }
            assert.ok(fs.existsSync(path.join(SUITE.root, c.document)), `${c.id}: ${c.document} exists`);
        }
        assert.equal(new Set(SUITE.cases.map((c) => c.id)).size, SUITE.cases.length, 'the case ids are unique');
    });

    test('MC-2: every case passes against the VS Code host', async (t) => {
        const host = vscodeHost();
        const failures: string[] = [];
        const times: Array<[string, number]> = [];
        for (const c of SUITE.cases) {
            const started = Date.now();
            const r = await runConformanceCase(host, SUITE, c, ws);
            times.push([c.id, Date.now() - started]);
            if (!r.ok) { failures.push(`${r.id}:\n  ${r.problems.join('\n  ')}`); }
        }
        // Where the time goes, for the next one to make the suite faster: the slowest cases.
        t.diagnostic(`slowest cases: ${times.sort((a, b) => b[1] - a[1]).slice(0, 5).map(([id, ms]) => `${id} ${ms} ms`).join(', ')}`);
        assert.deepEqual(failures, [], failures.join('\n\n'));
    });
});
