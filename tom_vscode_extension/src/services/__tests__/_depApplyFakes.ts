/* eslint-disable @typescript-eslint/naming-convention -- the todo schema's YAML keys (snake_case) */
/**
 * The fakes of the dependency plan tests (services/dependencyPlanApply.ts, tools/release-dependency-tools.ts): an
 * in-memory todo store behind the real TodoResolver, so the candidates write path and the partner placement run as
 * they do live; the partner ports record pointers, placements and requests; the release todo join adds the group to
 * the release todo's first release phase todo.
 */

import type { CandidatePorts } from '../releaseCandidates.js';
import type { PartnerMemberPorts, PartnerRecord } from '../partnerMembers.js';
import type { DependencyApplyPorts, DepPlan, DepPlanCreate } from '../dependencyPlanApply.js';
import type { PartnerPlacement } from '../../utils/releaseTodoMembers.js';
import { TodoResolver } from '../../utils/todoResolver.js';
import type { FlowFacet } from '../../utils/processFlowFacet.js';

type Todo = Record<string, unknown>;

/** The deleted sibling of a todo file: its first dot-segment suffixed. */
const deletedOf = (fileName: string): string => { const [first, ...rest] = fileName.split('.'); return [`${first}-deleted`, ...rest].join('.'); };

export interface DepFakes {
    /** quest → file → entries. */
    files: Map<string, Map<string, Todo[]>>;
    put(quest: string, fileName: string, todo: Todo): void;
    /** The entry `quest`/`id` as stored (any file), or undefined. */
    get(quest: string, id: string): Todo | undefined;
    /** The file an entry is in. */
    fileOf(quest: string, id: string): string | undefined;
    requests: Array<{ quest: string; text: string; data: Record<string, unknown>; release: string }>;
    placements: Map<string, PartnerPlacement[]>;
    joins: Array<{ release: string; group: string }>;
    asked: DepPlanCreate[];
    /** A create whose id matches fails (the write path's failure). */
    failCreate?: RegExp;
    /** The products of a quest (the candidates group's product). */
    products: Map<string, string[]>;
    /** The answer to an optional todo's ask. */
    optionalAnswer: boolean;
    ports: DependencyApplyPorts;
}

export function depFakes(): DepFakes {
    const files = new Map<string, Map<string, Todo[]>>();
    const quest = (q: string): Map<string, Todo[]> => { if (!files.has(q)) { files.set(q, new Map()); } return files.get(q)!; };
    const put = (q: string, fileName: string, todo: Todo): void => {
        const f = quest(q);
        f.set(fileName, [...(f.get(fileName) ?? []), JSON.parse(JSON.stringify(todo)) as Todo]);
    };
    const locate = (q: string, id: string): { fileName: string; index: number } | undefined => {
        for (const [fileName, entries] of quest(q)) {
            const index = entries.findIndex((e) => e.id === id);
            if (index >= 0) { return { fileName, index }; }
        }
        return undefined;
    };
    const liveLocate = (q: string, id: string): { fileName: string; index: number } | undefined => {
        for (const [fileName, entries] of quest(q)) {
            if (/-(deleted|archived)\./.test(fileName)) { continue; }
            const index = entries.findIndex((e) => e.id === id);
            if (index >= 0) { return { fileName, index }; }
        }
        return undefined;
    };
    const get = (q: string, id: string): Todo | undefined => { const l = liveLocate(q, id) ?? locate(q, id); return l ? quest(q).get(l.fileName)![l.index] : undefined; };
    const resolver = (): TodoResolver => new TodoResolver({
        quests: () => [...files.keys()],
        todoFileNames: (q) => [...quest(q).keys()],
        readTodoFile: () => undefined,
        todoEntries: (q, name) => ({ entries: quest(q).get(name) ?? [] }),
    });
    const facets: Record<string, Partial<FlowFacet>> = {
        tracking: { start: 'filed' }, candidate: { start: 'proposed' }, 'pull-request': { start: 'open' }, negotiation: { start: 'proposed' },
    };
    const fakes: DepFakes = {
        files, put, get,
        fileOf: (q, id) => (liveLocate(q, id) ?? locate(q, id))?.fileName,
        requests: [], placements: new Map(), joins: [], asked: [], products: new Map(), optionalAnswer: false,
        ports: undefined as unknown as DependencyApplyPorts,
    };
    const todos: CandidatePorts = {
        resolver,
        quests: () => [...files.keys()],
        productsOf: (q) => fakes.products.get(q) ?? [],
        dateCode: () => 'alpt',
        create: (q, fileName, todo) => {
            if (fakes.failCreate?.test(String(todo.id))) { throw new Error(`the write of ${String(todo.id)} failed`); }
            if (liveLocate(q, String(todo.id))) { throw new Error(`${q}/${String(todo.id)} exists`); }
            put(q, fileName, todo);
        },
        update: (q, id, fields) => {
            // As the live writer (questTodoManager.updateTodo): a live todo, else an archived one; never a deleted one.
            const archived = (): { fileName: string; index: number } | undefined => {
                const l = locate(q, id);
                return l && !/-deleted\./.test(l.fileName) ? l : undefined;
            };
            const l = liveLocate(q, id) ?? archived();
            if (!l) { throw new Error(`${q}/${id} was not found`); }
            const e = quest(q).get(l.fileName)![l.index];
            for (const [k, v] of Object.entries(fields)) { if (v === null) { delete e[k]; } else { e[k] = JSON.parse(JSON.stringify(v)); } }
        },
        remove: (q, id) => {
            const l = liveLocate(q, id);
            if (!l) { throw new Error(`${q}/${id} was not found`); }
            const [e] = quest(q).get(l.fileName)!.splice(l.index, 1);
            put(q, deletedOf(l.fileName), e);
        },
        facetOf: (flow) => facets[flow] as FlowFacet | undefined,
        now: () => '2026-12-16T21:00:00+01:00',
    };
    const record = (q: string, id: string): PartnerRecord | undefined => {
        const l = locate(q, id);
        if (!l) { return undefined; }
        const e = quest(q).get(l.fileName)![l.index];
        if (typeof e.ref === 'string') { const [rq, rid] = e.ref.split('/'); return record(rq, rid); }
        return { quest: q, id, entry: e, ...(/-deleted\./.test(l.fileName) ? { deleted: true } : {}) };
    };
    const partner: PartnerMemberPorts = {
        entry: (q, id) => { const l = liveLocate(q, id); return l ? quest(q).get(l.fileName)![l.index] : undefined; },
        record,
        questExists: (q) => files.has(q),
        tomSpecsProduct: () => undefined,
        createPointer: (q, id, ref) => put(q, `todos.${q}.todo.yaml`, { id, ref }),
        deletePointer: (q, id) => { todos.remove(q, id); return { ok: true }; },
        readPlacements: (q) => fakes.placements.get(q) ?? [],
        writePlacements: (q, p) => { fakes.placements.set(q, [...p]); },
        sendRequest: async (q, text, data, release) => { fakes.requests.push({ quest: q, text, data, release }); return 'queued'; },
        sendOwnerEvent: () => undefined,
        appendNote: () => undefined,
        queueItem: async () => ({ ok: true, itemId: 'i1' }),
        notifyUser: () => undefined,
        now: () => new Date('2026-12-16T20:00:00Z'),
    };
    fakes.ports = {
        todos, partner,
        joinReleaseTodo: async (release, group) => {
            fakes.joins.push({ release, group });
            const r = resolver();
            for (const q of files.keys()) {
                const rel = r.liveEntries(q).find((t) => t.entry.group_kind === 'release' && t.entry.release === release);
                if (!rel) { continue; }
                const phaseTodo = String((rel.entry.comprised_of as string[])[0]);
                const [, gid] = group.split('/');
                const phase = get(q, phaseTodo)!;
                phase.comprised_of = [...((phase.comprised_of as string[]) ?? []), gid];
                return { ok: true, releaseTodo: `${q}/${String(rel.entry.id)}`, phaseTodo };
            }
            return { ok: false, code: 'noReleaseTodo', error: `${release} has no release todo yet` };
        },
        confirmOptional: async (c) => { fakes.asked.push(c); return fakes.optionalAnswer; },
        providerProduct: (_provider, q) => { const p = fakes.products.get(q) ?? []; return p.length === 1 ? p[0] : undefined; },
    };
    return fakes;
}

// ---------------------------------------------------------------------------
// Fixture plans: one entry per provider kind, as `:spec-dep-update` plans them
// ---------------------------------------------------------------------------

export const OWNER = 'own';
export const STEM = 'appdep120';
const FILE = `todos.${OWNER}.todo.yaml`;
const SOURCE = (n: number): string => `tomspecs:products/app/releases/1.2.0/app.prm.tomspecs.yaml#DEP-${n}`;
export const ON_EVENT = [{ when: 'status', action: 'dependency_update' }, { when: 'flow', action: 'dependency_update' }, { when: 'member_added', action: 'dependency_update' }];
const todo = (entry: number, role: DepPlanCreate['role'], extra: Partial<DepPlanCreate> = {}): DepPlanCreate => ({
    key: `DEP-${entry}/${role}`, entry: `DEP-${entry}`, role, quest: OWNER, file: FILE, stem: STEM, title: `DEP-${entry} ${role}`,
    description: `The ${role} of DEP-${entry}.`, source: SOURCE(entry), processes: [{ process: 'tracking', owner: OWNER }], on_event: ON_EVENT, ...extra,
});
const BODY = { body: 'fragment:\n  source: app.iis.tomspecs.yaml\n', body_type: 'application/vnd.tom.tomspecs.fragment+yaml' as const };

/** A plan with every provider kind: DEP-1 candidate (core), DEP-2/3 change (partner), DEP-4 fork, DEP-5 negotiation, DEP-6 product. */
export function fullPlan(): DepPlan {
    return {
        format: 'dependency-update-plan', formatVersion: '1.0', release: 'app@1.2.0', prm: 'products/app/releases/1.2.0/app.prm.tomspecs.yaml',
        ownerQuest: OWNER, idStem: STEM,
        create: [
            todo(1, 'candidate', { ...BODY, category: 'A', due: '2027-03-01', primary: true, processes: [{ process: 'tracking', owner: OWNER }, { process: 'candidate', owner: 'core' }] }),
            {
                key: 'group/PRV-PROV-2', entry: 'DEP-2', role: 'group', quest: OWNER, file: FILE, stem: STEM, title: 'Dependency changes of app@1.2.0 at Partner',
                status: 'group', source: SOURCE(2), members: [],
                phases: [{ moment: 'SYNPOI-SYNC-1', position: 'beforePhase4', members: ['DEP-2/change'] }, { moment: 'SYNPOI-SYNC-2', position: 'beforePhase6', members: ['DEP-3/change'] }],
                processes: [{ process: 'tracking', owner: OWNER }], on_event: ON_EVENT,
            },
            todo(2, 'change', { ...BODY, group: 'group/PRV-PROV-2', due: '2027-05-01', primary: true }),
            todo(3, 'change', { ...BODY, group: 'group/PRV-PROV-2', primary: true }),
            todo(4, 'change', { ...BODY, primary: true }),
            todo(4, 'pullRequest', { user_action: true, processes: [{ process: 'tracking', owner: OWNER }, { process: 'pull-request', owner: OWNER }] }),
            todo(4, 'recheck', { due: '2027-06-01', reminders: [{ before: 'P7D' }] }),
            todo(5, 'negotiation', { ...BODY, user_action: true, primary: true, processes: [{ process: 'tracking', owner: OWNER }, { process: 'negotiation', owner: OWNER }] }),
            todo(6, 'watch', { primary: true, remind: { rule: 'monthly', every: 1, day: 1 } }),
            todo(6, 'request', { user_action: true, optional: true }),
        ],
        update: [],
        place: [
            { entry: 'DEP-1', kind: 'candidatesGroup', target: 'DEP-1/candidate', quest: 'core', file: 'todos.core.todo.yaml', provider: 'PRV-PROV-1', detail: 'a reference todo to the candidate' },
            { entry: 'DEP-2', kind: 'questMaster', target: 'group/PRV-PROV-2', quest: 'partner', file: 'todos.partner.todo.yaml', provider: 'PRV-PROV-2', detail: 'a reference todo to the group' },
        ],
        proposals: [],
        messages: [],
        derived: { features: [], stages: [] },
        prmWrites: [],
        check: { outcome: 'clean', findings: [] },
    };
}

/** The fakes with the quests the full plan names: the owner, the provider product `core`, the partner. */
export function fakesWithQuests(): DepFakes {
    const f = depFakes();
    f.put(OWNER, FILE, { id: 'seed', title: 'seed', description: 'seed', status: 'not-started' });
    f.put('core', 'todos.core.todo.yaml', { id: 'core1', title: 'core', description: 'core', status: 'not-started' });
    f.put('partner', 'todos.partner.todo.yaml', { id: 'p1', title: 'p', description: 'p', status: 'not-started' });
    f.products.set('core', ['core']);
    return f;
}
