/**
 * The automatic and chain levels of the aspect guidelines (collab_execution 07_cex5, part guidelines): the values of
 * the levels **process type**, **package types**, **release** and **group** a prompt gets, and the warning when two
 * alternatives of one aspect meet. The order of all levels is `ASPECT_LEVELS` (utils/aspectGuidelines.ts):
 * aspect default → workspace → quest default → window → run → role type → role → process type → package types →
 * queue item → release → group → todo.
 *
 * - **Process type** ({@link processTypeLevel}): the top-level process's `guidelines` entry for the type of the
 *   process running the prompt (`release`, `group`, `todo`, `prompt`; utils/processSettings.ts); a nested process's
 *   own entry only for aspects the levels below it do not name.
 * - **Package types** ({@link packageTypesLevel}): the union of the choices of the types of the todo's packages — a
 *   choice named by two types once; two types choosing different choices of one aspect meet ({@link
 *   AlternativeWarning}).
 * - **Release, group, todo** ({@link chainLevels}): the `guidelines` maps of the release todo in the chain, of the
 *   group whose walk or loop sends the member, and of the todo. A release sets the levels below it with prefixed keys
 *   (`group:<aspect>`, `todo:<aspect>`), a group with `todo:<aspect>`; such an entry applies at that level before
 *   the level's own entry (the own one combined over it). What a prompt gets ({@link ChainScope}): a todo's prompt
 *   release + group + todo, a group-level prompt (its start, its end, a group process's own step) release + group, a
 *   release-level prompt the release's only.
 * - **`guidelines_text`** ({@link chainGuidelinesText}): the texts of release, group and todo, in that order, sent
 *   after the aspect guidelines.
 *
 * Pure.
 */

import { ASPECT_REMOVE, combineAspectEntries, formatAspectValue, isAspectName, parseAspectValue, type AspectChoiceValue } from './aspectGuidelines';
import type { GuidelineProcessType } from './processSettings';
import type { ProcessInputKind } from './processDefinition';
import { releaseInChain } from './todoFieldPlaceholders';
import { qualifyMember, todoRef, type TodoResolver } from './todoResolver';

/** One level's choices (utils/aspectChoices.ts AspectChoices; repeated here to keep this module free of it). */
export type ChainChoices = Record<string, AspectChoiceValue>;

/** The levels a todo's `guidelines` map may set with a prefix, by the kind of the todo holding it. */
export const CHAIN_PREFIXES = { release: ['group', 'todo'], group: ['todo'], todo: [] } as const;

/** The holder of a `guidelines` map in the chain. */
export type ChainHolder = keyof typeof CHAIN_PREFIXES;

/** A key of a `guidelines` map: its own aspect, or `<level>:<aspect>` for a level below. */
export function parseChainKey(key: string): { level?: 'group' | 'todo'; aspect: string } {
    const m = /^(group|todo):(.+)$/.exec(key);
    return m ? { level: m[1] as 'group' | 'todo', aspect: m[2] } : { aspect: key };
}

/** Why a `guidelines` key cannot be stored on a todo of kind `holder`; undefined when it can. */
export function chainKeyProblem(key: string, holder: ChainHolder): string | undefined {
    const { level, aspect } = parseChainKey(key);
    if (!isAspectName(aspect) || aspect.includes(':')) { return `"${key}" is no aspect name`; }
    if (!level) { return undefined; }
    const allowed: readonly string[] = CHAIN_PREFIXES[holder];
    if (allowed.includes(level)) { return undefined; }
    const by = holder === 'todo' ? 'a todo sets no level below it' : `a ${holder} todo sets ${allowed.map((l) => `"${l}:"`).join(' and ')} only`;
    return `"${key}": ${by} (prefixed keys: "group:<aspect>" and "todo:<aspect>" on a release todo, "todo:<aspect>" on a group)`;
}

/** The entries of `map` for `level` (`undefined`: its own, unprefixed ones). */
export function chainEntries(map: ChainChoices | undefined, level: 'group' | 'todo' | undefined): ChainChoices {
    const out: ChainChoices = {};
    for (const [key, value] of Object.entries(map ?? {})) {
        const k = parseChainKey(key);
        if (k.level === level) { out[k.aspect] = value; }
    }
    return out;
}

/** `upper` combined over `lower`, per aspect (a remove or a replacing value decides, an adding one adds). */
export function combineChoices(lower: ChainChoices | undefined, upper: ChainChoices | undefined): ChainChoices {
    const out: ChainChoices = { ...(lower ?? {}) };
    for (const [aspect, value] of Object.entries(upper ?? {})) {
        const up = parseAspectValue(value);
        if (!up) { continue; }
        const low = out[aspect] !== undefined ? parseAspectValue(out[aspect]) : undefined;
        // Nothing below it: the value as written.
        out[aspect] = low ? formatAspectValue(combineAspectEntries(low, up)) : value;
    }
    return out;
}

/** Which levels of the chain a prompt gets: a todo's (release + group + todo), a group's (release + group), a release's. */
export type ChainScope = 'todo' | 'group' | 'release';

/** The chain's maps, as the todos store them (prefixed keys included). */
export interface ChainMaps {
    release?: ChainChoices;
    group?: ChainChoices;
    todo?: ChainChoices;
}

/** The release, group and todo levels of a prompt of scope `scope`; a level without entries is left out. */
export function chainLevels(maps: ChainMaps, scope: ChainScope): { release?: ChainChoices; group?: ChainChoices; todo?: ChainChoices } {
    const nonEmpty = (c: ChainChoices): ChainChoices | undefined => (Object.keys(c).length ? c : undefined);
    const release = nonEmpty(chainEntries(maps.release, undefined));
    if (scope === 'release') { return release ? { release } : {}; }
    const group = nonEmpty(combineChoices(chainEntries(maps.release, 'group'), chainEntries(maps.group, undefined)));
    const out = { ...(release ? { release } : {}), ...(group ? { group } : {}) };
    if (scope === 'group') { return out; }
    const fromAbove = combineChoices(chainEntries(maps.release, 'todo'), chainEntries(maps.group, 'todo'));
    const todo = nonEmpty(combineChoices(fromAbove, chainEntries(maps.todo, undefined)));
    return { ...out, ...(todo ? { todo } : {}) };
}

/** The scope of a prompt: the process type running it, else its group stage, else a todo's. */
export function chainScopeOf(processType: GuidelineProcessType | undefined, stage: string | undefined): ChainScope {
    if (processType === 'release') { return 'release'; }
    if (processType === 'group' || stage === 'group-start' || stage === 'group-end') { return 'group'; }
    return 'todo';
}

/** The texts a prompt gets after its aspect guidelines: release, group and todo, those of its scope, joined by an empty line. */
export function chainGuidelinesText(texts: { release?: string; group?: string; todo?: string }, scope: ChainScope, opts: { groupTextInPrompt?: boolean } = {}): string {
    const parts = [
        texts.release,
        scope !== 'release' && !opts.groupTextInPrompt ? texts.group : undefined,
        scope === 'todo' ? texts.todo : undefined,
    ];
    return parts.map((t) => t?.trim() ?? '').filter((t) => t).join('\n\n');
}

// ---------------------------------------------------------------- process type

/** The process type of a process with input kind `kind` (an issue process is a prompt process). */
export function guidelineProcessTypeOf(kind: ProcessInputKind | undefined): GuidelineProcessType {
    return kind === 'release-todo' ? 'release' : kind === 'group' ? 'group' : kind === 'todo' ? 'todo' : 'prompt';
}

/**
 * The process-type level: `levels` the process stack bottom to top (each its definition's `guidelines`), `type` the
 * type of the running (top) level's process. The bottom's entry for `type`, then each level above only for the
 * aspects not named yet. Undefined when none names one.
 */
export function processTypeLevel(levels: ReadonlyArray<{ guidelines?: Partial<Record<GuidelineProcessType, ChainChoices>> }>, type: GuidelineProcessType): ChainChoices | undefined {
    const out: ChainChoices = {};
    for (const l of levels) {
        for (const [aspect, value] of Object.entries(l.guidelines?.[type] ?? {})) {
            if (!(aspect in out)) { out[aspect] = value; }
        }
    }
    return Object.keys(out).length ? out : undefined;
}

// ---------------------------------------------------------------- package types

/** Two alternatives of one aspect that meet: both are sent. */
export interface AlternativeWarning {
    aspect: string;
    /** The choices that meet, each with where it comes from (a level, or a package type). */
    choices: Array<{ choice: string; from: string }>;
}

/** The warning as one line: *aspect commit: per-group (group) meets none (processType); both texts are sent*. */
export function alternativeWarningText(w: AlternativeWarning): string {
    const [first, ...rest] = w.choices;
    return `aspect ${w.aspect}: ${first.choice} (${first.from}) meets ${rest.map((c) => `${c.choice} (${c.from})`).join(', ')}; both texts are sent`;
}

/**
 * The package-types level: per type its choices (`choicesOf`, undefined when the type has none), their union — every
 * choice a type names, once; an aspect only `remove`d by every type that names it is removed. Types meet on an aspect
 * when no single one of them chose every choice sent.
 */
export function packageTypesLevel(types: readonly string[], choicesOf: (type: string) => ChainChoices | undefined): { choices?: ChainChoices; warnings: AlternativeWarning[] } {
    const byAspect = new Map<string, Array<{ type: string; choices: string[] | 'remove' }>>();
    for (const type of types) {
        for (const [aspect, value] of Object.entries(choicesOf(type) ?? {})) {
            const entry = parseAspectValue(value);
            if (!entry) { continue; }
            const list = byAspect.get(aspect) ?? [];
            list.push({ type, choices: entry.kind === 'remove' ? 'remove' : entry.choices });
            byAspect.set(aspect, list);
        }
    }
    const choices: ChainChoices = {};
    const warnings: AlternativeWarning[] = [];
    for (const [aspect, list] of byAspect) {
        const named = list.filter((l) => l.choices !== 'remove') as Array<{ type: string; choices: string[] }>;
        if (!named.length) { choices[aspect] = ASPECT_REMOVE; continue; }
        const union = [...new Set(named.flatMap((l) => l.choices))];
        choices[aspect] = union.map((c) => `+${c}`);
        const distinct = new Map<string, string>();
        for (const l of named) { for (const c of l.choices) { if (!distinct.has(c)) { distinct.set(c, `package type ${l.type}`); } } }
        // They meet when no single type chose everything that is sent (`dart: packages` beside `flutter: [packages, flutter]` does not).
        if (distinct.size > 1 && !named.some((l) => union.every((c) => l.choices.includes(c)))) {
            warnings.push({ aspect, choices: [...distinct].map(([choice, from]) => ({ choice, from })) });
        }
    }
    return { ...(Object.keys(choices).length ? { choices } : {}), warnings };
}

/** The natures the listing gives every project that say nothing about its kind. */
export const NON_TYPE_NATURES: ReadonlySet<string> = new Set(['git', 'buildkit']);

/** A listed project's package types: its language and its natures, standard and custom, without {@link NON_TYPE_NATURES}. */
export function projectPackageTypes(project: { language?: string; type?: string; natures?: readonly string[] }): string[] {
    const all = [project.language, project.type, ...(project.natures ?? [])].filter((t): t is string => typeof t === 'string' && t !== '' && !NON_TYPE_NATURES.has(t));
    return [...new Set(all)];
}

// ---------------------------------------------------------------- the chain's records

/** The guideline fields of the chain a prompt works on, as the stage's role source carries them (utils/promptRole.ts). */
export interface ChainSource {
    releaseGuidelines?: ChainChoices;
    groupGuidelines?: ChainChoices;
    todoGuidelines?: ChainChoices;
    guidelinesTexts?: { release?: string; group?: string; todo?: string };
    todoProjects?: string[];
    /** The records found, `<quest>/<id>`. */
    release?: string;
    group?: string;
    todo?: string;
}

const guidelinesOf = (entry: Record<string, unknown> | undefined): ChainChoices | undefined => {
    const g = entry?.guidelines;
    if (!g || typeof g !== 'object' || Array.isArray(g)) { return undefined; }
    const out: ChainChoices = {};
    for (const [k, v] of Object.entries(g as Record<string, unknown>)) {
        if (typeof v === 'string' || (Array.isArray(v) && v.every((x) => typeof x === 'string'))) { out[k] = v as AspectChoiceValue; }
    }
    return Object.keys(out).length ? out : undefined;
};
const textOf = (entry: Record<string, unknown> | undefined): string | undefined =>
    typeof entry?.guidelines_text === 'string' && entry.guidelines_text.trim() ? entry.guidelines_text : undefined;
const projectsOf = (entry: Record<string, unknown> | undefined): string[] | undefined => {
    const scope = entry?.scope as { projects?: unknown } | undefined;
    const p = Array.isArray(scope?.projects) ? (scope!.projects as unknown[]).filter((x): x is string => typeof x === 'string' && x.trim() !== '') : [];
    return p.length ? p : undefined;
};

/**
 * The chain of a prompt found from the todos (the same with and without a process): the todo it works on, the group
 * whose walk or loop sends it (`groupId`; a group's own start or end prompt names the group alone), and the release
 * todo in the chain — the nearest group with `group_kind: release` up from the group, else from the todo, through
 * pointers and across quests (utils/todoFieldPlaceholders.ts releaseInChain). `todoId` and `groupId` are `<id>` of
 * `quest` or `<quest>/<id>`.
 */
export function chainSourceOf(resolver: TodoResolver, quests: readonly string[], src: { quest: string; todoId?: string; groupId?: string }): ChainSource {
    const at = (ref: string): [string, string] => qualifyMember(ref, src.quest);
    const todo = src.todoId ? resolver.resolve(...at(src.todoId)).record : undefined;
    const group = src.groupId ? resolver.resolve(...at(src.groupId)).record : undefined;
    const from = group ?? todo;
    let release = from ? releaseInChain(resolver, quests, from.quest, String(from.entry.id)) : undefined;
    // A release todo walked as a group is the release, not a group of it.
    const groupIsRelease = !!group && !!release && todoRef(release) === todoRef(group);
    if (release && todo && todoRef(release) === todoRef(todo)) { release = undefined; }
    const releaseEntry = release?.entry;
    const groupEntry = groupIsRelease ? undefined : group?.entry;
    const texts = { release: textOf(releaseEntry), group: textOf(groupEntry), todo: textOf(todo?.entry) };
    const releaseGuidelines = guidelinesOf(releaseEntry);
    const groupGuidelines = guidelinesOf(groupEntry);
    const todoGuidelines = guidelinesOf(todo?.entry);
    const todoProjects = projectsOf(todo?.entry);
    return {
        ...(releaseGuidelines ? { releaseGuidelines } : {}),
        ...(groupGuidelines ? { groupGuidelines } : {}),
        ...(todoGuidelines ? { todoGuidelines } : {}),
        ...(texts.release || texts.group || texts.todo ? { guidelinesTexts: Object.fromEntries(Object.entries(texts).filter(([, v]) => v)) } : {}),
        ...(todoProjects ? { todoProjects } : {}),
        ...(release ? { release: todoRef(release) } : {}),
        ...(group && !groupIsRelease ? { group: todoRef(group) } : {}),
        ...(todo ? { todo: todoRef(todo) } : {}),
    };
}

/**
 * The group a todo is a member of, for a reader with no walk to tell (tomAi_getAspectGuidelines with `todoId`): the
 * first live group of `quests`, release todos and their phases excluded, whose `comprised_of`, resolved through
 * pointers, holds the todo's record. Undefined when it is in none.
 */
export function groupHolding(resolver: TodoResolver, quests: readonly string[], quest: string, id: string): string | undefined {
    const record = resolver.resolve(quest, id).record;
    if (!record) { return undefined; }
    const target = todoRef(record);
    for (const q of quests) {
        for (const g of resolver.liveEntries(q)) {
            if (typeof g.entry.ref === 'string' || g.entry.group_kind === 'release' || g.entry.group_kind === 'release_phase') { continue; }
            const members = Array.isArray(g.entry.comprised_of) ? (g.entry.comprised_of as unknown[]).map(String) : [];
            if (members.some((m) => { const r = resolver.resolve(...qualifyMember(m, g.quest)).record; return !!r && todoRef(r) === target; })) {
                return todoRef(g);
            }
        }
    }
    return undefined;
}
