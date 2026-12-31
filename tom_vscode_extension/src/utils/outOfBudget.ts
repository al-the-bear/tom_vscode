/**
 * A queue stage stopped because the API credit balance is too low: how it is
 * recognised, what the queue does about it, and the prompt it sends when the
 * work continues on another profile.
 *
 * The direct API refuses every request with a 400 invalid_request_error
 * ("Your credit balance is too low to access the Anthropic API") until credit
 * is bought, so retrying is pointless and an unattended walk stops. A profile
 * may name the profile to continue on (`outOfBudget.fallbackProfileId`) and
 * switch to it by itself (`outOfBudget.autoSwitch`); otherwise the user picks:
 * continue on a profile, or resend the very last request once credit is back.
 *
 * vscode-free.
 */

import { hostSlugOf } from './hostSlug';
import { buildAssistPrompt, type AssistPromptsSection } from './assistPrompts';

/** A profile's policy for running out of credit. */
export interface OutOfBudgetPolicy {
    /** The profile the work continues on. */
    fallbackProfileId?: string;
    /** Continue there without asking. */
    autoSwitch?: boolean;
}

/** What the queue item records when a stage stopped for lack of credit. */
export interface OutOfBudgetMark {
    /** The profile that ran out. */
    profileId: string;
    profileName?: string;
    model?: string;
    /** The session the stage ran in. */
    session: string;
    /** The API's message. */
    message: string;
    /** ISO time it stopped. */
    at: string;
    /** The profile the picker starts on: the stopped profile's fallback. */
    suggestedProfileId?: string;
}

export type OutOfBudgetDecision =
    | { kind: 'switch'; profileId: string }
    | { kind: 'ask'; suggestedProfileId?: string };

const OUT_OF_BUDGET = /credit balance is too low|credit_balance_too_low/i;

/** An item that continues on another profile after running out of credit. */
export interface BudgetFallback {
    fromProfileId: string;
    toProfileId: string;
    /** The session to run in when the item's own cannot take `toProfileId`. */
    session?: string;
}

/**
 * A stage's resolved transport once its item continues on another profile:
 * a stage that would run on the profile that ran out runs on the fallback
 * (with that profile's own configuration, and in the fallback session when
 * one is named); any other stage is left as it is.
 */
export function applyBudgetFallback<T extends { anthropicProfileId?: string; anthropicConfigId?: string; session?: string }>(
    resolved: T,
    budgetFallback: BudgetFallback | undefined,
): T {
    if (!budgetFallback || resolved.anthropicProfileId !== budgetFallback.fromProfileId) { return resolved; }
    return {
        ...resolved,
        anthropicProfileId: budgetFallback.toProfileId,
        anthropicConfigId: undefined,
        ...(budgetFallback.session ? { session: budgetFallback.session } : {}),
    };
}

/** Did a send fail because the credit balance is too low? */
export function isOutOfBudgetFailure(text: string | undefined): boolean {
    return !!text && OUT_OF_BUDGET.test(text);
}

/**
 * What to do when `profileId` ran out: switch when the profile switches by
 * itself to another profile that exists, else ask — suggesting its fallback
 * when that is a real other profile.
 */
export function decideOutOfBudget(
    profileId: string | undefined,
    profiles: ReadonlyArray<{ id: string; outOfBudget?: OutOfBudgetPolicy } | null | undefined>,
): OutOfBudgetDecision {
    const policy = profiles.find((p) => p?.id === profileId)?.outOfBudget;
    const fallback = policy?.fallbackProfileId;
    const usable = !!fallback && fallback !== profileId && profiles.some((p) => p?.id === fallback);
    if (!usable) { return { kind: 'ask' }; }
    return policy?.autoSwitch === true
        ? { kind: 'switch', profileId: fallback! }
        : { kind: 'ask', suggestedProfileId: fallback };
}

/**
 * The placeholder values of the out-of-budget prompt: what stopped, where, where
 * its trail is, and the original prompt — so the new run continues the work
 * instead of starting it again.
 */
export function outOfBudgetValues(
    mark: OutOfBudgetMark,
    opts: { quest?: string; toProfileName: string; runsInSession: string; originalPrompt: string },
): Record<string, string> {
    return {
        stoppedProfile: mark.profileName ?? mark.profileId,
        stoppedProfileId: mark.profileId,
        stoppedModel: mark.model || 'unknown',
        stoppedSession: mark.session,
        stoppedAt: mark.at,
        budgetMessage: mark.message,
        liveTrail: opts.quest
            ? `\`_ai/quests/${opts.quest}/history/${hostSlugOf()}/sessions/${mark.session}/live-trail.md\``
            : `the live trail of session "${mark.session}"`,
        toProfile: opts.toProfileName,
        runsInSession: opts.runsInSession,
        sessionNote: opts.runsInSession === mark.session
            ? ''
            : ` It runs in session "${opts.runsInSession}": session "${mark.session}" keeps its conversation where profile "${opts.toProfileName}" cannot continue it.`,
        originalPrompt: opts.originalPrompt,
    };
}

/**
 * The prompt sent on the other profile: the Assist prompt chosen for
 * "Out of budget" on the Status Page (`assistPrompts`), filled with
 * {@link outOfBudgetValues}.
 */
export function outOfBudgetPrompt(
    mark: OutOfBudgetMark,
    opts: { quest?: string; toProfileName: string; runsInSession: string; originalPrompt: string },
    assistPrompts?: AssistPromptsSection,
): string {
    return buildAssistPrompt(assistPrompts, 'outOfBudget', outOfBudgetValues(mark, opts));
}

// ---------------------------------------------------------------------------
// A subscription limit (rmcfollow9): the claude.ai plan's weekly or 5-hour window
// is used up. Like running out of credit, no retry in the turn can help before
// the window resets: the item stops (the same policy continues it on the
// fallback profile, else the user picks), and without an answer it resumes by
// itself at the reset plus RATE_LIMIT_RESET_SKEW_MS.
// ---------------------------------------------------------------------------

/** What a rejected subscription limit says: which window, when it resets, the message. */
export interface SubscriptionLimitInfo {
    /** `five_hour`, `seven_day`, `seven_day_opus`, `seven_day_sonnet` (the SDK's `rateLimitType`). */
    limitType: string;
    /** The reset instant, epoch ms; undefined when nobody said. */
    resetAtMs?: number;
    /** A human label of the reset as the provider stated it (the text case), else undefined. */
    resetLabel?: string;
    message: string;
}

/** What the queue item records when a subscription limit stopped it (beside `outOfBudget`). */
export interface SubscriptionLimitMark extends OutOfBudgetMark {
    limitType: string;
    /** ISO reset instant; unset when unknown. */
    resetsAt?: string;
    /** The reset as shown: the provider's wording, else local time. */
    resetLabel: string;
    /** The user chose Resume at reset: the panel no longer asks. */
    atReset?: boolean;
}

/** The marker a subscription-limit error carries in its text, so it is read again after a wrap. */
const MARKER = /\[subscription-limit type=([a-z_]+)(?: resets=(\d{4}-\d{2}-\d{2}T[0-9:.]+Z))?\]/;

/** The error the Agent SDK transport throws for a rejected subscription limit: the turn ends, no retry in it. */
export class SubscriptionLimitError extends Error {
    readonly subscriptionLimit: SubscriptionLimitInfo;
    constructor(info: SubscriptionLimitInfo, readonly cause?: unknown) {
        const resets = info.resetAtMs !== undefined ? ` resets=${new Date(info.resetAtMs).toISOString()}` : '';
        super(`[subscription-limit type=${info.limitType}${resets}] ${info.message}`);
        this.name = 'SubscriptionLimitError';
        this.subscriptionLimit = info;
    }
}

/** The SDK's rate-limit info as the transport sees it (agent-sdk-retry.ts `SdkRateLimitInfoLike`). */
export interface RateLimitEventLike {
    status: string;
    resetsAt?: number;
    rateLimitType?: string;
}

/**
 * A rejected subscription limit from the SDK's last `rate_limit_event`: only `status: rejected` counts
 * (`allowed`, `allowed_warning` let the request through). `resetsAt` is read in seconds or milliseconds.
 */
export function subscriptionLimitOfEvent(info: RateLimitEventLike | undefined, message: string): SubscriptionLimitInfo | undefined {
    if (info?.status !== 'rejected') { return undefined; }
    const raw = info.resetsAt;
    const resetAtMs = typeof raw === 'number' && Number.isFinite(raw) && raw > 0 ? (raw < 1e12 ? raw * 1000 : raw) : undefined;
    return { limitType: info.rateLimitType || 'five_hour', ...(resetAtMs !== undefined ? { resetAtMs } : {}), message: cleanLimitMessage(message) };
}

/** The window a CLI limit sentence names: weekly (Opus / Sonnet) or the 5-hour session limit. */
const LIMIT_TEXT = /You['’]ve hit your\s+((?:opus\s+|sonnet\s+)?weekly|5-hour|session)?\s*limit/i;

/**
 * A subscription limit from the CLI's failure text when no event came: "You've hit your weekly limit · resets
 * 12pm (Europe/Madrid)", the Opus / Sonnet weekly ones, and the 5-hour one ("You've hit your limit · resets …",
 * "your 5-hour limit"). The reset is read with `parseReset` (utils/queueResetClause.ts) where it can be; a
 * marker a transport wrote (`[subscription-limit …]`) wins.
 */
export function subscriptionLimitOfText(text: string | undefined, parseReset: (text: string) => { resetAtMs: number; displayLabel: string } | null): SubscriptionLimitInfo | undefined {
    if (!text) { return undefined; }
    const marked = MARKER.exec(text);
    if (marked) {
        const resetAtMs = marked[2] ? Date.parse(marked[2]) : NaN;
        return { limitType: marked[1], ...(Number.isFinite(resetAtMs) ? { resetAtMs } : {}), message: cleanLimitMessage(text.replace(MARKER, '')) };
    }
    const m = LIMIT_TEXT.exec(text);
    if (!m) { return undefined; }
    const window = (m[1] ?? '').toLowerCase().replace(/\s+/g, ' ');
    const limitType = window === 'weekly' ? 'seven_day' : window === 'opus weekly' ? 'seven_day_opus' : window === 'sonnet weekly' ? 'seven_day_sonnet' : 'five_hour';
    const reset = parseReset(text);
    return { limitType, ...(reset ? { resetAtMs: reset.resetAtMs, resetLabel: reset.displayLabel } : {}), message: cleanLimitMessage(text) };
}

/** The limit sentence of a failure, without the transport's prefixes: "You've hit your weekly limit · resets 12pm (Europe/Madrid)". */
function cleanLimitMessage(text: string): string {
    const sentence = /You['’]ve hit your[^\n(]*(?:\([^)\n]*\))?/i.exec(text)?.[0];
    return (sentence ?? text).replace(/\s+/g, ' ').trim();
}

/** `weekly limit`, `weekly Opus limit`, `5-hour limit`, for the messages. */
export function limitTypeLabel(limitType: string): string {
    switch (limitType) {
        case 'seven_day': return 'weekly limit';
        case 'seven_day_opus': return 'weekly Opus limit';
        case 'seven_day_sonnet': return 'weekly Sonnet limit';
        case 'five_hour': return '5-hour limit';
        default: return `${limitType.replace(/_/g, ' ')} limit`;
    }
}

/** A reset instant in local time: `14:32`, with the date when it is not today. */
export function localResetLabel(atMs: number, nowMs: number = Date.now()): string {
    const at = new Date(atMs);
    const pad = (n: number): string => String(n).padStart(2, '0');
    const sameDay = new Date(nowMs).toDateString() === at.toDateString();
    return `${sameDay ? '' : `${at.getFullYear()}-${pad(at.getMonth() + 1)}-${pad(at.getDate())} `}${pad(at.getHours())}:${pad(at.getMinutes())}`;
}

/** How long a subscription limit without a stated reset holds before the item tries again. */
export const UNKNOWN_RESET_WAIT_MS = 60 * 60 * 1000;

/** The note the stage a subscription limit stopped starts with when it is sent again on the same profile. */
export const LIMIT_RESUME_NOTE =
    '[Sent again after a subscription limit stopped your previous turn on this prompt (the window has reset): ' +
    'look at what you already did (your trail and the files) and go on from there.]';

/* eslint-disable @typescript-eslint/naming-convention -- the queue entry file's YAML keys */
/** A subscription-limit mark as the queue entry file keeps it (`execution.subscription-limit`). */
export function subscriptionLimitToYaml(m: SubscriptionLimitMark): Record<string, unknown> {
    return {
        'profile-id': m.profileId,
        ...(m.profileName ? { 'profile-name': m.profileName } : {}),
        ...(m.model ? { model: m.model } : {}),
        session: m.session,
        message: m.message,
        at: m.at,
        'limit-type': m.limitType,
        ...(m.resetsAt ? { 'resets-at': m.resetsAt } : {}),
        'reset-label': m.resetLabel,
        ...(m.suggestedProfileId ? { 'suggested-profile-id': m.suggestedProfileId } : {}),
        ...(m.atReset ? { 'at-reset': true } : {}),
    };
}

/** The mark read back from an entry file; undefined when it is not one. */
export function subscriptionLimitFromYaml(raw: unknown): SubscriptionLimitMark | undefined {
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) { return undefined; }
    const r = raw as Record<string, unknown>;
    const s = (k: string): string | undefined => (typeof r[k] === 'string' && r[k] ? r[k] as string : undefined);
    const profileId = s('profile-id');
    const limitType = s('limit-type');
    if (!profileId || !limitType) { return undefined; }
    return {
        profileId,
        ...(s('profile-name') ? { profileName: s('profile-name') } : {}),
        ...(s('model') ? { model: s('model') } : {}),
        session: s('session') ?? 'default',
        message: s('message') ?? '',
        at: s('at') ?? '',
        limitType,
        ...(s('resets-at') ? { resetsAt: s('resets-at') } : {}),
        resetLabel: s('reset-label') ?? 'unknown',
        ...(s('suggested-profile-id') ? { suggestedProfileId: s('suggested-profile-id') } : {}),
        ...(r['at-reset'] === true ? { atReset: true } : {}),
    };
}
/* eslint-enable @typescript-eslint/naming-convention */
