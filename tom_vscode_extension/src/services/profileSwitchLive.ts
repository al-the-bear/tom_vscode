/**
 * The profile defaults in this window (profkind1, profui1; the logic: services/profileSwitch.ts): the live port — the
 * configuration's profiles, the quest layer, the queue's runs, the queue settings file for a quest without an open
 * window, the window requests (`alignProfile`) for one with —, the receiving side of that request, the commands
 * *@T: Switch profile for the quest* (`tomAi.switchQuestProfile`) and *… for all quests of the workspace*
 * (`tomAi.switchWorkspaceProfile`), and the report of a change (a toast and a USER NOTIFICATIONS entry).
 */

import * as vscode from 'vscode';
import { PromptQueueManager } from '../managers/promptQueueManager';
import { updateQuestConfigOverlay } from '../managers/extensionConfigStore';
import { readQueueSettings, writeQueueSettings } from '../storage/queueFileStorage';
import { profileKeyStates } from '../utils/anthropicApiKeyCheck';
import { RUNS_BY_QUEST_KEY, RUN_QUEUE_SETTING_KEYS } from '../utils/runQueueSettings';
import { loadSendToChatConfig } from '../utils/sendToChatConfig';
import { configuredDefaultProfiles, lookupProfile, type ProfileSection } from '../utils/sessionSpecs';
import { WsPaths } from '../utils/workspacePaths';
import { windowWorkspaceQuests } from './aiWorkspaceLive';
import { emitNotifications } from './notificationLog';
import {
    clearedQuestRunProfiles, profileSwitchLines, profileSwitchSummary, questRunsNamingProfile, switchQuestProfile,
    type ProfileSwitchPort, type ProfileSwitchResult, type WindowAlignAnswer,
} from './profileSwitch';
import { postWindowRequest, readRequestReply, windowRequestsOwnWindow } from './windowRequests';
import { openWindowsOnThisMachine } from './aspectChoiceLevels';
import { loadAllWindowStates } from './windowState';
import { isWindowAlive } from '../utils/windowHeartbeat';

/** How long the align waits for an open window's answer. */
export const ALIGN_ANSWER_MS = 15_000;

const PROFILE_KEY = RUN_QUEUE_SETTING_KEYS.defaultAnthropicProfileId;
const CONFIG_KEY = RUN_QUEUE_SETTING_KEYS.defaultAnthropicConfigId;

/** The quests of the other open windows of this machine (their state files; a window's own quest left out). */
async function otherOpenWindowQuests(): Promise<string[]> {
    const own = windowRequestsOwnWindow();
    if (!own) { return []; }
    const states = loadAllWindowStates();
    const now = Date.now();
    const open = new Set(openWindowsOnThisMachine(states.map((st) => ({ windowId: st.windowId, alive: isWindowAlive(st as unknown as { heartbeat?: string }, now) })), own));
    const ownQuest = WsPaths.getWorkspaceQuestId();
    return [...new Set(states.filter((st) => st.windowId !== own && open.has(st.windowId)).map((st) => st.activeQuest)
        .filter((q): q is string => !!q && q !== 'default' && q !== ownQuest))];
}

/** Ask `quest`'s open window (the quest's requests folder: it outlives the window's reload) and wait for its answer. */
export async function askWindowLive(quest: string, profileId: string | undefined, resetRuns: boolean, waitMs = ALIGN_ANSWER_MS): Promise<WindowAlignAnswer | undefined> {
    const handle = postWindowRequest({ quest }, { type: 'alignProfile', ...(profileId ? { profileId } : {}), resetRuns }, { reply: true, watch: false });
    if (!handle) { return undefined; }
    const until = Date.now() + waitMs;
    while (Date.now() < until) {
        const reply = readRequestReply(handle);
        if (reply) {
            const runs = Array.isArray(reply.data?.runsReset) ? (reply.data!.runsReset as unknown[]).map(String) : [];
            return { ok: reply.ok, runsReset: runs, ...(reply.error ? { error: reply.error } : {}) };
        }
        await new Promise((r) => setTimeout(r, 250));
    }
    return undefined;
}

/** The switch's port in this window; `overrides` replace parts of it (tests). */
export function liveProfileSwitchPort(log: (message: string) => void, overrides: Partial<ProfileSwitchPort> = {}): ProfileSwitchPort {
    const section = (): (ProfileSection & { defaultProfileId?: string; profiles?: Array<{ id?: string; name?: string; isDefault?: boolean } | null> }) | undefined =>
        loadSendToChatConfig()?.anthropic as never;
    const port: ProfileSwitchPort = {
        profiles: () => {
            const s = section();
            const keyless = new Map(profileKeyStates(s as never, process.env).map((k) => [k.id, k.noApiKey]));
            return (s?.profiles ?? []).filter((p): p is { id: string; name?: string } => !!p?.id).map((p) => {
                const continuity = lookupProfile(s, p.id)?.continuity;
                return {
                    id: p.id, ...(p.name ? { name: p.name } : {}),
                    ...(continuity ? { kind: continuity === 'sdk' ? 'Agent SDK' : 'direct API' } : {}),
                    ...(keyless.get(p.id) ? { noApiKey: true } : {}),
                };
            });
        },
        windowQuest: () => WsPaths.getWorkspaceQuestId() || undefined,
        questDefault: () => configuredDefaultProfiles(section()).questDefault,
        workspaceDefault: () => configuredDefaultProfiles(section()).workspaceDefault,
        setQuestDefault: (quest, profileId) => {
            updateQuestConfigOverlay('quest', (config) => {
                const anthropic = config.anthropic && typeof config.anthropic === 'object' && !Array.isArray(config.anthropic) ? { ...(config.anthropic as Record<string, unknown>) } : {};
                if (profileId) { anthropic.defaultProfileId = profileId; } else { delete anthropic.defaultProfileId; }
                const next = { ...config };
                if (Object.keys(anthropic).length) { next.anthropic = anthropic; } else { delete next.anthropic; }
                return next;
            }, quest);
        },
        resetWindowRuns: (alsoStart) => PromptQueueManager.instance.resetRunProfiles(alsoStart),
        resetQuestRuns: (quest) => {
            const file = readQueueSettings() as Record<string, unknown> | undefined;
            const cleared = clearedQuestRunProfiles(file?.[RUNS_BY_QUEST_KEY], quest, PROFILE_KEY, CONFIG_KEY);
            if (cleared.runs.length) { writeQueueSettings({ [RUNS_BY_QUEST_KEY]: cleared.value } as never); }
            return cleared.runs;
        },
        runsToReset: (quest) => (quest === (WsPaths.getWorkspaceQuestId() || undefined)
            ? PromptQueueManager.instance.runsNamingProfile()
            : questRunsNamingProfile((readQueueSettings() as Record<string, unknown> | undefined)?.[RUNS_BY_QUEST_KEY], quest, PROFILE_KEY, CONFIG_KEY)),
        // Filled by readyProfileSwitchPort (the other windows' state files, read before the picks).
        openWindowQuests: () => [],
        workspaceQuests: () => {
            const own = WsPaths.getWorkspaceQuestId();
            return windowWorkspaceQuests()?.quests ?? (own ? [own] : []);
        },
        askWindow: (quest, profileId, resetRuns) => askWindowLive(quest, profileId, resetRuns),
        log,
        ...overrides,
    };
    return port;
}

/** The live port with the open windows' quests read first (the picks list them). */
export async function readyProfileSwitchPort(log: (message: string) => void, overrides: Partial<ProfileSwitchPort> = {}): Promise<ProfileSwitchPort> {
    const open = overrides.openWindowQuests ? undefined : await otherOpenWindowQuests().catch(() => [] as string[]);
    return liveProfileSwitchPort(log, { ...(open ? { openWindowQuests: () => open } : {}), ...overrides });
}

/** Report a change: a USER NOTIFICATIONS entry (the quests, the runs reset, the windows that did not answer). */
export function reportProfileSwitch(result: ProfileSwitchResult, title = 'Profile defaults'): void {
    emitNotifications([{ type: 'userNotified', user: { title: `${title}: ${profileSwitchSummary(result).slice(0, 140)}`, details: profileSwitchLines(result), urgency: result.ok && !result.notAnswered.length ? 'info' : 'warning', channel: 'vscode' } } as never]);
}

/** The receiving side of `alignProfile`: this quest takes the default and, when asked, its runs are reset. */
export function alignProfileHere(profileId: string | undefined, resetRuns: boolean, log: (message: string) => void): { ok: boolean; detail?: string; error?: string; data?: Record<string, unknown> } {
    const quest = WsPaths.getWorkspaceQuestId();
    if (!quest) { return { ok: false, error: 'this window has no quest' }; }
    const port = liveProfileSwitchPort(log, { openWindowQuests: () => [] });
    if (profileId && !port.profiles().some((p) => p.id === profileId)) { return { ok: false, error: `there is no Anthropic profile "${profileId}" in this window` }; }
    port.setQuestDefault(quest, profileId);
    const runsReset = resetRuns ? port.resetWindowRuns(false) : [];
    log(`Profile defaults (another window): quest ${quest} uses ${profileId ?? 'the workspace default'}; runs reset: ${runsReset.join(', ') || 'none'}`);
    return { ok: true, detail: `quest ${quest}: default ${profileId ?? 'the workspace default'}; runs reset: ${runsReset.join(', ') || 'none'}`, data: { runsReset } };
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
        const port = await readyProfileSwitchPort(log);
        const own = port.windowQuest();
        const quests = all ? port.workspaceQuests() : (own ? [own] : []);
        const result = await switchQuestProfile(port, profileId, quests, all);
        const text = profileSwitchSummary(result);
        if (result.ok && !result.notAnswered.length) { void vscode.window.showInformationMessage(text); } else { void vscode.window.showWarningMessage(text); }
        reportProfileSwitch(result, all ? 'Switch profile for all quests' : 'Switch profile for the quest');
        return result;
    };
    context.subscriptions.push(
        vscode.commands.registerCommand('tomAi.switchQuestProfile', (arg?: unknown) => run(false, arg)),
        vscode.commands.registerCommand('tomAi.switchWorkspaceProfile', (arg?: unknown) => run(true, arg)),
    );
}
