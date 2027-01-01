/**
 * Switch the profile once, for a quest or every quest of the workspace (profkind1): the quest default
 * (`anthropic.defaultProfileId` in the quest's configuration layer, `config:` of `extension_config.<quest>.yaml`) is
 * set, and the quest's runs are reset to use it (their own default profile and configuration cleared). Every run and
 * session of the quest then follows: a session pins a profile only deliberately, and keeps one conversation per kind,
 * so nothing has to be reset by hand.
 *
 * The window's own quest resets its runs through the queue (its live settings); another quest's runs are reset in the
 * shared queue settings file, which that quest's window reads again when it changes. The logic is here, the wiring in
 * services/profileSwitchLive.ts; profui1's icon button calls the same service.
 */

/** What the switch needs of the window. */
export interface ProfileSwitchPort {
    /** The profiles of the configuration: id and display name. */
    profiles(): Array<{ id: string; name?: string }>;
    /** The window's quest. */
    windowQuest(): string | undefined;
    /** Write the quest default of `quest` (its quest layer). */
    setQuestDefault(quest: string, profileId: string): void;
    /** Reset the window quest's runs through the queue; `alsoStart`: the start values too. Answers the runs reset. */
    resetWindowRuns(alsoStart: boolean): string[];
    /** Reset another quest's runs in the queue settings file. Answers the runs reset. */
    resetQuestRuns(quest: string): string[];
    log(message: string): void;
}

export interface ProfileSwitchResult {
    ok: boolean;
    error?: string;
    profile?: { id: string; name?: string };
    quests: Array<{ quest: string; runsReset: string[] }>;
}

/**
 * Switch `quests` to `profileId`: each quest's default written, its runs reset. `allQuests`: the switch is for every
 * quest of the workspace, so the start values (shared by every quest) lose their default profile too.
 */
export function switchQuestProfile(port: ProfileSwitchPort, profileId: string, quests: readonly string[], allQuests = false): ProfileSwitchResult {
    const profile = port.profiles().find((p) => p.id === profileId);
    if (!profile) { return { ok: false, error: `There is no Anthropic profile "${profileId}".`, quests: [] }; }
    if (!quests.length) { return { ok: false, error: 'No quest to switch.', profile, quests: [] }; }
    const own = port.windowQuest();
    const out: ProfileSwitchResult = { ok: true, profile, quests: [] };
    for (const quest of [...new Set(quests)]) {
        port.setQuestDefault(quest, profileId);
        const runsReset = quest === own ? port.resetWindowRuns(allQuests) : port.resetQuestRuns(quest);
        out.quests.push({ quest, runsReset });
        port.log(`Switch profile: quest ${quest} uses "${profile.name ?? profileId}" (${profileId}); runs reset to the quest default: ${runsReset.join(', ') || 'none had their own'}`);
    }
    return out;
}

/** One line for the user: `Quest vscode_extension now uses "Opus (direct)"; runs reset: default, planning.` */
export function profileSwitchSummary(result: ProfileSwitchResult): string {
    if (!result.ok) { return `Switch profile: ${result.error}`; }
    const name = result.profile?.name ?? result.profile?.id ?? '';
    return result.quests.map((q) => `Quest ${q.quest} now uses "${name}"${q.runsReset.length ? `; runs reset: ${q.runsReset.join(', ')}` : ''}.`).join(' ');
}

/**
 * The `runs-by-quest` entry of `quest` with every run's default profile and configuration cleared (`''`, which the
 * reader takes as unset) — the quest's runs in the queue settings file, for a quest whose window is not this one.
 * Answers the new `runs-by-quest` value and the runs whose entry named a profile or configuration.
 */
export function clearedQuestRunProfiles(byQuest: unknown, quest: string, profileKey: string, configKey: string): { value: Record<string, Record<string, unknown>>; runs: string[] } {
    const all = typeof byQuest === 'object' && byQuest !== null && !Array.isArray(byQuest) ? { ...(byQuest as Record<string, Record<string, unknown>>) } : {};
    const own = all[quest];
    if (typeof own !== 'object' || own === null) { return { value: all, runs: [] }; }
    const runs: string[] = [];
    const next: Record<string, unknown> = {};
    for (const [run, raw] of Object.entries(own)) {
        if (typeof raw !== 'object' || raw === null) { next[run] = raw; continue; }
        const r = raw as Record<string, unknown>;
        if (r[profileKey] || r[configKey]) { runs.push(run); }
        next[run] = { ...r, [profileKey]: '', [configKey]: '' };
    }
    all[quest] = next;
    return { value: all, runs };
}
