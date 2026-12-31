/**
 * The review setting at its levels and the review todo (collab_execution 07_cex9; the rules: utils/reviewSetting.ts).
 *
 * - {@link resolveReviewFor}: the effective setting of a group or a single todo a run starts — the todo's or group's
 *   own `review`, the release todo in the chain, a running process's override of the run, the run, the quest, the
 *   workspace, the built-in.
 * - {@link ensureReviewTodo}: called when a group's work starts — by the GROUP walk (managers/promptQueueManager.ts),
 *   the manual way's group items (08_cex11) and the process loop entering a group (services/queuedProcessService.ts)
 *   — so all add the review todo identically: once, as the group's last member, before a merge todo.
 *
 * Everything outside comes through {@link ReviewPorts}; {@link liveReviewPorts} binds the todo store, the queue's run
 * settings, the configuration and the process settings runtime.
 */

import { MERGE_TODO_TAG } from '../utils/branchPlan';
import { planReviewTodo, resolveReviewSetting, type ResolvedReview, type ReviewLevels, type ReviewTodoPlan, type ReviewTodoRecord, REVIEW_SWITCH } from '../utils/reviewSetting';
import type { TodoJson } from '../managers/questTodoManager';

/** A todo as found: the quest whose file holds it, its record. */
export interface FoundTodo {
    quest: string;
    record: ReviewTodoRecord & { review?: unknown };
}

export interface ReviewPorts {
    /** `ref` (`<id>` of `quest`, or `<quest>/<id>`) resolved to its record, through pointers. */
    find(quest: string, ref: string): FoundTodo | undefined;
    /** The release todo in the chain of `quest`/`id` (utils/todoFieldPlaceholders.ts releaseInChain), when there is one. */
    releaseOf(quest: string, id: string): FoundTodo | undefined;
    /** The run's own review setting (its queue settings) and a running process's override of it. */
    runValue(run: string): unknown;
    processValue(run: string): unknown;
    questValue(quest: string): unknown;
    workspaceValue(): unknown;
    /** The date code of new ids. */
    dateCode(): string;
    /** File `todo` in `quest` beside `nearId`, and set the group's members. */
    create(quest: string, todo: Record<string, unknown>, nearId: string): void;
    setMembers(quest: string, groupId: string, members: string[]): void;
}

/** The effective review setting of `ref` (a group or a single todo) as run `run` of quest `quest` starts it. */
export function resolveReviewFor(ports: ReviewPorts, quest: string, ref: string, run: string): ResolvedReview {
    const found = ports.find(quest, ref);
    const record = found?.record;
    const isGroup = !!record && (record.status === 'group' || (Array.isArray(record.comprised_of) && record.comprised_of.length > 0));
    const release = found ? ports.releaseOf(found.quest, record!.id) : undefined;
    const ownRelease = release && found && release.quest === found.quest && release.record.id === record!.id;
    const levels: ReviewLevels = {
        ...(isGroup ? { group: record?.review } : { todo: record?.review }),
        ...(release && !ownRelease ? { release: release.record.review } : {}),
        process: ports.processValue(run),
        run: ports.runValue(run),
        quest: ports.questValue(quest),
        workspace: ports.workspaceValue(),
    };
    return resolveReviewSetting(levels, { groupOfRelease: isGroup && !!release && !ownRelease, generated: record?.generated === true });
}

/** What {@link ensureReviewTodo} did. */
export type EnsureReviewResult = ReviewTodoPlan & { setting?: ResolvedReview; group?: string };

/**
 * Add the review todo of the group `groupRef` when run `run` of `quest` starts its work: resolved setting, no open
 * review todo, not held by another quest. Safe to call again: an open review todo makes it a no-op.
 */
export function ensureReviewTodo(ports: ReviewPorts, quest: string, groupRef: string, run: string): EnsureReviewResult {
    const group = ports.find(quest, groupRef);
    if (!group) { return { action: 'none', why: `no group ${groupRef}` }; }
    const members = (group.record.comprised_of ?? [])
        .map((m) => ports.find(group.quest, m)?.record ?? { id: m.includes('/') ? m.slice(m.indexOf('/') + 1) : m })
        .map((r, i) => ({ ...r, id: (group.record.comprised_of ?? [])[i] }));
    const setting = resolveReviewFor(ports, quest, groupRef, run);
    const plan = planReviewTodo(group.record, members, {
        quest, groupQuest: group.quest, setting, dateCode: ports.dateCode(),
        taken: (id) => !!ports.find(group.quest, id),
        isMerge: (m) => Array.isArray(m.tags) && m.tags.includes(MERGE_TODO_TAG),
    });
    if (plan.action === 'add') {
        const last = members.filter((m) => !(Array.isArray(m.tags) && m.tags.includes(MERGE_TODO_TAG))).at(-1)?.id ?? group.record.id;
        ports.create(group.quest, plan.todo, last.includes('/') ? group.record.id : last);
        ports.setMembers(group.quest, group.record.id, plan.comprisedOf);
    }
    return { ...plan, setting, group: `${group.quest}/${group.record.id}` };
}

/* eslint-disable @typescript-eslint/no-require-imports -- loaded lazily: the queue and the process service call in */
/** The live ports: the todo store, the queue's run settings, the configuration, the process settings runtime. */
export function liveReviewPorts(): ReviewPorts {
    const todos = require('../managers/questTodoManager') as typeof import('../managers/questTodoManager');
    const { liveTodoSource } = require('./todoResolverLive') as typeof import('./todoResolverLive');
    const resolverModule = require('../utils/todoResolver') as typeof import('../utils/todoResolver');
    const { qualifyMember } = resolverModule;
    const { releaseInChain } = require('../utils/todoFieldPlaceholders') as typeof import('../utils/todoFieldPlaceholders');
    const source = liveTodoSource();
    const resolver = new resolverModule.TodoResolver(source);
    const located = (t: { quest: string; entry: Record<string, unknown> } | undefined): FoundTodo | undefined =>
        t ? { quest: t.quest, record: { ...(t.entry as unknown as ReviewTodoRecord), id: String(t.entry.id) } } : undefined;
    return {
        find: (quest, ref) => located(resolver.resolve(...qualifyMember(ref, quest)).record),
        releaseOf: (quest, id) => located(releaseInChain(resolver, source.quests(), quest, id)),
        runValue: (run) => {
            try { return (require('../managers/promptQueueManager') as typeof import('../managers/promptQueueManager')).PromptQueueManager.instance.runQueueSettings(run).review; } catch { return undefined; }
        },
        processValue: (run) => (require('./processSettingsRuntime') as typeof import('./processSettingsRuntime')).processSettingsRuntime.value(run, REVIEW_SWITCH),
        questValue: (quest) => {
            try { return (require('../managers/extensionConfigStore') as typeof import('../managers/extensionConfigStore')).readQuestReviewSetting(quest); } catch { return undefined; }
        },
        workspaceValue: () => {
            try { return (require('../utils/sendToChatConfig') as typeof import('../utils/sendToChatConfig')).loadSendToChatConfig()?.review?.setting; } catch { return undefined; }
        },
        dateCode: () => (require('../utils/idPrefix') as typeof import('../utils/idPrefix')).buildIdPrefix(new Date()),
        create: (quest, todo, nearId) => {
            const near = todos.findTodoById(quest, nearId);
            // The review service's record is the file form: the file-form writer takes it.
            todos.createTodoFromJson(quest, todo as TodoJson, near?.sourceFile);
        },
        setMembers: (quest, groupId, members) => { todos.updateTodo(quest, groupId, { comprisedOf: [...members] }); },
    };
}
/* eslint-enable @typescript-eslint/no-require-imports */

/**
 * `base`'s lookups answered once and then remembered, for one pass over many items (queuestate1: the Queue editor's
 * refresh resolves every item's review line with one set, instead of building a todo resolver and reading the
 * configuration again per item). The writers are passed through. Take a fresh set for every pass.
 */
export function memoizedReviewPorts(base: ReviewPorts): ReviewPorts {
    const byKey = <T>(fn: (key: string) => T): ((key: string) => T) => {
        const seen = new Map<string, T>();
        return (key) => { if (!seen.has(key)) { seen.set(key, fn(key)); } return seen.get(key)!; };
    };
    const split = (key: string): [string, string] => { const at = key.indexOf('\u0000'); return [key.slice(0, at), key.slice(at + 1)]; };
    const find = byKey((key) => base.find(...split(key)));
    const releaseOf = byKey((key) => base.releaseOf(...split(key)));
    let workspace: { value: ReturnType<ReviewPorts['workspaceValue']> } | undefined;
    return {
        ...base,
        find: (quest, ref) => find(`${quest}\u0000${ref}`),
        releaseOf: (quest, id) => releaseOf(`${quest}\u0000${id}`),
        runValue: byKey((run) => base.runValue(run)),
        processValue: byKey((run) => base.processValue(run)),
        questValue: byKey((quest) => base.questValue(quest)),
        workspaceValue: () => (workspace ??= { value: base.workspaceValue() }).value,
    };
}
