/* eslint-disable @typescript-eslint/naming-convention -- the todo schema's YAML keys (snake_case) and the plan's keys */
/**
 * Applying a candidates sync plan (release_cycles 09a_rcy2): what `tomspecs :spec-candidates-sync` plans
 * (`candidates-sync-plan` 1.0) to keep a product's candidates group level with its specification's open scope,
 * written through the candidates write path (services/releaseCandidates.ts, 08a_rcy1):
 *
 * - **`ensureGroups`:** the candidates group (`ensureCandidatesGroup`, created on first use), one group per stage
 *   (`ensureStageGroup`) and one for every deferred feature (`ensureDeferredGroup`), found again by their `source`. A
 *   stage or deferred group is written with the plan's `source`, `title` and `description` as given (candwrite1): the
 *   next sync finds it as it planned it and plans nothing for it.
 * - **`create`:** a candidate per feature in the candidates file, id `<stem><n>_<date code>-<feature>` (the plan's stem,
 *   `uamcand`; `<n>` the next free number of that stem in the quest, archived and deleted ids counted), with `source`,
 *   `product`, its status (`blocked` with `blocked_by` when it waits for a dependency change) and the candidate flow
 *   `candidate@<product>` at `accepted` with category C; a member of its group.
 * - **`update`:** title, description (`null` removes it), `source`, `blocked_by` (empty removes it), status.
 * - **`move`:** out of the group it is in (`from`), into its new group (`to`).
 * - **`cancel`:** status `cancelled` and the plan's note added to the notes; never deleted.
 *
 * **A taken candidate is never touched:** a todo with a `change_item`, or a member of a group with one (a stage taken
 * with its group), is left as it is whatever the plan says, and named in `left`. Each operation is applied on its
 * own; one that fails is named in `errors` and the others go on (a second sync plans it again).
 */

import {
    candidateMemberships, ensureCandidatesGroup, ensureDeferredGroup, ensureStageGroup, membershipOf, type CandidatePorts,
} from './releaseCandidates';
import type { TodoProcessEntry } from '../utils/todoReleaseModel';

// ---------------------------------------------------------------------------
// The plan (candidates-sync-plan 1.0)
// ---------------------------------------------------------------------------

export interface CandSyncGroup {
    key: string;
    kind: 'candidates' | 'stage' | 'deferred';
    quest: string;
    file: string;
    stem: string;
    title: string;
    description?: string;
    source?: string;
    product: string;
    group?: string;
}

export interface CandSyncCreate {
    key: string;
    kind: 'feature' | 'deferred';
    item: string;
    quest: string;
    file: string;
    stem: string;
    title: string;
    description?: string;
    source: string;
    product: string;
    category: 'C';
    /** A key of `ensureGroups`, or a filed group `<quest>/<id>`. */
    group: string;
    status: 'not-started' | 'blocked';
    blocked_by?: string[];
    processes: Array<{ process: string; owner: string; status: string }>;
}

export interface CandSyncUpdate {
    todo: string;
    quest: string;
    file: string;
    source: string;
    item: string;
    fields: { title?: string; description?: string | null; source?: string; blocked_by?: string[]; status?: 'not-started' | 'blocked' };
}

export interface CandSyncMove { todo: string; quest: string; file: string; source: string; item: string; from: string | null; to: string }
export interface CandSyncCancel { todo: string; quest: string; file: string; source: string; kind: 'candidate' | 'group'; item: string; note: string }

export interface CandSyncPlan {
    format: 'candidates-sync-plan';
    formatVersion: string;
    quest: string;
    product: string;
    blueprint: string;
    idStem: string;
    candidatesGroup: string | null;
    releases: string[];
    ensureGroups: CandSyncGroup[];
    create: CandSyncCreate[];
    update: CandSyncUpdate[];
    move: CandSyncMove[];
    cancel: CandSyncCancel[];
    findings: Array<{ code: string; item?: string; todo?: string; detail: string }>;
}

/** Why a value is no plan of the version this applies, or undefined. */
export function candSyncPlanProblem(value: unknown): string | undefined {
    const p = value as Partial<CandSyncPlan> | undefined;
    if (!p || typeof p !== 'object') { return 'the plan is no JSON object'; }
    if (p.format !== 'candidates-sync-plan') { return `the plan's format is ${JSON.stringify(p.format)}, not candidates-sync-plan`; }
    if (typeof p.formatVersion !== 'string' || !p.formatVersion.startsWith('1.')) { return `the plan's version ${JSON.stringify(p.formatVersion)} is not 1.x`; }
    for (const k of ['ensureGroups', 'create', 'update', 'move', 'cancel'] as const) {
        if (!Array.isArray(p[k])) { return `the plan has no \`${k}\` list`; }
    }
    if (typeof p.quest !== 'string' || typeof p.product !== 'string' || typeof p.idStem !== 'string') { return 'the plan names no quest, product or id stem'; }
    return undefined;
}

// ---------------------------------------------------------------------------
// The outcome
// ---------------------------------------------------------------------------

export interface CandSyncResult {
    groups: Array<{ key: string; todo: string; created: boolean }>;
    created: Array<{ todo: string; item: string; group: string; status: string }>;
    updated: Array<{ todo: string; fields: string[] }>;
    moved: Array<{ todo: string; from: string | null; to: string }>;
    cancelled: Array<{ todo: string; note: string }>;
    /** Taken candidates the plan named, left as they are. */
    left: Array<{ todo: string; reason: string }>;
    errors: Array<{ op: string; todo?: string; error: string }>;
}

const list = (v: unknown): string[] => (Array.isArray(v) ? v.map(String) : []);
const slugOf = (text: string): string => text.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 40) || 'item';
const split = (ref: string): [string, string] => { const i = ref.indexOf('/'); return [ref.slice(0, i), ref.slice(i + 1)]; };

/** `tomspecs:<blueprint>#<anchor>` taken apart. */
function sourceParts(source: string | undefined): { blueprint: string; anchor: string } | undefined {
    const m = /^tomspecs:(.+)#([^#]+)$/.exec(source ?? '');
    return m ? { blueprint: m[1], anchor: m[2] } : undefined;
}

/** The highest `<n>` of the ids `<stem><n>_…` the quest has (live, archived, deleted); 0 without one. */
function highestOfStem(ports: CandidatePorts, quest: string, stem: string): number {
    const pattern = new RegExp(`^${stem.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(\\d+)_`);
    let max = 0;
    for (const t of ports.resolver().allEntries(quest)) {
        const m = pattern.exec(String(t.entry.id));
        if (m) { max = Math.max(max, Number(m[1])); }
    }
    return max;
}

/** Why `quest`/`id` is taken into a release (its own `change_item`, or its group's), or undefined. */
function takenReason(ports: CandidatePorts, quest: string, id: string): string | undefined {
    const r = ports.resolver();
    const t = r.find(quest, id);
    if (typeof t?.entry.change_item === 'string' && t.entry.change_item) { return `taken into a release (change_item ${t.entry.change_item})`; }
    const held = membershipOf(candidateMemberships(r, ports.quests()), r, quest, id);
    const holderItem = held?.holder.entry.change_item;
    if (typeof holderItem === 'string' && holderItem) { return `its group ${held!.holder.quest}/${String(held!.holder.entry.id)} is taken into a release (change_item ${holderItem})`; }
    return undefined;
}

function appendMember(ports: CandidatePorts, groupRef: string, member: string): void {
    const [q, id] = split(groupRef);
    const g = ports.resolver().find(q, id);
    if (!g) { throw new Error(`the group ${groupRef} does not exist`); }
    const members = list(g.entry.comprised_of);
    if (!members.includes(member)) { ports.update(q, id, { comprised_of: [...members, member] }); }
}

function removeMember(ports: CandidatePorts, groupRef: string, member: string): void {
    const [q, id] = split(groupRef);
    const g = ports.resolver().find(q, id);
    if (!g) { return; }
    ports.update(q, id, { comprised_of: list(g.entry.comprised_of).filter((m) => m !== member) });
}

// ---------------------------------------------------------------------------
// Applying
// ---------------------------------------------------------------------------

/** Apply `plan` through the candidates write path (see the module comment). */
export function applyCandidatesSyncPlan(ports: CandidatePorts, plan: CandSyncPlan): CandSyncResult {
    const out: CandSyncResult = { groups: [], created: [], updated: [], moved: [], cancelled: [], left: [], errors: [] };
    const productRef = `${plan.product}@${plan.quest}`;
    const keyToRef = new Map<string, string>();
    if (plan.candidatesGroup) { keyToRef.set('candidates', plan.candidatesGroup); }
    const refOf = (group: string): string | undefined => keyToRef.get(group) ?? (group.includes('/') && !plan.ensureGroups.some((g) => g.key === group) ? group : undefined);

    // The groups: the candidates group first, then the stage and deferred groups.
    const order = [...plan.ensureGroups].sort((a, b) => (a.kind === 'candidates' ? -1 : b.kind === 'candidates' ? 1 : 0));
    for (const g of order) {
        const r = g.kind === 'candidates'
            ? ensureCandidatesGroup(ports, productRef)
            : (() => {
                const src = sourceParts(g.source);
                if (!src) { return { ok: false as const, code: 'missingSource', error: `the group ${g.key} has no source tomspecs:<blueprint>#<anchor>` }; }
                // The group as the plan gives it (candwrite1): its source, title and description written as they are, so the
                // next sync finds it by that source and plans nothing.
                const asPlanned = { title: g.title, source: g.source, ...(g.description ? { description: g.description } : {}) };
                return g.kind === 'stage'
                    ? ensureStageGroup(ports, { product: productRef, blueprint: src.blueprint, stage: src.anchor, ...asPlanned })
                    : ensureDeferredGroup(ports, { product: productRef, blueprint: src.blueprint, ...asPlanned });
            })();
        if (!r.ok) { out.errors.push({ op: 'ensureGroup', todo: g.key, error: `${r.code}: ${r.error}` }); continue; }
        keyToRef.set(g.key, `${r.quest}/${r.id}`);
        out.groups.push({ key: g.key, todo: `${r.quest}/${r.id}`, created: r.created });
    }

    // The candidates.
    const next = new Map<string, number>();
    for (const c of plan.create) {
        const groupRef = refOf(c.group);
        if (!groupRef) { out.errors.push({ op: 'create', todo: c.key, error: `its group ${c.group} was not made` }); continue; }
        const n = (next.get(`${c.quest}|${c.stem}`) ?? highestOfStem(ports, c.quest, c.stem)) + 1;
        next.set(`${c.quest}|${c.stem}`, n);
        const id = `${c.stem}${n}_${ports.dateCode()}-${slugOf(c.item)}`;
        const why = ports.idRefusal?.(id);
        if (why) { out.errors.push({ op: 'create', todo: c.key, error: `the id ${id} is refused: ${why}` }); continue; }
        const at = ports.now();
        const processes: TodoProcessEntry[] = c.processes.map((p) => ({
            process: p.process, owner: p.owner, status: p.status,
            ...(p.process === 'candidate' ? { variables: { category: c.category } } : {}),
            history: [{ status: p.status, at, by: 'tool' }],
        }));
        try {
            ports.create(c.quest, c.file, {
                id, title: c.title, description: c.description ?? c.title, status: c.status, source: c.source, product: c.product,
                ...(c.blocked_by?.length ? { blocked_by: c.blocked_by } : {}),
                processes,
            });
            appendMember(ports, groupRef, id);
            out.created.push({ todo: `${c.quest}/${id}`, item: c.item, group: groupRef, status: c.status });
        } catch (e) {
            out.errors.push({ op: 'create', todo: c.key, error: (e as Error).message });
        }
    }

    // Updates, moves and cancels: never a taken candidate.
    const guard = (op: string, ref: string): [string, string] | undefined => {
        const [q, id] = split(ref);
        const why = takenReason(ports, q, id);
        if (why) { out.left.push({ todo: ref, reason: `${op} left out: ${why}` }); return undefined; }
        if (!ports.resolver().find(q, id)) { out.errors.push({ op, todo: ref, error: `${ref} does not exist` }); return undefined; }
        return [q, id];
    };
    for (const u of plan.update) {
        const at = guard('update', u.todo);
        if (!at) { continue; }
        const fields: Record<string, unknown> = {};
        if (u.fields.title !== undefined) { fields.title = u.fields.title; }
        if (u.fields.description !== undefined) { fields.description = u.fields.description; }
        if (u.fields.source !== undefined) { fields.source = u.fields.source; }
        if (u.fields.blocked_by !== undefined) { fields.blocked_by = u.fields.blocked_by.length ? u.fields.blocked_by : null; }
        if (u.fields.status !== undefined) { fields.status = u.fields.status; }
        try { ports.update(at[0], at[1], fields); out.updated.push({ todo: u.todo, fields: Object.keys(fields) }); } catch (e) { out.errors.push({ op: 'update', todo: u.todo, error: (e as Error).message }); }
    }
    for (const m of plan.move) {
        const at = guard('move', m.todo);
        if (!at) { continue; }
        const to = refOf(m.to);
        if (!to) { out.errors.push({ op: 'move', todo: m.todo, error: `its new group ${m.to} was not made` }); continue; }
        try {
            if (m.from) { removeMember(ports, m.from, at[1]); }
            appendMember(ports, to, at[1]);
            out.moved.push({ todo: m.todo, from: m.from, to });
        } catch (e) { out.errors.push({ op: 'move', todo: m.todo, error: (e as Error).message }); }
    }
    for (const c of plan.cancel) {
        const at = guard('cancel', c.todo);
        if (!at) { continue; }
        try {
            const notes = ports.resolver().find(at[0], at[1])?.entry.notes;
            ports.update(at[0], at[1], { status: 'cancelled', notes: typeof notes === 'string' && notes.trim() ? `${notes.trimEnd()}\n\n${c.note}` : c.note });
            out.cancelled.push({ todo: c.todo, note: c.note });
        } catch (e) { out.errors.push({ op: 'cancel', todo: c.todo, error: (e as Error).message }); }
    }
    return out;
}
