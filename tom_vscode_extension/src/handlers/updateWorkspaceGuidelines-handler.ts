/**
 * "@T: Update Workspace Guidelines" (`tomAi.updateWorkspaceGuidelines`, vscimpb204): update the guidelines of the
 * window's workspace from the workspace template the extension carries (`resources/workspace_template.zip`).
 *
 * The levels: a root with a workspace folder below it gets the root's guidelines from the template's `root/` part
 * and the workspace folder's from its `workspace/` part (the root token written as the path between them); a
 * standalone folder gets both parts together (utils/workspaceSetup.ts standaloneEntries). Only the guidelines
 * folders are touched (utils/guidelineUpdate.ts).
 *
 * The flow: the analysis — per level, every file and what becomes of it — is shown first; then the choice:
 * **Update, keeping your changes** (the default), **Overwrite all**, **Overwrite all and delete unknown
 * guidelines**, or cancel. Then the files are written and deleted and each level's record
 * (`.tom/workspace_template_files.json`) is updated. Setup New Workspace Folder uses the same flow for the root
 * when it adds a workspace folder to an existing root ({@link runGuidelineUpdate} with the root level only).
 *
 * The flow talks to the user only through a {@link GuidelineUpdateUi}; `vscodeGuidelineUpdateUi` is VS Code's.
 */

import * as fs from 'fs';
import * as path from 'path';
import * as vscode from 'vscode';

import { readZip, type ZipEntry } from '../utils/zipArchive';
import { partEntries, rootTokenFor, standaloneEntries, WORKSPACE_TEMPLATE_ZIP } from '../utils/workspaceSetup';
import { getLayout } from '../utils/workspaceLayout';
import { UPDATE_WORKSPACE_GUIDELINES_COMMAND } from '../utils/setupCommandIds';
import {
    GUIDELINE_FOLDERS, TEMPLATE_FILES_MANIFEST, guidelineUpdateReport, isGuidelinePath, manifestAfter, parseManifest, planCounts, planGuidelineUpdate,
    type GuidelineFilePlan, type GuidelineUpdateMode, type TemplateFilesManifest,
} from '../utils/guidelineUpdate';

export { UPDATE_WORKSPACE_GUIDELINES_COMMAND };

/** One level the update covers: its folder and the template's guideline files for it. */
export interface GuidelineLevel {
    label: string;
    dir: string;
    template: Map<string, Buffer>;
}

/** What each mode does, counted over every level (the choice shows it). */
export interface ModeCounts {
    keepMine: { write: number; skip: number };
    overwriteAll: { write: number; overwritesYours: number };
    overwriteAllDeleteUnknown: { write: number; overwritesYours: number; delete: number };
}

export interface GuidelineUpdateUi {
    /** The analysis (Markdown) for the default mode, before anything is written. */
    showReport(markdown: string): Promise<void>;
    /** The choice; undefined: cancelled. */
    pickMode(counts: ModeCounts): Promise<GuidelineUpdateMode | undefined>;
    showDone(message: string): Promise<void>;
    showError(message: string): Promise<void>;
}

export type GuidelineUpdateOutcome =
    | { status: 'noTemplate' | 'noWorkspace'; error: string }
    | { status: 'upToDate' }
    | { status: 'cancelled' }
    | { status: 'done'; mode: GuidelineUpdateMode; written: string[]; deleted: string[]; kept: string[] };

/** The template's version (`root/.tom/workspace_template.json`), when it says. */
export function templateVersionOf(entries: readonly ZipEntry[]): number | undefined {
    const info = entries.find((e) => e.path === 'root/.tom/workspace_template.json');
    try { const v = JSON.parse(info?.data.toString('utf8') ?? '') as { version?: unknown }; return typeof v.version === 'number' ? v.version : undefined; } catch { return undefined; }
}

const guidelineFiles = (entries: readonly ZipEntry[]): Map<string, Buffer> =>
    new Map(entries.filter((e) => isGuidelinePath(e.path)).map((e) => [e.path, e.data]));

/**
 * The levels of a workspace: `root` and `workspaceFolder` as the layout has them. Standalone (or the root's own
 * window): one level from both parts; else the root from `root/` and the workspace folder from `workspace/`.
 * `only: 'root'` gives the root level alone.
 */
export function templateLevels(entries: readonly ZipEntry[], layout: { root: string; workspaceFolder: string; standalone: boolean }, only?: 'root'): GuidelineLevel[] {
    const twoParts = entries.some((e) => e.path.startsWith('root/')) && entries.some((e) => e.path.startsWith('workspace/'));
    if (!twoParts) { return [{ label: 'This folder', dir: layout.workspaceFolder, template: guidelineFiles(entries) }]; }
    if (layout.standalone || path.resolve(layout.root) === path.resolve(layout.workspaceFolder)) {
        return [{ label: layout.standalone ? 'This standalone folder' : 'The root', dir: layout.root, template: guidelineFiles(standaloneEntries(entries)) }];
    }
    const levels: GuidelineLevel[] = [{ label: 'The root', dir: layout.root, template: guidelineFiles(partEntries(entries, 'root')) }];
    if (only !== 'root') {
        levels.push({ label: 'This workspace folder', dir: layout.workspaceFolder, template: guidelineFiles(partEntries(entries, 'workspace', rootTokenFor(layout.workspaceFolder, layout.root))) });
    }
    return levels;
}

/** The guideline files a level's folder holds now (relative path → content), in the folders the template uses or the level has. */
export function readLocalGuidelines(dir: string): Map<string, Buffer> {
    const out = new Map<string, Buffer>();
    for (const folder of GUIDELINE_FOLDERS) {
        const visit = (rel: string): void => {
            let names: fs.Dirent[] = [];
            try { names = fs.readdirSync(path.join(dir, rel), { withFileTypes: true }); } catch { return; }
            for (const e of names) {
                if (e.name.startsWith('.') || e.name === '__pycache__') { continue; }
                const child = `${rel}/${e.name}`;
                if (e.isDirectory()) { visit(child); } else if (e.isFile()) { out.set(child, fs.readFileSync(path.join(dir, child))); }
            }
        };
        visit(folder);
    }
    return out;
}

export function readManifestOf(dir: string): TemplateFilesManifest | undefined {
    try { return parseManifest(fs.readFileSync(path.join(dir, TEMPLATE_FILES_MANIFEST), 'utf8')); } catch { return undefined; }
}

/** Record what the template wrote into `dir` (its guideline files among `written`), merged with the record there. */
export function recordTemplateFiles(dir: string, written: ReadonlyMap<string, Buffer>, deleted: readonly string[] = [], templateVersion?: number): void {
    const guidelines = new Map([...written].filter(([rel]) => isGuidelinePath(rel)));
    if (!guidelines.size && !deleted.length) { return; }
    const manifest = manifestAfter(readManifestOf(dir), guidelines, deleted, templateVersion);
    const file = path.join(dir, TEMPLATE_FILES_MANIFEST);
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, `${JSON.stringify(manifest, null, 2)}\n`);
}

/** The update over `levels`: analysis, choice, then the writes, the deletes and the records. */
export async function runGuidelineUpdate(levels: readonly GuidelineLevel[], ui: GuidelineUpdateUi, templateVersion?: number): Promise<GuidelineUpdateOutcome> {
    const state = levels.map((l) => ({ level: l, local: readLocalGuidelines(l.dir), manifest: readManifestOf(l.dir) }));
    const plansFor = (mode: GuidelineUpdateMode): GuidelineFilePlan[][] => state.map((s) => planGuidelineUpdate(s.level.template, s.local, s.manifest, mode));
    const keep = plansFor('keepMine');
    const all = plansFor('overwriteAll');
    const reset = plansFor('overwriteAllDeleteUnknown');
    const sum = (plans: GuidelineFilePlan[][], key: 'write' | 'skip' | 'delete' | 'changedLocally'): number => plans.reduce((n, p) => n + planCounts(p)[key], 0);
    if (sum(keep, 'write') + sum(keep, 'skip') + sum(reset, 'delete') === 0) {
        await ui.showDone('The workspace guidelines are up to date with this extension\'s template.');
        return { status: 'upToDate' };
    }
    await ui.showReport(guidelineUpdateReport(state.map((s, i) => ({ label: s.level.label, dir: s.level.dir, plans: keep[i], manifestFound: !!s.manifest })), 'keepMine'));
    const mode = await ui.pickMode({
        keepMine: { write: sum(keep, 'write'), skip: sum(keep, 'skip') },
        overwriteAll: { write: sum(all, 'write'), overwritesYours: sum(all, 'changedLocally') },
        overwriteAllDeleteUnknown: { write: sum(reset, 'write'), overwritesYours: sum(reset, 'changedLocally'), delete: sum(reset, 'delete') },
    });
    if (!mode) { return { status: 'cancelled' }; }
    const chosen = mode === 'keepMine' ? keep : mode === 'overwriteAll' ? all : reset;
    const written: string[] = [];
    const deleted: string[] = [];
    const kept: string[] = [];
    try {
        state.forEach((s, i) => {
            const wrote = new Map<string, Buffer>();
            const gone: string[] = [];
            for (const p of chosen[i]) {
                const abs = path.join(s.level.dir, ...p.path.split('/'));
                const shown = path.join(s.level.dir, p.path);
                if (p.action === 'write') {
                    const data = s.level.template.get(p.path)!;
                    fs.mkdirSync(path.dirname(abs), { recursive: true });
                    fs.writeFileSync(abs, data);
                    wrote.set(p.path, data);
                    written.push(shown);
                } else if (p.action === 'delete') {
                    fs.rmSync(abs, { force: true });
                    gone.push(p.path);
                    deleted.push(shown);
                } else if (p.action === 'skip') {
                    kept.push(shown);
                } else if (p.state === 'same') {
                    // Up to date: the record learns it is the template's, so a later update can tell.
                    wrote.set(p.path, s.level.template.get(p.path)!);
                }
            }
            recordTemplateFiles(s.level.dir, wrote, gone, templateVersion);
        });
    } catch (e) {
        await ui.showError(`The guidelines update stopped: ${(e as Error).message}`);
        throw e;
    }
    await ui.showDone(`Guidelines updated: ${written.length} written, ${deleted.length} deleted, ${kept.length} of yours kept.`);
    return { status: 'done', mode, written, deleted, kept };
}

/** The template as the installed extension carries it; undefined (and said) when it is missing or unreadable. */
export async function loadWorkspaceTemplate(extensionPath: string, ui: Pick<GuidelineUpdateUi, 'showError'>): Promise<ZipEntry[] | undefined> {
    const zipFile = path.join(extensionPath, WORKSPACE_TEMPLATE_ZIP);
    try {
        return readZip(fs.readFileSync(zipFile));
    } catch (e) {
        await ui.showError(`The workspace template ${zipFile} cannot be read: ${(e as Error).message}. Build the VSIX again (compile_and_install).`);
        return undefined;
    }
}

export const MODE_ITEMS: Array<{ mode: GuidelineUpdateMode; label: string; describe(c: ModeCounts): string }> = [
    { mode: 'keepMine', label: 'Update, keeping the files you changed', describe: (c) => `${c.keepMine.write} file(s) written, ${c.keepMine.skip} of yours kept` },
    { mode: 'overwriteAll', label: 'Overwrite all with the template', describe: (c) => `${c.overwriteAll.write} file(s) written — ${c.overwriteAll.overwritesYours} of yours overwritten` },
    { mode: 'overwriteAllDeleteUnknown', label: 'Overwrite all and delete unknown guidelines (reset)', describe: (c) => `${c.overwriteAllDeleteUnknown.write} written, ${c.overwriteAllDeleteUnknown.overwritesYours} of yours overwritten, ${c.overwriteAllDeleteUnknown.delete} deleted` },
];

/** VS Code's dialogs: the analysis in a Markdown preview beside, the choice in a quick pick. */
export function vscodeGuidelineUpdateUi(): GuidelineUpdateUi {
    return {
        showReport: async (markdown) => {
            const doc = await vscode.workspace.openTextDocument({ content: markdown, language: 'markdown' });
            await vscode.commands.executeCommand('markdown.showPreview', doc.uri);
        },
        pickMode: async (counts) => {
            const picked = await vscode.window.showQuickPick(
                MODE_ITEMS.map((m) => ({ label: m.label, description: m.describe(counts), mode: m.mode })),
                { title: 'Update the workspace guidelines from the template', placeHolder: 'What to do (the analysis is open beside)', ignoreFocusOut: true },
            );
            return picked?.mode;
        },
        showDone: async (message) => { void vscode.window.showInformationMessage(message); },
        showError: async (message) => { void vscode.window.showErrorMessage(message); },
    };
}

/** The command: every level of the window's workspace. */
export async function updateWorkspaceGuidelines(extensionPath: string, ui: GuidelineUpdateUi = vscodeGuidelineUpdateUi()): Promise<GuidelineUpdateOutcome> {
    const layout = getLayout();
    if (!layout) {
        const error = 'No workspace folder is open: open a Tom workspace (a root or a workspace folder) first.';
        await ui.showError(error);
        return { status: 'noWorkspace', error };
    }
    const entries = await loadWorkspaceTemplate(extensionPath, ui);
    if (!entries) { return { status: 'noTemplate', error: 'the workspace template cannot be read' }; }
    return runGuidelineUpdate(templateLevels(entries, layout), ui, templateVersionOf(entries));
}

export function registerUpdateWorkspaceGuidelinesCommand(context: vscode.ExtensionContext): void {
    context.subscriptions.push(vscode.commands.registerCommand(UPDATE_WORKSPACE_GUIDELINES_COMMAND, async () => {
        await updateWorkspaceGuidelines(context.extensionPath);
    }));
}
