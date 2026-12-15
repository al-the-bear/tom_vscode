/* eslint-disable @typescript-eslint/naming-convention -- the todo schema's YAML keys (snake_case) */
/**
 * The memory world of the candidates write path's and the release planning's tests (release_cycles 08a_rcy1,
 * 08a_rcy2): quests `uam` (products tom_uam, tom_uam_web), `core` (tom_core) and `web`, their todo files as YAML in
 * memory, the candidate and tracking flow facets, and stubbed planned-release ports.
 */

import { stringify } from 'yaml';

import { candidatesFileName, type CandidatePorts } from '../releaseCandidates';
import { parseFlowYaml, type FlowFacet } from '../../utils/processFlowFacet';
import { TodoResolver, memoryTodoSource } from '../../utils/todoResolver';
import type { TodoProcessEntry } from '../../utils/todoReleaseModel';

export type Rec = Record<string, unknown> & { id: string };
export type Files = Record<string, Record<string, Rec[]>>;

export const CANDIDATE_FLOW_YAML = `id: candidate
statuses:
  - {id: proposed, label: Proposed}
  - {id: accepted, label: Accepted, end: true}
  - {id: refused, label: Refused, end: true}
  - {id: withdrawn, label: Withdrawn, end: true}
start: proposed
transitions:
  - {from: proposed, to: accepted, by: [agent, user, tool]}
  - {from: proposed, to: refused, by: [user]}
  - {from: proposed, to: withdrawn, by: [agent, user, tool]}
  - {from: accepted, to: proposed, by: [user], reopen: true}
  - {from: accepted, to: withdrawn, by: [agent, user, tool], reopen: true}
  - {from: refused, to: proposed, by: [user], reopen: true}
  - {from: withdrawn, to: proposed, by: [agent, user, tool], reopen: true}
endMapping:
  accepted: not-started
  refused: cancelled
  withdrawn: cancelled
historyLimit: 100
`;

export const TRACKING_FLOW_YAML = `id: tracking
statuses:
  - {id: filed, label: Filed}
  - {id: accepted, label: Accepted}
  - {id: in-work, label: In work}
  - {id: delivered, label: Delivered, end: true}
  - {id: refused, label: Refused, end: true}
  - {id: withdrawn, label: Withdrawn, end: true}
start: filed
transitions:
  - {from: filed, to: accepted, by: [tool, agent, user]}
  - {from: filed, to: refused, by: [tool, user]}
  - {from: filed, to: withdrawn, by: [tool, agent, user]}
  - {from: accepted, to: in-work, by: [tool, agent, user]}
  - {from: accepted, to: refused, by: [tool, user]}
  - {from: accepted, to: withdrawn, by: [tool, agent, user]}
  - {from: in-work, to: delivered, by: [tool, agent, user]}
  - {from: in-work, to: refused, by: [tool, user]}
  - {from: delivered, to: in-work, by: [tool, user], reopen: true}
  - {from: refused, to: filed, by: [tool, user], reopen: true}
  - {from: withdrawn, to: filed, by: [tool, agent, user], reopen: true}
endMapping:
  delivered: completed
  refused: cancelled
  withdrawn: cancelled
historyLimit: 100
`;

export const FACETS = new Map<string, FlowFacet>([
    ['candidate', parseFlowYaml(CANDIDATE_FLOW_YAML).facet!],
    ['tracking', parseFlowYaml(TRACKING_FLOW_YAML).facet!],
]);
export const DW = 'Do it.\n\nDONE WHEN done.';
export const NOW = '2026-12-15T20:00:00+01:00';

export interface World {
    files: Files;
    products: Record<string, string[]>;
    ports: CandidatePorts;
    prms: string[];
    removed: string[];
    prmRefusal?: { code: string; error: string };
    failCreate?: string;
    exists: Set<string>;
}

export function initialFiles(): Files {
    return {
        uam: {
            'todos.uam.todo.yaml': [
                { id: 'own1', title: 'Own one', status: 'not-started', description: DW },
                { id: 'own2', title: 'Own two', status: 'in-progress', description: DW },
                { id: 'ci1', title: 'Taken', status: 'not-started', description: DW, change_item: 'tom_uam@1.1.0#CHI-ITEM-1' },
                { id: 'rel', title: 'Release', status: 'group', group_kind: 'release', release: 'tom_uam@1.1.0', product: 'tom_uam', description: DW },
                { id: 'k2', ref: 'core/k2' },
                { id: 'foreign', title: 'Of the other product', status: 'not-started', description: DW, product: 'tom_uam_web' },
            ],
            'todos-deleted.uam.todo.yaml': [{ id: 'gone', title: 'Gone', status: 'cancelled', description: DW }],
            'todos-archived.uam.todo.yaml': [{ id: 'old', title: 'Old', status: 'completed', description: DW }],
        },
        core: {
            'todos.core.todo.yaml': [
                { id: 'k1', title: 'Export API', status: 'not-started', description: DW },
                { id: 'k2', title: 'Import API', status: 'not-started', description: DW },
                { id: 'own2', ref: 'uam/own2' },
            ],
            'todos-deleted.core.todo.yaml': [{ id: 'kd', title: 'Deleted', status: 'cancelled', description: DW }],
        },
        web: { 'todos.web.todo.yaml': [{ id: 'w1', title: 'Web', status: 'not-started', description: DW }] },
    };
}

export function siblingName(fileName: string, state: 'deleted'): string {
    const dot = fileName.indexOf('.');
    return `${fileName.slice(0, dot)}-${state}${fileName.slice(dot)}`;
}

export function world(files: Files = initialFiles(), products: Record<string, string[]> = { uam: ['tom_uam', 'tom_uam_web'], core: ['tom_core'], web: [] }): World {
    const w = { files, products, prms: [] as string[], removed: [] as string[], exists: new Set<string>() } as World;
    const find = (quest: string, id: string): { file: string; list: Rec[]; i: number } | undefined => {
        const names = Object.keys(w.files[quest] ?? {}).sort((a, b) => Number(/-(archived|deleted)\./.test(a)) - Number(/-(archived|deleted)\./.test(b)));
        for (const file of names) {
            const list = w.files[quest][file];
            const i = list.findIndex((t) => t.id === id);
            if (i >= 0) { return { file, list, i }; }
        }
        return undefined;
    };
    w.ports = {
        resolver: () => new TodoResolver(memoryTodoSource(Object.fromEntries(Object.entries(w.files).map(([q, fs_]) => [q, Object.fromEntries(Object.entries(fs_).map(([f, todos]) => [f, stringify({ todos })]))])))),
        quests: () => Object.keys(w.files),
        productsOf: (quest) => w.products[quest] ?? [],
        dateCode: () => 'alon',
        idRefusal: (id) => (/\s/.test(id) ? 'an id has no space' : undefined),
        create: (quest, fileName, todo) => {
            if (w.failCreate && String(todo.id).startsWith(w.failCreate)) { throw new Error('disk full'); }
            ((w.files[quest] ??= {})[fileName] ??= []).push(structuredClone(todo) as Rec);
        },
        update: (quest, id, fields) => {
            const at = find(quest, id);
            if (!at) { throw new Error(`no ${quest}/${id}`); }
            const t = at.list[at.i];
            for (const [k, v] of Object.entries(fields)) {
                if (v === null || v === undefined) { delete t[k]; } else { t[k] = structuredClone(v); }
            }
        },
        remove: (quest, id) => {
            const at = find(quest, id)!;
            const [t] = at.list.splice(at.i, 1);
            (w.files[quest][siblingName(at.file, 'deleted')] ??= []).push(t);
        },
        facetOf: (flow) => FACETS.get(flow),
        now: () => NOW,
        planned: {
            releaseExists: ({ product, version }) => w.exists.has(`${product}@${version}`),
            createPrm: async ({ product, version, kind }) => {
                if (w.prmRefusal) { return { ok: false, ...w.prmRefusal }; }
                w.prms.push(`${product}@${version} ${kind}`);
                return { ok: true, file: `/root/tom_uam/tom_specs/releases/${version}/${product}.prm.tomspecs.yaml` };
            },
            removePrm: ({ product, version }) => { w.removed.push(`${product}@${version}`); },
        },
    };
    return w;
}

export const todoOf = (w: World, quest: string, id: string): Rec | undefined => {
    for (const list of Object.values(w.files[quest] ?? {})) { const t = list.find((x) => x.id === id); if (t) { return t; } }
    return undefined;
};
export const candidatesFile = (w: World, quest: string): Rec[] => w.files[quest]?.[candidatesFileName(quest)] ?? [];
export const groupOf = (w: World, quest: string, product: string): Rec => candidatesFile(w, quest).find((t) => t.group_kind === 'candidates' && t.product === product)!;
export const flowOf = (t: Rec | undefined, process: string, owner: string): TodoProcessEntry | undefined =>
    ((t?.processes ?? []) as TodoProcessEntry[]).find((e) => e.process === process && e.owner === owner);
export const codeOf = (r: { ok: boolean; code?: string }): string | undefined => (r.ok ? undefined : r.code);
