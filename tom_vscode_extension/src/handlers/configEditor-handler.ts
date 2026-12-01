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
 * {command}` (a link to the page that edits a setting kept elsewhere). The
 * host answers `state`, and `error {message}` when a write is refused.
 */

import * as path from 'path';
import * as vscode from 'vscode';

import { getExtensionPath, reportException } from './handler_shared.js';
import { loadWebviewHtml } from '../utils/webviewLoader';
import { TomAiConfiguration } from '../utils/tomAiConfiguration';
import { getLayout } from '../utils/workspaceLayout';
import { isWorkspaceOnlyKey } from '../utils/questConfigLayer';
import { buildConfigEditorState, EXTERNAL_SETTINGS, type ConfigEditorState } from '../utils/configEditorState';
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
}

export const defaultConfigEditorModel: ConfigEditorModel = {
    layers: () => TomAiConfiguration.instance.layers(),
    describe: () => TomAiConfiguration.instance.describeLayers(),
    write: (layer, edit) => TomAiConfiguration.instance.writeLayer(layer, edit),
    schema: () => TomAiConfiguration.loadSchema(),
    standalone: () => getLayout()?.standalone === true,
};

/** A message of the page. */
export interface ConfigEditorMessage {
    type?: string;
    layer?: unknown;
    path?: unknown;
    value?: unknown;
    command?: unknown;
}

/** Where the host's answers go and the target layer is kept. */
export interface ConfigEditorHost {
    post(message: ConfigEditorState | { type: 'error'; message: string }): void;
    getTarget(): string | undefined;
    setTarget(layer: string): void;
    runCommand(command: string): void;
}

function keyPath(value: unknown): string[] | undefined {
    return Array.isArray(value) && value.length && value.every((s) => typeof s === 'string' && s) ? value as string[] : undefined;
}

/** The editor's state now, for the target layer the host keeps. */
export function configEditorState(model: ConfigEditorModel, target: string | undefined): ConfigEditorState {
    return buildConfigEditorState({
        layers: model.layers(),
        views: model.describe(),
        schema: model.schema(),
        target,
        standalone: model.standalone(),
        blockedIn: (layer, p) => (layer === 'quest' || layer === 'questHost') && isWorkspaceOnlyKey(p) ? 'the workspace\'s alone: a quest cannot set it' : undefined,
    });
}

/**
 * Handle one message of the page: a write goes into the target layer the
 * host keeps (the page's own idea of it is not trusted); after every message
 * the page gets the state again. A refused write answers `error` first.
 */
export function handleConfigEditorMessage(msg: ConfigEditorMessage, model: ConfigEditorModel, host: ConfigEditorHost): void {
    const send = (): void => { host.post(configEditorState(model, host.getTarget())); };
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
                const edit: ConfigLayerEdit = msg.type === 'set' ? { op: 'set', path: p, value: msg.value } : { op: msg.type, path: p };
                model.write(target, edit);
                break;
            }
            case 'runCommand': {
                const command = typeof msg.command === 'string' ? msg.command : '';
                if (EXTERNAL_SETTINGS.some((e) => e.command === command)) { host.runCommand(command); }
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

let panel: vscode.WebviewPanel | undefined;

/** Open the editor (or bring it forward). */
export function showConfigurationEditor(context: vscode.ExtensionContext, model: ConfigEditorModel = defaultConfigEditorModel): void {
    if (panel) {
        panel.reveal();
        return;
    }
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
        runCommand: (command) => { void vscode.commands.executeCommand(command); },
    };
    created.webview.onDidReceiveMessage((msg: ConfigEditorMessage) => {
        try { handleConfigEditorMessage(msg, model, host); } catch (err) { reportException('configEditor.message', err); }
    });
    // Back in front: the files may have changed meanwhile (a hand edit, another window).
    created.onDidChangeViewState(() => { if (created.visible) { handleConfigEditorMessage({ type: 'refresh' }, model, host); } });
    created.onDidDispose(() => { if (panel === created) { panel = undefined; } });
    try {
        const codicons = extPath ? created.webview.asWebviewUri(vscode.Uri.file(path.join(extPath, 'node_modules', '@vscode', 'codicons', 'dist', 'codicon.css'))).toString() : '';
        created.webview.html = loadWebviewHtml(created.webview, 'configEditor', { init: { codiconsUri: codicons } });
    } catch (err) {
        reportException('configEditor.render', err);
    }
}

/** Register the command. */
export function registerConfigurationEditor(context: vscode.ExtensionContext): void {
    context.subscriptions.push(vscode.commands.registerCommand(CONFIGURATION_EDITOR_COMMAND, () => showConfigurationEditor(context)));
}
