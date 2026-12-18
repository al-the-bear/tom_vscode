/* eslint-disable @typescript-eslint/no-require-imports -- the live inputs, tools and pickers load on use */
/**
 * RELEASE TODOS (release_cycles 10_rcy5): an editor-area page per release that shows and edits its todos as one
 * tree — `tomAi.showReleaseTodos` (`@T: Release Todos`; argument `<product>@<version>`, `{release, quest?}`, or the
 * todo panel's `{questId, todoId}` of a release todo; a release picker without one). One panel per release, kept
 * while hidden, refreshed on the release-view watcher's event; opening it selects the release for the window.
 *
 * The tree and the rules are utils/releaseTodosTree.ts; every edit is planned there (refused with its reason, shown
 * on the node) and written through the tools as your own action (`runWithToolContext({source: 'user'})`):
 * `tomAi_updateReleaseTodo` (release phase todos and their members), `tomAi_updateQuestTodo` (a group's members, a
 * work type), `tomAi_createQuestTodo` (a new todo or group). A refused write — a tool's check, or a file another
 * window changed since it was read — reads the tree again and shows the reason. Removing more than one member asks
 * you; removing a release phase todo the tool asks.
 *
 * {@link ReleaseTodosPages} is the logic with its ports (tested in `__tests__/releaseTodos-handler.test.ts`); the
 * assets are media/releaseTodos/.
 */

import * as fs from 'fs';
import * as path from 'path';
import * as vscode from 'vscode';

import { buildReleaseTodosTree, planReleaseTodosEdit, treeForPage, type ReleaseTodosEdit, type ReleaseTodosNode, type ReleaseTodosTree } from '../utils/releaseTodosTree';
import { RELEASE_LIGHT_ICON } from '../utils/releasesTreeModel';
import { buildReleaseView, type ReleaseModel } from '../utils/releaseView';
import type { TodoResolver } from '../utils/todoResolver';

export const RELEASE_TODOS_COMMAND = 'tomAi.showReleaseTodos';
export const RELEASE_TODOS_VIEW_TYPE = 'tomAi.releaseTodos';

/** A message from the page. */
export interface TodosMessage {
    type?: string;
    releasePhase?: string;
    phaseTodo?: string;
    parent?: string;
    members?: string[];
    member?: string;
    to?: string;
    phase?: number;
    node?: string;
    key?: string;
}

export interface TodosPanel {
    reveal(): void;
    webview: { postMessage(m: unknown): Thenable<boolean> | Promise<boolean>; onDidReceiveMessage(fn: (m: TodosMessage) => void): unknown };
    onDidDispose(fn: () => void): unknown;
}

/** What the page shows on top. */
export interface TodosHeader {
    release: string;
    kind?: string;
    line?: string;
    light: string;
    lightLabel: string;
    position?: string;
}

export interface TodosInput {
    header: TodosHeader;
    tree: ReleaseTodosTree;
    resolver: TodoResolver;
    release: Pick<ReleaseModel, 'ref' | 'quest' | 'releaseTodo'>;
}

export interface TodosDeps {
    input(ref: string, quest: string): TodosInput | { error: string };
    createPanel(title: string): TodosPanel;
    selectRelease(ref: string, quest: string): Promise<unknown> | void;
    /** Run a tool as your own action; answers its JSON text. */
    runTool(name: string, input: Record<string, unknown>): Promise<string>;
    confirm(text: string): Promise<boolean>;
    /** Which member to add to `parent`: an existing one, or a new todo or group (its id made by the caller). */
    pickMember(tree: ReleaseTodosTree, parent: ReleaseTodosNode): Promise<ReleaseTodosEdit | undefined>;
    /** The work type for `node`: a process id or `none`. */
    pickWorkType(node: ReleaseTodosNode): Promise<string | undefined>;
    openProcess(release: TodosInput['release']): Promise<void>;
    openTodo(quest: string, id: string): Promise<void>;
    showTodo(quest: string, id: string): Promise<void>;
}

interface OpenPage { ref: string; quest: string; panel: TodosPanel; input?: TodosInput; /** The node to show next, once (`node` of the command, 10_rcy6). */ focus?: string }

/** Why a tool's answer is a refusal, or undefined when it wrote. */
export function refusalOf(text: string): string | undefined {
    try {
        const r = JSON.parse(text) as { ok?: boolean; error?: string; code?: string };
        return r.ok === false ? (r.error ?? r.code ?? 'refused') : undefined;
    } catch { return text || 'refused'; }
}

/** The open pages, one per release. */
export class ReleaseTodosPages {
    private readonly pages = new Map<string, OpenPage>();

    constructor(private readonly deps: TodosDeps) {}

    get count(): number { return this.pages.size; }

    /** Open the page of `ref` in `quest`, at the node `node` (its key) when given. */
    open(ref: string, quest: string, node?: string): void {
        void this.deps.selectRelease(ref, quest);
        const key = `${quest}/${ref}`;
        const known = this.pages.get(key);
        if (known) { known.focus = node; known.panel.reveal(); this.update(known); return; }
        const panel = this.deps.createPanel(`Release Todos ${ref}`);
        const p: OpenPage = { ref, quest, panel, ...(node ? { focus: node } : {}) };
        this.pages.set(key, p);
        panel.webview.onDidReceiveMessage((msg) => { void this.handle(p, msg); });
        panel.onDidDispose(() => { this.pages.delete(key); });
    }

    refreshAll(): void {
        for (const p of this.pages.values()) { this.update(p); }
    }

    private update(p: OpenPage, refused?: { key?: string; reason: string }): void {
        const input = this.deps.input(p.ref, p.quest);
        if ('error' in input) {
            p.input = undefined;
            void p.panel.webview.postMessage({ type: 'empty', text: input.error });
            return;
        }
        p.input = input;
        const focus = p.focus;
        p.focus = undefined;
        void p.panel.webview.postMessage({ type: 'tree', header: input.header, tree: treeForPage(input.tree), ...(refused ? { refused } : {}), ...(focus ? { focus } : {}) });
    }

    /** Plan an edit, ask what it needs, run its tool calls in order; a refusal shown on its node. */
    private async edit(p: OpenPage, edit: ReleaseTodosEdit, nodeKey?: string): Promise<void> {
        if (!p.input) { return; }
        const plan = planReleaseTodosEdit(p.input.tree, p.input.resolver, edit);
        if (!plan.ok) { this.update(p, { key: plan.node ?? nodeKey, reason: plan.reason }); return; }
        if (plan.confirm && !(await this.deps.confirm(plan.confirm))) { return; }
        for (const call of plan.calls) {
            const why = refusalOf(await this.deps.runTool(call.tool, call.input));
            if (why) { this.update(p, { key: nodeKey, reason: why }); return; }
        }
        this.update(p);
    }

    async handle(p: OpenPage, msg: TodosMessage): Promise<void> {
        const tree = p.input?.tree;
        const node = (k: string | undefined): ReleaseTodosNode | undefined => (k ? tree?.nodes.get(k) : undefined);
        switch (msg?.type) {
            case 'ready':
            case 'refresh':
                this.update(p);
                return;
            case 'openProcess':
                if (p.input) { await this.deps.openProcess(p.input.release); }
                return;
            case 'open':
            case 'show': {
                const n = node(msg.key);
                if (n) { await (msg.type === 'open' ? this.deps.openTodo(n.quest, n.id) : this.deps.showTodo(n.quest, n.id)); }
                return;
            }
            case 'addPhaseTodo':
                if (msg.releasePhase) { await this.edit(p, { kind: 'addPhaseTodo', releasePhase: msg.releasePhase }); }
                return;
            case 'removePhaseTodo':
                if (msg.phaseTodo) { await this.edit(p, { kind: 'removePhaseTodo', phaseTodo: msg.phaseTodo }, msg.phaseTodo); }
                return;
            case 'addMember': {
                const parent = node(msg.parent);
                if (!parent || !tree) { return; }
                const edit = await this.deps.pickMember(tree, parent);
                if (edit) { await this.edit(p, edit, parent.key); }
                return;
            }
            case 'remove':
                if (msg.parent && msg.members?.length) { await this.edit(p, { kind: 'remove', parent: msg.parent, members: msg.members }, msg.members[0]); }
                return;
            case 'move':
                if (msg.member && msg.to) { await this.edit(p, { kind: 'move', member: msg.member, to: msg.to }, msg.member); }
                return;
            case 'reorder':
                if (msg.parent && msg.members) { await this.edit(p, { kind: 'reorder', parent: msg.parent, phase: msg.phase ?? 0, members: msg.members }, msg.parent); }
                return;
            case 'workType': {
                const n = node(msg.node);
                if (!n) { return; }
                const workType = await this.deps.pickWorkType(n);
                if (workType) { await this.edit(p, { kind: 'setWorkType', node: n.key, workType }, n.key); }
                return;
            }
        }
    }
}

// ---------------------------------------------------------------------------
// The live parts
// ---------------------------------------------------------------------------

/** The page input of `ref` in `quest`, from the live files. */
export function liveTodosInput(ref: string, quest: string): TodosInput | { error: string } {
    const { liveReleaseViewSources } = require('../tools/releaseViewLive') as typeof import('../tools/releaseViewLive');
    const { liveTodoResolver } = require('../services/todoResolverLive') as typeof import('../services/todoResolverLive');
    const sources = liveReleaseViewSources();
    if (!sources) { return { error: 'This window has no Tom root or no _ai.' }; }
    const answer = buildReleaseView(sources, { product: `${ref.split('@')[0]}@${quest}`, release: ref, releasedLimit: 'all' });
    const product = answer.products[0];
    const r = product ? [...product.inWork, ...product.planned, ...product.released].find((x) => x.ref === ref) : undefined;
    const resolver = liveTodoResolver();
    const relTodo = resolver.liveEntries(quest).find((t) => t.entry.group_kind === 'release' && t.entry.release === ref);
    if (!relTodo) { return { error: `${ref} has no release todo in quest ${quest} yet: it is made when the release starts (tomAi_createReleaseTodo).` }; }
    const phases = sources.processPhases?.('tom_specs')?.map((p) => p.id);
    let lightOf: ((q: string, id: string) => string | undefined) | undefined;
    try {
        const positions = require('../managers/todoProcessPositions') as typeof import('../managers/todoProcessPositions');
        const lights = require('../services/todoProcessLights') as typeof import('../services/todoProcessLights');
        const records = new Map<string, ReturnType<typeof positions.listTodoProcesses>[number]>();
        lightOf = (q, id) => {
            if (!records.has(q)) { for (const rec of positions.listTodoProcesses(q)) { records.set(`${q}/${rec.todoId}`, rec); } records.set(q, undefined as never); }
            const rec = records.get(`${q}/${id}`);
            return rec ? lights.todoProcessLight(rec).light : undefined;
        };
    } catch { lightOf = undefined; }
    const tree = buildReleaseTodosTree({ resolver, releaseTodo: relTodo, ...(phases ? { processPhases: phases } : {}), ...(lightOf ? { lightOf } : {}) });
    const rel = r?.prm?.release ?? {};
    const p = r?.releaseTodo?.process;
    const light = r?.light ?? 'idle';
    return {
        header: {
            release: ref, ...(typeof rel.kind === 'string' ? { kind: rel.kind } : {}), ...(typeof rel.line === 'string' ? { line: rel.line } : {}),
            light, lightLabel: RELEASE_LIGHT_ICON[light].label, ...(p ? { position: p.completed ? 'completed' : `${p.phase} › ${p.step}` } : {}),
        },
        tree, resolver,
        release: { ref, quest, releaseTodo: r?.releaseTodo ?? { id: String(relTodo.entry.id), title: String(relTodo.entry.title ?? ''), status: String(relTodo.entry.status ?? '') } },
    };
}

/** The member picker: an existing todo or group of the owning quest, a group of another quest, a new todo or group. */
async function livePickMember(tree: ReleaseTodosTree, parent: ReleaseTodosNode): Promise<ReleaseTodosEdit | undefined> {
    const kind = await vscode.window.showQuickPick([
        { label: '$(list-unordered) An existing todo or group of this quest', value: 'own' },
        { label: '$(link) A group of another quest (by reference)', value: 'other' },
        { label: '$(add) A new todo', value: 'newTodo' },
        { label: '$(folder) A new group', value: 'newGroup' },
    ], { title: `Add a member to ${parent.key}` });
    if (!kind) { return undefined; }
    const { liveTodoResolver } = require('../services/todoResolverLive') as typeof import('../services/todoResolverLive');
    const resolver = liveTodoResolver();
    if (kind.value === 'own' || kind.value === 'other') {
        let quest = tree.quest;
        if (kind.value === 'other') {
            const { WsPaths } = require('../utils/workspacePaths') as typeof import('../utils/workspacePaths'); // eslint-disable-line @typescript-eslint/naming-convention
            const questsRoot = WsPaths.ai('quests');
            const quests = questsRoot ? fs.readdirSync(questsRoot, { withFileTypes: true }).filter((e) => e.isDirectory() && !e.name.startsWith('.') && e.name !== tree.quest).map((e) => e.name).sort() : [];
            const picked = await vscode.window.showQuickPick(quests, { title: 'The quest of the group' });
            if (!picked) { return undefined; }
            quest = picked;
        }
        const items = resolver.liveEntries(quest)
            .filter((t) => typeof t.entry.ref !== 'string' && !t.entry.group_kind && t.entry.status !== 'completed' && t.entry.status !== 'cancelled')
            .filter((t) => kind.value === 'own' || t.entry.status === 'group' || Array.isArray(t.entry.comprised_of))
            .map((t) => ({ label: String(t.entry.id), description: String(t.entry.title ?? ''), ref: `${quest}/${String(t.entry.id)}` }));
        const picked = await vscode.window.showQuickPick(items, { title: `Add to ${parent.key}`, matchOnDescription: true });
        return picked ? { kind: 'addMember', parent: parent.key, member: picked.ref } : undefined;
    }
    const title = (await vscode.window.showInputBox({ title: kind.value === 'newGroup' ? 'The new group\'s title' : 'The new todo\'s title', ignoreFocusOut: true }))?.trim();
    if (!title) { return undefined; }
    const base = (await vscode.window.showInputBox({ title: 'Its base id (the date code is added)', value: 'rt1', ignoreFocusOut: true }))?.trim();
    if (!base) { return undefined; }
    // The date code every id takes (tomAi_generateIdPrefix's).
    const prefix = (require('../tools/id-prefix-tools') as typeof import('../tools/id-prefix-tools')).generateIdPrefixImpl(new Date());
    const slug = title.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 30);
    return { kind: 'addNew', parent: parent.key, id: `${base}_${prefix}-${slug}`, title, group: kind.value === 'newGroup' };
}

/** The work types of a group or a todo: the processes of its input kind, and none. */
async function livePickWorkType(node: ReleaseTodosNode): Promise<string | undefined> {
    const { ProcessStateStore } = require('../managers/processStateStore') as typeof import('../managers/processStateStore'); // eslint-disable-line @typescript-eslint/naming-convention
    const want = node.kind === 'group' ? 'group' : 'todo';
    const ids = (ProcessStateStore.instance?.list() ?? []).filter((e) => e.definition?.input?.kind === want).map((e) => e.id);
    const picked = await vscode.window.showQuickPick([{ label: 'none', description: 'no process: done by hand' }, ...ids.map((id) => ({ label: id }))],
        { title: `The work type of ${node.key}${node.workType ? ` (now ${node.workType}${node.workTypeInherited ? ', inherited' : ''})` : ''}` });
    return picked?.label;
}

let pages: ReleaseTodosPages | undefined;

/** Register `tomAi.showReleaseTodos` and the refresh on the release-view watcher (activation). */
export function registerReleaseTodos(context: vscode.ExtensionContext): void {
    const { getExtensionPath } = require('./handler_shared') as typeof import('./handler_shared');
    const { loadWebviewHtml } = require('../utils/webviewLoader') as typeof import('../utils/webviewLoader');
    const { WsPaths } = require('../utils/workspacePaths') as typeof import('../utils/workspacePaths'); // eslint-disable-line @typescript-eslint/naming-convention
    const tree = require('./releasesTree-handler') as typeof import('./releasesTree-handler');
    pages = new ReleaseTodosPages({
        input: liveTodosInput,
        createPanel: (title) => {
            const extPath = getExtensionPath() ?? context.extensionPath;
            const panel = vscode.window.createWebviewPanel(RELEASE_TODOS_VIEW_TYPE, title, { viewColumn: vscode.ViewColumn.Active, preserveFocus: false }, {
                enableScripts: true, retainContextWhenHidden: true,
                localResourceRoots: [vscode.Uri.file(path.join(extPath, 'media')), vscode.Uri.file(path.join(extPath, 'node_modules', '@vscode', 'codicons', 'dist'))],
            });
            const codicons = panel.webview.asWebviewUri(vscode.Uri.file(path.join(extPath, 'node_modules', '@vscode', 'codicons', 'dist', 'codicon.css'))).toString();
            panel.webview.html = loadWebviewHtml(panel.webview, 'releaseTodos', { init: { codiconsUri: codicons } });
            return panel as unknown as TodosPanel;
        },
        selectRelease: async (ref, quest) => {
            const { windowSelection } = require('../services/windowSelection') as typeof import('../services/windowSelection');
            await windowSelection()?.selectRelease(ref, quest);
        },
        runTool: async (name, input) => {
            const { ALL_SHARED_TOOLS } = require('../tools/tool-executors') as typeof import('../tools/tool-executors');
            const { runWithToolContext } = require('../services/tool-execution-context') as typeof import('../services/tool-execution-context');
            const t = ALL_SHARED_TOOLS.find((x) => x.name === name);
            if (!t) { return JSON.stringify({ ok: false, error: `${name} is not in this build` }); }
            return runWithToolContext({ source: 'user' }, async () => String(await t.execute(input)));
        },
        confirm: async (text) => (await vscode.window.showWarningMessage(text, { modal: true }, 'Yes')) === 'Yes',
        pickMember: livePickMember,
        pickWorkType: livePickWorkType,
        openProcess: (release) => tree.openReleaseProcessOf(release),
        openTodo: async (quest, id) => {
            const { liveTodoResolver } = require('../services/todoResolverLive') as typeof import('../services/todoResolverLive');
            const t = liveTodoResolver().find(quest, id);
            const questsRoot = WsPaths.ai('quests');
            if (!t || !questsRoot) { return; }
            const abs = path.join(questsRoot, quest, t.fileName);
            if (!fs.existsSync(abs)) { return; }
            const { layoutWorkspaceFolder } = require('../utils/workspaceLayout') as typeof import('../utils/workspaceLayout');
            const wsRoot = layoutWorkspaceFolder() ?? '';
            await context.workspaceState.update('tomAi.questTodo.pendingSelect', { file: wsRoot ? path.relative(wsRoot, abs).split(path.sep).join('/') : abs, todoId: id });
            await vscode.commands.executeCommand('vscode.openWith', vscode.Uri.file(abs), 'tomAi.todoEditor');
        },
        showTodo: async (quest, id) => {
            const { TODO_REVEAL_COMMAND } = require('../services/todoReveal') as typeof import('../services/todoReveal');
            await vscode.commands.executeCommand(TODO_REVEAL_COMMAND, { quest, id });
        },
    });
    const { releaseViewWatcher } = require('../services/releaseViewWatcher') as typeof import('../services/releaseViewWatcher');
    const watcher = releaseViewWatcher();
    if (watcher) { context.subscriptions.push(watcher.onDidChange(() => pages?.refreshAll())); }
    context.subscriptions.push(vscode.commands.registerCommand(RELEASE_TODOS_COMMAND, async (arg?: unknown) => {
        const target = await releaseOf(arg);
        const node = arg && typeof arg === 'object' && typeof (arg as { node?: unknown }).node === 'string' ? (arg as { node: string }).node : undefined;
        if (target) { pages!.open(target.ref, target.quest, node); }
    }));
}

/**
 * The release an argument of `tomAi.showReleaseTodos` names: `<product>@<version>`, `{release, quest?}`, or the todo
 * panel's `{questId, todoId}` of a release todo (its `release`); `{error}` for a todo that is no release todo,
 * undefined for no argument (the picker).
 */
export function releaseTargetOf(arg: unknown, find: (quest: string, id: string) => Record<string, unknown> | undefined, windowQuest: string): { ref: string; quest: string } | { error: string } | undefined {
    const o = arg && typeof arg === 'object' ? arg as { release?: unknown; quest?: unknown; questId?: unknown; todoId?: unknown } : undefined;
    if (typeof o?.todoId === 'string' && o.todoId) {
        const quest = typeof o.questId === 'string' && o.questId ? o.questId : windowQuest;
        const entry = find(quest, o.todoId);
        const ref = entry?.group_kind === 'release' && typeof entry.release === 'string' ? entry.release : undefined;
        return ref ? { ref, quest } : { error: `${quest}/${o.todoId} is no release todo.` };
    }
    const ref = typeof arg === 'string' ? arg : typeof o?.release === 'string' ? o.release : undefined;
    return ref ? { ref, quest: typeof o?.quest === 'string' ? o.quest : windowQuest } : undefined;
}

/** The release an argument names (see {@link releaseTargetOf}); else a picker over the releases with a release todo. */
async function releaseOf(arg: unknown): Promise<{ ref: string; quest: string } | undefined> {
    const { WsPaths } = require('../utils/workspacePaths') as typeof import('../utils/workspacePaths'); // eslint-disable-line @typescript-eslint/naming-convention
    const { liveTodoResolver } = require('../services/todoResolverLive') as typeof import('../services/todoResolverLive');
    const resolver = liveTodoResolver();
    const target = releaseTargetOf(arg, (q, id) => resolver.find(q, id)?.entry, WsPaths.getWorkspaceQuestId() ?? '');
    if (target && 'error' in target) { void vscode.window.showWarningMessage(target.error); return undefined; }
    if (target) { return target; }
    const { liveReleaseViewSources } = require('../tools/releaseViewLive') as typeof import('../tools/releaseViewLive');
    const sources = liveReleaseViewSources();
    if (!sources) { return undefined; }
    const answer = buildReleaseView(sources, { releasedLimit: 'all' });
    const items = answer.products.flatMap((p) => [...p.inWork, ...p.planned, ...p.released].filter((r) => r.releaseTodo).map((r) => ({ label: r.ref, description: p.quest, ref: r.ref, quest: p.quest })));
    if (!items.length) { void vscode.window.showInformationMessage('No release has a release todo yet.'); return undefined; }
    return vscode.window.showQuickPick(items, { title: 'Release Todos: which release?' });
}
