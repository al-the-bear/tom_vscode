/**
 * What the configuration editor carries beyond the generic key rows, taken
 * over from the Status Page's configuration sections (13d_wslayout-4):
 *
 *   - choices: the values a key may take where the Status Page offered a list
 *     (the compaction and memory-extraction models, the template of each use,
 *     the memory auto-extract mode); these keys are listed even unset;
 *   - actions: the Status Page's buttons per section (the Anthropic
 *     configuration wizard, Test API key, the compaction dry run, the
 *     templates' Edit / Add / Delete, …), run by the Status Page's own host
 *     actions (statusPage-handler.ts `handleStatusAction`);
 *   - forms: the settings kept outside the configuration (Telegram, Chat
 *     questions, the Quest Refresh switch of this quest, the Timer Schedule),
 *     saved through their own stores by the same host actions.
 *
 * Pure: the caller reads the stores. Tested in `__tests__/configEditor.test.ts`.
 */

import { isPlainObject } from './configLayers';

/** A button of a section: posts the Status Page action `action` with `params`. */
export interface ConfigEditorAction {
    action: string;
    label: string;
    title?: string;
    params?: Record<string, unknown>;
}

/** A field of a form. `numberList`: comma-separated whole numbers. */
export interface ConfigEditorFormField {
    name: string;
    label: string;
    type: 'text' | 'number' | 'boolean' | 'textarea' | 'json' | 'numberList';
    value: unknown;
    title?: string;
}

/** A form of a setting kept outside the configuration. */
export interface ConfigEditorForm {
    title: string;
    note?: string;
    fields: ConfigEditorFormField[];
    /** Save: the action, sent with `params` and the fields' values (under `wrap` when given). */
    save: { action: string; label?: string; wrap?: string; params?: Record<string, unknown> };
    actions?: ConfigEditorAction[];
}

export interface ConfigEditorChoice { value: string; label: string }

export interface ConfigEditorExtras {
    /** Key path (dotted) → the values it may take. */
    choices: Record<string, ConfigEditorChoice[]>;
    /** Section id → its buttons. */
    actions: Record<string, ConfigEditorAction[]>;
    /** Section id → its form. */
    forms: Record<string, ConfigEditorForm>;
}

/**
 * The Status Page actions the editor may run (the host refuses any other).
 * Every one exists in `handleStatusAction` and is tested there or here.
 */
export const CONFIG_EDITOR_STATUS_ACTIONS: readonly string[] = [
    'addAnthropicConfiguration', 'editAnthropicConfiguration', 'deleteAnthropicConfiguration', 'testAnthropicApiKey',
    'deleteLlmConfiguration',
    'runCompactionDryRun',
    'editCompactionTemplate', 'addCompactionTemplate', 'deleteCompactionTemplate',
    'editMemoryExtractionTemplate', 'addMemoryExtractionTemplate', 'deleteMemoryExtractionTemplate',
    'editTransportRetryTemplate', 'addTransportRetryTemplate', 'deleteTransportRetryTemplate',
    'editAssistPrompt', 'addAssistPrompt', 'deleteAssistPrompt',
    'editTodoButtonTemplate',
    'startTelegram', 'stopTelegram', 'testTelegram', 'updateTelegram',
    'updateChatQuestions',
    'setQuestRefreshActive',
    'saveSchedule',
];

/** The uses of the assist prompts and the todo buttons, with their labels (from their modules). */
export interface ConfigEditorUses {
    assist: { use: string; label: string; defaultName: string }[];
    todoButtons: { use: string; label: string; defaultName: string }[];
}

export interface ConfigEditorExtrasInput {
    /** The configuration as readers see it (the layers merged). */
    config: Record<string, unknown>;
    /** The compaction / memory-extraction model choices (compactionPickerState). */
    modelChoices: ConfigEditorChoice[];
    uses: ConfigEditorUses;
    /** Telegram: the quest's effective settings, and whether this window polls. */
    telegram: Record<string, unknown>;
    telegramPolling: boolean;
    chatQuestions: { maxWaitMinutes: number; fallbackPrompt: string };
    /** Whether the Quest Refresh runs for this quest (the Anthropic panel). */
    questRefreshActive: boolean;
    schedule: unknown[];
}

function at(obj: unknown, ...path: string[]): unknown {
    let cur = obj;
    for (const p of path) { cur = isPlainObject(cur) ? cur[p] : undefined; }
    return cur;
}
function entries(value: unknown): Record<string, unknown>[] {
    return Array.isArray(value) ? value.filter(isPlainObject) as Record<string, unknown>[] : [];
}
function templateChoices(list: unknown): ConfigEditorChoice[] {
    return entries(list).filter((t) => typeof t.id === 'string' && t.id).map((t) => ({ value: String(t.id), label: String(t.name || t.id) }));
}
function nameOf(entry: Record<string, unknown>): string {
    return String(entry.name || entry.id || '?');
}
function str(value: unknown): string {
    return typeof value === 'string' ? value : '';
}

export const AUTO_EXTRACT_MODES: readonly ConfigEditorChoice[] = [
    { value: 'all', label: 'All modes (the default)' },
    { value: 'never', label: 'Never' },
    { value: 'summary', label: 'Only on Summary mode' },
    { value: 'trim_and_summary', label: 'Only on Trim+Summary mode' },
    { value: 'llm_extract', label: 'Only on LLM Extract mode' },
];

/** The choices, the actions and the forms for the configuration `input.config`. */
export function configEditorExtras(input: ConfigEditorExtrasInput): ConfigEditorExtras {
    const c = input.config;
    const choices: Record<string, ConfigEditorChoice[]> = {
        'compaction.compactionModel': input.modelChoices,
        'compaction.memoryExtractionModel': input.modelChoices,
        'compaction.compactionTemplateId': templateChoices(at(c, 'compaction', 'templates')),
        'compaction.memoryExtractionTemplateId': templateChoices(at(c, 'compaction', 'memoryExtractionTemplates')),
        'anthropic.transportRetry.templateId': templateChoices(at(c, 'anthropic', 'transportRetry', 'templates')),
        'anthropic.memory.autoExtractMode': [...AUTO_EXTRACT_MODES],
    };
    const assistTemplates = templateChoices(at(c, 'assistPrompts', 'templates'));
    for (const u of input.uses.assist) { choices[`assistPrompts.selected.${u.use}`] = assistTemplates; }
    const userTemplates = templateChoices(at(c, 'anthropic', 'userMessageTemplates'));
    for (const u of input.uses.todoButtons) { choices[`anthropic.todoButtonTemplates.${u.use}`] = userTemplates; }

    const anthropicConfigs = entries(at(c, 'anthropic', 'configurations'));
    const localConfigs = entries(at(c, 'localLlm', 'configurations'));
    const compactionTemplate = str(at(c, 'compaction', 'compactionTemplateId'));
    const memoryTemplate = str(at(c, 'compaction', 'memoryExtractionTemplateId'));
    const retryTemplate = str(at(c, 'anthropic', 'transportRetry', 'templateId'));
    const assistSelected = (use: string): string => str(at(c, 'assistPrompts', 'selected', use));
    const todoSelected = (use: string): string => str(at(c, 'anthropic', 'todoButtonTemplates', use));

    const actions: Record<string, ConfigEditorAction[]> = {
        anthropic: [
            { action: 'addAnthropicConfiguration', label: 'Add configuration', title: 'Add an Anthropic configuration, step by step' },
            { action: 'testAnthropicApiKey', label: 'Test API key', title: 'Check the key in the environment variable anthropic.apiKeyEnvVar names' },
            ...anthropicConfigs.flatMap((cfg) => [
                { action: 'editAnthropicConfiguration', label: `Edit ${nameOf(cfg)}`, title: 'Edit this configuration, step by step', params: { configId: cfg.id } },
                { action: 'deleteAnthropicConfiguration', label: `Delete ${nameOf(cfg)}`, params: { configId: cfg.id } },
            ]),
        ],
        localLlm: localConfigs.map((cfg) => ({ action: 'deleteLlmConfiguration', label: `Delete ${nameOf(cfg)}`, params: { configId: cfg.id } })),
        compaction: [
            { action: 'runCompactionDryRun', label: 'Run dry run', title: 'Compact a session\'s history with the saved settings, writing nothing back', params: { settings: {} } },
            { action: 'editCompactionTemplate', label: 'Edit compaction template', params: { itemId: compactionTemplate } },
            { action: 'addCompactionTemplate', label: 'Add compaction template' },
            ...(compactionTemplate ? [{ action: 'deleteCompactionTemplate', label: 'Delete compaction template', params: { itemId: compactionTemplate } }] : []),
            { action: 'editMemoryExtractionTemplate', label: 'Edit memory-extraction template', params: { itemId: memoryTemplate } },
            { action: 'addMemoryExtractionTemplate', label: 'Add memory-extraction template' },
            ...(memoryTemplate ? [{ action: 'deleteMemoryExtractionTemplate', label: 'Delete memory-extraction template', params: { itemId: memoryTemplate } }] : []),
        ],
        transportRetry: [
            { action: 'editTransportRetryTemplate', label: 'Edit retry template', params: { itemId: retryTemplate } },
            { action: 'addTransportRetryTemplate', label: 'Add retry template' },
            ...(retryTemplate ? [{ action: 'deleteTransportRetryTemplate', label: 'Delete retry template', params: { itemId: retryTemplate } }] : []),
        ],
        assistPrompts: input.uses.assist.flatMap((u) => [
            { action: 'editAssistPrompt', label: `Edit ${u.label}`, title: `The prompt ${u.label} runs (default: ${u.defaultName})`, params: { use: u.use, itemId: assistSelected(u.use) } },
            { action: 'addAssistPrompt', label: `Add for ${u.label}`, params: { use: u.use } },
            ...(assistSelected(u.use) ? [{ action: 'deleteAssistPrompt', label: `Delete ${u.label}'s`, params: { use: u.use, itemId: assistSelected(u.use) } }] : []),
        ]),
        todoButtons: input.uses.todoButtons.map((u) => ({
            action: 'editTodoButtonTemplate', label: `Edit ${u.label}`, title: `The template the button runs (default: ${u.defaultName})`, params: { use: u.use, itemId: todoSelected(u.use) },
        })),
    };

    const tg = input.telegram;
    const forms: Record<string, ConfigEditorForm> = {
        telegram: {
            title: 'Telegram',
            note: `Kept in the quest's files, not in the configuration. This window ${input.telegramPolling ? 'polls the bot' : 'does not poll'}.`,
            fields: [
                { name: 'enabled', label: 'Enabled', type: 'boolean', value: tg.enabled === true },
                { name: 'autostart', label: 'Start with the window', type: 'boolean', value: tg.autostart === true },
                { name: 'botTokenEnv', label: 'Bot token variable', type: 'text', value: str(tg.botTokenEnv), title: 'The environment variable that holds the bot token' },
                { name: 'defaultChatId', label: 'Default chat id', type: 'number', value: typeof tg.defaultChatId === 'number' ? tg.defaultChatId : 0 },
                { name: 'allowedUserIds', label: 'Allowed user ids', type: 'numberList', value: Array.isArray(tg.allowedUserIds) ? tg.allowedUserIds : [], title: 'Comma-separated' },
                { name: 'pollIntervalMs', label: 'Poll interval (ms)', type: 'number', value: typeof tg.pollIntervalMs === 'number' ? tg.pollIntervalMs : 3000 },
            ],
            save: { action: 'updateTelegram', wrap: 'settings' },
            actions: [
                input.telegramPolling ? { action: 'stopTelegram', label: 'Stop' } : { action: 'startTelegram', label: 'Start' },
                { action: 'testTelegram', label: 'Test' },
            ],
        },
        chatQuestions: {
            title: 'Chat questions',
            note: 'Kept in the quest\'s chat-questions.<host>.<quest>.yaml: how long an ask may hold the queue (0: no limit) and what the model gets when it times out.',
            fields: [
                { name: 'maxWaitMinutes', label: 'Longest wait (minutes)', type: 'number', value: input.chatQuestions.maxWaitMinutes },
                { name: 'fallbackPrompt', label: 'Answer on timeout', type: 'textarea', value: input.chatQuestions.fallbackPrompt },
            ],
            save: { action: 'updateChatQuestions', wrap: 'settings' },
        },
        questRefresh: {
            title: 'This quest',
            note: 'Whether the Quest Refresh runs for this quest (kept per quest); its rhythm and prompt are the keys below.',
            fields: [{ name: 'active', label: 'Active for this quest', type: 'boolean', value: input.questRefreshActive }],
            save: { action: 'setQuestRefreshActive', params: { panel: 'anthropic' } },
        },
        timerSchedule: {
            title: 'Timer Schedule',
            note: 'Kept with the timed requests: the slots in which timed requests may fire (none: always). Each slot as JSON.',
            fields: [{ name: 'schedule', label: 'Slots', type: 'json', value: input.schedule }],
            save: { action: 'saveSchedule' },
        },
    };
    return { choices, actions, forms };
}

/** The key paths a choice list covers, listed in the editor even when no layer sets them. */
export function choiceKeyPaths(extras: ConfigEditorExtras): string[][] {
    return Object.keys(extras.choices).map((k) => k.split('.'));
}
