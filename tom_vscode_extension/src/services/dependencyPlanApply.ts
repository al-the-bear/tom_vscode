/* eslint-disable @typescript-eslint/naming-convention -- the todo schema's YAML keys (snake_case) and the plan's keys */
/**
 * Applying a dependency update plan (release_cycles 09a_rcy1): what `tomspecs :spec-dep-update` plans on the todo
 * side (format `dependency-update-plan` 1.0, the schema bundled with tom_specs_clitool) written through the todo
 * writers, which know ids, locks and events. Todos are always created in the owning product's quest and placed as
 * reference todos in the target quests (DP).
 *
 * - **`create`:** each todo gets an id `<stem>_<n>_<date code>-<entry>-<role>` (the plan's stem per release, the next
 *   free number of that stem in the owner's quest, the date code of tomAi_generateIdPrefix), its `source`, `body`,
 *   `due`, reminders, `user_action`, `on_event` and its processes (each at its flow's start status; the candidate flow
 *   is left to the placement, which writes it). A group (`status: group`) is written after its members, with
 *   `comprised_of` and its `phases` (each its members' ids); a member of a group filed earlier (`<quest>/<id>`) is
 *   added to it. An `optional` todo (the external product's request) is created only when
 *   {@link DependencyApplyPorts.confirmOptional} says so. Once the release's release todo exists, a new group joins it
 *   ({@link DependencyApplyPorts.joinReleaseTodo}); until then it stands alone and the answer says so.
 * - **`place`:** `candidatesGroup` — a reference todo to the candidate in the provider product's candidates group,
 *   through the candidates write path (`addRequestPointer`: candidate flow `proposed`, category A, the tracking flow
 *   `filed`); `questMaster` — the group as a partner member (02b_rcy7 `placePartnerMember`) when it is in the release
 *   todo, else the pointer written into the partner's todo file and the request sent to its quest master.
 * - **`update`:** the owner's tracking flow status and the `source` of an entry that moved here (or of a member the
 *   update placed under its entry); nothing else. A tracking status is always one the tracking flow has
 *   (`_ai/processes/tracking/tracking.flow.yaml`): an entry state an older plan names is mapped
 *   ({@link trackingStatusOf}), anything else is not written and the outcome says so.
 * - **`messages`:** a withdrawn entry's word to the provider's quest master.
 *
 * Every entry is applied all or nothing: when a write of an entry fails, the todos created for it are deleted
 * recoverably and a group it changed is put back; the entry is reported with the reason and the others go on. The
 * created todos come back as the applied record (`dependency-update-applied`) for `--applied`.
 *
 * vscode-free: everything goes through {@link DependencyApplyPorts}.
 */

import { addRequestPointer, type CandidatePorts } from './releaseCandidates';
import { placePartnerMember, type PartnerMemberPorts } from './partnerMembers';
import type { TodoProcessEntry } from '../utils/todoReleaseModel';

// ---------------------------------------------------------------------------
// The plan (dependency-update-plan 1.0), as far as the extension applies it
// ---------------------------------------------------------------------------

export type DepCreateRole = 'candidate' | 'group' | 'change' | 'pullRequest' | 'recheck' | 'negotiation' | 'watch' | 'request';

export interface DepPlanCreate {
    key: string;
    entry: string;
    role: DepCreateRole;
    quest: string;
    file: string;
    stem: string;
    title: string;
    description?: string;
    body?: string;
    body_type?: string;
    source: string;
    category?: 'A';
    user_action?: true;
    due?: string;
    remind?: Record<string, unknown>;
    reminders?: Array<Record<string, unknown>>;
    /** The group it is a member of: a key of this plan, or a filed group `<quest>/<id>`. */
    group?: string;
    optional?: true;
    primary?: true;
    status?: 'group';
    members?: string[];
    phases?: Array<{ moment: string; position: string | null; members: string[] }>;
    processes: Array<{ process: string; owner?: string }>;
    on_event: Array<{ when: string; action: string }>;
}

export interface DepPlanUpdate {
    entry: string;
    /** `<quest>/<id>`. */
    todo: string;
    quest: string;
    file: string;
    fields: { processes?: Array<{ process: string; owner: string; status: string }>; source?: string };
}

export interface DepPlanPlace {
    entry: string;
    kind: 'candidatesGroup' | 'questMaster';
    /** The key of the created todo it refers to. */
    target: string;
    quest: string | null;
    file: string | null;
    provider: string | null;
    detail: string;
}

export interface DepPlanMessage { entry: string; to: 'questMaster'; quest: string; text: string }

export interface DepPlan {
    format: 'dependency-update-plan';
    formatVersion: string;
    release: string;
    prm: string;
    ownerQuest: string;
    idStem: string;
    create: DepPlanCreate[];
    update: DepPlanUpdate[];
    place: DepPlanPlace[];
    proposals: Array<Record<string, unknown>>;
    messages: DepPlanMessage[];
    derived: Record<string, unknown>;
    prmWrites: Array<Record<string, unknown>>;
    check: { outcome: string; findings: Array<Record<string, unknown>> };
}

/** The applied record `tomspecs :spec-dep-update --applied` reads. */
export interface DepApplied {
    format: 'dependency-update-applied';
    formatVersion: '1.0';
    created: Array<{ key: string; entry: string; todo: string; flow?: string; flowStatus?: string; status?: string }>;
}

/** Why a value is no plan of the version this applies, or undefined. */
export function depPlanProblem(value: unknown): string | undefined {
    const p = value as Partial<DepPlan> | undefined;
    if (!p || typeof p !== 'object') { return 'the plan is no JSON object'; }
    if (p.format !== 'dependency-update-plan') { return `the plan's format is ${JSON.stringify(p.format)}, not dependency-update-plan`; }
    if (typeof p.formatVersion !== 'string' || !p.formatVersion.startsWith('1.')) { return `the plan's version ${JSON.stringify(p.formatVersion)} is not 1.x`; }
    for (const k of ['create', 'update', 'place', 'messages'] as const) {
        if (!Array.isArray(p[k])) { return `the plan has no \`${k}\` list`; }
    }
    if (typeof p.ownerQuest !== 'string' || typeof p.idStem !== 'string' || typeof p.release !== 'string') { return 'the plan names no owner quest, id stem or release'; }
    return undefined;
}

// ---------------------------------------------------------------------------
// The ports and the outcome
// ---------------------------------------------------------------------------

export interface DependencyApplyPorts {
    /** The todo writers and their lookups (the candidates write path's ports: one lock, one event path). */
    todos: CandidatePorts;
    /** The partner placement (02b_rcy7) and the quest master's message channel. */
    partner: PartnerMemberPorts;
    /**
     * Add the group `<quest>/<id>` to the release todo of `release` (`group_kind: release`), when one exists; `none`
     * when there is no release todo yet; a refusal when the release todo would not take it.
     */
    joinReleaseTodo(release: string, group: string): Promise<{ ok: true; releaseTodo: string; phaseTodo: string } | { ok: false; code: string; error: string }>;
    /** Ask before an `optional` todo is created (the external product's request); default: not created. */
    confirmOptional?(create: DepPlanCreate): Promise<boolean>;
    /** The product a provider stands for in its quest (`PRV-PROV-<n>` → the product id), for the candidates group. */
    providerProduct(provider: string | null, quest: string): string | undefined;
}

export type DepApplyPart = 'create' | 'place' | 'update' | 'messages';

export interface DepApplyOptions {
    /** Only these entries (`DEP-<n>`); default every entry the plan names. */
    entries?: readonly string[];
    /** Which parts of the plan are applied. */
    parts: readonly DepApplyPart[];
}

/** What happened to one entry. */
export interface DepEntryOutcome {
    entry: string;
    ok: boolean;
    /** The todos created, `<quest>/<id>` with their key. */
    created: Array<{ key: string; todo: string }>;
    /** Optional todos not created (asked, declined), and tracking statuses not written (none of the flow's). */
    skipped: string[];
    placed: Array<{ kind: string; target: string; quest: string; detail: string }>;
    updated: string[];
    messages: string[];
    /** Why it failed; what was written for it was removed again. */
    error?: string;
    rolledBack?: string[];
}

export interface DepApplyResult {
    entries: DepEntryOutcome[];
    applied: DepApplied;
    /** Lines for the answer: a group standing alone (no release todo yet), a placement left. */
    notes: string[];
}

const str = (v: unknown): string | undefined => (typeof v === 'string' && v.trim() ? v.trim() : undefined);
const list = (v: unknown): string[] => (Array.isArray(v) ? v.map(String) : []);
const slugOf = (text: string): string => text.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 40) || 'item';

/** The id of a created todo: `<stem>_<n>_<date code>-<slug>` (the `<stem>_` prefix walks the release's todos). */
export function depTodoId(stem: string, n: number, dateCode: string, c: Pick<DepPlanCreate, 'entry' | 'role'>): string {
    return `${stem}_${n}_${dateCode}-${slugOf(`${c.entry}-${c.role}`)}`;
}

/** The highest `<n>` of the ids `<stem>_<n>_…` the quest has (live, archived, deleted); 0 without one. */
function highestOfStem(ports: CandidatePorts, quest: string, stem: string): number {
    const pattern = new RegExp(`^${stem.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}_(\\d+)_`);
    let max = 0;
    // Archived and deleted ids count too: an id is never reused.
    for (const t of ports.resolver().allEntries(quest)) {
        const m = pattern.exec(String(t.entry.id));
        if (m) { max = Math.max(max, Number(m[1])); }
    }
    return max;
}

/** The processes entries of a created todo: each at its flow's start status (unknown flow: started on first move). */
function processesOf(ports: CandidatePorts, c: DepPlanCreate, at: string): TodoProcessEntry[] {
    // The candidate flow is the provider's: the candidates write path writes it with the placement.
    const flows = c.role === 'candidate' ? c.processes.filter((p, i) => i === 0 || p.process === 'tracking') : c.processes;
    return flows.map((p) => {
        const start = ports.facetOf(p.process)?.start;
        return {
            process: p.process,
            ...(p.owner ? { owner: p.owner } : {}),
            ...(start ? { status: start, history: [{ status: start, at, by: 'tool' }] } : {}),
        };
    });
}

/** The record written for a create: the plan's fields as todo fields. */
function recordOf(c: DepPlanCreate, id: string, processes: TodoProcessEntry[], members: string[], phases: string[][] | undefined): Record<string, unknown> {
    return {
        id,
        title: c.title,
        description: c.description ?? c.title,
        status: c.status === 'group' ? 'group' : 'not-started',
        ...(c.body !== undefined ? { body: c.body } : {}),
        ...(c.body_type ? { body_type: c.body_type } : {}),
        source: c.source,
        ...(c.user_action ? { user_action: true } : {}),
        ...(c.due ? { due: c.due } : {}),
        ...(c.remind ? { remind: c.remind } : {}),
        ...(c.reminders?.length ? { reminders: c.reminders } : {}),
        ...(c.status === 'group' ? { comprised_of: members, ...(phases && phases.some((p) => p.length) ? { phases } : {}) } : {}),
        processes,
        on_event: c.on_event,
    };
}

/** The flow a created todo's state follows, for the applied record: its first flow other than tracking, else tracking. */
function followedFlow(entry: Record<string, unknown> | undefined, owner: string): { flow?: string; flowStatus?: string; status?: string } {
    const processes = (Array.isArray(entry?.processes) ? entry!.processes : []) as TodoProcessEntry[];
    const p = processes.find((x) => x.process !== 'tracking') ?? processes.find((x) => x.process === 'tracking');
    return {
        ...(p ? { flow: `${p.process}@${p.owner ?? owner}` } : {}),
        ...(p?.status ? { flowStatus: p.status } : {}),
        ...(str(entry?.status) ? { status: str(entry!.status) } : {}),
    };
}

// ---------------------------------------------------------------------------
// Applying
// ---------------------------------------------------------------------------

/** Apply `plan` (see the module comment): every entry it names (or `options.entries`), all or nothing per entry. */
export async function applyDependencyPlan(ports: DependencyApplyPorts, plan: DepPlan, options: DepApplyOptions): Promise<DepApplyResult> {
    const t = ports.todos;
    const owner = plan.ownerQuest;
    const parts = new Set(options.parts);
    const wanted = (entry: string): boolean => !options.entries || options.entries.includes(entry);
    const order: string[] = [];
    const see = (e: string): void => { if (wanted(e) && !order.includes(e)) { order.push(e); } };
    if (parts.has('create')) { plan.create.forEach((c) => see(c.entry)); }
    if (parts.has('place')) { plan.place.forEach((p) => see(p.entry)); }
    if (parts.has('update')) { plan.update.forEach((u) => see(u.entry)); }
    if (parts.has('messages')) { plan.messages.forEach((m) => see(m.entry)); }

    // The ids of every todo the plan creates, from one number sequence per stem (a failed entry leaves a gap).
    const keyToRef = new Map<string, string>();
    const dateCode = t.dateCode();
    const next = new Map<string, number>();
    const idFor = (c: DepPlanCreate): string => {
        const stem = c.stem || plan.idStem;
        const n = (next.get(`${c.quest}|${stem}`) ?? highestOfStem(t, c.quest, stem)) + 1;
        next.set(`${c.quest}|${stem}`, n);
        return depTodoId(stem, n, dateCode, c);
    };

    const result: DepApplyResult = { entries: [], applied: { format: 'dependency-update-applied', formatVersion: '1.0', created: [] }, notes: [] };
    for (const entry of order) {
        const out: DepEntryOutcome = { entry, ok: true, created: [], skipped: [], placed: [], updated: [], messages: [] };
        // What to undo when the entry fails: created todos, and a filed group's fields before this entry changed them.
        const createdRefs: string[] = [];
        const restore: Array<{ quest: string; id: string; fields: Record<string, unknown> }> = [];
        try {
            if (parts.has('create')) { await createEntry(ports, plan, entry, idFor, keyToRef, out, createdRefs, restore, result.notes); }
            if (parts.has('place')) { await placeEntry(ports, plan, entry, keyToRef, out); }
            if (parts.has('update')) { updateEntry(t, plan, entry, out); }
            if (parts.has('messages')) { await messageEntry(ports, plan, entry, out); }
            for (const c of out.created) {
                const [q, id] = c.todo.split('/');
                result.applied.created.push({ key: c.key, entry, todo: c.todo, ...followedFlow(t.resolver().find(q, id)?.entry, owner) });
            }
        } catch (e) {
            out.ok = false;
            out.error = (e as Error).message;
            out.rolledBack = [];
            for (const ref of [...createdRefs].reverse()) {
                const [q, id] = ref.split('/');
                try { t.remove(q, id); out.rolledBack.push(ref); } catch { /* reported below: it stays */ }
            }
            for (const r of restore.reverse()) {
                try { t.update(r.quest, r.id, r.fields); out.rolledBack.push(`${r.quest}/${r.id} (put back)`); } catch { /* best effort */ }
            }
            // A key of this entry no longer stands for a todo: later entries of the same group fail on it, never write into nothing.
            for (const c of plan.create) { if (c.entry === entry) { keyToRef.delete(c.key); } }
            out.created = [];
        }
        result.entries.push(out);
    }
    return result;
}

async function createEntry(
    ports: DependencyApplyPorts, plan: DepPlan, entry: string, idFor: (c: DepPlanCreate) => string, keyToRef: Map<string, string>,
    out: DepEntryOutcome, createdRefs: string[], restore: Array<{ quest: string; id: string; fields: Record<string, unknown> }>, notes: string[],
): Promise<void> {
    const t = ports.todos;
    const creates: DepPlanCreate[] = [];
    for (const c of plan.create.filter((x) => x.entry === entry)) {
        if (c.optional && !(await ports.confirmOptional?.(c))) { out.skipped.push(c.key); continue; }
        creates.push(c);
    }
    if (!creates.length) { return; }
    // Every id first: a group lists its members, so its members are written before it.
    for (const c of creates) {
        const id = idFor(c);
        const why = t.idRefusal?.(id);
        if (why) { throw new Error(`the id ${id} is refused: ${why}`); }
        keyToRef.set(c.key, `${c.quest}/${id}`);
    }
    const at = t.now();
    const groupOfKey = (key: string): string | undefined => creates.find((x) => x.key === key && x.status === 'group') ? key : undefined;
    const write = (c: DepPlanCreate, members: string[], phases?: string[][]): void => {
        const [q, id] = keyToRef.get(c.key)!.split('/');
        t.create(q, c.file, recordOf(c, id, processesOf(t, c, at), members, phases));
        createdRefs.push(`${q}/${id}`);
        out.created.push({ key: c.key, todo: `${q}/${id}` });
    };
    // Members (and every todo that is no group) first.
    for (const c of creates.filter((x) => x.status !== 'group')) { write(c, []); }
    // Groups, with the members this plan gives them (their keys resolved to ids; a member of another entry too).
    for (const g of creates.filter((x) => x.status === 'group')) {
        const memberKeys = [...new Set([...list(g.members), ...plan.create.filter((x) => x.group === g.key).map((x) => x.key)])];
        const idOf = (k: string): string | undefined => keyToRef.get(k)?.split('/')[1];
        const members = memberKeys.map(idOf).filter((x): x is string => !!x && createdRefs.includes(`${g.quest}/${x}`));
        const phases = g.phases?.map((p) => p.members.map(idOf).filter((x): x is string => !!x && members.includes(x)));
        write(g, members, phases);
        const ref = keyToRef.get(g.key)!;
        const joined = await ports.joinReleaseTodo(plan.release, ref);
        if (joined.ok) {
            notes.push(`${ref} joined the release todo ${joined.releaseTodo} (release phase todo ${joined.phaseTodo}).`);
        } else if (joined.code === 'noReleaseTodo') {
            notes.push(`${ref} stands alone: ${plan.release} has no release todo yet; it joins one when it is created.`);
        } else {
            notes.push(`${ref} stands alone: the release todo did not take it (${joined.code}: ${joined.error}).`);
        }
    }
    // A member whose group is filed already (`<quest>/<id>`), or a group of another entry of this run.
    for (const c of creates.filter((x) => x.status !== 'group' && x.group && !groupOfKey(x.group))) {
        // A key of this plan (`group/<provider>`) first; else a group filed earlier, `<quest>/<id>`.
        const isPlanKey = plan.create.some((x) => x.key === c.group);
        const groupRef = isPlanKey ? keyToRef.get(c.group!) : c.group!;
        if (!groupRef) { throw new Error(`its group ${c.group} was not created (its entry failed)`); }
        const [gq, gid] = groupRef.split('/');
        const group = t.resolver().find(gq, gid);
        if (!group) { throw new Error(`its group ${groupRef} does not exist`); }
        const memberId = keyToRef.get(c.key)!.split('/')[1];
        const before = { comprised_of: list(group.entry.comprised_of), ...(Array.isArray(group.entry.phases) ? { phases: group.entry.phases } : {}) };
        if (!createdRefs.includes(groupRef)) { restore.push({ quest: gq, id: gid, fields: before }); }
        const phases = Array.isArray(group.entry.phases) ? (group.entry.phases as unknown[]).map((p) => list(p)) : undefined;
        if (phases?.length) {
            // The phase the plan puts the member in (its group created in this run), else the last one.
            const planned = plan.create.find((x) => x.key === c.group && x.status === 'group')?.phases?.findIndex((p) => p.members.includes(c.key)) ?? -1;
            const k = planned >= 0 && planned < phases.length ? planned : phases.length - 1;
            phases[k] = [...phases[k], memberId];
        }
        t.update(gq, gid, { comprised_of: [...before.comprised_of, memberId], ...(phases ? { phases } : {}) });
    }
}

async function placeEntry(ports: DependencyApplyPorts, plan: DepPlan, entry: string, keyToRef: Map<string, string>, out: DepEntryOutcome): Promise<void> {
    for (const p of plan.place.filter((x) => x.entry === entry)) {
        const target = keyToRef.get(p.target);
        if (!target) {
            // Its todo was filed by an earlier run (or declined): nothing new to place.
            continue;
        }
        if (!p.quest) { throw new Error(`the provider ${p.provider ?? '?'} names no quest: ${target} cannot be placed (${p.kind})`); }
        if (p.kind === 'candidatesGroup') {
            const product = ports.providerProduct(p.provider, p.quest);
            if (!product) { throw new Error(`quest ${p.quest} has no product for the provider ${p.provider ?? '?'}: the candidate ${target} has no candidates group to go to`); }
            const r = addRequestPointer(ports.todos, { product: `${product}@${p.quest}`, requester: { quest: plan.ownerQuest, release: plan.release }, todo: target, category: 'A' });
            if (!r.ok) { throw new Error(`the candidates write path refused ${target} (${r.code}): ${r.error}`); }
            out.placed.push({ kind: p.kind, target, quest: p.quest, detail: `a reference todo ${r.quest}/${r.candidate} in the candidates group ${r.quest}/${r.group} of ${product}` });
            continue;
        }
        const [, groupId] = target.split('/');
        const releaseTodo = releaseTodoHolding(ports, plan.ownerQuest, groupId);
        if (releaseTodo) {
            const r = await placePartnerMember(ports.partner, { owner: plan.ownerQuest, releaseTodo, member: groupId, partnerQuest: p.quest, note: `dependency change ${entry} of ${plan.release}` });
            if (!r.ok) { throw new Error(`the partner placement refused ${target} (${r.code}): ${r.error}`); }
            out.placed.push({ kind: p.kind, target, quest: p.quest, detail: `a partner member ${'pointer' in r ? r.pointer : ''} of the release todo ${releaseTodo}, the request sent to ${p.quest}'s quest master (${r.action === 'placed' ? r.delivered : 'removed'})` });
            continue;
        }
        // No release todo yet: the pointer and the request alone.
        const existing = ports.partner.entry(p.quest, groupId);
        if (existing && existing.ref !== target) { throw new Error(`quest ${p.quest} has a todo ${groupId} of its own: the pointer to ${target} needs its id`); }
        if (!existing) { ports.partner.createPointer(p.quest, groupId, target); }
        const group = ports.todos.resolver().find(plan.ownerQuest, groupId)?.entry ?? {};
        const delivered = await ports.partner.sendRequest(p.quest, dependencyGroupRequestText({ owner: plan.ownerQuest, partner: p.quest, release: plan.release, group: groupId, title: str(group.title), entry }), {
            kind: 'dependency-group', owner: plan.ownerQuest, release: plan.release, member: groupId, pointer: `${p.quest}/${groupId}`, entry,
        }, plan.release);
        out.placed.push({ kind: p.kind, target, quest: p.quest, detail: `the pointer ${p.quest}/${groupId}, the request sent to ${p.quest}'s quest master (${delivered})` });
    }
}

/** The release todo of the owner's quest whose release phase todos hold `groupId`, or undefined. */
function releaseTodoHolding(ports: DependencyApplyPorts, owner: string, groupId: string): string | undefined {
    const r = ports.todos.resolver();
    for (const rel of r.liveEntries(owner).filter((x) => x.entry.group_kind === 'release')) {
        for (const phaseId of list(rel.entry.comprised_of)) {
            if (list(r.find(owner, phaseId)?.entry.comprised_of).includes(groupId)) { return String(rel.entry.id); }
        }
    }
    return undefined;
}

/** The request for a dependency group placed without a release todo. */
export function dependencyGroupRequestText(o: { owner: string; partner: string; release: string; group: string; title?: string; entry: string }): string {
    return [
        `**Dependency changes** — release ${o.release} of quest ${o.owner} needs work from quest ${o.partner}: the group \`${o.group}\`${o.title ? ` (${o.title})` : ''}, filed for its dependency change ${o.entry}.`,
        '',
        `- It is in your todo file as the pointer \`${o.group}\` → \`${o.owner}/${o.group}\`: its status, notes and processes are written to ${o.owner}'s file.`,
        `- ${o.release} has no release todo yet; the group joins it when it is created.`,
        '',
        `Answer with \`tomAi_acceptPartnerMember {pointer: "${o.group}", action: "queue", run}\` once it is part of the release, or leave it for the user.`,
    ].join('\n');
}

/** The statuses of the tracking flow (`tracking.flow.yaml`). */
export const TRACKING_STATUSES: readonly string[] = ['filed', 'accepted', 'in-work', 'delivered', 'refused', 'withdrawn'];

/** The entry states of an older plan, as the tracking flow's statuses (`agreed` is accepted, `available` delivered). */
const TRACKING_STATUS_OF_STATE: Readonly<Record<string, string>> = { agreed: 'accepted', available: 'delivered' };

/** The tracking flow's status for `status` as a plan writes it; undefined for one the flow lacks (`to-file`, ...). */
export function trackingStatusOf(status: string): string | undefined {
    const s = TRACKING_STATUS_OF_STATE[status] ?? status;
    return TRACKING_STATUSES.includes(s) ? s : undefined;
}

function updateEntry(t: CandidatePorts, plan: DepPlan, entry: string, out: DepEntryOutcome): void {
    for (const u of plan.update.filter((x) => x.entry === entry)) {
        const [q, id] = u.todo.includes('/') ? u.todo.split('/') : [u.quest, u.todo];
        const found = t.resolver().find(q, id);
        if (!found) { throw new Error(`${u.todo} does not exist: it is not updated`); }
        const fields: Record<string, unknown> = {};
        if (u.fields.source) { fields.source = u.fields.source; }
        if (u.fields.processes?.length) {
            let processes = (Array.isArray(found.entry.processes) ? [...found.entry.processes] : []) as TodoProcessEntry[];
            for (const planned of u.fields.processes) {
                const status = planned.process === 'tracking' ? trackingStatusOf(planned.status) : planned.status;
                if (status === undefined) {
                    out.skipped.push(`${q}/${id}: the tracking status "${planned.status}" is none of the flow's (${TRACKING_STATUSES.join(', ')}); not written`);
                    continue;
                }
                const p = { ...planned, status };
                const at = processes.findIndex((x) => x.process === p.process && (x.owner ?? '') === p.owner);
                const moved: TodoProcessEntry = at >= 0
                    ? { ...processes[at], status: p.status, history: [...(processes[at].history ?? []), { status: p.status, at: t.now(), by: 'tool' }] }
                    : { process: p.process, owner: p.owner, status: p.status, history: [{ status: p.status, at: t.now(), by: 'tool' }] };
                processes = at >= 0 ? processes.map((x, i) => (i === at ? moved : x)) : [...processes, moved];
            }
            if (processes.some((x, i) => x !== (found.entry.processes as unknown[] | undefined)?.[i]) || processes.length !== ((found.entry.processes as unknown[] | undefined)?.length ?? 0)) {
                fields.processes = processes;
            }
        }
        if (Object.keys(fields).length) { t.update(q, id, fields); out.updated.push(`${q}/${id}`); }
    }
}

async function messageEntry(ports: DependencyApplyPorts, plan: DepPlan, entry: string, out: DepEntryOutcome): Promise<void> {
    for (const m of plan.messages.filter((x) => x.entry === entry)) {
        const delivered = await ports.partner.sendRequest(m.quest, m.text, { kind: 'dependency-message', owner: plan.ownerQuest, release: plan.release, entry }, plan.release);
        out.messages.push(`${m.quest} (${delivered})`);
    }
}
