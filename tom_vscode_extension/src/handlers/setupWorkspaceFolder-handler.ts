/**
 * "@T: Setup New Workspace Folder" (`tomAi.setupWorkspaceFolder`): unpack the
 * workspace template the VSIX carries (`resources/workspace_template.zip`,
 * scripts/build-workspace-template.cjs) into a folder the user picks, then say
 * what in the configuration to adapt and offer what to open.
 *
 * The template has two parts, `root/` and `workspace/` (02_wslayout-9); the
 * user chooses one of five setups (02_wslayout-10, vscimpb204, vscimpb204a):
 * - **a new root with a first workspace folder**: `root/` into the picked
 *   folder, `workspace/` into a subfolder named by the user, its `_ai` a link
 *   to the root's; the introduction quest's `.code-workspace` written, opened
 *   through the workspace folder's `_ai`;
 * - **a new root alone**: `root/` into the picked folder (its shared
 *   guidelines, `_ai`, `.tom/tom_root.yaml`); workspace folders are added below
 *   it later with the next setup;
 * - **a workspace folder in an existing root**: refused unless a folder above
 *   the picked one has `.tom/tom_root.yaml` (and an `_ai`); `workspace/` into
 *   the picked folder, its `_ai` linked to the root's; then the root's
 *   guidelines may be updated from the template (updateWorkspaceGuidelines-handler.ts);
 * - **a standalone workspace folder**: both parts into the picked folder
 *   (utils/workspaceSetup.ts standaloneEntries);
 * - **a clone of a workspace**: its root repository cloned into an empty folder
 *   (or the template's root part with a repos.yaml the user names), then the
 *   repo-based quests and the repositories of the list the user chooses, and
 *   the list's links (utils/workspaceClone.ts).
 * A new root, a standalone folder and a clone ask where the Agent State (`_ai`)
 * comes from: the template's, a clone of an Agent State repository, or a link
 * to a clone on this machine (the template's `_ai/` files are then left out).
 * The choices and each step done are written as the setup goes
 * (utils/setupProgress.ts, the extension's global storage); a setup that was
 * interrupted, or whose step failed, is offered at the next start: continue it
 * or start over.
 * The workspace part's root token is written as the path from the workspace
 * folder to its root. A template of one part is unpacked as it is. Each folder
 * written into records what the template wrote of its guidelines
 * (`.tom/workspace_template_files.json`), so a later update tells the user's
 * changes from the template's.
 *
 * The flow (`runSetupWorkspaceFolder`) talks to the user only through a
 * {@link SetupUi}; `vscodeSetupUi` is the one with VS Code's dialogs. Opening a
 * window is the flow's own step, so it is the same for every UI.
 *
 * Reached from the command palette, the minimal-mode placeholder panels and
 * the top of the Status Page (@WS too).
 */

import * as vscode from 'vscode';
import * as fs from 'fs';
import * as path from 'path';
import { readZip, type ZipEntry } from '../utils/zipArchive';
import {
    findRootAbove, folderEntries, isTwoPartTemplate, linkAi, partEntries, questCodeWorkspaceText, rootTokenFor, standaloneEntries, unpackReport, unpackSummary, unpackTemplate,
    workspaceNameProblem, type AiLinkResult, type DirLinkDeps, type ExistingFileChoice, type SetupKind, type UnpackResult,
} from '../utils/workspaceSetup';
import { SETUP_WORKSPACE_COMMAND } from '../utils/setupCommandIds';
import { aiMergeDriverSummary, checkAiMergeDrivers, setUpAiMergeDrivers, type AiMergeDriverReport } from '../utils/aiMergeDriverSetup';
import { recordTemplateFiles, runGuidelineUpdate, templateLevels, templateVersionOf, vscodeGuidelineUpdateUi, type GuidelineUpdateOutcome, type GuidelineUpdateUi } from './updateWorkspaceGuidelines-handler';
import {
    agentStateEntry, cloneableEntries, cloneInto, cloneRepoEntry, createRepoLinks, defaultRepositorySelection, entriesToClone, expandChosen, parseReposYaml, provideAgentState, readComposedRepos, REPOS_YAML,
    type AiSource, type CloneSource, type RepoLinkResult, type ReposEntry, type ReposManifest,
} from '../utils/workspaceClone';
import { SETUP_PROGRESS_FILE, SetupProgressStore, setupProgressSummary, type SetupProgress } from '../utils/setupProgress';
import { defaultQuestRunners, type QuestRunners } from '../utils/questCheckout';
import { isRepoBased, questFolder, readQuestRegistry, recordedQuestRepositories, syncIgnoreBlock, type QuestEntry } from '../utils/questRegistry';
import { readQuestRepositories } from '../utils/aiWorkspace';
import { setUpQuest } from '../utils/questSync';

export { SETUP_WORKSPACE_COMMAND };

/** The template inside the installed extension. */
export const TEMPLATE_ZIP = path.join('resources', 'workspace_template.zip');
/** The configuration in the unpacked folder: it carries the build machine's settings. */
export const TEMPLATE_CONFIG = path.join('.tom', 'tom_vscode_extension.json');
/** The introduction quest's workspace in the unpacked folder (when the template has the quest). */
export const INTRO_WORKSPACE = path.join('_ai', 'quests', 'tomai_introduction', 'tomai_introduction.code-workspace');

/** What to open once the folder is set up. */
export type OpenChoice = 'intro' | 'folder' | 'stay';

/** The user-facing steps of the setup. */
export interface SetupUi {
    /**
     * Which of the setups (a two-part template only); undefined when the
     * user closed the choice. A UI without it makes the standalone setup.
     */
    askSetupKind?(): Promise<SetupKind | undefined>;
    /** The first workspace folder's name below the new root; undefined when the user closed the box. */
    askWorkspaceName?(root: string): Promise<string | undefined>;
    /** The folder to set up; undefined when the user closed the dialog. */
    pickFolder(): Promise<string | undefined>;
    /** The folder is not empty: set up anyway? */
    confirmNonEmpty(folder: string, entries: string[]): Promise<boolean>;
    /** A file of the template exists in the folder. */
    askExisting(entryPath: string): Promise<ExistingFileChoice>;
    /** What was written, overwritten and skipped. */
    showReport(result: UnpackResult, folder: string): Promise<void>;
    /** The configuration carries the build machine's settings and paths. */
    showConfigNote(configFile: string): Promise<void>;
    /**
     * The `_ai` merge drivers are not all buildkit's (vscimpb142c, mergedrv1): register them for the `_ai`
     * repository (`local`, only offered when `_ai` is in one), for every repository (`global`), or not.
     * Optional: a UI without it skips the offer.
     */
    askMergeDrivers?(report: AiMergeDriverReport): Promise<'local' | 'global' | 'skip'>;
    /** What to open; `introAvailable` false leaves the introduction quest out. */
    askWhatToOpen(introAvailable: boolean): Promise<OpenChoice>;
    /**
     * A workspace folder added to an existing root: update the root's guidelines and skills from this template too? The
     * update shows its analysis and its choice through `guidelineUpdateUi`. Optional: a UI without it skips the offer.
     */
    askUpdateRootGuidelines?(root: string): Promise<boolean>;
    guidelineUpdateUi?: GuidelineUpdateUi;
    /**
     * An earlier setup did not end (vscimpb204a): continue it, or start over (it is forgotten); undefined when the
     * user closed the question (it stays). A UI without it starts over.
     */
    askResume?(progress: SetupProgress): Promise<'continue' | 'startOver' | undefined>;
    /**
     * Where a new root's (a standalone folder's, a clone's) Agent State comes from; `suggested` the Agent State
     * repository a cloned workspace's repos.yaml names. Undefined when the user closed the choice. A UI without it
     * takes the template's.
     */
    askAiSource?(suggested?: { url: string; branch?: string }): Promise<AiSource | undefined>;
    /** A workspace clone: the root repository to clone, or a repos.yaml to start from with the template. */
    askCloneSource?(): Promise<CloneSource | undefined>;
    /** A workspace clone: which repo-based quests to check out (`preselected` checked). A UI without it takes them all. */
    pickQuests?(quests: QuestEntry[], preselected: string[]): Promise<string[] | undefined>;
    /** A workspace clone: which repositories of the list to clone (`preselected` checked). A UI without it takes the preselected. */
    pickRepositories?(entries: ReposEntry[], preselected: string[]): Promise<string[] | undefined>;
    /** Run a long step with a progress notification. A UI without it runs the step as it is. */
    withProgress?<T>(title: string, task: (report: (message: string) => void) => Promise<T>): Promise<T>;
    showError(message: string): Promise<void>;
}

export type SetupOutcome =
    | { status: 'missingTemplate' | 'badTemplate'; error: string }
    | { status: 'noFolder' }
    | { status: 'noRoot'; folder: string; error: string }
    | { status: 'declined'; folder: string }
    | { status: 'cancelled'; folder: string; result: UnpackResult }
    /** A step failed (a clone, a link, repos.yaml): the progress stays, so the next start offers to continue it. */
    | { status: 'failed'; folder: string; step: string; error: string }
    | {
        status: 'done'; folder: string; result: UnpackResult; opened: OpenChoice; kind?: SetupKind; workspaceFolder?: string; aiLink?: AiLinkResult;
        rootGuidelines?: GuidelineUpdateOutcome; resumed?: boolean;
        /** Where the Agent State came from, one line (a new root, a standalone folder, a clone). */
        agentState?: string;
        /** A workspace clone: the quests checked out, the repositories cloned (or there already), the links. */
        quests?: string[]; repositories?: Array<{ path: string; state: 'cloned' | 'present' }>; links?: RepoLinkResult[];
    };

/** What the setup needs besides its UI. */
export interface SetupOptions {
    /** Its progress file (`setup_progress.json` in the extension's global storage); none: an interrupted setup cannot be continued. */
    progressFile?: string;
    /** git (the tests run it with a sandbox's configuration). */
    runners?: QuestRunners;
    /** How directory links are made (the tests: a Windows junction). */
    linkDeps?: DirLinkDeps;
}

/** The kinds that make a new Agent State home: a new root, a standalone folder, a clone. */
const OWN_AGENT_STATE: ReadonlySet<SetupKind> = new Set<SetupKind>(['root', 'rootOnly', 'standalone', 'clone']);

const isAiEntry = (e: ZipEntry): boolean => e.path === '_ai/' || e.path.startsWith('_ai/');

/** The entries of `entries` whose file differs from (or is missing in) `dir`: a continued setup does not ask about its own files again. */
function notYetOnDisk(entries: ZipEntry[], dir: string): ZipEntry[] {
    return entries.filter((e) => {
        if (e.path.endsWith('/')) { return true; }
        try { return !fs.readFileSync(path.join(dir, ...e.path.split('/'))).equals(e.data); } catch { return true; }
    });
}

/** The setup, start to end. */
export async function runSetupWorkspaceFolder(extensionPath: string, ui: SetupUi = vscodeSetupUi(), options: SetupOptions = {}): Promise<SetupOutcome> {
    const zipFile = path.join(extensionPath, TEMPLATE_ZIP);
    if (!fs.existsSync(zipFile)) {
        const error = `The workspace template is missing: ${zipFile} does not exist. `
            + 'This build of the extension was packaged without it; build the VSIX again (compile_and_install, or a create_*_vsix script).';
        await ui.showError(error);
        return { status: 'missingTemplate', error };
    }
    let all: ZipEntry[];
    try {
        all = readZip(fs.readFileSync(zipFile));
    } catch (e) {
        const error = `The workspace template ${zipFile} cannot be read: ${e instanceof Error ? e.message : String(e)}`;
        await ui.showError(error);
        return { status: 'badTemplate', error };
    }
    const runners = options.runners ?? defaultQuestRunners;
    const withProgress = ui.withProgress ?? (<T>(_title: string, task: (report: (message: string) => void) => Promise<T>): Promise<T> => task(() => undefined));

    // An earlier setup that did not end: continue it, or start over.
    const progress = new SetupProgressStore(options.progressFile);
    const earlier = progress.read();
    let resumed = false;
    if (earlier) {
        const answer = ui.askResume ? await ui.askResume(earlier) : 'startOver';
        if (!answer) { return { status: 'noFolder' }; }
        if (answer === 'continue') { resumed = true; } else { progress.forget(); }
    }
    progress.begin(resumed ? earlier : undefined);
    const chosen = progress.choices;
    /** The setup ended without being done to the end on purpose: nothing to continue. */
    const ended = <T extends SetupOutcome>(o: T): T => { progress.forget(); return o; };

    const twoParts = isTwoPartTemplate(all);
    let kind = chosen.kind;
    if (!kind && twoParts) {
        kind = ui.askSetupKind ? await ui.askSetupKind() : 'standalone';
        if (!kind) { return ended({ status: 'noFolder' }); }
        progress.choose('kind', kind);
    }
    // A workspace clone: where its root comes from, before the folder (a clone of the root needs an empty one).
    let cloneSource = chosen.clone;
    if (kind === 'clone' && !cloneSource) {
        cloneSource = ui.askCloneSource ? await ui.askCloneSource() : undefined;
        if (!cloneSource) { return ended({ status: 'noFolder' }); }
        progress.choose('clone', cloneSource);
    }

    const folder = chosen.folder ?? await ui.pickFolder();
    if (!folder) { return ended({ status: 'noFolder' }); }
    // A workspace folder in an existing root: refused outside one, before anything is written.
    let root = folder;
    if (kind === 'workspace') {
        const above = findRootAbove(folder);
        if (!above || !fs.existsSync(path.join(above, '_ai'))) {
            const error = above
                ? `${above} is a root (.tom/tom_root.yaml) without an _ai folder to link to: set the root up first (a new root with a first workspace folder).`
                : `${folder} is not inside a root: no folder above it has .tom/tom_root.yaml. Pick a folder inside a root, or set up a new root or a standalone workspace folder.`;
            await ui.showError(error);
            return ended({ status: 'noRoot', folder, error });
        }
        root = above;
    }
    if (!chosen.folder) {
        const existing = folderEntries(folder);
        if (existing.length > 0 && kind === 'clone' && cloneSource?.from === 'url') {
            const error = `${folder} is not empty: the root repository is cloned into an empty folder. Pick or create an empty one.`;
            await ui.showError(error);
            return ended({ status: 'declined', folder });
        }
        if (existing.length > 0 && !await ui.confirmNonEmpty(folder, existing)) {
            return ended({ status: 'declined', folder });
        }
        progress.choose('folder', folder);
    }
    // A new root: the first workspace folder's name.
    let wsFolder = folder;
    if (kind === 'root') {
        let name = chosen.workspaceName;
        if (name === undefined) {
            name = ui.askWorkspaceName ? await ui.askWorkspaceName(folder) : 'workspace';
            if (name === undefined || workspaceNameProblem(name)) { return ended({ status: 'declined', folder }); }
            progress.choose('workspaceName', name.trim());
        }
        wsFolder = path.join(folder, name.trim());
    }

    /** One step, done once: a failure keeps the progress (to be continued) and is shown. */
    const step = async (id: string, work: () => Promise<void> | void): Promise<{ step: string; error: string } | undefined> => {
        if (progress.isDone(id)) { return undefined; }
        try {
            await work();
            progress.markDone(id);
            return undefined;
        } catch (e) {
            const error = e instanceof Error ? e.message.trim() : String(e);
            progress.fail(`${id}: ${error}`);
            await ui.showError(`Setup New Workspace Folder stopped at ${id}: ${error}\n\nFix the cause and start the command again: it offers to continue where it stopped.`);
            return { step: id, error };
        }
    };
    const failed = (f: { step: string; error: string }): SetupOutcome => ({ status: 'failed', folder, ...f });

    // A workspace clone: the root repository, and its repository list.
    let manifest: ReposManifest | undefined;
    if (kind === 'clone' && cloneSource) {
        const source = cloneSource;
        const f = await step('rootClone', () => withProgress('Cloning the root repository', async () => {
            if (source.from === 'url') {
                await cloneInto(folder, source.url, runners.git, source.branch);
            } else {
                const target = path.join(folder, REPOS_YAML);
                if (!fs.existsSync(target)) { fs.copyFileSync(source.file, target); }
            }
        }));
        if (f) { return failed(f); }
        try {
            manifest = parseReposYaml(fs.readFileSync(path.join(folder, REPOS_YAML), 'utf8'));
        } catch (e) {
            const error = `${path.join(folder, REPOS_YAML)}: ${e instanceof Error ? e.message : String(e)}`;
            progress.fail(`reposYaml: ${error}`);
            await ui.showError(`The workspace's repository list cannot be read: ${error}`);
            return { status: 'failed', folder, step: 'reposYaml', error };
        }
    }

    // Where the Agent State comes from: the template's, a clone of a repository, or a link to a clone.
    let ai = chosen.ai;
    if (!ai && kind && OWN_AGENT_STATE.has(kind)) {
        const suggested = manifest ? agentStateEntry(manifest) : undefined;
        ai = ui.askAiSource ? await ui.askAiSource(suggested ? { url: suggested.url, ...(suggested.branch ? { branch: suggested.branch } : {}) } : undefined) : { kind: 'template' };
        if (!ai) { return ended({ status: 'declined', folder }); }
        progress.choose('ai', ai);
    }
    let agentState: string | undefined;
    if (ai && ai.kind !== 'template') {
        const source = ai;
        const f = await step('agentState', () => withProgress('The Agent State (_ai)', async () => {
            agentState = await provideAgentState(folder, source, runners.git, options.linkDeps);
        }));
        if (f) { return failed(f); }
        agentState ??= source.kind === 'clone' ? `a clone of ${source.url}` : `a link to ${source.target}`;
    } else if (ai) {
        agentState = 'the template\'s _ai';
    }
    const templateAi = !ai || ai.kind === 'template';
    const withoutAi = (entries: ZipEntry[]): ZipEntry[] => (templateAi ? entries : entries.filter((e) => !isAiEntry(e)));

    // What goes where.
    const plan: Array<{ entries: ZipEntry[]; dir: string }> = !twoParts
        ? [{ entries: all, dir: folder }]
        : kind === 'root'
            ? [{ entries: withoutAi(partEntries(all, 'root')), dir: folder }, { entries: partEntries(all, 'workspace', rootTokenFor(wsFolder, folder)), dir: wsFolder }]
            : kind === 'rootOnly'
                ? [{ entries: withoutAi(partEntries(all, 'root')), dir: folder }]
                : kind === 'workspace'
                    ? [{ entries: partEntries(all, 'workspace', rootTokenFor(folder, root)), dir: folder }]
                    : kind === 'clone'
                        // A cloned root keeps its own files: only the template's _ai, when it is the Agent State; from a repos.yaml, the root part.
                        ? cloneSource?.from === 'url'
                            ? (templateAi ? [{ entries: partEntries(all, 'root').filter(isAiEntry), dir: folder }] : [])
                            : [{ entries: withoutAi(partEntries(all, 'root')), dir: folder }]
                        : [{ entries: withoutAi(standaloneEntries(all)), dir: folder }];
    const templateVersion = templateVersionOf(all);
    let result: UnpackResult = { written: [], overwritten: [], skipped: [], cancelled: false };
    let forAll: ExistingFileChoice | undefined;
    for (const part of plan) {
        const rel = path.relative(folder, part.dir).split(path.sep).join('/');
        const prefix = rel ? `${rel}/` : '';
        if (progress.isDone(`unpack:${rel || '.'}`)) { continue; }
        const entries = resumed ? notYetOnDisk(part.entries, part.dir) : part.entries;
        const r = await unpackTemplate(entries, part.dir, async (p) => {
            if (forAll) { return forAll; }
            const choice = await ui.askExisting(`${prefix}${p}`);
            if (choice === 'overwriteAll' || choice === 'skipAll') { forAll = choice; }
            return choice;
        });
        // What the template wrote here (new and overwritten files): recorded, so a later update tells the user's changes.
        const byPath = new Map(part.entries.map((e) => [e.path, e.data]));
        recordTemplateFiles(part.dir, new Map([...r.written, ...r.overwritten].filter((p) => byPath.has(p)).map((p) => [p, byPath.get(p)!])), [], templateVersion);
        result = {
            written: [...result.written, ...r.written.map((p) => `${prefix}${p}`)],
            overwritten: [...result.overwritten, ...r.overwritten.map((p) => `${prefix}${p}`)],
            skipped: [...result.skipped, ...r.skipped.map((p) => `${prefix}${p}`)],
            cancelled: r.cancelled,
        };
        if (r.cancelled) { break; }
        progress.markDone(`unpack:${rel || '.'}`);
    }
    if (plan.length) { await ui.showReport(result, folder); }
    if (result.cancelled) { return ended({ status: 'cancelled', folder, result }); }

    // A workspace clone: the repo-based quests chosen, the repositories chosen, the links.
    let quests: string[] | undefined;
    let repositories: Array<{ path: string; state: 'cloned' | 'present' }> | undefined;
    let links: RepoLinkResult[] | undefined;
    if (kind === 'clone' && manifest) {
        const aiRoot = path.join(folder, '_ai');
        const read = readQuestRegistry(aiRoot);
        const repoQuests = read.registry.quests.filter(isRepoBased);
        quests = chosen.quests;
        if (!quests) {
            const ids = repoQuests.map((q) => q.id);
            quests = ids.length && ui.pickQuests ? await ui.pickQuests(repoQuests, ids) : ids;
            if (!quests) { return ended({ status: 'declined', folder }); }
            progress.choose('quests', quests);
        }
        for (const id of quests) {
            const entry = repoQuests.find((q) => q.id === id);
            if (!entry) { continue; }
            const f = await step(`quest:${id}`, () => withProgress(`Checking out the quest ${id}`, async () => {
                if (fs.existsSync(questFolder(aiRoot, id))) { return; }
                const outcome = await setUpQuest(aiRoot, entry, read.registry, runners);
                if (!outcome.ok) { throw new Error(outcome.message); }
            }));
            if (f) { return failed(f); }
        }
        if (quests.length) { syncIgnoreBlock(aiRoot, read.registry); }

        let chosenRepos = chosen.repos;
        const named = quests.flatMap((id) => {
            const recorded = recordedQuestRepositories(aiRoot, id);
            return recorded.length ? recorded : readQuestRepositories(path.join(aiRoot, 'quests'), id) ?? [];
        });
        if (!chosenRepos) {
            const preselected = defaultRepositorySelection(manifest, named);
            chosenRepos = ui.pickRepositories ? await ui.pickRepositories(cloneableEntries(manifest), preselected) : preselected;
            if (!chosenRepos) { return ended({ status: 'declined', folder }); }
            progress.choose('repos', chosenRepos);
        }
        repositories = [];
        // In passes: a workspace cloned in one adds its own list to the composed view, whose entries the next takes.
        const done = new Set<string>();
        for (;;) {
            const current = manifest;
            const toClone = entriesToClone(current, expandChosen(current, chosenRepos, named)).filter((e) => !done.has(e.path));
            if (!toClone.length) { break; }
            for (const [i, entry] of toClone.entries()) {
                done.add(entry.path);
                let state: 'cloned' | 'present' = 'present';
                const f = await step(`repo:${entry.path}`, () => withProgress(`Cloning ${i + 1} of ${toClone.length}: ${entry.path}`, async () => {
                    state = await cloneRepoEntry(folder, entry, runners.git);
                }));
                if (f) { return failed(f); }
                repositories.push({ path: entry.path, state });
            }
            if (!toClone.some((e) => e.kind === 'workspace')) { break; }
            try {
                manifest = readComposedRepos(folder);
            } catch (e) {
                const error = `${path.join(folder, REPOS_YAML)}: ${e instanceof Error ? e.message : String(e)}`;
                progress.fail(`reposYaml: ${error}`);
                await ui.showError(`The workspace's repository list cannot be read: ${error}`);
                return { status: 'failed', folder, step: 'reposYaml', error };
            }
        }
        const linkSpecs = manifest.links;
        const f = await step('links', () => { links = createRepoLinks(folder, linkSpecs, options.linkDeps); });
        if (f) { return failed(f); }
    }

    // The workspace folder's _ai: a link to the root's.
    let aiLink: AiLinkResult | undefined;
    if (kind === 'root' || kind === 'workspace') {
        try {
            aiLink = linkAi(wsFolder, root, options.linkDeps);
        } catch (e) {
            await ui.showError(`The workspace folder's _ai could not be linked to ${path.join(root, '_ai')}: ${(e as Error).message}`);
        }
    }
    // A workspace folder in an existing root: its root's guidelines and skills may be older than this template.
    let rootGuidelines: GuidelineUpdateOutcome | undefined;
    if (kind === 'workspace' && twoParts && ui.askUpdateRootGuidelines && ui.guidelineUpdateUi && await ui.askUpdateRootGuidelines(root)) {
        rootGuidelines = await runGuidelineUpdate(templateLevels(all, { root, workspaceFolder: folder, standalone: false }, 'root'), ui.guidelineUpdateUi, templateVersion);
    }
    // A new root: the introduction quest's workspace (the first quest), opened through the workspace folder's _ai.
    if (kind === 'root' || kind === 'rootOnly') {
        const questFolderPath = path.join(folder, path.dirname(INTRO_WORKSPACE));
        if (fs.existsSync(questFolderPath) && !fs.existsSync(path.join(folder, INTRO_WORKSPACE))) {
            fs.writeFileSync(path.join(folder, INTRO_WORKSPACE), questCodeWorkspaceText());
        }
    }

    const config = path.join(root, TEMPLATE_CONFIG);
    const clonedRoot = kind === 'clone' && cloneSource?.from === 'url';
    if (fs.existsSync(config) && kind !== 'workspace' && !clonedRoot) { await ui.showConfigNote(config); }

    // The _ai merge drivers (vscimpb142c): registered in git and bound in _ai/.gitattributes, if wanted.
    const aiRoot = path.join(root, '_ai');
    if (ui.askMergeDrivers && fs.existsSync(aiRoot)) {
        try {
            const report = checkAiMergeDrivers(aiRoot);
            if (!report.ok) {
                const scope = await ui.askMergeDrivers(report);
                if (scope !== 'skip') { setUpAiMergeDrivers(aiRoot, scope); }
            }
        } catch (e) {
            await ui.showError(`The _ai merge drivers were not registered: ${(e as Error).message}`);
        }
    }

    // Everything is in place: nothing left to continue.
    progress.forget();
    // The introduction quest is opened through the workspace folder (its _ai), so its window's folder is the workspace folder.
    const intro = path.join(wsFolder, INTRO_WORKSPACE);
    const introAvailable = fs.existsSync(intro);
    let opened = await ui.askWhatToOpen(introAvailable);
    if (opened === 'intro' && !introAvailable) { opened = 'stay'; }
    if (opened !== 'stay') {
        await vscode.commands.executeCommand('vscode.openFolder', vscode.Uri.file(opened === 'intro' ? intro : wsFolder), { forceNewWindow: true });
    }
    return {
        status: 'done', folder, result, opened, ...(kind ? { kind } : {}), ...(wsFolder !== folder ? { workspaceFolder: wsFolder } : {}), ...(aiLink ? { aiLink } : {}),
        ...(rootGuidelines ? { rootGuidelines } : {}), ...(resumed ? { resumed } : {}), ...(agentState ? { agentState } : {}),
        ...(quests ? { quests } : {}), ...(repositories ? { repositories } : {}), ...(links ? { links } : {}),
    };
}

// ── The VS Code dialogs ─────────────────────────────────────────────────────────

export const NON_EMPTY_CONTINUE = 'Set up anyway';
export const EXISTING_BUTTONS: Record<Exclude<ExistingFileChoice, 'cancel'>, string> = {
    overwrite: 'Overwrite',
    skip: 'Skip',
    overwriteAll: 'Overwrite All',
    skipAll: 'Skip All',
};
export const SHOW_FILE_LIST = 'Show the file list';
export const OPEN_CONFIG = 'Open the configuration';
export const OPEN_BUTTONS: Record<OpenChoice, string> = {
    intro: 'Open the introduction quest',
    folder: 'Open the folder',
    stay: 'Stay here',
};
export const SETUP_KIND_ITEMS: Array<{ kind: SetupKind; label: string; detail: string }> = [
    { kind: 'root', label: 'A new root with a first workspace folder', detail: 'The root (.tom with tom_root.yaml, the shared guidelines, _ai) in the folder you pick, the workspace folder in a subfolder, its _ai linked to the root\'s' },
    { kind: 'rootOnly', label: 'A new root alone', detail: 'The root (.tom with tom_root.yaml, the shared guidelines, _ai) in the folder you pick; add workspace folders below it later with “A workspace folder in an existing root”' },
    { kind: 'workspace', label: 'A workspace folder in an existing root', detail: 'The folder you pick must lie inside a root (a folder above it with .tom/tom_root.yaml); its _ai is linked to the root\'s; then you may update the root\'s guidelines from this template' },
    { kind: 'standalone', label: 'A standalone workspace folder', detail: 'Root and workspace folder in one: no tom_root.yaml, its own _ai and guidelines' },
    { kind: 'clone', label: 'Clone a workspace', detail: 'From a workspace\'s repository list (repos.yaml): its root repository, its Agent State, the repo-based quests and the repositories you choose, each workspace folder\'s _ai linked' },
];

export const AI_SOURCE_ITEMS: Array<{ kind: AiSource['kind']; label: string; detail: string }> = [
    { kind: 'template', label: 'A new Agent State from the template', detail: 'A fresh _ai: the template\'s roles, processes and schemas and the introduction quest' },
    { kind: 'clone', label: 'Clone an existing Agent State repository', detail: 'git clone <url> into _ai: the quests, todos and histories you keep in that repository' },
    { kind: 'link', label: 'Link an existing clone on this machine', detail: '_ai becomes a link to a clone of the Agent State you already have (a junction on Windows)' },
];
export const CLONE_SOURCE_ITEMS: Array<{ from: CloneSource['from']; label: string; detail: string }> = [
    { from: 'url', label: 'Clone the root repository', detail: 'git clone <url> into an empty folder: the root with its repos.yaml, guidelines and configuration' },
    { from: 'file', label: 'Start from the template with a repos.yaml', detail: 'The template\'s root part in the folder, with the repos.yaml you pick as its repository list' },
];
export const CONTINUE_SETUP = 'Continue the setup';
export const START_OVER = 'Start over';

/** Most names a dialog lists before "and N more". */
const LIST_LIMIT = 20;

function shortList(names: string[]): string {
    const shown = names.slice(0, LIST_LIMIT).map((n) => `• ${n}`);
    if (names.length > LIST_LIMIT) { shown.push(`… and ${names.length - LIST_LIMIT} more`); }
    return shown.join('\n');
}

/** The setup's steps as VS Code dialogs. A modal's own Cancel (or Escape) is the "Cancel" answer. */
export const UPDATE_ROOT_GUIDELINES = 'Update the root\'s guidelines and skills';

/** A git URL as the setup takes it: `git@host:path`, `https://`, `ssh://`, `file://`, or a local path. */
export function gitUrlProblem(url: string): string | undefined {
    const u = url.trim();
    if (!u) { return 'Give the repository\'s URL.'; }
    if (/\s/.test(u)) { return 'A URL holds no spaces.'; }
    return undefined;
}

export function vscodeSetupUi(): SetupUi {
    return {
        async askResume(progress) {
            const answer = await vscode.window.showInformationMessage(
                'An earlier setup did not end. Continue it?',
                { modal: true, detail: `${setupProgressSummary(progress).join('\n')}\n\nContinue goes on with the step after the last one done; Start over forgets it.` },
                CONTINUE_SETUP, START_OVER,
            );
            return answer === CONTINUE_SETUP ? 'continue' : answer === START_OVER ? 'startOver' : undefined;
        },
        async askAiSource(suggested) {
            const picked = await vscode.window.showQuickPick(
                AI_SOURCE_ITEMS.map((i) => ({ label: i.label, detail: i.kind === 'clone' && suggested ? `${i.detail} (the list names ${suggested.url})` : i.detail, source: i.kind })),
                { title: 'Setup New Workspace Folder: where the Agent State (_ai) comes from', placeHolder: 'Choose the Agent State', ignoreFocusOut: true },
            );
            if (!picked) { return undefined; }
            if (picked.source === 'template') { return { kind: 'template' }; }
            if (picked.source === 'clone') {
                const url = await vscode.window.showInputBox({
                    title: 'Setup New Workspace Folder: the Agent State repository', prompt: 'Its git URL (git@…, https://…, or a local path)',
                    value: suggested?.url ?? '', validateInput: (v) => gitUrlProblem(v) ?? null, ignoreFocusOut: true,
                });
                if (url === undefined) { return undefined; }
                const branch = suggested?.url === url.trim() ? suggested.branch : undefined;
                return { kind: 'clone', url: url.trim(), ...(branch ? { branch } : {}) };
            }
            const target = await vscode.window.showOpenDialog({ canSelectFolders: true, canSelectFiles: false, canSelectMany: false, openLabel: 'Link to this clone', title: 'Setup New Workspace Folder: the Agent State clone to link to' });
            return target?.[0] ? { kind: 'link', target: target[0].fsPath } : undefined;
        },
        async askCloneSource() {
            const picked = await vscode.window.showQuickPick(
                CLONE_SOURCE_ITEMS.map((i) => ({ label: i.label, detail: i.detail, from: i.from })),
                { title: 'Setup New Workspace Folder: the workspace to clone', placeHolder: 'Where its root comes from', ignoreFocusOut: true },
            );
            if (!picked) { return undefined; }
            if (picked.from === 'file') {
                const file = await vscode.window.showOpenDialog({ canSelectFolders: false, canSelectFiles: true, canSelectMany: false, filters: { yaml: ['yaml', 'yml'] }, openLabel: 'Use this list', title: 'Setup New Workspace Folder: the repos.yaml to clone from' });
                return file?.[0] ? { from: 'file', file: file[0].fsPath } : undefined;
            }
            const url = await vscode.window.showInputBox({
                title: 'Setup New Workspace Folder: the root repository', prompt: 'Its git URL (git@…, https://…, or a local path); it holds repos.yaml',
                validateInput: (v) => gitUrlProblem(v) ?? null, ignoreFocusOut: true,
            });
            if (url === undefined) { return undefined; }
            const branch = await vscode.window.showInputBox({ title: 'Setup New Workspace Folder: the root repository\'s branch', prompt: 'Empty: its default branch', ignoreFocusOut: true });
            if (branch === undefined) { return undefined; }
            return { from: 'url', url: url.trim(), ...(branch.trim() ? { branch: branch.trim() } : {}) };
        },
        async pickQuests(quests, preselected) {
            const picked = await vscode.window.showQuickPick(
                quests.map((q) => ({ label: q.id, description: q.type === 'multi' ? `multi-quest repository ${q.repo}` : q.url, picked: preselected.includes(q.id), id: q.id })),
                { title: 'Setup New Workspace Folder: the repo-based quests to check out', placeHolder: 'Unchecked quests can be checked out later in QUEST MANAGEMENT', canPickMany: true, ignoreFocusOut: true },
            );
            return picked?.map((p) => p.id);
        },
        async pickRepositories(entries, preselected) {
            const picked = await vscode.window.showQuickPick(
                entries.map((e) => ({ label: e.path, description: `${e.kind}${e.pin ? ` @ ${e.pin.slice(0, 10)}` : e.branch ? ` · ${e.branch}` : ''}`, detail: e.description, picked: preselected.includes(e.path), path: e.path })),
                { title: 'Setup New Workspace Folder: the repositories to clone', placeHolder: 'Checked: those your quests name; a repository inside another brings that one too', canPickMany: true, matchOnDetail: true, ignoreFocusOut: true },
            );
            return picked?.map((p) => p.path);
        },
        withProgress(title, task) {
            return Promise.resolve(vscode.window.withProgress({ location: vscode.ProgressLocation.Notification, title }, (p) => task((message) => p.report({ message }))));
        },
        guidelineUpdateUi: vscodeGuidelineUpdateUi(),
        async askUpdateRootGuidelines(root) {
            const answer = await vscode.window.showInformationMessage(
                'Update the root\'s guidelines and skills from this template too?',
                {
                    modal: true,
                    detail: `${root} was set up from an earlier template, perhaps: its shared guidelines (workspace_agents.md and the files its rules point to) and its skills (.claude/skills) may be older than this workspace folder's. The update shows first which files it would write, which you changed and keeps, and what the template no longer has; then you choose.`,
                },
                UPDATE_ROOT_GUIDELINES,
            );
            return answer === UPDATE_ROOT_GUIDELINES;
        },
        async askSetupKind() {
            const picked = await vscode.window.showQuickPick(
                SETUP_KIND_ITEMS.map((i) => ({ label: i.label, detail: i.detail, setup: i.kind })),
                { title: 'Setup New Workspace Folder: what to set up', placeHolder: 'Choose the setup', ignoreFocusOut: true },
            );
            return picked?.setup;
        },
        async askWorkspaceName(root) {
            return vscode.window.showInputBox({
                title: 'Setup New Workspace Folder: the first workspace folder',
                prompt: `The workspace folder's name: a subfolder of ${root}`,
                value: 'workspace',
                validateInput: (v) => workspaceNameProblem(v) ?? null,
                ignoreFocusOut: true,
            });
        },
        async pickFolder() {
            const picked = await vscode.window.showOpenDialog({
                canSelectFolders: true,
                canSelectFiles: false,
                canSelectMany: false,
                openLabel: 'Set up here',
                title: 'Setup New Workspace Folder: choose or create the folder',
            });
            return picked?.[0]?.fsPath;
        },
        async confirmNonEmpty(folder, entries) {
            const answer = await vscode.window.showWarningMessage(
                `${folder} is not empty.`,
                { modal: true, detail: `It holds:\n${shortList(entries)}\n\nFor every template file that already exists you are asked whether to overwrite it.` },
                NON_EMPTY_CONTINUE,
            );
            return answer === NON_EMPTY_CONTINUE;
        },
        async askExisting(entryPath) {
            const answer = await vscode.window.showWarningMessage(
                `${entryPath} already exists.`,
                { modal: true, detail: 'Overwrite it with the template\'s file, or keep it? "All" applies to every later file that exists; Cancel stops (the files written so far stay).' },
                ...Object.values(EXISTING_BUTTONS),
            );
            const choice = (Object.keys(EXISTING_BUTTONS) as Array<keyof typeof EXISTING_BUTTONS>).find((k) => EXISTING_BUTTONS[k] === answer);
            return choice ?? 'cancel';
        },
        async showReport(result, folder) {
            const detail = [
                result.overwritten.length > 0 ? `Overwritten:\n${shortList(result.overwritten)}` : '',
                result.skipped.length > 0 ? `Skipped:\n${shortList(result.skipped)}` : '',
            ].filter(Boolean).join('\n\n');
            const answer = await vscode.window.showInformationMessage(unpackSummary(result), { modal: true, detail: detail || undefined }, SHOW_FILE_LIST);
            if (answer === SHOW_FILE_LIST) {
                const doc = await vscode.workspace.openTextDocument({ language: 'markdown', content: unpackReport(result, folder) });
                await vscode.window.showTextDocument(doc, { preview: false });
            }
        },
        async showConfigNote(configFile) {
            const answer = await vscode.window.showWarningMessage(
                'The configuration comes from the machine the extension was built on.',
                {
                    modal: true,
                    detail: `${configFile} carries that machine's settings and paths. Adapt them to this one:\n`
                        + '• the bridge profiles\' paths (bridge.profiles)\n'
                        + '• the Dart binaries (bridge.executables)\n'
                        + '• the Local LLM endpoint\n'
                        + '• the environment variable holding your Anthropic API key',
                },
                OPEN_CONFIG,
            );
            if (answer === OPEN_CONFIG) {
                await vscode.window.showTextDocument(vscode.Uri.file(configFile), { preview: false });
            }
        },
        async askMergeDrivers(report) {
            const local = 'For this _ai repository';
            const global = 'For all repositories (global)';
            const buttons = report.repoRoot ? [local, global] : [global];
            const answer = await vscode.window.showInformationMessage(
                'Register Tom AI\'s _ai merge drivers in git?',
                {
                    modal: true,
                    detail: 'Git merges the _ai files (todos, trails, histories) with them when a pull brings two copies together; '
                        + 'without them it merges line by line and can lose entries. The rules go into _ai/.gitattributes.\n\n'
                        + aiMergeDriverSummary(report).join('\n'),
                },
                ...buttons,
            );
            return answer === local ? 'local' : answer === global ? 'global' : 'skip';
        },
        async askWhatToOpen(introAvailable) {
            const choices: OpenChoice[] = introAvailable ? ['intro', 'folder', 'stay'] : ['folder', 'stay'];
            const answer = await vscode.window.showInformationMessage(
                'The workspace folder is set up. What do you want to open?',
                {
                    modal: true,
                    detail: introAvailable
                        ? 'The introduction quest walks you through the extension. Both open in a new window.'
                        : 'The folder opens in a new window.',
                },
                ...choices.map((c) => OPEN_BUTTONS[c]),
            );
            return choices.find((c) => OPEN_BUTTONS[c] === answer) ?? 'stay';
        },
        async showError(message) {
            await vscode.window.showErrorMessage(message);
        },
    };
}

/** Register the command; called in full and in minimal mode (a folder without `.tom/` needs it most). */
export function registerSetupWorkspaceFolderCommand(context: vscode.ExtensionContext): void {
    context.subscriptions.push(vscode.commands.registerCommand(SETUP_WORKSPACE_COMMAND, async () => {
        await runSetupWorkspaceFolder(context.extensionPath, vscodeSetupUi(), { progressFile: path.join(context.globalStorageUri.fsPath, SETUP_PROGRESS_FILE) });
    }));
}
