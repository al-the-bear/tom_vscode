/**
 * Session specs and session profiles — pure rules, no IO.
 *
 * A queue item, a process definition, a tool call or the picker can name a
 * session by a bare name or by a spec `{name, basedOn?, mode?, profile?,
 * contributesToTrailAndMemory?}`: the spec says how to create the session when
 * it does not exist yet (its base, its lifetime, the Anthropic profile it is
 * made for, whether its turns go into the host trail and memory — unset, the
 * base's setting, without a base on). {@link parseSessionSpec}
 * reads and checks one; the store's `ensureSession` creates it.
 *
 * The profile a prompt runs with ({@link resolveProfileChoice}, profkind1): the
 * stage's, else the item's, else the session's pinned one, else the run's own
 * default, else the quest default (`anthropic.defaultProfileId`, the quest's
 * configuration layer), else the workspace default
 * (`anthropic.profiles[].isDefault`). A session's `profileId` counts only when
 * pinned (`profilePinned`).
 *
 * A session keeps one conversation per kind: an Agent SDK slot (a profile whose
 * history mode is `sdk-managed`) and an own-history slot (every other profile).
 * A prompt continues the slot of its profile's kind; after a switch, or in a
 * slot not used for a while, it is told so first ({@link slotSwitchOf},
 * {@link switchBriefing}).
 */

import { isValidSessionName, normalizeSessionMode, type SessionMode, type SessionRecord } from './agentSdkSessions';

/** How to create a session when it is missing. */
export interface SessionSpec {
    name: string;
    basedOn?: string;
    mode?: SessionMode;
    /** Anthropic profile id the session is made for. */
    profile?: string;
    /** Whether its turns go into the host trail and memory; unset: the base's setting, without a base true. */
    contributesToTrailAndMemory?: boolean;
}

/** A session as written by a caller: a name or a spec. */
export type SessionSpecInput = string | { name?: unknown; basedOn?: unknown; mode?: unknown; profile?: unknown; contributesToTrailAndMemory?: unknown };

export type SessionSpecResult = { ok: true; spec: SessionSpec } | { ok: false; error: string };

const SPEC_KEYS = ['name', 'basedOn', 'mode', 'profile', 'contributesToTrailAndMemory'];
const NAME_RULE = 'letters, digits, "_" and "-", starting with a letter or digit';

/**
 * Read a session given as a name or a spec. Refuses an unknown key, a bad
 * name or base, a base equal to the name, an unknown lifetime (the legacy
 * `fork-from-base` reads as `per-prompt`) and an empty profile. Lifetimes
 * other than `continue` need no base.
 */
export function parseSessionSpec(raw: unknown): SessionSpecResult {
    if (typeof raw === 'string') {
        const name = raw.trim();
        return isValidSessionName(name) ? { ok: true, spec: { name } } : { ok: false, error: `Session name "${raw}": ${NAME_RULE}.` };
    }
    if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) {
        return { ok: false, error: 'A session is a name or {name, basedOn?, mode?, profile?, contributesToTrailAndMemory?}.' };
    }
    const r = raw as Record<string, unknown>;
    const unknown = Object.keys(r).filter((k) => !SPEC_KEYS.includes(k));
    if (unknown.length > 0) { return { ok: false, error: `Session spec: unknown key(s) ${unknown.join(', ')} (allowed: ${SPEC_KEYS.join(', ')}).` }; }
    const name = typeof r.name === 'string' ? r.name.trim() : '';
    if (!isValidSessionName(name)) { return { ok: false, error: `Session spec: name is required (${NAME_RULE}).` }; }
    const spec: SessionSpec = { name };
    if (r.basedOn !== undefined && r.basedOn !== '') {
        const basedOn = typeof r.basedOn === 'string' ? r.basedOn.trim() : '';
        if (!isValidSessionName(basedOn)) { return { ok: false, error: `Session spec "${name}": basedOn must be a session name (${NAME_RULE}).` }; }
        if (basedOn === name) { return { ok: false, error: `Session spec "${name}": a session cannot be based on itself.` }; }
        spec.basedOn = basedOn;
    }
    if (r.mode !== undefined && r.mode !== '') {
        const mode = normalizeSessionMode(r.mode);
        if (!mode) { return { ok: false, error: `Session spec "${name}": mode "${String(r.mode)}" is not continue, per-prompt or per-iteration.` }; }
        spec.mode = mode;
    }
    if (r.profile !== undefined && r.profile !== '') {
        if (typeof r.profile !== 'string' || r.profile.trim() === '') { return { ok: false, error: `Session spec "${name}": profile must be a profile id.` }; }
        spec.profile = r.profile.trim();
    }
    if (r.contributesToTrailAndMemory !== undefined) {
        if (typeof r.contributesToTrailAndMemory !== 'boolean') { return { ok: false, error: `Session spec "${name}": contributesToTrailAndMemory must be true or false.` }; }
        spec.contributesToTrailAndMemory = r.contributesToTrailAndMemory;
    }
    return { ok: true, spec };
}

/** The spec's fields beyond its name; undefined when it is a bare name. */
export function specExtras(spec: SessionSpec): Omit<SessionSpec, 'name'> | undefined {
    const { name: _name, ...rest } = spec;
    return Object.keys(rest).length > 0 ? rest : undefined;
}

/** Base and lifetime per session name: what the prompt queue editor shows next to a session. */
export function sessionInfoOf(records: ReadonlyArray<SessionRecord>): Record<string, { basedOn?: string; mode: SessionMode }> {
    const out: Record<string, { basedOn?: string; mode: SessionMode }> = {};
    for (const r of records) { out[r.name] = { ...(r.basedOn ? { basedOn: r.basedOn } : {}), mode: r.mode }; }
    return out;
}

/** Where a conversation lives: an Agent SDK session, or our own history files. */
export type ConversationKind = 'sdk' | 'history';

/** A profile as the session rules see it. */
export interface SessionProfile {
    id: string;
    /** The model of its configuration (absent for a Local LLM or unresolved configuration). */
    model?: string;
    /** Where its prompts keep their conversation. */
    continuity: ConversationKind;
}

/** The fields of `config.anthropic` the lookup reads. */
export interface ProfileSection {
    profiles?: Array<{ id?: string; configurationId?: string } | null | undefined>;
    configurations?: Array<{ id?: string; model?: string; transport?: string; historyMode?: string } | null | undefined>;
}

/**
 * The profile `id` names, exactly (no fallback to the default: a session's
 * profile must exist); undefined when there is none. Its continuity follows
 * its configuration's history mode as the handler resolves it: `sdk-managed`
 * (stated, or the Agent SDK transport's default) keeps an SDK session.
 */
export function lookupProfile(section: ProfileSection | undefined, id: string | undefined): SessionProfile | undefined {
    if (!id) { return undefined; }
    const profile = (section?.profiles ?? []).find((p) => p?.id === id);
    if (!profile) { return undefined; }
    const configuration = (section?.configurations ?? []).find((c) => !!c && c.id === profile.configurationId);
    const transport = configuration?.transport ?? 'direct';
    const mode = configuration?.historyMode ?? (transport === 'agentSdk' ? 'sdk-managed' : 'trim_and_summary');
    return {
        id,
        ...(configuration?.model ? { model: configuration.model } : {}),
        continuity: mode === 'sdk-managed' ? 'sdk' : 'history',
    };
}

/** Where the profile a prompt runs with comes from (profkind1). */
export type ProfileSource = 'stage' | 'item' | 'pinned in session' | 'run' | 'quest default' | 'workspace default';

/** The profile a prompt runs with, and where it comes from: the first of the levels that names one. */
export function resolveProfileChoice(levels: {
    stage?: string;
    item?: string;
    pinnedSession?: string;
    run?: string;
    questDefault?: string;
    workspaceDefault?: string;
}): { id?: string; source?: ProfileSource } {
    const order: Array<[ProfileSource, string | undefined]> = [
        ['stage', levels.stage], ['item', levels.item], ['pinned in session', levels.pinnedSession],
        ['run', levels.run], ['quest default', levels.questDefault], ['workspace default', levels.workspaceDefault],
    ];
    for (const [source, id] of order) { if (id) { return { id, source }; } }
    return {};
}

/** The profile a session pins (honoured only when pinned deliberately, profkind1). */
export function pinnedProfileOf(record: Pick<SessionRecord, 'profileId' | 'profilePinned'> | undefined): string | undefined {
    return record?.profilePinned ? record.profileId : undefined;
}

/**
 * The quest default (`anthropic.defaultProfileId`, when it names a profile) and the workspace default (the profile
 * marked `isDefault`).
 */
export function configuredDefaultProfiles(section: { defaultProfileId?: string; profiles?: ReadonlyArray<{ id?: string; isDefault?: boolean } | null | undefined> } | undefined): { questDefault?: string; workspaceDefault?: string } {
    const profiles = (section?.profiles ?? []).filter((p): p is { id?: string; isDefault?: boolean } => !!p && !!p.id);
    const quest = section?.defaultProfileId && profiles.some((p) => p.id === section.defaultProfileId) ? section.defaultProfileId : undefined;
    const workspace = profiles.find((p) => p.isDefault === true)?.id;
    return { ...(quest ? { questDefault: quest } : {}), ...(workspace ? { workspaceDefault: workspace } : {}) };
}

/** A slot unused for longer than this gets the briefing again (profkind1). */
export const SLOT_STALE_DAYS = 7;

/** What a prompt finds in its session's slot (profkind1): a switch from the other kind, or an old slot. */
export interface SlotSwitch {
    /** The slot the prompt runs in. */
    kind: ConversationKind;
    /** The slot the last turn used, when it was the other one (with its profile and last turn). */
    from?: { kind: ConversationKind; profileId?: string; lastTurnAt?: string };
    /** This slot's last turn (undefined: the slot is new). */
    slotLastTurnAt?: string;
    /** The prompt gets the briefing: after a switch of kind, or in a slot older than {@link SLOT_STALE_DAYS}. */
    brief: boolean;
}

/** What a prompt of kind `kind` finds in session `record` (no record: a new session, nothing to say). */
export function slotSwitchOf(record: Pick<SessionRecord, 'conversation' | 'slots' | 'sessionId'> | undefined, kind: ConversationKind, now: Date, staleDays = SLOT_STALE_DAYS): SlotSwitch {
    const own = record?.slots?.[kind];
    const last = record?.conversation;
    const other: ConversationKind = kind === 'sdk' ? 'history' : 'sdk';
    const switched = !!last && last !== kind;
    const stale = !!own && now.getTime() - Date.parse(own.lastTurnAt) > staleDays * 86_400_000;
    const otherSlot = record?.slots?.[other];
    return {
        kind,
        ...(switched ? { from: { kind: other, ...(otherSlot?.profileId ? { profileId: otherSlot.profileId } : {}), ...(otherSlot?.lastTurnAt ? { lastTurnAt: otherSlot.lastTurnAt } : {}) } } : {}),
        ...(own ? { slotLastTurnAt: own.lastTurnAt } : {}),
        brief: switched || stale,
    };
}

/** `3 months ago`, `5 days ago`, `2 hours ago`, `just now`. */
export function ageText(iso: string | undefined, now: Date): string {
    if (!iso) { return 'new'; }
    const ms = now.getTime() - Date.parse(iso);
    if (!Number.isFinite(ms)) { return 'unknown'; }
    const units: Array<[string, number]> = [['year', 365 * 86_400_000], ['month', 30 * 86_400_000], ['week', 7 * 86_400_000], ['day', 86_400_000], ['hour', 3_600_000], ['minute', 60_000]];
    for (const [unit, size] of units) {
        const n = Math.floor(ms / size);
        if (n >= 1) { return `${n} ${unit}${n === 1 ? '' : 's'} ago`; }
    }
    return 'just now';
}

const KIND_WORDS: Record<ConversationKind, string> = { sdk: 'an Agent SDK conversation', history: 'our own history (direct API)' };

/** The trail line of a switch: `profile kind changed: sdk → history (slot last used <date>)`. */
export function slotSwitchTrailLine(sw: SlotSwitch): string | undefined {
    if (!sw.from) { return undefined; }
    return `profile kind changed: ${sw.from.kind} → ${sw.kind} (slot last used ${sw.slotLastTurnAt ?? 'never: new'})`;
}

/**
 * The block before the first prompt in a slot after a switch, or in an old slot (profkind1): what ran before, how old
 * this slot's own conversation is, and what to read to be up to date — the reading list of the quest keeper's read-in
 * where it fits. `profileName`: a profile's display name.
 */
export function switchBriefing(sw: SlotSwitch, ctx: { quest: string; session: string; profileId?: string; profileName?: (id: string) => string | undefined; now: Date }): string | undefined {
    if (!sw.brief) { return undefined; }
    const name = (id: string | undefined): string => (id ? `"${ctx.profileName?.(id) ?? id}" (\`${id}\`)` : 'another profile');
    const lines = ['## Session switch: read yourself in first', ''];
    if (sw.from) {
        lines.push(`Session \`${ctx.session}\` ran with ${name(sw.from.profileId)}, in ${KIND_WORDS[sw.from.kind]}, until ${sw.from.lastTurnAt ?? 'recently'}. This prompt runs with ${name(ctx.profileId)}, in ${KIND_WORDS[sw.kind]}: that conversation is not part of yours.`);
    }
    lines.push(sw.slotLastTurnAt
        ? `Your own conversation in this session is old: its last turn was ${ageText(sw.slotLastTurnAt, ctx.now)} (${sw.slotLastTurnAt}). Much may have happened since.`
        : 'Your own conversation in this session is new: you know nothing of the quest\'s recent work yet.');
    lines.push('', `Before you act on the prompt below, read yourself in from the quest \`${ctx.quest}\`'s files:`, '',
        `- the quest overview \`_ai/quests/${ctx.quest}/overview.${ctx.quest}.md\`;`,
        `- the live trails written since ${sw.slotLastTurnAt ? 'your last turn' : 'the last days'}, newest first (\`_ai/quests/${ctx.quest}/history/<host>/sessions/*/live-trail.md\`; quests_and_processes.md § 5);`,
        `- the open work in the todo file \`_ai/quests/${ctx.quest}/todos.${ctx.quest}.todo.yaml\`;`,
        `- the quest's notes (\`_ai/quests/${ctx.quest}/notes/\`) and memory (\`_ai/quests/${ctx.quest}/memory/\`).`,
        '', 'Then carry out the prompt.');
    return lines.join('\n');
}

/**
 * Where a session's conversation is, if it has one (keeperkind1). The kind the last turn recorded
 * (`record.conversation`) wins: `sdk` while an SDK session id is there, `history` while history files are. Without a
 * recorded kind: an SDK session id is `sdk`; history files are `history`, unless they are older than the record's last
 * update (`historyMtimeMs` before `updatedAt`: leftovers of an earlier conversation — every transport writes them — so
 * the session counts as empty). No conversation: undefined.
 */
export function conversationKindOf(record: SessionRecord | undefined, hasOwnHistory: boolean, historyMtimeMs?: number): ConversationKind | undefined {
    const sdkId = record?.sessionId || record?.iteration?.sessionId;
    if (record?.conversation === 'sdk') { return sdkId ? 'sdk' : undefined; }
    if (record?.conversation === 'history') { return hasOwnHistory ? 'history' : undefined; }
    if (sdkId) { return 'sdk'; }
    if (!hasOwnHistory) { return undefined; }
    const updated = record?.updatedAt ? Date.parse(record.updatedAt) : NaN;
    if (historyMtimeMs !== undefined && Number.isFinite(updated) && historyMtimeMs < updated) { return undefined; }
    return 'history';
}
