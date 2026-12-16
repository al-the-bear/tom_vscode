/**
 * The todo resolver (tom_todo_model 7, collab_execution 01a_cex5): reference entries (pointers) to their records, a
 * group's members across quests, the derived release membership, and the rules that span todos and files.
 *
 * The TypeScript twin of tom_todo_model's `TomTodoResolver` (`lib/src/todo_resolver.dart`); both pass the shared
 * example list `tom_todo_model/test/fixtures/resolver_examples.yaml` (`__tests__/todoResolver.test.ts`).
 *
 * - It reads the todo files through a {@link TodoSource} (no window needed: every quest's files are in the one `_ai`
 *   clone). A quest's files are its `todos*`, `issues*` and topic files; `session-todo*` files are not quest todos.
 *   A todo is looked up in the live files, then the `-archived`, then the `-deleted` siblings.
 * - A rename stub (a cancelled `<old>: renamed to <new>` entry in a `-deleted` file) leads to the new id
 *   (`refStale`); a record in a `-deleted` file resolves, reported `refDeleted`; a pointer to a pointer resolves to
 *   nothing (`refToRef`); a cycle through groups and pointers is `refCycle`, naming the chain.
 *
 * Pure apart from the source.
 */

import * as YAML from 'yaml';

/** A todo file's entries, parsed (the `todos` list), or why it does not parse. */
export type TodoFileEntries = { entries: ReadonlyArray<Record<string, unknown>> } | { error: string };

/** Where the resolver reads the todo files. */
export interface TodoSource {
    quests(): string[];
    todoFileNames(quest: string): string[];
    readTodoFile(quest: string, fileName: string): string | undefined;
    /**
     * The file's entries already parsed (todolookup2): a source that keeps them — the live one, per unchanged file —
     * spares every resolver the parse. Undefined when the file cannot be read. The entries are shared: read-only.
     */
    todoEntries?(quest: string, fileName: string): TodoFileEntries | undefined;
}

/** A todo file's text parsed into its entries (the `todos` list's mappings with an `id`), or why it does not parse. */
export function parseTodoFileEntries(text: string): TodoFileEntries {
    let data: unknown;
    try { data = YAML.parse(text); } catch (e) { return { error: (e as Error).message }; }
    const todos = data && typeof data === 'object' ? (data as { todos?: unknown }).todos : undefined;
    const entries = (Array.isArray(todos) ? todos : [])
        .filter((raw): raw is Record<string, unknown> => !!raw && typeof raw === 'object' && (raw as { id?: unknown }).id !== undefined);
    return { entries };
}

/** A source over texts in memory: quest → file name → text. */
export function memoryTodoSource(files: Record<string, Record<string, string>>): TodoSource {
    return {
        quests: () => Object.keys(files),
        todoFileNames: (quest) => Object.keys(files[quest] ?? {}),
        readTodoFile: (quest, name) => files[quest]?.[name],
    };
}

export type TodoFindingCode =
    | 'refMissing' | 'refDeleted' | 'refStale' | 'refToRef' | 'refCycle' | 'invalidEntry'
    | 'releaseInGroup' | 'releaseDuplicate' | 'releasePhaseMembership' | 'groupInTwoReleases' | 'phaseDependency';

export interface TodoFinding {
    code: TodoFindingCode;
    /** `<quest>/<id>` (or `<quest>/<file>`) it is about. */
    todo: string;
    message: string;
    chain?: string[];
}

export type TodoSibling = 'live' | 'archived' | 'deleted';
const SIBLING_ORDER: TodoSibling[] = ['live', 'archived', 'deleted'];

/** A todo entry where it was found. */
export interface LocatedTodo {
    quest: string;
    fileName: string;
    sibling: TodoSibling;
    entry: Record<string, unknown>;
}

export const todoRef = (t: LocatedTodo): string => `${t.quest}/${String(t.entry.id)}`;
const isPointer = (t: LocatedTodo): boolean => typeof t.entry.ref === 'string';
const membersOf = (t: LocatedTodo): string[] => Array.isArray(t.entry.comprised_of) ? (t.entry.comprised_of as unknown[]).map(String) : [];
const hasMembers = (t: LocatedTodo): boolean => t.entry.status === 'group' || membersOf(t).length > 0;
const kindOf = (t: LocatedTodo): string | undefined => typeof t.entry.group_kind === 'string' ? t.entry.group_kind : undefined;

export interface TodoResolution {
    asked: string;
    entry?: LocatedTodo;
    record?: LocatedTodo;
    chain: string[];
    findings: TodoFinding[];
}

export interface TodoMemberNode {
    resolution: TodoResolution;
    members: TodoMemberNode[];
}

/** Every member below `node`, depth first. */
export function allMembers(node: TodoMemberNode): TodoMemberNode[] {
    return node.members.flatMap((m) => [m, ...allMembers(m)]);
}

/**
 * A todo file's quest family and sibling from its name; undefined for no todo file, a session todo file or a file of
 * suggested todos (sugtodos1: a suggestion is no todo of the quest until it is added).
 */
export function todoFileSibling(name: string): TodoSibling | undefined {
    if (!name.endsWith('.todo.yaml')) { return undefined; }
    let first = name.slice(0, -'.todo.yaml'.length).split('.')[0];
    let sibling: TodoSibling = 'live';
    for (const state of ['archived', 'deleted'] as const) {
        if (first.endsWith(`-${state}`)) { first = first.slice(0, -state.length - 1); sibling = state; }
    }
    return first === 'session-todo' || first === 'todos-suggested' ? undefined : sibling;
}

/** `member` as `[quest, id]`: a bare id is in `quest`. */
export function qualifyMember(member: string, quest: string): [string, string] {
    const slash = member.indexOf('/');
    return slash < 0 ? [quest, member] : [member.slice(0, slash), member.slice(slash + 1)];
}

const STUB_TITLE = /^(\S+): renamed to (\S+)$/;

export class TodoResolver {
    private readonly index = new Map<string, { byId: Map<string, LocatedTodo>; errors: TodoFinding[] }>();
    private releaseIndex?: Map<string, LocatedTodo[]>;

    constructor(private readonly source: TodoSource) {}

    /** A file's entries: the source's pre-parsed ones when it keeps them, else its text parsed. */
    private entriesOf(quest: string, name: string): TodoFileEntries | undefined {
        if (this.source.todoEntries) { return this.source.todoEntries(quest, name); }
        const text = this.source.readTodoFile(quest, name);
        return text === undefined ? undefined : parseTodoFileEntries(text);
    }

    private questIndex(quest: string): { byId: Map<string, LocatedTodo>; errors: TodoFinding[] } {
        let idx = this.index.get(quest);
        if (idx) { return idx; }
        idx = { byId: new Map(), errors: [] };
        this.index.set(quest, idx);
        for (const name of this.source.todoFileNames(quest)) {
            const sibling = todoFileSibling(name);
            if (!sibling) { continue; }
            const read = this.entriesOf(quest, name);
            if (!read) {
                idx.errors.push({ code: 'invalidEntry', todo: `${quest}/${name}`, message: 'cannot be read' });
                continue;
            }
            if ('error' in read) {
                idx.errors.push({ code: 'invalidEntry', todo: `${quest}/${name}`, message: read.error });
                continue;
            }
            for (const raw of read.entries) {
                const located: LocatedTodo = { quest, fileName: name, sibling, entry: raw };
                const id = String(located.entry.id);
                const current = idx.byId.get(id);
                if (!current || SIBLING_ORDER.indexOf(sibling) < SIBLING_ORDER.indexOf(current.sibling)) {
                    idx.byId.set(id, located);
                }
            }
        }
        return idx;
    }

    /** The entry `id` of `quest`: live first, then archived, then deleted. */
    find(quest: string, id: string): LocatedTodo | undefined {
        return this.questIndex(quest).byId.get(id);
    }

    /** The live entries of `quest`, pointers included. */
    liveEntries(quest: string): LocatedTodo[] {
        return [...this.questIndex(quest).byId.values()].filter((t) => t.sibling === 'live');
    }

    /** Every entry of `quest` — live, archived and deleted (one per id, live first): the ids it ever used. */
    allEntries(quest: string): LocatedTodo[] {
        return [...this.questIndex(quest).byId.values()];
    }

    /** `quest`/`id` resolved to its record (see the module comment). */
    resolve(quest: string, id: string): TodoResolution {
        const asked = `${quest}/${id}`;
        const chain = [asked];
        const findings: TodoFinding[] = [];
        const entry = this.find(quest, id);
        if (!entry) {
            findings.push({ code: 'refMissing', todo: asked, message: 'no such todo' });
            return { asked, chain, findings };
        }
        let current = entry;
        if (isPointer(entry)) {
            const [tq, tid] = qualifyMember(String(entry.entry.ref), quest);
            chain.push(`${tq}/${tid}`);
            const target = this.find(tq, tid);
            if (!target) {
                findings.push({ code: 'refMissing', todo: asked, message: `the record ${String(entry.entry.ref)} does not exist`, chain: [...chain] });
                return { asked, entry, chain, findings };
            }
            if (isPointer(target)) {
                findings.push({
                    code: 'refToRef', todo: asked,
                    message: `points to ${todoRef(target)}, itself a pointer to ${String(target.entry.ref)}: a pointer names a record`,
                    chain: [...chain, String(target.entry.ref)],
                });
                return { asked, entry, chain, findings };
            }
            current = target;
        }
        const seen = new Set([todoRef(current)]);
        while (current.sibling === 'deleted') {
            const next = stubTarget(current);
            if (!next) { break; }
            const ref = `${current.quest}/${next}`;
            chain.push(ref);
            if (seen.has(ref)) {
                findings.push({ code: 'refCycle', todo: asked, message: `rename stubs lead in a circle: ${chain.join(' → ')}`, chain: [...chain] });
                return { asked, entry, chain, findings };
            }
            seen.add(ref);
            findings.push({ code: 'refStale', todo: asked, message: `${todoRef(current)} was renamed to ${next}`, chain: [...chain] });
            const target = this.find(current.quest, next);
            if (!target) {
                findings.push({ code: 'refMissing', todo: asked, message: `the renamed todo ${ref} does not exist`, chain: [...chain] });
                return { asked, entry, chain, findings };
            }
            current = target;
        }
        if (current.sibling === 'deleted') {
            findings.push({ code: 'refDeleted', todo: asked, message: `${todoRef(current)} is deleted (${current.fileName})`, chain: [...chain] });
        }
        return { asked, entry, record: current, chain, findings };
    }

    /** `quest`/`id` with its members resolved recursively; a member leading back to a group on the chain is `refCycle`. */
    members(quest: string, id: string): { root: TodoMemberNode; findings: TodoFinding[] } {
        const findings: TodoFinding[] = [];
        const expand = (res: TodoResolution, stack: string[]): TodoMemberNode => {
            findings.push(...res.findings);
            const record = res.record;
            if (!record || !hasMembers(record)) { return { resolution: res, members: [] }; }
            const ref = todoRef(record);
            if (stack.includes(ref)) {
                const chain = [...stack.slice(stack.indexOf(ref)), ref];
                findings.push({ code: 'refCycle', todo: ref, message: `groups and pointers lead back: ${chain.join(' → ')}`, chain });
                return { resolution: res, members: [] };
            }
            const next = [...stack, ref];
            return { resolution: res, members: membersOf(record).map((m) => expand(this.resolve(...qualifyMember(m, record.quest)), next)) };
        };
        return { root: expand(this.resolve(quest, id), []), findings };
    }

    /** The release todos `quest`/`id` belongs to — derived: a member of a release todo or of one of its release phase todos. */
    releasesOf(quest: string, id: string): LocatedTodo[] {
        const record = this.resolve(quest, id).record;
        return record ? [...(this.releases().get(todoRef(record)) ?? [])] : [];
    }

    private releases(): Map<string, LocatedTodo[]> {
        if (this.releaseIndex) { return this.releaseIndex; }
        const index = new Map<string, LocatedTodo[]>();
        const add = (member: string, release: LocatedTodo): void => {
            const list = index.get(member) ?? [];
            if (!list.some((r) => todoRef(r) === todoRef(release))) { list.push(release); }
            index.set(member, list);
        };
        for (const quest of this.source.quests()) {
            for (const release of this.liveEntries(quest)) {
                if (kindOf(release) !== 'release') { continue; }
                for (const m of membersOf(release)) {
                    const r = this.resolve(...qualifyMember(m, release.quest)).record;
                    if (!r) { continue; }
                    add(todoRef(r), release);
                    if (kindOf(r) !== 'release_phase') { continue; }
                    for (const pm of membersOf(r)) {
                        const pr = this.resolve(...qualifyMember(pm, r.quest)).record;
                        if (pr) { add(todoRef(pr), release); }
                    }
                }
            }
        }
        this.releaseIndex = index;
        return index;
    }

    /** The rules across todos and files, over `quests` (default all): see tom_todo_model's `TomTodoResolver.check`. */
    check(quests?: string[]): TodoFinding[] {
        const scope = quests ?? this.source.quests();
        const findings: TodoFinding[] = [];
        const cycles = new Set<string>();
        const groupsOf = new Map<string, LocatedTodo[]>();
        const releases = new Map<string, LocatedTodo[]>();
        for (const quest of scope) {
            findings.push(...this.questIndex(quest).errors);
            for (const e of this.liveEntries(quest)) {
                if (isPointer(e)) { findings.push(...this.resolve(quest, String(e.entry.id)).findings); continue; }
                if (kindOf(e) === 'release' && typeof e.entry.release === 'string') {
                    releases.set(e.entry.release, [...(releases.get(e.entry.release) ?? []), e]);
                }
                if (!hasMembers(e)) { continue; }
                for (const f of this.members(quest, String(e.entry.id)).findings) {
                    const key = [...(f.chain ?? [])].sort().join(',');
                    if (f.code === 'refCycle' && !cycles.has(key)) { cycles.add(key); findings.push(f); }
                }
                for (const m of membersOf(e)) {
                    const r = this.resolve(...qualifyMember(m, quest)).record;
                    if (r) { groupsOf.set(todoRef(r), [...(groupsOf.get(todoRef(r)) ?? []), e]); }
                }
                this.checkPhases(e, findings);
            }
        }
        for (const [release, todos] of releases) {
            if (todos.length < 2) { continue; }
            for (const t of todos) {
                findings.push({ code: 'releaseDuplicate', todo: todoRef(t), message: `the release ${release} has ${todos.length} release todos: ${todos.map(todoRef).join(', ')}` });
            }
        }
        for (const quest of scope) {
            for (const e of this.liveEntries(quest)) {
                if (isPointer(e)) { continue; }
                const holders = groupsOf.get(todoRef(e)) ?? [];
                if (kindOf(e) === 'release' && holders.length) {
                    findings.push({ code: 'releaseInGroup', todo: todoRef(e), message: `a release todo is a member of no group; it is in ${holders.map(todoRef).join(', ')}` });
                }
                if (kindOf(e) === 'release_phase' && (holders.length !== 1 || kindOf(holders[0]) !== 'release')) {
                    findings.push({ code: 'releasePhaseMembership', todo: todoRef(e), message: `a release phase todo is a member of exactly one release todo and of no other group; it is in ${holders.map(todoRef).join(', ') || 'none'}` });
                }
                if (hasMembers(e)) {
                    const of = this.releasesOf(quest, String(e.entry.id));
                    if (of.length > 1) {
                        findings.push({ code: 'groupInTwoReleases', todo: todoRef(e), message: `a group belongs to at most one release todo; it belongs to ${of.map(todoRef).join(', ')}` });
                    }
                }
            }
        }
        return findings;
    }

    private checkPhases(group: LocatedTodo, findings: TodoFinding[]): void {
        const phases = Array.isArray(group.entry.phases) ? group.entry.phases as unknown[] : [];
        if (!phases.length) { return; }
        const phaseOf = new Map<string, number>();
        const records = new Map<string, [number, LocatedTodo]>();
        phases.forEach((p, k) => {
            for (const m of Array.isArray(p) ? p.map(String) : []) {
                const r = this.resolve(...qualifyMember(m, group.quest)).record;
                if (r) { phaseOf.set(todoRef(r), k); records.set(m, [k, r]); }
            }
        });
        for (const [k, r] of records.values()) {
            for (const d of Array.isArray(r.entry.dependencies) ? (r.entry.dependencies as unknown[]).map(String) : []) {
                const dr = this.resolve(...qualifyMember(d, r.quest)).record;
                const dk = dr ? phaseOf.get(todoRef(dr)) : undefined;
                if (dr && dk !== undefined && dk >= k) {
                    findings.push({ code: 'phaseDependency', todo: todoRef(group), message: `${todoRef(r)} (phase ${k + 1}) depends on ${todoRef(dr)} (phase ${dk + 1}): a dependency points only to members of earlier phases` });
                }
            }
        }
    }
}

function stubTarget(t: LocatedTodo): string | undefined {
    if (t.entry.status !== 'cancelled') { return undefined; }
    const m = STUB_TITLE.exec(String(t.entry.title ?? ''));
    return m && m[1] === String(t.entry.id) ? m[2] : undefined;
}
