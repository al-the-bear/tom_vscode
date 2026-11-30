/**
 * @TOM INFO › QUEST MANAGEMENT (`tomAi.questManagement`): the quests of this
 * `_ai` (`_ai/quests.yaml`, utils/questRegistry.ts) and the ones this
 * workspace picks (`_ai/workspaces/<workspace>.yaml`).
 *
 * - **The list:** every quest of `quests.yaml` (without the file: every quest
 *   folder, marked unregistered) with its pick, type, repository, branch and
 *   state here; a checkbox per row and *select all*, as the todo panels.
 * - **The details** of the quest clicked: its setup, its state, the entries at
 *   the top of its folder.
 * - **Pick / Unpick** the selected quests; **All quests** removes the
 *   workspace's list (it then has every quest); open `quests.yaml` or the
 *   pick file.
 * - **Check and fix** (C-1): the findings of `checkQuests`, each with its
 *   fixes (none of them runs git).
 *
 * The view refreshes when `quests.yaml`, `.gitignore`, a workspace file or a
 * quest folder changes, and on Refresh. The command `tomAi.showQuestManagement`
 * opens it (the former AI Workspace Quests editor merged into it).
 * Assets: `media/questManagement/`.
 */

import * as path from 'path';
import * as vscode from 'vscode';

import { reportException } from './handler_shared.js';
import { registerGatedWebviewViewProvider } from './webviewViewGate';
import { questShortDescription, windowAiWorkspaceName } from '../services/aiWorkspaceLive';
import { defaultGitRunner, type GitRunner } from '../utils/aiMergeDriverSetup';
import {
    QUEST_FIX_LABELS, applyQuestFix, checkQuests, pickAllQuests, questBranch, questFolder, questFolderIds, questRepoUrl,
    questState, questTopLevelEntries, readQuestPicks, readQuestRegistry, setQuestsPicked,
    type QuestEntry, type QuestFinding, type QuestFix, type QuestState, type QuestType,
} from '../utils/questRegistry';
import { loadWebviewHtml } from '../utils/webviewLoader';
import { layoutWorkspaceFolder } from '../utils/workspaceLayout';
import { WsPaths } from '../utils/workspacePaths';

export const QUEST_MANAGEMENT_VIEW_ID = 'tomAi.questManagement';
export const QUEST_MANAGEMENT_COMMAND = 'tomAi.showQuestManagement';

/** What the view reads and writes (a test stands in). */
export interface QuestManagementDeps {
    aiRoot(): string | undefined;
    workspace(): string | undefined;
    /** For workspace-relative paths. */
    workspaceRoot(): string | undefined;
    shortDescription(quest: string): string | undefined;
    git: GitRunner;
}

export const liveQuestManagementDeps: QuestManagementDeps = {
    aiRoot: () => WsPaths.aiRoot,
    workspace: () => windowAiWorkspaceName(),
    workspaceRoot: () => layoutWorkspaceFolder(),
    shortDescription: (q) => questShortDescription(q),
    git: defaultGitRunner,
};

export interface QuestRow {
    id: string;
    type: QuestType;
    /** In `quests.yaml` (false: a folder listed while there is no `quests.yaml`). */
    registered: boolean;
    picked: boolean;
    url?: string;
    branch?: string;
    repo?: string;
    state: QuestState;
    shortDescription?: string;
}

export interface QuestFindingRow extends QuestFinding {
    fixLabels: Array<{ fix: QuestFix; label: string }>;
}

export interface QuestManagementState {
    available: boolean;
    /** Why the view has nothing to show. */
    reason?: string;
    workspace?: string;
    /** `quests.yaml`, workspace-relative. */
    registryFile?: string;
    registryExists?: boolean;
    /** The pick file, workspace-relative. */
    pickFile?: string;
    /** The workspace keeps a list (else it has every quest). */
    listed?: boolean;
    quests: QuestRow[];
    findings: QuestFindingRow[];
    message?: string;
    error?: string;
}

export interface QuestDetails {
    id: string;
    folder: string;
    registered: boolean;
    entry?: QuestEntry;
    url?: string;
    branch?: string;
    state: QuestState;
    files: string[];
    shortDescription?: string;
}

function relTo(root: string | undefined, file: string): string {
    return root ? path.relative(root, file).split(path.sep).join('/') : file;
}

/** The ids the workspace can pick: the registry's, else every quest folder. */
function allQuestIds(aiRoot: string): string[] {
    const read = readQuestRegistry(aiRoot);
    return read.exists ? read.registry.quests.map((q) => q.id) : questFolderIds(aiRoot);
}

/** What the view shows now. */
export function questManagementState(d: QuestManagementDeps, message?: string, error?: string): QuestManagementState {
    const aiRoot = d.aiRoot();
    const workspace = d.workspace();
    if (!aiRoot) { return { available: false, reason: 'This window has no _ai folder.', quests: [], findings: [] }; }
    const root = d.workspaceRoot();
    const read = readQuestRegistry(aiRoot);
    const entries: Array<{ entry: QuestEntry; registered: boolean }> = read.exists
        ? read.registry.quests.map((entry) => ({ entry, registered: true }))
        : questFolderIds(aiRoot).map((id) => ({ entry: { id, type: 'folder' as const }, registered: false }));
    const picks = workspace ? readQuestPicks(aiRoot, workspace, entries.map((e) => e.entry.id)) : undefined;
    const picked = new Set(picks?.picked ?? entries.map((e) => e.entry.id));
    const quests = [...entries].sort((a, b) => a.entry.id.localeCompare(b.entry.id)).map(({ entry, registered }): QuestRow => {
        const url = questRepoUrl(entry, read.registry);
        const branch = questBranch(entry);
        const shortDescription = d.shortDescription(entry.id);
        return {
            id: entry.id, type: entry.type, registered, picked: picked.has(entry.id),
            ...(url ? { url } : {}), ...(branch ? { branch } : {}), ...(entry.repo ? { repo: entry.repo } : {}),
            state: questState(aiRoot, entry, d.git),
            ...(shortDescription ? { shortDescription } : {}),
        };
    });
    const findings = checkQuests(aiRoot, workspace).map((f): QuestFindingRow => ({ ...f, fixLabels: f.fixes.map((fix) => ({ fix, label: QUEST_FIX_LABELS[fix] })) }));
    return {
        available: true,
        ...(workspace ? { workspace } : {}),
        registryFile: relTo(root, read.file),
        registryExists: read.exists,
        ...(picks ? { pickFile: relTo(root, picks.file), listed: picks.listed } : {}),
        quests,
        findings,
        ...(message ? { message } : {}),
        ...(error || picks?.error ? { error: error ?? `The pick file does not read: ${picks?.error}` } : {}),
    };
}

/** The details of one quest; undefined when it is neither registered nor a folder. */
export function questDetails(d: QuestManagementDeps, id: string): QuestDetails | undefined {
    const aiRoot = d.aiRoot();
    if (!aiRoot) { return undefined; }
    const read = readQuestRegistry(aiRoot);
    const entry = read.registry.quests.find((q) => q.id === id);
    if (!entry && !questFolderIds(aiRoot).includes(id)) { return undefined; }
    const effective: QuestEntry = entry ?? { id, type: 'folder' };
    const url = questRepoUrl(effective, read.registry);
    const branch = questBranch(effective);
    const shortDescription = d.shortDescription(id);
    return {
        id, folder: relTo(d.workspaceRoot(), questFolder(aiRoot, id)), registered: !!entry,
        ...(entry ? { entry } : {}), ...(url ? { url } : {}), ...(branch ? { branch } : {}),
        state: questState(aiRoot, effective, d.git),
        files: questTopLevelEntries(aiRoot, id),
        ...(shortDescription ? { shortDescription } : {}),
    };
}

/** A message of the view that changes something. */
export type QuestManagementAction =
    | { type: 'pick'; ids: string[] }
    | { type: 'unpick'; ids: string[] }
    | { type: 'allQuests' }
    | { type: 'fix'; kind: string; quest?: string; fix: QuestFix };

/** Apply an action; answers the message to show, or the error. */
export function questManagementAction(d: QuestManagementDeps, action: QuestManagementAction): { message?: string; error?: string } {
    const aiRoot = d.aiRoot();
    const workspace = d.workspace();
    if (!aiRoot) { return { error: 'This window has no _ai folder.' }; }
    try {
        switch (action.type) {
            case 'pick':
            case 'unpick': {
                if (!workspace) { return { error: 'This window has no workspace folder: nothing to pick for.' }; }
                const all = allQuestIds(aiRoot);
                const ids = action.ids.filter((id) => all.includes(id));
                if (!ids.length) { return { error: 'Select the quests first.' }; }
                const list = setQuestsPicked(aiRoot, workspace, all, ids, action.type === 'pick');
                return { message: `${action.type === 'pick' ? 'Picked' : 'Unpicked'} ${ids.join(', ')}: ${workspace} picks ${list.length} quest${list.length === 1 ? '' : 's'}.` };
            }
            case 'allQuests': {
                if (!workspace) { return { error: 'This window has no workspace folder.' }; }
                pickAllQuests(aiRoot, workspace);
                return { message: `${workspace} has every quest (no pick list).` };
            }
            case 'fix': {
                // The finding is looked up again: the view may show an older check.
                const finding = checkQuests(aiRoot, workspace).find((f) => f.kind === action.kind && f.quest === action.quest && f.fixes.includes(action.fix));
                if (!finding) { return { error: 'That finding is gone or has no such fix any more: the check ran again.' }; }
                return { message: applyQuestFix(aiRoot, finding, action.fix, workspace) };
            }
        }
    } catch (e) {
        return { error: e instanceof Error ? e.message : String(e) };
    }
}

class QuestManagementViewProvider implements vscode.WebviewViewProvider {
    private view?: vscode.WebviewView;
    private watchers: vscode.FileSystemWatcher[] = [];
    private debounce?: ReturnType<typeof setTimeout>;

    constructor(private readonly extensionUri: vscode.Uri, private readonly deps: QuestManagementDeps) {}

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
        view.webview.html = loadWebviewHtml(view.webview, 'questManagement', { init: { codiconsUri: codiconsUri.toString() } });
        view.webview.onDidReceiveMessage((msg) => { void this.onMessage(msg); });
        this.watch();
        view.onDidChangeVisibility(() => { if (view.visible) { this.post(); } });
        view.onDidDispose(() => {
            this.view = undefined;
            for (const w of this.watchers) { w.dispose(); }
            this.watchers = [];
            if (this.debounce) { clearTimeout(this.debounce); }
        });
    }

    post(message?: string, error?: string): void {
        if (!this.view?.visible) { return; }
        try {
            void this.view.webview.postMessage({ type: 'state', state: questManagementState(this.deps, message, error) });
        } catch (e) {
            reportException('questManagement.post', e);
        }
    }

    private soon(): void {
        if (this.debounce) { clearTimeout(this.debounce); }
        this.debounce = setTimeout(() => { this.debounce = undefined; this.post(); }, 500);
    }

    private watch(): void {
        const aiRoot = this.deps.aiRoot();
        if (!aiRoot) { return; }
        try {
            for (const pattern of ['{quests.yaml,.gitignore,workspaces/*.yaml}', 'quests/*']) {
                const w = vscode.workspace.createFileSystemWatcher(new vscode.RelativePattern(vscode.Uri.file(aiRoot), pattern));
                w.onDidCreate(() => this.soon());
                w.onDidChange(() => this.soon());
                w.onDidDelete(() => this.soon());
                this.watchers.push(w);
            }
        } catch (e) {
            reportException('questManagement.watch', e);
        }
    }

    private async open(file: string | undefined, missing: string): Promise<void> {
        const aiRoot = this.deps.aiRoot();
        if (!file || !aiRoot) { return; }
        const fs = await import('fs');
        if (!fs.existsSync(file)) { void vscode.window.showInformationMessage(missing); return; }
        await vscode.window.showTextDocument(vscode.Uri.file(file), { preview: false });
    }

    private async onMessage(msg: { type?: string; ids?: unknown; id?: unknown; kind?: unknown; quest?: unknown; fix?: unknown }): Promise<void> {
        try {
            const ids = Array.isArray(msg.ids) ? msg.ids.filter((x): x is string => typeof x === 'string') : [];
            switch (msg.type) {
                case 'ready':
                case 'refresh':
                    this.post();
                    return;
                case 'details': {
                    const details = typeof msg.id === 'string' ? questDetails(this.deps, msg.id) : undefined;
                    void this.view?.webview.postMessage({ type: 'details', id: msg.id, details: details ?? null });
                    return;
                }
                case 'pick':
                case 'unpick':
                case 'allQuests':
                case 'fix': {
                    const action: QuestManagementAction = msg.type === 'fix'
                        ? { type: 'fix', kind: String(msg.kind ?? ''), ...(typeof msg.quest === 'string' ? { quest: msg.quest } : {}), fix: msg.fix as QuestFix }
                        : msg.type === 'allQuests' ? { type: 'allQuests' } : { type: msg.type, ids };
                    const r = questManagementAction(this.deps, action);
                    this.post(r.message, r.error);
                    return;
                }
                case 'openRegistry': {
                    const aiRoot = this.deps.aiRoot();
                    await this.open(aiRoot ? path.join(aiRoot, 'quests.yaml') : undefined, '_ai/quests.yaml does not exist yet: Check and fix offers to register the quest folders.');
                    return;
                }
                case 'openPickFile': {
                    const aiRoot = this.deps.aiRoot();
                    const workspace = this.deps.workspace();
                    const file = aiRoot && workspace ? readQuestPicks(aiRoot, workspace, []).file : undefined;
                    await this.open(file, 'This workspace has no pick file: it has every quest. Pick or Unpick writes it.');
                    return;
                }
                case 'revealFolder': {
                    const aiRoot = this.deps.aiRoot();
                    if (aiRoot && typeof msg.id === 'string') { await vscode.commands.executeCommand('revealInExplorer', vscode.Uri.file(questFolder(aiRoot, msg.id))); }
                    return;
                }
            }
        } catch (e) {
            reportException('questManagement.onMessage', e, { type: msg?.type });
        }
    }
}

/** Register the QUEST MANAGEMENT view of @TOM INFO and the command that opens it. */
export function registerQuestManagementView(context: vscode.ExtensionContext, deps: QuestManagementDeps = liveQuestManagementDeps): void {
    const provider = new QuestManagementViewProvider(context.extensionUri, deps);
    context.subscriptions.push(
        registerGatedWebviewViewProvider(QUEST_MANAGEMENT_VIEW_ID, provider, { webviewOptions: { retainContextWhenHidden: true } }),
        vscode.commands.registerCommand(QUEST_MANAGEMENT_COMMAND, async () => {
            await vscode.commands.executeCommand(`${QUEST_MANAGEMENT_VIEW_ID}.focus`);
            provider.post();
        }),
    );
}
