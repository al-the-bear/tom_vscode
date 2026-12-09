/**
 * Process editor — a webview panel listing every process under
 * `_ai/processes/` and editing one: name, summary, its Markdown description,
 * and the structure (phases, steps, sub-steps, the gate and post-gate step
 * with its todos), each with its role, repeat settings and description. New
 * processes start from a one-phase skeleton; Copy duplicates one under a new
 * id. The editor validates as you type and refuses to save an invalid
 * definition. The descriptions are edited only here; the PROCESS view shows
 * them.
 *
 * Command: `tomAi.editor.process`. Assets: `media/processEditor/`.
 */

import * as vscode from 'vscode';

import { ProcessStateStore } from '../managers/processStateStore';
import { loadWebviewHtml } from '../utils/webviewLoader';
import { inStoredOrder, moveInStoredOrder } from '../services/editorListOrder';
import { moveDirection } from '../utils/listOrder';

/** The list key the process list's order is stored under (`editorListOrder`). */
export const PROCESSES_LIST_KEY = 'processes';
import { listRoleNames } from '../utils/roleNames';
import { WsPaths } from '../utils/workspacePaths';
import { liveAspectSections } from '../services/aspectGuidelinesStore';
import * as fs from 'fs';
import {
    PROCESS_CATEGORIES, PROCESS_DEPUTIES, PROCESS_INPUT_KINDS, PROCESS_USER_FIRST_MINUTES, REVISIONING_MODES,
    categoriesOf, inputKindOf, revisioningModesOf, validateProcessDefinition, type ProcessDefinition, type ProcessValidation,
} from '../utils/processDefinition';
import { GUIDELINE_PROCESS_TYPES, WHAT_CHANGED_SWITCHES } from '../utils/processSettings';
import { aspectPickerState } from '../services/aspectPickerState';
import { loadSendToChatConfig } from '../utils/sendToChatConfig';
import { pickDefinitionSession } from './sessionPicker';

/** Validate against this window's config too: a session's profile must be a profile here. */
function validateInWindow(def: unknown): ProcessValidation {
    const profiles = loadSendToChatConfig()?.anthropic?.profiles ?? [];
    const profileIds = profiles.map((p) => p?.id).filter((id): id is string => typeof id === 'string' && id.length > 0);
    // A follow-up's process, phase and step must exist (vscimpb47).
    const processOf = (id: string): ProcessDefinition | undefined => ProcessStateStore.instance?.entry(id)?.definition ?? undefined;
    const aspectSections = liveAspectSections();
    return validateProcessDefinition(def, { profileIds, processOf, ...(aspectSections ? { aspectSections } : {}) });
}

/** Refuse to save a definition naming an unknown profile; the reason as a save error. */
function windowRefusal(def: ProcessDefinition): string | undefined {
    const errors = validateInWindow(JSON.parse(JSON.stringify(def))).errors;
    return errors.length ? errors.map((e) => `${e.path}: ${e.message}`).join('\n') : undefined;
}

const VIEW_TYPE = 'tomAi.processEditor';

let panel: vscode.WebviewPanel | undefined;
/** The process shown, so a reload or a reopen lands on it. */
let selectedId: string | undefined;

function webviewOptions(context: vscode.ExtensionContext): vscode.WebviewOptions {
    return {
        enableScripts: true,
        localResourceRoots: [
            vscode.Uri.joinPath(context.extensionUri, 'media'),
            vscode.Uri.joinPath(context.extensionUri, 'node_modules', '@vscode', 'codicons', 'dist'),
        ],
    };
}

/** Open the editor, on process `id` when given. */
export function openProcessEditor(context: vscode.ExtensionContext, id?: string): void {
    if (id) { selectedId = id; }
    if (panel) {
        panel.reveal();
        void sendList();
        return;
    }
    const created = vscode.window.createWebviewPanel(VIEW_TYPE, 'Processes', vscode.ViewColumn.Active, {
        ...webviewOptions(context),
        retainContextWhenHidden: true,
    });
    bind(context, created);
}

function bind(context: vscode.ExtensionContext, p: vscode.WebviewPanel): void {
    panel = p;
    p.webview.onDidReceiveMessage((msg) => void handle(msg), undefined, context.subscriptions);
    const codicons = p.webview.asWebviewUri(vscode.Uri.joinPath(context.extensionUri, 'node_modules', '@vscode', 'codicons', 'dist', 'codicon.css'));
    p.webview.html = loadWebviewHtml(p.webview, 'processEditor', { init: { codiconsUri: codicons.toString() } });
    let sub: vscode.Disposable | undefined;
    void ProcessStateStore.ready.then((store) => { sub = store.onDidChange(() => void sendList()); });
    p.onDidDispose(() => { sub?.dispose(); panel = undefined; });
}

/** The processes the editor edits: those with prompts (a state-only process is its flow facet, edited as YAML). */
function editableProcesses<T extends { kind: string }>(entries: readonly T[]): T[] {
    return entries.filter((e) => e.kind !== 'flow');
}

async function store(): Promise<ProcessStateStore> {
    return ProcessStateStore.ready;
}

async function sendList(): Promise<void> {
    if (!panel) { return; }
    const s = await store();
    // In the order the Up / Down buttons gave the list (list key `processes`); a process not placed yet follows.
    const list = inStoredOrder(PROCESSES_LIST_KEY, editableProcesses(s.list()), (e) => e.id);
    if (selectedId && !list.some((e) => e.id === selectedId)) { selectedId = undefined; }
    if (!selectedId && list.length) { selectedId = s.state.process || list[0].id; }
    void panel.webview.postMessage({
        type: 'list',
        // The declared inputs too: a step's subprocesses: / branches: entries fill them.
        processes: list.map((e) => ({
            id: e.id, name: e.definition?.name || e.id, valid: !!e.definition, errorCount: e.errors.length,
            // What the list sorts, filters and groups by, and the form offers (categories, groups, loop targets).
            categories: categoriesOf(e.definition), group: e.definition?.group ?? '', summary: e.definition?.summary ?? '',
            input: inputKindOf(e.definition), modes: revisioningModesOf(e.definition), changed: modifiedAt(e.yamlPath),
            inputs: (e.definition?.inputs ?? []).map((d) => ({ name: d.name, ...(d.kind ? { kind: d.kind } : {}), required: d.required === true, description: d.description ?? '' })),
            // Its phases and their steps: a follow-up names where it continues.
            phases: (e.definition?.phases ?? []).map((ph) => ({
                id: ph.id, name: ph.name ?? '',
                steps: [...ph.steps, ...(ph.gate ? [ph.gate] : []), ...(ph.postGate ? [ph.postGate] : [])].map((st) => ({ id: st.id, name: st.name ?? '' })),
            })),
        })),
        roles: listRoleNames(WsPaths.ai('roles')),
        currentProcess: s.state.process,
        selected: selectedId,
        meta: formMeta(),
    });
}

/** When the definition file last changed (ms since the epoch; 0 when it cannot be read). */
function modifiedAt(file: string): number {
    try { return fs.statSync(file).mtimeMs; } catch { return 0; }
}

/** What the form offers: the keys' values and the aspect catalogue for the guidelines per process type. */
function formMeta(): Record<string, unknown> {
    let aspects: unknown;
    try { const a = aspectPickerState(); aspects = { sections: a.sections }; } catch { aspects = undefined; }
    return {
        categories: PROCESS_CATEGORIES, inputKinds: PROCESS_INPUT_KINDS, revisioningModes: REVISIONING_MODES,
        deputies: PROCESS_DEPUTIES, userFirstMinutes: PROCESS_USER_FIRST_MINUTES,
        whatChanged: WHAT_CHANGED_SWITCHES, guidelineTypes: GUIDELINE_PROCESS_TYPES,
        ...(aspects ? { aspects } : {}),
    };
}

async function sendProcess(id: string): Promise<void> {
    if (!panel) { return; }
    const entry = (await store()).entry(id);
    if (!entry) { return; }
    selectedId = id;
    void panel.webview.postMessage({
        type: 'load',
        id,
        // An invalid definition opens as parsed, so it can be repaired here.
        definition: entry.definition ?? entry.raw ?? null,
        description: entry.description,
        errors: entry.errors,
        notes: entry.definition ? validateInWindow(JSON.parse(JSON.stringify(entry.definition))).notes ?? [] : [],
        files: { yaml: entry.yamlPath, description: entry.mdPath },
    });
}

interface EditorMessage {
    type: string;
    id?: string;
    dirty?: boolean;
    definition?: ProcessDefinition;
    description?: string;
    /** pickSession: the node's path in the definition ('' = the process) and its current session name. */
    path?: string;
    current?: string;
    /** move: `up` or `down`. */
    direction?: string;
}

async function handle(msg: EditorMessage): Promise<void> {
    const s = await store();
    switch (msg.type) {
        case 'ready':
            await sendList();
            if (selectedId) { await sendProcess(selectedId); }
            break;
        case 'select': {
            if (!msg.id) { break; }
            if (msg.dirty) {
                const choice = await vscode.window.showWarningMessage(
                    `"${selectedId}" has unsaved changes.`, { modal: true }, 'Save', 'Discard');
                if (!choice) { void panel?.webview.postMessage({ type: 'selectCancelled', id: selectedId }); break; }
                if (choice === 'Save' && msg.definition) {
                    const refusal = windowRefusal(msg.definition);
                    const saved = refusal ? { ok: false as const, error: refusal } : s.save(msg.definition, msg.description ?? '');
                    if (!saved.ok) {
                        void vscode.window.showErrorMessage(`Not saved: ${saved.error}`);
                        void panel?.webview.postMessage({ type: 'selectCancelled', id: selectedId });
                        break;
                    }
                }
            }
            await sendList();
            await sendProcess(msg.id);
            break;
        }
        case 'validate':
            {
                // The notes (a gate without decidedBy, an execution process stopping for the user) are shown, not blocking.
                const checked = validateInWindow(msg.definition);
                void panel?.webview.postMessage({ type: 'validation', errors: checked.errors, notes: checked.notes ?? [] });
            }
            break;
        case 'save': {
            if (!msg.definition) { break; }
            const refusal = windowRefusal(msg.definition);
            const result = refusal ? { ok: false as const, error: refusal } : s.save(msg.definition, msg.description ?? '');
            void panel?.webview.postMessage({ type: 'saved', ok: result.ok, error: result.ok ? undefined : result.error });
            if (result.ok && msg.definition.id) { await sendProcess(msg.definition.id); }
            break;
        }
        case 'pickSession': {
            // The session picker edits the definition only: Proceed creates a missing session.
            const picked = await pickDefinitionSession({ questId: WsPaths.getWorkspaceQuestId(), current: msg.current });
            if (picked !== undefined) {
                void panel?.webview.postMessage({ type: 'sessionPicked', path: msg.path ?? '', spec: picked === '' ? null : picked });
            }
            break;
        }
        case 'move': {
            // Up / Down: the order is stored; the process folders are not touched. Only the list goes back,
            // so the process being edited keeps its unsaved changes.
            const direction = moveDirection(msg.direction);
            const shown = inStoredOrder(PROCESSES_LIST_KEY, editableProcesses(s.list()), (e) => e.id).map((e) => e.id);
            if (direction && msg.id && moveInStoredOrder(PROCESSES_LIST_KEY, shown, msg.id, direction)) { await sendList(); }
            break;
        }
        case 'revert':
            if (selectedId) { await sendProcess(selectedId); }
            break;
        case 'create': {
            const id = await askId('Id of the new process (also its folder name)', '');
            if (!id) { break; }
            const name = await vscode.window.showInputBox({ title: 'New process', prompt: 'Display name', value: id });
            if (name === undefined) { break; }
            const template = await vscode.window.showQuickPick([
                { label: 'Standard', description: 'a phase with a step and a quality gate', value: 'standard' as const },
                { label: 'Single prompt', description: 'one phase, one step, no gate', value: 'single-prompt' as const },
            ], { title: 'New process — template' });
            if (!template) { break; }
            const result = s.create(id, name || id, template.value);
            if (!result.ok) { void vscode.window.showErrorMessage(result.error); break; }
            selectedId = id;
            await sendList();
            await sendProcess(id);
            break;
        }
        case 'copy': {
            const from = msg.id || selectedId;
            if (!from) { break; }
            const id = await askId(`Id of the copy of "${from}"`, `${from}_copy`);
            if (!id) { break; }
            const result = s.copy(from, id);
            if (!result.ok) { void vscode.window.showErrorMessage(result.error); break; }
            selectedId = id;
            await sendList();
            await sendProcess(id);
            break;
        }
        case 'openYaml': {
            const entry = msg.id ? s.entry(msg.id) : undefined;
            if (entry) { await vscode.window.showTextDocument(vscode.Uri.file(entry.yamlPath), { viewColumn: vscode.ViewColumn.Beside }); }
            break;
        }
    }
}

async function askId(prompt: string, value: string): Promise<string | undefined> {
    return vscode.window.showInputBox({
        title: 'Process id',
        prompt,
        value,
        validateInput: (v) => (/^[A-Za-z0-9][A-Za-z0-9_-]*$/.test(v) ? undefined : 'letters, digits, "_" and "-" only, starting with a letter or digit'),
    });
}

/** Register `tomAi.editor.process` and restore the panel after a window reload. */
export function registerProcessEditor(context: vscode.ExtensionContext): void {
    context.subscriptions.push(
        vscode.commands.registerCommand('tomAi.editor.process', (id?: string) => openProcessEditor(context, typeof id === 'string' ? id : undefined)),
        vscode.window.registerWebviewPanelSerializer(VIEW_TYPE, {
            async deserializeWebviewPanel(p: vscode.WebviewPanel): Promise<void> {
                if (panel) { p.dispose(); return; }
                p.webview.options = webviewOptions(context);
                bind(context, p);
            },
        }),
    );
}
