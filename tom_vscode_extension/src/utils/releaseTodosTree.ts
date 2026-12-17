/* eslint-disable @typescript-eslint/naming-convention -- the todo schema's YAML keys (snake_case) */
/**
 * The RELEASE TODOS editor's tree and its edits (release_cycles 10_rcy5): one release's todos as one tree — release
 * todo → release phase todos (in the order of the release todo's `phases`, each with its `release_phase`) → groups →
 * todos — read through the todo reader with pointers resolved (utils/todoResolver.ts), and the edits of the page
 * turned into tool calls after the rules are checked.
 *
 * - **Nodes:** id, title, status, work type (its own `work_type`, else the inherited one, marked), its process badge
 *   (position or status, and its light when given), the quest of a member living in another quest or held by a
 *   pointer (read-only), a deleted or archived record (removable only), a phase hold on a release phase todo.
 * - **Edits** ({@link planReleaseTodosEdit}): add a release phase todo, add a member (existing, a new todo or group of
 *   the owning quest, a group of another quest by reference), move, reorder, remove, remove a release phase todo,
 *   set the work type. The release phase todos change through `tomAi_updateReleaseTodo`, a group's members and a
 *   work type through `tomAi_updateQuestTodo`, a new todo through `tomAi_createQuestTodo`: the page writes no file.
 * - **The rules** (checked here first, again by the tools): one release phase todo per phase; a group in at most
 *   one release; every member once; a dependency only on members of earlier phases; another quest's group or todo
 *   read-only (its pointer added and removed only); no pointer to a pointer; a deleted or archived record only
 *   removed; removing more than one member at once asks you (removing a release phase todo the tool asks).
 *
 * Pure (vscode-free). Tested in `__tests__/releaseTodosTree.test.ts`.
 */

import { qualifyMember, type LocatedTodo, type TodoResolver } from './todoResolver';
import { parseProcessEntry } from './processStateYaml';
import { entryStack } from './processItem';

export type TreeNodeKind = 'release' | 'phase' | 'group' | 'todo';

export interface ReleaseTodosNode {
    /** The member as its parent lists it, qualified: `<quest>/<id>` (for the root the release todo's). */
    key: string;
    /** The record's quest and id (a pointer's record). */
    quest: string;
    id: string;
    kind: TreeNodeKind;
    title: string;
    status: string;
    releasePhase?: string;
    workType?: string;
    workTypeInherited?: boolean;
    badge?: { text: string; light?: string };
    /** The record lives in another quest than the release todo's: read-only here. */
    otherQuest?: string;
    /** The parent lists it through a pointer entry of the owning quest. */
    pointer?: boolean;
    readOnly: boolean;
    gone?: 'deleted' | 'archived' | 'missing';
    /** A release phase todo waiting on open members of other quests. */
    hold?: string;
    /** The parent's key and the member's sub-phase there (0 the first). */
    parent?: string;
    phase?: number;
    /** The release phase todo it is under, and that one's place in the release (0 the first). */
    phaseTodo?: string;
    phaseOrder?: number;
    done: boolean;
    children: ReleaseTodosNode[];
}

export interface ReleaseTodosTree {
    quest: string;
    release: string;
    root: ReleaseTodosNode;
    /** The phases of the release's process without a release phase todo. */
    missingPhases: string[];
    /** Every node by key. */
    nodes: Map<string, ReleaseTodosNode>;
}

export interface TreeInput {
    resolver: TodoResolver;
    /** The release todo (its quest is the owning quest). */
    releaseTodo: LocatedTodo;
    /** The phase ids of the release's process, in order. */
    processPhases?: string[];
    /** A todo process's light, when known. */
    lightOf?(quest: string, id: string): string | undefined;
}

const str = (v: unknown): string => (typeof v === 'string' ? v : '');
const list = (v: unknown): string[] => (Array.isArray(v) ? v.map(String) : []);
const DONE = new Set(['completed', 'cancelled']);

/** A record's members in walk order: its `phases` (when it has them) with the members they leave out appended. */
function memberPhases(entry: Record<string, unknown>): string[][] {
    const members = list(entry.comprised_of);
    const phases = Array.isArray(entry.phases) ? (entry.phases as unknown[]).map(list).filter((p) => p.length) : [];
    if (!phases.length) { return members.length ? [members] : []; }
    const listed = new Set(phases.flat());
    const rest = members.filter((m) => !listed.has(m));
    return rest.length ? [...phases.slice(0, -1), [...phases[phases.length - 1], ...rest]] : phases;
}

/** The badge of a record's first process: its position, else its flow status. */
function badgeOf(entry: Record<string, unknown>, light: string | undefined): ReleaseTodosNode['badge'] {
    const e = (Array.isArray(entry.processes) ? entry.processes : []).map(parseProcessEntry).find(Boolean);
    if (!e) { return undefined; }
    const level = entryStack(e)?.levels[0];
    const text = level?.phase ? `${e.process}: ${level.completed ? 'completed' : `${level.phase} › ${level.step}`}` : e.status ? `${e.process}: ${e.status}` : e.process;
    return { text, ...(light ? { light } : {}) };
}

/** Build the tree of `input.releaseTodo`. */
export function buildReleaseTodosTree(input: TreeInput): ReleaseTodosTree {
    const owner = input.releaseTodo.quest;
    const rel = input.releaseTodo.entry;
    const nodes = new Map<string, ReleaseTodosNode>();
    const make = (key: string, located: LocatedTodo | undefined, pointer: boolean, kind: TreeNodeKind, parent: ReleaseTodosNode | undefined, phase: number, inherited: string | undefined): ReleaseTodosNode => {
        const [q, id] = key.split('/') as [string, string];
        const entry = located?.entry ?? {};
        const own = str(entry.work_type);
        const gone = !located ? 'missing' : located.sibling === 'deleted' ? 'deleted' : located.sibling === 'archived' ? 'archived' : undefined;
        const recordQuest = located?.quest ?? q;
        const status = str(entry.status) || (gone ? gone : 'not-started');
        const node: ReleaseTodosNode = {
            key, quest: recordQuest, id: located ? String(entry.id) : id, kind,
            title: str(entry.title) || (located ? String(entry.id) : id), status,
            ...(str(entry.release_phase) ? { releasePhase: str(entry.release_phase) } : {}),
            ...(own ? { workType: own } : inherited ? { workType: inherited, workTypeInherited: true } : {}),
            ...(located ? { badge: badgeOf(entry, input.lightOf?.(recordQuest, String(entry.id))) } : {}),
            ...(recordQuest !== owner ? { otherQuest: recordQuest } : {}),
            ...(pointer ? { pointer: true } : {}),
            readOnly: recordQuest !== owner,
            ...(gone ? { gone } : {}),
            ...(parent ? { parent: parent.key, phase } : {}),
            done: DONE.has(status),
            children: [],
        };
        if (!node.badge) { delete node.badge; }
        nodes.set(key, node);
        return node;
    };
    const root = make(`${owner}/${String(rel.id)}`, input.releaseTodo, false, 'release', undefined, 0, undefined);
    root.readOnly = false;
    const childrenOf = (node: ReleaseTodosNode, located: LocatedTodo, depth: number, phaseTodo?: ReleaseTodosNode): void => {
        if (depth > 8) { return; }
        memberPhases(located.entry).forEach((members, k) => {
            for (const m of members) {
                const [mq, mid] = qualifyMember(m, located.quest);
                const key = `${mq}/${mid}`;
                if (nodes.has(key)) { continue; }
                const entry = input.resolver.find(mq, mid);
                const res = input.resolver.resolve(mq, mid);
                const record = res.record ?? (entry && typeof entry.entry.ref !== 'string' ? entry : undefined);
                const pointer = !!entry && typeof entry.entry.ref === 'string';
                const isGroup = !!record && (record.entry.status === 'group' || list(record.entry.comprised_of).length > 0);
                const kind: TreeNodeKind = node.kind === 'release' ? 'phase' : isGroup ? 'group' : 'todo';
                const child = make(key, record, pointer, kind, node, k, node.workType);
                if (kind === 'phase') {
                    child.phaseTodo = child.key;
                    child.phaseOrder = node.children.length;
                } else {
                    child.phaseTodo = phaseTodo?.key;
                    child.phaseOrder = phaseTodo?.phaseOrder;
                }
                node.children.push(child);
                if (record && (kind === 'phase' || kind === 'group')) { childrenOf(child, record, depth + 1, kind === 'phase' ? child : phaseTodo); }
            }
        });
    };
    childrenOf(root, input.releaseTodo, 0);
    // A phase hold: the first open release phase todo waits on its open members of other quests.
    const current = root.children.find((p) => !p.done);
    if (current) {
        const waiting = current.children.filter((c) => c.otherQuest && !c.done).map((c) => `${c.quest}/${c.id}`);
        if (waiting.length) { current.hold = `waits for ${waiting.join(', ')}`; }
    }
    const have = new Set(root.children.map((c) => c.releasePhase).filter(Boolean));
    return {
        quest: owner, release: str(rel.release), root, nodes,
        missingPhases: (input.processPhases ?? []).filter((p) => !have.has(p)),
    };
}

// ---------------------------------------------------------------------------
// The edits
// ---------------------------------------------------------------------------

export type ReleaseTodosEdit =
    | { kind: 'addPhaseTodo'; releasePhase: string }
    | { kind: 'removePhaseTodo'; phaseTodo: string }
    /** An existing todo or group (`<quest>/<id>`; another quest's group by reference). */
    | { kind: 'addMember'; parent: string; member: string }
    /** A new todo or group of the owning quest: its id chosen by the caller (tomAi_generateIdPrefix). */
    | { kind: 'addNew'; parent: string; id: string; title: string; group: boolean; description?: string }
    | { kind: 'move'; member: string; to: string }
    | { kind: 'reorder'; parent: string; phase: number; members: string[] }
    | { kind: 'remove'; parent: string; members: string[] }
    | { kind: 'setWorkType'; node: string; workType: string };

export interface ToolCall {
    tool: 'tomAi_updateReleaseTodo' | 'tomAi_updateQuestTodo' | 'tomAi_createQuestTodo';
    input: Record<string, unknown>;
}

export type EditPlan =
    | { ok: true; calls: ToolCall[]; confirm?: string }
    | { ok: false; code: string; reason: string; node?: string };

const refuse = (code: string, reason: string, node?: string): EditPlan => ({ ok: false, code, reason, ...(node ? { node } : {}) });

/** How a parent lists `key`: the bare id in the owning quest, `<quest>/<id>` else. */
const written = (tree: ReleaseTodosTree, key: string, inQuest: string): string => (key.startsWith(`${inQuest}/`) ? key.slice(inQuest.length + 1) : key);

/** The dependencies of a node's record (`dependencies` and `blocked_by`), qualified. */
function dependenciesOf(resolver: TodoResolver, node: ReleaseTodosNode): string[] {
    const record = resolver.find(node.quest, node.id)?.entry ?? {};
    return [...list(record.dependencies), ...list(record.blocked_by)].map((d) => qualifyMember(d, node.quest).join('/'));
}

/** Why placing `member` at phase order `order` breaks the dependency rule, or undefined. */
function dependencyRefusal(tree: ReleaseTodosTree, resolver: TodoResolver, member: ReleaseTodosNode, order: number): string | undefined {
    const under = (n: ReleaseTodosNode | undefined): number | undefined => n?.phaseOrder;
    for (const d of dependenciesOf(resolver, member)) {
        const dep = tree.nodes.get(d) ?? [...tree.nodes.values()].find((n) => `${n.quest}/${n.id}` === d);
        const o = under(dep);
        if (o !== undefined && o > order) { return `${member.key} depends on ${d}, a member of a later phase: a dependency points only to members of earlier phases`; }
    }
    for (const n of tree.nodes.values()) {
        if (n === member || n.phaseOrder === undefined || n.phaseOrder >= order) { continue; }
        if (dependenciesOf(resolver, n).some((d) => d === member.key || d === `${member.quest}/${member.id}`)) {
            return `${n.key}, a member of an earlier phase, depends on ${member.key}: a dependency points only to members of earlier phases`;
        }
    }
    return undefined;
}

/** The group update writing `members` into `group` (its `phases` kept in step). */
function groupUpdate(tree: ReleaseTodosTree, resolver: TodoResolver, group: ReleaseTodosNode, change: (phases: string[][]) => string[][]): ToolCall {
    const entry = resolver.find(group.quest, group.id)?.entry ?? {};
    const hasPhases = Array.isArray(entry.phases) && (entry.phases as unknown[]).length > 0;
    const phases = change(memberPhases(entry).map((p) => [...p])).filter((p) => p.length);
    return {
        tool: 'tomAi_updateQuestTodo',
        input: { questId: group.quest, todoId: group.id, updates: { comprised_of: phases.flat(), ...(hasPhases || phases.length > 1 ? { phases } : {}) } },
    };
}

/** Plan an edit: the rules checked, the tool calls it takes (see the module comment). */
export function planReleaseTodosEdit(tree: ReleaseTodosTree, resolver: TodoResolver, edit: ReleaseTodosEdit): EditPlan {
    const release = tree.release;
    const rt = (changes: Array<Record<string, unknown>>): ToolCall => ({ tool: 'tomAi_updateReleaseTodo', input: { release, changes } });
    const node = (key: string): ReleaseTodosNode | undefined => tree.nodes.get(key);
    const container = (key: string): ReleaseTodosNode | EditPlan => {
        const n = node(key);
        if (!n) { return refuse('unknownNode', `${key} is not in the release's tree`, key); }
        if (n.kind === 'todo') { return refuse('notAContainer', `${key} is a todo: members go into a release phase todo or a group`, key); }
        if (n.kind === 'release') { return refuse('notAContainer', 'The release todo holds release phase todos: add one with "Add release phase todo"', key); }
        if (n.readOnly) { return refuse('foreignGroup', `${key} is quest ${n.quest}'s: only that quest changes its members`, key); }
        if (n.gone) { return refuse('gone', `${key} is ${n.gone}: it can only be removed`, key); }
        return n;
    };
    const isPlan = (x: unknown): x is EditPlan => !!x && typeof x === 'object' && 'ok' in (x as object);
    switch (edit.kind) {
        case 'addPhaseTodo': {
            if (tree.root.children.some((p) => p.releasePhase === edit.releasePhase)) {
                return refuse('phaseTodoTwice', `The release todo has a release phase todo for ${edit.releasePhase} already: one per phase`);
            }
            return { ok: true, calls: [rt([{ op: 'addPhaseTodo', releasePhase: edit.releasePhase }])] };
        }
        case 'removePhaseTodo': {
            const p = node(edit.phaseTodo);
            if (!p || p.kind !== 'phase') { return refuse('notAPhaseTodo', `${edit.phaseTodo} is no release phase todo of ${release}`, edit.phaseTodo); }
            // The tool asks you before it removes a release phase todo (a large change).
            return { ok: true, calls: [rt([{ op: 'removePhaseTodo', phaseTodo: p.id }])] };
        }
        case 'addMember':
        case 'addNew': {
            const parent = container(edit.parent);
            if (isPlan(parent)) { return parent; }
            let calls: ToolCall[] = [];
            let key: string;
            if (edit.kind === 'addNew') {
                key = `${tree.quest}/${edit.id}`;
                if (resolver.find(tree.quest, edit.id)) { return refuse('idTaken', `Quest ${tree.quest} has a todo ${edit.id} already`, edit.parent); }
                calls = [{
                    tool: 'tomAi_createQuestTodo',
                    input: { questId: tree.quest, todo: { id: edit.id, title: edit.title, description: edit.description || edit.title, status: edit.group ? 'group' : 'not-started', ...(edit.group ? { comprised_of: [] } : {}) } },
                }];
            } else {
                const [mq, mid] = qualifyMember(edit.member, tree.quest);
                key = `${mq}/${mid}`;
                const entry = resolver.find(mq, mid);
                if (!entry) { return refuse('memberMissing', `${key} does not exist`, edit.parent); }
                if (typeof entry.entry.ref === 'string') { return refuse('pointerToPointer', `${key} is itself a reference entry to ${String(entry.entry.ref)}: name the record`, edit.parent); }
                if (entry.sibling !== 'live') { return refuse('gone', `${key} is ${entry.sibling}: only a live todo joins a release`, edit.parent); }
                if (node(key) || [...tree.nodes.values()].some((n) => `${n.quest}/${n.id}` === key)) { return refuse('memberTwice', `${key} is in this release's tree already: every member once`, edit.parent); }
                const isGroup = entry.entry.status === 'group' || list(entry.entry.comprised_of).length > 0;
                if (mq !== tree.quest && !isGroup) { return refuse('foreignTodo', `${key} is a todo of quest ${mq}: another quest's work joins as a group, by reference`, edit.parent); }
                const others = resolver.releasesOf(mq, mid).filter((r) => `${r.quest}/${String(r.entry.id)}` !== tree.root.key);
                if (isGroup && others.length) { return refuse('groupInTwoReleases', `${key} belongs to the release ${str(others[0].entry.release)} already: a group belongs to at most one release`, edit.parent); }
                const probe: ReleaseTodosNode = { key, quest: mq, id: mid, kind: isGroup ? 'group' : 'todo', title: '', status: '', readOnly: mq !== tree.quest, done: false, children: [] };
                const why = parent.phaseOrder !== undefined ? dependencyRefusal(tree, resolver, probe, parent.phaseOrder) : undefined;
                if (why) { return refuse('dependencyOrder', why, edit.parent); }
            }
            if (parent.kind === 'phase') {
                calls.push(rt([{ op: 'addMember', phaseTodo: parent.id, member: written(tree, key, tree.quest) }]));
            } else {
                calls.push(groupUpdate(tree, resolver, parent, (phases) => {
                    const p = phases.length ? phases : [[]];
                    p[p.length - 1].push(written(tree, key, parent.quest));
                    return p;
                }));
            }
            return { ok: true, calls };
        }
        case 'move': {
            const m = node(edit.member);
            if (!m || !m.parent) { return refuse('unknownNode', `${edit.member} is no member in the release's tree`, edit.member); }
            if (m.kind === 'phase') { return refuse('notMovable', 'A release phase todo stays under its release todo', edit.member); }
            if (m.gone) { return refuse('gone', `${m.key} is ${m.gone}: it can only be removed`, m.key); }
            const from = node(m.parent)!;
            const to = container(edit.to);
            if (isPlan(to)) { return { ...to, node: edit.member } as EditPlan; }
            if (to.key === from.key) { return refuse('samePlace', `${m.key} is a member of ${to.key} already`, m.key); }
            if (from.readOnly) { return refuse('foreignGroup', `${from.key} is quest ${from.quest}'s: only that quest changes its members`, m.key); }
            let anc: ReleaseTodosNode | undefined = to;
            while (anc) { if (anc.key === m.key) { return refuse('intoItself', `${m.key} cannot go into itself`, m.key); } anc = anc.parent ? node(anc.parent) : undefined; }
            const why = to.phaseOrder !== undefined ? dependencyRefusal(tree, resolver, m, to.phaseOrder) : undefined;
            if (why) { return refuse('dependencyOrder', why, m.key); }
            const bare = (inQuest: string): string => written(tree, m.key, inQuest);
            if (from.kind === 'phase' && to.kind === 'phase') { return { ok: true, calls: [rt([{ op: 'moveMember', member: bare(tree.quest), to: to.id }])] }; }
            const out: ToolCall[] = [];
            out.push(from.kind === 'phase'
                ? rt([{ op: 'removeMember', phaseTodo: from.id, member: bare(tree.quest) }])
                : groupUpdate(tree, resolver, from, (phases) => phases.map((p) => p.filter((x) => qualifyMember(x, from.quest).join('/') !== m.key))));
            out.push(to.kind === 'phase'
                ? rt([{ op: 'addMember', phaseTodo: to.id, member: bare(tree.quest) }])
                : groupUpdate(tree, resolver, to, (phases) => { const p = phases.length ? phases : [[]]; p[p.length - 1].push(bare(to.quest)); return p; }));
            return { ok: true, calls: out };
        }
        case 'reorder': {
            const parent = container(edit.parent);
            if (isPlan(parent)) { return parent; }
            const now = parent.children.filter((c) => c.phase === edit.phase).map((c) => c.key);
            if (edit.members.length !== now.length || now.some((k) => !edit.members.includes(k))) {
                return refuse('reorderMismatch', `The new order must name exactly the members of phase ${edit.phase + 1} of ${parent.key}`, edit.parent);
            }
            if (parent.kind === 'phase') {
                return { ok: true, calls: [rt([{ op: 'reorder', phaseTodo: parent.id, phase: edit.phase, members: edit.members.map((k) => written(tree, k, tree.quest)) }])] };
            }
            return { ok: true, calls: [groupUpdate(tree, resolver, parent, (phases) => phases.map((p, i) => (i === edit.phase ? edit.members.map((k) => written(tree, k, parent.quest)) : p)))] };
        }
        case 'remove': {
            if (!edit.members.length) { return refuse('nothingToRemove', 'Name the members to remove'); }
            const parent = node(edit.parent);
            if (!parent || parent.kind === 'todo' || parent.kind === 'release') { return refuse('notAContainer', `${edit.parent} holds no members to remove here`, edit.parent); }
            if (parent.readOnly) { return refuse('foreignGroup', `${parent.key} is quest ${parent.quest}'s: only that quest changes its members`, edit.parent); }
            for (const k of edit.members) { if (node(k)?.parent !== parent.key) { return refuse('notMember', `${k} is no member of ${parent.key}`, k); } }
            const calls = parent.kind === 'phase'
                ? [rt(edit.members.map((k) => ({ op: 'removeMember', phaseTodo: parent.id, member: written(tree, k, tree.quest) })))]
                : [groupUpdate(tree, resolver, parent, (phases) => phases.map((p) => p.filter((x) => !edit.members.includes(qualifyMember(x, parent.quest).join('/')))))];
            return {
                ok: true, calls,
                ...(edit.members.length > 1 ? { confirm: `Remove ${edit.members.length} members from ${parent.key}? They stay in their quests' todo files; only the membership goes.` } : {}),
            };
        }
        case 'setWorkType': {
            const n = node(edit.node);
            if (!n) { return refuse('unknownNode', `${edit.node} is not in the release's tree`, edit.node); }
            if (n.kind === 'release' || n.kind === 'phase') { return refuse('notAGroupOrTodo', 'The work type is set here on a group or a todo; the release todo\'s and the release phase todos\' in the release planning and queuing dialog', n.key); }
            if (n.readOnly) { return refuse('foreignGroup', `${n.key} is quest ${n.quest}'s: only that quest changes it`, n.key); }
            if (n.gone) { return refuse('gone', `${n.key} is ${n.gone}: it can only be removed`, n.key); }
            return { ok: true, calls: [{ tool: 'tomAi_updateQuestTodo', input: { questId: n.quest, todoId: n.id, updates: { work_type: edit.workType } } }] };
        }
    }
    return refuse('unknownEdit', 'Unknown edit');
}

/** The tree as plain data for the page (no Map, the nodes nested). */
export function treeForPage(tree: ReleaseTodosTree): { quest: string; release: string; root: ReleaseTodosNode; missingPhases: string[] } {
    return { quest: tree.quest, release: tree.release, root: tree.root, missingPhases: tree.missingPhases };
}
