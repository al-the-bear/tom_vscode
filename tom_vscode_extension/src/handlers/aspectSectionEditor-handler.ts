/**
 * The Aspect Guidelines editor (gsel7, gsel16; design
 * role_and_guideline_selector.vscode_extension.md P-4): a page
 * (`media/aspectSectionEditor/`, `tomAi.editor.aspectSections`, the id kept)
 * editing the aspects of `_ai/aspect_guidelines/` and their choices. The
 * code keeps the older words (section, option) in its identifiers.
 *
 * - Per section: its name, short label, placement (system or user prompt),
 *   default option and the order of its options; per option its short name
 *   and its text (Markdown, placeholders resolved when sent). The page edits a
 *   section as a draft and Save writes it as a whole
 *   (services/aspectSectionsEdit.ts saveAspectSection): adding, renaming and
 *   deleting an option happen in the draft.
 * - Sections are added, renamed (the folder: the id the levels' choices name)
 *   and deleted at once, through the list's buttons.
 * - A rename keeps the choices in effect (gsel7b): a section renamed, or an
 *   option renamed in the draft (the page sends `renames`, old name → new name,
 *   with the save), rewrites every stored choice that names the old one
 *   (aspectChoiceCommands.ts carryAspectChoicesOver), and the page and a
 *   VS Code message say what was rewritten.
 *
 * - A choice is Own text or a Guideline file (gsel17): the page edits a
 *   guideline file in place (the layer it names) or the window workspace
 *   folder's own copy; the data carries the layers (`layers`).
 *
 * - **The Package guidelines tab** (07_cex6, utils/packageTypes.ts): the package types grouped by language, the
 *   workspace's first (custom natures among them), the others buildkit knows on *Show all known types*; per type its
 *   project count (a link listing them), its text (`<type>.md`, edited in place) and its aspect choices
 *   (`package_types.yaml`, the shared picker at the package-types level).
 *
 * Opened from *Edit aspects…* in every guideline picker and from Extension
 * Tools (utils/extensionToolsCatalog.ts). After every write the pickers are
 * redrawn (aspectViewsRefresh.ts) and the Role Editor reads the sections
 * again.
 */

import * as fs from 'fs';
import * as path from 'path';
import * as vscode from 'vscode';

import { liveAspectStore } from '../services/aspectGuidelinesStore';
import {
    createAspectSection,
    deleteAspectSection,
    layersForEdit,
    readSectionsForEdit,
    renameAspectSection,
    saveAspectSection,
    type AspectSectionEdit,
} from '../services/aspectSectionsEdit';
import { conditionProblem, isAspectName, isExtensionSetAspect, systemAspectGroup, type AspectChoiceValue } from '../utils/aspectGuidelines';
import { packageTypeGroups, type TypedProject } from '../utils/packageTypes';
import { readPackageTypes, writePackageType, PACKAGE_TYPES_SCHEMA_REL } from '../services/packageTypesStore';
import { schemaRefFromFile } from '../utils/generatedSchemas';
import type { AspectFileLayer } from '../utils/aspectChoiceFiles';
import { parseAspectRename, type AspectRename } from '../utils/aspectRename';
import { loadWebviewHtml } from '../utils/webviewLoader';
import { WsPaths } from '../utils/workspacePaths';

/** The command of the section editor page (P-4). */
export const ASPECT_SECTION_EDITOR_COMMAND = 'tomAi.editor.aspectSections';

const VIEW_TYPE = 'tomAi.aspectSectionEditor';
const TITLE = 'Aspect Guidelines';
let panel: vscode.WebviewPanel | undefined;

/** Where the sections are and what follows a write. */
export interface AspectSectionEditorEnv {
    /** `_ai/aspect_guidelines/`; undefined without an `_ai` folder. */
    dir: string | undefined;
    /** The top `.tom`, for the schema line of `aspect.yaml`. */
    topTom?: string;
    /** The window's guideline layers (gsel17): where Guideline file choices are. */
    layers?: AspectFileLayer[];
    /** The workspace level's problems (gsel19): broken `@<path>` lines of workspace_aspects.md / .yaml. */
    workspaceProblems?: () => string[];
    /** The folders of `_ai/role-types/` (gsel20): the *only for role types* pick. */
    roleTypes?: () => string[];
    /** A section changed: the pickers and the Role Editor read the sections again. */
    changed?: () => void;
    /** A section or options renamed: carry the stored choices over; answers what was rewritten. */
    renamed?: (rename: AspectRename) => string | undefined;
    /** The workspace's listed projects (the Package guidelines tab's counts); undefined while not listed yet. */
    projects?: () => TypedProject[] | undefined;
    /** The aspects for the tab's pickers (`{id, name, label, defaultOption?, options}`). */
    aspectCatalogue?: () => unknown;
}

/** What the page asks the user and shows. */
export interface AspectSectionEditorUi {
    ask(prompt: string, value?: string): Promise<string | undefined>;
    confirm(message: string, action: string): Promise<boolean>;
    error(message: string): void;
    info(message: string): void;
    /** A message the user should read (what a rename rewrote). */
    notice?(message: string): void;
    reveal?(file: string): void;
    /** Let the user pick one of `projects` (a type's projects); its folder is revealed. */
    pickProject?(title: string, projects: Array<{ name: string; path?: string }>): void;
}

/** What the page shows: every section as it is on disk. */
export function aspectSectionEditorData(env: AspectSectionEditorEnv, selected?: string): Record<string, unknown> {
    if (!env.dir) { return { type: 'data', error: 'This workspace has no _ai folder: there are no guideline aspects.', sections: [] }; }
    const workspaceProblems = env.workspaceProblems?.() ?? [];
    const roleTypes = env.roleTypes?.() ?? [];
    return {
        // Each aspect's System aspects group (07_cex7, DP-1401): set by the extension, a standard option, none.
        type: 'data', sections: readSectionsForEdit(env.dir, env.layers ?? []).map((x) => ((g) => (g ? { ...x, systemGroup: g } : x))(systemAspectGroup(x))), layers: layersForEdit(env.layers ?? []),
        ...(workspaceProblems.length ? { workspaceProblems } : {}), ...(roleTypes.length ? { roleTypes } : {}), ...(selected ? { selected } : {}),
        packageTypes: packageTypesData(env),
    };
}

/** The Package guidelines tab's data: every type (the known ones flagged), grouped by language, and the aspects for its pickers. */
function packageTypesData(env: AspectSectionEditorEnv): Record<string, unknown> {
    const store = readPackageTypes(env.dir);
    const projects = env.projects?.();
    const groups = packageTypeGroups({ types: store.types, projects: projects ?? [], showAll: true });
    const stored = new Set(store.types.map((t) => t.type));
    return {
        groups: groups.map((g) => ({ language: g.language, rows: g.rows.map((r) => ({ ...r, known: !r.inWorkspace && !stored.has(r.type) })) })),
        listed: !!projects,
        ...(store.problems.length ? { problems: store.problems } : {}),
        ...((c) => (c ? { catalogue: c } : {}))(env.aspectCatalogue?.()),
    };
}

/** The section a save carries, as the store takes it; undefined when it is none. */
function sectionOf(value: unknown): Omit<AspectSectionEdit, 'problems'> | undefined {
    if (typeof value !== 'object' || value === null) { return undefined; }
    const v = value as Record<string, unknown>;
    if (typeof v.id !== 'string') { return undefined; }
    const options = Array.isArray(v.options) ? v.options : [];
    return {
        id: v.id,
        name: typeof v.name === 'string' ? v.name : '',
        label: typeof v.label === 'string' ? v.label : '',
        placement: v.placement === 'user' ? 'user' : v.placement === 'system' || v.placement === undefined ? 'system' : (v.placement as 'system'),
        defaultOption: typeof v.defaultOption === 'string' ? v.defaultOption : '',
        ...(typeof v.removeWhen === 'string' && v.removeWhen.trim() ? { removeWhen: v.removeWhen.trim() } : {}),
        ...(typeof v.order === 'number' && Number.isFinite(v.order) ? { order: v.order } : {}),
        ...(v.packageBound === true ? { packageBound: true } : {}),
        options: options.map((o) => {
            const r = (typeof o === 'object' && o !== null ? o : {}) as Record<string, unknown>;
            return {
                name: typeof r.name === 'string' ? r.name.trim() : '',
                text: typeof r.text === 'string' ? r.text : '',
                ...(r.mode === 'file' ? { mode: 'file' as const, ...(typeof r.fileBase === 'string' && r.fileBase ? { fileBase: r.fileBase } : {}) } : {}),
                ...(typeof r.when === 'string' && r.when.trim() ? { when: r.when.trim() } : {}),
                ...(typeof r.description === 'string' && r.description.trim() ? { description: r.description.trim() } : {}),
            };
        }),
    };
}

const NAME_RULE = 'not empty, no "/" or "\\", no line break, no space at either end';

/** The option renames a save carries, kept to those whose new name is an option of the saved section. */
function optionRenamesOf(value: unknown, section: Omit<AspectSectionEdit, 'problems'>): AspectRename | undefined {
    const rename = parseAspectRename({ kind: 'options', section: section.id, options: value });
    if (!rename || rename.kind !== 'options') { return undefined; }
    const names = new Set(section.options.map((o) => o.name));
    return parseAspectRename({ kind: 'options', section: section.id, options: Object.fromEntries(Object.entries(rename.options).filter(([, to]) => names.has(to))) });
}

/** A message from the page; answers what to post back (undefined: nothing). */
export async function handleAspectSectionEditorMessage(
    msg: Record<string, unknown>,
    env: AspectSectionEditorEnv,
    ui: AspectSectionEditorUi,
): Promise<Record<string, unknown> | undefined> {
    const data = (selected?: string, extra?: Record<string, unknown>) => ({ ...aspectSectionEditorData(env, selected), ...(extra ?? {}) });
    if (msg.type === 'ready' || msg.type === 'refresh') { return data(typeof msg.selected === 'string' ? msg.selected : undefined); }
    // A condition checked as it is typed (gsel20): the parser's message names the position.
    if (msg.type === 'checkCondition') {
        const expression = typeof msg.expression === 'string' ? msg.expression : '';
        const error = expression.trim() ? conditionProblem(expression) : undefined;
        return { type: 'conditionCheck', key: msg.key, expression, ...(error ? { error } : {}) };
    }
    const dir = env.dir;
    if (!dir) { ui.error('This workspace has no _ai folder.'); return undefined; }
    const id = typeof msg.id === 'string' ? msg.id : '';
    try {
        switch (msg.type) {
            case 'save': {
                const given = sectionOf(msg.section);
                if (!given) { return undefined; }
                // An aspect the extension sets (07_cex7): its choices are fixed, only their texts and descriptions change.
                const onDisk = readSectionsForEdit(dir, env.layers ?? []).find((x) => x.id === given.id);
                const fixed = onDisk?.extensionSet || isExtensionSetAspect(given.id);
                if (fixed && onDisk) {
                    const names = (list: ReadonlyArray<{ name: string }>) => list.map((o) => o.name).sort().join('\n');
                    if (names(onDisk.options) !== names(given.options)) {
                        ui.error(`The aspect ${given.id} is set by the extension: its choices (${onDisk.options.map((o) => o.name).join(', ')}) are fixed; only their texts change.`);
                        return undefined;
                    }
                }
                const section = fixed ? { ...given, extensionSet: true } : given;
                const renames = optionRenamesOf(msg.renames, section);
                saveAspectSection(dir, section, env.topTom, env.layers ?? []);
                const carried = renames ? env.renamed?.(renames) : undefined;
                env.changed?.();
                ui.info(`Aspect ${section.id} saved.`);
                if (carried) { ui.notice?.(carried); }
                return data(section.id, { saved: section.id, ...(carried ? { carried } : {}) });
            }
            case 'addSection': {
                const name = (await ui.ask('Short name of the new aspect: its folder under _ai/aspect_guidelines/, the name every level\'s choice names'))?.trim();
                if (!name) { return undefined; }
                if (!isAspectName(name) || name.includes('\\') || name === '.' || name === '..') { ui.error(`"${name}" is not an aspect name: ${NAME_RULE}.`); return undefined; }
                fs.mkdirSync(dir, { recursive: true });
                createAspectSection(dir, name, name, env.topTom);
                env.changed?.();
                return data(name);
            }
            case 'renameSection': {
                if (!id) { return undefined; }
                if (isExtensionSetAspect(id)) { ui.error(`The aspect ${id} is set by the extension: it keeps its name.`); return undefined; }
                const to = (await ui.ask(`New short name of the aspect ${id} (its folder). The choices saved under "${id}" on every level are carried over to the new name.`, id))?.trim();
                if (!to || to === id) { return undefined; }
                if (!isAspectName(to) || to.includes('\\') || to === '.' || to === '..') { ui.error(`"${to}" is not an aspect name: ${NAME_RULE}.`); return undefined; }
                renameAspectSection(dir, id, to, env.topTom, env.layers ?? []);
                const carried = env.renamed?.({ kind: 'section', from: id, to });
                env.changed?.();
                if (carried) { ui.notice?.(carried); }
                return data(to, { renamed: { from: id, to }, ...(carried ? { carried } : {}) });
            }
            case 'deleteSection': {
                if (!id) { return undefined; }
                if (isExtensionSetAspect(id)) { ui.error(`The aspect ${id} is set by the extension: it cannot be deleted.`); return undefined; }
                const options = readSectionsForEdit(dir, env.layers ?? []).find((s) => s.id === id)?.options ?? [];
                const count = options.filter((o) => o.mode !== 'file').length;
                const files = options.filter((o) => o.files?.length).length;
                const kept = files ? ` Its guideline files (${files} choice${files === 1 ? '' : 's'}) stay.` : '';
                if (!await ui.confirm(`Delete the aspect ${id} with its ${count} choice${count === 1 ? '' : 's'}? Its folder _ai/aspect_guidelines/${id}/ is deleted.${kept}`, 'Delete')) { return undefined; }
                deleteAspectSection(dir, id);
                env.changed?.();
                return data(undefined, { deleted: id });
            }
            // The Package guidelines tab (07_cex6).
            case 'packageTypeText': {
                const type = typeof msg.packageType === 'string' ? msg.packageType : '';
                if (!type) { return undefined; }
                writePackageType(dir, { type, text: typeof msg.text === 'string' ? msg.text : '' });
                env.changed?.();
                ui.info(`Package type ${type} saved.`);
                return data(undefined, { tab: 'packages', savedType: type });
            }
            case 'packageTypeAspect': {
                const type = typeof msg.packageType === 'string' ? msg.packageType : '';
                const aspect = typeof msg.section === 'string' ? msg.section : '';
                if (!type || !aspect) { return undefined; }
                const current = { ...(readPackageTypes(dir).types.find((t) => t.type === type)?.aspects ?? {}) };
                const value = msg.value as AspectChoiceValue | '' | undefined;
                if (value === undefined || value === '' || (Array.isArray(value) && !value.length)) { delete current[aspect]; } else { current[aspect] = value; }
                const language = typeof msg.language === 'string' && msg.language && msg.language !== 'other' ? msg.language : undefined;
                writePackageType(dir, { type, aspects: current, ...(language ? { language } : {}) },
                    env.topTom ? schemaRefFromFile(path.join(dir, 'package_types', 'package_types.yaml'), env.topTom, PACKAGE_TYPES_SCHEMA_REL) : undefined);
                env.changed?.();
                return data(undefined, { tab: 'packages' });
            }
            case 'packageTypeProjects': {
                const type = typeof msg.packageType === 'string' ? msg.packageType : '';
                const row = packageTypeGroups({ types: [], projects: env.projects?.() ?? [] }).flatMap((g) => g.rows).find((r) => r.type === type);
                if (!row?.projects.length) { return undefined; }
                const byName = new Map((env.projects?.() ?? []).map((p) => [p.name, p]));
                ui.pickProject?.(`The projects of type ${type}`, row.projects.map((name) => ({ name, ...(byName.get(name)?.path ? { path: byName.get(name)!.path } : {}) })));
                return undefined;
            }
            case 'openFolder':
                ui.reveal?.(id ? path.join(dir, id) : dir);
                return undefined;
            default:
                return undefined;
        }
    } catch (e) {
        ui.error((e as Error).message);
        return undefined;
    }
}

function liveEnv(): AspectSectionEditorEnv {
    const { dir, layers } = liveAspectStore();
    return {
        dir,
        layers,
        roleTypes: () => {
            try {
                // eslint-disable-next-line @typescript-eslint/no-require-imports
                const { WsPaths } = require('../utils/workspacePaths') as typeof import('../utils/workspacePaths');
                const ai = WsPaths.aiRoot;
                return ai ? fs.readdirSync(path.join(ai, 'role-types'), { withFileTypes: true }).filter((e) => e.isDirectory() && !e.name.startsWith('.')).map((e) => e.name).sort() : [];
            } catch { return []; }
        },
        workspaceProblems: () => {
            try {
                // eslint-disable-next-line @typescript-eslint/no-require-imports
                return (require('../services/workspaceAspects') as typeof import('../services/workspaceAspects')).liveWorkspaceAspects().problems;
            } catch { return []; }
        },
        topTom: WsPaths.topTom,
        projects: () => {
            const root = WsPaths.wsRoot;
            // eslint-disable-next-line @typescript-eslint/no-require-imports
            return root ? (require('../services/workspaceProjects') as typeof import('../services/workspaceProjects')).peekWorkspaceProjects(root) : undefined;
        },
        aspectCatalogue: () => {
            // eslint-disable-next-line @typescript-eslint/no-require-imports
            try { return { sections: (require('../services/aspectPickerState') as typeof import('../services/aspectPickerState')).aspectPickerState().sections }; } catch { return undefined; }
        },
        // eslint-disable-next-line @typescript-eslint/no-require-imports
        renamed: (rename) => (require('./aspectChoiceCommands') as typeof import('./aspectChoiceCommands')).carryAspectChoicesOver(rename),
        changed: () => {
            /* eslint-disable @typescript-eslint/no-require-imports */
            try { (require('./aspectViewsRefresh') as typeof import('./aspectViewsRefresh')).refreshAspectViews(); } catch { /* nothing open */ }
            try { (require('./rolesEditor-handler') as typeof import('./rolesEditor-handler')).refreshRolesEditor(); } catch { /* not open */ }
            /* eslint-enable @typescript-eslint/no-require-imports */
        },
    };
}

/** Open (or reveal) the Aspect Guidelines editor, `section` chosen. */
export function openAspectSectionEditor(context: vscode.ExtensionContext, section?: string): void {
    if (panel) {
        panel.reveal();
        if (section) { void panel.webview.postMessage(aspectSectionEditorData(liveEnv(), section)); }
        return;
    }
    const created = vscode.window.createWebviewPanel(VIEW_TYPE, TITLE, vscode.ViewColumn.Active, {
        enableScripts: true,
        retainContextWhenHidden: true,
        localResourceRoots: [
            vscode.Uri.joinPath(context.extensionUri, 'media'),
            vscode.Uri.joinPath(context.extensionUri, 'node_modules', '@vscode', 'codicons', 'dist'),
        ],
    });
    bindPanel(context, created, section);
}

function bindPanel(context: vscode.ExtensionContext, bound: vscode.WebviewPanel, section?: string): void {
    panel = bound;
    const codiconsUri = bound.webview.asWebviewUri(vscode.Uri.joinPath(context.extensionUri, 'node_modules', '@vscode', 'codicons', 'dist', 'codicon.css')).toString();
    const ui: AspectSectionEditorUi = {
        ask: (prompt, value) => Promise.resolve(vscode.window.showInputBox({ prompt, value })),
        confirm: async (message, action) => (await vscode.window.showWarningMessage(message, { modal: true }, action)) === action,
        error: (message) => { void vscode.window.showErrorMessage(`${TITLE}: ${message}`); },
        info: (message) => { vscode.window.setStatusBarMessage(`$(check) ${message}`, 3000); },
        notice: (message) => { void vscode.window.showInformationMessage(`${TITLE}: ${message}`); },
        reveal: (file) => {
            if (!fs.existsSync(file)) { fs.mkdirSync(file, { recursive: true }); }
            void vscode.commands.executeCommand('revealInExplorer', vscode.Uri.file(file));
        },
        pickProject: (title, projects) => {
            void vscode.window.showQuickPick(projects.map((p) => ({ label: p.name, description: p.path ?? '' })), { title }).then((picked) => {
                const root = WsPaths.wsRoot;
                if (picked?.description && root) { void vscode.commands.executeCommand('revealInExplorer', vscode.Uri.file(path.join(root, picked.description))); }
            });
        },
    };
    bound.webview.onDidReceiveMessage(async (msg: Record<string, unknown>) => {
        const answer = await handleAspectSectionEditorMessage(msg.type === 'ready' && section && !msg.selected ? { ...msg, selected: section } : msg, liveEnv(), ui);
        if (answer) { void bound.webview.postMessage(answer); }
    }, undefined, context.subscriptions);
    bound.onDidDispose(() => { if (panel === bound) { panel = undefined; } }, undefined, context.subscriptions);
    bound.webview.html = loadWebviewHtml(bound.webview, 'aspectSectionEditor', { init: { codiconsUri, ...(section ? { selected: section } : {}) } });
}

/** `tomAi.editor.aspectSections` (`{section}` chosen) and the reload serializer. */
export function registerAspectSectionEditorCommand(context: vscode.ExtensionContext): void {
    context.subscriptions.push(
        vscode.commands.registerCommand(ASPECT_SECTION_EDITOR_COMMAND, (args?: { section?: string }) => openAspectSectionEditor(context, args?.section)),
        vscode.window.registerWebviewPanelSerializer(VIEW_TYPE, {
            async deserializeWebviewPanel(restored: vscode.WebviewPanel) {
                if (panel) { restored.dispose(); return; }
                restored.webview.options = {
                    enableScripts: true,
                    localResourceRoots: [
                        vscode.Uri.joinPath(context.extensionUri, 'media'),
                        vscode.Uri.joinPath(context.extensionUri, 'node_modules', '@vscode', 'codicons', 'dist'),
                    ],
                };
                bindPanel(context, restored);
            },
        }),
    );
}
