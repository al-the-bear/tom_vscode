/**
 * Single source of truth for the "Chat questions" (`tomAi_askUser`) settings.
 *
 * Like the Telegram settings, these live **per quest and per host** at
 * `_ai/quests/{questId}/chat-questions.{hostname}.{questId}.yaml` — not in the
 * shared `tom_vscode_extension.json`. Every quest's `.code-workspace` opens the
 * same workspace root, so a shared config file would be identical across all
 * quests; storing the settings in the quest folder lets each workspace/quest
 * pick its own timeout + fallback prompt, and the `_ai` clone being shared
 * across the fleet means the hostname segment keeps each machine separate.
 *
 * Two knobs only:
 *   - `maxWaitMinutes`  — ceiling on how long an ask may block the prompt queue
 *                         before the timeout resolves it with `fallbackPrompt`.
 *                         **0 (the default) means no ceiling**: the ask waits
 *                         until the user answers. A question nobody has read
 *                         must not answer itself.
 *   - `fallbackPrompt`  — the tool reply handed to the model on timeout.
 *
 * The model can also request a shorter deadline per call (`timeoutMinutes` on
 * `tomAi_askUser`); this setting is the user's own ceiling, not the default.
 *
 * The status page ("Chat questions" section) and the `tomAi_askUser` tool both
 * read/write through this module so they never diverge.
 */

import * as vscode from 'vscode';
import * as fs from 'fs';
import * as path from 'path';
import { parse as parseYaml, stringify as stringifyYaml } from 'yaml';
import { WsPaths } from '../utils/workspacePaths';
import { readQuestSection, writeSectionField } from '../managers/extensionConfigStore';

/** The section of the quest's `extension_config.<quest>.yaml` holding the Chat questions settings every host shares. */
export const SECTION_CHAT_QUESTIONS = 'chatQuestions';

/** Parsed, always-usable Chat questions config. */
export interface ChatQuestionsConfig {
    /**
     * Ceiling in minutes on how long an ask may block the queue. Clamped to
     * ≥ 0; **0 means no ceiling** — wait until the user answers.
     */
    maxWaitMinutes: number;
    /** Tool reply handed to the model when the timeout fires. */
    fallbackPrompt: string;
}

/** Defaults applied when nothing is configured (or a field is missing). */
export const CHAT_QUESTIONS_DEFAULTS: ChatQuestionsConfig = {
    maxWaitMinutes: 0,
    fallbackPrompt: "The user didn't answer. Please follow your recommendations.",
};

/**
 * Path to the per-quest, per-host Chat questions settings file:
 * `_ai/quests/{questId}/chat-questions.{hostname}.{questId}.yaml`. Returns
 * `undefined` when no workspace is open.
 */
export function getChatQuestionsConfigPath(): string | undefined {
    const questId = WsPaths.getWorkspaceQuestId();
    return WsPaths.ai('quests', questId, `chat-questions.${WsPaths.hostSlug()}.${questId}.yaml`);
}

/**
 * Parse a raw object into a {@link ChatQuestionsConfig}, filling in defaults for
 * missing / wrong-typed fields. `maxWaitMinutes` is clamped to a whole number ≥ 0.
 */
export function parseChatQuestionsConfig(raw: unknown): ChatQuestionsConfig {
    if (!raw || typeof raw !== 'object') { return { ...CHAT_QUESTIONS_DEFAULTS }; }
    const obj = raw as Record<string, unknown>;
    const rawMinutes = typeof obj.maxWaitMinutes === 'number' && Number.isFinite(obj.maxWaitMinutes)
        ? obj.maxWaitMinutes
        : CHAT_QUESTIONS_DEFAULTS.maxWaitMinutes;
    const fallbackPrompt = typeof obj.fallbackPrompt === 'string' && obj.fallbackPrompt.trim()
        ? obj.fallbackPrompt
        : CHAT_QUESTIONS_DEFAULTS.fallbackPrompt;
    return {
        maxWaitMinutes: Math.max(0, Math.floor(rawMinutes)),
        fallbackPrompt,
    };
}

/**
 * Read the raw per-quest settings object, or `undefined` when the file is
 * absent. A parse error surfaces a toast and returns `undefined` (caller falls
 * back to defaults).
 */
function readChatQuestionsHostRaw(): unknown {
    const cfgPath = getChatQuestionsConfigPath();
    if (!cfgPath || !fs.existsSync(cfgPath)) { return undefined; }
    try {
        return parseYaml(fs.readFileSync(cfgPath, 'utf-8'));
    } catch (err) {
        vscode.window.showErrorMessage(`Error reading ${path.basename(cfgPath)}: ${(err as Error).message}`);
        return undefined;
    }
}

/**
 * The two layers of the Chat questions settings: the quest's
 * (`extension_config.<quest>.yaml`, section `chatQuestions`, every host) and
 * this host's (`chat-questions.<host>.<quest>.yaml`); undefined when absent.
 */
export function readChatQuestionsLayers(): { quest?: Record<string, unknown>; host?: Record<string, unknown> } {
    const asObject = (v: unknown): Record<string, unknown> | undefined => v && typeof v === 'object' && !Array.isArray(v) ? v as Record<string, unknown> : undefined;
    let quest: Record<string, unknown> | undefined;
    try { quest = asObject(readQuestSection(SECTION_CHAT_QUESTIONS)); } catch { quest = undefined; }
    return { quest, host: asObject(readChatQuestionsHostRaw()) };
}

/** The settings read in layers: defaults < quest < host (a field of this host's file wins). */
function readChatQuestionsRaw(): unknown {
    const { quest, host } = readChatQuestionsLayers();
    if (!quest && !host) { return undefined; }
    return { ...(quest ?? {}), ...(host ?? {}) };
}

/**
 * One field in a layer: the quest's section (every host) or this host's file;
 * `undefined` removes it. The configuration editor's per-layer writes (the
 * whole host file is written by writeChatQuestionsConfig, the Chat questions overlay off the quest layers).
 */
export function writeChatQuestionsField(layer: 'quest' | 'questHost', field: string, value: unknown): void {
    if (layer === 'quest') { writeSectionField('quest', SECTION_CHAT_QUESTIONS, field, value); return; }
    const cfgPath = getChatQuestionsConfigPath();
    if (!cfgPath) { throw new Error('no workspace open: no quest folder for the Chat questions settings'); }
    const current = (readChatQuestionsHostRaw() ?? {}) as Record<string, unknown>;
    const next: Record<string, unknown> = { ...current };
    if (value === undefined) { delete next[field]; } else { next[field] = value; }
    fs.mkdirSync(path.dirname(cfgPath), { recursive: true });
    if (Object.keys(next).length) { fs.writeFileSync(cfgPath, stringifyYaml(next), 'utf-8'); } else if (fs.existsSync(cfgPath)) { fs.unlinkSync(cfgPath); }
}

/**
 * Effective parsed Chat questions config for the current quest — the per-quest
 * file when present, else parsed defaults. Always returns a usable config.
 */
export function readChatQuestionsConfig(): ChatQuestionsConfig {
    return parseChatQuestionsConfig(readChatQuestionsRaw());
}

/**
 * Persist Chat questions settings to the per-quest file, creating the quest
 * folder if needed. Returns `false` (with an error toast) when no workspace is
 * open or the write fails.
 */
export function writeChatQuestionsConfig(cfg: ChatQuestionsConfig): boolean {
    const cfgPath = getChatQuestionsConfigPath();
    if (!cfgPath) {
        vscode.window.showErrorMessage('No workspace open — cannot resolve the quest folder for Chat questions settings.');
        return false;
    }
    const out: ChatQuestionsConfig = {
        maxWaitMinutes: Math.max(0, Math.floor(cfg.maxWaitMinutes)),
        fallbackPrompt: cfg.fallbackPrompt?.trim() ? cfg.fallbackPrompt : CHAT_QUESTIONS_DEFAULTS.fallbackPrompt,
    };
    try {
        fs.mkdirSync(path.dirname(cfgPath), { recursive: true });
        fs.writeFileSync(cfgPath, stringifyYaml(out), 'utf-8');
        return true;
    } catch (err) {
        vscode.window.showErrorMessage(`Failed to write ${path.basename(cfgPath)}: ${(err as Error).message}`);
        return false;
    }
}
