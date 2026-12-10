/**
 * The revisioning mode of a queued unit (collab_execution 06_cex1, the release model of the idea release_cycles,
 * DP-part-cex-rework-1): where a unit's code is worked on.
 *
 * - **`main`**: on the main branch; there is no parallel release development in the code (a limitation the quest
 *   accepts when it chooses it).
 * - **`releasebranch-strict`** / **`releasebranch-free`**: on the release's branch `release/<version>`
 *   (06_cex2); strict and free differ in how leases are claimed (06_cex5). There are no unit branches inside a
 *   release.
 *
 * **The levels** ({@link resolveRevisioningMode}), the first that sets a known mode wins: the release todo (the queued
 * one, or the one up the queued unit's chain), the queued group, the queued todo (when queued alone), then the quest's
 * (`revisioning_mode` of `extension_config.<quest>.yaml`), else `main`. A member's own value inside a queued unit is
 * not applied (DP-502). A value that is no mode (the old `featurebranch-*`) is skipped and reported.
 *
 * **The release:** a release run (`rel-<product>-<major>_<minor>_<patch>`) queuing the unit names it, else the release
 * todo up its chain. In a `releasebranch-*` mode the unit works on that release's branch; a unit outside every release
 * in such a mode is refused before it starts ({@link ResolvedRevisioningMode.missingRelease}).
 *
 * Pure.
 */

/* eslint-disable @typescript-eslint/naming-convention -- `revisioning_mode`, `group_kind`: the todo schema's YAML keys */

import { parseReleaseRunName } from './processRuns';

/** The revisioning modes. */
export const REVISIONING_MODE_VALUES = ['main', 'releasebranch-strict', 'releasebranch-free'] as const;
export type RevisioningModeValue = (typeof REVISIONING_MODE_VALUES)[number];

/** The mode when nothing sets one. */
export const DEFAULT_REVISIONING_MODE: RevisioningModeValue = 'main';

/** The quest's key in `extension_config.<quest>.yaml`. */
export const QUEST_REVISIONING_MODE_KEY = 'revisioning_mode';

/** The built-in chat variables the mode is given to every prompt as. */
export const REVISIONING_MODE_VARIABLE = 'revisioning-mode';
export const REVISIONING_MODE_SOURCE_VARIABLE = 'revisioning-mode-source';

/** Where a unit's mode came from. */
export type RevisioningModeSource = 'release-todo' | 'group' | 'todo' | 'quest' | 'default';

/** A todo as the resolver reads it. */
export interface ModeTodo {
    id: string;
    revisioning_mode?: string;
    group_kind?: string;
    /** A release todo's release: `<product>@<version>`, or a version. */
    release?: string;
}

/** What is queued: the unit and the groups up its chain, nearest first (the unit itself not among them). */
export interface ModeUnit {
    kind: 'todo' | 'group' | 'prompt';
    todo?: ModeTodo;
    chain?: readonly ModeTodo[];
}

/** The release a unit belongs to. */
export interface UnitRelease {
    version: string;
    product?: string;
    /** A release run queues the unit, or a release todo holds it. */
    from: 'release-run' | 'release-todo';
    /** The run or the release todo. */
    name: string;
}

export interface ResolvedRevisioningMode {
    mode: RevisioningModeValue;
    source: RevisioningModeSource;
    /** The todo whose value decided (sources release-todo, group, todo). */
    from?: string;
    /** Values that are no mode, skipped: where and what. */
    ignored?: Array<{ level: RevisioningModeSource; id?: string; value: string }>;
    /** The release the unit belongs to, when it belongs to one. */
    release?: UnitRelease;
    /** The branch the unit's code is worked on: `release/<version>` in a `releasebranch-*` mode. */
    branch?: string;
    /** In a `releasebranch-*` mode outside every release: why the unit cannot start. */
    missingRelease?: string;
}

/** Whether `value` is a revisioning mode. */
export function isRevisioningMode(value: unknown): value is RevisioningModeValue {
    return typeof value === 'string' && (REVISIONING_MODE_VALUES as readonly string[]).includes(value);
}

/** The quest's effective mode: its value when it is a mode, else the default (`main`). */
export function effectiveQuestMode(value: string | undefined): RevisioningModeValue {
    return isRevisioningMode(value?.trim()) ? value!.trim() as RevisioningModeValue : DEFAULT_REVISIONING_MODE;
}

/** Whether `mode` works on a release branch. */
export function isReleaseBranchMode(mode: string): boolean {
    return mode === 'releasebranch-strict' || mode === 'releasebranch-free';
}

/** Whether a todo is a release todo (the release's group or one of its phases). */
export function isReleaseTodo(todo: Pick<ModeTodo, 'group_kind'> | undefined): boolean {
    return todo?.group_kind === 'release' || todo?.group_kind === 'release_phase';
}

/** A release todo's release: its `release` (`<product>@<version>`, or a version); undefined when it names none. */
export function releaseOfTodo(todo: ModeTodo): UnitRelease | undefined {
    const value = todo.release?.trim();
    if (!value) { return undefined; }
    const at = value.lastIndexOf('@');
    const version = at >= 0 ? value.slice(at + 1) : value;
    if (!/^\d+\.\d+\.\d+/.test(version)) { return undefined; }
    return { version, ...(at > 0 ? { product: value.slice(0, at) } : {}), from: 'release-todo', name: todo.id };
}

/**
 * The mode of a queued `unit` (see the module comment): `questMode` is the quest's value (unknown or unset: `main`),
 * `run` the run that queues the unit (a release run names its release).
 */
export function resolveRevisioningMode(unit: ModeUnit, questMode: string | undefined, run?: string): ResolvedRevisioningMode {
    const ignored: NonNullable<ResolvedRevisioningMode['ignored']> = [];
    const own = unit.todo;
    const releaseTodo = own && isReleaseTodo(own) ? own : (unit.chain ?? []).find(isReleaseTodo);
    const levels: Array<{ level: RevisioningModeSource; todo?: ModeTodo }> = [
        { level: 'release-todo', todo: releaseTodo },
        { level: 'group', todo: unit.kind === 'group' && own && own !== releaseTodo ? own : undefined },
        { level: 'todo', todo: unit.kind === 'todo' && own && own !== releaseTodo ? own : undefined },
    ];
    let picked: Pick<ResolvedRevisioningMode, 'mode' | 'source' | 'from'> | undefined;
    for (const l of levels) {
        const value = l.todo?.revisioning_mode?.trim();
        if (!value) { continue; }
        if (!isRevisioningMode(value)) { ignored.push({ level: l.level, id: l.todo!.id, value }); continue; }
        picked = { mode: value, source: l.level, from: l.todo!.id };
        break;
    }
    if (!picked) {
        const q = questMode?.trim();
        if (q && !isRevisioningMode(q)) { ignored.push({ level: 'quest', value: q }); }
        picked = q && isRevisioningMode(q) ? { mode: q, source: 'quest' } : { mode: DEFAULT_REVISIONING_MODE, source: 'default' };
    }
    const fromRun = run ? parseReleaseRunName(run) : undefined;
    const release: UnitRelease | undefined = fromRun
        ? { version: fromRun.version, product: fromRun.product, from: 'release-run', name: run! }
        : releaseTodo ? releaseOfTodo(releaseTodo) ?? undefined : undefined;
    const out: ResolvedRevisioningMode = { ...picked, ...(ignored.length ? { ignored } : {}), ...(release ? { release } : {}) };
    if (isReleaseBranchMode(picked.mode)) {
        if (release) {
            out.branch = releaseBranchOf(release.version);
        } else {
            out.missingRelease = `the revisioning mode ${picked.mode} (${describeSource(out)}) works on a release branch, but ${unitLabel(unit)} belongs to no release: no release todo up its chain and no release run queuing it. Queue it in its release's run, put it into a release, or set the mode main.`;
        }
    }
    return out;
}

/** The release branch of `version`: `release/<version>`. */
export function releaseBranchOf(version: string): string {
    return `release/${version}`;
}

/** Where a mode came from, for a message: `quest`, `the group g1`, … */
export function describeSource(r: Pick<ResolvedRevisioningMode, 'source' | 'from'>): string {
    switch (r.source) {
        case 'release-todo': return `from the release todo ${r.from}`;
        case 'group': return `from the group ${r.from}`;
        case 'todo': return `from the todo ${r.from}`;
        case 'quest': return 'the quest\'s';
        default: return 'the default';
    }
}

function unitLabel(unit: ModeUnit): string {
    return unit.todo ? `the ${unit.kind === 'group' ? 'group' : 'todo'} ${unit.todo.id}` : 'the queued prompt';
}

/**
 * Why a process declaring `processModes` may not run a unit of mode `resolved` (BP-8); undefined when it may (no
 * declared mode, or the unit's among them).
 */
export function processModeMismatch(process: string, processModes: readonly string[], resolved: Pick<ResolvedRevisioningMode, 'mode' | 'source' | 'from'>): string | undefined {
    if (!processModes.length || processModes.includes(resolved.mode)) { return undefined; }
    return `the process ${process} works in the revisioning mode${processModes.length > 1 ? 's' : ''} ${processModes.join(', ')}, but the unit's mode is ${resolved.mode} (${describeSource(resolved)})`;
}

/**
 * The unit's chain of groups up from `unit` (nearest first), through `lookup` (a todo's mode fields and the groups it
 * is a member of); cycles and other quests' missing todos are passed.
 */
export function modeChainOf(
    unit: { quest: string; id: string },
    lookup: (quest: string, id: string) => (ModeTodo & { partOf: readonly string[] }) | undefined,
): { todo?: ModeTodo; chain: ModeTodo[] } {
    const first = lookup(unit.quest, unit.id);
    if (!first) { return { chain: [] }; }
    const chain: ModeTodo[] = [];
    const seen = new Set<string>([`${unit.quest}/${unit.id}`]);
    let level: Array<{ quest: string; id: string }> = refsOf(unit.quest, first.partOf);
    while (level.length && chain.length < 64) {
        const next: Array<{ quest: string; id: string }> = [];
        for (const t of level) {
            const key = `${t.quest}/${t.id}`;
            if (seen.has(key)) { continue; }
            seen.add(key);
            const rec = lookup(t.quest, t.id);
            if (!rec) { continue; }
            const { partOf, ...todo } = rec;
            chain.push(todo);
            next.push(...refsOf(t.quest, partOf));
        }
        level = next;
    }
    const { partOf: _p, ...todo } = first;
    return { todo, chain };
}

function refsOf(quest: string, partOf: readonly string[]): Array<{ quest: string; id: string }> {
    return partOf.map((ref) => {
        const slash = ref.indexOf('/');
        return slash > 0 ? { quest: ref.slice(0, slash), id: ref.slice(slash + 1) } : { quest, id: ref };
    });
}
