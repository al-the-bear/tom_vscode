/* eslint-disable @typescript-eslint/naming-convention -- the todo schema's YAML keys (snake_case) */
/**
 * The release-todo writer (collab_execution 08_cex7, the release model of the idea release_cycles): the only writer of
 * `group_kind: release` and `release_phase`, `release`, `release_phase` and a release todo's `phases` and members
 * (the general todo tools refuse them, utils/todoReleaseModel.ts).
 *
 * - {@link createReleaseTodo}: **the** release todo of a release, in the quest that holds the product, one checked
 *   write; a second one for the release is refused; it has no release phase todos yet.
 * - {@link updateReleaseTodo}: the re-planning — release phase todos added and removed, members added, removed,
 *   reordered, moved, a todo repeated — every change checked on the changed records with utils/releaseTodoPlan.ts
 *   (only errors a change introduces refuse it) and written all or nothing. The rights follow ownership: the owning
 *   quest changes its own groups and its release todo; a group in another quest only that quest (the owner's wish goes
 *   through the release's PRM and the dependency update); once the release todo's process runs, only the release's
 *   lane, the RELEASE TODOS editor on the user's action, and the user. Large changes are confirmed by the user (no
 *   deputy). Every change is recorded in the release todo's notes.
 * - {@link getReleaseState}: the release-todo part of the release state (utils/releaseTodoView.ts).
 *
 * vscode-free: everything goes through {@link ReleaseTodoWriterPorts}.
 */

import { readReleaseTodoPlan, type PlanFinding, type PlanLookup, type PlanRecord, type ReleaseTodoPlan } from '../utils/releaseTodoPlan';
import { buildReleaseTodoView, type PhaseTodoRunRecord, type ReleaseTodoView, type ViewQueueItem } from '../utils/releaseTodoView';
import { releaseRunName } from '../utils/processRuns';
import { defaultPhaseTodoTitle, releasePhaseTodoId, releaseTodoId } from '../utils/releaseTodoIds';

export interface ReleaseTodoWriterPorts {
    lookup: PlanLookup;
    /** The quest whose record lists `product`. */
    productQuest(product: string): string | undefined;
    /** Whether the release's PRM exists (`<product folder>/releases/<version>/<product>.prm.tomspecs.yaml`). */
    prmExists(quest: string, product: string, version: string): boolean;
    /** The date code of new ids (tomAi_generateIdPrefix's). */
    dateCode(): string;
    /** Why `id` cannot be a todo id, or undefined (the todo schema's id rule). */
    idRefusal?(id: string): string | undefined;
    create(quest: string, todo: Record<string, unknown>): void;
    update(quest: string, id: string, fields: Record<string, unknown>): void;
    /** Ask the user to confirm a large change (no deputy answers it); true when confirmed. */
    confirm(question: string, detail: string): Promise<boolean>;
    now(): Date;
    /** The release's run records and queue items, for the state. */
    runRecords?(quest: string, release: string): Record<string, PhaseTodoRunRecord>;
    queueItems?(quest: string): ViewQueueItem[];
    reviewOf?(ref: string): { state: string; file?: string } | undefined;
}

/** Who calls: the window's quest, the lane the call runs in, and whether it is the user's action (the editor). */
export interface WriterCaller {
    quest: string;
    run?: string;
    byUser?: boolean;
}

export type WriterRefusal = { ok: false; code: string; error: string; findings?: PlanFinding[] };

const refuse = (code: string, error: string, findings?: PlanFinding[]): WriterRefusal => ({ ok: false, code, error, ...(findings?.length ? { findings } : {}) });
const str = (v: unknown): string | undefined => (typeof v === 'string' && v.trim() ? v.trim() : undefined);
const list = (v: unknown): string[] => (Array.isArray(v) ? v.map(String) : []);
const RELEASE = /^([a-z][a-z0-9_]*)@(\d+)\.(\d+)\.(\d+)$/;

/** `<product>@<x.y.z>` taken apart; undefined when it is none. */
export function parseRelease(release: string): { product: string; version: string; major: string; minor: string; patch: string } | undefined {
    const m = RELEASE.exec(release.trim());
    return m ? { product: m[1], version: `${m[2]}.${m[3]}.${m[4]}`, major: m[2], minor: m[3], patch: m[4] } : undefined;
}

/** The live release todo of `release` in any quest. */
export function findReleaseTodo(lookup: PlanLookup, release: string): PlanRecord | undefined {
    for (const q of lookup.quests()) {
        const r = lookup.liveRecords(q).find((t) => t.entry.group_kind === 'release' && str(t.entry.release) === release);
        if (r) { return r; }
    }
    return undefined;
}

/** A lookup that sees `changes` (quest → id → the record as it would be) over `base`. */
function overlay(base: PlanLookup, changes: Map<string, Record<string, unknown>>): PlanLookup {
    const key = (q: string, id: string): string => `${q}/${id}`;
    return {
        ...base,
        quests: () => [...new Set([...base.quests(), ...[...changes.keys()].map((k) => k.split('/')[0])])],
        record: (q, id) => {
            const c = changes.get(key(q, id));
            if (c) { return { quest: q, id, entry: c }; }
            return base.record(q, id);
        },
        liveRecords: (q) => {
            const out = base.liveRecords(q).map((r) => (changes.has(key(r.quest, r.id)) ? { ...r, entry: changes.get(key(r.quest, r.id))! } : r));
            for (const [k, entry] of changes) {
                const [cq, cid] = [k.slice(0, k.indexOf('/')), k.slice(k.indexOf('/') + 1)];
                if (cq === q && !out.some((r) => r.id === cid)) { out.push({ quest: q, id: cid, entry }); }
            }
            return out;
        },
    };
}

/** The errors of `after` that `before` did not have (by code and todo). */
function introducedErrors(before: ReleaseTodoPlan | undefined, after: ReleaseTodoPlan): PlanFinding[] {
    const had = new Set((before?.findings ?? []).filter((f) => f.severity === 'error').map((f) => `${f.code}|${f.todo}`));
    return after.findings.filter((f) => f.severity === 'error' && !had.has(`${f.code}|${f.todo}`));
}

const dateOf = (d: Date): string => d.toISOString().slice(0, 10);

// ---------------------------------------------------------------------------
// Creating the release todo
// ---------------------------------------------------------------------------

export interface CreateReleaseTodoInput {
    release: string;
    title: string;
    work_type?: string;
    review?: string;
    revisioning_mode?: string;
    guidelines?: Record<string, unknown>;
    /** The correlation id of an issue's change item. */
    correlationId?: string;
}

export type CreateReleaseTodoResult = { ok: true; quest: string; id: string; release: string; warnings: PlanFinding[] } | WriterRefusal;

/** Create **the** release todo of `input.release` (see the module comment). */
export function createReleaseTodo(ports: ReleaseTodoWriterPorts, input: CreateReleaseTodoInput, caller: WriterCaller): CreateReleaseTodoResult {
    const rel = parseRelease(input.release ?? '');
    if (!rel) { return refuse('invalidRelease', `"${input.release}" is no release: write <product>@<major>.<minor>.<patch>.`); }
    if (!str(input.title)) { return refuse('missingTitle', 'Give the release todo a title.'); }
    const quest = ports.productQuest(rel.product);
    if (!quest) { return refuse('unknownProduct', `No quest record lists the product ${rel.product}.`); }
    if (caller.quest !== quest) { return refuse('notOwner', `The product ${rel.product} is quest ${quest}'s: its release todo is created there, not from quest ${caller.quest}.`); }
    if (!ports.prmExists(quest, rel.product, rel.version)) { return refuse('prmMissing', `The release ${input.release} has no PRM yet (its release folder): create the release folder first (tomAi_createReleaseFolder).`); }
    const existing = findReleaseTodo(ports.lookup, input.release);
    if (existing) { return refuse('releaseTwice', `${existing.quest}/${existing.id} is the release todo of ${input.release} already: a release has exactly one.`); }
    // TD-106: `<product>_r<version>_<date code>-<description of the title>` (utils/releaseTodoIds.ts).
    const id = releaseTodoId(rel.product, rel.version, ports.dateCode(), input.title);
    const idProblem = ports.idRefusal?.(id) ?? (ports.lookup.record(quest, id) ? `quest ${quest} has a todo ${id} already` : undefined);
    if (idProblem) { return refuse('idRefused', idProblem); }
    const todo: Record<string, unknown> = {
        id, title: input.title.trim(), status: 'group', group_kind: 'release', release: input.release.trim(), product: rel.product,
        description: `The release todo of ${input.release}: its release phase todos, added by the release's process steps with tomAi_updateReleaseTodo, each holding the work of one phase of the release.`,
        comprised_of: [],
        ...(input.work_type ? { work_type: input.work_type } : {}),
        ...(input.review ? { review: input.review } : {}),
        ...(input.revisioning_mode ? { revisioning_mode: input.revisioning_mode } : {}),
        ...(input.guidelines ? { guidelines: input.guidelines } : {}),
        ...(input.correlationId ? { origin_correlation_id: input.correlationId } : {}),
        notes: `${dateOf(ports.now())}: created by tomAi_createReleaseTodo${caller.run ? ` (run ${caller.run})` : ''}.`,
    };
    const plan = readReleaseTodoPlan(quest, id, overlay(ports.lookup, new Map([[`${quest}/${id}`, todo]])));
    const errors = plan.findings.filter((f) => f.severity === 'error');
    if (errors.length) { return refuse('planRefused', `The release todo would not pass its checks: ${errors.map((e) => e.message).join('; ')}`, errors); }
    ports.create(quest, todo);
    return { ok: true, quest, id, release: input.release.trim(), warnings: plan.findings.filter((f) => f.severity === 'warning') };
}

// ---------------------------------------------------------------------------
// Re-planning
// ---------------------------------------------------------------------------

export type ReleaseTodoChange =
    | { op: 'addPhaseTodo'; releasePhase: string; title?: string }
    | { op: 'removePhaseTodo'; phaseTodo: string }
    | { op: 'addMember'; phaseTodo: string; member: string; phase?: number }
    | { op: 'removeMember'; phaseTodo: string; member: string }
    | { op: 'reorder'; phaseTodo: string; phase: number; members: string[] }
    | { op: 'moveMember'; member: string; to: string; phase?: number }
    | { op: 'repeatTodo'; todo: string };

export interface UpdateReleaseTodoInput {
    release: string;
    changes: ReleaseTodoChange[];
    /** Why: recorded in the release todo's notes with the change. */
    reason?: string;
}

export type UpdateReleaseTodoResult =
    | { ok: true; quest: string; releaseTodo: string; applied: string[]; created: string[]; confirmed?: boolean; warnings: PlanFinding[] }
    | WriterRefusal;

const DONE = new Set(['completed', 'cancelled']);
const STARTED = (status: string | undefined): boolean => status === 'in-progress' || status === 'completed' || status === 'failed';

/** Whether the release todo's process runs (an entry not completed). */
function processRuns(entry: Record<string, unknown>): boolean {
    const processes = Array.isArray(entry.processes) ? entry.processes as Array<Record<string, unknown>> : [];
    return processes.some((p) => (p.position as { levels?: Array<{ completed?: unknown }> } | undefined)?.levels?.[0]?.completed !== true);
}

/** Apply the release todo's re-planning `input.changes` (see the module comment). */
export async function updateReleaseTodo(ports: ReleaseTodoWriterPorts, input: UpdateReleaseTodoInput, caller: WriterCaller): Promise<UpdateReleaseTodoResult> {
    const rel = parseRelease(input.release ?? '');
    if (!rel) { return refuse('invalidRelease', `"${input.release}" is no release: write <product>@<major>.<minor>.<patch>.`); }
    if (!Array.isArray(input.changes) || !input.changes.length) { return refuse('noChanges', 'Give at least one change.'); }
    const relRecord = findReleaseTodo(ports.lookup, input.release);
    if (!relRecord) { return refuse('noReleaseTodo', `${input.release} has no release todo yet (tomAi_createReleaseTodo).`); }
    const quest = relRecord.quest;
    // The rights: the owning quest; once the process runs, its lane, the editor or the user.
    if (caller.quest !== quest) {
        return refuse('notOwner', `The release todo of ${input.release} is quest ${quest}'s: only that quest changes it. A change quest ${caller.quest} wants goes through the release's PRM and the dependency update.`);
    }
    const lane = releaseRunName(rel.product, rel.version);
    if (processRuns(relRecord.entry) && !caller.byUser && caller.run !== lane) {
        return refuse('releaseRunning', `The release todo's process runs: only the release's lane ${lane} (its release master, the process steps and the process item), the RELEASE TODOS editor on your action, and you change it now${caller.run ? ` — not the run ${caller.run}` : ''}.`);
    }
    const before = readReleaseTodoPlan(quest, relRecord.id, ports.lookup);
    const changes = new Map<string, Record<string, unknown>>();
    const get = (q: string, id: string): Record<string, unknown> | undefined => {
        const k = `${q}/${id}`;
        if (!changes.has(k)) {
            const r = ports.lookup.record(q, id);
            if (!r || r.quest !== q) { return undefined; }
            changes.set(k, { ...r.entry, ...(Array.isArray(r.entry.comprised_of) ? { comprised_of: [...list(r.entry.comprised_of)] } : {}), ...(Array.isArray(r.entry.phases) ? { phases: (r.entry.phases as unknown[]).map((p) => [...list(p)]) } : {}) });
        }
        return changes.get(k);
    };
    const relEntry = get(quest, relRecord.id)!;
    const applied: string[] = [];
    const created: string[] = [];
    const large: string[] = [];
    const processPhases = before.process ? ports.lookup.processPhases?.(before.process) : undefined;
    const qualify = (m: string): string => (m.includes('/') ? m : `${quest}/${m}`);
    const phaseTodoIds = (): string[] => list(relEntry.comprised_of);
    const ensurePhases = (e: Record<string, unknown>): string[][] => {
        if (!Array.isArray(e.phases) || !(e.phases as unknown[]).length) { e.phases = list(e.comprised_of).length ? [list(e.comprised_of)] : []; }
        return e.phases as string[][];
    };
    const memberStatus = (m: string): string | undefined => {
        const [q, id] = qualify(m).split('/');
        const r = ports.lookup.record(q, id);
        if (!r) { return undefined; }
        if (list(r.entry.comprised_of).length) {
            const started = list(r.entry.comprised_of).some((x) => {
                const [xq, xid] = x.includes('/') ? [x.slice(0, x.indexOf('/')), x.slice(x.indexOf('/') + 1)] : [r.quest, x];
                return STARTED(str(ports.lookup.record(xq, xid)?.entry.status));
            });
            return started ? 'in-progress' : str(r.entry.status);
        }
        return str(r.entry.status);
    };
    const phaseTodo = (ref: string): Record<string, unknown> | WriterRefusal => {
        const id = ref.includes('/') ? ref.slice(ref.indexOf('/') + 1) : ref;
        if (!phaseTodoIds().includes(id)) { return refuse('unknownPhaseTodo', `${ref} is no release phase todo of ${quest}/${relRecord.id}.`); }
        return get(quest, id) ?? refuse('unknownPhaseTodo', `${ref} does not exist.`);
    };
    const isRefusal = (x: unknown): x is WriterRefusal => !!x && typeof x === 'object' && (x as WriterRefusal).ok === false;
    const removeEverywhere = (m: string): string | undefined => {
        for (const id of phaseTodoIds()) {
            const e = get(quest, id);
            if (!e) { continue; }
            const has = list(e.comprised_of).some((x) => qualify(x) === qualify(m));
            if (!has) { continue; }
            e.comprised_of = list(e.comprised_of).filter((x) => qualify(x) !== qualify(m));
            if (Array.isArray(e.phases)) { e.phases = (e.phases as string[][]).map((p) => p.filter((x) => qualify(x) !== qualify(m))).filter((p) => p.length); }
            return id;
        }
        return undefined;
    };
    for (const c of input.changes) {
        switch (c?.op) {
            case 'addPhaseTodo': {
                const phase = str(c.releasePhase);
                if (!phase) { return refuse('missingReleasePhase', 'addPhaseTodo needs `releasePhase`.'); }
                if (processPhases && !processPhases.includes(phase)) { return refuse('unknownReleasePhase', `${phase} is no phase of the release's process ${before.process} (its phases: ${processPhases.join(', ')}).`); }
                if (phaseTodoIds().some((id) => str(get(quest, id)?.release_phase) === phase)) { return refuse('phaseTodoTwice', `The release todo has a release phase todo for ${phase} already.`); }
                // TD-106: `<product>_r<version>_p<phase>_<date code>-<description of the title>` (utils/releaseTodoIds.ts).
                const title = str(c.title) ?? defaultPhaseTodoTitle(input.release, phase, processPhases ?? []);
                const id = releasePhaseTodoId(rel.product, rel.version, phase, processPhases ?? [], ports.dateCode(), title);
                const idProblem = ports.idRefusal?.(id) ?? (ports.lookup.record(quest, id) ? `quest ${quest} has a todo ${id} already` : undefined);
                if (idProblem) { return refuse('idRefused', idProblem); }
                changes.set(`${quest}/${id}`, {
                    id, title, status: 'group', group_kind: 'release_phase', release_phase: phase,
                    product: rel.product, comprised_of: [],
                    description: `The work of the release ${input.release} in its phase ${phase}: its members (groups and todos of quest ${quest}, groups of other quests, partner members), in the order of its phases.`,
                });
                relEntry.comprised_of = [...phaseTodoIds(), id];
                // Placed in the release todo's `phases` by the order of the release process's phases.
                const order = (pid: string): number => {
                    const p = pid === id ? phase : str(get(quest, pid)?.release_phase);
                    const i = p && processPhases ? processPhases.indexOf(p) : -1;
                    return i < 0 ? Number.MAX_SAFE_INTEGER : i;
                };
                relEntry.phases = list(relEntry.comprised_of).sort((a, b) => order(a) - order(b)).map((pid) => [pid]);
                created.push(id);
                applied.push(`added the release phase todo ${id} (${phase})`);
                break;
            }
            case 'removePhaseTodo': {
                const e = phaseTodo(c.phaseTodo);
                if (isRefusal(e)) { return e; }
                const id = String(e.id);
                relEntry.comprised_of = phaseTodoIds().filter((x) => x !== id);
                relEntry.phases = ensurePhases(relEntry).map((p) => p.filter((x) => x !== id)).filter((p) => p.length);
                e.status = 'cancelled';
                large.push(`remove the release phase todo ${id} (${String(e.release_phase ?? '')}) with ${list(e.comprised_of).length} member(s)`);
                applied.push(`removed the release phase todo ${id}`);
                break;
            }
            case 'addMember': {
                const e = phaseTodo(c.phaseTodo);
                if (isRefusal(e)) { return e; }
                const m = qualify(c.member);
                const [mq, mid] = m.split('/');
                if (!ports.lookup.record(mq, mid)) { return refuse('memberMissing', `${m} does not exist.`); }
                if (list(e.comprised_of).some((x) => qualify(x) === m)) { return refuse('memberTwice', `${m} is a member of ${String(e.id)} already.`); }
                const written = mq === quest ? mid : m;
                // The phases as they are, before the member joins (a group without `phases` is one phase).
                const phases = ensurePhases(e);
                e.comprised_of = [...list(e.comprised_of), written];
                const k = c.phase ?? Math.max(phases.length - 1, 0);
                if (k < 0 || k > phases.length) { return refuse('invalidPhase', `${String(e.id)} has ${phases.length} phase(s): phase ${k + 1} cannot be added to.`); }
                if (k === phases.length) { phases.push([]); }
                phases[k] = [...phases[k], written];
                applied.push(`added ${m} to ${String(e.id)}, phase ${k + 1}`);
                break;
            }
            case 'removeMember': {
                const e = phaseTodo(c.phaseTodo);
                if (isRefusal(e)) { return e; }
                const m = qualify(c.member);
                if (!list(e.comprised_of).some((x) => qualify(x) === m)) { return refuse('notMember', `${m} is no member of ${String(e.id)}.`); }
                e.comprised_of = list(e.comprised_of).filter((x) => qualify(x) !== m);
                if (Array.isArray(e.phases)) { e.phases = (e.phases as string[][]).map((p) => p.filter((x) => qualify(x) !== m)).filter((p) => p.length); }
                applied.push(`removed ${m} from ${String(e.id)}`);
                break;
            }
            case 'reorder': {
                const e = phaseTodo(c.phaseTodo);
                if (isRefusal(e)) { return e; }
                const phases = ensurePhases(e);
                const now = phases[c.phase];
                if (!now) { return refuse('invalidPhase', `${String(e.id)} has no phase ${c.phase + 1}.`); }
                const wanted = (c.members ?? []).map(qualify);
                if (wanted.length !== now.length || now.some((x) => !wanted.includes(qualify(x)))) {
                    return refuse('reorderMismatch', `The new order of phase ${c.phase + 1} of ${String(e.id)} must name exactly its members: ${now.join(', ')}.`);
                }
                phases[c.phase] = wanted.map((x) => (x.startsWith(`${quest}/`) ? x.slice(quest.length + 1) : x));
                applied.push(`reordered phase ${c.phase + 1} of ${String(e.id)}`);
                break;
            }
            case 'moveMember': {
                const to = phaseTodo(c.to);
                if (isRefusal(to)) { return to; }
                const m = qualify(c.member);
                const fromPhaseOf = (): number => {
                    for (const id of phaseTodoIds()) {
                        const ps = get(quest, id)?.phases;
                        if (!Array.isArray(ps)) { continue; }
                        const k = (ps as string[][]).findIndex((p) => p.some((x) => qualify(x) === m));
                        if (k >= 0) { return k; }
                    }
                    return -1;
                };
                const fromK = fromPhaseOf();
                const from = removeEverywhere(m);
                if (!from) { return refuse('notMember', `${m} is no member of a release phase todo of ${quest}/${relRecord.id}.`); }
                const written = m.startsWith(`${quest}/`) ? m.slice(quest.length + 1) : m;
                const phases = ensurePhases(to);
                to.comprised_of = [...list(to.comprised_of), written];
                const k = c.phase ?? Math.max(phases.length - 1, 0);
                if (k < 0 || k > phases.length) { return refuse('invalidPhase', `${String(to.id)} has ${phases.length} phase(s): phase ${k + 1} cannot be added to.`); }
                if (k === phases.length) { phases.push([]); }
                phases[k] = [...phases[k], written];
                if ((from !== String(to.id) || fromK !== k) && STARTED(memberStatus(m))) { large.push(`move ${m}, which has started work, from ${from} phase ${fromK + 1} to ${String(to.id)} phase ${k + 1}`); }
                applied.push(`moved ${m} from ${from} to ${String(to.id)}, phase ${k + 1}`);
                break;
            }
            case 'repeatTodo': {
                const m = qualify(c.todo);
                const [mq, mid] = m.split('/');
                if (mq !== quest) {
                    return refuse('foreignGroup', `${m} is quest ${mq}'s: only that quest changes it. Ask for the change through the release's PRM and the dependency update.`);
                }
                const t = get(mq, mid);
                if (!t) { return refuse('memberMissing', `${m} does not exist.`); }
                if (list(t.comprised_of).length || t.status === 'group') { return refuse('notATodo', `${m} is a group: repeat its todos one by one.`); }
                if (!DONE.has(String(t.status ?? '')) && t.status !== 'failed') { return refuse('notFinished', `${m} is ${String(t.status ?? 'not-started')}: only a finished todo is repeated.`); }
                t.status = 'not-started';
                delete t.completed_date;
                applied.push(`repeated ${m}`);
                break;
            }
            default:
                return refuse('unknownChange', `Unknown change ${JSON.stringify((c as { op?: unknown } | undefined)?.op)}: addPhaseTodo, removePhaseTodo, addMember, removeMember, reorder, moveMember, repeatTodo.`);
        }
    }
    // A change of another quest's record is refused: only the owning quest's records are written.
    for (const k of changes.keys()) {
        const q = k.slice(0, k.indexOf('/'));
        if (q !== quest) { return refuse('foreignGroup', `${k} is quest ${q}'s: only that quest changes it. Ask for the change through the release's PRM and the dependency update.`); }
    }
    const after = readReleaseTodoPlan(quest, relRecord.id, overlay(ports.lookup, changes));
    const introduced = introducedErrors(before, after);
    if (introduced.length) { return refuse('planRefused', `The change would break the release todo's checks: ${introduced.map((f) => `${f.todo}: ${f.message}`).join('; ')}`, introduced); }
    let confirmed: boolean | undefined;
    if (large.length) {
        confirmed = await ports.confirm(`Change the release todo of ${input.release}?`, `This change is large: ${large.join('; ')}.${input.reason ? ` Reason: ${input.reason}` : ''}`);
        if (!confirmed) { return refuse('declined', `Not changed: you declined (${large.join('; ')}).`); }
    }
    const line = `${dateOf(ports.now())}: tomAi_updateReleaseTodo${caller.byUser ? ' (your action)' : caller.run ? ` (run ${caller.run})` : ''} — ${applied.join('; ')}${input.reason ? `. Reason: ${input.reason}` : ''}`;
    relEntry.notes = str(relEntry.notes) ? `${String(relEntry.notes).replace(/\s+$/, '')}\n${line}` : line;
    // Written all or nothing as far as the store allows: new records first, then the changed ones.
    for (const id of created) { ports.create(quest, changes.get(`${quest}/${id}`)!); }
    for (const [k, entry] of changes) {
        const id = k.slice(quest.length + 1);
        if (created.includes(id)) { continue; }
        const fields: Record<string, unknown> = {};
        const old = ports.lookup.record(quest, id)?.entry ?? {};
        for (const [field, value] of Object.entries(entry)) { if (JSON.stringify(old[field]) !== JSON.stringify(value)) { fields[field] = value; } }
        for (const field of Object.keys(old)) { if (!(field in entry)) { fields[field] = null; } }
        if (Object.keys(fields).length) { ports.update(quest, id, fields); }
    }
    return { ok: true, quest, releaseTodo: relRecord.id, applied, created, ...(confirmed !== undefined ? { confirmed } : {}), warnings: after.findings.filter((f) => f.severity === 'warning') };
}

// ---------------------------------------------------------------------------
// The state
// ---------------------------------------------------------------------------

export interface ReleaseStateInput {
    release: string;
    quest?: string;
    detail?: boolean;
    since?: string;
}

export type ReleaseStateResult = { ok: true; releaseTodo: ReleaseTodoView } | WriterRefusal;

/** The release-todo part of the release state (utils/releaseTodoView.ts). */
export function getReleaseState(ports: ReleaseTodoWriterPorts, input: ReleaseStateInput): ReleaseStateResult {
    const rel = parseRelease(input.release ?? '');
    if (!rel) { return refuse('invalidRelease', `"${input.release}" is no release: write <product>@<major>.<minor>.<patch>.`); }
    const relRecord = findReleaseTodo(ports.lookup, input.release);
    if (!relRecord) { return refuse('noReleaseTodo', `${input.release} has no release todo yet.`); }
    const plan = readReleaseTodoPlan(relRecord.quest, relRecord.id, ports.lookup);
    const view = buildReleaseTodoView({
        plan, today: dateOf(ports.now()),
        runs: ports.runRecords?.(relRecord.quest, input.release),
        items: ports.queueItems?.(relRecord.quest),
        ...(ports.reviewOf ? { reviewOf: ports.reviewOf } : {}),
        ...(input.quest ? { quest: input.quest } : {}),
        ...(input.since ? { since: input.since } : {}),
    });
    if (input.detail === false) {
        // Without detail: each release phase todo's members as counts.
        return { ok: true, releaseTodo: { ...view, phaseTodos: view.phaseTodos.map((p) => ({ ...p, members: [], memberCounts: countStates(p.members) }) as typeof p) } };
    }
    return { ok: true, releaseTodo: view };
}

function countStates(members: ReleaseTodoView['phaseTodos'][number]['members']): Record<string, number> {
    const out: Record<string, number> = {};
    for (const m of members) { out[m.state] = (out[m.state] ?? 0) + 1; }
    return out;
}
