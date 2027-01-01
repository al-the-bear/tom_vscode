/**
 * The profile defaults of the quests (profkind1, profui1): one service for
 *
 * - the **quest default** (`anthropic.defaultProfileId` in the quest's configuration layer, `config:` of
 *   `extension_config.<quest>.yaml`), picked on the Prompt Queue's model row ({@link pickQuestDefaultProfile});
 * - **aligning** the defaults ({@link alignProfileDefaults}): reset this quest's runs to the quest default, or give this
 *   quest's default to the quests of every open window or every quest of the workspace, with or without resetting
 *   their runs — a short sequence of picks and a confirmation;
 * - the commands *@T: Switch profile for the quest / for all quests of the workspace* ({@link switchQuestProfile}).
 *
 * A quest is reached where it lives: the window's own quest through its queue; a quest with an open window through a
 * window request (the window sets its default and resets its runs, and answers); any other quest in its files (the
 * quest layer, and its runs in the queue settings file). The picks go through a {@link PickerPort}, so the desk and
 * the phone ask the same. The wiring is services/profileSwitchLive.ts.
 */

import type { PickerPort } from '../utils/pageHost';

/** A profile as the picks list it. */
export interface SwitchProfile {
    id: string;
    name?: string;
    /** `Agent SDK` or `direct API`: where its conversation is kept. */
    kind?: string;
    /** Its direct-API key is missing in this window. */
    noApiKey?: boolean;
}

/** What a window answers to the align request. */
export interface WindowAlignAnswer {
    ok: boolean;
    runsReset?: string[];
    error?: string;
}

/** What the service needs of the window. */
export interface ProfileSwitchPort {
    profiles(): SwitchProfile[];
    /** The window's quest. */
    windowQuest(): string | undefined;
    /** This window's quest default (`anthropic.defaultProfileId`, merged); undefined: the workspace default. */
    questDefault(): string | undefined;
    /** The workspace default (the profile marked `isDefault`), for the words of a pick. */
    workspaceDefault?(): string | undefined;
    /** Write `quest`'s default (undefined: removed, the workspace default applies). */
    setQuestDefault(quest: string, profileId: string | undefined): void;
    /** Reset the window quest's runs through the queue; `alsoStart`: the start values too. Answers the runs reset. */
    resetWindowRuns(alsoStart: boolean): string[];
    /** Reset another quest's runs in the queue settings file. Answers the runs reset. */
    resetQuestRuns(quest: string): string[];
    /** The runs of `quest` a reset would change (their own default profile or configuration). */
    runsToReset(quest: string): string[];
    /** The quests of the other open windows of this machine. */
    openWindowQuests(): string[];
    /** Every quest of the workspace. */
    workspaceQuests(): string[];
    /** Ask `quest`'s open window to take the default and reset its runs; undefined when it did not answer in time. */
    askWindow(quest: string, profileId: string | undefined, resetRuns: boolean): Promise<WindowAlignAnswer | undefined>;
    log(message: string): void;
}

/** How one quest took the default. */
export interface QuestAlignResult {
    quest: string;
    /** `this window`, `its window` (a window request) or `files` (no window open). */
    via: 'this window' | 'its window' | 'files';
    runsReset: string[];
    ok: boolean;
    error?: string;
}

export interface ProfileSwitchResult {
    ok: boolean;
    error?: string;
    /** The profile set (undefined: the workspace default). */
    profile?: SwitchProfile;
    quests: QuestAlignResult[];
    /** Quests whose window did not answer in time (the request stays: the window takes it when it can). */
    notAnswered: string[];
}

/**
 * Give `quests` the default `profileId` (undefined: none, the workspace default), `resetRuns`: their runs too. The
 * window's own quest through the queue, a quest of another open window through its window, the others in their files.
 * `allQuests`: every quest switches, so the start values (shared by every quest) lose their default too.
 */
export async function applyProfileDefault(port: ProfileSwitchPort, opts: { profileId: string | undefined; quests: readonly string[]; resetRuns: boolean; allQuests?: boolean }): Promise<ProfileSwitchResult> {
    const profile = opts.profileId ? port.profiles().find((p) => p.id === opts.profileId) : undefined;
    if (opts.profileId && !profile) { return { ok: false, error: `There is no Anthropic profile "${opts.profileId}".`, quests: [], notAnswered: [] }; }
    if (!opts.quests.length) { return { ok: false, error: 'No quest to change.', ...(profile ? { profile } : {}), quests: [], notAnswered: [] }; }
    const own = port.windowQuest();
    const open = new Set(port.openWindowQuests());
    const out: ProfileSwitchResult = { ok: true, ...(profile ? { profile } : {}), quests: [], notAnswered: [] };
    const shown = profile ? `"${profile.name ?? profile.id}" (${profile.id})` : 'the workspace default';
    for (const quest of [...new Set(opts.quests)]) {
        if (quest === own) {
            port.setQuestDefault(quest, opts.profileId);
            out.quests.push({ quest, via: 'this window', runsReset: opts.resetRuns ? port.resetWindowRuns(opts.allQuests === true) : [], ok: true });
        } else if (open.has(quest)) {
            const answer = await port.askWindow(quest, opts.profileId, opts.resetRuns);
            if (!answer) { out.notAnswered.push(quest); continue; }
            out.quests.push({ quest, via: 'its window', runsReset: answer.runsReset ?? [], ok: answer.ok, ...(answer.error ? { error: answer.error } : {}) });
        } else {
            port.setQuestDefault(quest, opts.profileId);
            out.quests.push({ quest, via: 'files', runsReset: opts.resetRuns ? port.resetQuestRuns(quest) : [], ok: true });
        }
    }
    for (const q of out.quests) {
        port.log(`Profile defaults: quest ${q.quest} uses ${shown} (${q.via})${q.ok ? '' : ` — failed: ${q.error}`}; runs reset: ${q.runsReset.join(', ') || 'none'}`);
    }
    if (out.notAnswered.length) { port.log(`Profile defaults: no answer from the window of ${out.notAnswered.join(', ')} (it takes the request when it can)`); }
    if (out.quests.some((q) => !q.ok)) { out.ok = false; }
    return out;
}

/**
 * *@T: Switch profile for the quest* (and *… for all quests of the workspace*): the quests get `profileId` as their
 * default and their runs are reset to it.
 */
export function switchQuestProfile(port: ProfileSwitchPort, profileId: string, quests: readonly string[], allQuests = false): Promise<ProfileSwitchResult> {
    return applyProfileDefault(port, { profileId, quests, resetRuns: true, allQuests });
}

/** The lines the user reads of a result: each quest, the runs reset, the windows that did not answer. */
export function profileSwitchLines(result: ProfileSwitchResult): string[] {
    if (!result.ok && !result.quests.length) { return [`Profile defaults: ${result.error}`]; }
    const name = result.profile ? `"${result.profile.name ?? result.profile.id}"` : 'the workspace default';
    return [
        ...result.quests.map((q) => (q.ok
            ? `Quest ${q.quest} uses ${name}${q.runsReset.length ? `; runs reset: ${q.runsReset.join(', ')}` : ''}${q.via === 'its window' ? ' (its window)' : q.via === 'files' ? ' (its files)' : ''}.`
            : `Quest ${q.quest}: not changed — ${q.error}.`)),
        ...(result.notAnswered.length ? [`No answer from the window of ${result.notAnswered.join(', ')}: it takes the change when it can.`] : []),
    ];
}

/** One line for a toast. */
export function profileSwitchSummary(result: ProfileSwitchResult): string {
    return profileSwitchLines(result).join(' ');
}

/** The rows of a profile pick: none (the workspace default) first, then each profile with its kind and key mark. */
function profileRows(port: ProfileSwitchPort, current: string | undefined): Array<{ label: string; description: string; value: string; active?: boolean }> {
    const workspace = port.workspaceDefault?.();
    return [
        { label: 'None: the workspace default', description: workspace ? `the profile marked as default (${workspace})` : 'the profile marked as default', value: '', ...(current ? {} : { active: true }) },
        ...port.profiles().map((p) => ({
            label: p.name || p.id,
            description: [p.id, p.kind, p.noApiKey ? 'no API key in this window' : '', p.id === current ? 'the quest default now' : ''].filter(Boolean).join(' · '),
            value: p.id,
            ...(p.id === current ? { active: true } : {}),
        })),
    ];
}

/**
 * The quest default button of the model row: pick the profile this quest's runs and sessions use unless a run names
 * its own (none: the workspace default). Answers the profile picked ('' none), undefined when cancelled or unchanged.
 */
export async function pickQuestDefaultProfile(picker: PickerPort, port: ProfileSwitchPort): Promise<string | undefined> {
    const quest = port.windowQuest();
    if (!quest) { return undefined; }
    const current = port.questDefault();
    const picked = await picker.pick<string>({
        title: `Quest default profile of ${quest}`,
        placeholder: 'The profile every run and session of the quest uses unless a run names its own (also in the Configuration editor: anthropic.defaultProfileId)',
        items: profileRows(port, current),
        matchOnDescription: true,
    });
    if (!picked || picked.value === undefined || (picked.value || undefined) === current) { return undefined; }
    port.setQuestDefault(quest, picked.value || undefined);
    port.log(`Profile defaults: quest ${quest} uses ${picked.value ? `"${picked.label}" (${picked.value})` : 'the workspace default'}`);
    return picked.value;
}

/** What the model row's quest default button shows (profui1): the quest default, else the workspace default it falls back to. */
export interface QuestDefaultProfileState {
    /** The quest default's id and name; absent: none set. */
    id?: string;
    name?: string;
    /** The workspace default (the profile marked as default) the quest falls back to. */
    workspaceId?: string;
    workspaceName?: string;
}

/** The quest default button's state from the configuration's `anthropic` section. */
export function questDefaultProfileState(section: { defaultProfileId?: string; profiles?: ReadonlyArray<{ id?: string; name?: string; isDefault?: boolean } | null | undefined> } | undefined): QuestDefaultProfileState {
    const profiles = (section?.profiles ?? []).filter((p): p is { id: string; name?: string; isDefault?: boolean } => !!p?.id);
    const quest = section?.defaultProfileId ? profiles.find((p) => p.id === section.defaultProfileId) : undefined;
    const workspace = profiles.find((p) => p.isDefault === true);
    return {
        ...(quest ? { id: quest.id, ...(quest.name ? { name: quest.name } : {}) } : {}),
        ...(workspace ? { workspaceId: workspace.id, ...(workspace.name ? { workspaceName: workspace.name } : {}) } : {}),
    };
}

/** Where the align button sets the default. */
export type AlignScope = 'reset-runs' | 'open-windows' | 'all-quests';

/**
 * The align button (profui1): a short sequence of picks — where (this quest's runs, every open window, every quest of
 * the workspace), then for the last two whether their runs are reset, then a confirmation naming the quests and the
 * runs it changes — and the change. Escape at any step changes nothing (answers undefined).
 */
export async function alignProfileDefaults(picker: PickerPort, port: ProfileSwitchPort): Promise<ProfileSwitchResult | undefined> {
    const own = port.windowQuest();
    if (!own) { return undefined; }
    const profileId = port.questDefault();
    const profile = profileId ? port.profiles().find((p) => p.id === profileId) : undefined;
    const shown = profile ? `"${profile.name ?? profile.id}"` : 'the workspace default';
    const where = await picker.pick<AlignScope>({
        title: `Align the profile defaults — this quest's default is ${shown}`,
        items: [
            { label: 'Reset all runs of this quest', description: 'every run, standard and own, drops its own default and uses the quest default', value: 'reset-runs' },
            { label: 'Set this quest default in all open windows', description: 'the quests of the other open windows take it', value: 'open-windows' },
            { label: 'Set this quest default in all quests of the workspace', description: 'every quest of the workspace takes it', value: 'all-quests' },
        ],
    });
    if (!where?.value) { return undefined; }
    let resetRuns = true;
    let quests: string[] = [own];
    if (where.value !== 'reset-runs') {
        const how = await picker.pick<'reset' | 'leave'>({
            title: 'And their runs?',
            items: [
                { label: 'Reset all runs (recommended)', description: 'every run of each quest uses the quest default', value: 'reset' },
                { label: 'Leave the runs as they are', description: 'a run with its own default keeps it', value: 'leave' },
            ],
        });
        if (!how?.value) { return undefined; }
        resetRuns = how.value === 'reset';
        const targets = where.value === 'open-windows' ? port.openWindowQuests() : port.workspaceQuests();
        quests = [...new Set([own, ...targets])];
    }
    const lines = quests.map((q) => {
        const runs = resetRuns ? port.runsToReset(q) : [];
        return `${q}: default ${shown}${resetRuns ? `, ${runs.length} run${runs.length === 1 ? '' : 's'} reset${runs.length ? ` (${runs.join(', ')})` : ''}` : ', runs left as they are'}`;
    });
    const yes = await picker.confirm({
        title: `Change the profile defaults of ${quests.length} quest${quests.length === 1 ? '' : 's'}?`,
        text: lines.join('\n'),
        confirmLabel: 'Apply',
    });
    if (!yes) { return undefined; }
    return applyProfileDefault(port, { profileId, quests, resetRuns, allQuests: where.value === 'all-quests' && resetRuns });
}

/**
 * The `runs-by-quest` entry of `quest` with every run's default profile and configuration cleared (`''`, which the
 * reader takes as unset) — the quest's runs in the queue settings file, for a quest whose window is not open.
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

/** The runs of `quest` in the settings file that name a default profile or configuration (a reset would change them). */
export function questRunsNamingProfile(byQuest: unknown, quest: string, profileKey: string, configKey: string): string[] {
    const own = typeof byQuest === 'object' && byQuest !== null ? (byQuest as Record<string, unknown>)[quest] : undefined;
    if (typeof own !== 'object' || own === null) { return []; }
    return Object.entries(own as Record<string, unknown>)
        .filter(([, raw]) => typeof raw === 'object' && raw !== null && (!!(raw as Record<string, unknown>)[profileKey] || !!(raw as Record<string, unknown>)[configKey]))
        .map(([run]) => run);
}
