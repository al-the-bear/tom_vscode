/* eslint-disable @typescript-eslint/naming-convention -- the placement file's and the todo schema's YAML keys (snake_case) */
/**
 * Partner members of a release todo (release_cycles 02b_rcy7): a group or todo of the owning quest that a todo-based
 * partner quest runs in its own lane, through a pointer `{id: <member id>, ref: <owner quest>/<member id>}` in its
 * todo file. vscode-free.
 *
 * - **The placements** ({@link PartnerPlacement}): the owner's `config/partner-placements.<quest>.yaml`, one entry per
 *   member, partner and release — two releases needing one partner todo share its pointer and have one placement
 *   each. States: `placed` (the request is with the partner's quest master), `queued` / `held` (its answer),
 *   `pointer-removed` (the partner deleted the pointer: still not walked by the owner), `ended` (the owner removed it,
 *   e.g. the release was withdrawn: the member is walked by the owner again).
 * - **The classification** ({@link classifyReleaseMembers}): every member of a release todo, nested — *walked* (the
 *   owning quest's, no placement: its own members classified below it), *partner* (a placement in force: its state
 *   and the record's core status), *foreign* (a `<quest>/<id>` of another quest). The walk order
 *   (utils/todoWalkOrder.ts) takes partner members as hold members ({@link partnerOfMember}).
 * - **What a phase waits for** ({@link waitingSummary}): whether members run elsewhere are not done yet, with the
 *   display text (`waiting for partner webwork: 1 of 2 placed members done`); the phase hold's verdict
 *   (utils/releaseTodoPlan.ts `phaseHoldVerdict`) is built on it. A deleted record counts as cancelled.
 */

import * as YAML from 'yaml';

export const PARTNER_PLACEMENT_STATES = ['placed', 'queued', 'held', 'pointer-removed', 'ended'] as const;
export type PartnerPlacementState = (typeof PARTNER_PLACEMENT_STATES)[number];

/** One member placed in one partner quest for one release. */
export interface PartnerPlacement {
    /** The member's id in the owning quest (the pointer in the partner's file has the same id). */
    member: string;
    partner: string;
    /** The release key, `<product>@<version>`. */
    release: string;
    /** The release todo it was placed from. */
    releaseTodo: string;
    placedAt: string;
    state: PartnerPlacementState;
    /** When the state last changed. */
    updatedAt?: string;
    note?: string;
}

/** The file name of a quest's placements, in its `config/` folder. */
export const partnerPlacementsFile = (quest: string): string => `partner-placements.${quest}.yaml`;

const str = (v: unknown): string | undefined => (typeof v === 'string' && v.trim() ? v.trim() : undefined);

/** The placements a file holds; malformed entries are left out. */
export function parsePartnerPlacements(text: string | undefined): PartnerPlacement[] {
    if (!text?.trim()) { return []; }
    let data: unknown;
    try { data = YAML.parse(text); } catch { return []; }
    const list = data && typeof data === 'object' ? (data as { placements?: unknown }).placements : undefined;
    const out: PartnerPlacement[] = [];
    for (const raw of Array.isArray(list) ? list as Array<Record<string, unknown>> : []) {
        const member = str(raw?.member);
        const partner = str(raw?.partner);
        const release = str(raw?.release);
        const state = str(raw?.state) as PartnerPlacementState | undefined;
        if (!member || !partner || !release || !state || !PARTNER_PLACEMENT_STATES.includes(state)) { continue; }
        out.push({
            member, partner, release, state,
            releaseTodo: str(raw.release_todo) ?? '',
            placedAt: str(raw.placed_at) ?? '',
            ...(str(raw.updated_at) ? { updatedAt: str(raw.updated_at) } : {}),
            ...(str(raw.note) ? { note: str(raw.note) } : {}),
        });
    }
    return out;
}

/** The placements file's text. */
export function partnerPlacementsText(placements: readonly PartnerPlacement[]): string {
    return YAML.stringify({
        placements: placements.map((p) => ({
            member: p.member, partner: p.partner, release: p.release, release_todo: p.releaseTodo, placed_at: p.placedAt, state: p.state,
            ...(p.updatedAt ? { updated_at: p.updatedAt } : {}),
            ...(p.note ? { note: p.note } : {}),
        })),
    });
}

/** Whether a placement is in force: the member is run by the partner, never walked by the owner. */
export const placementInForce = (p: PartnerPlacement): boolean => p.state !== 'ended';

/** The partner quest that runs `member` (the first placement in force), or undefined: the owner walks it. */
export function partnerOfMember(placements: readonly PartnerPlacement[], member: string): string | undefined {
    return placements.find((p) => p.member === member && placementInForce(p))?.partner;
}

/** A member's record as the classification reads it (a pointer resolved to its record). */
export interface MemberRecord {
    status?: string;
    /** Its members (a group). */
    comprisedOf?: string[];
    /** The record is in a `-deleted` file: it counts as cancelled. */
    deleted?: boolean;
}

export type MemberLookup = (quest: string, id: string) => MemberRecord | undefined;

export type ReleaseMemberKind = 'walked' | 'partner' | 'foreign';

export interface ReleaseMember {
    /** `<quest>/<id>`. */
    ref: string;
    quest: string;
    id: string;
    kind: ReleaseMemberKind;
    /** The record's core status (`cancelled` for a deleted record, `missing` without one). */
    status: string;
    /** The group it is a direct member of (`<quest>/<id>`). */
    parent: string;
    /** How deep it is below the release todo (1: a direct member). */
    depth: number;
    /** A partner member: its partner and its placement's state. */
    partner?: string;
    placement?: PartnerPlacementState;
}

const DONE = new Set(['completed', 'cancelled']);

/** Whether a member counts as done for a phase: completed or cancelled (a deleted record counts as cancelled). */
export const memberDone = (m: Pick<ReleaseMember, 'status'>): boolean => DONE.has(m.status);

function qualify(member: string, quest: string): [string, string] {
    const slash = member.indexOf('/');
    return slash < 0 ? [quest, member] : [member.slice(0, slash), member.slice(slash + 1)];
}

function statusOf(r: MemberRecord | undefined): string {
    if (!r) { return 'missing'; }
    if (r.deleted) { return 'cancelled'; }
    return (r.status || 'not-started').trim().toLowerCase();
}

/**
 * Every member of release todo `quest`/`releaseTodo`, depth first: a walked group's members follow it; partner and
 * foreign members are not expanded (they are run elsewhere). A member met twice is listed once.
 */
export function classifyReleaseMembers(quest: string, releaseTodo: string, lookup: MemberLookup, placements: readonly PartnerPlacement[]): ReleaseMember[] {
    const out: ReleaseMember[] = [];
    const seen = new Set<string>([`${quest}/${releaseTodo}`]);
    const walk = (groupQuest: string, groupId: string, depth: number): void => {
        for (const m of lookup(groupQuest, groupId)?.comprisedOf ?? []) {
            const [q, id] = qualify(m, groupQuest);
            const ref = `${q}/${id}`;
            if (seen.has(ref)) { continue; }
            seen.add(ref);
            const record = lookup(q, id);
            const parent = `${groupQuest}/${groupId}`;
            if (q !== quest) {
                out.push({ ref, quest: q, id, kind: 'foreign', status: statusOf(record), parent, depth });
                continue;
            }
            const placement = placements.find((p) => p.member === id && placementInForce(p));
            if (placement) {
                out.push({ ref, quest: q, id, kind: 'partner', status: statusOf(record), parent, depth, partner: placement.partner, placement: placement.state });
                continue;
            }
            out.push({ ref, quest: q, id, kind: 'walked', status: statusOf(record), parent, depth });
            if (record?.comprisedOf?.length) { walk(q, id, depth + 1); }
        }
    };
    walk(quest, releaseTodo, 1);
    return out;
}

/** Whether `ref` is `ancestor` or below it, by the members' parents. */
export function isBelow(members: readonly ReleaseMember[], ref: string, ancestor: string): boolean {
    let current: string | undefined = ref;
    const seen = new Set<string>();
    while (current && !seen.has(current)) {
        if (current === ancestor) { return true; }
        seen.add(current);
        current = members.find((m) => m.ref === current)?.parent;
    }
    return false;
}

/** What a phase's members still wait for. */
export interface WaitingSummary {
    /** A member run elsewhere is not done: the phase waits. */
    holds: boolean;
    /** The display text (empty when it does not hold). */
    text: string;
}

/**
 * What `members` (one phase's) still wait for: it holds while a partner or foreign member is not done (with
 * `includeWalked`, an own walked member too, named by its quest). The text names each partner (`waiting for partner webwork: 1 of 2 placed members done`) and each other quest
 * (`waiting for quest tom_core: 0 of 1 members done`), joined by `; `.
 */
export function waitingSummary(members: readonly ReleaseMember[], includeWalked = false): WaitingSummary {
    const groups = new Map<string, { label: string; total: number; done: number }>();
    for (const m of members) {
        if (m.kind === 'walked' && !includeWalked) { continue; }
        const key = m.kind === 'partner' ? `partner ${m.partner}` : `quest ${m.quest}`;
        const g = groups.get(key) ?? { label: key, total: 0, done: 0 };
        g.total++;
        if (memberDone(m)) { g.done++; }
        groups.set(key, g);
    }
    const open = [...groups.values()].filter((g) => g.done < g.total);
    if (!open.length) { return { holds: false, text: '' }; }
    return {
        holds: true,
        text: open.map((g) => `waiting for ${g.label}: ${g.done} of ${g.total} ${g.label.startsWith('partner') ? 'placed members' : 'members'} done`).join('; '),
    };
}
