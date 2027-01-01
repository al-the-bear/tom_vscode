/**
 * The profile switch in this window (profkind1; the logic: services/profileSwitch.ts): the commands *@T: Switch profile
 * for the quest* (`tomAi.switchQuestProfile`) and *@T: Switch profile for all quests of the workspace*
 * (`tomAi.switchWorkspaceProfile`). Each takes a profile id as its argument (agents and scripts), else asks for one.
 */

import * as vscode from 'vscode';
import { PromptQueueManager } from '../managers/promptQueueManager';
import { updateQuestConfigOverlay } from '../managers/extensionConfigStore';
import { readQueueSettings, writeQueueSettings } from '../storage/queueFileStorage';
import { RUNS_BY_QUEST_KEY, RUN_QUEUE_SETTING_KEYS } from '../utils/runQueueSettings';
import { loadSendToChatConfig } from '../utils/sendToChatConfig';
import { WsPaths } from '../utils/workspacePaths';
import { windowWorkspaceQuests } from './aiWorkspaceLive';
import { clearedQuestRunProfiles, profileSwitchSummary, switchQuestProfile, type ProfileSwitchPort, type ProfileSwitchResult } from './profileSwitch';

/** The switch's port in this window. */
export function liveProfileSwitchPort(log: (message: string) => void): ProfileSwitchPort {
    return {
        profiles: () => ((loadSendToChatConfig()?.anthropic?.profiles ?? []) as Array<{ id?: string; name?: string }>)
            .filter((p): p is { id: string; name?: string } => !!p?.id).map((p) => ({ id: p.id, ...(p.name ? { name: p.name } : {}) })),
        windowQuest: () => WsPaths.getWorkspaceQuestId() || undefined,
        setQuestDefault: (quest, profileId) => {
            updateQuestConfigOverlay('quest', (config) => {
                const anthropic = config.anthropic && typeof config.anthropic === 'object' && !Array.isArray(config.anthropic) ? { ...(config.anthropic as Record<string, unknown>) } : {};
                return { ...config, anthropic: { ...anthropic, defaultProfileId: profileId } };
            }, quest);
        },
        resetWindowRuns: (alsoStart) => PromptQueueManager.instance.resetRunProfiles(alsoStart),
        resetQuestRuns: (quest) => {
            const file = readQueueSettings() as Record<string, unknown> | undefined;
            const cleared = clearedQuestRunProfiles(file?.[RUNS_BY_QUEST_KEY], quest, RUN_QUEUE_SETTING_KEYS.defaultAnthropicProfileId, RUN_QUEUE_SETTING_KEYS.defaultAnthropicConfigId);
            if (cleared.runs.length) { writeQueueSettings({ [RUNS_BY_QUEST_KEY]: cleared.value } as never); }
            return cleared.runs;
        },
        log,
    };
}

/** Ask for a profile (the configuration's, the current default first); undefined when dismissed. */
async function pickProfile(title: string): Promise<string | undefined> {
    const section = loadSendToChatConfig()?.anthropic;
    const current = section?.defaultProfileId ?? (section?.profiles ?? []).find((p) => p?.isDefault)?.id;
    const items = ((section?.profiles ?? []) as Array<{ id?: string; name?: string }>).filter((p) => p?.id)
        .map((p) => ({ label: p.name || p.id!, description: `${p.id}${p.id === current ? ' · the default now' : ''}`, id: p.id! }));
    const picked = await vscode.window.showQuickPick(items, { title, placeHolder: 'The profile every run and session follows' });
    return picked?.id;
}

/** Register the two commands. */
export function registerProfileSwitch(context: vscode.ExtensionContext, log: (message: string) => void): void {
    const run = async (all: boolean, arg: unknown): Promise<ProfileSwitchResult | undefined> => {
        const given = typeof arg === 'string' ? arg : (arg && typeof arg === 'object' ? (arg as { profileId?: unknown }).profileId : undefined);
        const profileId = typeof given === 'string' && given ? given : await pickProfile(all ? 'Switch profile for all quests of the workspace' : 'Switch profile for the quest');
        if (!profileId) { return undefined; }
        const own = WsPaths.getWorkspaceQuestId();
        const quests = all ? (windowWorkspaceQuests()?.quests ?? (own ? [own] : [])) : (own ? [own] : []);
        const result = switchQuestProfile(liveProfileSwitchPort(log), profileId, quests, all);
        const text = profileSwitchSummary(result);
        if (result.ok) { void vscode.window.showInformationMessage(text); } else { void vscode.window.showWarningMessage(text); }
        return result;
    };
    context.subscriptions.push(
        vscode.commands.registerCommand('tomAi.switchQuestProfile', (arg?: unknown) => run(false, arg)),
        vscode.commands.registerCommand('tomAi.switchWorkspaceProfile', (arg?: unknown) => run(true, arg)),
    );
}
