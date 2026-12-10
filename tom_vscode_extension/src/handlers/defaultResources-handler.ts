/**
 * @TOM QUEST › DEFAULT RESOURCES (`tomAi.defaultResources`, collab_execution 02_cex7): the window quest's default
 * resources (`defaultResources` of `config/extension_config.<quest>.yaml`; tools/default-resources-tools.ts).
 *
 * - **The list:** each resource in the resource notation, where it is on this machine (its folder, or *not cloned
 *   here*), and the projects of the quest's listing at or below that folder, collapsed under it.
 * - **Add package…** ({@link addProjectsFlow}): the project picker of the todo panel (utils/todoScopeProjects.ts
 *   projectPickerChoices) over the quest's listing, several at once; each package's folder is added as
 *   `git://…#<path>/` (services/projectLookups.ts resourceOfProject).
 * - **Add resource…** ({@link addResourceFlow}): a free resource, checked against the notation as it is typed.
 * - Per resource: **Open folder** (when cloned here), **Remove**.
 * - **The quest's revisioning mode** (06_cex1): shown above the list; **Change…** picks a mode, written after the
 *   user's confirmation (services/revisioningModeService.ts, {@link revisioningModeFlow}).
 * - Updates: a watcher on the quest's configuration file, debounced; Refresh reads it again.
 *
 * Assets: `media/defaultResources/`.
 */

import * as vscode from 'vscode';

import { reportException } from './handler_shared.js';
import { registerGatedWebviewViewProvider } from './webviewViewGate';
import { loadWebviewHtml } from '../utils/webviewLoader';
import { normalizeDefaultResources } from '../utils/defaultResources';
import { projectPickerChoices } from '../utils/todoScopeProjects';
import { projectsUnder } from '../services/projectLookups';
import {
    describeDefaultResources, liveDefaultResourcesDeps, setDefaultResourcesImpl,
    type DefaultResourceInfo, type DefaultResourcesDeps,
} from '../tools/default-resources-tools';
import { WsPaths } from '../utils/workspacePaths';
import { readQuestRevisioningMode } from '../managers/extensionConfigStore';
import { REVISIONING_MODE_VALUES, effectiveQuestMode } from '../utils/revisioningMode';
import { setRevisioningMode } from '../services/revisioningModeService';
import { liveRevisioningModePorts } from '../tools/revisioning-mode-tools';

export const DEFAULT_RESOURCES_VIEW_ID = 'tomAi.defaultResources';
export const DEFAULT_RESOURCES_COMMAND = 'tomAi.showDefaultResources';

/** One resource as the view shows it: where it is, and the projects below it. */
export interface DefaultResourceRow extends DefaultResourceInfo {
    projects: Array<{ name: string; path: string }>;
}

/** What the page shows. */
export interface DefaultResourcesState {
    quest?: string;
    /** The quest's revisioning mode: effective, and whether its configuration writes it. */
    revisioningMode?: { mode: string; written: boolean };
    resources: DefaultResourceRow[];
    message?: string;
    error?: string;
}

/** One choice of a pick. */
export interface ResourcePickItem { label: string; description?: string; value: string }

/** How the flows ask; the live one is VS Code's quick pick and input box, the tests answer from a script. */
export interface ResourceDialog {
    pickMany(items: ResourcePickItem[], title: string): Promise<string[] | undefined>;
    input(o: { title: string; prompt: string; placeHolder?: string; validate?: (value: string) => string | undefined }): Promise<string | undefined>;
    confirm(message: string, detail: string, button: string): Promise<boolean>;
}

export const liveResourceDialog: ResourceDialog = {
    pickMany: async (items, title) => (await vscode.window.showQuickPick(items, { title, canPickMany: true, ignoreFocusOut: true, matchOnDescription: true }))?.map((i) => i.value),
    input: (o) => Promise.resolve(vscode.window.showInputBox({
        title: o.title, prompt: o.prompt, placeHolder: o.placeHolder, ignoreFocusOut: true,
        validateInput: o.validate ? (v) => o.validate!(v.trim()) ?? null : undefined,
    })).then((v) => (v === undefined ? undefined : v.trim())),
    confirm: async (message, detail, button) => (await vscode.window.showWarningMessage(message, { modal: true, detail }, button)) === button,
};

/** A flow's outcome: a line for the view. */
export interface ResourceFlowResult { message?: string; error?: string }

const parse = (s: string): Record<string, unknown> & { ok: boolean; error?: string; refused?: Array<{ entry: string; reason: string }> } => JSON.parse(s);

/** The refusal of a set call as one line. */
function refusal(r: ReturnType<typeof parse>): string {
    return [r.error, ...(r.refused ?? []).map((x) => `${x.entry}: ${x.reason}`)].filter(Boolean).join(' — ');
}

/** The rows: each resource with its folder and the projects of the quest's listing below it. */
export async function defaultResourceRows(deps: DefaultResourcesDeps, quest: string): Promise<DefaultResourceRow[]> {
    const infos = describeDefaultResources(deps, deps.read(quest));
    const listing = infos.some((i) => i.absoluteFolder) ? await deps.listProjects(quest) : undefined;
    return infos.map((i) => ({
        ...i,
        projects: i.absoluteFolder && listing ? projectsUnder(listing, i.absoluteFolder).map((p) => ({ name: p.name, path: p.path })) : [],
    }));
}

/** Add package…: the project picker over the quest's listing; the picked packages' folders added. */
export async function addProjectsFlow(deps: DefaultResourcesDeps, dialog: ResourceDialog, quest: string): Promise<ResourceFlowResult> {
    const listing = await deps.listProjects(quest);
    if (!listing) { return { error: 'The project listing is not available here.' }; }
    const choices = projectPickerChoices(listing);
    const names = await dialog.pickMany(choices.map((c) => ({
        label: c.name, description: `${c.path}${c.duplicate ? ' (same name elsewhere)' : ''} · ${c.language}`, value: c.name,
    })), `Default resources of ${quest}: add packages`);
    if (!names?.length) { return {}; }
    const r = parse(await setDefaultResourcesImpl(deps, { quest, addProjects: names }));
    return r.ok ? { message: `Added ${names.join(', ')}.` } : { error: refusal(r) };
}

/** Add resource…: one resource in the notation. */
export async function addResourceFlow(deps: DefaultResourcesDeps, dialog: ResourceDialog, quest: string): Promise<ResourceFlowResult> {
    const value = await dialog.input({
        title: `Default resources of ${quest}: add a resource`,
        prompt: 'A resource: git://<server>/<owner>/<repository>[@<branch>][#<path>], git-release://…, named://<name>',
        placeHolder: 'git://github.com/<owner>/<repository>#<folder>/',
        validate: (v) => {
            if (!v) { return 'A resource is required.'; }
            const n = normalizeDefaultResources([v]);
            return n.refused.length ? n.refused[0].reason : undefined;
        },
    });
    if (!value) { return {}; }
    const r = parse(await setDefaultResourcesImpl(deps, { quest, add: [value] }));
    return r.ok ? { message: `Added ${value}.` } : { error: refusal(r) };
}

/** The quest's revisioning mode as the view reads and changes it (tools/revisioning-mode-tools.ts); the tests pass a fixture. */
export interface RevisioningModeView {
    read(quest: string): { mode: string; written: boolean };
    /** The user picks a mode (undefined: dismissed). */
    pick(current: string): Promise<string | undefined>;
    /** Set it: confirmed by the user, the unfitting work types cleared after a second confirmation. */
    set(mode: string): Promise<{ ok: boolean; code?: string; changed?: boolean; error?: string; cleared?: unknown[] }>;
}

/** Change…: the user picks a mode, then the mode change asks for its confirmations. */
export async function revisioningModeFlow(modes: RevisioningModeView, quest: string): Promise<ResourceFlowResult> {
    const current = modes.read(quest).mode;
    const picked = await modes.pick(current);
    if (!picked) { return {}; }
    const r = await modes.set(picked);
    if (!r.ok) { return r.code === 'declined' ? {} : { error: r.error ?? 'The mode was not set.' }; }
    if (!r.changed) { return { message: `The revisioning mode stays ${picked}.` }; }
    const cleared = r.cleared?.length ? `; ${r.cleared.length} work type value(s) cleared` : '';
    return { message: `Revisioning mode of ${quest}: ${picked}${cleared}.` };
}

export const liveRevisioningModeView: RevisioningModeView = {
    read: (quest) => {
        const written = readQuestRevisioningMode(quest);
        return { mode: effectiveQuestMode(written), written: written !== undefined };
    },
    pick: async (current) => (await vscode.window.showQuickPick(REVISIONING_MODE_VALUES.map((m) => ({
        label: m, description: m === current ? 'now' : undefined,
        detail: m === 'main' ? 'Work on the main branch: no parallel release development in the code.'
            : m === 'releasebranch-strict' ? 'A release\'s code on its branch release/<version>; leases claimed strictly.'
                : 'A release\'s code on its branch release/<version>; leases claimed freely.',
    })), { title: 'The quest\'s revisioning mode', ignoreFocusOut: true }))?.label,
    set: async (mode) => setRevisioningMode(liveRevisioningModePorts(), mode),
};

/** Remove: one resource, after a confirmation. */
export async function removeResourceFlow(deps: DefaultResourcesDeps, dialog: ResourceDialog, quest: string, resource: string): Promise<ResourceFlowResult> {
    if (!(await dialog.confirm(`Remove ${resource}?`, `It is no longer one of ${quest}'s default resources.`, 'Remove'))) { return {}; }
    const r = parse(await setDefaultResourcesImpl(deps, { quest, remove: [resource] }));
    return r.ok ? { message: `Removed ${resource}.` } : { error: refusal(r) };
}

class DefaultResourcesViewProvider implements vscode.WebviewViewProvider {
    private view?: vscode.WebviewView;
    private watchers: vscode.Disposable[] = [];
    private debounce?: ReturnType<typeof setTimeout>;

    constructor(
        private readonly extensionUri: vscode.Uri,
        private readonly deps: DefaultResourcesDeps,
        private readonly dialog: ResourceDialog,
        private readonly modes: RevisioningModeView = liveRevisioningModeView,
    ) {}

    resolveWebviewView(view: vscode.WebviewView): void {
        this.view = view;
        view.webview.options = {
            enableScripts: true,
            localResourceRoots: [
                vscode.Uri.joinPath(this.extensionUri, 'media'),
                vscode.Uri.joinPath(this.extensionUri, 'node_modules', '@vscode', 'codicons', 'dist'),
            ],
        };
        view.webview.html = loadWebviewHtml(view.webview, 'defaultResources', {
            init: { codiconsUri: view.webview.asWebviewUri(vscode.Uri.joinPath(this.extensionUri, 'node_modules', '@vscode', 'codicons', 'dist', 'codicon.css')).toString() },
        });
        view.webview.onDidReceiveMessage((m) => void this.onMessage(m));
        view.onDidChangeVisibility(() => { if (view.visible) { void this.post(); } });
        view.onDidDispose(() => { for (const w of this.watchers.splice(0)) { w.dispose(); } this.view = undefined; });
        this.watch();
    }

    private quest(): string | undefined {
        const q = this.deps.currentQuest();
        return q && q !== 'default' ? q : undefined;
    }

    async post(message?: string, error?: string): Promise<void> {
        if (!this.view) { return; }
        try {
            const quest = this.quest();
            const state: DefaultResourcesState = {
                ...(quest ? { quest, revisioningMode: this.modes.read(quest) } : {}),
                resources: quest ? await defaultResourceRows(this.deps, quest) : [],
                ...(message ? { message } : {}),
                ...(error ? { error } : {}),
            };
            void this.view.webview.postMessage({ type: 'state', state });
        } catch (e) {
            reportException('defaultResources.post', e);
        }
    }

    private soon(): void {
        if (this.debounce) { clearTimeout(this.debounce); }
        this.debounce = setTimeout(() => { this.debounce = undefined; void this.post(); }, 500);
    }

    /** The quest's configuration file changed (another window, a tool, a hand edit). */
    private watch(): void {
        const quest = this.quest();
        const config = quest ? WsPaths.ai('quests', quest, 'config') : undefined;
        if (!config) { return; }
        try {
            const w = vscode.workspace.createFileSystemWatcher(new vscode.RelativePattern(vscode.Uri.file(config), `extension_config.${quest}.yaml`));
            w.onDidCreate(() => this.soon());
            w.onDidChange(() => this.soon());
            w.onDidDelete(() => this.soon());
            this.watchers.push(w);
        } catch (e) {
            reportException('defaultResources.watch', e);
        }
    }

    private async onMessage(msg: { type?: string; resource?: unknown }): Promise<void> {
        try {
            const quest = this.quest();
            if (msg.type === 'ready' || msg.type === 'refresh') { await this.post(); return; }
            if (!quest) { await this.post(undefined, 'This window has no quest.'); return; }
            let r: ResourceFlowResult = {};
            switch (msg.type) {
                case 'addProjects': r = await addProjectsFlow(this.deps, this.dialog, quest); break;
                case 'addResource': r = await addResourceFlow(this.deps, this.dialog, quest); break;
                case 'revisioningMode': r = await revisioningModeFlow(this.modes, quest); break;
                case 'remove':
                    if (typeof msg.resource === 'string') { r = await removeResourceFlow(this.deps, this.dialog, quest, msg.resource); }
                    break;
                case 'openFolder': {
                    const row = (await defaultResourceRows(this.deps, quest)).find((x) => x.resource === msg.resource);
                    if (row?.absoluteFolder) { await vscode.commands.executeCommand('revealInExplorer', vscode.Uri.file(row.absoluteFolder)); }
                    return;
                }
                default: return;
            }
            await this.post(r.message, r.error);
        } catch (e) {
            reportException('defaultResources.onMessage', e, { type: msg?.type });
        }
    }
}

/** Register DEFAULT RESOURCES in @TOM QUEST and the command that opens it. */
export function registerDefaultResourcesView(context: vscode.ExtensionContext, deps: DefaultResourcesDeps = liveDefaultResourcesDeps, dialog: ResourceDialog = liveResourceDialog): void {
    const provider = new DefaultResourcesViewProvider(context.extensionUri, deps, dialog);
    context.subscriptions.push(
        registerGatedWebviewViewProvider(DEFAULT_RESOURCES_VIEW_ID, provider, { webviewOptions: { retainContextWhenHidden: true } }),
        vscode.commands.registerCommand(DEFAULT_RESOURCES_COMMAND, async () => {
            await vscode.commands.executeCommand(`${DEFAULT_RESOURCES_VIEW_ID}.focus`);
            await provider.post();
        }),
    );
}
