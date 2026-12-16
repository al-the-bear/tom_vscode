/**
 * @TOM MANAGEMENT › WORKSPACES (`tomAi.workspaces`, wsview1): the workspaces of the Tom root's `repos.yaml` (version
 * 2, `kind: workspace`) on this machine, through the root's skill `tom_workspaces` (utils/workspacesView.ts).
 *
 * - **The list:** `tom_workspaces --list --json` — each workspace under its parent (nested ones indented), present or
 *   absent, its branch (and the one checked out when it differs), clean / uncommitted, ahead / behind, and how many
 *   of its repositories are cloned here. Read when the view shows, on Refresh, and when a terminal it started closes.
 * - **Add to this machine** (an absent workspace): `--add <path>` in a terminal, started by the click.
 * - **Register new workspace…**: asks the path (relative to the root), the URL and a description, then runs
 *   `--register` in a terminal (the skill checks it against the schema and commits it by path; not pushed).
 * - **Remove from this machine…** (a present workspace): a modal warning naming the folder and every clone in it, that
 *   it deletes them from this machine and that everything must be pushed; only the workspace's name typed confirms.
 *   Then `--remove <path>` runs in a terminal, so the skill's own checks and its typed confirmation apply as well.
 *
 * Nothing here runs on its own: every terminal is the user's click. Assets: `media/workspaces/`.
 */

import { execFile } from 'child_process';
import * as fs from 'fs';
import * as path from 'path';
import * as vscode from 'vscode';

import { reportException } from './handler_shared.js';
import { registerGatedWebviewViewProvider } from './webviewViewGate';
import { loadWebviewHtml } from '../utils/webviewLoader';
import { getLayout } from '../utils/workspaceLayout';
import {
    clonesIn, parseWorkspacesList, registerPathProblem, registerUrlProblem, removeConfirmed, removeWarning, tomWorkspacesScript,
    workspaceRows, workspacesArgs, workspacesCommandLine, workspacesTerminalName,
    type WorkspaceRow, type WorkspacesCommand,
} from '../utils/workspacesView';

export const WORKSPACES_VIEW_ID = 'tomAi.workspaces';
export const WORKSPACES_COMMAND = 'tomAi.showWorkspaces';

/** What the view needs from the window; the tests stand in. */
export interface WorkspacesDeps {
    /** The Tom root (absolute); undefined without a layout. */
    root(): string | undefined;
    /** Run the skill with `args` from the root; its stdout, or why it failed. */
    runSkill(root: string, args: string[]): Promise<{ ok: true; stdout: string } | { ok: false; error: string }>;
    /** Start `line` in a new terminal named `name` in `cwd`: the user's own run. */
    runInTerminal(name: string, line: string, cwd: string): void;
    /** The clones in a folder (absolute), root-relative. */
    clonesIn(folder: string, root: string): string[];
}

/** How the flows ask; the live one is VS Code's input box and modal, the tests answer from a script. */
export interface WorkspacesDialog {
    input(o: { title: string; prompt: string; value?: string; validate?: (value: string) => string | undefined }): Promise<string | undefined>;
    /** A modal warning with one button; true when it was clicked. */
    warn(message: string, detail: string, button: string): Promise<boolean>;
}

export const liveWorkspacesDialog: WorkspacesDialog = {
    input: (o) => Promise.resolve(vscode.window.showInputBox({
        title: o.title, prompt: o.prompt, value: o.value, ignoreFocusOut: true,
        validateInput: o.validate ? (v) => o.validate!(v.trim()) ?? null : undefined,
    })).then((v) => (v === undefined ? undefined : v.trim())),
    warn: async (message, detail, button) => (await vscode.window.showWarningMessage(message, { modal: true, detail }, button)) === button,
};

export const liveWorkspacesDeps: WorkspacesDeps = {
    root: () => getLayout()?.root,
    runSkill: (root, args) => new Promise((resolve) => {
        const script = tomWorkspacesScript(root);
        if (!fs.existsSync(script)) { resolve({ ok: false, error: `The skill tom_workspaces is not installed at this root (${script}).` }); return; }
        execFile('bash', [script, ...args], { cwd: root, timeout: 120_000, maxBuffer: 8 * 1024 * 1024 }, (err, stdout, stderr) => {
            if (err) { resolve({ ok: false, error: `tom_workspaces ${args.join(' ')} failed: ${(String(stderr).trim() || err.message).split('\n').slice(-5).join(' ')}` }); return; }
            resolve({ ok: true, stdout: String(stdout) });
        });
    }),
    runInTerminal: (name, line, cwd) => {
        const terminal = vscode.window.createTerminal({ name, cwd, ...(process.platform === 'win32' ? { shellPath: 'bash.exe' } : {}) });
        terminal.show();
        terminal.sendText(line);
    },
    clonesIn: (folder, root) => clonesIn(folder, root),
};

/** What the webview shows. */
export interface WorkspacesState {
    root?: string;
    rows: WorkspaceRow[];
    /** Why there is no list (no root, no skill, the skill failed). */
    unavailable?: string;
    message?: string;
    error?: string;
}

/** The view's state: the skill's list in tree order. */
export async function workspacesState(deps: WorkspacesDeps, message?: string, error?: string): Promise<WorkspacesState> {
    const root = deps.root();
    const extra = { ...(message ? { message } : {}), ...(error ? { error } : {}) };
    if (!root) { return { rows: [], unavailable: 'This window has no Tom root (no layout).', ...extra }; }
    const r = await deps.runSkill(root, workspacesArgs({ kind: 'list' }));
    if (!r.ok) { return { root, rows: [], unavailable: r.error, ...extra }; }
    const list = parseWorkspacesList(r.stdout);
    if (!list.ok) { return { root, rows: [], unavailable: list.error, ...extra }; }
    return { root, rows: workspaceRows(list.workspaces), ...extra };
}

/** A flow's outcome: a line for the view. */
export interface WorkspacesFlowResult { message?: string; error?: string }

function start(deps: WorkspacesDeps, root: string, c: WorkspacesCommand): void {
    deps.runInTerminal(workspacesTerminalName(c), workspacesCommandLine(root, c), root);
}

/** Add to this machine: `--add <path>` in a terminal. */
export function addFlow(deps: WorkspacesDeps, root: string, row: WorkspaceRow): WorkspacesFlowResult {
    if (row.present) { return { error: `${row.path} is on this machine already.` }; }
    if (row.parentAbsent) { return { error: `${row.path} lies in a workspace that is not on this machine: add that one first.` }; }
    start(deps, root, { kind: 'add', workspace: row.path });
    return { message: `Adding ${row.path} in a terminal (tom_workspaces --add); the list refreshes when the terminal closes.` };
}

/** Register new workspace…: path, URL, description; then `--register` in a terminal. */
export async function registerFlow(deps: WorkspacesDeps, dialog: WorkspacesDialog, root: string, rows: readonly WorkspaceRow[]): Promise<WorkspacesFlowResult> {
    const listed = rows.map((r) => r.path);
    const p = await dialog.input({ title: 'Register new workspace (1/3)', prompt: 'Its folder, relative to the Tom root (e.g. inhouse/my_workspace)', validate: (v) => registerPathProblem(v, listed) });
    if (!p) { return {}; }
    const folder = p.replace(/\\/g, '/').replace(/\/+$/, '');
    const url = await dialog.input({ title: `Register ${folder} (2/3)`, prompt: 'Its repository URL (git@host:owner/repo.git or https://…)', validate: registerUrlProblem });
    if (!url) { return {}; }
    const description = await dialog.input({ title: `Register ${folder} (3/3)`, prompt: 'One line: what the workspace holds (optional)' });
    if (description === undefined) { return {}; }
    start(deps, root, { kind: 'register', path: folder, url, ...(description ? { description } : {}) });
    return { message: `Registering ${folder} in a terminal (tom_workspaces --register; committed by path, not pushed). Add to this machine clones it.` };
}

/**
 * Remove from this machine…: the modal warning (the folder, every clone in it, deleted from this machine, everything
 * pushed), then the workspace's name typed; only then `--remove <path>` in a terminal, where the skill checks and asks
 * again. Anything else cancels.
 */
export async function removeFlow(deps: WorkspacesDeps, dialog: WorkspacesDialog, root: string, row: WorkspaceRow): Promise<WorkspacesFlowResult> {
    if (!row.present) { return { error: `${row.path} is not on this machine.` }; }
    const folder = path.join(root, ...row.path.split('/'));
    const clones = deps.clonesIn(folder, root);
    const warning = removeWarning(row, folder, clones);
    if (!(await dialog.warn(warning.message, warning.detail, 'Continue…'))) { return { message: 'Remove cancelled.' }; }
    const typed = await dialog.input({ title: `Remove ${row.name} from this machine`, prompt: `Type the workspace name, ${row.name}, to delete its folder and its ${clones.length} clone(s); anything else cancels` });
    if (!removeConfirmed(typed, row.name)) { return { message: `Remove cancelled: the name typed was not ${row.name}.` }; }
    start(deps, root, { kind: 'remove', workspace: row.path });
    return { message: `Removing ${row.path} in a terminal (tom_workspaces --remove): it checks every clone and asks for the name once more.` };
}

class WorkspacesViewProvider implements vscode.WebviewViewProvider {
    private view?: vscode.WebviewView;
    private last?: WorkspacesState;
    private disposables: vscode.Disposable[] = [];

    constructor(private readonly extensionUri: vscode.Uri, private readonly deps: WorkspacesDeps, private readonly dialog: WorkspacesDialog) {}

    resolveWebviewView(view: vscode.WebviewView): void {
        this.view = view;
        view.webview.options = {
            enableScripts: true,
            localResourceRoots: [
                vscode.Uri.joinPath(this.extensionUri, 'media'),
                vscode.Uri.joinPath(this.extensionUri, 'node_modules', '@vscode', 'codicons', 'dist'),
            ],
        };
        const codiconsUri = view.webview.asWebviewUri(vscode.Uri.joinPath(this.extensionUri, 'node_modules', '@vscode', 'codicons', 'dist', 'codicon.css'));
        view.webview.html = loadWebviewHtml(view.webview, 'workspaces', { init: { codiconsUri: codiconsUri.toString() } });
        view.webview.onDidReceiveMessage((msg) => { void this.onMessage(msg); });
        // A terminal this view started has closed: what it did shows in the list.
        this.disposables.push(vscode.window.onDidCloseTerminal((t) => { if (t.name.startsWith('tom_workspaces ')) { void this.post(); } }));
        view.onDidChangeVisibility(() => { if (view.visible) { void this.post(); } });
        view.onDidDispose(() => {
            this.view = undefined;
            this.disposables.forEach((d) => d.dispose());
            this.disposables = [];
        });
    }

    async post(message?: string, error?: string): Promise<void> {
        if (!this.view?.visible) { return; }
        try {
            void this.view.webview.postMessage({ type: 'loading' });
            this.last = await workspacesState(this.deps, message, error);
            void this.view.webview.postMessage({ type: 'state', state: this.last });
        } catch (e) {
            reportException('workspacesView.post', e);
        }
    }

    private async onMessage(msg: { type?: string; path?: unknown }): Promise<void> {
        try {
            if (msg.type === 'ready' || msg.type === 'refresh') { await this.post(); return; }
            const root = this.deps.root();
            if (!root) { await this.post(undefined, 'This window has no Tom root.'); return; }
            const rows = this.last?.rows ?? (await workspacesState(this.deps)).rows;
            if (msg.type === 'register') { const r = await registerFlow(this.deps, this.dialog, root, rows); await this.post(r.message, r.error); return; }
            const row = rows.find((w) => w.path === msg.path);
            if (!row) { await this.post(undefined, `${String(msg.path)} is no workspace of this root.`); return; }
            if (msg.type === 'add') { const r = addFlow(this.deps, root, row); await this.post(r.message, r.error); return; }
            if (msg.type === 'remove') { const r = await removeFlow(this.deps, this.dialog, root, row); await this.post(r.message, r.error); return; }
            if (msg.type === 'reveal' && row.present) {
                await vscode.commands.executeCommand('revealInExplorer', vscode.Uri.file(path.join(root, ...row.path.split('/'))));
            }
        } catch (e) {
            reportException('workspacesView.onMessage', e, { type: msg?.type });
        }
    }
}

/** Register WORKSPACES in @TOM MANAGEMENT and the command that opens it. */
export function registerWorkspacesView(context: vscode.ExtensionContext, deps: WorkspacesDeps = liveWorkspacesDeps, dialog: WorkspacesDialog = liveWorkspacesDialog): void {
    const provider = new WorkspacesViewProvider(context.extensionUri, deps, dialog);
    context.subscriptions.push(
        registerGatedWebviewViewProvider(WORKSPACES_VIEW_ID, provider, { webviewOptions: { retainContextWhenHidden: true } }),
        vscode.commands.registerCommand(WORKSPACES_COMMAND, async () => {
            await vscode.commands.executeCommand(`${WORKSPACES_VIEW_ID}.focus`);
            await provider.post();
        }),
    );
}
