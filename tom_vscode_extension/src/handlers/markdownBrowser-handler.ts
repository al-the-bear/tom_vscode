/**
 * Markdown Browser — Custom editor for browsing *.md files with rendered preview.
 *
 * Features:
 *  - Context-menu entry "@T: Open in MD Browser" for *.md files
 *  - Action bar with shared document picker (with "Other file:" support)
 *  - Back/forward navigation history (up to 100 entries)
 *  - Clickable links to other *.md documents (navigate in-browser)
 *  - Links to non-*.md files open in editor
 *  - Rendered markdown via marked.js + mermaid.js
 *
 * Opens as a WebviewPanel (not tied to a specific document) so it can
 * navigate freely between files.
 *
 * Panel lifecycle:
 *  - `tomAi.openInMdBrowserLive` — reuses a single live-panel singleton so
 *    the live-trail always updates in the same window.
 *  - `tomAi.openInMdBrowser` (context menu) — always creates a NEW panel so
 *    the existing live-trail window (or any other open browser) is never
 *    disturbed.
 */

import { guidelineLevelGroups, projectGuidelineDirs } from '../utils/guidelineFolders';
import * as vscode from 'vscode';
import type { SomCommentContext } from '../services/som-review-comments';
import { SomCommentsWorkerClient } from '../services/som-review-comments-client';
import { decideAllChanges, decideAuthorChanges, decideChangesInRelease, releaseLineEdit, reviewMarkEdit, type ReleaseWriterFor } from '../services/review-marks';
import { releaseFolderOf, releaseTextWriterFor } from '../tools/spec-release-marks.js';
import { roundTeamFor } from '../services/review-team';

import * as fs from 'fs';
import * as path from 'path';
import * as os from 'os';
import { samePath } from '../utils/pathCompare.js';
import {
    getDocumentPickerHtml,
    getDocumentPickerCss,
    getDocumentPickerScript,
    type DocPickerGroup,
} from './documentPicker.js';
import { WsPaths } from '../utils/workspacePaths.js';
import { getLayout } from '../utils/workspaceLayout.js';
import { resolveImages } from '../utils/mdBrowserImages.js';
import { todoIdIndex, todoIdsIn } from '../utils/todoIdIndex.js';
import { resolveWorkspaceDocsDir } from '../utils/workspaceDocsDir.js';
import { debugLog } from '../utils/debugLogger.js';
import { handleRevealTodoMessage, openInExternalApplication } from './handler_shared.js';
import { resolveLink, resolveFoundFile, markdownHasSectionId, type ResolvedLink, type LinkContext } from '../utils/linkResolver.js';

/** A link fragment URL-decoded, or as written when it is no valid encoding. */
function safeDecodeAnchor(anchor: string): string {
    try { return decodeURIComponent(anchor); } catch { return anchor; }
}
import { findLinkedFile, linkSearchName, linkSearchScopes, LINK_SEARCH_SCOPE_LABEL, type LinkSearchScope } from '../utils/linkFileSearch.js';
import { NavigationHistory, type ReadingPosition } from '../utils/mdBrowserHistory.js';
import { currentCommentAuthor, type CommentAuthorForm } from '../utils/osUserName.js';

/** One worker for every Markdown Browser panel. */
let sharedSomCommentsClient: SomCommentsWorkerClient | undefined;
function somCommentsClient(): SomCommentsWorkerClient {
    sharedSomCommentsClient ??= new SomCommentsWorkerClient();
    return sharedSomCommentsClient;
}

/**
 * At deactivation: an open ask ends (cancelled) and the comments worker stops,
 * so neither outlives the extension host's use of them.
 */
export async function disposeMarkdownBrowser(): Promise<void> {
    mdBrowserAskSlot.cancel();
    const client = sharedSomCommentsClient;
    sharedSomCommentsClient = undefined;
    await client?.dispose();
}

/** How the OS user is written as a comment author: the first name of the account's full name. */
const COMMENT_AUTHOR_FORM: CommentAuthorForm = 'first';
import { generateNonce, readMediaText } from '../utils/webviewLoader.js';
import { renderMdBrowserPage } from '../utils/mdBrowserPage.js';
import { MD_BROWSER_PICKER_PREFIX, mdBrowserInit, mdBrowserVersionProblem, type MdBrowserHeading, type MdBrowserRevealItem } from '../utils/mdBrowserProtocol.js';
import { loadSendToChatConfig } from '../utils/sendToChatConfig.js';
import { reviewMemberId } from '../utils/reviewAuthors.js';
import { crlfLineMap, transformMarkdown } from '../utils/markdownHeadings.js';
import { applyMdLineEdit, holderEditPlan } from '../utils/markdownBrowserEdits.js';
import { specEditWithHolderImpl } from '../tools/spec-sync-tools.js';
import { applyReadableImport, exportReadable, previewReadableImport, READABLE_KINDS, type ReadableExchangeDeps, type ReadableExportOptions } from '../tools/readable-exchange.js';
import { runDartBinary } from '../services/dartBinariesStatus.js';
import { getCurrentPlatform } from '../utils/executableResolver.js';
import { liveDeps as liveSpecDeps } from '../tools/spec-tool-common.js';
import { liveEmbeddedSections, type MdbEmbeddedSection } from '../services/mdbEmbeddedSections.js';
import { mdBrowserRegistry } from '../utils/mdBrowserRegistry.js';
import {
    MD_BROWSER_DEFAULTS_KEY, MD_BROWSER_RECORDS_KEY, normalizePanelSettings, planDormantTabs, recordForTab, rememberedRecords,
    type MdPanelRecord, type MdPanelSettings, type MdTabRef,
} from '../utils/mdBrowserRestore.js';
import type { MdBrowserController } from '../tools/md-browser-tools.js';
import { registerToolPorts } from '../tools/toolPorts.js';
import { mdBrowserAskSlot, type AskInMdBrowserDeps, type AskMdBar } from '../tools/ask-in-md-browser-tool.js';
import { readChatQuestionsConfig } from '../services/chatQuestionsConfig.js';
import { answerTextOf, runQuestionAssist, specAnswerEdits, type AssistNotice, type QuestionAssistDeps } from '../services/questionAssist.js';
import { assistProgress } from '../services/assistProgress.js';
import { onDocumentWritten } from '../services/documentWrites.js';
import { liveMdAnswerWriter } from '../tools/md-question-tools.js';
import { liveAssistDeps, liveAssistProgress } from '../services/assistLiveDeps.js';
import { appendQuestionAsked, appendQuestionLogEntry } from '../services/questionsAndAnswers.js';
import { renderQuestLogMarkdown } from '../utils/questLogMarkdown';
import { showMarkdownHtmlPreview } from './markdownHtmlPreview';
import { AGENTS_MD, AGENTS_MD_GROUP_PREFIX, agentsMdGroupDir, agentsMdGroups } from '../utils/agentInstructions.js';
import { createWebviewPageHost } from './webviewPageHost.js';
import type { PageHost } from '../utils/pageHost.js';
import {
    MD_BROWSER_REMOTE_CAPABILITIES, mdBrowserAsksIndex, mdBrowserFileGuard, mdBrowserImageDataUrl, mdBrowserRemoteLinkUrl, mdBrowserRemoteMessageClass,
    mdBrowserRemoteMessagesOf, mdBrowserRemoteNavigateUrl, mdBrowserRemoteSessionMessages, mdBrowserRemoteStart, mdReviewPage,
    MD_BROWSER_REMOTE_IMAGE_MAX_BYTES, type MdAskView, type MdReviewDocument,
} from '../utils/mdBrowserRemote.js';
import { RemoteMdAsk, type RemoteAskActOutcome } from './mdBrowserRemoteAsk.js';
import { userInteractions, type InteractionView } from '../services/userInteractions.js';
import { listWindowInteractions, readWindowInteractions, windowRequestsOwnWindow, type WindowRequest } from '../services/windowRequests.js';
import { REMOTE_ALL_WINDOWS } from '../utils/remoteNav.js';
import { readQaTrail } from '../utils/qaTrailRecords.js';
import { questionBlockId } from '../services/questionsAndAnswers.js';
import { documentLinks, documentLookup, positionDocuments, type DocumentLookup } from '../utils/processDocuments.js';
import { fillMdBrowserPageParts } from '../utils/mdBrowserPage.js';
import { ONLY_AT_DESK, registerRemotePage } from './remoteBridge-handler.js';

// ============================================================================
// Constants
// ============================================================================

const PANEL_VIEW_TYPE = 'tomAi.markdownBrowser';
const PANEL_TITLE = 'MD Browser';
const PICKER_PREFIX = MD_BROWSER_PICKER_PREFIX;

/**
 * Polling interval (ms) for the mtime-based fallback that backs up the VS Code
 * file watcher. `createFileSystemWatcher` does not reliably fire for files whose
 * real path resolves OUTSIDE the workspace folders — and the live-trail under
 * `_ai/` is exactly that case (`_ai` is a relative symlink onto a single shared
 * clone, so its target lives outside this workspace folder). The poll guarantees
 * the live-trail keeps tailing even when the native watcher silently detaches.
 */
const FILE_POLL_INTERVAL_MS = 1000;

/** Debug logging toggle for this module. */
let MD_BROWSER_DEBUG = false;

export function setMdBrowserDebug(enabled: boolean): void {
    MD_BROWSER_DEBUG = enabled;
}

/**
 * Webview options shared by the fresh-open and reload-restore paths. Kept in one
 * place so the resource roots a restored panel needs stay identical to a freshly
 * opened one (`retainContextWhenHidden` is a panel-create option, not a webview
 * option, so it is added separately at create time).
 */
function getMdBrowserWebviewOptions(context: vscode.ExtensionContext): vscode.WebviewOptions {
    return {
        enableScripts: true,
        localResourceRoots: [
            vscode.Uri.joinPath(context.extensionUri, 'media'),
            vscode.Uri.joinPath(context.extensionUri, 'node_modules', 'marked', 'lib'),
            vscode.Uri.joinPath(context.extensionUri, 'node_modules', 'mermaid', 'dist'),
            vscode.Uri.joinPath(context.extensionUri, 'node_modules', '@vscode', 'codicons', 'dist'),
            // Allow reading any workspace file for markdown rendering
            ...(vscode.workspace.workspaceFolders?.map(f => f.uri) || []),
            // The documents' images (mdbimg1): the real paths of the workspace folders, the Tom root and `_ai`
            // (a symlink onto the root's clone, outside a workspace folder's real path).
            ...mdBrowserImageRoots().map((r) => vscode.Uri.file(r)),
        ],
    };
}

/**
 * The real paths a document's images may be loaded from: every workspace folder, the Tom root and the `_ai` folder,
 * symlinks resolved, without duplicates. Set once with the panel (changing a webview's roots reloads its page): an
 * image outside them is shown as a placeholder naming its path.
 */
/** The todo ids `raw` names that some quest's live todo files hold (utils/todoIdIndex.ts); {} when there is no `_ai`. */
function documentTodoIds(raw: string): Record<string, string> {
    const questsDir = WsPaths.ai('quests');
    if (!questsDir) { return {}; }
    try {
        return todoIdsIn(raw, todoIdIndex(questsDir), WsPaths.getWorkspaceQuestId() ?? '');
    } catch (err) {
        debugLog(`[MdBrowser] todo id index: ${err}`, 'WARN', 'mdBrowser');
        return {};
    }
}

export function mdBrowserImageRoots(): string[] {
    const candidates = [
        ...(vscode.workspace.workspaceFolders?.map((f) => f.uri.fsPath) ?? []),
        getLayout()?.root,
        WsPaths.aiRoot,
    ];
    const real = new Set<string>();
    for (const c of candidates) {
        if (!c) { continue; }
        try { real.add(fs.realpathSync(c)); } catch { /* not there */ }
    }
    return [...real];
}

// ============================================================================
// History
// ============================================================================

// ============================================================================
// Per-panel state class
// ============================================================================

/**
 * Encapsulates all mutable state for a single MD Browser WebviewPanel.
 * Multiple instances may be alive simultaneously (e.g. one live-trail panel
 * plus several static browser panels opened from the context menu).
 */
export class MdBrowserSession {
    private readonly _host: PageHost;
    private readonly _ports: MdBrowserSessionPorts;
    private readonly _history: NavigationHistory;
    private readonly _context: vscode.ExtensionContext;
    private _liveMode: boolean;
    /**
     * When true, {@link _sendFileContent} runs the CR/LF conversion (escaped and
     * literal line-break characters become real newlines) before rendering.
     * Toggled from the webview's "CR/LF" button via the `setCrlf` message.
     */
    private _crlfMode = false;
    private _pendingInitialFile?: string;
    /** An Import whose preview is shown: the copy's text, the document it merges onto and its revision then. */
    private _pendingImport?: { token: string; filePath: string; edited: string; revision: string; source: string };
    private _pendingInitialAnchor?: string;
    /** An item to reveal once the page is ready and shows its first file (tomAi_openInMdBrowser `reveal`). */
    private _pendingReveal?: MdBrowserRevealItem;
    private _fileWatcher?: vscode.FileSystemWatcher;
    private _fileWatcherDebounce?: ReturnType<typeof setTimeout>;
    /** mtime-polling fallback for files the native watcher can't see (see FILE_POLL_INTERVAL_MS). */
    private _filePollTimer?: ReturnType<typeof setInterval>;
    /** Last observed mtime of the watched file; drives the poll's change detection. */
    private _lastMtimeMs?: number;
    /** The page said it is ready: messages posted now are received. */
    private _webviewReady = false;
    /** The tomAi_askInMdBrowser bar this page shows, sent again when the page (re)starts. */
    private _askBar?: AskMdBar;
    /** Unsubscribe from the running assist's overlay (services/assistProgress.ts). */
    private _assistUnsubscribe?: () => void;
    /** What the page shows when it starts without a file. */
    private readonly _startError?: string;
    /** The page's open in-place editors (text not yet saved): kept here; a panel also reports them to the registry. */
    private _openEditors = 0;
    /**
     * How this page shows its documents (indent, search category, reading modes): sent with every
     * `mdContent`, updated by the page's `panelSettings`, kept in the panel's record across a reload.
     * null: the notation's defaults.
     */
    private _settings: MdPanelSettings | null;

    constructor(context: vscode.ExtensionContext, host: PageHost, ports: MdBrowserSessionPorts, start: MdBrowserSessionStart) {
        this._context = context;
        this._host = host;
        this._ports = ports;
        this._liveMode = start.liveMode;
        this._settings = start.settings;
        this._history = new NavigationHistory();
        this._pendingInitialFile = start.filePath;
        this._pendingInitialAnchor = start.anchor;
        this._startError = start.error;
        // Grill me / Explain in detail on this page's document: its "thinking" overlay (vscimpb65).
        this._assistUnsubscribe = assistProgress.onChange(() => this._sendAssistOverlay());
    }

    /** Whether the page is shown on a paired remote device (desk-only acts answer "only at the desk"). */
    private get _remote(): boolean {
        return this._host.origin.kind === 'remote';
    }

    /** A message to the page. */
    private _post(message: unknown): void {
        void this._host.post(message);
    }

    /**
     * A notice with buttons: in VS Code a notification offering them (the answer is the button chosen); on the remote
     * the text alone as a toast (the offer is a desk convenience: undo, open the exported file).
     */
    private _offer(level: 'info' | 'warning', text: string, actions: string[]): Thenable<string | undefined> {
        if (this._remote || actions.length === 0) {
            this._host.notify(level, text);
            return Promise.resolve(undefined);
        }
        return level === 'warning' ? vscode.window.showWarningMessage(text, ...actions) : vscode.window.showInformationMessage(text, ...actions);
    }

    /** Show the generated document (no file): read-only, regenerated on reload. */
    private _sendGenerated(): void {
        const doc = this._ports.generated?.();
        if (!doc) { return; }
        this._sentRaw = undefined;
        this._post({
            type: 'mdContent',
            content: transformMarkdown(doc.markdown, { convertLineBreaks: false }),
            filePath: `tom-remote:${doc.key}`,
            relativePath: doc.title,
            fileName: doc.title,
            author: reviewMemberId(loadSendToChatConfig()) || currentCommentAuthor(COMMENT_AUTHOR_FORM),
            memberId: reviewMemberId(loadSendToChatConfig()),
            liveMode: false,
            settings: this._settings,
            crlf: false,
            lineMap: null,
        });
    }

    /** The page's open in-place editors, as it last reported them. */
    get openEditors(): number {
        return this._openEditors;
    }

    /** The file shown now (undefined before the first). */
    get currentFile(): string | undefined {
        return this._history.current?.filePath;
    }

    /** A message of the page. */
    onMessage(msg: unknown): Promise<void> {
        return this._handleMessage(msg);
    }

    /** End the session: the watchers and the overlay subscription. */
    dispose(): void {
        this._assistUnsubscribe?.();
        this._stopWatching();
    }

    /** The running assist's overlay when it is about the document this panel shows, else none. */
    private _sendAssistOverlay(): void {
        if (!this._webviewReady) { return; }
        const view = assistProgress.shown();
        const current = this._history.current?.filePath;
        const mine = view && current && samePath(view.filePath, current) ? view : null;
        this._post({ type: 'assistOverlay', view: mine });
    }

    // ---- Public API --------------------------------------------------------

    /** This page's settings, for its record (null: the notation's defaults). */
    get settings(): MdPanelSettings | null {
        return this._settings;
    }

    /** A tool wrote `absPath` (services/documentWrites.ts): render it again when this panel shows it and its text changed. */
    refreshIfShowing(absPath: string): void {
        const current = this._history.current;
        if (!current || path.resolve(current.filePath) !== path.resolve(absPath) || !fs.existsSync(absPath)) { return; }
        this._refreshMtimeBaseline(absPath);
        this._refreshFromDisk(absPath, 'a tool wrote it');
    }

    /** Render the shown file again when its text changed (the panel was revealed). */
    refreshShown(): void {
        const current = this._history.current;
        if (current && fs.existsSync(current.filePath)) { this._refreshFromDisk(current.filePath, 'revealed'); }
    }

    /**
     * Send the file again after something outside the panel may have changed it (the file watcher, the mtime poll,
     * a tool's write notice, a reveal) — only when its text differs from what this panel was last sent
     * (vscimpb204b). A file only touched (its time changed, git or an editor's save of the same text) or the
     * panel's own save coming back sends nothing, so the webview never asks about a change that is none. The
     * trigger is logged either way (channel mdBrowser), so a refresh can be traced to its cause.
     */
    private _refreshFromDisk(absPath: string, trigger: string): void {
        let raw: string;
        try { raw = fs.readFileSync(absPath, 'utf-8'); } catch { return; }
        const unchanged = this._sentRaw !== undefined && samePath(this._sentRaw.filePath, absPath) && this._sentRaw.raw === raw;
        debugLog(`[MdBrowser] ${trigger}: ${path.basename(absPath)} ${unchanged ? 'unchanged, not sent again' : 'changed, sent'}`, 'INFO', 'mdBrowser');
        if (!unchanged) { this._sendFileContent(absPath); }
    }

    /** The file and text this panel last sent the webview (see {@link _refreshFromDisk}). */
    private _sentRaw: { filePath: string; raw: string } | undefined;

    /** Upgrade to live mode (never downgrade). */
    upgradeLiveMode(): void {
        this._liveMode = true;
    }

    /**
     * Reveal an item of the shown document (`revealItem`, capability reviewNavigation): posted now when the page is
     * ready and shows a file (the page holds it until the document is rendered), else once it shows its first file.
     */
    revealItem(item: MdBrowserRevealItem): void {
        const current = this._history.current;
        if (this._webviewReady && current) {
            this._post({ type: 'revealItem', filePath: current.filePath, ...item });
        } else {
            this._pendingReveal = item;
        }
    }

    /** The anchor to scroll to once the first file has loaded. */
    setInitialAnchor(anchor: string | undefined): void {
        this._pendingInitialAnchor = anchor;
    }

    navigateTo(filePath: string, anchor?: string): void {
        this._navigateToFile(filePath, 'other', anchor);
    }

    /** Show a tomAi_askInMdBrowser bar in the top area. */
    showAskBar(bar: AskMdBar): void {
        this._askBar = bar;
        if (this._webviewReady) { this._post({ type: 'askBar', bar }); }
    }

    /** Take the bar of `requestId` off, leaving `note` in its place. */
    clearAskBar(requestId: string, note: string): void {
        if (this._askBar?.requestId === requestId) { this._askBar = undefined; }
        this._post({ type: 'askBarClear', requestId, note });
    }

    // ---- Lifecycle ---------------------------------------------------------

    /** Tear down the native watcher, its debounce, and the poll fallback. */
    private _stopWatching(): void {
        if (this._fileWatcher) {
            this._fileWatcher.dispose();
            this._fileWatcher = undefined;
        }
        if (this._fileWatcherDebounce !== undefined) {
            clearTimeout(this._fileWatcherDebounce);
            this._fileWatcherDebounce = undefined;
        }
        if (this._filePollTimer !== undefined) {
            clearInterval(this._filePollTimer);
            this._filePollTimer = undefined;
        }
    }

    // ---- Navigation --------------------------------------------------------

    private _navigateToFile(filePath: string, group: string, anchor?: string): void {
        try {
            if (MD_BROWSER_DEBUG) debugLog(`[MdBrowser] navigateToFile path=${filePath} group=${group} anchor=${anchor || 'none'}`, 'INFO', 'mdBrowser');

            const absPath = resolveFilePath(filePath);
            if (!absPath || !fs.existsSync(absPath)) {
                this._sentRaw = undefined;
                this._post({ type: 'mdContent', content: '', error: 'File not found: ' + filePath });
                return;
            }

            // A file this page may not open (the remote's file guard: workspace Markdown files only).
            const refused = this._ports.fileProblem?.(absPath);
            if (refused) {
                this._host.notify('warning', `Markdown Browser: ${refused}`);
                return;
            }
            // If it's not a markdown file, open in editor instead
            if (!absPath.toLowerCase().endsWith('.md')) {
                vscode.window.showTextDocument(vscode.Uri.file(absPath), { viewColumn: vscode.ViewColumn.Beside });
                return;
            }

            this._history.push({ filePath: absPath, group });
            this._ports.report?.({ filePath: absPath });
            this._sendFileContent(absPath, anchor);
            this._watchCurrentFile(absPath);
            this._sendNavState();
            this._sendAssistOverlay();
        } catch (err) {
            debugLog(`[MdBrowser] navigateToFile error: ${err}`, 'ERROR', 'mdBrowser');
        }
    }

    /**
     * The file the browser shows, when an edit from it may be written: the
     * current file, CR/LF off (else the shown lines are not the file's), and no
     * unsaved changes to it in an editor. Otherwise the reason.
     */
    /** The shown TomSpecs document an Export / Import works on, or undefined (the reason shown). */
    private _exchangeFile(filePath: unknown): string | undefined {
        const target = this._editableFile(filePath);
        if (typeof target !== 'string') {
            this._host.notify('warning', `Markdown Browser: ${target.error}`);
            return undefined;
        }
        if (!/\.tomspecs\.(md|yaml)$/.test(target)) {
            this._host.notify('warning', 'Markdown Browser: Export and Import work on a TomSpecs document (*.tomspecs.md, *.tomspecs.yaml).');
            return undefined;
        }
        return target;
    }

    /** The live dependencies of the readable exchange: the spec tools' store, md_export bundled for this platform, VS Code's own Node. */
    private _exchangeDeps(): ReadableExchangeDeps {
        const root = this._context.extensionPath;
        const electron = typeof process.versions.electron === 'string';
        return {
            spec: liveSpecDeps(),
            extensionRoot: root,
            // Typst bundled from the binaries layer; else, as a window started from the Dock has no shell PATH,
            // where it is usually installed.
            typst: [path.join(root, 'bin', getCurrentPlatform(), process.platform === 'win32' ? 'typst.exe' : 'typst'),
                '/opt/homebrew/bin/typst', '/usr/local/bin/typst', path.join(os.homedir(), '.cargo', 'bin', 'typst')].find((f) => fs.existsSync(f)),
            node: { path: process.execPath, env: electron ? { ...process.env, ELECTRON_RUN_AS_NODE: '1' } : undefined }, // eslint-disable-line @typescript-eslint/naming-convention -- an environment variable
            // md_export as every Dart binary is resolved (configured, else bundled); missing: DartBinaryMissing, whose message says why.
            runMdExport: (args, env) => runDartBinary('md_export', args, { timeoutMs: 10 * 60 * 1000, extensionRoot: root, ...(env ? { env } : {}) }),
        };
    }

    private _editableFile(filePath: unknown): string | { error: string } {
        const current = this._history.current;
        if (!current || !fs.existsSync(current.filePath) || filePath !== current.filePath) {
            return { error: 'The document shown here is no longer the current file. Reload it.' };
        }
        if (this._ports.dirtyInEditor(current.filePath)) {
            return { error: `${path.basename(current.filePath)} has unsaved changes in an editor. Save or revert them first.` };
        }
        return current.filePath;
    }

    /** Write the shown file and show it again; `beforeRefresh` runs between the two. */
    private _writeAndRefresh(filePath: string, text: string, beforeRefresh?: () => void): void {
        fs.writeFileSync(filePath, text, 'utf-8');
        this._refreshMtimeBaseline(filePath);
        beforeRefresh?.();
        this._sendFileContent(filePath);
    }

    /** The last SOM comment reading, by file and text: a refresh with the same text reuses it. */
    private _somComments: { filePath: string; raw: string; context: SomCommentContext } | undefined;

    /**
     * For a SOM Markdown document: what the TomSpecs runtime says about review
     * comments in it — the next free comment id and the lines of the forms'
     * fields — and every question's options and recommended letter (som-review-comments.ts) — read in a worker thread and posted
     * after the content, so neither the extension host nor the rendering waits
     * for it. `contentLength` lets the webview check that it still shows the
     * text this was read from.
     */
    private _sendSomComments(absPath: string, raw: string, contentLength: number): void {
        if (!absPath.toLowerCase().endsWith('.md')) { return; }
        const post = (context: SomCommentContext): void => {
            this._post({ type: 'somComments', filePath: absPath, contentLength, ...context });
        };
        const cached = this._somComments;
        if (cached && cached.filePath === absPath && cached.raw === raw) {
            post(cached.context);
            return;
        }
        somCommentsClient().contextFor(absPath).then((context) => {
            if (!context) { return; }
            this._somComments = { filePath: absPath, raw, context };
            post(context);
        }, (err) => {
            debugLog(`[MdBrowser] SOM comment context of ${absPath}: ${err}`, 'WARN', 'mdBrowser');
        });
    }

    /**
     * The embedded YAML sections of a TomSpecs rendition or a DocSpecs document (services/mdbEmbeddedSections.ts),
     * posted after the content and matched by `contentLength`; an empty list for any other document clears the
     * page's. A lookup that fails leaves the blocks as code.
     */
    private _sendEmbeddedSections(absPath: string, raw: string, contentLength: number): void {
        let sections: MdbEmbeddedSection[] = [];
        try {
            const deps = liveSpecDeps();
            sections = liveEmbeddedSections(absPath, raw, {
                service: deps.service, wsRoot: deps.wsRoot,
                ...(deps.configLayers?.length ? { layers: { workspaceFolder: deps.wsRoot, configLayers: deps.configLayers } } : {}),
            });
        } catch (err) {
            debugLog(`[MdBrowser] embedded sections of ${absPath}: ${err}`, 'WARN', 'mdBrowser');
        }
        this._post({ type: 'embeddedSections', filePath: absPath, contentLength, sections });
    }

    /**
     * The release's writer for a file of a release in work (release_cycles 05a_rcy3b): null when its writes are plain;
     * a string when the write is refused (a released release; the store or the release document unreadable).
     */
    private _releaseWriterFor(target: string): ReleaseWriterFor | null | string {
        try {
            return releaseTextWriterFor(liveSpecDeps(), target);
        } catch (e) {
            return e instanceof Error ? e.message : String(e);
        }
    }

    private _sendFileContent(absPath: string, anchor?: string, position?: ReadingPosition): void {
        try {
            const raw = fs.readFileSync(absPath, 'utf-8');
            // Rewrite headings (10 levels + id badge + full id) and, when the
            // CR/LF toggle is on, convert escaped/literal line breaks — see
            // transformMarkdown. marked renders the result client-side.
            const content = transformMarkdown(raw, { convertLineBreaks: this._crlfMode });
            const wsRoot = WsPaths.wsRoot || '';
            const relativePath = wsRoot ? path.relative(wsRoot, absPath) : path.basename(absPath);

            this._ports.titleChanged?.();
            this._post({
                type: 'mdContent',
                content,
                filePath: absPath,
                relativePath,
                fileName: path.basename(absPath),
                anchor,
                // The fragment-by-id step (reading_view, 05b_rdv1): a section id this file carries is revealed by id.
                anchorById: anchor ? markdownHasSectionId(raw, safeDecodeAnchor(anchor)) : false,
                // A document of a release folder: its headings' change ids open the section history (10_rcy11).
                releaseDocument: !!releaseFolderOf(absPath),
                // Where the reader was when they left this document (back / forward).
                position,
                // The author of review comments written in the browser: the user's review member id
                // (Configuration editor, Team review), else the OS user. The member id also marks the user's own lines.
                author: reviewMemberId(loadSendToChatConfig()) || currentCommentAuthor(COMMENT_AUTHOR_FORM),
                memberId: reviewMemberId(loadSendToChatConfig()),
                liveMode: this._liveMode,
                // How this panel shows documents (restored across a reload, or the reader's defaults).
                settings: this._settings,
                // Tells the webview to render soft (single) newlines as hard line
                // breaks (marked `breaks`), so real newlines in the file show as
                // line breaks without disturbing list/block structure.
                crlf: this._crlfMode,
                // With CR/LF on: where each shown line is in the file (null when they are
                // the file's lines), so a block of file lines can still be edited.
                lineMap: this._crlfMode ? crlfLineMap(raw) : null,
                // The document's local images: each relative source as written → its webview URI, or why it is not shown.
                images: shownImages(resolveImages(absPath, raw, {
                    realpath: (p) => fs.realpathSync(p),
                    roots: mdBrowserImageRoots(),
                    toUri: (p) => this._ports.imageUri(p) ?? '',
                })),
                // The todo ids it names that exist (vscimpb207): linked to the @TOM TODO panel.
                todoIds: documentTodoIds(raw),
            });
            // A file of a team review round (a member's copy, the merged document): the
            // round's members by id, for the browser's names, colours and filter.
            this._sentRaw = { filePath: absPath, raw };
            const round = roundTeamFor(absPath);
            this._post({ type: 'reviewTeam', filePath: absPath, members: round ? round.members : [] });
            this._sendSomComments(absPath, raw, content.length);
            this._sendEmbeddedSections(absPath, raw, content.length);
        } catch (err) {
            debugLog(`[MdBrowser] sendFileContent error: ${err}`, 'ERROR', 'mdBrowser');
            this._sentRaw = undefined;
            this._post({ type: 'mdContent', content: '', error: String(err) });
        }
    }

    private _sendNavState(): void {
        this._post({
            type: 'navState',
            canGoBack: this._history.canGoBack,
            canGoForward: this._history.canGoForward,
        });
    }

    private _watchCurrentFile(absPath: string): void {
        try {
            this._stopWatching();

            // Baseline mtime so the poll only fires on genuine changes.
            try { this._lastMtimeMs = fs.statSync(absPath).mtimeMs; } catch { this._lastMtimeMs = undefined; }

            const dir = path.dirname(absPath);
            const name = path.basename(absPath);
            const pattern = new vscode.RelativePattern(dir, name);
            // Create events too: an atomic write (a temporary file renamed over this one) can arrive as one.
            this._fileWatcher = vscode.workspace.createFileSystemWatcher(pattern, false, false, true);
            const onChanged = (): void => {
                if (this._fileWatcherDebounce !== undefined) {
                    clearTimeout(this._fileWatcherDebounce);
                }
                this._fileWatcherDebounce = setTimeout(() => {
                    this._fileWatcherDebounce = undefined;
                    if (this._history.current?.filePath === absPath) {
                        this._refreshMtimeBaseline(absPath);
                        this._refreshFromDisk(absPath, 'file watcher');
                    }
                }, 200);
            };
            this._fileWatcher.onDidChange(onChanged);
            this._fileWatcher.onDidCreate(onChanged);

            // Poll fallback: the native watcher does not reliably fire for the
            // symlinked `_ai/` live-trail (real path outside the workspace
            // folder), which is the long-standing "live-trail stops updating"
            // bug. A cheap per-second mtime stat guarantees the tail keeps up.
            this._filePollTimer = setInterval(() => {
                try {
                    if (this._history.current?.filePath !== absPath) { return; }
                    const m = fs.statSync(absPath).mtimeMs;
                    if (this._lastMtimeMs === undefined || m > this._lastMtimeMs) {
                        this._lastMtimeMs = m;
                        this._refreshFromDisk(absPath, 'mtime poll');
                    }
                } catch { /* file may be mid-write or briefly absent; ignore */ }
            }, FILE_POLL_INTERVAL_MS);
        } catch (err) {
            debugLog(`[MdBrowser] watchCurrentFile error: ${err}`, 'ERROR', 'mdBrowser');
        }
    }

    /** Re-read the watched file's mtime so the poll doesn't double-send after a watcher push. */
    private _refreshMtimeBaseline(absPath: string): void {
        try { this._lastMtimeMs = fs.statSync(absPath).mtimeMs; } catch { /* ignore */ }
    }

    // ---- Document picker helpers -------------------------------------------

    private _sendGroups(): void {
        try {
            const wsRoot = WsPaths.wsRoot;
            if (!wsRoot) return;

            const groups: DocPickerGroup[] = [];
            const projects: { id: string; label: string }[] = [];

            // The guideline levels: `global` is the workspace folder's, then the
            // root's and a second folder name of a level (guidelineLevelGroups).
            for (const g of guidelineLevelGroups(WsPaths.guidelineLevels())) {
                groups.push({ id: g.id, label: g.id === 'global' ? 'Guidelines' : `Guidelines: ${g.label}` });
            }

            // Offer Workspace Docs only when the resolved dir actually holds
            // markdown, so a `doc/` folder that exists only for non-markdown
            // artifacts does not surface an empty group (prefers _doc/ — see
            // resolveWorkspaceDocsDir).
            const wsDocsDir = resolveWorkspaceDocsDir(wsRoot, workspaceDocsProbe());
            if (wsDocsDir && workspaceDocsProbe().hasMarkdown(wsDocsDir)) {
                groups.push({ id: 'workspace', label: 'Workspace Docs' });
            }

            const rolesDir = WsPaths.ai('roles');
            if (rolesDir && fs.existsSync(rolesDir)) {
                groups.push({ id: 'roles', label: 'Roles' });
            }

            const questsDir = WsPaths.ai('quests');
            const quests: { id: string; label: string }[] = [];
            if (questsDir && fs.existsSync(questsDir)) {
                groups.push({ id: 'quests', label: 'Quests' });
                const entries = fs.readdirSync(questsDir, { withFileTypes: true });
                for (const entry of entries) {
                    if (entry.isDirectory()) {
                        quests.push({ id: 'quest:' + entry.name, label: entry.name });
                    }
                }
                quests.sort((a, b) => a.label.localeCompare(b.label));
            }

            for (const g of agentsMdGroups(WsPaths.tomRoot, wsRoot)) { groups.push({ id: g.id, label: g.label }); }
            const copilotInstr = WsPaths.github('copilot-instructions.md');
            if (copilotInstr && fs.existsSync(copilotInstr)) {
                groups.push({ id: 'copilot-instructions', label: 'Copilot Instructions' });
            }

            detectProjects(wsRoot).forEach(proj => {
                const projDocDir = path.join(wsRoot, proj.relPath, 'doc');
                if (projectGuidelineDirs(path.join(wsRoot, proj.relPath)).length > 0) {
                    projects.push({ id: 'project:' + proj.relPath, label: proj.name + ' (guidelines)' });
                }
                if (fs.existsSync(projDocDir)) {
                    projects.push({ id: 'docproject:' + proj.relPath, label: proj.name + ' (docs)' });
                }
            });

            if (projects.length > 0) {
                groups.push({ id: 'project', label: 'Projects' });
            }

            groups.push({ id: 'other', label: 'Other file:' });

            this._post({
                type: PICKER_PREFIX + 'Groups',
                groups,
                projects,
                quests,
            });
        } catch (err) {
            debugLog(`[MdBrowser] sendGroups error: ${err}`, 'ERROR', 'mdBrowser');
        }
    }

    private _sendFilesForGroup(group: string): void {
        try {
            const dir = resolveGroupDir(group);
            if (!dir || !fs.existsSync(dir)) {
                this._post({ type: PICKER_PREFIX + 'Files', files: [] });
                return;
            }

            const files = group.startsWith(AGENTS_MD_GROUP_PREFIX)
                ? [AGENTS_MD].filter((f) => fs.existsSync(path.join(dir, f)))
                : listMdFiles(dir);
            this._post({
                type: PICKER_PREFIX + 'Files',
                files,
            });
        } catch (err) {
            debugLog(`[MdBrowser] sendFilesForGroup error: ${err}`, 'ERROR', 'mdBrowser');
        }
    }

    /** Store the reading position a webview message carries on the current history entry. */
    private _recordPosition(msg: { filePath?: unknown; position?: ReadingPosition }): void {
        if (typeof msg.filePath === 'string' && msg.position) {
            this._history.recordPosition(msg.filePath, msg.position);
        }
    }

    // ---- Message handler ---------------------------------------------------

    /**
     * `sectionHistory` {filePath, idChain, changes}: the release of the shown document (its folder's `PRM`) and the
     * heading's id chain to tomAi_sectionHistory; its file opens in a new MD Browser panel, a refusal (no round report
     * yet, no release folder) is answered in this panel (`sectionHistoryAnswer`).
     */
    private async _openSectionHistory(msg: { filePath?: unknown; idChain?: unknown }): Promise<void> {
        const current = this._history.current;
        const filePath = current?.filePath;
        if (!filePath || (typeof msg.filePath === 'string' && msg.filePath && path.resolve(msg.filePath) !== path.resolve(filePath))) { return; }
        const { SECTION_HISTORY_TOOL, sectionHistoryRequestOf } = await import('../tools/section-history-tools.js');
        const { releaseOfDocument } = await import('../tools/spec-release-marks.js');
        const deps = liveSpecDeps();
        // The YAML of record when the shown file is its rendition.
        const asked = sectionHistoryRequestOf(filePath, msg.idChain, (f) => {
            const yaml = f.endsWith('.tomspecs.md') ? f.replace(/\.md$/, '.yaml') : f;
            const r = releaseOfDocument(deps, yaml);
            return r ? { product: r.release.release.product, version: r.version, kind: r.release.release.kind } : null;
        });
        if ('text' in asked) { this._post({ type: 'sectionHistoryAnswer', text: asked.text }); return; }
        const answer = JSON.parse(String(await SECTION_HISTORY_TOOL.execute(asked))) as { ok?: boolean; absolutePath?: string; error?: string };
        if (answer.ok && answer.absolutePath) { this._ports.openInNewPage(answer.absolutePath); return; }
        this._post({ type: 'sectionHistoryAnswer', text: answer.error ?? 'The section history could not be written.' });
    }

    private async _handleMessage(msg: any): Promise<void> {
        try {
            if (MD_BROWSER_DEBUG) debugLog(`[MdBrowser] handleMessage type=${msg?.type}`, 'INFO', 'mdBrowser');
            // The bridge refuses them already (utils/mdBrowserRemote.ts); a session never acts on them for a remote page.
            if (this._remote && mdBrowserRemoteMessageClass(String(msg?.type ?? '')) === 'refused') {
                this._host.notify('warning', `Markdown Browser: this is ${ONLY_AT_DESK}.`);
                return;
            }

            switch (msg?.type) {
                case 'renderMarkdown':
                    // A long comment as safe HTML for the browser's markdown overlay.
                    this._post({ type: 'markdownHtml', title: String(msg.title || ''), html: renderQuestLogMarkdown(String(msg.markdown || '')) });
                    break;
                case 'openMarkdownPreview':
                    // The same comment in the markdown preview editor.
                    await showMarkdownHtmlPreview(this._context, { title: String(msg.title || 'Comment'), markdown: String(msg.markdown || '') });
                    break;
                case 'panelSettings': {
                    // The reader changed a setting (indent, search category, reading modes), or Save as default.
                    const next = normalizePanelSettings(msg.settings);
                    if (!next) { break; }
                    this._settings = next;
                    this._ports.settingsChanged?.();
                    if (msg.saveAsDefault === true && this._remote) {
                        // The default for new panels belongs to the desk; the remote page keeps the setting itself.
                        this._host.notify('info', `Markdown Browser: Save as default is ${ONLY_AT_DESK}; the setting holds for this page.`);
                    } else if (msg.saveAsDefault === true) {
                        await this._context.globalState.update(MD_BROWSER_DEFAULTS_KEY, next);
                        this._host.notify('status', '$(check) Markdown Browser: saved as the default for new panels');
                    }
                    break;
                }
                case 'revealTodo':
                    // A todo id link (vscimpb207): the todo in the @TOM TODO panel.
                    handleRevealTodoMessage(msg);
                    break;
                case 'sectionHistory':
                    // A release document's heading badge (10_rcy11): the section's history through the release.
                    await this._openSectionHistory(msg);
                    break;
                case 'editState':
                    // The webview's open in-place editors: text not yet saved.
                    this._openEditors = Math.max(0, Number(msg.openEditors) || 0);
                    this._ports.report?.({ unsavedEdits: this._openEditors > 0 });
                    break;
                case 'assistQuestion': {
                    // Grill me / Explain in detail on an open question of the shown document.
                    const current = this._history.current;
                    const use = msg.use === 'grillMe' || msg.use === 'explainInDetail' ? msg.use : undefined;
                    if (!current || !use || msg.filePath !== current.filePath) { break; }
                    const assistDeps = liveQuestionAssistDeps(this._context);
                    // From a phone the assist's notices go to the page (its turn runs in this, the master, window).
                    if (this._remote) { assistDeps.notify = (notice) => { this._host.notify(notice.kind, notice.message); }; }
                    void runQuestionAssist(assistDeps, {
                        use, filePath: current.filePath, questionId: String(msg.questionId || ''),
                        ...(Number.isInteger(msg.answerLine) ? { answerLine: msg.answerLine } : {}),
                    }).then((outcome) => {
                        // How the question ended is told by the assist itself (notify); here only a run that did not start or failed.
                        if (!outcome.ok) { this._host.notify('warning', `${use === 'grillMe' ? 'Grill me' : 'Explain in detail'}: ${outcome.error}`); }
                    });
                    break;
                }
                case 'assistCancel':
                    // The overlay's Cancel (a failed run's: Dismiss).
                    assistProgress.cancel(String(msg.id || ''));
                    break;
                case 'askAnswer':
                    if (this._ports.askAnswer) {
                        await this._ports.askAnswer(String(msg.requestId || ''), String(msg.button || ''), msg.keepFile !== false);
                        break;
                    }
                    mdBrowserAskSlot.click(String(msg.requestId || ''), String(msg.button || ''), msg.keepFile !== false);
                    break;
                case 'askKeepFile':
                    // On a remote page the checkbox stays in the page: its state goes with the click.
                    if (this._ports.askAnswer) { break; }
                    mdBrowserAskSlot.setKeepFile(String(msg.requestId || ''), msg.keepFile !== false);
                    break;
                case 'webviewReady': {
                    // A page of another protocol version (a stale webview after an install) is refused, visibly.
                    const mismatch = mdBrowserVersionProblem(msg.protocolVersion);
                    if (mismatch) {
                        this._post({ type: 'mdContent', content: '', error: mismatch });
                        this._host.notify('error', `Markdown Browser: ${mismatch}`);
                        break;
                    }
                    this._webviewReady = true;
                    if (this._askBar) { this._post({ type: 'askBar', bar: this._askBar }); }
                    this._sendAssistOverlay();
                    this._sendGroups();
                    if (this._pendingInitialFile) {
                        this._navigateToFile(this._pendingInitialFile, 'other', this._pendingInitialAnchor);
                        this._pendingInitialAnchor = undefined;
                        this._pendingInitialFile = undefined;
                    } else if (!this._history.current && this._ports.generated?.()) {
                        this._sendGenerated();
                    } else if (!this._history.current && this._startError) {
                        this._post({ type: 'mdContent', content: '', error: this._startError });
                    }
                    if (this._pendingReveal) {
                        const item = this._pendingReveal;
                        this._pendingReveal = undefined;
                        this.revealItem(item);
                    }
                    break;
                }

                case PICKER_PREFIX + 'GetGroups':
                    this._sendGroups();
                    break;

                case PICKER_PREFIX + 'GetFiles':
                    this._sendFilesForGroup(String(msg.group || ''));
                    break;

                case PICKER_PREFIX + 'LoadFile': {
                    const group = String(msg.group || '');
                    const file = String(msg.file || '');
                    if (group === 'other') {
                        this._navigateToFile(file, group);
                    } else {
                        const dir = resolveGroupDir(group);
                        if (dir) {
                            this._navigateToFile(path.join(dir, file), group);
                        }
                    }
                    break;
                }

                case PICKER_PREFIX + 'BrowseFile': {
                    const uris = await vscode.window.showOpenDialog({
                        canSelectFiles: true,
                        canSelectFolders: false,
                        canSelectMany: false,
                        filters: { 'Markdown': ['md'], 'All Files': ['*'] },
                        defaultUri: WsPaths.wsRoot ? vscode.Uri.file(WsPaths.wsRoot) : undefined,
                    });
                    if (uris && uris.length > 0) {
                        const filePath = uris[0].fsPath;
                        const wsRoot = WsPaths.wsRoot || '';
                        const relPath = wsRoot ? path.relative(wsRoot, filePath) : filePath;
                        this._post({
                            type: PICKER_PREFIX + 'BrowsedFile',
                            file: relPath,
                        });
                        this._navigateToFile(filePath, 'other');
                    }
                    break;
                }

                case 'readingPosition':
                    this._recordPosition(msg);
                    break;
                case 'headingInView':
                    // The heading the reader has in view (reviewNavigation): tomAi_listMdBrowserPanels reports it.
                    if (typeof msg.filePath === 'string') {
                        this._ports.report?.({ headingInView: { filePath: msg.filePath, heading: (msg.heading ?? null) as MdBrowserHeading | null } });
                    }
                    break;
                case 'documentChanged':
                    // The shown document's text changed (reviewNavigation): tomAi_listMdBrowserPanels reports when and why.
                    if (typeof msg.filePath === 'string') {
                        this._ports.report?.({ lastChange: { filePath: msg.filePath, at: new Date().toISOString(), cause: String(msg.cause || 'external') } });
                    }
                    break;

                case 'goBack': {
                    this._recordPosition(msg);
                    const back = this._history.goBack();
                    if (back) {
                        this._sendFileContent(back.filePath, undefined, back.position);
                        this._sendNavState();
                    }
                    break;
                }

                case 'goForward': {
                    this._recordPosition(msg);
                    const fwd = this._history.goForward();
                    if (fwd) {
                        this._sendFileContent(fwd.filePath, undefined, fwd.position);
                        this._sendNavState();
                    }
                    break;
                }

                case 'navigateLink': {
                    this._recordPosition(msg);
                    const linkHref = String(msg.href || '');
                    const currentFile = this._history.current?.filePath || '';
                    if (!linkHref) break;

                    await followMdLink(linkHref, currentFile, {
                        scrollToAnchor: (anchor, byId) => { this._post({ type: 'scrollToAnchor', anchor, anchorById: byId === true }); },
                        openMarkdown: (filePath, anchor, newPanel) => {
                            if (newPanel) {
                                // The link popup's "Open in new MD Browser".
                                this._ports.openInNewPage(filePath, anchor);
                            } else {
                                this._navigateToFile(filePath, 'other', anchor);
                            }
                        },
                        host: this._host,
                    }, msg.newPanel === true);
                    break;
                }

                case 'openInEditor': {
                    const current = this._history.current;
                    if (current && fs.existsSync(current.filePath)) {
                        vscode.window.showTextDocument(
                            vscode.Uri.file(current.filePath),
                            { viewColumn: vscode.ViewColumn.Beside },
                        );
                    }
                    break;
                }

                case 'openExternal': {
                    const current = this._history.current;
                    if (current && fs.existsSync(current.filePath)) {
                        openInExternalApplication(current.filePath);
                    }
                    break;
                }

                case 'setCrlf': {
                    // Toggle the CR/LF conversion and re-render the current file
                    // so escaped/literal line breaks flip on or off in place.
                    this._crlfMode = msg.value === true;
                    const current = this._history.current;
                    if (current && fs.existsSync(current.filePath)) {
                        this._sendFileContent(current.filePath);
                    }
                    break;
                }

                case 'reload': {
                    const current = this._history.current;
                    if (current && fs.existsSync(current.filePath)) {
                        this._sendFileContent(current.filePath);
                    } else if (!current && this._ports.generated?.()) {
                        this._sendGenerated();
                    } else {
                        this._post({
                            type: 'mdContent', content: '', error: 'No file to reload.',
                        });
                    }
                    break;
                }

                case 'applyEdit': {
                    // An answer, a block edit or an insertion from the browser:
                    // replace lines startLine..endLine of the shown file, but
                    // only when they still hold what the browser rendered.
                    const reply = (ok: boolean, error?: string): void => {
                        this._post({ type: 'editResult', ok, error, editId: msg.editId });
                        // A one-click action has no editor to show the failure in.
                        if (!ok && msg.notifyOnError && error) { this._host.notify('warning', `Markdown Browser: ${error}`); }
                    };
                    const target = this._editableFile(msg.filePath);
                    if (typeof target !== 'string') {
                        reply(false, target.error);
                        break;
                    }
                    // In a release in work a change of the text is a release change mark (release_cycles 05a_rcy3b).
                    const release = this._releaseWriterFor(target);
                    if (typeof release === 'string') { reply(false, release); break; }
                    let replacement = String(msg.replacement ?? '');
                    const current = fs.readFileSync(target, 'utf-8');
                    if (release) {
                        // Decided on the question block the edited lines fall in, not on the posted lines alone: an
                        // answer posts only its own lines (mdbrelanswer1).
                        const marked = releaseLineEdit(current, { startLine: Number(msg.startLine), endLine: Number(msg.endLine), expected: String(msg.expected ?? ''), replacement }, release);
                        if (!marked.ok) { reply(false, marked.reason); break; }
                        replacement = marked.text;
                    }
                    const result = applyMdLineEdit(current, {
                        startLine: Number(msg.startLine), endLine: Number(msg.endLine),
                        expected: String(msg.expected ?? ''), replacement,
                    });
                    if (!result.ok) {
                        reply(false, result.reason);
                        break;
                    }
                    // The reply first: the browser patches its view with the edit and
                    // then skips the refresh of the same text.
                    this._writeAndRefresh(target, result.text, () => reply(true));
                    break;
                }

                case 'editHolder': {
                    // Edit with the holder (a section copy, @SameAs): the holder's lines edited in the rendition,
                    // imported into the YAML of record and the copies refreshed — one staged write (tomspecs).
                    const done = (): void => { this._post({ type: 'actionDone' }); };
                    const target = this._editableFile(msg.filePath);
                    if (typeof target !== 'string') {
                        this._host.notify('warning', `Markdown Browser: ${target.error}`);
                        done();
                        break;
                    }
                    const plan = holderEditPlan(target, fs.readFileSync(target, 'utf-8'), {
                        startLine: Number(msg.startLine), endLine: Number(msg.endLine),
                        expected: String(msg.expected ?? ''), replacement: String(msg.replacement ?? ''),
                        anchor: String(msg.anchor ?? ''),
                    }, (f) => fs.existsSync(f));
                    if (!plan.ok) {
                        this._host.notify('warning', `Markdown Browser: ${plan.reason}`);
                        done();
                        break;
                    }
                    const answer = JSON.parse(await specEditWithHolderImpl(liveSpecDeps(), { file: plan.yaml, editedRendition: plan.editedRendition, section: plan.section })) as { ok?: boolean; error?: string };
                    if (answer.ok !== true) {
                        this._host.notify('warning', `Markdown Browser: ${answer.error ?? 'the holder was not written'}`);
                        done();
                        break;
                    }
                    this._refreshMtimeBaseline(target);
                    this._sendFileContent(target);
                    done();
                    break;
                }

                case 'readableExport': {
                    // Export: the .readable.md through the strip, then HTML or PDF through md_export (readable-exchange.ts).
                    const done = (): void => { this._post({ type: 'actionDone' }); };
                    const target = this._exchangeFile(msg.filePath);
                    if (!target) { done(); break; }
                    const kinds = (v: unknown): string[] => (Array.isArray(v) ? v.map(String).filter((k) => (READABLE_KINDS as readonly string[]).includes(k)) : []);
                    const format = msg.format === 'html' || msg.format === 'readable' ? msg.format : 'pdf';
                    const options: ReadableExportOptions = {
                        drop: kinds(msg.drop), unmark: kinds(msg.unmark), appendix: kinds(msg.appendix),
                        appendixReferences: msg.appendixReferences === true, headingDivs: msg.headingDivs === true, format,
                    };
                    const result = await exportReadable(this._exchangeDeps(), target, options);
                    done();
                    const wsRoot = liveSpecDeps().wsRoot;
                    const abs = (f: string): string => path.resolve(wsRoot, f);
                    if (!result.ok) {
                        // The readable rendition may be written although the HTML / PDF step failed: it can still be opened.
                        const actions = result.files.length ? ['Open the readable rendition'] : [];
                        void this._offer('warning', `Markdown Browser export: ${result.error}`, actions).then((pick) => {
                            if (pick) { openMarkdownBrowser(this._context, abs(result.files[0])); }
                        });
                        break;
                    }
                    const readable = result.files[0];
                    const other = result.files[1];
                    const actions = ['Open the readable rendition', ...(other ? [`Open the ${format.toUpperCase()}`] : [])];
                    void this._offer('info', `Exported ${result.files.join(' and ')}.`, actions).then((pick) => {
                        if (pick === actions[0]) { openMarkdownBrowser(this._context, abs(readable)); }
                        else if (pick && other) { openInExternalApplication(abs(other)); }
                    });
                    break;
                }

                case 'readableImport': {
                    // Import, step 1: choose the changed copy, merge it in memory and show the preview.
                    const done = (): void => { this._post({ type: 'actionDone' }); };
                    const target = this._exchangeFile(msg.filePath);
                    if (!target) { done(); break; }
                    const picked = await vscode.window.showOpenDialog({
                        title: 'Import a changed readable rendition of this document',
                        defaultUri: vscode.Uri.file(path.dirname(target)),
                        canSelectMany: false,
                        // eslint-disable-next-line @typescript-eslint/naming-convention -- the dialog's filter label
                        filters: { 'Readable rendition': ['md'] },
                    });
                    if (!picked?.[0]) { done(); break; }
                    const edited = fs.readFileSync(picked[0].fsPath, 'utf-8');
                    const preview = await previewReadableImport(this._exchangeDeps(), target, edited);
                    const token = `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
                    this._pendingImport = preview.ok && preview.revision
                        ? { token, filePath: target, edited, revision: preview.revision, source: path.basename(picked[0].fsPath) }
                        : undefined;
                    this._post({ type: 'readableImportPreview', token, source: path.basename(picked[0].fsPath), preview });
                    break;
                }

                case 'readableImportApply': {
                    // Import, step 2: the reader's go — merged again and written through the store's checks.
                    const done = (): void => { this._post({ type: 'actionDone' }); };
                    const pending = this._pendingImport;
                    this._pendingImport = undefined;
                    if (!pending || pending.token !== msg.token || pending.filePath !== this._exchangeFile(msg.filePath)) {
                        this._host.notify('warning', 'Markdown Browser import: the preview is no longer current. Import the copy again.');
                        done();
                        break;
                    }
                    const applied = await applyReadableImport(this._exchangeDeps(), pending.filePath, pending.edited, pending.revision);
                    if (!applied.ok) {
                        this._host.notify('warning', `Markdown Browser import: ${applied.error}`);
                        done();
                        break;
                    }
                    this._refreshMtimeBaseline(pending.filePath);
                    this._sendFileContent(pending.filePath);
                    done();
                    this._host.notify('info', `Merged ${pending.source} into ${applied.files.join(' and ')}.`);
                    break;
                }

                case 'reviewMark': {
                    // The browser waits (busy) until this answer or the new content.
                    const done = (): void => { this._post({ type: 'actionDone' }); };
                    // One inline mark accepted, rejected or (a comment) removed, or a
                    // comment written on a change or edited — by the TomSpecs runtime
                    // (annot4) on the block's lines.
                    const target = this._editableFile(msg.filePath);
                    if (typeof target !== 'string') {
                        this._host.notify('warning', `Markdown Browser: ${target.error}`);
                        done();
                        break;
                    }
                    const decisions = ['accept', 'reject', 'remove', 'comment', 'edit'] as const;
                    const decision = decisions.find((d) => d === msg.decision) ?? 'accept';
                    const markRelease = this._releaseWriterFor(target);
                    if (typeof markRelease === 'string') {
                        this._host.notify('warning', `Markdown Browser: ${markRelease}`);
                        done();
                        break;
                    }
                    const result = reviewMarkEdit(fs.readFileSync(target, 'utf-8'), {
                        startLine: Number(msg.startLine), endLine: Number(msg.endLine), expected: String(msg.expected ?? ''),
                        markup: String(msg.markup ?? ''), occurrence: Number(msg.occurrence) || 0, decision,
                        // comment / edit: the comment's text (SOM §11.9.3 change comments, inline comments).
                        ...(typeof msg.text === 'string' ? { text: msg.text } : {}),
                    }, markRelease ?? undefined);
                    if (!result.ok) {
                        this._host.notify('warning', `Markdown Browser: ${result.reason}`);
                        done();
                        break;
                    }
                    this._writeAndRefresh(target, result.text);
                    done();
                    break;
                }

                case 'reviewAuthorChanges': {
                    const done = (): void => { this._post({ type: 'actionDone' }); };
                    // Every change mark one member made accepted or rejected ("accept all
                    // of Bob's", SOM §11.9.8), with a way back while the file is untouched.
                    const target = this._editableFile(msg.filePath);
                    const author = typeof msg.author === 'string' ? msg.author : '';
                    if (typeof target !== 'string' || !author) {
                        if (typeof target !== 'string') { this._host.notify('warning', `Markdown Browser: ${target.error}`); }
                        done();
                        break;
                    }
                    const decision = msg.decision === 'reject' ? 'reject' : 'accept';
                    const before = fs.readFileSync(target, 'utf-8');
                    const authorRelease = this._releaseWriterFor(target);
                    if (typeof authorRelease === 'string') {
                        this._host.notify('warning', `Markdown Browser: ${authorRelease}`);
                        done();
                        break;
                    }
                    let result: { text: string; decided: number };
                    try {
                        result = authorRelease ? decideChangesInRelease(before, decision, authorRelease, author) : decideAuthorChanges(before, author, decision);
                    } catch (e) {
                        this._host.notify('warning', `Markdown Browser: ${e instanceof Error ? e.message : String(e)}`);
                        done();
                        break;
                    }
                    const name = path.basename(target);
                    const who = typeof msg.name === 'string' && msg.name ? msg.name : author;
                    if (result.decided === 0) {
                        this._host.notify('info', `Markdown Browser: ${who} made no changes in ${name}.`);
                        done();
                        break;
                    }
                    this._writeAndRefresh(target, result.text);
                    done();
                    const doneText = `${decision === 'accept' ? 'Accepted' : 'Rejected'} ${result.decided} change${result.decided === 1 ? '' : 's'} of ${who} in ${name}.`;
                    void this._offer('info', `Markdown Browser: ${doneText}`, ['Undo']).then((choice) => {
                        if (choice !== 'Undo') { return; }
                        if (!fs.existsSync(target) || fs.readFileSync(target, 'utf-8') !== result.text) {
                            this._host.notify('warning', `Markdown Browser: ${name} changed since; nothing was undone.`);
                            return;
                        }
                        this._writeAndRefresh(target, before);
                    });
                    break;
                }

                case 'reviewAllChanges': {
                    const done = (): void => { this._post({ type: 'actionDone' }); };
                    // Every change mark of the file accepted or rejected (comments
                    // and highlights stay), with a way back while the file is untouched.
                    const target = this._editableFile(msg.filePath);
                    if (typeof target !== 'string') {
                        this._host.notify('warning', `Markdown Browser: ${target.error}`);
                        done();
                        break;
                    }
                    const decision = msg.decision === 'reject' ? 'reject' : 'accept';
                    const before = fs.readFileSync(target, 'utf-8');
                    const allRelease = this._releaseWriterFor(target);
                    if (typeof allRelease === 'string') {
                        this._host.notify('warning', `Markdown Browser: ${allRelease}`);
                        done();
                        break;
                    }
                    let result: { text: string; decided: number };
                    try {
                        result = allRelease ? decideChangesInRelease(before, decision, allRelease) : decideAllChanges(before, decision);
                    } catch (e) {
                        this._host.notify('warning', `Markdown Browser: ${e instanceof Error ? e.message : String(e)}`);
                        done();
                        break;
                    }
                    const name = path.basename(target);
                    if (result.decided === 0) {
                        this._host.notify('info', `Markdown Browser: ${name} has no changes to ${decision}.`);
                        done();
                        break;
                    }
                    this._writeAndRefresh(target, result.text);
                    done();
                    const doneText = `${decision === 'accept' ? 'Accepted' : 'Rejected'} ${result.decided} change${result.decided === 1 ? '' : 's'} in ${name}.`;
                    void this._offer('info', `Markdown Browser: ${doneText}`, ['Undo']).then((choice) => {
                        if (choice !== 'Undo') { return; }
                        if (!fs.existsSync(target) || fs.readFileSync(target, 'utf-8') !== result.text) {
                            this._host.notify('warning', `Markdown Browser: ${name} changed since; nothing was undone.`);
                            return;
                        }
                        this._writeAndRefresh(target, before);
                    });
                    break;
                }

                case 'reconnect': {
                    // Re-establish the file watch from scratch (native watcher +
                    // poll fallback) and force a fresh read. This is the recovery
                    // path when the live-trail viewer has detached from the file
                    // (symlinked `_ai/` watcher silently stopped firing).
                    const current = this._history.current;
                    if (current && fs.existsSync(current.filePath)) {
                        this._watchCurrentFile(current.filePath);
                        this._sendFileContent(current.filePath);
                        this._post({
                            type: 'reconnected',
                            filePath: current.filePath,
                            liveMode: this._liveMode,
                        });
                    } else {
                        this._post({
                            type: 'mdContent', content: '', error: 'No file to reconnect.',
                        });
                    }
                    break;
                }
            }
        } catch (err) {
            debugLog(`[MdBrowser] handleMessage error: ${err}`, 'ERROR', 'mdBrowser');
        }
    }
}

/**
 * What a session reports to its owner and reads from it: a VS Code panel (the registry, the title, the tab records)
 * or a remote page (the file guard, data images, a new page opened in place).
 */
export interface MdBrowserSessionPorts {
    /** Whether `absPath` has unsaved changes in an editor (the master window's editors on the remote). */
    dirtyInEditor(absPath: string): boolean;
    /** The URL a document image at `realPath` is shown by; undefined: shown as a placeholder naming its path. */
    imageUri(realPath: string): string | undefined;
    /** Why this page may not open `absPath` (the remote's file guard); undefined when it may. */
    fileProblem?(absPath: string): string | undefined;
    /** Open `absPath` in a page of its own (a new panel at the desk). */
    openInNewPage(absPath: string, anchor?: string): void;
    /** What the page shows changed (the panel's registry entry). */
    report?(change: MdBrowserReport): void;
    /** The title may name another file now. */
    titleChanged?(): void;
    /** The reader changed a setting (the panel's tab record). */
    settingsChanged?(): void;
    /** A click on the ask bar (a remote page: handlers/mdBrowserRemoteAsk.ts); unset: this window's ask slot. */
    askAnswer?(requestId: string, button: string, keepFile: boolean): void | Promise<void>;
    /** A generated read-only document shown when no file is (the remote Asks tab, a review's page). */
    generated?(): { key: string; title: string; markdown: string } | undefined;
}

/** What a session reports: the registry entry's fields it changes. */
export interface MdBrowserReport {
    filePath?: string;
    unsavedEdits?: boolean;
    headingInView?: { filePath: string; heading: MdBrowserHeading | null };
    lastChange?: { filePath: string; at: string; cause: string };
}

/** Where a session starts. */
export interface MdBrowserSessionStart {
    filePath?: string;
    /** Shown in place of a document when there is no file to start with (a refused or missing one). */
    error?: string;
    anchor?: string;
    liveMode: boolean;
    settings: MdPanelSettings | null;
}

/** The resolved images, those without a URL shown as placeholders naming their path. */
function shownImages(images: ReturnType<typeof resolveImages>): ReturnType<typeof resolveImages> {
    const out: ReturnType<typeof resolveImages> = {};
    for (const [src, target] of Object.entries(images)) {
        out[src] = 'uri' in target && target.uri === '' ? { missing: 'outsideRoots', path: src } : target;
    }
    return out;
}

/**
 * One MD Browser panel in VS Code: the webview panel, its title, its tab record and its registry entry, wrapping one
 * {@link MdBrowserSession} on the webview page host. Multiple instances may be alive simultaneously (e.g. one
 * live-trail panel plus several static browser panels opened from the context menu).
 */
class MdBrowserPanel {
    private readonly _panel: vscode.WebviewPanel;
    private readonly _session: MdBrowserSession;
    private readonly _onDisposeCallback: () => void;
    /** This panel's id in the window's registry (utils/mdBrowserRegistry.ts). */
    private readonly _panelId: string;

    constructor(
        context: vscode.ExtensionContext,
        filePath: string,
        liveMode: boolean,
        onDispose: () => void,
        restorePanel?: vscode.WebviewPanel,
        show?: MdBrowserShowOptions,
    ) {
        this._onDisposeCallback = onDispose;
        if (restorePanel) {
            // Reload-restore path: adopt the panel VS Code re-created for us.
            // Its webview options must be re-applied (scripts/resource roots are
            // not preserved across a reload) before we paint the HTML.
            this._panel = restorePanel;
            this._panel.webview.options = getMdBrowserWebviewOptions(context);
        } else {
            this._panel = vscode.window.createWebviewPanel(
                PANEL_VIEW_TYPE,
                PANEL_TITLE,
                {
                    viewColumn: (show?.viewColumn as vscode.ViewColumn | undefined) ?? vscode.ViewColumn.Active,
                    preserveFocus: show?.preserveFocus === true,
                },
                {
                    ...getMdBrowserWebviewOptions(context),
                    retainContextWhenHidden: true,
                },
            );
        }
        this._panel.webview.html = buildHtml(this._panel.webview, context);

        // Every panel — static, live, restored — is in the registry the
        // tools read (tomAi_listMdBrowserPanels, tomAi_getOpenEditors).
        this._panelId = mdBrowserRegistry.register({
            filePath: resolveFilePath(filePath) ?? filePath,
            liveMode,
            viewColumn: this._panel.viewColumn,
            active: this._panel.active,
            visible: this._panel.visible,
        });
        const webview = this._panel.webview;
        // A restored panel takes back its own settings; a new one opens with the reader's defaults.
        const settings = show?.settings !== undefined
            ? normalizePanelSettings(show.settings)
            : normalizePanelSettings(context.globalState.get(MD_BROWSER_DEFAULTS_KEY));
        this._session = new MdBrowserSession(context, createWebviewPageHost(this._panel), {
            dirtyInEditor: editorHasUnsavedChanges,
            imageUri: (p) => webview.asWebviewUri(vscode.Uri.file(p)).toString(),
            openInNewPage: (absPath, anchor) => { openMarkdownBrowser(context, absPath, { anchor }); },
            report: (change) => {
                mdBrowserRegistry.update(this._panelId, change);
                if (change.filePath !== undefined) { refreshPanelTitles(); }
            },
            titleChanged: () => this.refreshTitle(),
            settingsChanged: () => scheduleRememberOpenPanels(),
        }, { filePath, liveMode, settings });

        this._panel.webview.onDidReceiveMessage(
            (msg) => void this._session.onMessage(msg),
            undefined,
            context.subscriptions,
        );
        this._panel.onDidDispose(() => this._onDispose());
        allPanels.add(this);
        this._panel.onDidChangeViewState((e) => {
            mdBrowserRegistry.update(this._panelId, {
                viewColumn: e.webviewPanel.viewColumn,
                active: e.webviewPanel.active,
                visible: e.webviewPanel.visible,
            });
            scheduleRememberOpenPanels();
        }, undefined, context.subscriptions);
        refreshPanelTitles();
    }

    /** Show the title the registry gives this panel (it names the file). */
    refreshTitle(): void {
        this._panel.title = mdBrowserRegistry.titleOf(this._panelId);
    }

    reveal(): void {
        this._panel.reveal(vscode.ViewColumn.Active);
    }

    /** This panel's id in the registry. */
    get panelId(): string {
        return this._panelId;
    }

    /** This panel's settings, for its record (null: the notation's defaults). */
    get settings(): MdPanelSettings | null {
        return this._session.settings;
    }

    /** A tool wrote `absPath`: render it again when this panel shows it and its text changed. */
    refreshIfShowing(absPath: string): void {
        this._session.refreshIfShowing(absPath);
    }

    /** Bring the panel to the front (into `viewColumn` when given) and render its file again when its text changed. */
    revealAndRefresh(show: MdBrowserShowOptions): void {
        this._panel.reveal(show.viewColumn as vscode.ViewColumn | undefined, show.preserveFocus === true);
        this._session.refreshShown();
    }

    /** Close the panel (its dispose handler unregisters it). */
    close(): void {
        this._panel.dispose();
    }

    /** Upgrade to live mode (never downgrade). */
    upgradeLiveMode(): void {
        this._session.upgradeLiveMode();
        mdBrowserRegistry.update(this._panelId, { liveMode: true });
        refreshPanelTitles();
    }

    revealItem(item: MdBrowserRevealItem): void {
        this._session.revealItem(item);
    }

    /** The anchor to scroll to once the first file has loaded. */
    setInitialAnchor(anchor: string | undefined): void {
        this._session.setInitialAnchor(anchor);
    }

    navigateTo(filePath: string): void {
        this._session.navigateTo(filePath);
    }

    showAskBar(bar: AskMdBar): void {
        this._session.showAskBar(bar);
    }

    clearAskBar(requestId: string, note: string): void {
        this._session.clearAskBar(requestId, note);
    }

    private _onDispose(): void {
        this._session.dispose();
        // An ask shown here ends: nobody can click its buttons any more.
        mdBrowserAskSlot.panelClosed(this._panelId);
        mdBrowserRegistry.unregister(this._panelId);
        allPanels.delete(this);
        refreshPanelTitles();
        this._onDisposeCallback();
    }
}

/** Whether `absPath` has unsaved changes in an editor of this window. */
function editorHasUnsavedChanges(absPath: string): boolean {
    return vscode.workspace.textDocuments.some((d) => d.uri.scheme === 'file' && d.isDirty && samePath(d.uri.fsPath, absPath));
}

// ============================================================================
// Panel singletons
// ============================================================================

/**
 * Live-panel instances keyed by **absolute file path**.
 *
 * The previous implementation was a single module-level instance, which
 * meant the second `openInMdBrowserLive` call (e.g. opening the LocalLLM
 * live trail while the Anthropic live trail was already open) reused
 * the same panel and navigated it away from the first file. With this
 * map, each distinct file gets its own panel — so the user can watch
 * both trails side by side — and reopening the same file just reveals
 * the panel that's already showing it. The dispose callback (passed to
 * the panel constructor) deletes the map entry so a fresh open after a
 * close creates a new panel.
 */
const livePanelInstances = new Map<string, MdBrowserPanel>();

/** Every open panel, static and live: their titles are set together (a name clash adds the folder). */
const allPanels = new Set<MdBrowserPanel>();

/** Give every open panel the title the registry assigns it now. */
function refreshPanelTitles(): void {
    for (const panel of allPanels) { panel.refreshTitle(); }
    scheduleRememberOpenPanels();
}

// ============================================================================
// Tabs across a window reload (utils/mdBrowserRestore.ts)
// ============================================================================

/** The open MD Browser tabs, with what the tab API says about them. */
function openMdBrowserTabs(): Array<{ tab: vscode.Tab; ref: MdTabRef }> {
    const out: Array<{ tab: vscode.Tab; ref: MdTabRef }> = [];
    for (const group of vscode.window.tabGroups.all) {
        for (const tab of group.tabs) {
            if (tab.input instanceof vscode.TabInputWebview && tab.input.viewType.endsWith(PANEL_VIEW_TYPE)) {
                out.push({ tab, ref: { label: tab.label, viewColumn: group.viewColumn } });
            }
        }
    }
    return out;
}

let rememberTimer: ReturnType<typeof setTimeout> | undefined;

/**
 * Write down, for every open MD Browser tab, the file it shows (workspace
 * state), so a tab VS Code restores after a reload can be registered with its
 * file before it is revived. Debounced: titles, columns and files change in
 * bursts.
 */
function scheduleRememberOpenPanels(): void {
    if (!mdBrowserContext) { return; }
    if (rememberTimer) { clearTimeout(rememberTimer); }
    rememberTimer = setTimeout(() => {
        rememberTimer = undefined;
        const context = mdBrowserContext;
        if (!context) { return; }
        try {
            const held: MdPanelRecord[] = mdBrowserRegistry.entries()
                .filter((e) => e.filePath !== '')
                .map((e) => {
                    const settings = [...allPanels].find((p) => p.panelId === e.panelId)?.settings;
                    return { label: mdBrowserRegistry.titleOf(e.panelId), viewColumn: e.viewColumn, filePath: e.filePath, liveMode: e.liveMode, ...(settings ? { settings } : {}) };
                });
            const previous = context.workspaceState.get<MdPanelRecord[]>(MD_BROWSER_RECORDS_KEY, []);
            const records = rememberedRecords(held, previous, openMdBrowserTabs().map((t) => t.ref));
            void context.workspaceState.update(MD_BROWSER_RECORDS_KEY, records);
        } catch (err) {
            debugLog(`[MdBrowser] remembering the open tabs failed: ${err}`, 'WARN', 'mdBrowser');
        }
    }, 300);
}

/**
 * At activation: register every MD Browser tab VS Code restored and has not
 * revived as a dormant panel with the file remembered for it, and close the
 * tabs whose file is gone (the serializer would close them on revival anyway,
 * so a dead tab is not left standing until someone clicks it).
 */
function registerRestoredTabs(context: vscode.ExtensionContext): void {
    try {
        const tabs = openMdBrowserTabs();
        if (!tabs.length) { return; }
        const heldByLive = mdBrowserRegistry.entries()
            .map((e) => ({ label: mdBrowserRegistry.titleOf(e.panelId), viewColumn: e.viewColumn }));
        const records = context.workspaceState.get<MdPanelRecord[]>(MD_BROWSER_RECORDS_KEY, []);
        const plan = planDormantTabs(tabs.map((t) => t.ref), heldByLive, records, (p) => fs.existsSync(p));
        for (const { tab, record } of plan.dormant) {
            mdBrowserRegistry.registerDormant({ label: tab.label, viewColumn: tab.viewColumn, filePath: record.filePath, liveMode: record.liveMode });
        }
        for (const tab of plan.unknown) {
            mdBrowserRegistry.registerDormant({ label: tab.label, viewColumn: tab.viewColumn, liveMode: tab.label.startsWith('MD (live)') });
        }
        const gone = plan.gone
            .map((g) => tabs.find((t) => t.ref.label === g.tab.label && t.ref.viewColumn === g.tab.viewColumn)?.tab)
            .filter((t): t is vscode.Tab => !!t);
        if (gone.length) { void vscode.window.tabGroups.close(gone, true); }
        debugLog(`[MdBrowser] restored tabs: ${plan.dormant.length} dormant, ${plan.unknown.length} unknown, ${gone.length} closed (file gone)`, 'INFO', 'mdBrowser');
        refreshPanelTitles();
    } catch (err) {
        debugLog(`[MdBrowser] registering restored tabs failed: ${err}`, 'WARN', 'mdBrowser');
    }
}

/** Close a dormant tab (its entry leaves the registry). */
function closeDormantTab(panelId: string): void {
    const entry = mdBrowserRegistry.entries().find((e) => e.panelId === panelId && e.dormant);
    if (!entry) { return; }
    const hit = openMdBrowserTabs().find((t) => t.ref.label === entry.label && t.ref.viewColumn === entry.viewColumn);
    mdBrowserRegistry.unregister(panelId);
    if (hit) { void vscode.window.tabGroups.close(hit.tab, true); }
}

// ============================================================================
// Public API
// ============================================================================

/**
 * Open the Markdown Browser for a given file.
 *
 * - liveMode: true  → reuses the live-panel singleton (auto-scroll).
 * - liveMode: false (default) → always creates a NEW panel so the caller
 *   never disturbs any existing browser window.
 */
export function openMarkdownBrowser(
    context: vscode.ExtensionContext,
    filePath: string,
    options?: { liveMode?: boolean; anchor?: string; show?: MdBrowserShowOptions; reveal?: MdBrowserRevealItem },
): string | undefined {
    try {
        if (MD_BROWSER_DEBUG) debugLog(`[MdBrowser] openMarkdownBrowser file=${filePath} liveMode=${options?.liveMode === true}`, 'INFO', 'mdBrowser');

        if (options?.liveMode === true) {
            // --- Live panel: one panel per file path ---
            // Normalise the key so e.g. trailing-slash quirks or
            // case-insensitive filesystems can't accidentally produce
            // two map entries for the same file.
            const key = path.resolve(filePath);
            const existing = livePanelInstances.get(key);
            if (existing) {
                if (options.show) { existing.revealAndRefresh(options.show); } else { existing.reveal(); }
                existing.upgradeLiveMode();
                // Same file already showing — re-issue navigateTo
                // defensively so the panel rebinds its watcher in case
                // the file was deleted + recreated between opens.
                existing.navigateTo(filePath);
                if (options.reveal) { existing.revealItem(options.reveal); }
                return existing.panelId;
            }
            const fresh = new MdBrowserPanel(context, filePath, true, () => {
                // Only clear the entry if it still points at this
                // panel — guards against a race where the user closes
                // panel A while panel B for the same file was being
                // created (shouldn't happen with our flow, but
                // defensive against a future refactor).
                if (livePanelInstances.get(key) === fresh) {
                    livePanelInstances.delete(key);
                }
            }, undefined, options.show);
            livePanelInstances.set(key, fresh);
            if (options.reveal) { fresh.revealItem(options.reveal); }
            return fresh.panelId;
        } else {
            // --- Static panel: always open a fresh window ---
            const panel = new MdBrowserPanel(context, filePath, false, () => {
                // No singleton to clear — the panel is self-contained.
            }, undefined, options?.show);
            panel.setInitialAnchor(options?.anchor);
            if (options?.reveal) { panel.revealItem(options.reveal); }
            return panel.panelId;
        }
    } catch (err) {
        debugLog(`[MdBrowser] openMarkdownBrowser error: ${err}`, 'ERROR', 'mdBrowser');
        return undefined;
    }
}

/** Where a panel opens or is revealed: its editor column, and whether the focus stays put. */
interface MdBrowserShowOptions {
    viewColumn?: number;
    preserveFocus?: boolean;
    /** A restored panel's own settings (its record); a new panel takes the reader's defaults. */
    settings?: unknown;
}

/** The extension context, kept for the tools' controller (set by registerMarkdownBrowser). */
let mdBrowserContext: vscode.ExtensionContext | undefined;

function panelById(panelId: string): MdBrowserPanel | undefined {
    for (const panel of allPanels) { if (panel.panelId === panelId) { return panel; } }
    return undefined;
}

/**
 * What tomAi_openInMdBrowser / tomAi_closeMdBrowser drive (src/tools/md-browser-tools.ts):
 * the registry, and opening, revealing and closing panels.
 */
export const mdBrowserController: MdBrowserController = {
    registry: mdBrowserRegistry,
    get workspaceRoot() { return WsPaths.wsRoot; },
    exists(absPath) {
        try { return fs.existsSync(absPath); } catch { return false; }
    },
    open(absPath, opts) {
        if (!mdBrowserContext) { return undefined; }
        return openMarkdownBrowser(mdBrowserContext, absPath, {
            liveMode: opts.live,
            show: { viewColumn: opts.viewColumn, preserveFocus: opts.preserveFocus },
            ...(opts.reveal ? { reveal: opts.reveal } : {}),
        });
    },
    reveal(panelId, opts) {
        const panel = panelById(panelId);
        if (!panel) { return false; }
        panel.revealAndRefresh(opts);
        if (opts.reveal) { panel.revealItem(opts.reveal); }
        return true;
    },
    close(panelIds) {
        for (const id of panelIds) {
            const panel = panelById(id);
            if (panel) { panel.close(); } else { closeDormantTab(id); }
        }
    },
};

/**
 * What tomAi_askInMdBrowser drives (src/tools/ask-in-md-browser-tool.ts): a
 * static panel on the file (one already showing it is reused) with the bar.
 */
export const mdBrowserAskDeps: AskInMdBrowserDeps = {
    get workspaceRoot() { return WsPaths.wsRoot; },
    exists(absPath) {
        try { return fs.existsSync(absPath); } catch { return false; }
    },
    openWithBar(absPath, bar) {
        if (!mdBrowserContext) { return undefined; }
        const onFile = mdBrowserRegistry.entries()
            .filter((e) => !e.dormant && !e.liveMode && e.filePath !== '' && samePath(e.filePath, absPath))
            .map((e) => panelById(e.panelId))
            // A panel already holding another run's open ask keeps it: this ask gets a panel of its own (vscimpb81).
            .find((p): p is MdBrowserPanel => p !== undefined && !mdBrowserAskSlot.hasPanel(p.panelId));
        if (onFile) {
            onFile.revealAndRefresh({});
            onFile.showAskBar(bar);
            return onFile.panelId;
        }
        // A static panel is always a fresh one.
        const panelId = openMarkdownBrowser(mdBrowserContext, absPath, { liveMode: false });
        const panel = panelId ? panelById(panelId) : undefined;
        panel?.showAskBar(bar);
        return panel?.panelId;
    },
    clearBar(panelId, requestId, note) { panelById(panelId)?.clearAskBar(requestId, note); },
    closePanel(panelId) { panelById(panelId)?.close(); },
    revealPanel(panelId) { panelById(panelId)?.reveal(); },
    deleteFile(absPath) { fs.unlinkSync(absPath); },
    ceilingMinutes: () => readChatQuestionsConfig().maxWaitMinutes,
    quest: () => WsPaths.getWorkspaceQuestId(),
    log: (entry) => appendQuestionLogEntry(entry),
    logAsked: (entry) => appendQuestionAsked(entry),
    // Finish review round: the process service, loaded on first use (it pulls in the queue and the stores).
    finishReview: {
        // A phone's click (`remote`) leaves a decision after the review open for the phone: no dialog here.
        unavailable: (run) => processActions().finishReviewUnavailableNow(run),
        run: (run, opts) => processActions().runFinishReviewRound(mdBrowserContext, run, opts),
    },
    // Back to the decision: an advice note's button (the decision helpers).
    reopenDecision: {
        unavailable: (run) => (mdBrowserContext ? processActions().reopenDecisionUnavailableNow(run) : 'the extension is not ready'),
        run: async (run) => { if (mdBrowserContext) { await processActions().reopenDecision(mdBrowserContext, run); } },
        options: (run) => processActions().decisionOptionLabels(run),
        take: async (label, run) => { await processActions().takeDecisionOption(label, run); },
    },
    // The gate decision: a gate's prompt shows its result with the choices of the decision after the gate.
    gateDecision: {
        unavailable: (run) => processActions().gateDecisionUnavailableNow(run),
        options: (run) => processActions().gateDecisionOptionLabels(run),
        take: (label, run) => processActions().runGateDecision(label, run),
    },
};

// The MD Browser tools (tools/tool-executors.ts) reach the panels through their tool ports.
registerToolPorts({ mdBrowserController, mdBrowserAskDeps });

/** Grill me / Explain in detail's live collaborators: the shared assist deps and the file. */
function liveQuestionAssistDeps(context: vscode.ExtensionContext): QuestionAssistDeps {
    return {
        ...liveAssistDeps(context),
        readText: (abs) => fs.readFileSync(abs, 'utf8'),
        // The closing answer step: the question panel with the question's choices, the answer written as tomAi_mdSetAnswer writes it.
        askAnswer: async (input) => (await import('./askUser-handler.js')).askUserWithChoices(input),
        fallbackPrompt: () => readChatQuestionsConfig().fallbackPrompt,
        writeAnswer: async (filePath, question, pick, doc) => {
            const target = { file: filePath, id: question.id, line: question.line };
            // A TomSpecs document: through the spec tools — the team answer, and an accepted `Proposed answer:` comment resolved.
            const markdownProposal = pick.kind === 'proposal' && doc.proposal?.kind === 'markdown';
            if (doc.tomSpecs && !markdownProposal) {
                const { specApplyEditsImpl } = await import('../tools/spec-edit-tools.js');
                const { liveDeps } = await import('../tools/spec-tool-common.js');
                const raw = await specApplyEditsImpl(liveDeps(), { file: filePath, edits: specAnswerEdits(question, pick, doc.proposal) as never });
                let refused: string;
                try { const r = JSON.parse(raw) as { ok?: boolean; error?: string }; if (r.ok) { return ''; } refused = r.error ?? 'refused'; } catch { refused = raw; }
                // The spec tools refused (e.g. a document they read as read-only): the Answer line as plain Markdown, the comment left.
                const md = await liveMdAnswerWriter.setAnswer({ ...target, answer: answerTextOf(pick, doc.proposal) });
                try { const r = JSON.parse(md) as { ok?: boolean; error?: string }; return r.ok ? '' : `${refused}; as Markdown: ${r.error ?? 'refused'}`; } catch { return `${refused}; as Markdown: ${md}`; }
            }
            // An option with the user's words: `(b) words`; the proposal as edited in the panel replaces its text.
            const raw = pick.kind === 'proposal'
                ? await liveMdAnswerWriter.acceptProposal({ ...target, ...(pick.text ? { text: pick.text } : {}) })
                : await liveMdAnswerWriter.setAnswer(pick.kind === 'option'
                    ? { ...target, option: pick.letter, ...(pick.text ? { answer: pick.text } : {}) }
                    : { ...target, answer: pick.text });
            try { const r = JSON.parse(raw) as { ok?: boolean; error?: string }; return r.ok ? '' : (r.error ?? 'refused'); } catch { return raw; }
        },
        // Where the answer went (vscimpb63): under the turn's answer in its queue entry, and a notification that opens the file there.
        noteChatItem: (chatItemId, note) => {
            try {
                // eslint-disable-next-line @typescript-eslint/no-require-imports
                (require('../managers/promptQueueManager.js') as typeof import('../managers/promptQueueManager')).PromptQueueManager.instance.noteChatItem(chatItemId, note);
            } catch { /* no queue in this window */ }
        },
        notify: (notice) => { void showAssistNotice(notice); },
        // The "thinking" overlay between the rounds, with Cancel (vscimpb65).
        progress: liveAssistProgress(),
    };
}

/** A Grill me / Explain in detail notice; **Open file** opens the document at the question's Answer line. */
async function showAssistNotice(notice: AssistNotice): Promise<void> {
    const show = notice.kind === 'warning' ? vscode.window.showWarningMessage : vscode.window.showInformationMessage;
    const pick = notice.filePath ? await show(notice.message, 'Open file') : await show(notice.message);
    if (pick !== 'Open file' || !notice.filePath) { return; }
    const doc = await vscode.workspace.openTextDocument(notice.filePath);
    const line = Math.max(0, (notice.line ?? 1) - 1);
    await vscode.window.showTextDocument(doc, { selection: new vscode.Range(line, 0, line, 0) });
}

function processActions(): typeof import('../services/processActionService') {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    return require('../services/processActionService.js') as typeof import('../services/processActionService');
}

/** The roots a remote page may read from: the workspace root and the `_ai` folder. */
function remoteFileGuardRoots(): { workspaceRoot?: string; aiRoot?: string } {
    return { workspaceRoot: WsPaths.wsRoot, aiRoot: WsPaths.aiRoot };
}

/** The ports of a session on a remote page: the master's editors, the file guard, data images, a new page in place. */
function remoteSessionPorts(navigate: (absPath: string, anchor?: string) => void): MdBrowserSessionPorts {
    return {
        dirtyInEditor: editorHasUnsavedChanges,
        imageUri: (p) => {
            try {
                if (fs.statSync(p).size > MD_BROWSER_REMOTE_IMAGE_MAX_BYTES) { return undefined; }
                return mdBrowserImageDataUrl(p, fs.readFileSync(p));
            } catch { return undefined; }
        },
        fileProblem: (absPath) => {
            const guard = mdBrowserFileGuard(absPath, remoteFileGuardRoots(), (f) => fs.realpathSync(f));
            return guard.ok ? undefined : guard.error;
        },
        openInNewPage: navigate,
    };
}

/**
 * The MD Browser's remote page (the idea remote_control, part-mdbrowser): panel `markdownBrowser`, scope `machine`,
 * the remote capabilities and the allow-list of utils/mdBrowserRemote.ts. `GET /w/all/markdownBrowser?file=<path>&
 * anchor=<id>` opens a workspace Markdown file (the file guard: `.md` inside the workspace root or `_ai`), answered and
 * reviewed by an {@link MdBrowserSession} on the remote page host with the desk's code: the same line checks, the
 * same release change marks. What opens in VS Code answers "only at the desk"; a todo link opens the remote todo view.
 */
export function registerMdBrowserRemote(context: vscode.ExtensionContext): void {
    const refused = Object.fromEntries(mdBrowserRemoteMessagesOf('refused').map((t) => [t, (): string | undefined => undefined]));
    const mapped = Object.fromEntries(mdBrowserRemoteMessagesOf('mapped').map((t) => [t, (m: Record<string, unknown>) => mdBrowserRemoteNavigateUrl(m)]));
    context.subscriptions.push(registerRemotePage({
        panelId: 'markdownBrowser',
        scope: 'machine',
        messages: mdBrowserRemoteSessionMessages(),
        // A link to a remote page (the Asks index's) opens in the browser; every other link goes to the session (null).
        navigate: { ...refused, ...mapped, navigateLink: (m: Record<string, unknown>) => mdBrowserRemoteLinkUrl(m) },
        compose: () => ({
            html: fillMdBrowserPageParts(readMediaText('markdownBrowser', 'index.html'), {
                markedUri: '/vendor/marked.umd.js',
                mermaidUri: '/vendor/mermaid.min.js',
                codiconsUri: '/vendor/codicon.css',
                ...mdBrowserPickerParts(),
            }),
            init: { ...mdBrowserInit(MD_BROWSER_REMOTE_CAPABILITIES) },
        }),
        createSession: (host, ctx) => {
            let ref = 0;
            const remote = createRemoteMdBrowserSession(context, host, ctx.page.params, {
                windowId: ctx.page.windowId,
                ...(ctx.window?.quest ? { windowQuest: ctx.window.quest } : {}),
                ...(ctx.window?.workspace ? { windowName: ctx.window.workspace } : {}),
                ownWindowId: ctx.ownWindowId,
                deviceName: ctx.deviceName,
                act: (windowId, request) => ctx.act(ref, windowId, request as WindowRequest),
            });
            return {
                onMessage: (message, seq) => { ref = seq; return remote.onMessage(message); },
                dispose: () => remote.dispose(),
            };
        },
    }));
}

/** Where a remote page is and who it is for (the bridge's page context). */
export interface RemoteMdPage {
    /** The page's window (`all`: a machine-wide page). */
    windowId?: string;
    windowQuest?: string;
    windowName?: string;
    /** The master's own window. */
    ownWindowId?: string;
    deviceName?: string;
    /** Carry a window request to another window with a reply (the bridge's `act`). */
    act?(windowId: string, request: Record<string, unknown> & { type: string }): Promise<RemoteAskActOutcome>;
}

/** An MD Browser ask as a window publishes it (or this window holds it). */
function askViews(views: readonly InteractionView[]): MdAskView[] {
    return views.filter((v) => v.kind === 'mdBrowser' && !v.proxyOf) as MdAskView[];
}

/** The outcome the quest's Q&A trail holds for ask `requestId` (the click's journal), once written. */
function liveJournalOutcome(quest: string | undefined, requestId: string): string | undefined {
    const folder = quest ? WsPaths.ai('quests', quest) : undefined;
    if (!folder) { return undefined; }
    try {
        const answer = readQaTrail(folder).find((r) => r.id === questionBlockId(requestId))?.answer;
        return answer ? (answer.outcome || (answer.text ? `Answered: ${answer.text}` : undefined)) : undefined;
    } catch { return undefined; }
}

/** The documents of a review position: resolved with the level's inputs and outputs, and the run's variables in the master's quest. */
function reviewDocuments(quest: string, run: string, process: string, level: import('../utils/processDefinition').ProcessState): MdReviewDocument[] {
    const store = processStore();
    const def = store?.entry(process)?.definition ?? null;
    const root = WsPaths.wsRoot;
    if (!def || !root) { return []; }
    const own = quest === (WsPaths.getWorkspaceQuestId() ?? '');
    const values: Record<string, string> = {};
    const lookup: DocumentLookup = (name) => {
        const fromLevel = documentLookup(values, level)(name);
        if (fromLevel !== undefined || !own) { return fromLevel; }
        try {
            // eslint-disable-next-line @typescript-eslint/no-require-imports
            const vars = (require('../managers/chatVariablesStore.js') as typeof import('../managers/chatVariablesStore')).ChatVariablesStore.instance;
            return vars.customOf(run, name.replace(/^custom\./, '')) || undefined;
        } catch { return undefined; }
    };
    return documentLinks(positionDocuments(def, level), lookup, root, (abs) => fs.existsSync(abs))
        .map((d) => ({ label: d.label, path: d.absPath && !path.isAbsolute(d.path) ? d.path : '', exists: d.exists }));
}

/** The window's process store (loaded on first use: it pulls in the queue). */
function processStore(): import('../managers/processStateStore').ProcessStateStore | undefined {
    try {
        // eslint-disable-next-line @typescript-eslint/no-require-imports
        return (require('../managers/processStateStore.js') as typeof import('../managers/processStateStore')).ProcessStateStore.instance;
    } catch { return undefined; }
}

/** A remote page's session, started where its URL parameters say; `session` for the tests. */
export function createRemoteMdBrowserSession(
    context: vscode.ExtensionContext, host: PageHost, params: Readonly<Record<string, string>>, page: RemoteMdPage = {},
): { session: MdBrowserSession; ask: RemoteMdAsk; onMessage(message: Record<string, unknown>): Promise<void>; dispose(): void } {
    const start = mdBrowserRemoteStart(params);
    const ownWindowId = page.ownWindowId ?? windowRequestsOwnWindow() ?? '';
    const windowId = page.windowId && page.windowId !== REMOTE_ALL_WINDOWS ? page.windowId : undefined;
    let session: MdBrowserSession | undefined;
    const ask = new RemoteMdAsk({
        ownWindowId,
        deviceName: page.deviceName ?? (host.origin.kind === 'remote' ? host.origin.deviceName : 'a phone'),
        ownAsks: () => askViews(userInteractions.views()),
        windowAsks: (w) => askViews(readWindowInteractions(w)),
        otherAsks: () => listWindowInteractions().map((w) => ({ windowId: w.windowId, interactions: askViews(w.interactions) })),
        clickOwn: (requestId, buttonId, keepFile) => mdBrowserAskSlot.clickWithOutcome(requestId, buttonId, keepFile, { remote: page.deviceName ?? 'a phone' }),
        act: (w, request) => (page.act ? page.act(w, request) : Promise.resolve({ state: 'notTaken' as const, text: 'this page cannot reach other windows' })),
        takeDecisionHere: async (run, label) => processActions().takeProcessDecisionHere(run, label),
        finishReviewHere: async (run) => processActions().finishReviewRoundHere(context, run),
        journalOutcome: liveJournalOutcome,
        page: {
            showBar: (bar) => session?.showAskBar(bar as AskMdBar),
            clearBar: (requestId, note) => session?.clearAskBar(requestId, note),
            notify: (level, text) => host.notify(level, text),
        },
    });
    let filePath: string | undefined;
    let error: string | undefined;
    let generated: (() => { key: string; title: string; markdown: string } | undefined) | undefined;
    const guarded = (file: string): void => {
        const guard = mdBrowserFileGuard(file, remoteFileGuardRoots(), (f) => fs.realpathSync(f));
        if (guard.ok) { filePath = guard.path; } else { error = guard.error; }
    };
    if (start.ask) {
        // An MD Browser ask of any window: its document with its bar, followed while the page is open.
        const found = ask.open(start.ask);
        if (found) { guarded(found.file); } else { error = 'This ask is no longer open in any window: it was answered, timed out or cancelled.'; }
        if (found && !filePath) { error = `${error ?? ''} The ask's document cannot be shown here.`.trim(); }
    } else if (start.review) {
        // A run waiting at a review without an open ask: its page with Finish review round.
        const quest = page.windowQuest ?? WsPaths.getWorkspaceQuestId() ?? '';
        const runs = processStore()?.reviewWaitingRuns(quest) ?? [];
        const run = runs.find((r) => r.run === start.review);
        if (run) {
            ask.openReview(windowId ?? ownWindowId, run.run, run.position);
            const docs = reviewDocuments(quest, run.run, run.process, run.level);
            generated = () => ({ key: `review:${run.run}`, title: `Review — ${run.run}`, markdown: mdReviewPage(run.run, run.position, docs) });
        } else {
            error = `The run ${start.review} is not waiting at a review (any more).`;
        }
    } else if (start.file) {
        guarded(start.file);
    } else if (windowId) {
        // The window's Asks tab: a generated index of its open MD Browser asks and its runs waiting at a review.
        generated = () => {
            const asks = windowId === ownWindowId ? askViews(userInteractions.views()) : askViews(readWindowInteractions(windowId));
            const quest = page.windowQuest ?? (windowId === ownWindowId ? WsPaths.getWorkspaceQuestId() : undefined);
            const reviews = quest ? (processStore()?.reviewWaitingRuns(quest) ?? []) : [];
            return { key: `asks:${windowId}`, title: 'Asks', markdown: mdBrowserAsksIndex(windowId, page.windowName ?? quest ?? windowId, asks, reviews, Date.now()) };
        };
    } else {
        error = 'No document: open one from a link, or pick one in the menu.';
    }
    // A link's "Open in new MD Browser" (and a section history) opens in place: the remote page is one browser tab.
    session = new MdBrowserSession(context, host, {
        ...remoteSessionPorts((absPath, anchor) => session?.navigateTo(absPath, anchor)),
        askAnswer: (requestId, button, keepFile) => ask.click(requestId, button, keepFile),
        ...(generated ? { generated } : {}),
    }, {
        ...(filePath ? { filePath } : {}),
        ...(start.anchor ? { anchor: start.anchor } : {}),
        ...(error ? { error } : {}),
        liveMode: false,
        settings: normalizePanelSettings(context.globalState.get(MD_BROWSER_DEFAULTS_KEY)),
    });
    if (ask.shownBar) { session.showAskBar(ask.shownBar as AskMdBar); }
    const s = session;
    return { session: s, ask, onMessage: (message) => s.onMessage(message), dispose: () => { ask.dispose(); s.dispose(); } };
}

/**
 * Register the "@T: Open in MD Browser" command and the live variant.
 */
export function registerMarkdownBrowser(context: vscode.ExtensionContext): void {
    mdBrowserContext = context;
    registerMdBrowserRemote(context);
    // A document the spec / Markdown question tools wrote: every panel on it renders it again at once (vscimpb66b).
    const stopListening = onDocumentWritten((absPath) => { for (const panel of allPanels) { panel.refreshIfShowing(absPath); } });
    context.subscriptions.push({ dispose: stopListening });
    context.subscriptions.push(
        // Context-menu / palette: always opens a NEW browser window.
        vscode.commands.registerCommand('tomAi.openInMdBrowser', (uri?: vscode.Uri) => {
            try {
                let filePath: string | undefined;
                if (uri) {
                    filePath = uri.fsPath;
                } else {
                    filePath = vscode.window.activeTextEditor?.document.uri.fsPath;
                }
                if (!filePath || !filePath.endsWith('.md')) {
                    vscode.window.showWarningMessage('Please select a markdown (.md) file.');
                    return;
                }
                openMarkdownBrowser(context, filePath);
            } catch (err) {
                debugLog(`[MdBrowser] command error: ${err}`, 'ERROR', 'mdBrowser');
            }
        }),
        // Live variant — opens the panel with liveMode=true so the webview
        // auto-scrolls to the bottom on re-render (unless the user has
        // scrolled up). Intended for the chat panel's "Open Live Trail"
        // button; regular document viewing should use the non-live command.
        vscode.commands.registerCommand('tomAi.openInMdBrowserLive', (uri?: vscode.Uri) => {
            try {
                let filePath: string | undefined;
                if (uri) {
                    filePath = uri.fsPath;
                } else {
                    filePath = vscode.window.activeTextEditor?.document.uri.fsPath;
                }
                if (!filePath || !filePath.endsWith('.md')) {
                    vscode.window.showWarningMessage('Please select a markdown (.md) file.');
                    return;
                }
                openMarkdownBrowser(context, filePath, { liveMode: true });
            } catch (err) {
                debugLog(`[MdBrowser] command error: ${err}`, 'ERROR', 'mdBrowser');
            }
        }),
        // Restore MD Browser panels after a window reload. The webview persists
        // its current file path + live mode via setState (media/markdownBrowser/
        // main.js); we re-adopt the panel here and replay openMarkdownBrowser's
        // wiring so the same file (and, for live trails, the same singleton-map
        // entry + follow-tail behaviour) comes back instead of a blank tab.
        vscode.window.registerWebviewPanelSerializer(PANEL_VIEW_TYPE, {
            async deserializeWebviewPanel(panel: vscode.WebviewPanel, state: unknown): Promise<void> {
                // The tab was registered as dormant at activation; the panel
                // made below (or the disposal) takes its place.
                mdBrowserRegistry.dropDormant({ viewColumn: panel.viewColumn, label: panel.title });
                try {
                    const restoreState = (state || {}) as { filePath?: string; liveMode?: boolean };
                    const filePath = restoreState.filePath;
                    if (!filePath || !fs.existsSync(filePath)) {
                        // Nothing meaningful to restore (panel was empty or the
                        // file is gone) — drop the recreated tab rather than show
                        // a dead browser.
                        panel.dispose();
                        return;
                    }
                    const liveMode = restoreState.liveMode === true;
                    // The panel's own settings, from the record kept for its tab (else the reader's defaults).
                    const record = recordForTab(context.workspaceState.get<MdPanelRecord[]>(MD_BROWSER_RECORDS_KEY, []), { label: panel.title, viewColumn: panel.viewColumn });
                    const show = record?.settings ? { settings: record.settings } : undefined;
                    if (liveMode) {
                        const key = path.resolve(filePath);
                        const existing = livePanelInstances.get(key);
                        if (existing) {
                            // A live panel for this file already exists (e.g. the
                            // command re-opened it first) — don't create a second.
                            panel.dispose();
                            return;
                        }
                        const restored = new MdBrowserPanel(context, filePath, true, () => {
                            if (livePanelInstances.get(key) === restored) {
                                livePanelInstances.delete(key);
                            }
                        }, panel, show);
                        livePanelInstances.set(key, restored);
                    } else {
                        new MdBrowserPanel(context, filePath, false, () => { /* self-contained */ }, panel, show);
                    }
                } catch (err) {
                    debugLog(`[MdBrowser] deserialize error: ${err}`, 'ERROR', 'mdBrowser');
                    panel.dispose();
                }
            },
        }),
        // A closed tab leaves the dormant list; every tab change is remembered.
        vscode.window.tabGroups.onDidChangeTabs((e) => {
            for (const tab of e.closed) {
                if (tab.input instanceof vscode.TabInputWebview && tab.input.viewType.endsWith(PANEL_VIEW_TYPE)) {
                    mdBrowserRegistry.dropDormant({ viewColumn: tab.group.viewColumn, label: tab.label });
                }
            }
            scheduleRememberOpenPanels();
        }),
    );
    // The tabs VS Code restored after a reload: registered with their files
    // until they are shown (and revived by the serializer above).
    registerRestoredTabs(context);
}

// ============================================================================
// Utility / pure functions (no per-panel state)
// ============================================================================

function resolveFilePath(filePath: string): string | undefined {
    try {
        const wsRoot = WsPaths.wsRoot;
        if (!wsRoot) return undefined;

        if (path.isAbsolute(filePath)) {
            return filePath;
        }

        return path.join(wsRoot, filePath);
    } catch {
        return undefined;
    }
}

/**
 * fs-backed probe for {@link resolveWorkspaceDocsDir}. "hasMarkdown" is
 * recursive here because the Markdown Browser lists markdown recursively
 * (see {@link listMdFiles}), so the group's "has docs" test matches its listing.
 */
function workspaceDocsProbe(): { exists(dir: string): boolean; hasMarkdown(dir: string): boolean } {
    return {
        exists: (dir: string) => fs.existsSync(dir),
        hasMarkdown: (dir: string) => fs.existsSync(dir) && listMdFiles(dir).length > 0,
    };
}

function resolveGroupDir(group: string): string | undefined {
    const wsRoot = WsPaths.wsRoot;
    if (!wsRoot) return undefined;

    if (group === 'global') return WsPaths.guidelines();
    if (group.startsWith('level:')) {
        const [, levelName, index] = group.split(':');
        return WsPaths.guidelineLevels().find((l) => l.level === levelName)?.dirs[Number(index)];
    }
    if (group === 'roles') return WsPaths.ai('roles');
    if (group === 'quests') return WsPaths.ai('quests');
    if (group === 'copilot-instructions') return WsPaths.github();
    if (group.startsWith(AGENTS_MD_GROUP_PREFIX)) return agentsMdGroupDir(group, WsPaths.tomRoot, wsRoot);
    if (group === 'workspace') {
        return resolveWorkspaceDocsDir(wsRoot, workspaceDocsProbe()) ?? undefined;
    }
    if (group.startsWith('project:')) {
        return WsPaths.guidelines(group.substring('project:'.length));
    }
    if (group.startsWith('docproject:')) {
        return path.join(wsRoot, group.substring('docproject:'.length), 'doc');
    }
    if (group.startsWith('quest:')) {
        const questId = group.substring('quest:'.length);
        return WsPaths.ai(`quests/${questId}`) || path.join(wsRoot, '_ai', 'quests', questId);
    }
    return undefined;
}

function listMdFiles(dir: string, prefix = ''): string[] {
    try {
        const entries = fs.readdirSync(dir, { withFileTypes: true });
        const results: string[] = [];
        for (const entry of entries) {
            const relPath = prefix ? prefix + '/' + entry.name : entry.name;
            if (entry.isDirectory()) {
                results.push(...listMdFiles(path.join(dir, entry.name), relPath));
            } else if (entry.name.endsWith('.md')) {
                results.push(relPath);
            }
        }
        return results.sort();
    } catch {
        return [];
    }
}

/** Detect workspace projects by looking for pubspec.yaml or package.json files. */
function detectProjects(wsRoot: string): Array<{ name: string; relPath: string }> {
    try {
        const results: Array<{ name: string; relPath: string }> = [];
        const seen = new Set<string>();

        const scanDir = (dir: string, depth: number): void => {
            if (depth > 4) return;
            try {
                const entries = fs.readdirSync(dir, { withFileTypes: true });
                for (const entry of entries) {
                    if (!entry.isDirectory()) continue;
                    if (entry.name.startsWith('.') || entry.name === 'node_modules' || entry.name === 'build') continue;
                    const subDir = path.join(dir, entry.name);
                    const relPath = path.relative(wsRoot, subDir);
                    if (seen.has(relPath)) continue;

                    const hasPubspec = fs.existsSync(path.join(subDir, 'pubspec.yaml'));
                    const hasPackageJson = fs.existsSync(path.join(subDir, 'package.json'));
                    if (hasPubspec || hasPackageJson) {
                        seen.add(relPath);
                        results.push({ name: entry.name, relPath });
                    }
                    scanDir(subDir, depth + 1);
                }
            } catch { /* ignore permission errors */ }
        };

        scanDir(wsRoot, 0);
        return results.sort((a, b) => a.name.localeCompare(b.name));
    } catch {
        return [];
    }
}

// ============================================================================
// Links
// ============================================================================

/** Where a followed link goes: the panel showing the document decides. */
export interface MdLinkTarget {
    /** An anchor in the shown document; `byId` when it is a section id the document carries (revealed by id). */
    scrollToAnchor(anchor: string, byId?: boolean): void;
    /** A Markdown file (at an anchor); `newPanel` when the link asked for a panel of its own. */
    openMarkdown(filePath: string, anchor?: string, newPanel?: boolean): void;
    /**
     * The page host of the page the link is in. On a remote page the file search's picker and notices go through it,
     * and what opens in VS Code (a code file, a URL, a todo or quest command) answers "only at the desk".
     */
    host?: PageHost;
}

/**
 * Follow a link of a rendered document (`currentFilePath`): resolved by
 * utils/linkResolver.ts, Markdown targets through `target`, everything else
 * (files at a line, URLs, todo / quest / test links) opened here. A file that
 * is not where the link says is looked for by its name (searchLinkedFile:
 * the document's folder, the quest folder, the workspace's and the root's
 * guidelines, the workspace), a picker choosing when several are found. The
 * MD Browser and the quest notes panel's View tab share it.
 */
export async function followMdLink(href: string, currentFilePath: string, target: MdLinkTarget, newPanel = false): Promise<void> {
    const context: LinkContext = { currentFilePath, workspaceRoot: WsPaths.wsRoot };
    const resolved = resolveLink(href, context);
    if (MD_BROWSER_DEBUG) {
        debugLog(`[MdBrowser] resolveLink href=${href} => type=${resolved.type} action=${resolved.action}`, 'INFO', 'mdBrowser');
    }
    if (resolved.action === 'error' && resolved.notFound) {
        // Not where the link says: look for the file by its name.
        const found = await searchLinkedFile(resolved.notFound.path, currentFilePath, remoteHostOf(target));
        if (found === 'cancelled') { return; }
        if (found) {
            followResolvedLink(resolveFoundFile(found, resolved.notFound.anchor), target, newPanel);
            return;
        }
    }
    followResolvedLink(resolved, target, newPanel);
}

/** The search scopes of a link in `currentFilePath`, from this window's layout and quest. */
export function mdLinkSearchScopes(currentFilePath: string): LinkSearchScope[] {
    const wsRoot = WsPaths.wsRoot;
    const quest = WsPaths.getWorkspaceQuestId();
    const levels = WsPaths.guidelineLevels();
    // A standalone workspace's one level is named 'root' but is the workspace's own.
    const standalone = !WsPaths.tomRoot || !wsRoot || samePath(WsPaths.tomRoot, wsRoot);
    const dirsOf = (level: string): string[] => levels.filter((l) => l.level === level).flatMap((l) => l.dirs);
    return linkSearchScopes({
        currentFilePath: currentFilePath || undefined,
        questDir: quest && quest !== 'default' ? WsPaths.ai('quests', quest) : undefined,
        workspaceGuidelineDirs: standalone ? [...dirsOf('workspace'), ...dirsOf('root')] : dirsOf('workspace'),
        rootGuidelineDirs: standalone ? [] : dirsOf('root'),
        workspaceRoot: wsRoot,
    });
}

/** A found file as the picker shows its folder: relative to the workspace folder, else the root. */
function displayDir(file: string): string {
    const dir = path.dirname(file);
    for (const base of [WsPaths.wsRoot, WsPaths.tomRoot]) {
        if (!base) { continue; }
        const rel = path.relative(base, dir);
        if (!rel.startsWith('..') && !path.isAbsolute(rel)) { return rel || '.'; }
    }
    return dir;
}

/**
 * Look for the file a link names (`linkPath`, not where it says) by its name
 * (utils/linkFileSearch.ts): the found file, the one the user picked when the
 * first scope with a match has several, 'cancelled' when the picker was
 * dismissed, undefined when none was found (the caller warns).
 */
async function searchLinkedFile(linkPath: string, currentFilePath: string, remote?: PageHost): Promise<string | 'cancelled' | undefined> {
    const { name } = linkSearchName(linkPath);
    if (!name) { return undefined; }
    const status = remote
        ? (remote.notify('status', `Looking for ${name} in the workspace…`), { dispose: () => undefined })
        : vscode.window.setStatusBarMessage(`$(search) Looking for ${name} in the workspace…`);
    let result;
    try {
        result = await findLinkedFile(linkPath, mdLinkSearchScopes(currentFilePath));
    } finally {
        status.dispose();
    }
    if (MD_BROWSER_DEBUG) {
        debugLog(`[MdBrowser] link search ${linkPath} => ${result.files.length} in ${result.scope?.kind ?? 'none'}${result.incomplete ? ' (incomplete)' : ''}`, 'INFO', 'mdBrowser');
    }
    if (result.files.length === 0 || !result.scope) {
        if (result.incomplete) {
            const text = `File not found: ${linkPath} — the search of the workspace stopped before it was through.`;
            if (remote) { remote.notify('warning', text); } else { void vscode.window.showWarningMessage(text); }
            return 'cancelled';
        }
        return undefined;
    }
    if (result.files.length === 1) { return result.files[0]; }
    if (remote) {
        const row = await remote.pick({
            title: `${linkPath} is not at the linked path`,
            placeholder: `${result.files.length} files named ${name} ${LINK_SEARCH_SCOPE_LABEL[result.scope.kind]} — pick the one to open`,
            matchOnDescription: true,
            items: result.files.map((file) => ({ label: path.basename(file), description: displayDir(file), value: file })),
        });
        return row?.value ?? 'cancelled';
    }
    const picked = await vscode.window.showQuickPick(
        result.files.map((file) => ({ label: path.basename(file), description: displayDir(file), file })),
        {
            title: `${linkPath} is not at the linked path`,
            placeHolder: `${result.files.length} files named ${name} ${LINK_SEARCH_SCOPE_LABEL[result.scope.kind]} — pick the one to open`,
            matchOnDescription: true,
        },
    );
    return picked ? picked.file : 'cancelled';
}

/** The link's page host when the page is on a remote device. */
function remoteHostOf(target: MdLinkTarget): PageHost | undefined {
    return target.host?.origin.kind === 'remote' ? target.host : undefined;
}

/** What a link opens on a remote page: in the page (an anchor, a Markdown file), else "only at the desk" (said here). */
function followResolvedLinkRemotely(resolved: ResolvedLink, target: MdLinkTarget, remote: PageHost): void {
    switch (resolved.action) {
        case 'scroll-to-anchor':
        case 'navigate-md':
        case 'navigate-md-anchor':
            followResolvedLink(resolved, { ...target, host: undefined }, false);
            return;
        case 'run-command':
            if (resolved.type === 'quest' && resolved.filePath) { target.openMarkdown(resolved.filePath); return; }
            break;
        case 'error':
            remote.notify('warning', resolved.error || 'Link could not be resolved');
            return;
        default:
            break;
    }
    remote.notify('warning', `This link opens ${ONLY_AT_DESK}.`);
}

function followResolvedLink(resolved: ResolvedLink, target: MdLinkTarget, newPanel: boolean): void {
    const remote = remoteHostOf(target);
    if (remote) { followResolvedLinkRemotely(resolved, target, remote); return; }
    switch (resolved.action) {
        case 'scroll-to-anchor':
            if (resolved.anchor) { target.scrollToAnchor(resolved.anchor, resolved.anchorById === true); }
            break;
        case 'navigate-md':
        case 'navigate-md-anchor':
            if (resolved.filePath) {
                target.openMarkdown(resolved.filePath, resolved.action === 'navigate-md-anchor' ? resolved.anchor : undefined, newPanel);
            }
            break;
        case 'open-in-editor':
            if (resolved.filePath) {
                void vscode.window.showTextDocument(vscode.Uri.file(resolved.filePath), { viewColumn: vscode.ViewColumn.Beside });
            }
            break;
        case 'open-in-editor-line':
            if (resolved.filePath) {
                const lineNumber = resolved.lineNumber || 1;
                void vscode.window.showTextDocument(vscode.Uri.file(resolved.filePath), {
                    viewColumn: vscode.ViewColumn.Beside,
                    selection: new vscode.Range(lineNumber - 1, 0, lineNumber - 1, 0),
                });
            }
            break;
        case 'open-external':
            if (resolved.identifier) { void vscode.env.openExternal(vscode.Uri.parse(resolved.identifier)); }
            break;
        case 'run-command':
            followSpecialLink(resolved, target);
            break;
        case 'error':
            void vscode.window.showWarningMessage(resolved.error || 'Link could not be resolved');
            break;
    }
}

function followSpecialLink(resolved: ResolvedLink, target: MdLinkTarget): void {
    switch (resolved.type) {
        case 'issue':
            vscode.window.showInformationMessage(`Issue link: ${resolved.identifier}`);
            break;

        case 'todo':
            if (resolved.identifier) {
                const parts = resolved.identifier.split('/');
                if (parts.length >= 2) {
                    const questId = parts[0];
                    const todoId = parts.slice(1).join('/');
                    vscode.commands.executeCommand('tomAi.showTodo', questId, todoId);
                }
            }
            break;

        case 'trail':
            if (resolved.identifier) {
                vscode.window.showInformationMessage(`Trail link: ${resolved.identifier}`);
            }
            break;

        case 'quest':
            // Navigate to quest overview within this panel
            if (resolved.filePath) {
                target.openMarkdown(resolved.filePath);
            } else if (resolved.identifier) {
                vscode.commands.executeCommand('tomAi.showQuest', resolved.identifier);
            }
            break;

        case 'test':
            if (resolved.identifier) {
                const [filePath, testName] = resolved.identifier.split('::');
                if (testName) {
                    vscode.window.showInformationMessage(`Test link: ${filePath} :: ${testName}`);
                } else {
                    const wsRoot = WsPaths.wsRoot;
                    if (wsRoot) {
                        const fullPath = path.join(wsRoot, filePath);
                        if (fs.existsSync(fullPath)) {
                            vscode.window.showTextDocument(vscode.Uri.file(fullPath), { viewColumn: vscode.ViewColumn.Beside });
                        }
                    }
                }
            }
            break;

        default:
            if (resolved.identifier) {
                vscode.window.showInformationMessage(`Special link: ${resolved.type}:${resolved.identifier}`);
            }
    }
}

// ============================================================================
// HTML generation
// ============================================================================

/** The document picker's markup, styles and script, as every host of the page shows it. */
function mdBrowserPickerParts(): { pickerHtml: string; pickerCss: string; pickerScript: string } {
    return {
        pickerHtml: getDocumentPickerHtml({
            idPrefix: PICKER_PREFIX,
            allowOtherFile: true,
            showGroupSelector: true,
            groupLabel: 'Type:',
            fileLabel: 'File:',
        }),
        pickerCss: getDocumentPickerCss(),
        pickerScript: getDocumentPickerScript({
            idPrefix: PICKER_PREFIX,
            allowOtherFile: true,
            showGroupSelector: true,
        }),
    };
}

function buildHtml(webview: vscode.Webview, context: vscode.ExtensionContext): string {
    const markedUri = webview.asWebviewUri(
        vscode.Uri.joinPath(context.extensionUri, 'node_modules', 'marked', 'lib', 'marked.umd.js'),
    );
    const mermaidUri = webview.asWebviewUri(
        vscode.Uri.joinPath(context.extensionUri, 'node_modules', 'mermaid', 'dist', 'mermaid.min.js'),
    );
    const codiconsUri = webview.asWebviewUri(
        vscode.Uri.joinPath(context.extensionUri, 'node_modules', '@vscode', 'codicons', 'dist', 'codicon.css'),
    );

    const { pickerHtml, pickerCss, pickerScript } = mdBrowserPickerParts();

    // The page names nothing of VS Code: this host supplies every location and the
    // picker's pieces, and the webview loader's renderer fills the placeholders it
    // owns (cspSource, baseUri, sharedUri) — utils/mdBrowserPage.ts.
    const mediaUrl = (dir: string): string => webview
        .asWebviewUri(vscode.Uri.joinPath(context.extensionUri, 'media', dir))
        .toString()
        .replace(/\/$/, '');

    return renderMdBrowserPage(readMediaText('markdownBrowser', 'index.html'), {
        cspSource: webview.cspSource,
        nonce: generateNonce(),
        baseUri: mediaUrl('markdownBrowser'),
        sharedUri: mediaUrl('shared'),
        codiconsUri: codiconsUri.toString(),
        markedUri: markedUri.toString(),
        mermaidUri: mermaidUri.toString(),
        pickerHtml,
        pickerCss,
        pickerScript,
        // The protocol's first-paint data: this host's version, and every capability (it answers them all).
        init: { ...mdBrowserInit() },
    });
}
