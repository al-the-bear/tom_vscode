/* eslint-disable @typescript-eslint/naming-convention -- the todo schema's YAML keys (snake_case) */
/**
 * Partner members (release_cycles 02b_rcy7; the rules: utils/releaseTodoMembers.ts): a group or todo of the owning
 * quest that a todo-based partner quest runs in its own lane through a pointer, never copied.
 *
 * - {@link placePartnerMember} (the owner's side): checks the member is in the release todo, the partner exists and
 *   does not run `tom_specs` with releases; writes the pointer `{id: <member>, ref: <owner>/<member>}` into the
 *   partner's todo file (one pointer for every release that needs it), records the placement and sends the request to
 *   the partner's quest master; sets up the release's partner agent group `<product>@<version>/<partner>` (its parent
 *   the release group, supervised by the partner's `quest-master` run). `remove` ends the placement, deletes the pointer
 *   once no placement needs it and takes the partner group down once the partner has no placement left in the release.
 * - {@link acceptPartnerMember} (the partner's side, its quest master): `queue` puts a TODO or GROUP item of the
 *   pointer into a run of the partner quest (and enters this window's quest master in the partner group of each
 *   release); `hold` keeps it out and asks the user. Either is written as a dated note
 *   on the record and sent to the owner's release as an event.
 * - {@link partnerPointerRemoved}: the partner deleted the pointer — the placement shows `pointer-removed` (the owner
 *   still does not walk the member) and the owner's release is told.
 *
 * vscode-free: everything goes through {@link PartnerMemberPorts}.
 */

import type { EventDelivery } from './agentMessageDelivery';
import {
    classifyReleaseMembers, isBelow, placementInForce, type MemberLookup, type PartnerPlacement, type PartnerPlacementState,
} from '../utils/releaseTodoMembers';

/** A todo record resolved through its pointer. */
export interface PartnerRecord {
    quest: string;
    id: string;
    entry: Record<string, unknown>;
    /** The record is in a `-deleted` file. */
    deleted?: boolean;
}

export interface PartnerMemberPorts {
    /** The live entry `quest`/`id` as written (a pointer not resolved). */
    entry(quest: string, id: string): Record<string, unknown> | undefined;
    /** `quest`/`id` resolved to its record (live, archived or deleted). */
    record(quest: string, id: string): PartnerRecord | undefined;
    questExists(quest: string): boolean;
    /** The product of `quest` that runs `tom_specs` with releases, with its candidates group; undefined: none. */
    tomSpecsProduct(quest: string): { product: string; candidates?: string } | undefined;
    /** Write the pointer `{id, ref}` into `quest`'s todo file, through the todo writers' lock. */
    createPointer(quest: string, id: string, ref: string): void;
    /** Delete `quest`/`id` as the delete tool does (to the `-deleted` sibling). */
    deletePointer(quest: string, id: string): { ok: true } | { ok: false; error: string };
    readPlacements(quest: string): PartnerPlacement[];
    writePlacements(quest: string, placements: readonly PartnerPlacement[]): void;
    /** The request: a message item for `partner`'s `quest-master` run (its inbox when no window of it is open here). */
    sendRequest(partner: string, text: string, data: Record<string, unknown>, release: string): Promise<EventDelivery>;
    /** An event about `owner`/`member` to its release's release master (utils/releaseEventRouting.ts). */
    sendOwnerEvent(owner: string, member: string, text: string, data: Record<string, unknown>): void;
    /** Add a line to the notes of `quest`/`id`. */
    appendNote(quest: string, id: string, line: string): void;
    /** Queue a TODO or GROUP item of `id` in `run` of `quest` (this window's queue); answers its id. */
    queueItem(quest: string, run: string, id: string, kind: 'todo' | 'group', position?: number): Promise<{ ok: true; itemId: string } | { ok: false; error: string }>;
    /** A USER NOTIFICATIONS entry. */
    notifyUser(title: string, text: string): void;
    /** Set up (`set`) or take down (`remove`) the partner agent group of `release` (tools/agentCollabLive.ts). */
    partnerGroup?(op: 'set' | 'remove', release: string, owner: string, partner: string): void;
    now(): Date;
}

export type PartnerRefusal = { ok: false; code: string; error: string };

const refuse = (code: string, error: string): PartnerRefusal => ({ ok: false, code, error });
const str = (v: unknown): string | undefined => (typeof v === 'string' && v.trim() ? v.trim() : undefined);
const isGroupEntry = (e: Record<string, unknown>): boolean => e.status === 'group' || (Array.isArray(e.comprised_of) && e.comprised_of.length > 0);
const dateOf = (d: Date): string => d.toISOString().slice(0, 10);

function memberLookup(ports: PartnerMemberPorts): MemberLookup {
    return (quest, id) => {
        const r = ports.record(quest, id);
        if (!r) { return undefined; }
        return {
            status: str(r.entry.status),
            ...(Array.isArray(r.entry.comprised_of) ? { comprisedOf: (r.entry.comprised_of as unknown[]).map(String) } : {}),
            ...(r.deleted ? { deleted: true } : {}),
        };
    };
}

export interface PlaceInput {
    /** The owning quest (the window's). */
    owner: string;
    releaseTodo: string;
    member: string;
    partnerQuest: string;
    note?: string;
    remove?: boolean;
}

export type PlaceResult =
    | { ok: true; action: 'placed'; pointer: string; pointerCreated: boolean; placement: PartnerPlacement; delivered: EventDelivery }
    | { ok: true; action: 'removed'; pointer: string; pointerDeleted: boolean; placement: PartnerPlacement }
    | PartnerRefusal;

/** The request's text for the partner's quest master. */
export function partnerRequestText(o: { owner: string; partner: string; release: string; releaseTodo: string; member: string; title?: string; phase?: string; neededBy: string[]; note?: string; group: boolean }): string {
    return [
        `**Partner member** — a release of quest ${o.owner} waits to be integrated: release ${o.release} (release todo \`${o.owner}/${o.releaseTodo}\`) needs the ${o.group ? 'group' : 'todo'} \`${o.member}\`${o.title ? ` (${o.title})` : ''} run in quest ${o.partner}.`,
        '',
        `- It is in your todo file as the pointer \`${o.member}\` → \`${o.owner}/${o.member}\`: its status, notes and processes are written to ${o.owner}'s file.`,
        ...(o.phase ? [`- Its phase in the release: ${o.phase}.`] : []),
        `- Needed by: ${o.neededBy.length ? o.neededBy.join('; ') : 'no date given'}.`,
        ...(o.note ? [`- From ${o.owner}: ${o.note}`] : []),
        '',
        `Answer with \`tomAi_acceptPartnerMember {pointer: "${o.member}", action: "queue", run}\` to run it in one of your runs, or \`action: "hold"\` to keep it out until the user decides. ${o.owner}'s release master is told either way.`,
    ].join('\n');
}

/** Place `member` of release todo `releaseTodo` in `partnerQuest` (or end the placement with `remove`). */
export async function placePartnerMember(ports: PartnerMemberPorts, input: PlaceInput): Promise<PlaceResult> {
    const { owner, releaseTodo, member, partnerQuest: partner } = input;
    const rel = ports.record(owner, releaseTodo);
    const release = rel?.entry.group_kind === 'release' ? str(rel.entry.release) : undefined;
    if (!rel || rel.quest !== owner || !release) { return refuse('notReleaseTodo', `${owner}/${releaseTodo} is no release todo of quest ${owner}.`); }
    const placements = ports.readPlacements(owner);
    const pointer = `${partner}/${member}`;
    const ref = `${owner}/${member}`;
    if (input.remove) {
        const p = placements.find((x) => x.member === member && x.partner === partner && x.release === release && placementInForce(x));
        if (!p) { return refuse('noPlacement', `${member} is not placed in ${partner} for ${release}.`); }
        p.state = 'ended';
        p.updatedAt = ports.now().toISOString();
        ports.writePlacements(owner, placements);
        // The pointer goes once no release needs it any more.
        const stillNeeded = placements.some((x) => x.member === member && x.partner === partner && placementInForce(x));
        // The partner group goes once the partner has no placement left in this release.
        if (!placements.some((x) => x.partner === partner && x.release === release && placementInForce(x))) { ports.partnerGroup?.('remove', release, owner, partner); }
        let pointerDeleted = false;
        if (!stillNeeded && ports.entry(partner, member)?.ref === ref) {
            const del = ports.deletePointer(partner, member);
            if (!del.ok) { return refuse('deleteFailed', `The placement is ended, the pointer ${pointer} was not deleted: ${del.error}`); }
            pointerDeleted = true;
        }
        return { ok: true, action: 'removed', pointer, pointerDeleted, placement: p };
    }
    if (partner === owner) { return refuse('sameQuest', `${partner} is the owning quest: its own members are walked by it.`); }
    if (!ports.questExists(partner)) { return refuse('unknownQuest', `There is no quest ${partner}.`); }
    const tomSpecs = ports.tomSpecsProduct(partner);
    if (tomSpecs) {
        return refuse('tomSpecsPartner',
            `Quest ${partner} runs tom_specs with releases (product ${tomSpecs.product}): it takes the work as a change item, not as a placed member — `
            + `put it into its candidates group ${tomSpecs.candidates ? `\`${partner}/${tomSpecs.candidates}\`` : `of product ${tomSpecs.product}`} through the release planning tools.`);
    }
    const members = classifyReleaseMembers(owner, releaseTodo, memberLookup(ports), placements.filter((p) => p.release !== release || p.member !== member));
    const own = members.find((m) => m.ref === ref);
    if (!own) { return refuse('notInRelease', `${member} is no group or todo of quest ${owner} inside the release todo ${releaseTodo}.`); }
    // A placement whose pointer the partner removed is placed again: the pointer written anew, the request sent again.
    const again = placements.find((p) => p.member === member && p.partner === partner && p.release === release && p.state === 'pointer-removed');
    if (!again && placements.some((p) => p.member === member && p.partner === partner && p.release === release && placementInForce(p))) {
        return refuse('alreadyPlaced', `${member} is placed in ${partner} for ${release} already: the pointer ${pointer} is there.`);
    }
    const existing = ports.entry(partner, member);
    if (existing && existing.ref !== ref) {
        return refuse('idTaken', `Quest ${partner} has a todo ${member} of its own${existing.ref ? ` (a pointer to ${String(existing.ref)})` : ''}: the pointer needs the member's id.`);
    }
    if (!existing) { ports.createPointer(partner, member, ref); }
    const placement: PartnerPlacement = { member, partner, release, releaseTodo, placedAt: ports.now().toISOString(), state: 'placed', ...(input.note?.trim() ? { note: input.note.trim() } : {}) };
    ports.writePlacements(owner, [...placements.filter((p) => p !== again), placement]);
    ports.partnerGroup?.('set', release, owner, partner);
    // The request: the release, its todo, the member, its phase and the needed-by dates.
    const record = ports.record(owner, member)?.entry ?? {};
    const phase = members.find((m) => m.depth === 1 && m.ref !== ref && isBelow(members, ref, m.ref));
    const phaseEntry = phase ? ports.record(phase.quest, phase.id)?.entry : undefined;
    const neededBy = [
        str(record.due) ? `the member: ${String(record.due)}` : undefined,
        phase && str(phaseEntry?.due) ? `its phase ${phase.id}: ${String(phaseEntry!.due)}` : undefined,
        str(rel.entry.due) ? `the release: ${String(rel.entry.due)}` : undefined,
    ].filter((x): x is string => !!x);
    const text = partnerRequestText({
        owner, partner, release, releaseTodo, member, title: str(record.title), group: isGroupEntry(record), neededBy,
        ...(phase ? { phase: `${phase.id}${str(phaseEntry?.title) ? ` (${String(phaseEntry!.title)})` : ''}` } : {}),
        ...(placement.note ? { note: placement.note } : {}),
    });
    const delivered = await ports.sendRequest(partner, text, {
        kind: 'partner-request', owner, release, releaseTodo, member, pointer, ...(phase ? { phase: phase.id } : {}), neededBy,
    }, release);
    return { ok: true, action: 'placed', pointer, pointerCreated: !existing, placement, delivered };
}

export interface AcceptInput {
    /** The partner quest (the window's). */
    partner: string;
    pointer: string;
    action: 'queue' | 'hold';
    run?: string;
    position?: number;
    note?: string;
}

export type AcceptResult =
    | { ok: true; action: 'queue' | 'hold'; record: string; releases: string[]; itemId?: string; run?: string }
    | PartnerRefusal;

/** Set the state of `placements` for `member` in `partner` (in force) to `state`; answers the releases changed. */
function setPlacementState(ports: PartnerMemberPorts, owner: string, member: string, partner: string, state: PartnerPlacementState, only?: (p: PartnerPlacement) => boolean): string[] {
    const placements = ports.readPlacements(owner);
    const changed: string[] = [];
    for (const p of placements) {
        if (p.member !== member || p.partner !== partner || !placementInForce(p) || (only && !only(p))) { continue; }
        p.state = state;
        p.updatedAt = ports.now().toISOString();
        changed.push(p.release);
    }
    if (changed.length) { ports.writePlacements(owner, placements); }
    return changed;
}

/** The partner's quest master answers a placement: `queue` it in a run, or `hold` it for the user. */
export async function acceptPartnerMember(ports: PartnerMemberPorts, input: AcceptInput): Promise<AcceptResult> {
    const { partner, pointer } = input;
    const entry = ports.entry(partner, pointer);
    const ref = str(entry?.ref);
    if (!entry || !ref) { return refuse('notAPointer', `${partner}/${pointer} is no pointer of quest ${partner}.`); }
    const slash = ref.indexOf('/');
    const [owner, member] = slash < 0 ? [partner, ref] : [ref.slice(0, slash), ref.slice(slash + 1)];
    const releases = ports.readPlacements(owner).filter((p) => p.member === member && p.partner === partner && placementInForce(p)).map((p) => p.release);
    if (!releases.length) { return refuse('noPlacement', `${owner} has no placement of ${member} in ${partner}: there is nothing to answer.`); }
    const record = ports.record(owner, member);
    if (!record) { return refuse('recordMissing', `The record ${ref} does not exist.`); }
    const date = dateOf(ports.now());
    const extra = input.note?.trim() ? `: ${input.note.trim()}` : '';
    let itemId: string | undefined;
    let run: string | undefined;
    if (input.action === 'queue') {
        run = input.run?.trim() || 'default';
        const q = await ports.queueItem(partner, run, pointer, isGroupEntry(record.entry) ? 'group' : 'todo', input.position);
        if (!q.ok) { return refuse('queueFailed', `Nothing was queued: ${q.error}`); }
        itemId = q.itemId;
        for (const release of releases) { ports.partnerGroup?.('set', release, owner, partner); }
    } else {
        ports.notifyUser(`Partner member ${ref} held`, `Quest ${partner} holds ${ref} (release ${releases.join(', ')} of quest ${owner}) out of its queue until you decide${extra}. Queue it with tomAi_acceptPartnerMember {pointer: "${pointer}", action: "queue", run} in quest ${partner}, or tell ${owner} to remove the placement.`);
    }
    setPlacementState(ports, owner, member, partner, input.action === 'queue' ? 'queued' : 'held');
    const line = input.action === 'queue'
        ? `${date}: partner ${partner} queued it in its run ${run} (item ${itemId})${extra}`
        : `${date}: partner ${partner} holds it for the user to decide${extra}`;
    ports.appendNote(owner, member, line);
    ports.sendOwnerEvent(owner, member, `**Partner member ${input.action === 'queue' ? 'queued' : 'held'}** — ${line.slice(12)} (\`${ref}\`, release ${releases.join(', ')}).`, {
        kind: 'partner-answer', action: input.action, partner, member: ref, releases, ...(run ? { run } : {}), ...(itemId ? { itemId } : {}),
    });
    return { ok: true, action: input.action, record: ref, releases, ...(itemId ? { itemId, run } : {}) };
}

/**
 * The partner deleted pointer `partner`/`id` (to `ref`, the owner's record): its placements in force show
 * `pointer-removed` and the owner's release is told. Placements the owner ended are left alone. Answers the releases.
 */
export function partnerPointerRemoved(ports: PartnerMemberPorts, partner: string, id: string, ref: string): string[] {
    const slash = ref.indexOf('/');
    if (slash < 0) { return []; }
    const owner = ref.slice(0, slash);
    const member = ref.slice(slash + 1);
    if (member !== id) { return []; }
    const releases = setPlacementState(ports, owner, member, partner, 'pointer-removed', (p) => p.state !== 'pointer-removed');
    if (releases.length) {
        ports.sendOwnerEvent(owner, member, `**Partner pointer removed** — quest ${partner} deleted its pointer \`${id}\` to \`${ref}\` (release ${releases.join(', ')}). The member is still not walked by ${owner}: place it again, or end the placement (tomAi_placePartnerMember with \`remove: true\`) to walk it here.`, {
            kind: 'partner-pointer-removed', partner, member: ref, releases,
        });
    }
    return releases;
}
