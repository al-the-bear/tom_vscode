/**
 * The local LLM configurations (`localLlm.configurations`) as they are
 * stored, from what an editor answers (the shared LLM Configurations
 * sub-editor, the configuration editor's overlay): the
 * known fields only, optional numbers kept only when they are numbers (an
 * empty field inherits the compaction-level default instead of being pinned
 * to 0), and one default at most — the last one marked wins, as the user
 * just ticked it. Pure.
 */

/** One configuration as an editor answers it. */
export interface LlmConfigurationInput {
    id?: unknown; name?: unknown; ollamaUrl?: unknown; apiStyle?: unknown; model?: unknown; temperature?: unknown;
    stripThinkingTags?: unknown; trailMaximumTokens?: unknown; removePromptTemplateFromTrail?: unknown;
    trailSummarizationTemperature?: unknown; trailSummarizationPrompt?: unknown; answerFolder?: unknown; logFolder?: unknown;
    historyMode?: unknown; enabledTools?: unknown; keepAlive?: unknown; apiKeyEnv?: unknown; maxRounds?: unknown; maxTokens?: unknown;
    toolsEnabled?: unknown; isDefault?: unknown; rawTurnsKept?: unknown; maxHistoryTokens?: unknown; historyMaxChars?: unknown;
    memoryMaxChars?: unknown; toolTrailMaxResultChars?: unknown; toolTrailKeepRounds?: unknown;
}

const finite = (v: unknown): number | undefined => typeof v === 'number' && Number.isFinite(v) ? v : undefined;

export function normalizeLlmConfigurations(list: readonly LlmConfigurationInput[]): Record<string, unknown>[] {
    const out: Record<string, unknown>[] = list.map((config) => ({
        id: config.id,
        name: config.name,
        ollamaUrl: config.ollamaUrl,
        apiStyle: config.apiStyle === 'openai' ? 'openai' : 'ollama',
        model: config.model,
        temperature: config.temperature,
        stripThinkingTags: config.stripThinkingTags,
        trailMaximumTokens: config.trailMaximumTokens,
        removePromptTemplateFromTrail: config.removePromptTemplateFromTrail,
        trailSummarizationTemperature: config.trailSummarizationTemperature,
        trailSummarizationPrompt: config.trailSummarizationPrompt,
        answerFolder: config.answerFolder,
        logFolder: config.logFolder,
        historyMode: config.historyMode,
        enabledTools: config.enabledTools,
        keepAlive: config.keepAlive,
        apiKeyEnv: typeof config.apiKeyEnv === 'string' && config.apiKeyEnv.trim().length > 0 ? config.apiKeyEnv.trim() : undefined,
        maxRounds: finite(config.maxRounds),
        maxTokens: finite(config.maxTokens),
        toolsEnabled: typeof config.toolsEnabled === 'boolean' ? config.toolsEnabled : undefined,
        isDefault: config.isDefault === true ? true : undefined,
        rawTurnsKept: finite(config.rawTurnsKept),
        maxHistoryTokens: finite(config.maxHistoryTokens),
        historyMaxChars: finite(config.historyMaxChars),
        memoryMaxChars: finite(config.memoryMaxChars),
        toolTrailMaxResultChars: finite(config.toolTrailMaxResultChars),
        toolTrailKeepRounds: finite(config.toolTrailKeepRounds),
    }));
    let lastDefault = -1;
    out.forEach((c, i) => { if (c.isDefault === true) { lastDefault = i; } });
    if (lastDefault >= 0) { out.forEach((c, i) => { c.isDefault = i === lastDefault ? true : undefined; }); }
    return out;
}

/** The same without the fields left undefined, as a JSON file stores it. */
export function storedLlmConfigurations(list: readonly LlmConfigurationInput[]): Record<string, unknown>[] {
    return normalizeLlmConfigurations(list).map((c) => Object.fromEntries(Object.entries(c).filter(([, v]) => v !== undefined)));
}
