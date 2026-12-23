/**
 * Failures, stops and changes of a release todo (collab_execution 08_cex13). A release todo runs as its release phase
 * todos, each queued with a record `config/release-todo-run.<id>.yaml` (services/releaseTodoQueueService.ts): a
 * manual lane (services/releaseManualLane.ts) or one process item (§ 4.29 of the queue design). Here:
 *
 * - {@link releaseFailureOf} / {@link reportFailure}: a failed item of a release phase todo — the member it ran, and an
 *   event to the release's `release_master` (07_cex2's event items, routed by 02b_rcy6).
 * - {@link retryFailed}, {@link cancelFailedMember} (*Cancel group*: the member counted as finished — cancelled in its
 *   todo file; in a manual lane its Notify carries `data: {outcome: cancelled}`, in the process way the loop goes on
 *   past it), {@link abortReleaseTodo} (*Abort release todo*: the unsent items removed, a running item stopped after
 *   its current prompt, its leases given back with it, the release phase todos back to `group`, the records removed;
 *   completed work and branches stay, so does the release lease; another quest's groups are never touched — that
 *   quest's quest master is told; partner members placed for the release are offered for removal).
 * - {@link pauseReleaseTodo} / {@link resumeReleaseTodo}: the auto-send of the release todo's lanes (a running prompt
 *   finishes).
 * - {@link settleReleaseTodos}: a release phase todo whose members are all completed or cancelled (in every quest) is
 *   completed, and the release todo once all its release phase todos are.
 * - {@link reportHandChanges}: lanes and items changed by hand against their record, reported once each.
 * - {@link withdrawReleaseTodo}: a release withdrawn — aborted, its release todo and release phase todos cancelled,
 *   its placements ended (the pointers deleted) and the partners told.
 *
 * vscode-free: everything goes through {@link ReleaseControlPorts}.
 */

import {
    itemHandChanges, laneHandChanges, readReleaseTodoPlan, type HandChange, type LaneItem, type PlanLookup, type ReleaseTodoPlan,
} from '../utils/releaseTodoPlan';
import { placementInForce, type PartnerPlacement } from '../utils/releaseTodoMembers';
import { parseReleaseTodoRunRecord, withRecordFields, type ParsedRunRecord } from '../utils/releaseTodoQueue';

/** A queue item as the control reads it. */
export interface ControlItem {
    id: string;
    status: string;
    run?: string;
    process?: { id: string; todo: string };
    /** The turn of a sending item is running now. */
    turnRunning?: boolean;
}

export interface ReleaseControlPorts {
    lookup: PlanLookup;
    /** The release phase todos of `quest` that have a record, with its text. */
    records(quest: string): Array<{ phaseTodo: string; text: string }>;
    writeRecord(quest: string, phaseTodo: string, text: string): void;
    deleteRecord(quest: string, phaseTodo: string): void;
    items(): ControlItem[];
    /** Send a failed item again (its last stage); a never-sent one back to pending. */
    retry(id: string): Promise<{ ok: true } | { ok: false; reason: string }>;
    /** Mark an item done by hand (a cancelled member's walk). */
    markDone(id: string, answer: string): void;
    removeItem(id: string): void;
    /** Abort a process item (its process entry restored, its leases given back). */
    abortProcessItem(id: string): void;
    /** The process way's Cancel group: the running member ended, the item pending again. Answers the member's ref. */
    cancelProcessMember(id: string): { ok: true; member: string } | { ok: false; reason: string };
    /** Put a Notify item's data (a cancelled member's outcome). */
    setNotifyData(id: string, data: Record<string, unknown>): void;
    runAutoSend(run: string): boolean;
    /** Switch a lane's auto-send; `source` names who did it (the queue log and USER NOTIFICATIONS show it). */
    setRunAutoSend(run: string, on: boolean, source: string): void;
    /** Wait until item `id`'s running turn has ended (its current prompt finished). */
    turnEnded(id: string): Promise<void>;
    setTodoStatus(quest: string, id: string, status: string): void;
    /** An event to the release's coordinator (the release master), routed by the todo it is about. */
    sendEvent(quest: string, todo: string, text: string, data: Record<string, unknown>): void;
    /** A message to `quest`'s quest master. */
    messageQuestMaster(quest: string, text: string, data: Record<string, unknown>): void;
    /** End a partner placement (its pointer deleted when no other release needs it). */
    removePlacement(owner: string, releaseTodo: string, member: string, partner: string): Promise<{ ok: boolean; error?: string }>;
    /** Ask the user (no deadline); true: yes. */
    confirm(question: string, detail: string): Promise<boolean>;
    /** Take the release's agent groups down, their open exchanges ended with `reason` (tools/agentCollabLive.ts). */
    takeDownAgentGroups?(release: string, reason: string): void;
    now(): Date;
}

type Json = Record<string, unknown>;
const DONE = new Set(['completed', 'cancelled']);
const UNSENT = new Set(['staged', 'pending', 'error', 'retry', 'waiting', 'todo-blocked', 'decision-needed', 'interrupted']);

/** Where a queue item stands in a release: its release phase todo, its record, and the lane slot it fills. */
export interface ReleaseItemPlace {
    phaseTodo: string;
    record: ParsedRunRecord;
    /** The manual lane's slot key (`group:<ref>`, `notify:<name>`, …); undefined for the process item. */
    key?: string;
}

/** The release place of item `id` of `quest`, or undefined when it belongs to no recorded release phase todo. */
export function releasePlaceOf(ports: ReleaseControlPorts, quest: string, id: string): ReleaseItemPlace | undefined {
    for (const r of ports.records(quest)) {
        const record = parseReleaseTodoRunRecord(r.text);
        if (!record) { continue; }
        if (record.way === 'process' && record.item === id) { return { phaseTodo: r.phaseTodo, record }; }
        const slot = record.lane.find((s) => s.item === id);
        if (slot) { return { phaseTodo: r.phaseTodo, record, key: slot.key }; }
    }
    return undefined;
}

/** What a failed item of a release ran: its release phase todo and, in a manual lane, the member of its slot. */
export interface ReleaseFailure {
    phaseTodo: string;
    releaseTodo: string;
    release?: string;
    way: string;
    /** `<quest>/<id>` of the member its slot walks (manual way). */
    member?: string;
}

/** The failure of item `id`, or undefined when it is no item of a release. */
export function releaseFailureOf(ports: ReleaseControlPorts, quest: string, id: string): ReleaseFailure | undefined {
    const place = releasePlaceOf(ports, quest, id);
    if (!place) { return undefined; }
    const member = place.key && /^(group|todo):/.test(place.key) ? place.key.slice(place.key.indexOf(':') + 1) : undefined;
    return {
        phaseTodo: place.phaseTodo, releaseTodo: place.record.releaseTodo, way: place.record.way,
        ...(place.record.release ? { release: place.record.release } : {}), ...(member ? { member } : {}),
    };
}

/** A failed item: the release master is told (an event about the release phase todo). Answers the failure, or undefined. */
export function reportFailure(ports: ReleaseControlPorts, quest: string, id: string, error: string): ReleaseFailure | undefined {
    const failure = releaseFailureOf(ports, quest, id);
    if (!failure) { return undefined; }
    // A manual lane's Wait (`wait:<phase todo>#<k>`) goes to error when its timeout passes: named as what it is (09_cex2).
    const waitKey = releasePlaceOf(ports, quest, id)?.key;
    if (waitKey?.startsWith('wait:')) {
        const phase = Number(waitKey.slice(waitKey.lastIndexOf('#') + 1));
        ports.sendEvent(quest, failure.phaseTodo,
            `**Wait timed out** — the Wait before phase ${phase + 1} of release phase todo ${quest}/${failure.phaseTodo} (${failure.release ?? failure.releaseTodo}) ran into its timeout: the earlier phase's own work did not all report done (${error}). Nothing behind it is sent until the user chooses Retry, Cancel group or Abort release todo.`,
            { kind: 'wait-timeout', item: id, phaseTodo: failure.phaseTodo, releaseTodo: failure.releaseTodo, phase, error });
        return failure;
    }
    ports.sendEvent(quest, failure.phaseTodo,
        `**Release item failed** — ${failure.member ? `the walk of ${failure.member}` : `the process item ${id}`} of release phase todo ${quest}/${failure.phaseTodo} (${failure.release ?? failure.releaseTodo}) failed: ${error}. Nothing behind it is sent until the user chooses Retry, Cancel group or Abort release todo.`,
        { kind: 'release-item-failed', item: id, phaseTodo: failure.phaseTodo, releaseTodo: failure.releaseTodo, ...(failure.member ? { member: failure.member } : {}), error });
    return failure;
}

/** **Retry**: the failed item sent again. */
export async function retryFailed(ports: ReleaseControlPorts, quest: string, id: string): Promise<Json> {
    const failure = releaseFailureOf(ports, quest, id);
    if (!failure) { return { ok: false, code: 'notReleaseItem', error: `${id} is no item of a queued release phase todo.` }; }
    const r = await ports.retry(id);
    if (!r.ok) { return { ok: false, code: 'retryFailed', error: r.reason }; }
    const run = failure && ports.records(quest).map((x) => parseReleaseTodoRunRecord(x.text)).find((x) => x?.releaseTodo === failure.releaseTodo)?.run;
    if (run) { ports.setRunAutoSend(run, true, `release control: retry of ${id}`); }
    return { ok: true, action: 'retry', item: id };
}

/** The open todos of group `quest`/`id` (its `comprised_of`, this quest's), for a cancelled group. */
function openMembersOf(lookup: PlanLookup, quest: string, id: string): string[] {
    const r = lookup.record(quest, id);
    const refs = Array.isArray(r?.entry.comprised_of) ? (r!.entry.comprised_of as unknown[]).map(String) : [];
    return refs.filter((ref) => !ref.includes('/') && !DONE.has(String(lookup.record(quest, ref)?.entry.status ?? '')));
}

/** Set `quest`/`id` cancelled, and a group's open todos with it. */
function cancelMember(ports: ReleaseControlPorts, quest: string, id: string): void {
    for (const m of openMembersOf(ports.lookup, quest, id)) { ports.setTodoStatus(quest, m, 'cancelled'); }
    ports.setTodoStatus(quest, id, 'cancelled');
}

/** **Cancel group**: the failed member counted as finished. */
export async function cancelFailedMember(ports: ReleaseControlPorts, quest: string, id: string): Promise<Json> {
    const place = releasePlaceOf(ports, quest, id);
    if (!place) { return { ok: false, code: 'notReleaseItem', error: `${id} is no item of a queued release phase todo.` }; }
    const run = place.record.run;
    if (place.record.way === 'process') {
        const r = ports.cancelProcessMember(id);
        if (!r.ok) { return { ok: false, code: 'cancelRefused', error: r.reason }; }
        const [mq, mid] = r.member.includes('/') ? [r.member.slice(0, r.member.indexOf('/')), r.member.slice(r.member.indexOf('/') + 1)] : [quest, r.member];
        if (mq === quest) { cancelMember(ports, mq, mid); }
        ports.setRunAutoSend(run, true, `release control: cancel group of ${id}`);
        return { ok: true, action: 'cancel-group', member: r.member };
    }
    if (!place.key || !/^(group|todo):/.test(place.key)) { return { ok: false, code: 'notMemberItem', error: `${id} walks no member: only a failed group or todo walk is cancelled.` }; }
    const ref = place.key.slice(place.key.indexOf(':') + 1);
    const [mq, mid] = ref.includes('/') ? [ref.slice(0, ref.indexOf('/')), ref.slice(ref.indexOf('/') + 1)] : [quest, ref];
    cancelMember(ports, mq, mid);
    ports.markDone(id, `cancelled by the user: ${ref} counted as finished`);
    const notify = place.record.lane.find((s) => s.key === `notify:${mid}-${place.phaseTodo}`);
    if (notify) { ports.setNotifyData(notify.item, { outcome: 'cancelled' }); }
    ports.setRunAutoSend(run, true, `release control: cancel group of ${id}`);
    return { ok: true, action: 'cancel-group', member: ref };
}

/** The records of release todo `releaseTodo` of `quest`, parsed. */
function recordsOf(ports: ReleaseControlPorts, quest: string, releaseTodo: string): Array<{ phaseTodo: string; record: ParsedRunRecord; text: string }> {
    return ports.records(quest)
        .map((r) => ({ phaseTodo: r.phaseTodo, text: r.text, record: parseReleaseTodoRunRecord(r.text) }))
        .filter((r): r is { phaseTodo: string; text: string; record: ParsedRunRecord } => !!r.record && r.record.releaseTodo === releaseTodo);
}

/** **Pause**: the auto-send of the release todo's lanes off (a running prompt finishes). */
export function pauseReleaseTodo(ports: ReleaseControlPorts, quest: string, releaseTodo: string): Json {
    const runs = [...new Set(recordsOf(ports, quest, releaseTodo).map((r) => r.record.run))];
    if (!runs.length) { return { ok: false, code: 'notQueued', error: `No release phase todo of ${releaseTodo} is queued.` }; }
    for (const run of runs) { ports.setRunAutoSend(run, false, `release control: pause of release todo ${quest}/${releaseTodo}`); }
    return { ok: true, action: 'pause', runs };
}

/** **Resume**: the auto-send of the release todo's lanes on. */
export function resumeReleaseTodo(ports: ReleaseControlPorts, quest: string, releaseTodo: string): Json {
    const runs = [...new Set(recordsOf(ports, quest, releaseTodo).map((r) => r.record.run))];
    if (!runs.length) { return { ok: false, code: 'notQueued', error: `No release phase todo of ${releaseTodo} is queued.` }; }
    for (const run of runs) { ports.setRunAutoSend(run, true, `release control: resume of release todo ${quest}/${releaseTodo}`); }
    return { ok: true, action: 'resume', runs };
}

/** The items of a record: the process item, or the lane's slots. */
function recordItems(record: ParsedRunRecord): string[] {
    return record.way === 'process' ? (record.item ? [record.item] : []) : record.lane.map((s) => s.item);
}

export interface AbortOptions {
    /** End the partner placements without asking (a withdrawn release). */
    removePartners?: boolean;
    /** Why, for the messages. */
    reason?: string;
}

/**
 * **Abort release todo**: every queued release phase todo of `releaseTodo` stopped — the unsent items removed, a
 * running item stopped after its current prompt — set back to `group`, its record removed. Another quest's groups are
 * never touched: its quest master is told. Partner members placed for the release are offered for removal.
 */
export async function abortReleaseTodo(ports: ReleaseControlPorts, quest: string, releaseTodo: string, opts: AbortOptions = {}): Promise<Json> {
    const records = recordsOf(ports, quest, releaseTodo);
    const plan = readReleaseTodoPlan(quest, releaseTodo, ports.lookup);
    const removed: string[] = [];
    const aborted: string[] = [];
    for (const { phaseTodo, record } of records) {
        const was = ports.runAutoSend(record.run);
        ports.setRunAutoSend(record.run, false, `release control: abort of release todo ${quest}/${releaseTodo}`);
        const ids = new Set(recordItems(record));
        for (const item of ports.items().filter((i) => ids.has(i.id))) {
            if (item.status === 'sent') { continue; }
            if (item.turnRunning) { await ports.turnEnded(item.id); }
            if (item.process) { ports.abortProcessItem(item.id); aborted.push(item.id); continue; }
            if (UNSENT.has(item.status) || item.status === 'sending') { ports.removeItem(item.id); removed.push(item.id); }
        }
        ports.setTodoStatus(quest, phaseTodo, 'group');
        ports.deleteRecord(quest, phaseTodo);
        if (was) { ports.setRunAutoSend(record.run, true, `release control: abort of release todo ${quest}/${releaseTodo} done`); }
    }
    // Another quest's groups: never touched, their quest masters told.
    const told: string[] = [];
    const foreign = plan.phaseTodos.flatMap((pt) => pt.members).filter((m) => m.where === 'foreign');
    for (const q of [...new Set(foreign.map((m) => m.quest))]) {
        const groups = foreign.filter((m) => m.quest === q).map((m) => m.id);
        ports.messageQuestMaster(q,
            `**Release todo aborted** — ${quest}/${releaseTodo} (${plan.release ?? 'release'}) was aborted${opts.reason ? ` (${opts.reason})` : ''}. It no longer waits for your group${groups.length > 1 ? 's' : ''} ${groups.join(', ')}; nothing of yours was changed. A later queuing will wait for ${groups.length > 1 ? 'them' : 'it'} again.`,
            { kind: 'release-todo-aborted', owner: quest, releaseTodo, ...(plan.release ? { release: plan.release } : {}), groups });
        told.push(q);
    }
    // Partner members placed for this release: offered for removal (always ended for a withdrawn release).
    const placements = ports.lookup.placements(quest).filter((p: PartnerPlacement) => p.release === plan.release && p.releaseTodo === releaseTodo && placementInForce(p));
    const partnersRemoved: string[] = [];
    for (const p of placements) {
        const remove = opts.removePartners === true
            || await ports.confirm(`Remove the partner member ${p.member} from ${p.partner}?`, `The release todo ${releaseTodo} was aborted. The pointer ${p.partner}/${p.member} is deleted and ${p.partner}'s quest master is told the request is withdrawn; ${p.member} stays in ${quest}.`);
        if (!remove) { continue; }
        const r = await ports.removePlacement(quest, releaseTodo, p.member, p.partner);
        if (!r.ok) { continue; }
        ports.messageQuestMaster(p.partner,
            `**Partner request withdrawn** — the release todo ${quest}/${releaseTodo} (${plan.release ?? 'release'}) was ${opts.reason ?? 'aborted'}: the member ${p.member} is no longer needed here; its pointer was deleted.`,
            { kind: 'partner-request-withdrawn', owner: quest, releaseTodo, member: p.member, ...(plan.release ? { release: plan.release } : {}) });
        partnersRemoved.push(`${p.partner}/${p.member}`);
    }
    if (!records.length && !told.length && !partnersRemoved.length) {
        return { ok: false, code: 'notQueued', error: `No release phase todo of ${releaseTodo} is queued.` };
    }
    return { ok: true, action: 'abort', releaseTodo, phaseTodos: records.map((r) => r.phaseTodo), removed, aborted, questsTold: told, partnersRemoved };
}

/**
 * Whether every member of `pt` is completed or cancelled (a deleted record counts as cancelled), in every quest; an
 * empty group of the owning quest has nothing to do and counts as done, as the queuing counts it.
 */
function allMembersDone(pt: ReleaseTodoPlan['phaseTodos'][number]): boolean {
    return pt.members.length > 0 && pt.members.every((m) => DONE.has(m.status) || m.status === 'missing' || (m.where === 'walked' && m.empty === true));
}

/**
 * The release todos of `quest` that are done: a release phase todo whose members are all completed or cancelled is
 * completed, then the release todo whose release phase todos all are. Answers what was completed.
 */
export function settleReleaseTodos(ports: ReleaseControlPorts, quest: string): string[] {
    const completed: string[] = [];
    for (const rel of ports.lookup.liveRecords(quest).filter((r) => r.entry.group_kind === 'release' && !DONE.has(String(r.entry.status)))) {
        const plan = readReleaseTodoPlan(quest, rel.id, ports.lookup);
        if (!plan.phaseTodos.length) { continue; }
        for (const pt of plan.phaseTodos) {
            if (!DONE.has(pt.status) && allMembersDone(pt)) {
                ports.setTodoStatus(quest, pt.id, 'completed');
                completed.push(pt.id);
                pt.status = 'completed';
            }
        }
        if (plan.phaseTodos.every((pt) => DONE.has(pt.status))) {
            ports.setTodoStatus(quest, rel.id, 'completed');
            completed.push(rel.id);
        }
    }
    return completed;
}

/** One hand change: a slot removed, added or moved in the lane, the process item replaced, a member completed by hand. */
export interface ReleaseHandChange {
    kind: HandChange['kind'] | 'completed';
    key: string;
}

/**
 * The record's lane against the queue now. A slot missing from the queue is a hand change only when it cannot have
 * been sent and cleared: the lane runs in order, so a slot with an earlier slot still unsent was removed by hand, and so
 * was a walk whose member is not done (a walk ends when its member is done, a cancelled one counts as done). The
 * slots still queued in another order are moved; a member completed while its walk still waits is completed by hand.
 * Items added to the run are not counted (the run may hold other work).
 */
function laneChanges(ports: ReleaseControlPorts, quest: string, record: ParsedRunRecord, items: readonly ControlItem[]): ReleaseHandChange[] {
    const order = items.map((i) => i.id);
    const statusOf = (id: string): string | undefined => items.find((i) => i.id === id)?.status;
    const memberDone = (key: string): boolean => {
        const ref = key.slice(key.indexOf(':') + 1);
        const [mq, mid] = ref.includes('/') ? [ref.slice(0, ref.indexOf('/')), ref.slice(ref.indexOf('/') + 1)] : [quest, ref];
        return DONE.has(String(ports.lookup.record(mq, mid)?.entry.status ?? ''));
    };
    const isWalk = (key: string): boolean => /^(group|todo):/.test(key);
    const out: ReleaseHandChange[] = [];
    record.lane.forEach((slot, index) => {
        if (order.includes(slot.item)) { return; }
        const earlierWaits = record.lane.slice(0, index).some((s) => { const st = statusOf(s.item); return st !== undefined && st !== 'sent'; });
        if (earlierWaits || (isWalk(slot.key) && !memberDone(slot.key))) { out.push({ kind: 'removed', key: slot.key }); }
    });
    const present = record.lane.filter((s) => order.includes(s.item));
    const asLane = (keys: readonly string[]): LaneItem[] => keys.map((name) => ({ kind: 'notify', name }));
    const queued = [...present].sort((a, b) => order.indexOf(a.item) - order.indexOf(b.item)).map((s) => `notify:${s.key}`);
    for (const c of laneHandChanges(asLane(present.map((s) => s.key)), queued)) { out.push({ kind: c.kind, key: c.key.replace(/^notify:/, '') }); }
    for (const slot of present.filter((s) => isWalk(s.key))) {
        const status = statusOf(slot.item);
        if ((status === 'pending' || status === 'staged') && memberDone(slot.key)) { out.push({ kind: 'completed', key: slot.key }); }
    }
    return out;
}

/**
 * Hand changes of `quest`'s queued release phase todos: a lane's items removed or reordered by hand, a member completed
 * by hand while its walk still waits, the process item gone or another item running the release phase todo; each
 * reported once to the release master. Answers what was reported.
 */
export function reportHandChanges(ports: ReleaseControlPorts, quest: string): Array<{ phaseTodo: string; changes: ReleaseHandChange[] }> {
    const items = ports.items();
    const reported: Array<{ phaseTodo: string; changes: ReleaseHandChange[] }> = [];
    for (const r of ports.records(quest)) {
        const record = parseReleaseTodoRunRecord(r.text);
        if (!record) { continue; }
        const changes: ReleaseHandChange[] = record.way === 'manual'
            ? laneChanges(ports, quest, record, items)
            : itemHandChanges(record.item, [...new Set([
                ...(record.item && items.some((i) => i.id === record.item) ? [record.item] : []),
                ...items.filter((i) => i.process && i.status !== 'sent' && (i.process.todo === r.phaseTodo || i.process.todo === `${quest}/${r.phaseTodo}`)).map((i) => i.id),
            ])]);
        const fresh = changes.filter((c) => !record.handChangesReported.includes(`${c.kind}:${c.key}`));
        if (!fresh.length) { continue; }
        ports.sendEvent(quest, r.phaseTodo,
            `**Hand change** — the ${record.way === 'manual' ? 'lane' : 'process item'} of release phase todo ${quest}/${r.phaseTodo} was changed by hand: ${fresh.map((c) => `${c.kind} ${c.key}`).join('; ')}.`,
            { kind: 'release-hand-change', phaseTodo: r.phaseTodo, releaseTodo: record.releaseTodo, changes: fresh });
        ports.writeRecord(quest, r.phaseTodo, withRecordFields(r.text, { hand_changes_reported: [...record.handChangesReported, ...fresh.map((c) => `${c.kind}:${c.key}`)] })); // eslint-disable-line @typescript-eslint/naming-convention
        reported.push({ phaseTodo: r.phaseTodo, changes: fresh });
    }
    return reported;
}

/**
 * A release withdrawn: its release todo of `quest` aborted (the placements ended and the partners told), then the
 * release todo and its open release phase todos cancelled, and the release's agent groups taken down (their open
 * exchanges end with "release withdrawn").
 */
export async function withdrawReleaseTodo(ports: ReleaseControlPorts, quest: string, releaseTodo: string): Promise<Json> {
    const abort = await abortReleaseTodo(ports, quest, releaseTodo, { removePartners: true, reason: 'withdrawn' });
    const plan = readReleaseTodoPlan(quest, releaseTodo, ports.lookup);
    const cancelled: string[] = [];
    for (const pt of plan.phaseTodos) {
        if (!DONE.has(pt.status)) { ports.setTodoStatus(quest, pt.id, 'cancelled'); cancelled.push(pt.id); }
    }
    ports.setTodoStatus(quest, releaseTodo, 'cancelled');
    const release = ports.lookup.record(quest, releaseTodo)?.entry.release;
    if (typeof release === 'string' && release) { ports.takeDownAgentGroups?.(release, 'release withdrawn'); }
    return { ok: true, action: 'withdraw', releaseTodo, cancelled: [...cancelled, releaseTodo], ...(abort.ok ? { abort } : {}) };
}
