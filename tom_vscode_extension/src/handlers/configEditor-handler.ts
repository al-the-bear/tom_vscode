/**
 * The layer-aware configuration editor (part-extension § 6; command
 * `tomAi.configurationEditor`, panel "Tom AI Configuration"): every key of
 * the configuration with its value per layer, the winning layer and an
 * "overridden" mark, grouped into the sections the Status Page had; the user
 * picks the layer a write goes to (only those this layout has) and takes a
 * value over into it, changes it there or removes it. Per section it carries
 * the Status Page's buttons (run by the Status Page's own host actions) and
 * the forms of the settings kept outside the configuration (Telegram, Chat
 * questions, the Quest Refresh switch, the Timer Schedule) — the Status Page
 * holds only status sections (13d_wslayout-4). The page is
 * `media/configEditor/` (through utils/webviewLoader.ts); the state is
 * utils/configEditorState.ts with utils/configEditorExtras.ts; the reads and
 * writes are TomAiConfiguration's layer model (configLayerModel.ts).
 *
 * Messages from the page: `ready` / `refresh` (state), `setLayer {layer}`,
 * `takeOver {path}`, `set {path, value}`, `remove {path}`, `statusAction
 * {action, params}` (one of CONFIG_EDITOR_STATUS_ACTIONS), `saveForm
 * {section, values}`. The host answers `state` (with `reveal` once when a
 * link or command named a section), and `error {message}` when a write is
 * refused.
 */

import * as path from 'path';
import * as vscode from 'vscode';

import { getExtensionPath, reportException } from './handler_shared.js';
import { loadWebviewHtml } from '../utils/webviewLoader';
import { TomAiConfiguration } from '../utils/tomAiConfiguration';
import { getLayout } from '../utils/workspaceLayout';
import { isWorkspaceOnlyKey } from '../utils/questConfigLayer';
import { buildConfigEditorState, CONFIG_EDITOR_SECTIONS, schemaInfoAt, schemaRefusal, type ConfigEditorState } from '../utils/configEditorState';
import { CONFIG_EDITOR_STATUS_ACTIONS, configEditorExtras, type ConfigEditorExtras } from '../utils/configEditorExtras';
import { isWritableConfigLayer, type ConfigKeyView, type ConfigLayer, type ConfigLayerEdit, type WritableConfigLayer } from '../utils/configLayerModel';
import { loadSendToChatConfig } from '../utils/sendToChatConfig';
import { compactionPickerState, type CompactionPickerConfig } from '../utils/compactionTarget';
import { ASSIST_PROMPT_INFO, ASSIST_PROMPT_USES } from '../utils/assistPrompts';
import { TODO_BUTTON_TEMPLATE_INFO, TODO_BUTTON_TEMPLATE_USES } from '../utils/todoButtonTemplates';

export const CONFIGURATION_EDITOR_COMMAND = 'tomAi.configurationEditor';
const PANEL_TITLE = 'Tom AI Configuration';
/** The page's target layer, kept per machine. */
export const CONFIG_EDITOR_TARGET_KEY = 'tomAi.configEditor.targetLayer';

/** What the editor reads, writes and runs: TomAiConfiguration's layer model and the Status Page's actions (a stand-in in the tests). */
export interface ConfigEditorModel {
    layers(): ConfigLayer[];
    describe(): ConfigKeyView[];
    write(layer: WritableConfigLayer, edit: ConfigLayerEdit): void;
    schema(): unknown;
    standalone(): boolean;
    extras(): ConfigEditorExtras;
    /** Run a Status Page action (statusPage-handler.ts `handleStatusAction`). */
    statusAction(action: string, message: Record<string, unknown>): Promise<void>;
}

/** The extras from the stores now: the configuration, Telegram, Chat questions, the Quest Refresh switch, the schedule. */
async function readExtras(): Promise<ConfigEditorExtras> {
    const config = (loadSendToChatConfig() ?? {}) as unknown as Record<string, unknown>;
    const [telegramConfig, telegramCommands, chatQuestions, questRefresh, timer] = await Promise.all([
        import('./telegram-config.js'), import('./telegram-commands.js'), import('./chatQuestions-config.js'),
        import('../managers/questRefreshStore.js'), import('../managers/timerEngine.js'),
    ]);
    const safe = <T>(read: () => T, fallback: T): T => { try { return read(); } catch { return fallback; } };
    return configEditorExtras({
        config,
        modelChoices: compactionPickerState(config as unknown as CompactionPickerConfig).choices,
        uses: {
            assist: ASSIST_PROMPT_USES.map((use) => ({ use, label: ASSIST_PROMPT_INFO[use].label, defaultName: ASSIST_PROMPT_INFO[use].defaultName })),
            todoButtons: TODO_BUTTON_TEMPLATE_USES.map((use) => ({ use, label: TODO_BUTTON_TEMPLATE_INFO[use].label, defaultName: TODO_BUTTON_TEMPLATE_INFO[use].defaultName })),
        },
        telegram: safe(() => telegramConfig.readEffectiveTelegramRaw() as Record<string, unknown>, {}),
        telegramPolling: safe(() => telegramCommands.isTelegramPollingActive(), false),
        chatQuestions: safe(() => chatQuestions.readChatQuestionsConfig(), { maxWaitMinutes: 0, fallbackPrompt: '' }),
        questRefreshActive: safe(() => questRefresh.QuestRefreshStore.instance.getPanelState('anthropic').active === true, false),
        schedule: safe(() => [...timer.TimerEngine.instance.schedule] as unknown[], []),
    });
}

let cachedExtras: ConfigEditorExtras | undefined;

export const defaultConfigEditorModel: ConfigEditorModel = {
    layers: () => TomAiConfiguration.instance.layers(),
    describe: () => TomAiConfiguration.instance.describeLayers(),
    write: (layer, edit) => TomAiConfiguration.instance.writeLayer(layer, edit),
    schema: () => TomAiConfiguration.loadSchema(),
    standalone: () => getLayout()?.standalone === true,
    extras: () => cachedExtras ?? configEditorExtras({
        config: {}, modelChoices: [], uses: { assist: [], todoButtons: [] }, telegram: {}, telegramPolling: false,
        chatQuestions: { maxWaitMinutes: 0, fallbackPrompt: '' }, questRefreshActive: false, schedule: [],
    }),
    statusAction: async (action, message) => {
        const { handleStatusAction } = await import('./statusPage-handler.js');
        await handleStatusAction(action, message);
    },
};

/** A message of the page. */
export interface ConfigEditorMessage {
    type?: string;
    layer?: unknown;
    path?: unknown;
    value?: unknown;
    action?: unknown;
    params?: unknown;
    section?: unknown;
    values?: unknown;
}

/** Where the host's answers go, the target layer is kept and a section to reveal waits. */
export interface ConfigEditorHost {
    post(message: ConfigEditorState | { type: 'error'; message: string }): void;
    getTarget(): string | undefined;
    setTarget(layer: string): void;
    /** The section a link or command named, once (then undefined). */
    takeReveal?(): string | undefined;
    /** Read the stores again before the state is built (the real host; the tests' models answer at once). */
    refreshExtras?(): Promise<void>;
    /** After a write or an action: the other views that show these settings refresh. */
    changed?(): void;
}

function keyPath(value: unknown): string[] | undefined {
    return Array.isArray(value) && value.length && value.every((s) => typeof s === 'string' && s) ? value as string[] : undefined;
}
function record(value: unknown): Record<string, unknown> {
    return value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : {};
}

/** The editor's state now, for the target layer the host keeps. */
export function configEditorState(model: ConfigEditorModel, target: string | undefined, reveal?: string): ConfigEditorState {
    return buildConfigEditorState({
        layers: model.layers(),
        views: model.describe(),
        schema: model.schema(),
        target,
        standalone: model.standalone(),
        blockedIn: (layer, p) => (layer === 'quest' || layer === 'questHost') && isWorkspaceOnlyKey(p) ? 'the workspace\'s alone: a quest cannot set it' : undefined,
        extras: model.extras(),
        ...(reveal ? { reveal } : {}),
    });
}

/**
 * Handle one message of the page: a write goes into the target layer the
 * host keeps (the page's own idea of it is not trusted); a Status Page action
 * runs only when the editor offers it; after every message the page gets the
 * state again. A refused write answers `error` first.
 */
export async function handleConfigEditorMessage(msg: ConfigEditorMessage, model: ConfigEditorModel, host: ConfigEditorHost): Promise<void> {
    const send = async (): Promise<void> => {
        await host.refreshExtras?.();
        host.post(configEditorState(model, host.getTarget(), host.takeReveal?.()));
    };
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
                const target = configEditorState(model, host.getTarget()).target;
                if (!target) { throw new Error('no layer to write into'); }
                // What the schema says a value is (e.g. a review member id's pattern), checked before it is written.
                const refusal = msg.type === 'set' ? schemaRefusal(schemaInfoAt(model.schema(), p), msg.value) : undefined;
                if (refusal) { throw new Error(`Not saved: ${p.join('.')} ${refusal}.`); }
                const edit: ConfigLayerEdit = msg.type === 'set' ? { op: 'set', path: p, value: msg.value } : { op: msg.type, path: p };
                model.write(target, edit);
                host.changed?.();
                break;
            }
            case 'statusAction': {
                const action = typeof msg.action === 'string' ? msg.action : '';
                if (!CONFIG_EDITOR_STATUS_ACTIONS.includes(action)) { throw new Error(`not an action of the editor: ${action || '(none)'}`); }
                await model.statusAction(action, { ...record(msg.params), action });
                host.changed?.();
                break;
            }
            case 'saveForm': {
                const section = typeof msg.section === 'string' ? msg.section : '';
                const form = model.extras().forms[section];
                if (!form) { throw new Error(`no form ${section || '(none)'}`); }
                const values = record(msg.values);
                const payload = form.save.wrap ? { ...form.save.params, [form.save.wrap]: values } : { ...form.save.params, ...values };
                await model.statusAction(form.save.action, { ...payload, action: form.save.action });
                host.changed?.();
                break;
            }
            default:
                return;
        }
    } catch (err) {
        host.post({ type: 'error', message: err instanceof Error ? err.message : String(err) });
    }
    await send();
}

let panel: vscode.WebviewPanel | undefined;
let pendingReveal: string | undefined;
let panelHost: ConfigEditorHost | undefined;
let panelModel: ConfigEditorModel = defaultConfigEditorModel;

/** Whether `section` is a section of the editor. */
function knownSection(section: unknown): section is string {
    return typeof section === 'string' && (CONFIG_EDITOR_SECTIONS.some((s) => s.id === section) || section === 'other');
}

/** Open the editor (or bring it forward), at `section` when given. */
export function showConfigurationEditor(context: vscode.ExtensionContext, section?: unknown, model: ConfigEditorModel = defaultConfigEditorModel): void {
    if (knownSection(section)) { pendingReveal = section; }
    if (panel && panelHost) {
        panel.reveal();
        void handleConfigEditorMessage({ type: 'refresh' }, panelModel, panelHost);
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
        takeReveal: () => { const s = pendingReveal; pendingReveal = undefined; return s; },
        refreshExtras: async () => { cachedExtras = await readExtras(); },
        // The prompt queue editor shows the two compaction model pickers too; the Status Page some of the values.
        changed: () => {
            void import('./queueEditor-handler.js').then((m) => m.refreshQueueEditorState()).catch(() => undefined);
            void import('./statusPage-handler.js').then((m) => m.refreshStatusPage()).catch(() => undefined);
        },
    };
    panelHost = host;
    created.webview.onDidReceiveMessage((msg: ConfigEditorMessage) => {
        handleConfigEditorMessage(msg, model, host).catch((err) => reportException('configEditor.message', err));
    });
    // Back in front: the files may have changed meanwhile (a hand edit, another window).
    created.onDidChangeViewState(() => { if (created.visible) { void handleConfigEditorMessage({ type: 'refresh' }, model, host); } });
    created.onDidDispose(() => { if (panel === created) { panel = undefined; panelHost = undefined; } });
    try {
        const codicons = extPath ? created.webview.asWebviewUri(vscode.Uri.file(path.join(extPath, 'node_modules', '@vscode', 'codicons', 'dist', 'codicon.css'))).toString() : '';
        created.webview.html = loadWebviewHtml(created.webview, 'configEditor', { init: { codiconsUri: codicons } });
    } catch (err) {
        reportException('configEditor.render', err);
    }
}

/** Register the command; its argument is a section to open (an editor section id). */
export function registerConfigurationEditor(context: vscode.ExtensionContext): void {
    context.subscriptions.push(vscode.commands.registerCommand(CONFIGURATION_EDITOR_COMMAND, (section?: unknown) => showConfigurationEditor(context, section)));
}
