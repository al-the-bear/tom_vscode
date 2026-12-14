/* eslint-disable @typescript-eslint/naming-convention -- the todo schema's YAML keys (snake_case) */
/**
 * Where an event about a todo goes (release_cycles 02b_rcy6): to the run that coordinates the release the todo
 * belongs to. vscode-free; the live index is built over the todo resolver ({@link resolverRoutingIndex}).
 *
 * - **The releases of a todo** ({@link releasesOfTodo}), in this order, each once: its `change_item`
 *   (`<product>@<version>#<change item id>`, the PRM's item id, e.g. `#CHI-ITEM-3`); its own `release` when it is a release todo (`group_kind: release`); the releases
 *   up its groups — every group that names it (directly or through a pointer), and theirs, to a release todo; for a
 *   generated dependency todo, the release its `source` names
 *   (`tomspecs:<spec-root>/releases/<version>/<product>.prm.tomspecs.yaml#DEP-<n>`). A record two release todos hold
 *   (through two pointers) belongs to both.
 * - **The targets** ({@link routeEvent}): per release, its lane `rel-<product>-<major>_<minor>_<patch>` in the quest
 *   whose record owns the product, while a process runs there that is not completed — an event item for its
 *   `release_master` (category `release-master`); else that quest's `quest-master` run. With no release: the
 *   `quest-master` run of the quest whose todo was written.
 */

import { releaseRunName } from './processRuns';
import { qualifyMember, todoRef, type TodoResolver } from './todoResolver';

/** A todo record as the routing reads it. */
export interface RoutingRecord {
    quest: string;
    id: string;
    entry: Record<string, unknown>;
}

/** What the routing looks up: records through pointers, the groups that hold a record, who owns a product. */
export interface RoutingIndex {
    /** `quest`/`id` resolved to its record (a pointer to the record it names). */
    record(quest: string, id: string): RoutingRecord | undefined;
    /** The group records that name `record` as a member, directly or through a pointer. */
    parents(record: RoutingRecord): RoutingRecord[];
    /** The quest whose record lists `product`. */
    productQuest(product: string): string | undefined;
    /** The live records of `quest` (pointers left out). */
    liveRecords(quest: string): RoutingRecord[];
}

/** Whether lane `run` of `quest` coordinates anything still: it exists and its process is not completed. */
export interface RouteRuns {
    open(quest: string, run: string): boolean;
}

/** Where an event goes. */
export interface RouteTarget {
    quest: string;
    run: string;
    role: 'release_master' | 'quest_master';
    /** The message category of the event item. */
    category: 'release-master' | 'quest-master';
    /** The release (`<product>@<version>`) it is routed for; absent with no release. */
    release?: string;
}

export const QUEST_MASTER_RUN = 'quest-master';

const RELEASE_KEY = /^([a-z][a-z0-9_]*)@(\d+\.\d+\.\d+)$/;
const CHANGE_ITEM = /^([a-z][a-z0-9_]*@\d+\.\d+\.\d+)#[A-Z][A-Z0-9]*(?:-[A-Z0-9]+)*-[1-9]\d*$/;
const DEPENDENCY_SOURCE = /^tomspecs:.*\/releases\/(\d+\.\d+\.\d+)\/([a-z][a-z0-9_]*)\.prm\.tomspecs\.yaml#DEP-\d+$/;

const str = (v: unknown): string | undefined => (typeof v === 'string' && v.trim() ? v.trim() : undefined);

/** The release a change item names: `tom_uam@1.2.0#CHI-ITEM-4` → `tom_uam@1.2.0`. */
export function releaseOfChangeItem(changeItem: unknown): string | undefined {
    return CHANGE_ITEM.exec(str(changeItem) ?? '')?.[1];
}

/** The release a generated dependency todo's `source` names (the owner's PRM), as `<product>@<version>`. */
export function releaseOfDependencySource(source: unknown): string | undefined {
    const m = DEPENDENCY_SOURCE.exec(str(source) ?? '');
    return m ? `${m[2]}@${m[1]}` : undefined;
}

/** A release todo's own release key; undefined for any other todo. */
function ownRelease(entry: Record<string, unknown>): string | undefined {
    const key = entry.group_kind === 'release' ? str(entry.release) : undefined;
    return key && RELEASE_KEY.test(key) ? key : undefined;
}

/** The releases `quest`/`id` belongs to (see the module comment), each once; [] when none. */
export function releasesOfTodo(quest: string, id: string, index: RoutingIndex): string[] {
    const record = index.record(quest, id);
    if (!record) { return []; }
    const out: string[] = [];
    const add = (key: string | undefined): void => { if (key && !out.includes(key)) { out.push(key); } };
    add(releaseOfChangeItem(record.entry.change_item));
    add(ownRelease(record.entry));
    // Up the groups, through pointers, to every release todo above it; a group met twice is walked once.
    const seen = new Set([`${record.quest}/${record.id}`]);
    const queue = [record];
    while (queue.length) {
        for (const parent of index.parents(queue.shift() as RoutingRecord)) {
            const ref = `${parent.quest}/${parent.id}`;
            if (seen.has(ref)) { continue; }
            seen.add(ref);
            add(ownRelease(parent.entry));
            queue.push(parent);
        }
    }
    add(releaseOfDependencySource(record.entry.source));
    return out;
}

/** Whether lane `run` exists in `records` (a todo's process runs in it) and that process is not completed. */
export function laneOpen(records: readonly RoutingRecord[], run: string): boolean {
    for (const r of records) {
        if (['completed', 'cancelled'].includes(String(r.entry.status))) { continue; }
        const processes = Array.isArray(r.entry.processes) ? r.entry.processes as Array<Record<string, unknown>> : [];
        for (const p of processes) {
            if (p.run !== run) { continue; }
            const levels = (p.position as { levels?: Array<{ completed?: unknown }> } | undefined)?.levels;
            if (levels?.[0]?.completed !== true) { return true; }
        }
    }
    return false;
}

/** The run state read off the todo files: a lane is open while a todo's process in it is not completed. */
export function indexRunState(index: RoutingIndex): RouteRuns {
    return { open: (quest, run) => laneOpen(index.liveRecords(quest), run) };
}

/** The targets of an event about `quest`/`id` (see the module comment), each once. */
export function routeEvent(quest: string, id: string, index: RoutingIndex, runs: RouteRuns = indexRunState(index)): RouteTarget[] {
    const out: RouteTarget[] = [];
    const add = (t: RouteTarget): void => {
        if (!out.some((o) => o.quest === t.quest && o.run === t.run && o.release === t.release)) { out.push(t); }
    };
    for (const release of releasesOfTodo(quest, id, index)) {
        const [, product, version] = RELEASE_KEY.exec(release) as RegExpExecArray;
        const owner = index.productQuest(product) ?? quest;
        let lane: string | undefined;
        try { lane = releaseRunName(product, version); } catch { lane = undefined; }
        if (lane && runs.open(owner, lane)) {
            add({ quest: owner, run: lane, role: 'release_master', category: 'release-master', release });
        } else {
            add({ quest: owner, run: QUEST_MASTER_RUN, role: 'quest_master', category: 'quest-master', release });
        }
    }
    if (!out.length) { add({ quest, run: QUEST_MASTER_RUN, role: 'quest_master', category: 'quest-master' }); }
    return out;
}

/** The routing index over the todo resolver: `quests` are the quests whose groups can hold a todo. */
export function resolverRoutingIndex(resolver: TodoResolver, quests: readonly string[], productQuest: (product: string) => string | undefined): RoutingIndex {
    const asRecord = (t: { quest: string; entry: Record<string, unknown> }): RoutingRecord => ({ quest: t.quest, id: String(t.entry.id), entry: t.entry });
    let parents: Map<string, RoutingRecord[]> | undefined;
    const parentIndex = (): Map<string, RoutingRecord[]> => {
        if (parents) { return parents; }
        parents = new Map();
        for (const quest of quests) {
            for (const group of resolver.liveEntries(quest)) {
                if (typeof group.entry.ref === 'string' || !Array.isArray(group.entry.comprised_of)) { continue; }
                for (const member of group.entry.comprised_of as unknown[]) {
                    const record = resolver.resolve(...qualifyMember(String(member), quest)).record;
                    if (!record) { continue; }
                    const key = todoRef(record);
                    const list = parents.get(key) ?? [];
                    list.push(asRecord(group));
                    parents.set(key, list);
                }
            }
        }
        return parents;
    };
    return {
        record: (quest, id) => {
            const r = resolver.resolve(quest, id).record;
            return r ? asRecord(r) : undefined;
        },
        parents: (record) => parentIndex().get(`${record.quest}/${record.id}`) ?? [],
        productQuest,
        liveRecords: (quest) => resolver.liveEntries(quest).filter((t) => typeof t.entry.ref !== 'string').map(asRecord),
    };
}

/** An event item's text for `target`: who it is for, and the event. */
export function routedEventText(target: RouteTarget, body: string): string {
    const head = target.role === 'release_master'
        ? `**Event for the release master of ${target.release}** (run \`${target.run}\`).`
        : `**Event for the quest master** (run \`${target.run}\`${target.release ? `; the release ${target.release} has no open release run` : ''}).`;
    return `${head}\n\n${body.trim()}`;
}
