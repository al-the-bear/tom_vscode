/**
 * What the configuration editor carries beyond its rows, owners and
 * overlays, taken over from the Status Page's configuration sections:
 *
 *   - choices: the values a key may take where the Status Page offered a list
 *     (the compaction and memory-extraction models, the template of each use,
 *     the memory auto-extract mode); the row edits it with a select;
 *   - actions: the Status Page's buttons per section that change no key — the
 *     compaction dry run, Test API key, Telegram's Start / Stop / Test, and the
 *     template of a use opened, added or deleted in the Prompt Template Editor —
 *     run by the Status Page's own host actions (statusPage-handler.ts
 *     `handleStatusAction`); the host runs only CONFIG_EDITOR_STATUS_ACTIONS.
 *
 * Pure: the caller reads the stores. Tested in `handlers/__tests__/statusPageToEditor.test.ts`.
 */

import { isPlainObject } from './configLayers';

/** A button of a section: posts the Status Page action `action` with `params`. */
export interface ConfigEditorAction {
    action: string;
    label: string;
    title?: string;
    params?: Record<string, unknown>;
}

export interface ConfigEditorChoice { value: string; label: string }

export interface ConfigEditorExtras {
    /** Key path (dotted) → the values it may take. */
    choices: Record<string, ConfigEditorChoice[]>;
    /** Section id → its buttons. */
    actions: Record<string, ConfigEditorAction[]>;
}

/**
 * The Status Page actions the editor may run (the host refuses any other).
 * Every one exists in `handleStatusAction`.
 */
export const CONFIG_EDITOR_STATUS_ACTIONS: readonly string[] = [
    'testAnthropicApiKey',
    'runCompactionDryRun',
    'editCompactionTemplate', 'addCompactionTemplate', 'deleteCompactionTemplate',
    'editMemoryExtractionTemplate', 'addMemoryExtractionTemplate', 'deleteMemoryExtractionTemplate',
    'editTransportRetryTemplate', 'addTransportRetryTemplate', 'deleteTransportRetryTemplate',
    'editAssistPrompt', 'addAssistPrompt', 'deleteAssistPrompt',
    'editTodoButtonTemplate',
    'startTelegram', 'stopTelegram', 'testTelegram',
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
    /** Whether this window polls the quest's Telegram bot. */
    telegramPolling: boolean;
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

/** The choices and the actions for the configuration `input.config`. */
export function configEditorExtras(input: ConfigEditorExtrasInput): ConfigEditorExtras {
    const c = input.config;
    const choices: Record<string, ConfigEditorChoice[]> = {
        'compaction.compactionModel': input.modelChoices,
        'compaction.memoryExtractionModel': input.modelChoices,
        'compaction.compactionTemplateId': templateChoices(at(c, 'compaction', 'templates')),
        'compaction.memoryExtractionTemplateId': templateChoices(at(c, 'compaction', 'memoryExtractionTemplates')),
        'anthropic.transportRetry.templateId': templateChoices(at(c, 'anthropic', 'transportRetry', 'templates')),
        'anthropic.memory.memoryExtractionTemplateId': templateChoices(at(c, 'compaction', 'memoryExtractionTemplates')),
        'anthropic.memory.autoExtractMode': [...AUTO_EXTRACT_MODES],
    };
    const assistTemplates = templateChoices(at(c, 'assistPrompts', 'templates'));
    for (const u of input.uses.assist) { choices[`assistPrompts.selected.${u.use}`] = assistTemplates; }
    const userTemplates = templateChoices(at(c, 'anthropic', 'userMessageTemplates'));
    for (const u of input.uses.todoButtons) { choices[`anthropic.todoButtonTemplates.${u.use}`] = userTemplates; }

    const compactionTemplate = str(at(c, 'compaction', 'compactionTemplateId'));
    const memoryTemplate = str(at(c, 'compaction', 'memoryExtractionTemplateId'));
    const retryTemplate = str(at(c, 'anthropic', 'transportRetry', 'templateId'));
    const assistSelected = (use: string): string => str(at(c, 'assistPrompts', 'selected', use));
    const todoSelected = (use: string): string => str(at(c, 'anthropic', 'todoButtonTemplates', use));

    const actions: Record<string, ConfigEditorAction[]> = {
        anthropic: [
            { action: 'testAnthropicApiKey', label: 'Test API key', title: 'Check the key in the environment variable anthropic.apiKeyEnvVar names' },
        ],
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
        'quest-telegram': [
            input.telegramPolling ? { action: 'stopTelegram', label: 'Stop', title: 'Stop polling the bot in this window' } : { action: 'startTelegram', label: 'Start', title: 'Poll the quest\'s bot in this window' },
            { action: 'testTelegram', label: 'Test', title: 'Send a test message to the chat' },
        ],
    };
    return { choices, actions };
}
