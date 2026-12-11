/**
 * The nested display of a process item (collab_execution 04_cex5): the tree the Prompt Queue editor and the chat
 * panel's queue list draw under the item's header (media/shared/queueEntryRenderFunctions.js renderProcessTree).
 *
 * - **The header**: the process, its todo, its input, where it stands, its hold.
 * - **The tree**: release todo → release phase todo → group → todo → steps → prompts. The todos above the item's own
 *   are the context it runs in (found up the chain); below it, the process's phases and steps from the definition,
 *   a loop step's members from the walk order (each member's own process a nested level), and per step what the item
 *   did there (its history): the prompts (each with its prompt and answer for the MD overlay), the items a prompt
 *   queued (its children), what ran in the between-prompts slot, the judge and the decisions taken, the hold.
 * - **States**: the current path `current` (drawn open), what is finished `done` (folded to one line), what is still
 *   to come `future` (greyed, never expanded). A **hold member** (a group of another quest, a partner member) is
 *   shown at its place with its quest and status, never expanded into steps.
 * - A **prompt-category** process (input `prompt`) shows its steps and the groups or candidates it filed.
 *
 * Pure: the records come through {@link ProcessTreeInput}.
 */

import { inputKindOf, type ProcessDefinition, type ProcessState } from './processDefinition';
import { positionText } from './processActionPrompt';
import { describeSettings } from './processSettings';
import { processTodoOf, type ProcessHistoryEntry, type ProcessHold, type ProcessProgress, type QueuedProcess } from './processItem';
import type { GroupWalkOrder } from './todoWalkOrder';

/** A todo as the tree reads it. */
export interface TreeTodo {
    quest: string;
    id: string;
    title?: string;
    status: string;
    /** `release`, `release_phase`, `candidates`, or none. */
    groupKind?: string;
    /**
     * A review or rework todo (07_cex10): its state — `in review`, `passed`, `failed`, `inconclusive` (a review todo, the
     * verdict its round recorded), `rework (round n)` — and the review file of its round.
     */
    review?: { state: string; file?: string };
}

/** A queue item as the tree reads it (a child, a slot item, the judge). */
export interface TreeQueueItem {
    id: string;
    status: string;
    originalText?: string;
    answerText?: string;
}

export interface ProcessTreeInput {
    item: { id: string; status: string; process: QueuedProcess; processProgress?: ProcessProgress; processHold?: ProcessHold; processSettings?: { settings: Record<string, unknown> } };
    /** The window's quest (a bare todo id lives there). */
    quest: string;
    /** The todo's process stack (its `processes` entry), bottom first; undefined before the item started it. */
    levels?: readonly ProcessState[];
    defs: ReadonlyMap<string, ProcessDefinition>;
    /** The todo `<quest>/<id>`. */
    todo(ref: string): TreeTodo | undefined;
    /** The todo whose members name `ref` (a group, a release phase todo, a release todo), as `<quest>/<id>`. */
    parentOf(ref: string): string | undefined;
    /** The walk order of the todo `ref` a loop runs over. */
    walkOrder(ref: string): GroupWalkOrder | undefined;
    /** The queue's items. */
    items: readonly TreeQueueItem[];
    /** The groups and candidates filed while the item worked on `ref` (a prompt-category process). */
    filed?(ref: string): TreeTodo[];
}

export type ProcessTreeNodeKind =
    | 'release' | 'release-phase' | 'group' | 'todo' | 'phase' | 'step' | 'prompt' | 'hold-member' | 'item' | 'note' | 'hold' | 'filed';

export type ProcessTreeState = 'done' | 'current' | 'future' | 'hold';

export interface ProcessTreeNode {
    kind: ProcessTreeNodeKind;
    label: string;
    state: ProcessTreeState;
    /** A todo's `<quest>/<id>` (its link to the @TOM TODO panel). */
    ref?: string;
    /** A todo's status, a queue item's status. */
    status?: string;
    /** A hold member's quest, a review todo, what an item is (child, message, next, judge). */
    note?: string;
    /** A prompt: the key of its prompt and answer in {@link ProcessTreeView.prompts}. */
    promptKey?: string;
    /** A queue item's id. */
    itemId?: string;
    children?: ProcessTreeNode[];
}

export interface ProcessTreeView {
    header: {
        process: string;
        processName: string;
        todo: string;
        input?: string;
        position: string;
        hold?: string;
        status: string;
        prompts: number;
        /** Its process's settings applied to its run (04_cex7): `review no_review, leases off`. */
        settings?: string;
    };
    nodes: ProcessTreeNode[];
    /** Each prompt's text and answer, for the MD overlay. */
    prompts: Record<string, { title: string; markdown: string }>;
    /** The labels of the current path, top down (the chat panel's one line). */
    currentPath: string[];
}

const DONE = new Set(['completed', 'cancelled']);

/** A todo's node kind. */
function todoKind(t: TreeTodo | undefined): ProcessTreeNodeKind {
    if (t?.groupKind === 'release') { return 'release'; }
    if (t?.groupKind === 'release_phase') { return 'release-phase'; }
    if (t?.status === 'group') { return 'group'; }
    return 'todo';
}

const isReview = (id: string): boolean => /[_-]review$/.test(id);

/** A position key's parts: `process:phase#i/step#i/substep#i`. */
function parseKey(key: string): { process: string; phase: string; step: string } | undefined {
    const m = /^([^:]*):([^#]*)#\d+\/([^#]*)#\d+\//.exec(key);
    return m ? { process: m[1], phase: m[2], step: m[3] } : undefined;
}

const preview = (text: string | undefined): string => {
    const one = (text ?? '').replace(/\s+/g, ' ').trim();
    return one.length > 70 ? `${one.slice(0, 67)}…` : one;
};

/** Build the nested display of a process item. */
export function buildProcessTree(input: ProcessTreeInput): ProcessTreeView {
    const { item } = input;
    const [rootQuest, rootId] = processTodoOf(item.process, input.quest);
    const rootRef = `${rootQuest}/${rootId}`;
    const history = item.processProgress?.history ?? [];
    const prompts: ProcessTreeView['prompts'] = {};
    const levels = input.levels ?? [];
    const top = levels[levels.length - 1];
    const topDef = top ? input.defs.get(top.process) : input.defs.get(item.process.id);
    const itemById = new Map(input.items.map((i) => [i.id, i]));

    const todoNode = (ref: string, state: ProcessTreeState, children?: ProcessTreeNode[]): ProcessTreeNode => {
        const t = input.todo(ref);
        const slash = ref.indexOf('/');
        const id = slash > 0 ? ref.slice(slash + 1) : ref;
        return {
            kind: todoKind(t),
            label: t?.title ? `${id} — ${t.title}` : id,
            state,
            ref,
            ...(t ? { status: t.status } : {}),
            ...(t?.review ? { note: `review: ${t.review.state}${t.review.file ? ` · ${t.review.file}` : ''}` } : isReview(id) ? { note: 'review' } : {}),
            ...(children?.length ? { children } : {}),
        };
    };

    const itemNode = (id: string, why: string): ProcessTreeNode => {
        const q = itemById.get(id);
        return {
            kind: 'item',
            label: `${why === 'judge' ? 'judge' : why}: ${preview(q?.originalText) || id}`,
            state: q && (q.status === 'sent' || q.status === 'error') ? 'done' : 'current',
            itemId: id,
            note: why,
            ...(q ? { status: q.status } : {}),
        };
    };

    /** What the item did at a step of the todo `todoRef` (its history entries there). */
    const doneAt = (process: string, phase: string, step: string, todoRef: string): ProcessTreeNode[] => {
        const out: ProcessTreeNode[] = [];
        history.forEach((h: ProcessHistoryEntry, index) => {
            const at = parseKey(h.position);
            if (!at || at.process !== process || at.phase !== phase || at.step !== step || (h.todo && h.todo !== todoRef)) { return; }
            out.push(...historyNodes(h, index));
        });
        return out;
    };

    const historyNodes = (h: ProcessHistoryEntry, index: number): ProcessTreeNode[] => {
        const when = h.at ? new Date(h.at).toLocaleTimeString() : '';
        if (h.kind === 'prompt') {
            const key = `${item.id}#p${index}`;
            prompts[key] = {
                title: `Prompt ${index + 1}${when ? ` (${when})` : ''}`,
                markdown: `## Prompt\n\n${h.prompt ?? ''}\n\n## Answer\n\n${h.answer ?? '_(no answer yet)_'}`,
            };
            const kids = (h.items ?? []).map((x) => itemNode(x.id, x.why));
            return [{ kind: 'prompt', label: `prompt${when ? ` ${when}` : ''}: ${preview(h.answer) || preview(h.prompt)}`, state: 'done', promptKey: key, ...(kids.length ? { children: kids } : {}) }];
        }
        if (h.kind === 'slot') {
            return [{ kind: 'note', label: 'between prompts', state: 'done', children: (h.items ?? []).map((x) => itemNode(x.id, x.why)) }];
        }
        if (h.kind === 'judge') {
            return (h.items ?? []).map((x) => itemNode(x.id, 'judge'));
        }
        return [{ kind: 'note', label: `decided: ${h.text ?? ''}`, state: 'done' }];
    };

    /** The phases and steps of level `depth` (its todo `todoRef`), with what happened and what is to come. */
    const levelNodes = (depth: number, todoRef: string): ProcessTreeNode[] => {
        const level = levels[depth];
        const def = level ? input.defs.get(level.process) : undefined;
        if (!level || !def) { return []; }
        const curPhase = def.phases.findIndex((p) => p.id === level.phase);
        const phaseNodes: ProcessTreeNode[] = def.phases.map((phase, pi) => {
            const steps = [...phase.steps, ...(phase.postGate ? [phase.postGate] : []), ...(phase.gate ? [phase.gate] : [])];
            const curStep = steps.findIndex((s) => s.id === level.step);
            const stepNodes: ProcessTreeNode[] = steps.map((step, si) => {
                const state: ProcessTreeState = level.completed || pi < curPhase || (pi === curPhase && si < curStep) ? 'done'
                    : pi === curPhase && si === curStep ? 'current' : 'future';
                const isGate = step === phase.gate;
                const children: ProcessTreeNode[] = state === 'future' ? [] : [...doneAt(level.process, phase.id, step.id, todoRef)];
                const loop = (step as { loop?: { over: string } }).loop;
                if (loop && state !== 'future') { children.push(...loopMembers(depth, todoRef)); }
                if (state === 'current' && depth === levels.length - 1 && item.processHold) {
                    children.push({ kind: 'hold', label: `held — ${item.processHold.kind}: ${item.processHold.text}`, state: 'hold' });
                }
                return {
                    kind: 'step' as const,
                    label: `${isGate ? 'gate: ' : ''}${step.name || step.id}`,
                    state,
                    ...(children.length ? { children } : {}),
                };
            });
            const pstate: ProcessTreeState = level.completed || pi < curPhase ? 'done' : pi === curPhase ? 'current' : 'future';
            return { kind: 'phase' as const, label: phase.name || phase.id, state: pstate, children: stepNodes };
        });
        // One phase: its steps directly.
        return phaseNodes.length === 1 ? phaseNodes[0].children ?? [] : phaseNodes;
    };

    /** A loop step's members: done folded, the running one open with its own process, the rest greyed, hold members at their place. */
    const loopMembers = (depth: number, todoRef: string): ProcessTreeNode[] => {
        const order = input.walkOrder(todoRef);
        if (!order) { return []; }
        const nested = levels[depth + 1];
        const runningRef = nested?.inputs?.todo ?? nested?.inputs?.group;
        return order.members.map((m) => {
            if (m.where !== 'walked') {
                return {
                    kind: 'hold-member' as const,
                    label: m.id,
                    state: 'hold' as const,
                    ref: m.ref,
                    status: m.status,
                    note: m.where === 'partner' ? `run by ${m.partnerQuest ?? 'a partner quest'}` : `quest ${m.quest}`,
                };
            }
            if (m.ref === runningRef) { return todoNode(m.ref, 'current', levelNodes(depth + 1, m.ref)); }
            const done = DONE.has(m.status);
            const ran = history.flatMap((h, i) => (h.todo === m.ref ? historyNodes(h, i) : []));
            return todoNode(m.ref, done ? 'done' : 'future', done ? ran : undefined);
        });
    };

    // The item's todo with its process; a prompt process adds what it filed.
    const rootChildren = levels.length ? levelNodes(0, rootRef) : [];
    if (inputKindOf(input.defs.get(item.process.id)) === 'prompt' && input.filed) {
        for (const t of input.filed(rootRef)) {
            rootChildren.push({ kind: 'filed', label: `filed: ${t.id}${t.title ? ` — ${t.title}` : ''}`, state: DONE.has(t.status) ? 'done' : 'current', ref: `${t.quest}/${t.id}`, status: t.status, note: t.groupKind === 'candidates' ? 'candidates' : 'group' });
        }
    }
    const rootState: ProcessTreeState = item.processProgress?.status === 'finished' || levels[0]?.completed ? 'done' : 'current';
    let node: ProcessTreeNode = todoNode(rootRef, rootState, rootChildren);
    if (!levels.length && !rootChildren.length) { node = { ...node, state: 'future' }; }
    // The todos it runs inside — the release phase todo, the release todo, a group — up the chain, each with its other
    // members at their place: finished ones folded, later ones greyed, hold members with their quest.
    const seen = new Set<string>([rootRef]);
    let childRef = rootRef;
    for (let parent = input.parentOf(rootRef); parent && !seen.has(parent); parent = input.parentOf(parent)) {
        seen.add(parent);
        const order = input.walkOrder(parent);
        const inner = node;
        const members: ProcessTreeNode[] = order
            ? order.members.map((m) => {
                if (m.ref === childRef) { return inner; }
                if (m.where !== 'walked') {
                    return { kind: 'hold-member' as const, label: m.id, state: 'hold' as const, ref: m.ref, status: m.status, note: m.where === 'partner' ? `run by ${m.partnerQuest ?? 'a partner quest'}` : `quest ${m.quest}` };
                }
                return todoNode(m.ref, DONE.has(m.status) ? 'done' : 'future');
            })
            : [inner];
        if (!members.includes(inner)) { members.unshift(inner); }
        node = todoNode(parent, 'current', members);
        childRef = parent;
    }

    const currentPath: string[] = [];
    for (let n: ProcessTreeNode | undefined = node; n; n = n.children?.find((c) => c.state === 'current' || c.state === 'hold')) {
        currentPath.push(n.label);
        if (n.kind === 'hold' || n.kind === 'hold-member') { break; }
    }

    return {
        header: {
            process: item.process.id,
            processName: input.defs.get(item.process.id)?.name || item.process.id,
            todo: rootRef,
            ...(item.process.input?.text || item.process.input?.issue ? { input: item.process.input.text ?? `issue ${item.process.input.issue}` } : {}),
            position: top && topDef ? (top.completed ? 'finished' : positionText(topDef, top)) : 'not started',
            ...(item.processHold ? { hold: `${item.processHold.kind}: ${item.processHold.text}` } : {}),
            status: item.processProgress?.status ?? 'running',
            prompts: item.processProgress?.prompts ?? 0,
            ...(item.processSettings && describeSettings(item.processSettings.settings) ? { settings: describeSettings(item.processSettings.settings) } : {}),
        },
        nodes: [node],
        prompts,
        currentPath,
    };
}
