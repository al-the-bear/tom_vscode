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
 *   fixes; {@link fixFlow} applies the git-free ones (`applyQuestFix`) and
 *   the ones that run git or the format migration (utils/questCheckFixes.ts),
 *   asking first before a folder is deleted (its file count) or a quest is
 *   migrated (the migration's dry run).
 *
 * - **New quest** (folder, single-quest repo, multi-quest repo) and **Add
 *   quest** (an existing single-quest repository, or quests of a multi-quest
 *   repository): {@link newQuestFlow} / {@link addQuestFlow} ask through a
 *   {@link QuestDialog}, then run utils/questCheckout.ts and offer to open
 *   the quest's window.
 *
 * - **Status / Pull / Push** of the selected repo-based quests, **Set up this
 *   machine** and **Remove…** (from this workspace, or from this machine):
 *   {@link syncFlow}, {@link setUpFlow}, {@link removeFlow} over
 *   utils/questSync.ts; each quest's outcome is shown on its row until the
 *   next action.
 *
 * - **Migrate…** the selected folder quests into a single-quest repository
 *   each or one multi-quest repository, with their history
 *   ({@link migrateFlow} over utils/questMigrate.ts).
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
import {
    addMultiQuests, addRepoQuest, aiRemoteOwner, defaultQuestRunners, listMultiRepoQuests, newFolderQuest, newMultiQuest,
    newQuestIdProblem, newRepoQuest, type QuestActionResult, type QuestRunners,
} from '../utils/questCheckout';
import { QUEST_ID_PATTERN, defaultQuestName } from '../utils/questScaffold';
import { applyQuestGitFix, countFiles, formatDryRunLines, questFormatDryRun, type QuestMigrationContext } from '../utils/questCheckFixes';
import { GIT_QUEST_FIXES } from '../utils/questRegistry';
import { hostSlugOf } from '../utils/hostSlug';
import { migrateFolderQuests, type MigrationTarget } from '../utils/questMigrate';
import { questPull, questPush, questStatus, questsToSetUp, removeFromMachine, setUpThisMachine, type QuestOutcome } from '../utils/questSync';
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
    /** git and gh for New quest and Add quest (asynchronous: a clone must not block the extension host). */
    runners: QuestRunners;
    /** What the format migration of one quest needs from the window (host, its lock); none: that fix is refused. */
    migration?(): QuestMigrationContext | undefined;
    /** Where Migrate… makes its scratch clones (default: the workspace folder's `ztmp/`). */
    scratchDir?(): string | undefined;
}

export const liveQuestManagementDeps: QuestManagementDeps = {
    aiRoot: () => WsPaths.aiRoot,
    workspace: () => windowAiWorkspaceName(),
    workspaceRoot: () => layoutWorkspaceFolder(),
    shortDescription: (q) => questShortDescription(q),
    git: defaultGitRunner,
    runners: defaultQuestRunners,
    migration: () => {
        // eslint-disable-next-line @typescript-eslint/no-require-imports
        const { migrationWindowIdentity } = require('./aiFormatCheck-handler.js') as typeof import('./aiFormatCheck-handler');
        const root = layoutWorkspaceFolder();
        let userConfigPath: string | undefined;
        // eslint-disable-next-line @typescript-eslint/no-require-imports
        try { userConfigPath = (require('../utils/tomAiConfiguration.js') as typeof import('../utils/tomAiConfiguration')).TomAiConfiguration.instance.userGlobalConfigPath; } catch { /* not started */ }
        return {
            hostSlug: hostSlugOf(), ...migrationWindowIdentity(),
            ...(root ? { workspaceConfigPath: path.join(root, '.tom', 'tom_vscode_extension.json') } : {}),
            ...(userConfigPath ? { userConfigPath } : {}),
        };
    },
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
    /** The outcome of the last Status / Pull / Push / Set up / Remove for this quest. */
    outcome?: { ok: boolean; message: string };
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
export function questManagementState(d: QuestManagementDeps, message?: string, error?: string, outcomes?: ReadonlyMap<string, { ok: boolean; message: string }>): QuestManagementState {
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
            ...(outcomes?.has(entry.id) ? { outcome: outcomes.get(entry.id)! } : {}),
        };
    });
    const findings = checkQuests(aiRoot, workspace, d.git).map((f): QuestFindingRow => ({ ...f, fixLabels: f.fixes.map((fix) => ({ fix, label: QUEST_FIX_LABELS[fix] })) }));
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
                if (GIT_QUEST_FIXES.has(action.fix)) { return { error: `${QUEST_FIX_LABELS[action.fix]} runs git: fixFlow applies it.` }; }
                // The finding is looked up again: the view may show an older check.
                const finding = checkQuests(aiRoot, workspace, d.git).find((f) => f.kind === action.kind && f.quest === action.quest && f.fixes.includes(action.fix));
                if (!finding) { return { error: 'That finding is gone or has no such fix any more: the check ran again.' }; }
                return { message: applyQuestFix(aiRoot, finding, action.fix, workspace) };
            }
        }
    } catch (e) {
        return { error: e instanceof Error ? e.message : String(e) };
    }
}

// ---------------------------------------------------------------------------
// New quest and Add quest: the dialogs
// ---------------------------------------------------------------------------

export interface QuestPickItem { label: string; description?: string; detail?: string; value: string }

/** How the flows ask (the live one is VS Code's quick picks, input boxes and messages; a test scripts one). */
export interface QuestDialog {
    pick(items: QuestPickItem[], title: string): Promise<string | undefined>;
    pickMany(items: QuestPickItem[], title: string): Promise<string[] | undefined>;
    /** `validate` answers the problem with a value, undefined when it is fine. */
    input(o: { title: string; prompt: string; value?: string; validate?: (value: string) => string | undefined }): Promise<string | undefined>;
    /** A modal confirmation; true when `button` was chosen. */
    confirm(message: string, detail: string, button: string): Promise<boolean>;
    progress<T>(title: string, run: () => Promise<T>): Promise<T>;
    /** An information message with buttons; the button chosen. */
    info(message: string, buttons: string[]): Promise<string | undefined>;
    warn(message: string): void;
    openWindow(workspaceFile: string): Promise<void>;
}

export const OPEN_QUEST_WINDOW = 'Open the quest window';

export const liveQuestDialog: QuestDialog = {
    pick: async (items, title) => (await vscode.window.showQuickPick(items, { title, ignoreFocusOut: true }))?.value,
    pickMany: async (items, title) => (await vscode.window.showQuickPick(items, { title, canPickMany: true, ignoreFocusOut: true }))?.map((i) => i.value),
    input: (o) => Promise.resolve(vscode.window.showInputBox({ title: o.title, prompt: o.prompt, value: o.value, ignoreFocusOut: true, validateInput: o.validate ? (v) => o.validate!(v.trim()) ?? null : undefined }))
        .then((v) => (v === undefined ? undefined : v.trim())),
    confirm: async (message, detail, button) => (await vscode.window.showWarningMessage(message, { modal: true, detail }, button)) === button,
    progress: (title, run) => Promise.resolve(vscode.window.withProgress({ location: vscode.ProgressLocation.Notification, title, cancellable: false }, run)),
    info: async (message, buttons) => vscode.window.showInformationMessage(message, ...buttons),
    warn: (message) => { void vscode.window.showWarningMessage(message); },
    openWindow: async (file) => { await vscode.commands.executeCommand('vscode.openFolder', vscode.Uri.file(file), { forceNewWindow: true }); },
};

/** A quest id from a repository URL: its last segment without `.git` (and a `quest_` prefix), letters, digits and _ only. */
export function questIdFromUrl(url: string): string {
    const base = url.trim().replace(/\/+$/, '').split(/[/:]/).pop() ?? '';
    return base.replace(/\.git$/, '').replace(/^quest_/, '').replace(/[^A-Za-z0-9_]/g, '_');
}

/** Show what an action did, offering the quest's window when it has one. */
async function reportDone(dialog: QuestDialog, result: QuestActionResult): Promise<void> {
    const choice = await dialog.info(result.messages.join(' '), result.workspaceFile ? [OPEN_QUEST_WINDOW] : []);
    if (choice === OPEN_QUEST_WINDOW && result.workspaceFile) { await dialog.openWindow(result.workspaceFile); }
}

/** A repository on GitHub to create: owner (default `_ai`'s) and name, confirmed. Undefined when cancelled. */
async function askNewGithubRepository(d: QuestManagementDeps, dialog: QuestDialog, aiRoot: string, defaultName: string, what: string): Promise<{ owner: string; name: string } | undefined> {
    const valid = (v: string): string | undefined => (/^[A-Za-z0-9_.-]+$/.test(v) ? undefined : 'Letters, digits, _, . and - only.');
    const owner = await dialog.input({ title: `New quest: the GitHub owner of ${what}`, prompt: 'The user or organisation (default: the owner of _ai\'s remote)', value: (await aiRemoteOwner(aiRoot, d.runners)) ?? '', validate: valid });
    if (!owner) { return undefined; }
    const name = await dialog.input({ title: `New quest: the name of ${what}`, prompt: 'The repository name on GitHub', value: defaultName, validate: valid });
    if (!name) { return undefined; }
    const ok = await dialog.confirm(`Create the private GitHub repository ${owner}/${name}?`,
        `It is created with gh (private, GitHub Actions off) and the quest is pushed to it. A repository of that name must not exist yet.`, 'Create');
    return ok ? { owner, name } : undefined;
}

/** A multi-quest repository: one of quests.yaml's, or a new name with its URL (or a new GitHub repository). */
async function askMultiRepository(d: QuestManagementDeps, dialog: QuestDialog, aiRoot: string, allowCreate: boolean, defaultName: string):
    Promise<{ repo: string; url?: string; create?: { owner: string; name: string } } | undefined> {
    const repos = readQuestRegistry(aiRoot).registry.repos;
    const choice = await dialog.pick([
        ...Object.keys(repos).sort().map((name) => ({ label: name, description: repos[name].url, value: `repo:${name}` })),
        { label: '$(link) Another repository…', description: 'its URL', value: 'url' },
        ...(allowCreate ? [{ label: '$(github) A new GitHub repository…', description: 'private, Actions off, created after a confirmation', value: 'create' }] : []),
    ], 'The multi-quest repository');
    if (!choice) { return undefined; }
    if (choice.startsWith('repo:')) { return { repo: choice.slice(5) }; }
    const nameProblem = (v: string): string | undefined => (!QUEST_ID_PATTERN.test(v) ? 'Letters, digits and _ only.' : repos[v] ? `${v} is in quests.yaml already: pick it.` : undefined);
    if (choice === 'url') {
        const url = await dialog.input({ title: 'The repository\'s URL', prompt: 'e.g. git@github.com:owner/quests.git', validate: (v) => (v ? undefined : 'Enter the URL.') });
        if (!url) { return undefined; }
        const repo = await dialog.input({ title: 'Its name in quests.yaml', prompt: 'How quests.yaml names the repository (repos:)', value: questIdFromUrl(url), validate: nameProblem });
        return repo ? { repo, url } : undefined;
    }
    const repo = await dialog.input({ title: 'Its name in quests.yaml', prompt: 'How quests.yaml names the repository (repos:)', value: defaultName, validate: nameProblem });
    if (!repo) { return undefined; }
    const create = await askNewGithubRepository(d, dialog, aiRoot, repo, 'the multi-quest repository');
    return create ? { repo, create } : undefined;
}

/** New quest: the type, the id, name and purpose, the repository; then the action. Answers what to show in the view. */
export async function newQuestFlow(d: QuestManagementDeps, dialog: QuestDialog): Promise<{ message?: string; error?: string }> {
    const aiRoot = d.aiRoot();
    if (!aiRoot) { return { error: 'This window has no _ai folder.' }; }
    const type = await dialog.pick([
        { label: '$(folder) Folder quest', description: 'tracked in _ai', value: 'folder' },
        { label: '$(repo) Single-quest repository', description: 'a repository of its own', value: 'repo' },
        { label: '$(repo-forked) Multi-quest repository', description: 'a branch quest/<id> of a repository holding several quests', value: 'multi' },
    ], 'New quest: its type');
    if (!type) { return {}; }
    const id = await dialog.input({ title: 'New quest: its id', prompt: 'Letters, digits and _ (the folder _ai/quests/<id>/)', validate: (v) => newQuestIdProblem(aiRoot, v) });
    if (!id) { return {}; }
    const name = await dialog.input({ title: 'New quest: its name', prompt: 'The quest name', value: defaultQuestName(id) });
    if (name === undefined) { return {}; }
    const purpose = await dialog.input({ title: 'New quest: what it is for', prompt: 'One or two sentences (optional: its first todo defines it with you)' });
    if (purpose === undefined) { return {}; }
    const base = { id, name: name || defaultQuestName(id), purpose: purpose || undefined, workspace: d.workspace() };
    let run: () => Promise<QuestActionResult>;
    if (type === 'folder') {
        run = () => newFolderQuest(aiRoot, base);
    } else if (type === 'repo') {
        const source = await dialog.pick([
            { label: '$(link) An existing repository…', description: 'its URL; the branch must not exist yet', value: 'url' },
            { label: '$(github) A new GitHub repository…', description: 'private, Actions off, created after a confirmation', value: 'create' },
        ], 'New quest: the repository');
        if (!source) { return {}; }
        let url: string | undefined;
        let create: { owner: string; name: string } | undefined;
        if (source === 'url') {
            url = await dialog.input({ title: 'New quest: the repository\'s URL', prompt: 'e.g. git@github.com:owner/quest_x.git', validate: (v) => (v ? undefined : 'Enter the URL.') });
            if (!url) { return {}; }
        } else {
            create = await askNewGithubRepository(d, dialog, aiRoot, `quest_${id}`, 'the quest\'s repository');
            if (!create) { return {}; }
        }
        const branch = await dialog.input({ title: 'New quest: the branch', prompt: 'The branch the quest lives on (it must not exist yet)', value: 'main', validate: (v) => (v ? undefined : 'Enter the branch.') });
        if (!branch) { return {}; }
        run = () => newRepoQuest(aiRoot, { ...base, url, create, branch }, d.runners);
    } else {
        const repo = await askMultiRepository(d, dialog, aiRoot, true, 'quests');
        if (!repo) { return {}; }
        run = () => newMultiQuest(aiRoot, { ...base, ...repo }, d.runners);
    }
    try {
        const result = await dialog.progress(`New quest ${id}…`, run);
        void reportDone(dialog, result);
        return { message: result.messages.join(' ') };
    } catch (e) {
        return { error: `New quest ${id}: ${e instanceof Error ? e.message : String(e)}` };
    }
}

/** Add quest: an existing single-quest repository, or quests of a multi-quest repository. */
export async function addQuestFlow(d: QuestManagementDeps, dialog: QuestDialog): Promise<{ message?: string; error?: string }> {
    const aiRoot = d.aiRoot();
    if (!aiRoot) { return { error: 'This window has no _ai folder.' }; }
    const type = await dialog.pick([
        { label: '$(repo) A single-quest repository…', description: 'its URL and branch', value: 'repo' },
        { label: '$(repo-forked) Quests of a multi-quest repository…', description: 'its quest/* branches listed', value: 'multi' },
    ], 'Add an existing quest');
    if (!type) { return {}; }
    if (type === 'repo') {
        const url = await dialog.input({ title: 'Add quest: the repository\'s URL', prompt: 'e.g. git@github.com:owner/quest_x.git', validate: (v) => (v ? undefined : 'Enter the URL.') });
        if (!url) { return {}; }
        const branch = await dialog.input({ title: 'Add quest: the branch', prompt: 'The branch the quest lives on', value: 'main', validate: (v) => (v ? undefined : 'Enter the branch.') });
        if (!branch) { return {}; }
        const id = await dialog.input({ title: 'Add quest: its id here', prompt: 'The folder _ai/quests/<id>/', value: questIdFromUrl(url), validate: (v) => newQuestIdProblem(aiRoot, v) });
        if (!id) { return {}; }
        try {
            const result = await dialog.progress(`Add quest ${id}…`, () => addRepoQuest(aiRoot, { id, url, branch, workspace: d.workspace() }, d.runners));
            void reportDone(dialog, result);
            return { message: result.messages.join(' ') };
        } catch (e) {
            return { error: `Add quest ${id}: ${e instanceof Error ? e.message : String(e)}` };
        }
    }
    const repo = await askMultiRepository(d, dialog, aiRoot, false, 'quests');
    if (!repo) { return {}; }
    const url = repo.url ?? readQuestRegistry(aiRoot).registry.repos[repo.repo]?.url;
    if (!url) { return { error: `The repository ${repo.repo} has no URL.` }; }
    let available: string[];
    try {
        available = (await dialog.progress(`Listing the quests of ${repo.repo}…`, () => listMultiRepoQuests(url, d.runners, aiRoot)))
            .filter((id) => !newQuestIdProblem(aiRoot, id));
    } catch (e) {
        return { error: `Add quest: ${e instanceof Error ? e.message : String(e)}` };
    }
    if (!available.length) { return { message: `${repo.repo} has no quest/* branch that is not here already.` }; }
    const ids = await dialog.pickMany(available.map((id) => ({ label: id, description: `quest/${id}`, value: id })), `Add quests of ${repo.repo}`);
    if (!ids?.length) { return {}; }
    try {
        const outcomes = await dialog.progress(`Adding ${ids.length} quest${ids.length === 1 ? '' : 's'} of ${repo.repo}…`, () => addMultiQuests(aiRoot, { repo: repo.repo, url: repo.url, ids, workspace: d.workspace() }, d.runners));
        const failed = outcomes.filter((o): o is { ok: false; id: string; error: string } => !o.ok);
        const added = outcomes.filter((o): o is { ok: true } & QuestActionResult => o.ok);
        if (added.length === 1) { void reportDone(dialog, added[0]); }
        const message = [added.length ? `Added ${added.map((o) => o.id).join(', ')} from ${repo.repo}.` : '', ...failed.map((o) => `${o.id}: ${o.error}`)].filter(Boolean).join(' ');
        return failed.length ? { error: message } : { message };
    } catch (e) {
        return { error: `Add quest: ${e instanceof Error ? e.message : String(e)}` };
    }
}

// ---------------------------------------------------------------------------
// Check and fix: applying a fix
// ---------------------------------------------------------------------------

/**
 * Apply a fix of a finding: the finding is looked up again (the view may show an older check); a git-free fix
 * through {@link questManagementAction}; a folder's delete asked first with its file count, a format migration
 * with its dry run; the other git fixes with a progress notification.
 */
export async function fixFlow(d: QuestManagementDeps, dialog: QuestDialog, action: { kind: string; quest?: string; fix: QuestFix }): Promise<{ message?: string; error?: string }> {
    const aiRoot = d.aiRoot();
    if (!aiRoot) { return { error: 'This window has no _ai folder.' }; }
    if (!GIT_QUEST_FIXES.has(action.fix)) { return questManagementAction(d, { type: 'fix', ...action }); }
    const workspace = d.workspace();
    const finding = checkQuests(aiRoot, workspace, d.git).find((f) => f.kind === action.kind && f.quest === action.quest && f.fixes.includes(action.fix));
    if (!finding?.quest) { return { error: 'That finding is gone or has no such fix any more: the check ran again.' }; }
    const id = finding.quest;
    const label = QUEST_FIX_LABELS[action.fix].replace(/…$/, '');
    const migration = d.migration?.();
    if (action.fix === 'deleteFolder') {
        const files = countFiles(questFolder(aiRoot, id));
        const ok = await dialog.confirm(`Delete the folder quests/${id}/?`,
            `It holds ${files} file${files === 1 ? '' : 's'} and has no entry in quests.yaml. The folder is deleted from this machine and cannot be restored here; nothing in a git repository is deleted. A checkout with uncommitted changes, untracked files or commits on no remote is refused.`, 'Delete');
        if (!ok) { return {}; }
    } else if (action.fix === 'migrateFormat') {
        if (!migration) { return { error: 'The format migration needs this window: it is not available here.' }; }
        let lines: string[];
        try { lines = formatDryRunLines(questFormatDryRun(aiRoot, id, migration)); } catch (e) { return { error: `${label} ${id}: ${e instanceof Error ? e.message : String(e)}` }; }
        const ok = await dialog.confirm(`Migrate ${id} to format version 11?`,
            `The migration's dry run for ${id}:\n${lines.join('\n') || '(no change: only the format stamp)'}`, 'Migrate');
        if (!ok) { return {}; }
    }
    try {
        const message = await dialog.progress(`${label}: ${id}…`, () => applyQuestGitFix(aiRoot, finding, action.fix, { workspace, runners: d.runners, git: d.git, migration }));
        return { message };
    } catch (e) {
        return { error: `${label} ${id}: ${e instanceof Error ? e.message : String(e)}` };
    }
}

// ---------------------------------------------------------------------------
// Status / Pull / Push, Set up this machine, Remove
// ---------------------------------------------------------------------------

/** What a sync, set-up or remove action answers to the view: a summary and each quest's outcome. */
export interface QuestOutcomesResult {
    message?: string;
    error?: string;
    outcomes?: QuestOutcome[];
}

/** One line over several outcomes: how many went well, and the first that did not. */
function summarize(what: string, outcomes: QuestOutcome[]): QuestOutcomesResult {
    const failed = outcomes.filter((o) => !o.ok);
    const done = outcomes.length - failed.length;
    const line = `${what}: ${done} of ${outcomes.length} quest${outcomes.length === 1 ? '' : 's'} done${failed.length ? ` — ${failed.map((o) => `${o.id || 'quests.yaml'}: ${o.message}`).join('; ')}` : '.'}`;
    return failed.length ? { error: line, outcomes } : { message: line, outcomes };
}

/** Status, Pull or Push of the selected quests (each skipped one says why). */
export async function syncFlow(d: QuestManagementDeps, dialog: QuestDialog, kind: 'status' | 'pull' | 'push', ids: readonly string[]): Promise<QuestOutcomesResult> {
    const aiRoot = d.aiRoot();
    if (!aiRoot) { return { error: 'This window has no _ai folder.' }; }
    if (!ids.length) { return { error: 'Select the quests first.' }; }
    const label = { status: 'Status', pull: 'Pull', push: 'Push' }[kind];
    const run = { status: questStatus, pull: questPull, push: questPush }[kind];
    try {
        return summarize(label, await dialog.progress(`${label} of ${ids.length} quest${ids.length === 1 ? '' : 's'}…`, () => run(aiRoot, ids, d.runners, d.git)));
    } catch (e) {
        return { error: `${label}: ${e instanceof Error ? e.message : String(e)}` };
    }
}

/** Set up this machine: what is missing, confirmed, then made. */
export async function setUpFlow(d: QuestManagementDeps, dialog: QuestDialog): Promise<QuestOutcomesResult> {
    const aiRoot = d.aiRoot();
    if (!aiRoot) { return { error: 'This window has no _ai folder.' }; }
    const workspace = d.workspace();
    const missing = questsToSetUp(aiRoot, workspace);
    if (!missing.length) { return { message: 'Set up this machine: every repo-based quest this workspace picks is checked out here.' }; }
    const ok = await dialog.confirm(`Set up ${missing.length} quest${missing.length === 1 ? '' : 's'} on this machine?`,
        `Checked out here: ${missing.map((q) => `${q.id} (${q.type === 'repo' ? 'clone' : `worktree of ${q.repo}`})`).join(', ')}.`, 'Set up');
    if (!ok) { return {}; }
    try {
        return summarize('Set up this machine', await dialog.progress('Setting up this machine…', () => setUpThisMachine(aiRoot, workspace, d.runners, d.git)));
    } catch (e) {
        return { error: `Set up this machine: ${e instanceof Error ? e.message : String(e)}` };
    }
}

/** Remove the selected quests: from this workspace (the pick), or from this machine (the checkout, confirmed). */
/**
 * Migrate… the selected folder quests: the target (a single-quest repository each — an existing empty URL or a
 * new GitHub repository per quest — or one multi-quest repository), a confirmation naming what happens, then the
 * migration with each quest's outcome.
 */
export async function migrateFlow(d: QuestManagementDeps, dialog: QuestDialog, ids: readonly string[]): Promise<QuestOutcomesResult> {
    const aiRoot = d.aiRoot();
    if (!aiRoot) { return { error: 'This window has no _ai folder.' }; }
    if (!ids.length) { return { error: 'Select the folder quests first.' }; }
    const kind = await dialog.pick([
        { label: '$(repo) A single-quest repository each', description: 'branch main of a repository of its own', value: 'repo' },
        { label: '$(repo-forked) One multi-quest repository', description: 'a branch quest/<id> per quest', value: 'multi' },
    ], `Migrate ${ids.join(', ')} into`);
    if (!kind) { return {}; }
    let target: MigrationTarget;
    let where: string;
    if (kind === 'repo') {
        const quests: Record<string, { url?: string; create?: { owner: string; name: string } }> = {};
        for (const id of ids) {
            const source = await dialog.pick([
                { label: '$(link) An existing empty repository…', description: 'its URL; it must not have a branch main', value: 'url' },
                { label: '$(github) A new GitHub repository…', description: 'private, Actions off, created after a confirmation', value: 'create' },
            ], `Migrate ${id}: its repository`);
            if (!source) { return {}; }
            if (source === 'url') {
                const url = await dialog.input({ title: `Migrate ${id}: the repository's URL`, prompt: 'e.g. git@github.com:owner/quest_x.git', validate: (v) => (v ? undefined : 'Enter the URL.') });
                if (!url) { return {}; }
                quests[id] = { url };
            } else {
                const create = await askNewGithubRepository(d, dialog, aiRoot, `quest_${id}`, `${id}'s repository`);
                if (!create) { return {}; }
                quests[id] = { create };
            }
        }
        target = { kind: 'repo', quests };
        where = ids.map((id) => `${id} → ${quests[id].url ?? `${quests[id].create!.owner}/${quests[id].create!.name} (new)`}`).join(', ');
    } else {
        const repo = await askMultiRepository(d, dialog, aiRoot, true, 'quests');
        if (!repo) { return {}; }
        target = { kind: 'multi', ...repo };
        where = `${repo.repo}${repo.url ? ` (${repo.url})` : repo.create ? ` (${repo.create.owner}/${repo.create.name}, new)` : ''}, a branch quest/<id> each`;
    }
    const ok = await dialog.confirm(`Migrate ${ids.length} folder quest${ids.length === 1 ? '' : 's'} into repositories?`,
        `${where}.\n\nPer quest: its history is split out of a fresh clone of _ai (git filter-repo, else git filter-branch) and pushed with the quest rules; then one _ai commit removes the folder from _ai and registers the quest in quests.yaml; the folder becomes the checkout, its machine-local files kept. `
        + 'Refused for a quest with uncommitted work in its folder. A refused _ai commit leaves _ai as it was. The _ai commits are not pushed: push _ai yourself.', 'Migrate');
    if (!ok) { return {}; }
    const root = d.workspaceRoot();
    const scratchDir = d.scratchDir?.() ?? (root ? path.join(root, 'ztmp') : path.join(aiRoot, '..', 'ztmp'));
    try {
        return summarize('Migrate', await dialog.progress(`Migrating ${ids.join(', ')}…`, () => migrateFolderQuests(aiRoot, ids, target, { workspace: d.workspace(), runners: d.runners, git: d.git, scratchDir })));
    } catch (e) {
        return { error: `Migrate: ${e instanceof Error ? e.message : String(e)}` };
    }
}

export async function removeFlow(d: QuestManagementDeps, dialog: QuestDialog, ids: readonly string[]): Promise<QuestOutcomesResult> {
    const aiRoot = d.aiRoot();
    if (!aiRoot) { return { error: 'This window has no _ai folder.' }; }
    if (!ids.length) { return { error: 'Select the quests first.' }; }
    const where = await dialog.pick([
        { label: '$(eye-closed) From this workspace', description: 'unpick: the quest stays everywhere else', value: 'workspace' },
        { label: '$(trash) From this machine', description: 'delete the checkout of a repo-based quest; nothing in git, the entry stays', value: 'machine' },
    ], `Remove ${ids.join(', ')}`);
    if (!where) { return {}; }
    if (where === 'workspace') { return questManagementAction(d, { type: 'unpick', ids: [...ids] }); }
    const ok = await dialog.confirm(`Remove ${ids.join(', ')} from this machine?`,
        'The checkout is deleted (a worktree with git worktree remove), with the quest\'s machine-local files in it (session storage, live trails, quest_refresh). '
        + 'Refused while it holds uncommitted changes, untracked files or commits on no remote. Nothing is deleted in git; quests.yaml keeps the entry, and Set up this machine checks it out again.', 'Remove');
    if (!ok) { return {}; }
    try {
        return summarize('Remove from this machine', await dialog.progress('Removing from this machine…', () => removeFromMachine(aiRoot, ids, d.runners)));
    } catch (e) {
        return { error: `Remove from this machine: ${e instanceof Error ? e.message : String(e)}` };
    }
}

class QuestManagementViewProvider implements vscode.WebviewViewProvider {
    private view?: vscode.WebviewView;
    private watchers: vscode.FileSystemWatcher[] = [];
    private debounce?: ReturnType<typeof setTimeout>;
    /** The outcomes of the last Status / Pull / Push / Set up / Remove, per quest, until the next action. */
    private outcomes = new Map<string, { ok: boolean; message: string }>();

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
            void this.view.webview.postMessage({ type: 'state', state: questManagementState(this.deps, message, error, this.outcomes) });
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
                case 'fix': {
                    const r = await fixFlow(this.deps, liveQuestDialog, { kind: String(msg.kind ?? ''), ...(typeof msg.quest === 'string' ? { quest: msg.quest } : {}), fix: msg.fix as QuestFix });
                    this.post(r.message, r.error);
                    return;
                }
                case 'pick':
                case 'unpick':
                case 'allQuests': {
                    const action: QuestManagementAction = msg.type === 'allQuests' ? { type: 'allQuests' } : { type: msg.type, ids };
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
                case 'status':
                case 'pull':
                case 'push':
                case 'setUp':
                case 'remove':
                case 'migrate': {
                    const r = msg.type === 'setUp' ? await setUpFlow(this.deps, liveQuestDialog)
                        : msg.type === 'remove' ? await removeFlow(this.deps, liveQuestDialog, ids)
                            : msg.type === 'migrate' ? await migrateFlow(this.deps, liveQuestDialog, ids)
                            : await syncFlow(this.deps, liveQuestDialog, msg.type, ids);
                    if (r.outcomes) { this.outcomes = new Map(r.outcomes.filter((o) => o.id).map((o) => [o.id, { ok: o.ok, message: o.message }])); }
                    this.post(r.message, r.error);
                    return;
                }
                case 'newQuest':
                case 'addQuest': {
                    const r = msg.type === 'newQuest' ? await newQuestFlow(this.deps, liveQuestDialog) : await addQuestFlow(this.deps, liveQuestDialog);
                    this.post(r.message, r.error);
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
