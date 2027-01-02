/**
 * What the layer-aware configuration editor shows (handlers/configEditor-handler.ts,
 * media/configEditor/): the configuration's key paths grouped into the
 * sections the Status Page edits, each key with its value per layer, the
 * winning layer and whether it is overridden (configLayerModel.ts), the schema
 * facts its value editor needs, the layers a write may go to in this layout,
 * and the quest files' other sections, read-only.
 *
 * Pure: no `fs`, no `vscode`. Tested in `__tests__/configEditor.test.ts`.
 */

import { isPlainObject } from './configLayers';
import { isStructuredKey, ownerOf, resolvedSchemaAt, type SubEditorId } from './configKeyOwners';
import { listSource } from './layeredConfigEdit';
import type { ConfigEditorAction, ConfigEditorChoice, ConfigEditorExtras } from './configEditorExtras';
import { describeQuestSetting, QUEST_SETTINGS, questFieldSchema, questSettingRefusal, type QuestSettingId, type QuestSettingSource } from './questSettingsLayers';
import type { ConfigKeyView, ConfigLayer, ConfigLayerKind, WritableConfigLayer } from './configLayerModel';
import { describeConfigKey, layerWriteRefusal, WRITABLE_CONFIG_LAYERS } from './configLayerModel';

/** A section of the editor: the key paths it shows (prefixes, by whole segments). */
export interface ConfigEditorSectionDef {
    id: string;
    title: string;
    prefixes: string[];
    /** The Status Page edits these keys in a section of this name; false: the Status Page never showed them. */
    statusPage: boolean;
}

/**
 * The sections: first the Status Page's, in its order (its status sections
 * only where they hold configuration keys), then one per top-level key the
 * Status Page never showed. A key goes to the section with the longest prefix
 * that matches it; a key the schema does not know goes to *Unknown keys*.
 */
export const CONFIG_EDITOR_SECTIONS: readonly ConfigEditorSectionDef[] = [
    // The Status Page's sections.
    { id: 'trail', title: 'AI Trail', prefixes: ['trail'], statusPage: true },
    { id: 'bridge', title: 'Bridge', prefixes: ['bridge'], statusPage: true },
    { id: 'telegram', title: 'Telegram', prefixes: ['aiConversation'], statusPage: true },
    { id: 'executables', title: 'Executables', prefixes: ['bridge.executables', 'bridge.binaryPath'], statusPage: true },
    { id: 'commandlines', title: 'Commandlines', prefixes: ['commandlines', 'commandlinePostActions'], statusPage: true },
    { id: 'favorites', title: 'Favorites', prefixes: ['favorites'], statusPage: true },
    { id: 'localLlm', title: 'LLM Configurations', prefixes: ['localLlm'], statusPage: true },
    { id: 'compaction', title: 'History Compaction', prefixes: ['compaction', 'anthropic.memory'], statusPage: true },
    { id: 'transportRetry', title: 'Anthropic/LLM Transport Retry', prefixes: ['anthropic.transportRetry'], statusPage: true },
    { id: 'assistPrompts', title: 'Assist prompts', prefixes: ['assistPrompts'], statusPage: true },
    { id: 'todoButtons', title: 'Todo buttons', prefixes: ['anthropic.todoButtonTemplates'], statusPage: true },
    { id: 'review', title: 'Review', prefixes: ['review'], statusPage: true },
    { id: 'processNesting', title: 'Process nesting', prefixes: ['processNesting'], statusPage: true },
    { id: 'anthropic', title: 'Anthropic/LLM — Configurations', prefixes: ['anthropic'], statusPage: true },
    // The keys the Status Page never showed, by top-level key.
    { id: 'general', title: 'General', prefixes: ['userName', 'userConfigPath'], statusPage: false },
    { id: 'memory', title: 'Memory (Local LLM)', prefixes: ['memory'], statusPage: false },
    { id: 'todoPanel', title: 'Todo panel', prefixes: ['todoPanel'], statusPage: false },
    { id: 'questKeeperHeartbeat', title: 'Quest keeper heartbeat', prefixes: ['questKeeperHeartbeat'], statusPage: false },
    { id: 'todoBlocking', title: 'Blocked todos', prefixes: ['todoBlocking'], statusPage: false },
    { id: 'reloadRound', title: 'Reload round', prefixes: ['reloadRound'], statusPage: false },
    { id: 'questKeeperNotifications', title: 'Quest keeper notifications', prefixes: ['questKeeperNotifications'], statusPage: false },
    { id: 'leases', title: 'Resource leases', prefixes: ['leases'], statusPage: false },
    { id: 'collab', title: 'Agent collaboration', prefixes: ['collab'], statusPage: false },
    { id: 'releaseMaster', title: 'Release master', prefixes: ['releaseMaster'], statusPage: false },
    { id: 'deputy', title: 'Deputy (asks of queued processes)', prefixes: ['deputy'], statusPage: false },
    { id: 'processActionTemplates', title: 'Process action templates', prefixes: ['processActionTemplates'], statusPage: false },
    { id: 'editorListOrder', title: 'Editor list order', prefixes: ['editorListOrder'], statusPage: false },
    { id: 'issuePanels', title: 'Issues and Tests panels', prefixes: ['issuePanels'], statusPage: false },
    { id: 'stateMachines', title: 'State machines', prefixes: ['stateMachines'], statusPage: false },
    { id: 'externalApplications', title: 'External applications', prefixes: ['externalApplications'], statusPage: false },
    { id: 'windowStatus', title: 'Window status', prefixes: ['windowStatus'], statusPage: false },
    { id: 'mcpServer', title: 'MCP server (every quest)', prefixes: ['mcpServer'], statusPage: false },
    { id: 'remoteControl', title: 'Remote control', prefixes: ['remoteControl'], statusPage: true },
];

/**
 * What each section configures, where the extension uses it and how it relates to other keys and editors: the
 * explanation its `?` button shows. Every section of {@link CONFIG_EDITOR_SECTIONS} has one (a test checks it).
 */
export const CONFIG_SECTION_HELP: Readonly<Record<string, string>> = {
    trail: 'The trails every send writes: the raw trail (the prompt, answer, payload and tool calls as files per transport, read by the Trail Viewer), the summary trail (prompts and answers per subsystem), the compact host trail (`history/trail.<host>.md`, one block per turn, which the quest history is built from), and how long stored tool results are kept (tomAi_readPastToolResult reads them back). The history build of History Compaction reads the compact trail.',
    bridge: 'The Dart bridge (tom_bs) that runs DartScript and the CLI integration: its profiles (how it is started), the profile in use, and the binary folder per platform the profiles and executables refer to as `${binaryPath}`. Its timeouts and restarts are VS Code settings (`tomAi.bridge.*`), not keys of this file.',
    telegram: 'The older shared Telegram settings. A quest keeps its own Telegram settings in its files (the section Telegram (the quest\'s files)); this key is only read to seed them.',
    executables: 'The binaries the extension runs: tom_bs (the bridge), tomspecs (the TomSpecs checks and CodeSpecs tools), buildkit (the project list), each a path per platform (`${binaryPath}` from `bridge.binaryPath`). Unset: the binaries bundled with the extension.',
    commandlines: 'The commandlines of the commandline menu (the chord menu): a shell command or VS Code expression, its working folder, and the VS Code commands run after it (`postActions`, any command id). `commandlinePostActions` is the list `@T: Define Commandline` offers to pick post actions from.',
    favorites: 'The chord menu\'s favorites: a key, a label and the VS Code command it runs.',
    localLlm: 'The Local LLM configurations (an Ollama or OpenAI-style server and its model). The Local LLM transport sends with them, and the compaction and memory extraction models (History Compaction) may name one as `localLlm:<id>`.',
    compaction: 'How the quest history is built and memory extracted: the models (`anthropic:<id>` of Anthropic/LLM — Configurations, or `localLlm:<id>` of LLM Configurations), the templates (edited in the Global Template Editor), how often (every N rounds), and how much of the history, the raw turns and the tool results go into a prompt. The cross-configuration memory defaults (`anthropic.memory`) are here too.',
    transportRetry: 'When an Agent SDK or direct-API send fails mid-stream: how often it is tried again and which continuation prompt the retry sends (its templates are edited in the Global Template Editor, Anthropic Transport Retry).',
    assistPrompts: 'The prompts the extension runs to help you (Grill me, Explain in detail, Explain a decision, Finish review round, Gate decision, Out of budget, the background-work reminder, Promote memory). The templates are edited in the Global Template Editor (Assist Prompts); `assistPrompts.selected.<use>` picks the one each use runs.',
    todoButtons: 'Which prompt template (of `anthropic.userMessageTemplates`) the todo panel\'s Send and Queue buttons wrap a todo in: one for user-action todos, one for the others.',
    review: 'Reviews: the review setting (whether finished work is reviewed, the workspace level) and team review of TomSpecs documents (your member id, which signs your answers and marked changes and names your copy of a review round).',
    processNesting: 'Processes started from a process step (subprocesses, branches) nest on the process stack; above this depth a start asks first.',
    anthropic: 'The ANTHROPIC/LLM panel\'s setup: the configurations (transport, model), the profiles that bind a system prompt and tools to a configuration, the prompt templates of every send, the model prices for the cost lines, the API key variable and the Agent SDK\'s question templates. Profiles name configurations; queue items, sessions and todos name profiles and templates.',
    general: 'Who you are (your name in prompts and todo records) and where your user-global file is, the layer between the defaults and the shared files.',
    memory: 'The quest memory (`_ai/quests/<quest>/memory/`): the master switch, how much of it `${memory}` puts into a prompt, and the "remember" / "forget" keyword triggers.',
    todoPanel: 'The todo panel: the text of a todo\'s done notification and the time of day a due date\'s reminder goes out.',
    questKeeperHeartbeat: 'The quest keeper\'s heartbeat: the prompt its two timed requests (the system timer group quest-keeper, 12:30 and 21:00 by default; the times in the timed-requests editor) queue in the quest-keeper lane when the quest\'s trail or todos changed since the last one. `${heartbeatSessions}` lists the session live trails written since; the status check (open decisions, blocked todos, cancelled todos, stuck items) is appended. Unset: the built-in prompt. `natureCheckDays`: every how many days a heartbeat runs `buildkit :check --rule natures.declared` over the quest\'s repositories (default 7, 0: off).',
    reloadRound: 'The reload round (services/reloadRound.ts): Prepare all windows for reload (the Prompt Queue\'s heading button, @T: Prepare all windows for reload) pauses every window\'s runs and tells its running prompts to park in tomAi_readyForReload; a prompt that has not parked after `stillWorkingMinutes` (default 10) is marked still working in the banner — wait, or reload anyway.',
    todoBlocking: 'Blocked todos (services/versionBlockCheck.ts): how often each window checks the `blocked_until` conditions (`<package> >= <x.y.z>`) of its quests\' blocked todos against pub.dev — default every 15 minutes, also at window start and when a todo file changes; 0 switches the automatic check off. One window per quest checks (the lowest window id of the quest\'s open windows). A todo whose every condition is met is released (not-started, or decision-needed with open decisions) and the met condition leaves `blocked_until`. The command @T: Check version blocks now and the Check now buttons of the todo panel, the Prompt Queue and the phone check at once.',
    collab: 'Agent collaboration (services/agentMessageDelivery.ts): runs on this machine talk in agent groups through a supervisor; every message is an exchange, delivered into a waiting turn, pushed into a running Agent SDK turn when urgent, else as a message item at the front of the addressee\'s lane (a closed window: its quest\'s inbox). `reminderMinutes`: how long after the last reminder was handled a supervisor is reminded of the exchanges to it still unanswered (default 2; 0 off).',
    releaseMaster: 'The release master of each release run: how long a question about a proposal of the dependency update waits at night before it is written into the specification or the todo. Quest level in `extension_config.<quest>.yaml`.',
    deputy: 'The deputy setting (utils/deputySetting.ts): who answers an agent\'s ask raised while a process runs in the queue when you do not — wait for you (the default), the judge, the coordinator or the quest keeper, after some minutes. This is the workspace level; a quest\'s and a run\'s own setting win (the work-type line of the Prompt Queue editor\'s run tabs, RUNS and the PROCESS view shows and sets them). Tool approvals, plan proposals and process decisions are never covered.',
    leases: 'The lease switch of the prompt queue (services/queueLeases.ts): on, a todo\'s resources are claimed in the repositories\' lease tables before its work is sent, so two runs, also on two machines, do not work on the same ones; off, they are only checked and the item waits while another run holds one. This is the workspace default: a quest\'s own `leases.enabled` (its configuration layer), a run\'s `leases` queue setting and a running process\'s `settings.leases` win, innermost first. In the revisioning mode releasebranch-strict the todo\'s resources are claimed whatever the switch says; in releasebranch-free nothing is claimed for the work.',
    questKeeperNotifications: 'The what-changed prompts the quest keeper gets in its hidden quest-keeper lane (services/whatChanged.ts): the master switch and one per trigger — a completed todo (on), a completed group (off), a release phase finished (on), a release tagged (on), a merge into a followed branch (off). The workspace sets them here; a quest sets its own in its extension_config.<quest>.yaml, its keys winning, and the Prompt Queue panel\'s bell toggles the quest\'s master switch.',
    processActionTemplates: 'The prompt the PROCESS view\'s Proceed button queues, one template for every process; the steps\' own prompts go into it through `${action-prompt}`. Edited in the Process Template Editor.',
    editorListOrder: 'The order you gave the file-based lists of the editors (reusable prompts, group prompts, roles, role types, processes).',
    issuePanels: 'The Issues and Tests panels of @WS: the provider, which repositories (found in the workspace, added, left out), the statuses, labels and columns; `issueKit` for Issues, `testkit` for Tests, `common` for both.',
    stateMachines: 'The chord menu\'s state machines: commands that step a window state through a cycle.',
    externalApplications: 'Which application opens which file extensions when a file is opened outside VS Code.',
    windowStatus: 'Where each window writes its status (heartbeat) file, which RUNS and the cross-window tools read.',
    mcpServer: 'The standalone MCP server\'s settings for every quest: the networks a client without the API key is served from besides this machine (`keylessNetworks`, CIDR ranges such as a VPN\'s; none by default). The server\'s other settings — on or off, host, port, the API key variable, the tools — are each quest\'s (Status Page, MCP Server Configuration), and a quest\'s own `keylessNetworks` there replaces this list.',
    remoteControl: 'The remote control of the Tom AI windows from a phone or another computer: on or off, starting with the master window, the master quest (the quest whose window serves), the port (port + 1 serves the certificate authority), the local network and VPN ranges, and the push notifications (on or off, the kinds, the contact address). Set in the user-global file only, so every window of this machine reads one value: the other layers are refused, and a key written there by hand is ignored (Remove clears it).',
};

/** The help of the Unknown keys section. */
export const UNKNOWN_SECTION_HELP = 'Keys a layer sets that the configuration schema does not know: the extension does not read them (a removed or misspelt key). Remove clears them from the target layer.';
/** The help of the section of settings kept outside the configuration. */
export const EXTERNAL_SECTION_HELP = 'Settings that are not keys of this file: the timed requests\' schedule (their own store), and the quest\'s Telegram and chat-question settings (the quest\'s files). Edit opens them here; Save writes into their own place.';
/** The help of the quest files' other sections. */
export const QUEST_FILES_HELP = 'The other sections of the quest\'s own files (`config/extension_config.<quest>.yaml` and this host\'s), shown read-only: they belong to the views and editors that write them.';

/**
 * The Status Page's former configuration sections (their ids as `tomAi.statusPage <section>` and its links named
 * them) and the editor section that holds what they edited: the Status Page links them, and an entry point that
 * names one opens the editor there.
 */
export const MOVED_STATUS_SECTIONS: readonly { id: string; title: string; editorSection: string }[] = [
    { id: 'timerSchedule', title: 'Timer Schedule', editorSection: 'external' },
    { id: 'telegram', title: 'Telegram', editorSection: 'quest-telegram' },
    { id: 'chatQuestions', title: 'Chat questions', editorSection: 'quest-chatQuestions' },
    { id: 'executables', title: 'Executables', editorSection: 'executables' },
    { id: 'commandlines', title: 'Commandlines', editorSection: 'commandlines' },
    { id: 'favorites', title: 'Favorites', editorSection: 'favorites' },
    { id: 'configurations', title: 'LLM Configurations', editorSection: 'localLlm' },
    { id: 'historyCompaction', title: 'History Compaction', editorSection: 'compaction' },
    { id: 'transportRetry', title: 'Anthropic/LLM Transport Retry', editorSection: 'transportRetry' },
    { id: 'assistPrompts', title: 'Assist prompts', editorSection: 'assistPrompts' },
    { id: 'todoButtons', title: 'Todo buttons', editorSection: 'todoButtons' },
    { id: 'teamReview', title: 'Team review', editorSection: 'review' },
    { id: 'processNesting', title: 'Process nesting', editorSection: 'processNesting' },
    { id: 'anthropicConfigs', title: 'Anthropic/LLM — Configurations', editorSection: 'anthropic' },
];

/** The editor section of a former Status Page section, else undefined. */
export function editorSectionOfStatusSection(section: unknown): string | undefined {
    return MOVED_STATUS_SECTIONS.find((m) => m.id === section)?.editorSection;
}

/** The id of the section of the keys a layer sets that the schema does not know. */
export const UNKNOWN_SECTION_ID = 'unknown';

/**
 * Settings the Status Page edits that are not configuration keys: kept
 * elsewhere, edited on their own page. The editor lists them with a link.
 */
export const EXTERNAL_SETTINGS: readonly { id: string; title: string; where: string; overlay: SubEditorId; command?: string }[] = [
    { id: 'timerSchedule', title: 'Timer Schedule', where: 'the timed requests\' store', overlay: 'schedule', command: 'tomAi.editor.timedRequests' },
    { id: 'telegram', title: 'Telegram', where: 'the quest\'s extension_config files', overlay: 'telegram' },
    { id: 'chatQuestions', title: 'Chat questions', where: 'the quest\'s chat-questions.<host>.<quest>.yaml', overlay: 'chatQuestions' },
];
/** The ids of the settings kept elsewhere (the overlays saving into their stores). */
export type ExternalSettingId = 'timerSchedule' | 'telegram' | 'chatQuestions';

/** A key path's schema facts for its value editor. */
export interface KeySchemaInfo {
    type?: string;
    enum?: unknown[];
    /** The label the editor shows (the schema's `title`). */
    title?: string;
    description?: string;
    /**
     * The explanation the key's `?` button shows: what it configures, where the extension uses it and how it relates to
     * other keys (the schema's `x-help`, else its `description`).
     */
    help?: string;
    /** For an array: its items' type. */
    itemType?: string;
    /** Prose or a prompt (the schema's `"format": "multiline"`): edited in a text area. */
    multiline?: boolean;
    /** An older place the extension still reads, or no longer writes. */
    deprecated?: boolean;
}

/** The editor that owns a key, as the page opens it. */
export interface ConfigEditorOwner {
    id: string;
    editor: string;
    /** A page: the command and its arguments (the target layer in them). */
    command?: string;
    args?: unknown[];
    /** An overlay: the shared sub-editor, the key path it edits, its value in the target layer and the effective one. */
    overlay?: SubEditorId;
    path?: string[];
    target?: { set: boolean; value?: unknown };
    effective?: unknown;
    /** For the structured overlay: the path's schema, `$ref`s resolved. */
    schema?: unknown;
    /** An overlay: the layer its value comes from (the target when it sets it), and a higher layer that hides it. */
    source?: { layer?: string; label?: string; overriddenBy?: string; overriddenByLabel?: string };
}

/** One key as the editor shows it. */
export interface ConfigEditorKey extends ConfigKeyView {
    schema: KeySchemaInfo;
    /** The value in the target layer (set or not). */
    target: { set: boolean; value?: unknown };
    /** Why the target layer may not write it (e.g. a key a quest cannot set), else absent. */
    blocked?: string;
    /** The label shown (the schema's title, else the key's last segment made readable). */
    label: string;
    /** The values the key may take (utils/configEditorExtras.ts): the row edits it with a select. */
    choices?: ConfigEditorChoice[];
    /**
     * The editor that owns the key (utils/configKeyOwners.ts): the row shows
     * the values read-only and an Open editor button running `command` with
     * `args` (the editor starts on the target layer); no inline write.
     */
    owner?: ConfigEditorOwner;
    /** A structure (a map, an array of objects) no editor owns yet: no inline Set (Take over and Remove keep its shape). */
    structured?: boolean;
}

export interface ConfigEditorSection {
    id: string;
    title: string;
    /** What the section configures and how it relates (its `?` button). */
    help: string;
    keys: ConfigEditorKey[];
    /** The Status Page edits these keys too (false: a section of keys it never showed; the Unknown keys). */
    statusPage: boolean;
    /** The keys of this section are not in the schema. */
    unknown?: boolean;
    /** The Status Page's buttons of this section (utils/configEditorExtras.ts), run by its host actions. */
    actions?: ConfigEditorAction[];
    /** A setting the quest keeps in its own files (its keys are `quest:<setting>.<field>`), with those files. */
    questSetting?: { id: string; files: { quest: string; questHost: string } };
}

/** A layer as the editor's layer picker and header show it. */
export interface ConfigEditorLayer {
    kind: ConfigLayerKind;
    label: string;
    file?: string;
    exists: boolean;
    unreadable?: boolean;
    writable: boolean;
}

export interface ConfigEditorState {
    type: 'state';
    layers: ConfigEditorLayer[];
    /** The layers a write may go to here, lowest first. */
    targets: WritableConfigLayer[];
    target: WritableConfigLayer;
    /** One file layer: a standalone layout, or a window whose workspace folder is the root. */
    layoutNote?: string;
    sections: ConfigEditorSection[];
    /** The quest files' other sections (telegram, …), read-only. */
    questSections: { layer: ConfigLayerKind; label: string; file?: string; sections: Record<string, unknown> }[];
    external: typeof EXTERNAL_SETTINGS;
    /** The help of the section of settings kept outside the configuration, and of the quest files' other sections. */
    externalHelp: string;
    questFilesHelp: string;
    /**
     * The values the overlays of settings kept elsewhere start from (`timerSchedule`, `telegram`,
     * `chatQuestions`), as the host read them.
     */
    externalValues: Record<string, unknown>;
    /** A section to open and scroll to once (the editor opened at a section). */
    reveal?: string;
}

type SchemaNode = { type?: unknown; properties?: Record<string, SchemaNode>; items?: SchemaNode; enum?: unknown[]; title?: unknown; description?: unknown; format?: unknown; deprecated?: unknown; $ref?: string; additionalProperties?: unknown; 'x-help'?: unknown };

function resolve(node: SchemaNode | undefined, root: SchemaNode): SchemaNode | undefined {
    let cur = node;
    for (let i = 0; cur?.$ref && i < 10; i++) {
        const ref = cur.$ref;
        if (!ref.startsWith('#/')) { return cur; }
        let target: unknown = root;
        for (const seg of ref.slice(2).split('/')) { target = isPlainObject(target) ? target[seg] : undefined; }
        cur = isPlainObject(target) ? target as SchemaNode : undefined;
    }
    return cur;
}

function typeOf(node: SchemaNode | undefined): string | undefined {
    if (!node) { return undefined; }
    if (typeof node.type === 'string') { return node.type; }
    if (Array.isArray(node.type)) { return (node.type as unknown[]).find((t) => t !== 'null') as string | undefined; }
    if (node.properties) { return 'object'; }
    return undefined;
}

/** The schema facts of `path` (properties walked, `$ref` followed); `{}` when the schema does not name it. */
export function schemaInfoAt(schema: unknown, path: readonly string[]): KeySchemaInfo {
    const root = isPlainObject(schema) ? schema as SchemaNode : {};
    let node: SchemaNode | undefined = resolve(root, root);
    // The property as its parent declares it: its own `x-help` / description win over its `$ref` target's.
    let site: SchemaNode | undefined;
    for (const seg of path) {
        node = resolve(node, root);
        const next: SchemaNode | undefined = node?.properties?.[seg] ?? (isPlainObject(node?.additionalProperties) ? node?.additionalProperties as SchemaNode : undefined);
        if (!next) { return {}; }
        site = next;
        node = resolve(next, root);
    }
    if (!node) { return {}; }
    const info: KeySchemaInfo = {};
    const help = [site?.['x-help'], node['x-help'], site?.description, node.description].find((h): h is string => typeof h === 'string' && h.trim() !== '');
    if (help) { info.help = help; }
    const t = typeOf(node);
    if (t) { info.type = t; }
    if (Array.isArray(node.enum)) { info.enum = node.enum; }
    if (typeof node.title === 'string') { info.title = node.title; }
    if (typeof node.description === 'string') { info.description = node.description; }
    if (node.format === 'multiline') { info.multiline = true; }
    if (node.deprecated === true) { info.deprecated = true; }
    if (t === 'array') {
        const it = typeOf(resolve(node.items, root));
        if (it) { info.itemType = it; }
    }
    return info;
}

/** A key's last segment made readable, for a key the schema gives no title: `promptInterval` → `Prompt interval`. */
export function readableKey(path: readonly string[]): string {
    const last = path[path.length - 1] ?? '';
    const words = last.replace(/[_-]+/g, ' ').replace(/([a-z0-9])([A-Z])/g, '$1 $2').replace(/([A-Z])([A-Z][a-z])/g, '$1 $2').toLowerCase().trim();
    return words ? words[0].toUpperCase() + words.slice(1) : last;
}

/** The section of key path `path` by its prefixes: the longest matching prefix, else *Unknown keys*. */
export function sectionOf(path: readonly string[], sections: readonly ConfigEditorSectionDef[] = CONFIG_EDITOR_SECTIONS): string {
    const key = path.join('.');
    let best: { id: string; length: number } | undefined;
    for (const s of sections) {
        for (const p of s.prefixes) {
            if (key === p || key.startsWith(`${p}.`)) {
                if (!best || p.length > best.length) { best = { id: s.id, length: p.length }; }
            }
        }
    }
    return best?.id ?? UNKNOWN_SECTION_ID;
}

/** The writable layers present in `layers`, lowest first. */
export function targetLayers(layers: readonly ConfigLayer[]): WritableConfigLayer[] {
    const present = new Set(layers.filter((l) => l.writable).map((l) => l.kind));
    return WRITABLE_CONFIG_LAYERS.filter((k) => present.has(k));
}

export interface ConfigEditorInput {
    layers: readonly ConfigLayer[];
    views: readonly ConfigKeyView[];
    schema: unknown;
    /** The layer the user picked (falls back to the root when it is not there). */
    target?: string;
    standalone?: boolean;
    /** Why a key may not be written into a layer (e.g. a quest layer and the compaction models), else undefined. */
    blockedIn?: (layer: WritableConfigLayer, path: readonly string[]) => string | undefined;
    /** The values of the settings kept elsewhere (see ConfigEditorState.externalValues). */
    externalValues?: Record<string, unknown>;
    /**
     * The settings the quest keeps in its own files (Telegram, Chat questions, the MCP server): their quest and
     * host layers' sections, shown per layer like the configuration's keys (utils/questSettingsLayers.ts).
     * Absent without a quest.
     */
    questSettings?: Partial<Record<QuestSettingId, QuestSettingSource>>;
    /** The choices and the section buttons (utils/configEditorExtras.ts). */
    extras?: ConfigEditorExtras;
    /** A section to open and scroll to once (the editor opened at a section). */
    reveal?: string;
}

/** The editor's state: sections with their keys, the layers, the target, the quest files' sections. */
export function buildConfigEditorState(input: ConfigEditorInput): ConfigEditorState {
    const targets = targetLayers(input.layers);
    const target: WritableConfigLayer = targets.includes(input.target as WritableConfigLayer) ? input.target as WritableConfigLayer : (targets.includes('root') ? 'root' : targets[0]);
    const byId = new Map<string, ConfigEditorSection>();
    for (const s of CONFIG_EDITOR_SECTIONS) { byId.set(s.id, { id: s.id, title: s.title, help: CONFIG_SECTION_HELP[s.id] ?? '', keys: [], statusPage: s.statusPage }); }
    byId.set(UNKNOWN_SECTION_ID, { id: UNKNOWN_SECTION_ID, title: 'Unknown keys', help: UNKNOWN_SECTION_HELP, keys: [], statusPage: false, unknown: true });
    for (const view of input.views) {
        const inTarget = view.values.find((v) => v.layer === target);
        // A key written to some layers only (the remote control: the user-global file alone), else the caller's rule.
        const blocked = layerWriteRefusal(target, view.path) ?? input.blockedIn?.(target, view.path);
        const schema = schemaInfoAt(input.schema, view.path);
        // A key the schema does not know is an Unknown key, whatever its prefix (e.g. trail.cleanupDays).
        const section = Object.keys(schema).length ? sectionOf(view.path) : UNKNOWN_SECTION_ID;
        const owner = ownerOf(view.path);
        byId.get(section)!.keys.push({
            ...view,
            schema,
            label: schema.title ?? readableKey(view.path),
            ...(owner ? { owner: ownerState(owner, input, target) } : {}),
            ...(!owner && isStructuredKey(input.schema, view.path) ? { structured: true } : {}),
            target: inTarget?.set ? { set: true, value: inTarget.value } : { set: false },
            ...(blocked ? { blocked } : {}),
        });
    }
    // The quest's own settings, per layer, before the Unknown keys.
    const unknownSection = byId.get(UNKNOWN_SECTION_ID)!;
    byId.delete(UNKNOWN_SECTION_ID);
    if (input.questSettings) {
        for (const spec of QUEST_SETTINGS) {
            const views = describeQuestSetting(spec, input.questSettings[spec.id] ?? {});
            byId.set(`quest-${spec.id}`, {
                id: `quest-${spec.id}`,
                title: `${spec.title} (the quest's files)`,
                help: spec.help,
                statusPage: true,
                questSetting: { id: spec.id, files: spec.files },
                keys: views.map((view) => {
                    const inTarget = view.values.find((v) => v.layer === target);
                    const blocked = questSettingRefusal(spec, view.field, target);
                    const { field, ...plain } = view;
                    return {
                        ...plain,
                        schema: questFieldSchema(field),
                        label: field.title,
                        target: inTarget?.set ? { set: true, value: inTarget.value } : { set: false },
                        ...(blocked ? { blocked } : {}),
                    };
                }),
            });
        }
    }
    byId.set(UNKNOWN_SECTION_ID, unknownSection);
    // The choices of a key and the buttons of a section.
    if (input.extras) {
        for (const section of byId.values()) {
            const actions = input.extras.actions[section.id];
            if (actions?.length) { section.actions = actions; }
            for (const k of section.keys) {
                const choices = input.extras.choices[k.key];
                if (choices && !k.owner) { k.choices = choices; }
            }
        }
    }
    const fileLayers = input.layers.filter((l) => l.kind === 'root' || l.kind === 'workspace');
    const layoutNote = fileLayers.length === 1
        ? (input.standalone ? 'A standalone workspace: its own .tom file is the one file layer.' : 'This window\'s workspace folder is the root: the root file is the one file layer.')
        : undefined;
    return {
        type: 'state',
        layers: input.layers.map((l) => ({ kind: l.kind, label: l.label, ...(l.file ? { file: l.file } : {}), exists: l.exists, ...(l.unreadable ? { unreadable: true } : {}), writable: l.writable })),
        targets,
        target,
        ...(layoutNote ? { layoutNote } : {}),
        sections: [...byId.values()].filter((s) => s.keys.length),
        questSections: input.layers
            .filter((l) => (l.kind === 'quest' || l.kind === 'questHost') && l.sections && Object.keys(l.sections).length)
            .map((l) => ({ layer: l.kind, label: l.label, ...(l.file ? { file: l.file } : {}), sections: withoutQuestSettings(l.sections as Record<string, unknown>, !!input.questSettings) }))
            .filter((q) => Object.keys(q.sections).length),
        external: EXTERNAL_SETTINGS,
        externalHelp: EXTERNAL_SECTION_HELP,
        questFilesHelp: QUEST_FILES_HELP,
        externalValues: input.externalValues ?? {},
        ...(input.reveal ? { reveal: input.reveal } : {}),
    };
}

/** The quest files' sections without the settings shown per layer (when they are). */
function withoutQuestSettings(sections: Record<string, unknown>, shown: boolean): Record<string, unknown> {
    if (!shown) { return sections; }
    return Object.fromEntries(Object.entries(sections).filter(([k]) => !QUEST_SETTINGS.some((s) => s.id === k)));
}

/** How the page opens a key's owner: the command with the target layer, or the overlay with the value it edits. */
function ownerState(owner: NonNullable<ReturnType<typeof ownerOf>>, input: ConfigEditorInput, target: WritableConfigLayer): ConfigEditorOwner {
    const out: ConfigEditorOwner = { id: owner.id, editor: owner.editor };
    if (owner.command) { out.command = owner.command; out.args = owner.args?.(target) ?? []; }
    if (owner.overlay) { out.overlay = owner.overlay; }
    if (owner.path) {
        const view = describeConfigKey(input.layers, owner.path);
        const inTarget = view.values.find((v) => v.layer === target);
        out.path = owner.path;
        out.target = inTarget?.set ? { set: true, value: inTarget.value } : { set: false };
        out.effective = view.effective;
        if (owner.overlay === 'structured') { out.schema = resolvedSchemaAt(input.schema, owner.path); }
        const src = listSource(input.layers, target, owner.path);
        const label = (kind?: string): string | undefined => kind ? input.layers.find((l) => l.kind === kind)?.label ?? kind : undefined;
        out.source = {
            ...(src.source ? { layer: src.source, label: label(src.source) } : {}),
            ...(src.overriddenBy ? { overriddenBy: src.overriddenBy, overriddenByLabel: label(src.overriddenBy) } : {}),
        };
    }
    return out;
}
