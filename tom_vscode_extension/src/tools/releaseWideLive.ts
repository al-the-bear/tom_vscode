/* eslint-disable @typescript-eslint/no-require-imports -- the window's modules are loaded on use */
/**
 * The live deps of the release-wide tools (tools/release-wide-tools.ts) and of the spec root's migration
 * (services/specRootMigration.ts): the repositories of repos.yaml, the release documents' synchronization points, the
 * candidates write path, the release todo, the project listing, the MD Browser, the queue, the sessions, the chat
 * variables, the release lease and git.
 */

import { spawnSync } from 'child_process';
import * as fs from 'fs';
import * as path from 'path';
import { SpecDocument, specReleaseOfPrm } from 'tom_som_typescript_runtime';

import type { ReleaseWideDeps, SyncPartner } from './release-wide-tools';
import type { SpecReleaseDeps, ResolvedRelease } from './spec-release-tools';
import type { RootMigrationPorts } from '../services/specRootMigration';

function questIds(questsRoot: string): string[] {
    try {
        return fs.readdirSync(questsRoot, { withFileTypes: true }).filter((e) => e.isDirectory() && !e.name.startsWith('.')).map((e) => e.name).sort();
    } catch { return []; }
}

/** The repository of repos.yaml holding `abs`, with whether it is cloned here. */
export function liveRepositoryOf(abs: string): { path: string; cloned: boolean } | undefined {
    const repos = require('./repository-tools') as typeof import('./repository-tools');
    const file = repos.readReposFile(repos.liveRepositorySource);
    if (!file.ok) { return undefined; }
    const rel = path.relative(file.root, abs).split(path.sep).join('/');
    if (rel.startsWith('..')) { return undefined; }
    const best = repos.deepestContaining(rel, file.entries.map((e) => e.path));
    const entry = best ? file.entries.find((e) => e.path === best) : undefined;
    return entry ? { path: entry.path, cloned: entry.cloned } : undefined;
}

/** The release's synchronization partners: its `PRM`'s points grouped by partner product. */
function syncPartners(deps: SpecReleaseDeps, r: ResolvedRelease): SyncPartner[] {
    const { text } = deps.store.readText(r.prm);
    const rel = specReleaseOfPrm(deps.service.model, SpecDocument.fromYaml(text, deps.service.metaTree('PRM')));
    const byProduct = new Map<string, SyncPartner>();
    for (const p of rel?.syncPoints ?? []) {
        if (!p.partnerProduct) { continue; }
        const partner = byProduct.get(p.partnerProduct) ?? { product: p.partnerProduct, release: p.partnerRelease, points: [] };
        partner.release = partner.release ?? p.partnerRelease;
        partner.points.push({ id: p.id, sections: [...p.sharedSections] });
        byProduct.set(p.partnerProduct, partner);
    }
    return [...byProduct.values()];
}

function git(dir: string, args: string[], env?: Record<string, string>): { code: number; stdout: string; stderr: string } {
    const r = spawnSync('git', args, { cwd: dir, encoding: 'utf8', ...(env ? { env: { ...process.env, ...env } } : {}) });
    return { code: r.status ?? 1, stdout: r.stdout ?? '', stderr: r.stderr ?? '' };
}

/** Whether the current send runs inside a process step: a queued position of a todo's process, or a release lane. */
function inProcessStep(): boolean {
    try {
        // The user's own action (a page's button) writes without the ask.
        if ((require('../services/tool-execution-context') as typeof import('../services/tool-execution-context')).isUserAction()) { return true; }
        if ((require('../services/processRunContext') as typeof import('../services/processRunContext')).currentProcessRun()?.process) { return true; }
        return (require('../services/queueRoleContext') as typeof import('../services/queueRoleContext')).currentQueueRole()?.run?.startsWith('rel-') === true;
    } catch { return false; }
}

async function confirmWrite(summary: string): Promise<boolean> {
    const vscode = require('vscode') as typeof import('vscode');
    return (await vscode.window.showWarningMessage(`Let the release tool ${summary}?`, { modal: true, detail: 'Inside a process step (a release lane, or a queued step of a todo\'s process) it writes without asking.' }, 'Write it')) === 'Write it';
}

async function openMd(abs: string): Promise<void> {
    const { OPEN_IN_MD_BROWSER_TOOL } = require('./md-browser-tools') as typeof import('./md-browser-tools');
    await OPEN_IN_MD_BROWSER_TOOL.execute({ filePath: abs, preserveFocus: true });
}

async function askMd(abs: string, buttons: Array<{ id: string; label: string }>, title: string): Promise<string | null> {
    const { ASK_IN_MD_BROWSER_TOOL } = require('./ask-in-md-browser-tool') as typeof import('./ask-in-md-browser-tool');
    const answer = JSON.parse(await ASK_IN_MD_BROWSER_TOOL.execute({ filePath: abs, buttons, title, keepFile: true })) as { button?: string | null };
    return answer.button ?? null;
}

/** A project listing of a root and the workspaces nested below it, unmanaged clones left out (repository-tools.ts). */
export type TreeLister = (root: string) => Promise<{ ok: boolean; projects?: Array<{ id: string; absolutePath: string }> }>;

/**
 * The folders of buildkit projects by id. Why the tree listing: a product's projects usually live in a workspace
 * folder nested below the Tom root (its own buildkit_master.yaml), which buildkit's listing of the root skips.
 */
export async function projectFolders(root: string, ids: string[], list?: TreeLister): Promise<string[]> {
    const lister: TreeLister = list
        ?? ((r) => (require('./repository-tools') as typeof import('./repository-tools')).listWindowTreeProjects(r));
    const listing = await lister(root);
    const projects = listing.ok ? listing.projects ?? [] : [];
    return ids.flatMap((id) => projects.filter((p) => p.id === id).map((p) => p.absolutePath));
}

/** The release todo of `release` in `quest` with its tom_specs phase. */
function releaseTodo(quest: string, release: string): { id: string; phase?: string } | undefined {
    const { liveTodoResolver } = require('../services/todoResolverLive') as typeof import('../services/todoResolverLive');
    const t = liveTodoResolver().liveEntries(quest).find((x) => x.entry.group_kind === 'release' && x.entry.release === release);
    if (!t) { return undefined; }
    const { liveReleasePhase } = require('./release-takein-tools') as typeof import('./release-takein-tools');
    const phase = liveReleasePhase(quest, release);
    return { id: String(t.entry.id), ...(phase ? { phase } : {}) };
}

/** The live deps of the release-wide tools on `base`. */
export function liveReleaseWideDeps(base: SpecReleaseDeps): ReleaseWideDeps {
    return {
        ...base,
        quests: () => questIds(base.release.questsRoot),
        repositoryOf: liveRepositoryOf,
        syncPartners: (r) => syncPartners(base, r),
        candidates: (require('./releaseCandidatesLive') as typeof import('./releaseCandidatesLive')).liveCandidatePorts(),
        releaseTodo,
        projectFolders: (ids) => projectFolders(base.release.root, ids),
        gitTop: (abs) => { const r = git(abs, ['rev-parse', '--show-toplevel']); return r.code === 0 ? r.stdout.trim() : undefined; },
        scratchRoot: () => path.join(base.wsRoot, 'ztmp'),
        openMd,
        askMd,
        inProcessStep,
        confirmWrite,
        now: () => new Date(),
        migration: () => liveMigrationPorts(base),
    };
}

/**
 * Put a moved folder back (the migration's undo): `movedTo` renamed to `original`, or, when `original` exists again,
 * every entry it lacks moved into it, folder by folder. Ignored files go with the folder they are in.
 */
export function moveTreeBack(movedTo: string, original: string): void {
    if (!fs.existsSync(original)) {
        fs.mkdirSync(path.dirname(original), { recursive: true });
        fs.renameSync(movedTo, original);
        return;
    }
    if (!fs.statSync(movedTo).isDirectory() || !fs.statSync(original).isDirectory()) { return; }
    for (const name of fs.readdirSync(movedTo)) {
        moveTreeBack(path.join(movedTo, name), path.join(original, name));
    }
}

// ---------------------------------------------------------------------------
// The migration's ports
// ---------------------------------------------------------------------------

function liveMigrationPorts(base: SpecReleaseDeps): RootMigrationPorts | undefined {
    const { root, questsRoot, windowQuest } = base.release;
    if (!root || !questsRoot) { return undefined; }
    const { resolveProductRef, readQuestProducts } = require('../utils/questProducts') as typeof import('../utils/questProducts');
    const positions = require('../managers/todoProcessPositions') as typeof import('../managers/todoProcessPositions');
    const todos = require('../managers/questTodoManager') as typeof import('../managers/questTodoManager');
    // eslint-disable-next-line @typescript-eslint/naming-convention -- the class
    const { PromptQueueManager } = require('../managers/promptQueueManager') as typeof import('../managers/promptQueueManager');
    const { itemRun } = require('../utils/queueLanes') as typeof import('../utils/queueLanes');
    const sessions = require('../services/agentSdkSessionStore') as typeof import('../services/agentSdkSessionStore');
    const memory = (require('../services/memory-service') as typeof import('../services/memory-service')).TwoTierMemoryService.instance;
    const { toolPort } = require('./toolPorts') as typeof import('./toolPorts');
    const queue = (): InstanceType<typeof PromptQueueManager> | undefined => { try { return PromptQueueManager.instance; } catch { return undefined; } };
    const aiRoot = path.dirname(questsRoot);
    let scratchDir: string | undefined;
    const sessionFolder = (quest: string): string => memory.agentSdkSessionsFolder(quest);
    let laneQuest = windowQuest ?? '';
    const leasePorts = (): ReturnType<typeof import('./leasesLive').liveReleaseLeasePorts> => (require('./leasesLive') as typeof import('./leasesLive')).liveReleaseLeasePorts();
    const lease = require('../services/releaseLease') as typeof import('../services/releaseLease');
    return {
        root,
        aiRoot,
        questFolder: (quest) => path.join(questsRoot, quest),
        product: (ref) => {
            const r = resolveProductRef(ref, { questsRoot, windowQuest, root });
            if (!r.ok) { return { code: r.code, error: r.error }; }
            laneQuest = r.quest;
            return { quest: r.quest, id: r.product, name: r.name, ...(r.absoluteFolder ? { folder: r.absoluteFolder, folderRel: r.folder } : {}) };
        },
        repositoryOf: liveRepositoryOf,
        exists: (abs) => fs.existsSync(abs),
        stateFiles: (quest) => {
            const { legacyStateFilesAmong } = require('../utils/legacyProcessStateFiles') as typeof import('../utils/legacyProcessStateFiles');
            const { questConfigFolder } = require('../utils/questConfigFiles') as typeof import('../utils/questConfigFiles');
            try { return legacyStateFilesAmong(quest, fs.readdirSync(questConfigFolder(path.join(questsRoot, quest)))); } catch { return []; }
        },
        processTodos: (quest) => positions.listTodoProcesses(quest).filter((r) => r.process === 'tom_specs').map((r) => ({
            todoId: r.todoId, title: r.title, run: r.run, phase: r.levels[0]?.phase ?? '', step: r.levels[0]?.step ?? '', completed: r.levels[0]?.completed === true, variables: r.variables,
        })),
        processPhases: () => {
            // eslint-disable-next-line @typescript-eslint/naming-convention -- the class
            const { ProcessStateStore } = require('../managers/processStateStore') as typeof import('../managers/processStateStore');
            const def = ProcessStateStore.instance?.list().find((e) => e.id === 'tom_specs')?.definition;
            return (def?.phases ?? []).map((p) => ({ id: p.id, steps: p.steps.map((s) => s.id) }));
        },
        laneBusy: (run) => (queue()?.items ?? []).some((i) => itemRun(i) === run && (i.status === 'pending' || i.status === 'sending')),
        openTodoTags: (quest) => todos.readAllTodosShared(quest).filter((t) => t.status !== 'completed' && t.status !== 'cancelled').map((t) => (Array.isArray(t.tags) ? t.tags.map(String) : [])),
        productsOf: (quest) => readQuestProducts(questsRoot, quest).map((p) => ({ id: p.id, name: p.name, ...(p.folder ? { folder: p.folder } : {}) })),
        git,
        writeFile: (abs, text) => { fs.mkdirSync(path.dirname(abs), { recursive: true }); fs.writeFileSync(abs, text); },
        readFile: (abs) => fs.readFileSync(abs, 'utf8'),
        removeTree: (abs) => fs.rmSync(abs, { recursive: true, force: true }),
        scratch: () => {
            if (!scratchDir) {
                const now = new Date();
                const yymmdd = `${String(now.getFullYear()).slice(2)}${String(now.getMonth() + 1).padStart(2, '0')}${String(now.getDate()).padStart(2, '0')}`;
                scratchDir = path.join(base.wsRoot, 'ztmp', `${laneQuest || 'quest'}_${yymmdd}_spec-root-migrate`);
                fs.mkdirSync(scratchDir, { recursive: true });
            }
            return scratchDir;
        },
        cleanup: () => { if (scratchDir) { fs.rmSync(scratchDir, { recursive: true, force: true }); } },
        claimLease: async (product, line, owner) => {
            const p = leasePorts();
            if (!p) { return { ok: false, code: 'notCoordinated', error: 'The leases are not available in this window.' }; }
            const r = await lease.claimReleaseLease(p, product, line, owner);
            return r.ok ? { ok: true } : { ok: false, code: r.code, error: r.error, ...(r.code === 'held' ? { holder: r.holder } : {}) };
        },
        releaseLease: async (product, line, owner) => {
            const p = leasePorts();
            if (p) { await lease.releaseReleaseLease(p, product, line, owner, 'the spec root migration was undone'); }
        },
        runMigrate: async (args, cwd, options) => {
            // The migration's own limit (two hours) and its progress lines, not a check's five minutes (spec-checks.ts).
            const { readSpecJsonRun, runSpecRootMigrate } = require('../services/spec-checks') as typeof import('../services/spec-checks');
            return readSpecJsonRun('root-migrate', await runSpecRootMigrate([...args, '--json'], { cwd, ...(options?.signal ? { signal: options.signal } : {}), ...(options?.onProgress ? { onProgress: options.onProgress } : {}) }));
        },
        withProgress: async (title, task) => {
            const vscode = require('vscode') as typeof import('vscode');
            return vscode.window.withProgress({ location: vscode.ProgressLocation.Notification, title, cancellable: true }, async (progress, token) => {
                const abort = new AbortController();
                const sub = token.onCancellationRequested(() => abort.abort());
                try { return await task((message) => progress.report({ message }), abort.signal); } finally { sub.dispose(); }
            });
        },
        moveBack: (movedTo, original) => moveTreeBack(movedTo, original),
        todoFile: (quest, todoId) => {
            const { liveTodoResolver } = require('../services/todoResolverLive') as typeof import('../services/todoResolverLive');
            const t = liveTodoResolver().find(quest, todoId);
            return t ? path.join(questsRoot, quest, t.fileName) : undefined;
        },
        writeReleaseFields: (quest, todoId, f) => {
            // eslint-disable-next-line @typescript-eslint/naming-convention -- the todo schema's key
            todos.updateTodo(quest, todoId, { title: f.title, description: f.description, group_kind: f.groupKind, release: f.release, product: f.product } as Parameters<typeof todos.updateTodo>[2]);
        },
        dateCode: () => (require('../utils/idPrefix') as typeof import('../utils/idPrefix')).buildIdPrefix(new Date()),
        todoFiles: () => {
            // Every quest's todo files: a rename rewrites references across quests (questTodoManager renameQuestTodo).
            const out: string[] = [];
            let quests: string[] = [];
            try { quests = fs.readdirSync(questsRoot); } catch { quests = []; }
            for (const q of quests) {
                let names: string[] = [];
                try { names = fs.readdirSync(path.join(questsRoot, q)); } catch { continue; }
                for (const n of names) { if (n.endsWith('.todo.yaml')) { out.push(path.join(questsRoot, q, n)); } }
            }
            return out;
        },
        renameTodo: (quest, from, to) => {
            const r = todos.renameQuestTodo(quest, from, to);
            return r.ok ? { ok: true } : { ok: false, reason: r.reason };
        },
        writeProcessEntry: (quest, todoId, run, variables) => {
            const key = { quest, todoId, process: 'tom_specs' };
            const record = positions.readTodoProcess(key);
            if (!record) { throw new Error(`${todoId} carries no tom_specs process`); }
            positions.writeTodoProcess(key, record.levels, { run, at: new Date().toISOString(), by: 'tomAi_migrateSpecRoot' });
            positions.writeTodoProcessVariables(key, variables);
        },
        readRelease: (quest, todoId) => {
            // eslint-disable-next-line @typescript-eslint/naming-convention -- the todo schema's key
            const t = todos.findTodoById(quest, todoId) as unknown as { group_kind?: string; release?: string } | undefined;
            const record = positions.readTodoProcess({ quest, todoId, process: 'tom_specs' });
            return t ? { groupKind: t.group_kind, release: t.release, ...(record ? { run: record.run } : {}) } : undefined;
        },
        laneSnapshot: (quest, run, todoId) => ({
            otherTodos: positions.listTodoProcesses(quest).filter((r) => r.run === run && r.todoId !== todoId && r.levels[0]?.completed !== true).map((r) => r.todoId),
            items: (queue()?.items ?? []).map((i) => ({
                id: i.id, run: itemRun(i),
                ofTodo: i.processRun?.todoId === todoId || (i.process as { todo?: string } | undefined)?.todo === todoId || i.todoIdPattern === todoId,
                // A finished item of an earlier step keeps no other todo in the lane (specmig2).
                ...(i.status === 'sent' || i.status === 'chat-sent' ? { finished: true } : {}),
            })),
            sessions: sessions.listSessions(sessionFolder(quest)).map((s) => s.name),
        }),
        lane: {
            moveQueueLane: (from, to, ids, settings) => queue()?.moveQueueLane(from, to, ids, settings),
            renameSession: (from, to) => sessions.renameSession(sessionFolder(laneQuest), from, to),
            renameChatVariables: (from, to) => {
                try { (require('../managers/chatVariablesStore') as typeof import('../managers/chatVariablesStore')).ChatVariablesStore.instance.renameRunSet(from, to); } catch { /* not initialised */ }
            },
        },
        mdPanels: () => {
            try { return toolPort('mdBrowserController').registry.entries().filter((e) => e.filePath).map((e) => ({ panelId: e.panelId, file: e.filePath })); } catch { return []; }
        },
        closePanels: (ids) => { try { toolPort('mdBrowserController').close(ids); } catch { /* no MD Browser */ } },
        openPanel: (abs) => { try { toolPort('mdBrowserController').open(abs, { live: false, preserveFocus: true }); } catch { /* no MD Browser */ } },
        inProcessStep,
        confirm: confirmWrite,
    };
}
