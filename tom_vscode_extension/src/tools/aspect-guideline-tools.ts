/**
 * Aspect guideline choices for agents (gsel4; design
 * `role_and_guideline_selector.vscode_extension.md`, P-6):
 *
 * - `tomAi_getAspectGuidelines` (read-only) lists the aspects of
 *   `_ai/aspect_guidelines/` with their choices, every level's stored choices
 *   for a context (quest, run, role, todo, queue item) and the effective
 *   selection up to a level, each aspect with the level it comes from. Its
 *   answer says aspect and choice (gsel16); the code below keeps the older
 *   identifiers (sections, options, `sectionDefault`), mapped at the boundary:
 *   the default level is `aspectDefault` in the answer and in `level`.
 * - {@link GUIDELINES_SCHEMA} and {@link guidelinesRefusal}: the `guidelines`
 *   argument of tomAi_createQuestTodo / tomAi_updateQuestTodo (the todo
 *   level), tomAi_addQueueItem / tomAi_updateQueueItem and
 *   tomAi_sendItemToQuest (the item level), checked against the aspects.
 *
 * Agents set the item and todo levels only; the window, run, quest default and
 * all-windows choices are the user's (the guideline selector).
 */

import type { SharedToolDefinition } from './shared-tool-registry';
import { ASPECT_LEVELS, resolveAspects, type AspectLevel, type AspectLevelChoices, type AspectSection } from '../utils/aspectGuidelines';
import { conditionEvaluator, type AspectConditionContext } from '../services/aspectGuidelinesStore';
import { aspectChoicesRefusal, choicesUpTo, normalizeAspectChoices } from '../utils/aspectChoices';
import { aspectMeetingText } from '../utils/aspectGuidelines';
import { chainKeyProblem, parseChainKey, type ChainHolder } from '../utils/aspectChainLevels';
import { isExtensionSetAspect } from '../utils/processSettings';

/** The `guidelines` argument: a map of aspect → choice or `remove`. */
export const GUIDELINES_SCHEMA = {
    guidelines: {
        type: ['object', 'null'],
        additionalProperties: { anyOf: [{ type: 'string' }, { type: 'array', items: { type: 'string' } }] },
        description: 'Guideline choices: an aspect (a folder of `_ai/aspect_guidelines/`) mapped to a choice\'s short name, a list of choices (replacing the levels below\'s; every entry with a leading "+": added to them, e.g. ["+react"]), or to "remove" (nothing is sent for that aspect). An aspect not named inherits from the levels above (quest default, window, run, role type, role, process type, package types; release, group and todo win over the item\'s). On a todo prefer "+choice" (added); a plain choice is a deliberate override. A release todo sets the levels below it with "group:<aspect>" and "todo:<aspect>" keys, a group with "todo:<aspect>" (a queue item takes none). Replaces the stored map as a whole; {} or null removes it. Aspects and choices: tomAi_getAspectGuidelines (`settable`).',
    },
} as const;

/** The aspect default level as the tool names it; the code's name is `sectionDefault`. */
export const ASPECT_DEFAULT_LEVEL = 'aspectDefault';

/** The levels as the tool names them, the highest first. */
export const TOOL_ASPECT_LEVELS: readonly string[] = ASPECT_LEVELS.map((l) => (l === 'sectionDefault' ? ASPECT_DEFAULT_LEVEL : l));

const toolLevel = (l: string | undefined): string | undefined => (l === 'sectionDefault' ? ASPECT_DEFAULT_LEVEL : l);

/** The sections of the store (undefined: none found or no `_ai` folder). */
export type AspectSectionsReader = () => { sections: AspectSection[]; problems: string[] } | undefined;

/** Who holds a `guidelines` map: a release todo, a group, a todo, or a queue item. */
export type GuidelinesHolder = ChainHolder | 'item';

/** The holder of a todo's `guidelines` (07_cex5): a release todo (`group_kind: release`), a group, else a todo. */
export function guidelinesHolderOf(todo: { group_kind?: unknown; status?: unknown; comprised_of?: unknown } | undefined): ChainHolder {
    if (todo?.group_kind === 'release') { return 'release'; }
    if (todo?.status === 'group' || (Array.isArray(todo?.comprised_of) && todo.comprised_of.length > 0)) { return 'group'; }
    return 'todo';
}

/**
 * Why `value` cannot be stored as guideline choices of `holder` (default a queue item): not a map of names, a
 * prefixed key its holder may not set (`group:<aspect>` and `todo:<aspect>` on a release todo, `todo:<aspect>` on a
 * group; 07_cex5), an aspect only the extension sets, or naming an aspect or choice the store does not have.
 * Undefined when it can; without a store only the form is checked.
 */
export function guidelinesRefusal(value: unknown, readSections: AspectSectionsReader | undefined, holder: GuidelinesHolder = 'item'): string | undefined {
    if (value === undefined || value === null) { return undefined; }
    if (typeof value !== 'object' || Array.isArray(value)) {
        return '`guidelines` must be an object mapping an aspect to a choice name, a list of choice names (replacing the levels below; all with a leading "+": added to them) or "remove".';
    }
    const map = value as Record<string, unknown>;
    const keyProblems = Object.keys(map).map((k) => (holder === 'item'
        ? (parseChainKey(k).level ? `"${k}": a queue item's guidelines name aspects only (prefixed keys belong to a release todo or a group)` : undefined)
        : chainKeyProblem(k, holder))).filter((p): p is string => !!p);
    if (keyProblems.length) { return `Guideline keys refused: ${keyProblems.join('; ')}.`; }
    const extensionSet = Object.keys(map).map((k) => parseChainKey(k).aspect).filter(isExtensionSetAspect);
    if (extensionSet.length) { return `The aspects ${extensionSet.map((a) => `"${a}"`).join(', ')} are set by the extension; no level may choose them.`; }
    // Each level's entries checked as one map (an own key and a prefixed key of one aspect are two entries).
    const byLevel = new Map<string, Record<string, unknown>>();
    for (const [k, v] of Object.entries(map)) {
        const { level, aspect } = parseChainKey(k);
        const m = byLevel.get(level ?? '') ?? {};
        m[aspect] = v;
        byLevel.set(level ?? '', m);
    }
    const store = readSections?.();
    for (const [level, m] of byLevel) {
        const prefix = level ? `${level}: ` : '';
        if (!store) {
            const clean = normalizeAspectChoices(m) ?? {};
            const bad = Object.keys(m).filter((k) => !(k in clean));
            if (bad.length) { return `Malformed guideline choices: ${bad.map((k) => `"${prefix}${k}"`).join(', ')} (aspect and choice names, no "/").`; }
            continue;
        }
        const refusal = aspectChoicesRefusal(m, store.sections);
        if (refusal) { return level ? `${refusal} (the "${level}:" entries)` : refusal; }
    }
    return undefined;
}

// ---------------------------------------------------------------- tomAi_getAspectGuidelines

export interface GetAspectGuidelinesInput {
    /** The level whose effective selection is answered (default `todo`: everything). */
    level?: string;
    questId?: string;
    run?: string;
    role?: string;
    todoId?: string;
    /** The group whose walk sends the todo (07_cex5): its and its release's guidelines; default the todo's group in the chain. */
    groupId?: string;
    itemId?: string;
    /** Answer the aspects a caller may set at this level (07_cex5): never an extension-set one. */
    settable?: string;
}

/** The levels `settable` takes. */
export const SETTABLE_LEVELS = ['release', 'group', 'todo', 'item', 'processType', 'packageType'] as const;

/** The context the levels were read for. */
export interface AspectLevelsContext {
    questId?: string;
    run?: string;
    role?: string;
    roleFrom?: string;
    roleType?: string;
    todoId?: string;
    groupId?: string;
    releaseId?: string;
    processType?: string;
    /** The package types of the todo's packages (07_cex6). */
    packageTypes?: string[];
    itemId?: string;
}

export interface AspectGuidelineToolsDeps {
    readSections: AspectSectionsReader;
    /** The aspect store's folder (shown). */
    folder(): string | undefined;
    /** Every level's choices for the context, and what the context resolved to. */
    levels(input: GetAspectGuidelinesInput): { levels: AspectLevelChoices; context: AspectLevelsContext; notes: string[]; packagesNamed?: boolean } | { error: string };
    /** The workspace level's files (gsel19): per folder, root first, the files that exist and its problems. */
    workspace?(): { files: Array<{ folder: string; md?: string; yaml?: string }>; sources: Record<string, string>; problems: string[] };
    /** What the conditions read for the context (gsel20); unset: the conditions are not evaluated. */
    conditions?(input: GetAspectGuidelinesInput, context: AspectLevelsContext): AspectConditionContext | undefined;
}

export function getAspectGuidelinesImpl(deps: AspectGuidelineToolsDeps, input: GetAspectGuidelinesInput): string {
    try {
        const asked = input.level === ASPECT_DEFAULT_LEVEL ? 'sectionDefault' : (input.level ?? 'todo');
        const level = asked as AspectLevel;
        if (!ASPECT_LEVELS.includes(level)) {
            return JSON.stringify({ ok: false, error: `Unknown level "${input.level}" (levels: ${TOOL_ASPECT_LEVELS.join(', ')}).` });
        }
        if (input.settable !== undefined && !(SETTABLE_LEVELS as readonly string[]).includes(input.settable)) {
            return JSON.stringify({ ok: false, error: `Unknown settable level "${input.settable}" (${SETTABLE_LEVELS.join(', ')}).` });
        }
        const store = deps.readSections() ?? { sections: [], problems: [] };
        const read = deps.levels(input);
        if ('error' in read) { return JSON.stringify({ ok: false, error: read.error }); }
        const cut = choicesUpTo(read.levels, level);
        const cond = deps.conditions?.(input, read.context);
        const resolved = resolveAspects(store.sections, cut, {
            ...(cond ? { evaluate: conditionEvaluator(store.sections, cut, cond) } : {}),
            ...(read.packagesNamed ? { packagesNamed: true } : {}),
        });
        return JSON.stringify({
            ok: true,
            folder: deps.folder(),
            aspects: store.sections.map((s) => ({
                id: s.id,
                label: s.label,
                placement: s.placement,
                ...(s.defaultOption ? { default: s.defaultOption } : {}),
                choices: s.options.map((o) => o.name),
                ...(s.packageBound ? { packageBound: true } : {}),
                ...(s.options.some((o) => o.when !== undefined) ? { when: Object.fromEntries(s.options.filter((o) => o.when !== undefined).map((o) => [o.name, o.when])) } : {}),
                ...(s.removeWhen !== undefined ? { removeWhen: s.removeWhen } : {}),
            })),
            ...(store.problems.length ? { problems: store.problems } : {}),
            context: read.context,
            levels: read.levels,
            ...((ws) => (ws && (ws.files.some((f) => f.md || f.yaml) || ws.problems.length) ? { workspace: ws } : {}))(deps.workspace?.()),
            level: toolLevel(level),
            selection: resolved.sections.map((r) => {
                const aspect = store.sections.find((s) => s.id === r.section);
                const sourceOf = (choice: string) => aspect?.options.find((o) => o.name === choice)?.source;
                const source = !r.removed && r.option ? sourceOf(r.option) : undefined;
                const conditions = r.chosen.filter((c) => c.when !== undefined);
                return {
                    aspect: r.section,
                    choice: r.removed ? 'remove' : (r.option ?? null),
                    ...(r.options.length > 1 ? { choices: r.options, files: Object.fromEntries(r.options.map((c) => [c, sourceOf(c)?.display ?? null])) } : {}),
                    from: toolLevel(r.from) ?? null,
                    ...(r.options.length > 1 ? { fromByChoice: Object.fromEntries(r.chosen.filter((c) => r.options.includes(c.option)).map((c) => [c.option, toolLevel(c.from)])) } : {}),
                    ...(source ? { file: source.display, ...(source.kind === 'file' ? { guidelineFile: true } : {}) } : {}),
                    ...(conditions.length || r.removeWhen ? {
                        conditional: r.conditional,
                        ...(conditions.length ? { conditions: conditions.map((c) => ({ choice: c.option, when: c.when, ...(c.holds !== undefined ? { holds: c.holds } : {}), ...(c.error ? { error: c.error } : {}) })) } : {}),
                        ...(r.removeWhen ? { removeWhen: r.removeWhen } : {}),
                    } : {}),
                };
            }),
            ...(resolved.ignored.length ? { ignored: resolved.ignored.map((i) => ({ level: toolLevel(i.level), aspect: i.section, choice: i.option })) } : {}),
            ...(resolved.meetings?.length ? { warnings: resolved.meetings.map(aspectMeetingText) } : {}),
            ...(input.settable ? {
                settable: {
                    level: input.settable,
                    ...(['release', 'group'].includes(input.settable) ? { prefixedKeys: input.settable === 'release' ? ['group:<aspect>', 'todo:<aspect>'] : ['todo:<aspect>'] } : {}),
                    ...(['release', 'group', 'todo'].includes(input.settable) ? { defaultForm: '+choice (added to the levels below); a plain choice replaces them' } : {}),
                    aspects: store.sections.filter((a) => !isExtensionSetAspect(a.id)).map((a) => ({
                        id: a.id, label: a.label, placement: a.placement, ...(a.defaultOption ? { default: a.defaultOption } : {}),
                        choices: a.options.map((o) => ({ name: o.name, ...((o as { description?: string }).description ? { description: (o as { description?: string }).description } : {}) })),
                    })),
                },
            } : {}),
            ...(read.notes.length ? { notes: read.notes } : {}),
        });
    } catch (err) {
        return JSON.stringify({ ok: false, error: (err as Error).message });
    }
}

export const GET_ASPECT_GUIDELINES_DESCRIPTION =
    'The guideline aspects (`_ai/aspect_guidelines/<aspect>/`) with their choices, every level\'s stored choices and the effective selection. ' +
    'Levels, lowest winning: aspectDefault, workspace, questDefault, window, run, roleType, role, processType (the top-level process\'s `guidelines` ' +
    'for the type running the prompt), packageTypes (of the todo\'s `scope.projects`), item, release (the release todo in the chain), group, todo. ' +
    'A release todo sets lower levels with `group:<aspect>` / `todo:<aspect>`, a group with `todo:<aspect>`. Context: `questId`, `run`, `role`, ' +
    '`todoId` (with its group — `groupId`, default the group holding it — and release), `itemId`. `level` cuts the selection (default `todo`). ' +
    '`settable` (release, group, todo, item, processType, packageType): the aspects a caller may set there. Response: `{ok, folder, aspects, context, ' +
    'levels, level, selection: [{aspect, choice, choices, from, file, conditional, conditions, removeWhen}], warnings? (alternatives that meet; both ' +
    'are sent), settable?, workspace?, ignored?, problems?, notes?}`. Agents set item and todo levels with `guidelines` on tomAi_addQueueItem / ' +
    'tomAi_updateQueueItem / tomAi_sendItemToQuest / tomAi_createQuestTodo / tomAi_updateQuestTodo.';

export function makeGetAspectGuidelinesTool(deps: () => AspectGuidelineToolsDeps): SharedToolDefinition<GetAspectGuidelinesInput> {
    return {
        name: 'tomAi_getAspectGuidelines',
        displayName: 'Get Aspect Guidelines',
        description: GET_ASPECT_GUIDELINES_DESCRIPTION,
        tags: ['guidelines', 'roles', 'quest', 'tom-ai-chat'],
        readOnly: true,
        inputSchema: {
            type: 'object',
            properties: {
                level: { type: 'string', enum: [...TOOL_ASPECT_LEVELS], description: 'The level whose effective selection is answered. Default `todo` (every level).' },
                questId: { type: 'string', description: 'The quest. Default: this window\'s.' },
                run: { type: 'string', description: 'The run whose choices are read. Default: the window\'s (an item\'s own run with `itemId`).' },
                role: { type: 'string', description: 'The role (a folder of `_ai/roles/`) whose and whose type\'s choices are read. Default: the todo\'s / item\'s, else the live role.' },
                todoId: { type: 'string', description: 'A todo of the quest: its choices and role, with its group\'s and release todo\'s.' },
                groupId: { type: 'string', description: 'The group whose walk sends the todo (default: the group holding it); alone, the group\'s own prompt (release + group).' },
                settable: { type: 'string', enum: [...SETTABLE_LEVELS], description: 'Answer the aspects a caller may set at this level, with their choices (never an extension-set aspect).' },
                itemId: { type: 'string', description: 'A queue item: its choices, run, role and todo.' },
            },
        },
        execute: async (input) => getAspectGuidelinesImpl(deps(), input ?? {}),
    };
}

// ---------------------------------------------------------------- live dependencies

/* eslint-disable @typescript-eslint/no-require-imports */
function liveDeps(): AspectGuidelineToolsDeps {
    const { WsPaths } = require('../utils/workspacePaths') as typeof import('../utils/workspacePaths');
    const { liveAspectStore, readAspectSections } = require('../services/aspectGuidelinesStore') as typeof import('../services/aspectGuidelinesStore');
    return {
        conditions: (input, context) => {
            const { promptFacts } = require('../services/aspectPromptFacts') as typeof import('../services/aspectPromptFacts');
            const { variableLookup } = require('../utils/variableResolver') as typeof import('../utils/variableResolver');
            /* eslint-disable @typescript-eslint/naming-convention -- dotted prompt-fact names */
            const facts = promptFacts({
                'prompt.kind': context.todoId ? 'todo' : context.itemId ? 'queue' : 'chat',
                'prompt.todo': context.todoId ?? '',
                'prompt.role': context.role ?? '',
                'prompt.roleType': context.roleType ?? '',
                'prompt.run': context.run ?? '',
                'prompt.quest': context.questId ?? '',
                'prompt.processType': context.processType ?? '',
                'prompt.packages': context.packageTypes?.join(',') ?? '',
            });
            /* eslint-enable @typescript-eslint/naming-convention */
            return { facts, lookup: variableLookup(), log: (m) => { console.warn(`[aspect guidelines] ${m}`); } };
        },
        workspace: () => {
            const ws = (require('../services/workspaceAspects') as typeof import('../services/workspaceAspects')).liveWorkspaceAspects();
            return {
                files: ws.folders.map((f) => ({ folder: f.rel, ...(f.md ? { md: f.md } : {}), ...(f.yaml ? { yaml: f.yaml } : {}) })),
                sources: ws.sources,
                problems: ws.problems,
            };
        },
        folder: () => liveAspectStore().dir,
        readSections: () => {
            const { dir, layers } = liveAspectStore();
            return dir ? readAspectSections(dir, layers) : undefined;
        },
        levels: (input) => {
            const levelsMod = require('../services/aspectChoiceLevels') as typeof import('../services/aspectChoiceLevels');
            const { PromptQueueManager } = require('../managers/promptQueueManager') as typeof import('../managers/promptQueueManager');
            const { findTodoRecordById } = require('../managers/questTodoManager') as typeof import('../managers/questTodoManager');
            const { livePromptRole } = require('../services/queueRoleContext') as typeof import('../services/queueRoleContext');
            const quest = input.questId || WsPaths.getWorkspaceQuestId();
            const notes: string[] = [];
            const manager = PromptQueueManager.instance;
            let queued: import('../utils/promptRole').QueueRoleSource | undefined;
            let chainContext: { groupId?: string; releaseId?: string } = {};
            let run = input.run;
            if (input.itemId) {
                const item = manager.getById(input.itemId);
                if (!item) { return { error: `No queue item "${input.itemId}" in this window's queue (tomAi_listQueue).` }; }
                queued = manager.stageRoleSource(item, 'main');
                run = run ?? item.run;
                if (input.run && input.run !== item.run) { queued = { ...queued, runGuidelines: normalizeAspectChoices(manager.runQueueSettings(input.run).guidelines) }; }
            } else if (input.todoId || input.groupId) {
                const todo = quest && input.todoId ? findTodoRecordById(quest, input.todoId) : undefined;
                if (input.todoId && !todo) { return { error: `No todo "${input.todoId}" in quest "${quest}" (tomAi_listQuestTodos).` }; }
                // The chain (07_cex5): the group (given, else the one holding the todo) and the release todo above it.
                const { liveTodoSource } = require('../services/todoResolverLive') as typeof import('../services/todoResolverLive');
                const resolverModule = require('../utils/todoResolver') as typeof import('../utils/todoResolver');
                const { chainSourceOf, groupHolding } = require('../utils/aspectChainLevels') as typeof import('../utils/aspectChainLevels');
                const source = liveTodoSource();
                const resolver = new resolverModule.TodoResolver(source);
                const groupId = input.groupId ?? (input.todoId && quest ? groupHolding(resolver, source.quests(), quest, input.todoId) : undefined);
                const chain = chainSourceOf(resolver, source.quests(), { quest: quest ?? '', ...(input.todoId ? { todoId: input.todoId } : {}), ...(groupId ? { groupId } : {}) });
                const { release, group, todo: _t, ...fields } = chain;
                chainContext = { ...(group ? { groupId: group } : {}), ...(release ? { releaseId: release } : {}) };
                queued = {
                    ...(todo?.role ? { todoRole: todo.role } : {}),
                    ...fields,
                    ...(input.todoId ? {} : { stage: 'group-start' as const }),
                    ...(normalizeAspectChoices(manager.runQueueSettings(run).guidelines) ? { runGuidelines: normalizeAspectChoices(manager.runQueueSettings(run).guidelines) } : {}),
                };
            }
            const role = input.role
                ? { role: input.role, from: 'argument' }
                : queued ? livePromptRole(queued) : livePromptRole();
            const levels = levelsMod.gatherAspectChoices({ questId: quest, run, role: role.role, queued });
            const roles = levelsMod.roleLevelChoices(role.role);
            notes.push(...roles.notes);
            const packages = levelsMod.packageTypeLevel(queued?.todoProjects);
            notes.push(...packages.notes);
            return {
                levels,
                ...(levelsMod.promptNamesPackages(queued) ? { packagesNamed: true } : {}),
                context: {
                    ...(quest ? { questId: quest } : {}),
                    ...(run ? { run } : {}),
                    ...(role.role ? { role: role.role, roleFrom: role.from } : {}),
                    ...(roles.roleTypeName ? { roleType: roles.roleTypeName } : {}),
                    ...(input.todoId ? { todoId: input.todoId } : {}),
                    ...chainContext,
                    ...(queued?.processType ? { processType: queued.processType } : {}),
                    ...(packages.types.length ? { packageTypes: packages.types } : {}),
                    ...(input.itemId ? { itemId: input.itemId } : {}),
                },
                notes,
            };
        },
    };
}
/* eslint-enable @typescript-eslint/no-require-imports */

/** The live `guidelines` check: against `_ai/aspect_guidelines/`. */
export function liveGuidelinesRefusal(value: unknown): string | undefined {
    return guidelinesRefusal(value, liveSectionsReader);
}

/**
 * The alternatives that meet in the effective choices of a todo or queue item (07_cex5): what the setting tools
 * answer after a write (both texts are sent).
 */
export function liveGuidelineWarnings(input: Pick<GetAspectGuidelinesInput, 'questId' | 'todoId' | 'itemId'>): string[] {
    const answer = JSON.parse(getAspectGuidelinesImpl(liveDeps(), input)) as { ok: boolean; warnings?: string[] };
    return answer.ok ? answer.warnings ?? [] : [];
}

/** The live sections reader (`_ai/aspect_guidelines/`). */
export const liveSectionsReader: AspectSectionsReader = () => {
    try { return liveDeps().readSections(); } catch { return undefined; }
};

export const GET_ASPECT_GUIDELINES_TOOL = makeGetAspectGuidelinesTool(liveDeps);

// eslint-disable-next-line @typescript-eslint/no-explicit-any
export const ASPECT_GUIDELINE_TOOLS: SharedToolDefinition<any>[] = [
    GET_ASPECT_GUIDELINES_TOOL,
];
