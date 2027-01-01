/**
 * The rows of the SESSIONS view (src/handlers/sessionsView-handler.ts) — pure.
 *
 * Every `<name>.session.json` of the quest's history folder, plus the two
 * sessions that exist without a file: `default` (the prompt queue's) and
 * `chat` (the ANTHROPIC/LLM panel's), marked as such and listed first. Per row:
 * base, lifetime (when not `continue`), the pinned profile and model, the two
 * conversation slots (profkind1) and which one is live, whether it has a
 * conversation yet, when it was last used, whether its turns contribute to
 * the host trail and memory, and the sessions based on it (which is why it
 * cannot be deleted).
 */

import { contributesToTrailAndMemory, type SessionRecord } from './agentSdkSessions';
import { isTemporarySessionName } from './questInbox';
import { DEFAULT_RUN_SESSION, canonicalSessionName } from './runSessions';
import { pinnedProfileOf } from './sessionSpecs';

/** The sessions every quest has, with what uses them. */
export const IMPLICIT_SESSIONS: ReadonlyArray<{ name: string; usedBy: string }> = [
    { name: DEFAULT_RUN_SESSION, usedBy: 'the prompt queue (the default run\'s default session)' },
    { name: 'chat', usedBy: 'the ANTHROPIC/LLM panel' },
];

export interface SessionRow {
    name: string;
    /** What uses an implicit session (`default@default`, `chat`). */
    usedBy?: string;
    /** A `.session.json` exists (Reset and Delete act on it). */
    hasFile: boolean;
    basedOn?: string;
    /** `per prompt` / `per iteration`; absent for `continue`. */
    lifetime?: string;
    /** The profile pinned to the session (profkind1): only a deliberate one. */
    profileId?: string;
    /** The profile its next prompt runs with and where it comes from (set by the view's host, profkind1). */
    effectiveProfile?: { id?: string; source?: string };
    model?: string;
    hasConversation: boolean;
    /** The slot its last turn used (profkind1): `sdk` or `history`. */
    liveSlot?: 'sdk' | 'history';
    /** Each slot's last turn and profile (profkind1). */
    slots?: { sdk?: { lastTurnAt: string; profileId?: string }; history?: { lastTurnAt: string; profileId?: string } };
    /** ISO time of the last write (creation or the last saved conversation id). */
    lastUse?: string;
    /** The sessions based on this one: while there are any, it cannot be deleted. */
    dependents: string[];
    /** A temporary session of an item another quest sent: deleted once the item is done. */
    temporary?: boolean;
    /** Its turns go into the host trail and memory (the session's setting; on without a file). */
    contributesToTrailAndMemory: boolean;
}

export function sessionRows(input: readonly SessionRecord[]): SessionRow[] {
    // An older build's `default` session file is `default@default` (vscimpb151).
    const records = input.map((r) => ({ ...r, name: canonicalSessionName(r.name), ...(r.basedOn ? { basedOn: canonicalSessionName(r.basedOn) } : {}) }));
    const byName = new Map(records.map((r) => [r.name, r]));
    const row = (name: string, usedBy?: string): SessionRow => {
        const r = byName.get(name);
        const lifetime = r?.mode === 'per-prompt' ? 'per prompt' : r?.mode === 'per-iteration' ? 'per iteration' : undefined;
        return {
            name,
            ...(usedBy ? { usedBy } : {}),
            hasFile: !!r,
            ...(r?.basedOn ? { basedOn: r.basedOn } : {}),
            ...(lifetime ? { lifetime } : {}),
            ...(pinnedProfileOf(r) ? { profileId: pinnedProfileOf(r) } : {}),
            ...(r?.model ? { model: r.model } : {}),
            hasConversation: !!(r?.sessionId || r?.iteration?.sessionId || r?.slots?.history),
            ...(r?.conversation ? { liveSlot: r.conversation } : {}),
            ...(r?.slots ? { slots: r.slots } : {}),
            ...(r?.updatedAt ?? r?.createdAt ? { lastUse: r?.updatedAt ?? r?.createdAt } : {}),
            dependents: records.filter((x) => x.basedOn === name).map((x) => x.name).sort(),
            ...(isTemporarySessionName(name) ? { temporary: true } : {}),
            contributesToTrailAndMemory: contributesToTrailAndMemory(r),
        };
    };
    const implicit = IMPLICIT_SESSIONS.map((s) => row(s.name, s.usedBy));
    const named = records
        .filter((r) => !IMPLICIT_SESSIONS.some((s) => s.name === r.name))
        .map((r) => r.name)
        // Temporary sessions last: they go away with their item.
        .sort((a, b) => Number(isTemporarySessionName(a)) - Number(isTemporarySessionName(b)) || a.localeCompare(b))
        .map((n) => row(n));
    return [...implicit, ...named];
}
