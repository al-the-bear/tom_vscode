/**
 * The settings the configuration editor's overlays edit that are not keys of
 * the configuration (configEditorState.ts EXTERNAL_SETTINGS): the timer
 * schedule (the timed requests' store), Telegram (the quest's
 * extension_config files) and Chat questions (the quest's
 * chat-questions.<host>.<quest>.yaml), and the quest's Quest Refresh switch
 * (QuestRefreshStore). Read and saved through the same stores and functions
 * the Status Page uses, so a save from either is the same save.
 */

import * as vscode from 'vscode';

import { readEffectiveTelegramRaw } from './telegram-config';
import { readChatQuestionsConfig, readChatQuestionsLayers, writeChatQuestionsField } from '../services/chatQuestionsConfig';
import { readMachineSection, readQuestSection, writeSectionField } from '../managers/extensionConfigStore';
import type { QuestSettingId, QuestSettingSource } from '../utils/questSettingsLayers';
import { updateChatQuestionsSettings, updateTelegramSettings } from './statusPage-handler';
import { QuestRefreshStore } from '../managers/questRefreshStore';
import { TimerEngine } from '../managers/timerEngine';
import { WsPaths } from '../utils/workspacePaths';

/** What the overlays of the settings kept elsewhere start from. */
export function readConfigEditorExternalValues(): Record<string, unknown> {
    const out: Record<string, unknown> = {};
    try {
        out.timerSchedule = [...TimerEngine.instance.schedule];
    } catch { /* the timer is not initialised yet */ }
    const telegram = readEffectiveTelegramRaw();
    out.telegram = {
        enabled: telegram.enabled ?? false,
        botTokenEnv: telegram.botTokenEnv ?? 'TELEGRAM_BOT_TOKEN',
        defaultChatId: telegram.defaultChatId ?? 0,
        allowedUserIds: Array.isArray(telegram.allowedUserIds) ? telegram.allowedUserIds : [],
        pollIntervalMs: telegram.pollIntervalMs ?? 3000,
    };
    const cq = readChatQuestionsConfig();
    out.chatQuestions = { maxWaitMinutes: cq.maxWaitMinutes, fallbackPrompt: cq.fallbackPrompt };
    try {
        const state = QuestRefreshStore.instance.getPanelState('anthropic', WsPaths.getWorkspaceQuestId() || undefined);
        out.questRefresh = { anthropic: { active: state.active, count: state.count } };
    } catch { /* no quest refresh store */ }
    return out;
}

/** Save a setting kept elsewhere into its store; `questRefreshActive`: `{ panel, active }`. */
export async function saveConfigEditorExternal(id: string, value: unknown): Promise<void> {
    switch (id) {
        case 'timerSchedule': {
            TimerEngine.instance.setSchedule((Array.isArray(value) ? value : []) as Parameters<typeof TimerEngine.instance.setSchedule>[0]);
            void vscode.window.showInformationMessage('Timer schedule saved');
            return;
        }
        case 'telegram':
            await updateTelegramSettings(value ?? {});
            return;
        case 'chatQuestions':
            await updateChatQuestionsSettings(value ?? {});
            return;
        case 'questRefreshActive': {
            const v = (value ?? {}) as { panel?: unknown; active?: unknown };
            if (v.panel === 'anthropic') { QuestRefreshStore.instance.setActive('anthropic', !!v.active); }
            return;
        }
        default:
            throw new Error(`not a setting kept elsewhere: ${id}`);
    }
}

// ── The quest's own settings per layer (utils/questSettingsLayers.ts) ──

const asObject = (v: unknown): Record<string, unknown> | undefined => v && typeof v === 'object' && !Array.isArray(v) ? v as Record<string, unknown> : undefined;

/**
 * The quest and host layers of Telegram, Chat questions and the MCP server
 * as their files hold them; undefined without a quest.
 */
export function readQuestSettingSources(): Partial<Record<QuestSettingId, QuestSettingSource>> | undefined {
    if (!WsPaths.getWorkspaceQuestId()) { return undefined; }
    const sections = (id: string): QuestSettingSource => {
        let quest: Record<string, unknown> | undefined;
        let host: Record<string, unknown> | undefined;
        try { quest = asObject(readQuestSection(id)); } catch { quest = undefined; }
        try { host = asObject(readMachineSection(id)); } catch { host = undefined; }
        return { quest, host };
    };
    return { telegram: sections('telegram'), chatQuestions: readChatQuestionsLayers(), mcpServer: sections('mcpServer') };
}

/** Write one field of a setting into a layer's file (`undefined` removes it). */
export function writeQuestSettingField(id: QuestSettingId, layer: 'quest' | 'questHost', field: string, value: unknown): void {
    if (id === 'chatQuestions') { writeChatQuestionsField(layer, field, value); return; }
    writeSectionField(layer, id, field, value);
}
