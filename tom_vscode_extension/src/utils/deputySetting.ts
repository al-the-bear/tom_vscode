/**
 * The deputy setting (collab_execution 07_cex4, part autonomous-processes § 6): who answers an agent's ask raised
 * while a process runs in the queue — `tomAi_askUser`, `tomAi_askUserPicker`, `tomAi_askInMdBrowser` by any item of a
 * queued process (a process item, or an item its steps queued) — when the user does not. Pure.
 *
 * - **Its value** `{who, afterMinutes}`: `who` is `user` (wait for me, the default: an ask the user forgets stays
 *   open) or a deputy (`judge`, `coordinator`, `questKeeper`) taking over after `afterMinutes` (one of the minutes
 *   `userFirst` may take; 0: at once).
 * - **Its levels**, innermost winning: the run (`runs.<run>.deputy` in the queue settings), the quest (`deputy` in
 *   its `extension_config.<quest>.yaml`), the workspace (`deputy` in the configuration), the default ({@link
 *   resolveDeputySetting}). A process may force every ask of its items to wait for the user (its `settings.deputy:
 *   user`), whatever the levels say.
 * - **Only asks of queued processes** ({@link askCoveredByDeputy}): the chat panel, plain queued prompts, walks
 *   without a process and steps started with Proceed wait for the user as before.
 * - **The texts:** the panel's line *answered by the judge in 15 min unless you answer* ({@link handOverNote}) and
 *   the answer's mark *answered for the user by the judge* ({@link answeredMark}).
 *
 * It is the user's setting: agents read it, never set it.
 */

import { PROCESS_DEPUTIES, PROCESS_USER_FIRST_MINUTES, type ProcessDeputy } from './processDefinition';
import { deputyName } from './processDeputy';

export type DeputyWho = 'user' | ProcessDeputy;
export const DEPUTY_WHO: readonly DeputyWho[] = ['user', ...PROCESS_DEPUTIES];

export interface DeputySettingValue {
    who: DeputyWho;
    /** With a deputy: minutes before it takes over; 0 at once. */
    afterMinutes?: number;
}

export type DeputySettingSource = 'process' | 'run' | 'quest' | 'workspace' | 'default';

export interface ResolvedDeputySetting {
    who: DeputyWho;
    afterMinutes: number;
    source: DeputySettingSource;
}

/** A stored value read back: undefined when it is none (or unset). */
export function normalizeDeputySetting(raw: unknown): DeputySettingValue | undefined {
    if (typeof raw === 'string') { return DEPUTY_WHO.includes(raw as DeputyWho) ? { who: raw as DeputyWho } : undefined; }
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) { return undefined; }
    // eslint-disable-next-line @typescript-eslint/naming-convention -- a kebab-case key
    const r = raw as { who?: unknown; afterMinutes?: unknown; 'after-minutes'?: unknown };
    if (!DEPUTY_WHO.includes(r.who as DeputyWho)) { return undefined; }
    const who = r.who as DeputyWho;
    if (who === 'user') { return { who }; }
    const after = r.afterMinutes ?? r['after-minutes'];
    return { who, ...(typeof after === 'number' && PROCESS_USER_FIRST_MINUTES.includes(after) ? { afterMinutes: after } : {}) };
}

/** Why a value cannot be stored; undefined when it can. */
export function deputySettingProblem(value: unknown): string | undefined {
    if (value === undefined || value === null || value === '') { return undefined; }
    const v = normalizeDeputySetting(value);
    if (!v) { return `who is one of ${DEPUTY_WHO.join(', ')}`; }
    const after = (value as { afterMinutes?: unknown })?.afterMinutes;
    if (after !== undefined && (typeof after !== 'number' || !PROCESS_USER_FIRST_MINUTES.includes(after))) {
        return `afterMinutes is one of ${PROCESS_USER_FIRST_MINUTES.join(', ')}`;
    }
    return undefined;
}

/** The deputy setting at its levels: the process forcing the user, else the run, the quest, the workspace, the default. */
export function resolveDeputySetting(levels: { process?: unknown; run?: unknown; quest?: unknown; workspace?: unknown }): ResolvedDeputySetting {
    if (normalizeDeputySetting(levels.process)?.who === 'user') { return { who: 'user', afterMinutes: 0, source: 'process' }; }
    for (const source of ['run', 'quest', 'workspace'] as const) {
        const v = normalizeDeputySetting(levels[source]);
        if (v) { return { who: v.who, afterMinutes: v.who === 'user' ? 0 : v.afterMinutes ?? 0, source }; }
    }
    return { who: 'user', afterMinutes: 0, source: 'default' };
}

/** Whether an ask raised by queue item `item` is covered by the setting: an item of a queued process. */
export function askCoveredByDeputy(item: { process?: unknown; processChild?: unknown; processItem?: unknown } | undefined): boolean {
    return !!item && (!!item.process || !!item.processChild || !!item.processItem);
}

/** The setting in words, for its picker and line. */
export function deputySettingText(v: Pick<ResolvedDeputySetting, 'who' | 'afterMinutes'>): string {
    if (v.who === 'user') { return 'wait for me'; }
    return `${deputyName(v.who)} ${v.afterMinutes ? `after ${v.afterMinutes} min` : 'at once'}`;
}

/** The ask's line while it waits: *answered by the judge in 15 min unless you answer*. */
export function handOverNote(who: ProcessDeputy, afterMinutes: number): string {
    return `answered by ${deputyName(who)} ${afterMinutes ? `in ${afterMinutes} min` : 'at once'} unless you answer`;
}

/** The mark of an answer a deputy gave: *answered for the user by the judge*. */
export function answeredMark(who: ProcessDeputy): string {
    return `answered for the user by ${deputyName(who)}`;
}

/** The queue-settings / configuration form of a value (undefined removes the level). */
export function deputySettingToYaml(v: DeputySettingValue | undefined): Record<string, unknown> | undefined {
    if (!v) { return undefined; }
    return v.who === 'user' ? { who: 'user' } : { who: v.who, afterMinutes: v.afterMinutes ?? 0 };
}
