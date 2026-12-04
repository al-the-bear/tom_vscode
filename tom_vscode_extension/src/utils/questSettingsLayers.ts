/**
 * The settings a quest keeps in its own files, outside `tom_vscode_extension.json`,
 * as the configuration editor shows them per layer: Telegram, Chat questions
 * and the MCP server. Each has three layers, read in this order:
 *
 *   - defaults   — the values the extension uses when nothing is set;
 *   - quest      — the quest's `config/extension_config.<quest>.yaml` (every host);
 *   - questHost  — this host's file: `config/extension_config.<host>.<quest>.yaml`
 *                  (Telegram, MCP) or `chat-questions.<host>.<quest>.yaml` (Chat questions).
 *
 * A field of a higher layer wins over a lower one's. Host-only fields (the
 * bot token variable, enabled and autostart of Telegram, the MCP server's
 * autostart) live in this host's file only: a write of one into the quest
 * layer is refused. Pure: the stores read and write the files
 * (handlers/configEditorExternal.ts).
 */

import type { ConfigKeyView, LayerValue } from './configLayerModel';
import type { KeySchemaInfo } from './configEditorState';

export type QuestSettingId = 'telegram' | 'chatQuestions' | 'mcpServer';
export type QuestSettingLayer = 'defaults' | 'quest' | 'questHost';

export interface QuestSettingField {
    name: string;
    title: string;
    description?: string;
    type: 'boolean' | 'integer' | 'string' | 'array';
    itemType?: 'integer' | 'string';
    enum?: string[];
    multiline?: boolean;
    /** Lives in this host's file only. */
    hostOnly?: boolean;
}

export interface QuestSettingSpec {
    id: QuestSettingId;
    title: string;
    /** The files of its quest and host layers, for the notes. */
    files: { quest: string; questHost: string };
    /** What the setting configures and how it relates (its section's `?` button). */
    help: string;
    fields: QuestSettingField[];
    defaults: Record<string, unknown>;
}

export const QUEST_SETTINGS: readonly QuestSettingSpec[] = [
    {
        id: 'telegram',
        title: 'Telegram',
        help: 'The quest\'s Telegram bot: questions, notifications and remote prompts reach you on Telegram. The chat id and the allowed users are the quest\'s (every host); whether this host runs the bot, starts it with the window and which variable holds its token are this host\'s. tomAi_notifyUser and the asking tools use it when it is set up.',
        files: { quest: 'extension_config.<quest>.yaml, section telegram', questHost: 'extension_config.<host>.<quest>.yaml, section telegram' },
        fields: [
            { name: 'enabled', title: 'Enabled', type: 'boolean', hostOnly: true, description: 'Whether this host runs the quest\'s bot.' },
            { name: 'autostart', title: 'Start with the window', type: 'boolean', hostOnly: true, description: 'Start this host\'s bot when the window opens.' },
            { name: 'botTokenEnv', title: 'Bot token variable', type: 'string', hostOnly: true, description: 'The environment variable holding the bot token (never the token).' },
            { name: 'defaultChatId', title: 'Chat id', type: 'integer', description: 'The chat the bot writes to; also an allowed user.' },
            { name: 'allowedUserIds', title: 'Allowed user ids', type: 'array', itemType: 'integer', description: 'The Telegram users whose messages the bot accepts, besides the chat id.' },
            { name: 'pollIntervalMs', title: 'Poll interval (ms)', type: 'integer', description: 'How often the bot asks Telegram for new messages.' },
        ],
        defaults: { enabled: false, autostart: false, botTokenEnv: '', defaultChatId: 0, allowedUserIds: [], pollIntervalMs: 2000 },
    },
    {
        id: 'chatQuestions',
        title: 'Chat questions',
        help: 'How long tomAi_askUser and the other asking tools block the queue waiting for your answer, and the reply sent when that wait runs out. 0: they wait until you answer.',
        files: { quest: 'extension_config.<quest>.yaml, section chatQuestions', questHost: 'chat-questions.<host>.<quest>.yaml' },
        fields: [
            { name: 'maxWaitMinutes', title: 'Longest wait (minutes)', type: 'integer', description: 'How long an ask may block the queue; 0 waits until the user answers.' },
            { name: 'fallbackPrompt', title: 'Reply when it times out', type: 'string', multiline: true, description: 'The answer an ask gets when its wait (Longest wait) runs out.' },
        ],
        defaults: { maxWaitMinutes: 0, fallbackPrompt: 'The user didn\'t answer. Please follow your recommendations.' },
    },
    {
        id: 'mcpServer',
        title: 'MCP server',
        help: 'The quest\'s standalone MCP server, which offers the extension\'s tools to other MCP clients (Claude Code, Claude Desktop): whether it runs, where it listens, the bearer token\'s variable and which tools it offers. Whether this host starts it with the window is this host\'s.',
        files: { quest: 'extension_config.<quest>.yaml, section mcpServer', questHost: 'extension_config.<host>.<quest>.yaml, section mcpServer' },
        fields: [
            { name: 'enabled', title: 'Enabled', type: 'boolean', description: 'Whether the quest has an MCP server.' },
            { name: 'autostart', title: 'Start with the window', type: 'boolean', hostOnly: true, description: 'Start this host\'s MCP server when the window opens.' },
            { name: 'host', title: 'Bind address', type: 'string', description: 'The address the server listens on (0.0.0.0: every interface).' },
            { name: 'basePort', title: 'First port', type: 'integer', description: 'The first port tried; the next free one is taken when it is in use.' },
            { name: 'apiKeyEnv', title: 'API key variable', type: 'string', description: 'The environment variable holding the inbound bearer token.' },
            { name: 'allowWriteWithoutAuth', title: 'Write tools without a key', type: 'boolean', description: 'Offer the writing tools also to clients without the bearer token.' },
            { name: 'toolsMode', title: 'Tools', type: 'string', enum: ['all', 'readonly', 'custom'], description: 'Which tools the server offers: all, the read-only ones, or the list of Enabled tools.' },
            { name: 'enabledTools', title: 'Enabled tools (custom)', type: 'array', itemType: 'string', description: 'The tools offered when Tools is custom.' },
        ],
        defaults: { enabled: false, autostart: false, host: '0.0.0.0', basePort: 19920, apiKeyEnv: '', allowWriteWithoutAuth: false, toolsMode: 'all', enabledTools: [] },
    },
];

/** The quest and host layers' sections of a setting, as read from the files (undefined: absent). */
export interface QuestSettingSource {
    quest?: Record<string, unknown>;
    host?: Record<string, unknown>;
}

/** The pseudo key path the configuration editor uses for a field: `['quest:<setting>', <field>]`. */
export const QUEST_SETTING_PREFIX = 'quest:';
export function questSettingPath(id: QuestSettingId, field: string): string[] { return [`${QUEST_SETTING_PREFIX}${id}`, field]; }
/** The setting and field of a pseudo key path, else undefined. */
export function parseQuestSettingPath(path: readonly string[]): { spec: QuestSettingSpec; field: QuestSettingField } | undefined {
    if (path.length !== 2 || !path[0].startsWith(QUEST_SETTING_PREFIX)) { return undefined; }
    const spec = QUEST_SETTINGS.find((s) => s.id === path[0].slice(QUEST_SETTING_PREFIX.length));
    const field = spec?.fields.find((f) => f.name === path[1]);
    return spec && field ? { spec, field } : undefined;
}

const has = (obj: Record<string, unknown> | undefined, key: string): boolean => !!obj && Object.prototype.hasOwnProperty.call(obj, key) && obj[key] !== undefined;

/** One field per layer, as the configuration editor's keys are described (configLayerModel.ts ConfigKeyView). */
export function describeQuestSetting(spec: QuestSettingSpec, source: QuestSettingSource): Array<ConfigKeyView & { field: QuestSettingField }> {
    return spec.fields.map((field) => {
        const values: LayerValue[] = [
            { layer: 'defaults', set: has(spec.defaults, field.name), value: spec.defaults[field.name] },
            { layer: 'quest', set: has(source.quest, field.name), ...(has(source.quest, field.name) ? { value: source.quest![field.name] } : {}) },
            { layer: 'questHost', set: has(source.host, field.name), ...(has(source.host, field.name) ? { value: source.host![field.name] } : {}) },
        ];
        const setters = values.filter((v) => v.set);
        const winner = setters[setters.length - 1];
        const path = questSettingPath(spec.id, field.name);
        return {
            path,
            key: path.join('.'),
            values,
            ...(winner ? { winner: winner.layer, effective: winner.value } : {}),
            overridden: setters.length > 1,
            field,
        } as ConfigKeyView & { field: QuestSettingField };
    });
}

/** The schema facts the configuration editor's value editor takes for a field. */
export function questFieldSchema(field: QuestSettingField): KeySchemaInfo {
    return {
        type: field.type,
        title: field.title,
        ...(field.description ? { description: field.description, help: field.description } : {}),
        ...(field.enum ? { enum: field.enum } : {}),
        ...(field.itemType ? { itemType: field.itemType } : {}),
        ...(field.multiline ? { multiline: true } : {}),
    };
}

/** Why `field` may not be written into `layer`, else undefined. */
export function questSettingRefusal(spec: QuestSettingSpec, field: QuestSettingField, layer: string): string | undefined {
    if (layer !== 'quest' && layer !== 'questHost') {
        return `kept in the quest's files: pick Quest or Quest, this host to write ${spec.title} settings`;
    }
    if (field.hostOnly && layer === 'quest') { return `a field of this host: only Quest, this host (${spec.files.questHost})`; }
    return undefined;
}

/** A value checked against the field's type, else the reason it is refused. */
export function questFieldValueRefusal(field: QuestSettingField, value: unknown): string | undefined {
    const ok = (t: string, v: unknown): boolean => t === 'integer' ? Number.isInteger(v) : t === 'boolean' ? typeof v === 'boolean' : typeof v === 'string';
    if (field.type === 'array') {
        if (!Array.isArray(value) || !value.every((v) => ok(field.itemType ?? 'string', v))) { return `${field.title}: a list of ${field.itemType === 'integer' ? 'whole numbers' : 'texts'} is needed`; }
        return undefined;
    }
    if (!ok(field.type, value)) { return `${field.title}: ${field.type === 'integer' ? 'a whole number' : field.type === 'boolean' ? 'yes or no' : 'a text'} is needed`; }
    if (field.enum && !field.enum.includes(value as string)) { return `${field.title}: one of ${field.enum.join(', ')}`; }
    if (field.type === 'integer' && (value as number) < 0) { return `${field.title}: 0 or more`; }
    return undefined;
}

/**
 * What an overlay's Save writes into `layer` for a setting: the fields whose
 * edited value differs from the effective one or that the layer sets already
 * (`into: layer`); a host-only field goes into this host's file whatever the
 * layer (`into: 'questHost'`).
 */
export function overlayFieldWrites(spec: QuestSettingSpec, source: QuestSettingSource, layer: 'quest' | 'questHost', edited: Record<string, unknown>): Array<{ field: string; into: 'quest' | 'questHost'; value: unknown }> {
    const views = describeQuestSetting(spec, source);
    const out: Array<{ field: string; into: 'quest' | 'questHost'; value: unknown }> = [];
    for (const v of views) {
        const name = v.field.name;
        if (!Object.prototype.hasOwnProperty.call(edited, name)) { continue; }
        const into: 'quest' | 'questHost' = v.field.hostOnly ? 'questHost' : layer;
        const setThere = v.values.find((x) => x.layer === into)?.set === true;
        if (JSON.stringify(edited[name]) !== JSON.stringify(v.effective) || setThere) { out.push({ field: name, into, value: edited[name] }); }
    }
    return out;
}
