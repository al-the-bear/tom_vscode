/**
 * The layer-aware configuration editor (part-extension § 6; command
 * `tomAi.configurationEditor`, panel "Tom AI Configuration"): every key of
 * the configuration with its value per layer, the winning layer and an
 * "overridden" mark, grouped into the Status Page's sections; the user picks
 * the layer a write goes to (only those this layout has) and takes a value
 * over into it, changes it there or removes it. The page is
 * `media/configEditor/` (through utils/webviewLoader.ts); the state is
 * utils/configEditorState.ts; the reads and writes are TomAiConfiguration's
 * layer model (configLayerModel.ts).
 *
 * Messages from the page: `ready` / `refresh` (state), `setLayer {layer}`,
 * `takeOver {path}`, `set {path, value}`, `remove {path}`, `runCommand
 * {command}` (a link to the page that edits a setting kept elsewhere),
 * `openEditor {command, args}` (the editor that owns a key, at the target
 * layer), `removeOverlay {owner}` (an overlay's value removed from the target
 * layer), `statusAction {action, params}` (a section's button: one of
 * CONFIG_EDITOR_STATUS_ACTIONS, run by the Status Page's host actions), `saveOverlay {owner | external, value}` (an overlay's Save: the
 * value of an owner's key path into the target layer, or a setting kept
 * elsewhere into its store). The host answers `state`, and `error {message}`
 * when a write is refused.
 *
 * The structure guard (utils/configKeyOwners.ts): a key an editor owns is
 * not written here; a key the schema does not know can only be removed; a
 * structure no editor owns (a map, an array of objects) is not set as free
 * JSON; every other set is checked against the schema before it is written.
 */

import * as path from 'path';
import * as vscode from 'vscode';

import { getExtensionPath, reportException } from './handler_shared.js';
import { loadWebviewHtml } from '../utils/webviewLoader';
import { TomAiConfiguration } from '../utils/tomAiConfiguration';
import { getLayout } from '../utils/workspaceLayout';
import { AVAILABLE_LLM_TOOLS } from '../utils/constants';
import { isWorkspaceOnlyKey } from '../utils/questConfigLayer';
import { buildConfigEditorState, CONFIG_EDITOR_SECTIONS, EXTERNAL_SETTINGS, type ConfigEditorState } from '../utils/configEditorState';
import { CONFIG_EDITOR_STATUS_ACTIONS, configEditorExtras, type ConfigEditorExtras } from '../utils/configEditorExtras';
import { loadSendToChatConfig } from '../utils/sendToChatConfig';
import { compactionPickerState, type CompactionPickerConfig } from '../utils/compactionTarget';
import { ASSIST_PROMPT_INFO, ASSIST_PROMPT_USES } from '../utils/assistPrompts';
import { TODO_BUTTON_TEMPLATE_INFO, TODO_BUTTON_TEMPLATE_USES } from '../utils/todoButtonTemplates';
import { isTelegramPollingActive } from './telegram-commands';
import { checkConfigWrite, isOwnerCommand, isStructuredKey, overlayOwner, ownerOf, schemaPlaceOf } from '../utils/configKeyOwners';
import { storedLlmConfigurations, type LlmConfigurationInput } from '../utils/llmConfigurationsNormalize';
import { readConfigEditorExternalValues, readQuestSettingSources, saveConfigEditorExternal, writeQuestSettingField } from './configEditorExternal';
import { describeQuestSetting, overlayFieldWrites, parseQuestSettingPath, QUEST_SETTINGS, questFieldValueRefusal, questSettingRefusal, type QuestSettingId, type QuestSettingSource } from '../utils/questSettingsLayers';
import { isWritableConfigLayer, type ConfigKeyView, type ConfigLayer, type ConfigLayerEdit, type WritableConfigLayer } from '../utils/configLayerModel';

export const CONFIGURATION_EDITOR_COMMAND = 'tomAi.configurationEditor';
const PANEL_TITLE = 'Tom AI Configuration';
/** The page's target layer, kept per machine. */
export const CONFIG_EDITOR_TARGET_KEY = 'tomAi.configEditor.targetLayer';

/** What the editor reads and writes: TomAiConfiguration's layer model (a stand-in in the tests). */
export interface ConfigEditorModel {
    layers(): ConfigLayer[];
    describe(): ConfigKeyView[];
    write(layer: WritableConfigLayer, edit: ConfigLayerEdit): void;
    schema(): unknown;
    standalone(): boolean;
    /** The settings kept elsewhere (configEditorExternal.ts): their values, and a save into their store. */
    external?: {
        values(): Record<string, unknown>;
        save(id: string, value: unknown): void | Promise<void>;
    };
    /** The choices of keys and the buttons of sections (utils/configEditorExtras.ts). */
    extras?(): ConfigEditorExtras;
    /** Run a Status Page action (statusPage-handler.ts `handleStatusAction`). */
    statusAction?(action: string, message: Record<string, unknown>): Promise<void>;
    /** The settings the quest keeps in its own files, per layer (undefined without a quest). */
    questSettings?: {
        read(): Partial<Record<QuestSettingId, QuestSettingSource>> | undefined;
        write(id: QuestSettingId, layer: 'quest' | 'questHost', field: string, value: unknown): void;
    };
}

export const defaultConfigEditorModel: ConfigEditorModel = {
    layers: () => TomAiConfiguration.instance.layers(),
    describe: () => TomAiConfiguration.instance.describeLayers(),
    write: (layer, edit) => TomAiConfiguration.instance.writeLayer(layer, edit),
    schema: () => TomAiConfiguration.loadSchema(),
    standalone: () => getLayout()?.standalone === true,
    external: { values: readConfigEditorExternalValues, save: saveConfigEditorExternal },
    questSettings: { read: readQuestSettingSources, write: writeQuestSettingField },
    extras: readExtras,
    statusAction: async (action, message) => {
        const { handleStatusAction } = await import('./statusPage-handler.js');
        await handleStatusAction(action, message);
    },
};

/** The choices and section buttons from the configuration and the window now. */
function readExtras(): ConfigEditorExtras {
    const config = (loadSendToChatConfig() ?? {}) as unknown as Record<string, unknown>;
    let polling = false;
    try { polling = isTelegramPollingActive(); } catch { polling = false; }
    return configEditorExtras({
        config,
        modelChoices: compactionPickerState(config as unknown as CompactionPickerConfig).choices,
        uses: {
            assist: ASSIST_PROMPT_USES.map((use) => ({ use, label: ASSIST_PROMPT_INFO[use].label, defaultName: ASSIST_PROMPT_INFO[use].defaultName })),
            todoButtons: TODO_BUTTON_TEMPLATE_USES.map((use) => ({ use, label: TODO_BUTTON_TEMPLATE_INFO[use].label, defaultName: TODO_BUTTON_TEMPLATE_INFO[use].defaultName })),
        },
        telegramPolling: polling,
    });
}

/** A message of the page. */
export interface ConfigEditorMessage {
    type?: string;
    layer?: unknown;
    path?: unknown;
    value?: unknown;
    command?: unknown;
    args?: unknown;
    owner?: unknown;
    external?: unknown;
    action?: unknown;
    params?: unknown;
}

/** Where the host's answers go and the target layer is kept. */
export interface ConfigEditorHost {
    post(message: ConfigEditorState | { type: 'error'; message: string }): void;
    getTarget(): string | undefined;
    setTarget(layer: string): void;
    runCommand(command: string, args?: unknown[]): void;
    /** The section the editor was opened at, once (then undefined). */
    takeReveal?(): string | undefined;
    /** After a write or an action: the other views showing these settings refresh (the queue editor's model pickers). */
    changed?(): void;
}

function keyPath(value: unknown): string[] | undefined {
    return Array.isArray(value) && value.length && value.every((s) => typeof s === 'string' && s) ? value as string[] : undefined;
}

/** The editor's state now, for the target layer the host keeps. */
export function configEditorState(model: ConfigEditorModel, target: string | undefined, reveal?: string): ConfigEditorState {
    return buildConfigEditorState({
        layers: model.layers(),
        views: model.describe(),
        schema: model.schema(),
        target,
        standalone: model.standalone(),
        externalValues: model.external?.values() ?? {},
        questSettings: model.questSettings?.read(),
        extras: model.extras?.(),
        ...(reveal ? { reveal } : {}),
        blockedIn: (layer, p) => (layer === 'quest' || layer === 'questHost') && isWorkspaceOnlyKey(p) ? 'the workspace\'s alone: a quest cannot set it' : undefined,
    });
}

/**
 * Handle one message of the page: a write goes into the target layer the
 * host keeps (the page's own idea of it is not trusted); after every message
 * the page gets the state again. A refused write answers `error` first.
 */
export function handleConfigEditorMessage(msg: ConfigEditorMessage, model: ConfigEditorModel, host: ConfigEditorHost): void {
    const send = (): void => { host.post(configEditorState(model, host.getTarget(), host.takeReveal?.())); };
    try {
        switch (msg.type) {
            case 'ready':
            case 'refresh':
                break;
            case 'setLayer':
                if (typeof msg.layer === 'string' && isWritableConfigLayer(msg.layer)) { host.setTarget(msg.layer); }
                break;
            case 'takeOver':
            case 'set':
            case 'remove': {
                const p = keyPath(msg.path);
                if (!p) { throw new Error('no key path'); }
                const state = configEditorState(model, host.getTarget());
                const target = state.target;
                if (!target) { throw new Error('no layer to write into'); }
                // A field of the quest's own settings: into the quest's files.
                if (parseQuestSettingPath(p)) { writeQuestSettingRow(model, target, msg.type, p, msg.value); host.changed?.(); break; }
                const refused = structureGuard(model.schema(), msg.type, p, msg.value);
                if (refused) { throw new Error(`Not saved: ${refused}`); }
                const edit: ConfigLayerEdit = msg.type === 'set' ? { op: 'set', path: p, value: msg.value } : { op: msg.type, path: p };
                model.write(target, edit);
                host.changed?.();
                break;
            }
            case 'runCommand': {
                const command = typeof msg.command === 'string' ? msg.command : '';
                if (command && EXTERNAL_SETTINGS.some((e) => e.command === command)) { host.runCommand(command); }
                return;
            }
            case 'saveOverlay': {
                const pending = saveOverlay(msg, model, host);
                if (pending) {
                    void pending.then(() => { host.changed?.(); send(); }, (err: unknown) => { host.post({ type: 'error', message: err instanceof Error ? err.message : String(err) }); send(); });
                    return;
                }
                host.changed?.();
                break;
            }
            case 'statusAction': {
                // A section's button: only the editor's own, run by the Status Page's host action.
                const action = typeof msg.action === 'string' ? msg.action : '';
                if (!CONFIG_EDITOR_STATUS_ACTIONS.includes(action)) { throw new Error(`not an action of the editor: ${action || '(none)'}`); }
                if (!model.statusAction) { throw new Error('the Status Page actions cannot run here'); }
                const params = msg.params && typeof msg.params === 'object' && !Array.isArray(msg.params) ? msg.params as Record<string, unknown> : {};
                void model.statusAction(action, { type: 'statusAction', ...params, action }).then(() => { host.changed?.(); send(); }, (err: unknown) => {
                    host.post({ type: 'error', message: err instanceof Error ? err.message : String(err) });
                    send();
                });
                return;
            }
            case 'removeOverlay': {
                // An overlay's Remove from the layer: the owner's path goes from the target layer, the inherited value comes back.
                const owner = overlayOwner(msg.owner);
                if (!owner) { throw new Error(`not an overlay of the configuration: ${String(msg.owner)}`); }
                const target = configEditorState(model, host.getTarget()).target;
                if (!target) { throw new Error('no layer to write into'); }
                model.write(target, { op: 'remove', path: owner.path });
                host.changed?.();
                break;
            }
            case 'openEditor': {
                const command = typeof msg.command === 'string' ? msg.command : '';
                const args = Array.isArray(msg.args) ? msg.args : [];
                const target = configEditorState(model, host.getTarget()).target;
                // Only what an owner opens, at the host's target layer.
                if (target && isOwnerCommand(command, args, target)) { host.runCommand(command, args); }
                return;
            }
            default:
                return;
        }
    } catch (err) {
        host.post({ type: 'error', message: err instanceof Error ? err.message : String(err) });
    }
    send();
}

/**
 * An overlay's Save. `owner`: an overlay of CONFIG_KEY_OWNERS — its value
 * (shaped as the Status Page saves it: the LLM configurations normalised,
 * Quest Refresh's interval and prompt into `questRefresh.anthropic` and its
 * switch into the quest's store) checked against the schema and written into
 * the target layer. `external`: a setting kept elsewhere, saved into its
 * store. Answers the store's pending save, if any; throws when refused.
 */
function saveOverlay(msg: ConfigEditorMessage, model: ConfigEditorModel, host: ConfigEditorHost): Promise<void> | undefined {
    if (msg.external !== undefined) {
        const id = String(msg.external);
        if (!EXTERNAL_SETTINGS.some((e) => e.id === id)) { throw new Error(`not a setting kept elsewhere: ${id}`); }
        // Telegram and Chat questions on a quest layer: the edited fields into that layer (host fields into this host's file).
        const target = configEditorState(model, host.getTarget()).target;
        const spec = QUEST_SETTINGS.find((q) => q.id === id);
        const sources = model.questSettings?.read();
        if (spec && sources && model.questSettings && (target === 'quest' || target === 'questHost')) {
            const edited = (msg.value && typeof msg.value === 'object' ? msg.value : {}) as Record<string, unknown>;
            for (const field of spec.fields) {
                if (edited[field.name] === undefined) { continue; }
                const refused = questFieldValueRefusal(field, edited[field.name]);
                if (refused) { throw new Error(`Not saved: ${refused}`); }
            }
            for (const w of overlayFieldWrites(spec, sources[spec.id] ?? {}, target, edited)) {
                model.questSettings.write(spec.id, w.into, w.field, w.value);
            }
            return undefined;
        }
        if (!model.external) { throw new Error('the settings kept elsewhere cannot be saved here'); }
        const r = model.external.save(id, msg.value);
        return r instanceof Promise ? r : undefined;
    }
    const owner = overlayOwner(msg.owner);
    if (!owner) { throw new Error(`not an overlay of the configuration: ${String(msg.owner)}`); }
    const target = configEditorState(model, host.getTarget()).target;
    if (!target) { throw new Error('no layer to write into'); }
    if ((target === 'quest' || target === 'questHost') && isWorkspaceOnlyKey(owner.path)) { throw new Error(`Not saved: ${owner.path.join('.')} is the workspace's alone: a quest cannot set it`); }
    let value: unknown = msg.value;
    let switchChange: { active: boolean } | undefined;
    if (owner.overlay === 'llmConfigurations') {
        value = storedLlmConfigurations(Array.isArray(value) ? value as LlmConfigurationInput[] : []);
    } else if (owner.overlay === 'questRefresh') {
        const panel = ((value ?? {}) as { anthropic?: { promptInterval?: unknown; refreshPrompt?: unknown; active?: unknown } }).anthropic ?? {};
        const interval = typeof panel.promptInterval === 'number' && panel.promptInterval > 0 ? Math.floor(panel.promptInterval) : 0;
        value = { promptInterval: interval, refreshPrompt: typeof panel.refreshPrompt === 'string' ? panel.refreshPrompt : '' };
        if (typeof panel.active === 'boolean') { switchChange = { active: panel.active }; }
    }
    const refused = checkConfigWrite(model.schema(), owner.path, value);
    if (refused) { throw new Error(`Not saved: ${refused}`); }
    model.write(target, { op: 'set', path: owner.path, value });
    if (switchChange && model.external) {
        const r = model.external.save('questRefreshActive', { panel: 'anthropic', active: switchChange.active });
        return r instanceof Promise ? r : undefined;
    }
    return undefined;
}

/**
 * A row of the quest's own settings (`quest:<setting>.<field>`): set, take
 * over (the effective value into the target layer) or remove, in the target
 * layer's file; a layer the field may not live in, or a value of the wrong
 * type, is refused.
 */
function writeQuestSettingRow(model: ConfigEditorModel, target: string, op: 'takeOver' | 'set' | 'remove', path: string[], value: unknown): void {
    const parsed = parseQuestSettingPath(path)!;
    const store = model.questSettings;
    const sources = store?.read();
    if (!store || !sources) { throw new Error('Not saved: no quest is open'); }
    const refused = questSettingRefusal(parsed.spec, parsed.field, target);
    if (refused) { throw new Error(`Not saved: ${parsed.spec.title} — ${parsed.field.title}: ${refused}`); }
    const layer = target as 'quest' | 'questHost';
    if (op === 'remove') { store.write(parsed.spec.id, layer, parsed.field.name, undefined); return; }
    const next = op === 'set' ? value : describeQuestSetting(parsed.spec, sources[parsed.spec.id] ?? {}).find((v) => v.field.name === parsed.field.name)?.effective;
    const bad = questFieldValueRefusal(parsed.field, next);
    if (bad) { throw new Error(`Not saved: ${bad}`); }
    store.write(parsed.spec.id, layer, parsed.field.name, next);
}

/**
 * Why a write may not be made from a row, else undefined: an owned key (its
 * editor writes it), a key the schema does not know (Remove only), a
 * structure no editor owns (Take over and Remove only), a value that does not
 * fit the schema.
 */
export function structureGuard(schema: unknown, op: 'takeOver' | 'set' | 'remove', path: readonly string[], value?: unknown): string | undefined {
    const owner = ownerOf(path);
    if (owner) { return `${path.join('.')} is edited in the ${owner.editor}: open it with Open editor`; }
    if (op === 'remove') { return undefined; }
    const place = schemaPlaceOf(schema, path);
    if ('refused' in place) { return place.refused; }
    if (op === 'takeOver') { return undefined; }
    if (isStructuredKey(schema, path)) { return `${path.join('.')} is a structure: it is not set as free JSON (Take over and Remove keep its shape)`; }
    return checkConfigWrite(schema, path, value);
}

let panel: vscode.WebviewPanel | undefined;

/** The section the editor opens at next (a section of CONFIG_EDITOR_SECTIONS, or `quest-<setting>`, `external`). */
let pendingReveal: string | undefined;
let panelHost: ConfigEditorHost | undefined;
let panelModel: ConfigEditorModel = defaultConfigEditorModel;

/** Whether `section` is a section the editor shows. */
export function isConfigEditorSection(section: unknown): section is string {
    return typeof section === 'string' && (CONFIG_EDITOR_SECTIONS.some((s) => s.id === section) || /^quest-(telegram|chatQuestions|mcpServer)$/.test(section) || section === 'external');
}

/** Open the editor (or bring it forward), at `section` when given. */
export function showConfigurationEditor(context: vscode.ExtensionContext, section?: unknown, model: ConfigEditorModel = defaultConfigEditorModel): void {
    if (isConfigEditorSection(section)) { pendingReveal = section; }
    if (panel && panelHost) {
        panel.reveal();
        handleConfigEditorMessage({ type: 'refresh' }, panelModel, panelHost);
        return;
    }
    panelModel = model;
    const extPath = getExtensionPath();
    const created = vscode.window.createWebviewPanel('tomAi.configurationEditor', PANEL_TITLE, vscode.ViewColumn.Active, {
        enableScripts: true,
        retainContextWhenHidden: true,
        localResourceRoots: extPath ? [vscode.Uri.file(path.join(extPath, 'media')), vscode.Uri.file(path.join(extPath, 'node_modules', '@vscode', 'codicons', 'dist'))] : undefined,
    });
    panel = created;
    const host: ConfigEditorHost = {
        post: (message) => { void created.webview.postMessage(message); },
        getTarget: () => context.globalState.get<string>(CONFIG_EDITOR_TARGET_KEY),
        setTarget: (layer) => { void context.globalState.update(CONFIG_EDITOR_TARGET_KEY, layer); },
        runCommand: (command, args) => { void vscode.commands.executeCommand(command, ...(args ?? [])); },
        takeReveal: () => { const s = pendingReveal; pendingReveal = undefined; return s; },
        // The prompt queue editor shows the two compaction model pickers too: it shows the new values.
        changed: () => { void import('./queueEditor-handler.js').then((m) => m.refreshQueueEditorState()); },
    };
    panelHost = host;
    created.webview.onDidReceiveMessage((msg: ConfigEditorMessage) => {
        try { handleConfigEditorMessage(msg, model, host); } catch (err) { reportException('configEditor.message', err); }
    });
    // Back in front: the files may have changed meanwhile (a hand edit, another window).
    created.onDidChangeViewState(() => { if (created.visible) { handleConfigEditorMessage({ type: 'refresh' }, model, host); } });
    created.onDidDispose(() => { if (panel === created) { panel = undefined; panelHost = undefined; } });
    try {
        const codicons = extPath ? created.webview.asWebviewUri(vscode.Uri.file(path.join(extPath, 'node_modules', '@vscode', 'codicons', 'dist', 'codicon.css'))).toString() : '';
        created.webview.html = loadWebviewHtml(created.webview, 'configEditor', { init: { codiconsUri: codicons, availableLlmTools: AVAILABLE_LLM_TOOLS } });
    } catch (err) {
        reportException('configEditor.render', err);
    }
}

/** Register the command. */
export function registerConfigurationEditor(context: vscode.ExtensionContext): void {
    // An optional section id: the editor opens at that section (the Status Page's links, its former sections' entry points).
    context.subscriptions.push(vscode.commands.registerCommand(CONFIGURATION_EDITOR_COMMAND, (section?: unknown) => showConfigurationEditor(context, section)));
}
