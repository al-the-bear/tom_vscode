/* eslint-disable @typescript-eslint/naming-convention -- the todo schema's YAML keys (snake_case) */
/**
 * The release model's todo keys (tom_todo_model 7, collab_execution 01a_cex5): what they hold, how a tool's input is
 * checked, and which of them the general todo tools refuse to write because other tools own them.
 *
 * The keys are read and written as plain YAML values by the todo manager (questTodoManager.ts,
 * {@link TODO_RELEASE_MODEL_KEYS}); this module is pure.
 *
 * - **Taken by the general tools** (create / update): `work_analysis`, `product`, `work_type`, `review`,
 *   `revisioning_mode`, `guidelines_text`, the correlation ids, `remind_target` / `remind_prompt`, `on_event`, `spec`,
 *   `body` / `body_type`, `phases` (on an ordinary group), `group_kind` absent; `resources` checked with the resource
 *   notation (utils/todoResource.ts) and written in its normal form.
 * - **Refused by them**, naming the tools that own them ({@link releaseModelWriteRefusal}): `group_kind: release` /
 *   `release_phase`, `release`, `release_phase` and `change_item` (the release-todo and planning tools),
 *   `group_kind: candidates` / `change_set` (the candidates tools), `processes` (the process tools).
 * - **A reference entry** (pointer): exactly `id` and `ref: <quest>/<id>`, its id the record's
 *   ({@link pointerRefusal}).
 *
 * Tested in `__tests__/todoReleaseModel.test.ts`.
 */

import { normaliseTodoResource, TodoResourceError } from './todoResource';

/** The keys the todo manager reads and writes as plain values, in the order they are written. */
export const TODO_RELEASE_MODEL_KEYS = [
    'ref', 'item_types', 'work_analysis', 'product', 'release', 'release_phase', 'change_item', 'phases', 'group_kind',
    'work_type', 'remind_target', 'remind_prompt', 'spec', 'origin_correlation_id', 'internal_correlation_id',
    'guidelines_text', 'revisioning_mode', 'review', 'resources', 'on_event', 'processes', 'issue', 'source', 'body_type', 'body',
    'generated', 'review_round', 'rework_round',
] as const;

export type TodoReleaseModelKey = (typeof TODO_RELEASE_MODEL_KEYS)[number];

export const TODO_GROUP_KINDS = ['release', 'release_phase', 'candidates', 'change_set'] as const;
export const TODO_REVISIONING_MODES = ['main', 'releasebranch-strict', 'releasebranch-free'] as const;
export const TODO_REVIEW_SETTINGS = ['review', 'no_review', 'default'] as const;
export const TODO_EVENT_WHEN = ['status', 'flow', 'member_added'] as const;
export const TODO_EVENT_ACTIONS = ['unblock', 'notify', 'dependency_update'] as const;
export const TODO_SPEC_FORMS = ['change', 'candidate', 'negotiation', 'fork', 'product'] as const;

export const PRODUCT_ID_PATTERN = /^[a-z][a-z0-9_]*$/;
export const RELEASE_PATTERN = /^[a-z][a-z0-9_]*@v?\d[A-Za-z0-9._+-]*$/;
export const CHANGE_ITEM_PATTERN = /^[a-z][a-z0-9_]*@v?\d[A-Za-z0-9._+-]*#[A-Z][A-Z0-9]*(?:-[A-Z0-9]+)*-[1-9]\d*$/;
export const QUALIFIED_TODO_PATTERN = /^[A-Za-z0-9][A-Za-z0-9_-]*\/[^/\s]+$/;
const NAME_PATTERN = /^[A-Za-z0-9][A-Za-z0-9_-]*$/;

/** A todo event (`on_event` entry). */
export interface TodoEvent {
    when: (typeof TODO_EVENT_WHEN)[number];
    flow?: string;
    from?: string;
    to?: string;
    action?: Array<(typeof TODO_EVENT_ACTIONS)[number]> | (typeof TODO_EVENT_ACTIONS)[number];
    quest?: string;
    run?: string;
    instructions?: string;
}

/** A process started on a todo (`processes` entry). */
export interface TodoProcessEntry {
    process: string;
    owner?: string;
    run?: string;
    position?: unknown;
    variables?: Record<string, string>;
    status?: string;
    history?: Array<{ status?: string; position?: unknown; at: string; by?: string }>;
}

/** The release model's fields of a todo, as the manager reads and writes them. */
export interface TodoReleaseModelFields {
    ref?: string;
    /** The stored item types (todo schema 1.1): `todo`, `reminder`, `issue`, `dependency-change` (a `PRM` entry, id `DEP-<n>`, never a todo file's); a later type is kept as written. */
    item_types?: string[];
    work_analysis?: string;
    product?: string;
    release?: string;
    release_phase?: string;
    change_item?: string;
    phases?: string[][];
    group_kind?: (typeof TODO_GROUP_KINDS)[number];
    work_type?: string;
    remind_target?: string;
    remind_prompt?: string;
    spec?: Record<string, unknown>;
    origin_correlation_id?: string;
    internal_correlation_id?: string;
    guidelines_text?: string;
    revisioning_mode?: (typeof TODO_REVISIONING_MODES)[number];
    review?: (typeof TODO_REVIEW_SETTINGS)[number];
    /** What the todo claims in addition to its packages, in the resource notation (utils/todoResource.ts). */
    resources?: string[];
    on_event?: TodoEvent[];
    processes?: TodoProcessEntry[];
    issue?: Record<string, unknown>;
    /** The external anchor `<scheme>:<rest>` (a generated dependency todo: the `PRM` change it came from). */
    source?: string;
    body_type?: string;
    body?: unknown;
    /** A group a process item filed around a single todo (04_cex6, utils/pseudoWrappers.ts): the todo panel's *auto* badge. */
    generated?: boolean;
}

/** The tools that own the keys the general tools refuse. */
export const RELEASE_TODO_TOOLS = 'tomAi_createReleaseTodo / tomAi_updateReleaseTodo';
export const PLANNING_TOOLS = 'the release planning tools';
export const CANDIDATES_TOOLS = 'the candidates tools of release planning';
export const PROCESS_TOOLS = 'tomAi_startProcess, tomAi_setProcessState and tomAi_setFlowStatus';

const isSet = (v: unknown): boolean => v !== undefined && v !== null && v !== '';

/**
 * Why the general todo tools refuse to write `fields`, naming the tools that do, or undefined. Clearing a key (null,
 * '') is refused too: the owning tools clear it.
 */
export function releaseModelWriteRefusal(fields: Record<string, unknown> | undefined): string | undefined {
    if (!fields) { return undefined; }
    const has = (k: string): boolean => Object.prototype.hasOwnProperty.call(fields, k) && fields[k] !== undefined;
    const kind = fields.group_kind;
    if (has('group_kind') && (kind === 'release' || kind === 'release_phase')) {
        return `\`group_kind: ${String(kind)}\` is written by the release-todo tools (${RELEASE_TODO_TOOLS}), not by the general todo tools.`;
    }
    if (has('group_kind') && (kind === 'candidates' || kind === 'change_set')) {
        return `\`group_kind: ${String(kind)}\` is written by ${CANDIDATES_TOOLS}, not by the general todo tools.`;
    }
    if (has('group_kind') && isSet(kind)) {
        return `\`group_kind\` "${String(kind)}" is none of ${TODO_GROUP_KINDS.join(', ')}; the release-todo and candidates tools write it.`;
    }
    for (const key of ['release', 'release_phase'] as const) {
        if (has(key)) { return `\`${key}\` is written by the release-todo tools (${RELEASE_TODO_TOOLS}), not by the general todo tools.`; }
    }
    if (has('change_item')) {
        return `\`change_item\` is written by ${PLANNING_TOOLS} when a todo is taken into a release's change set, and by the release-todo tools (${RELEASE_TODO_TOOLS}); not by the general todo tools.`;
    }
    if (has('processes')) {
        return `\`processes\` is written by the process tools (${PROCESS_TOOLS}), not by the general todo tools.`;
    }
    if (has('generated')) {
        return '`generated` marks a group a process item filed around a todo (a wrapper); only the process item writes it.';
    }
    if (has('ref')) {
        return '`ref` is written only when a reference entry is created (tomAi_createQuestTodo with `id` and `ref` alone); it is not updated.';
    }
    return undefined;
}

/**
 * Why the values of the keys the general tools take are wrong, or undefined: the enums, the patterns, `phases`
 * (non-empty lists), `on_event` entries, `spec` (a mapping, its `form`), `body_type` (a MIME type), `item_types`.
 */
export function releaseModelShapeError(fields: Record<string, unknown> | undefined): string | undefined {
    if (!fields) { return undefined; }
    const str = (k: string): string | undefined => (typeof fields[k] === 'string' && fields[k] !== '' ? fields[k] as string : undefined);
    for (const key of ['work_analysis', 'guidelines_text', 'remind_target', 'remind_prompt', 'origin_correlation_id', 'internal_correlation_id', 'body_type'] as const) {
        if (isSet(fields[key]) && typeof fields[key] !== 'string') { return `\`${key}\` must be a string.`; }
    }
    const product = str('product');
    if (isSet(fields.product) && (!product || !PRODUCT_ID_PATTERN.test(product))) {
        return `\`product\` must be a product id of the quest (lower case letters, digits and _): "${String(fields.product)}".`;
    }
    const workType = str('work_type');
    if (isSet(fields.work_type) && (!workType || !NAME_PATTERN.test(workType))) {
        return `\`work_type\` must be a process id or \`none\`: "${String(fields.work_type)}".`;
    }
    if (isSet(fields.review) && !(TODO_REVIEW_SETTINGS as readonly string[]).includes(String(fields.review))) {
        return `\`review\` must be one of ${TODO_REVIEW_SETTINGS.join(', ')}: "${String(fields.review)}".`;
    }
    if (isSet(fields.revisioning_mode) && !(TODO_REVISIONING_MODES as readonly string[]).includes(String(fields.revisioning_mode))) {
        return `\`revisioning_mode\` must be one of ${TODO_REVISIONING_MODES.join(', ')}: "${String(fields.revisioning_mode)}".`;
    }
    if (isSet(fields.body_type) && !/^[a-z]+\/[A-Za-z0-9.+_-]+(;.*)?$/.test(String(fields.body_type))) {
        return `\`body_type\` must be a MIME type (e.g. \`text/markdown\`, \`application/vnd.tom.tomspecs.fragment+yaml\`): "${String(fields.body_type)}".`;
    }
    if (isSet(fields.body) && !isSet(fields.body_type)) {
        return '`body` needs its `body_type` (a MIME type) in the same write.';
    }
    if (isSet(fields.phases)) {
        const phases = fields.phases;
        if (!Array.isArray(phases) || phases.some((p) => !Array.isArray(p) || p.length === 0 || p.some((m) => typeof m !== 'string' || !m))) {
            return '`phases` must be a list of non-empty lists of member ids (as in `comprised_of`).';
        }
    }
    if (isSet(fields.item_types)) {
        if (!Array.isArray(fields.item_types) || fields.item_types.some((t) => typeof t !== 'string')) { return '`item_types` must be a list of type names.'; }
    }
    if (isSet(fields.on_event)) {
        if (!Array.isArray(fields.on_event)) { return '`on_event` must be a list of events.'; }
        for (const [i, raw] of fields.on_event.entries()) {
            const why = eventError(raw);
            if (why) { return `\`on_event[${i}]\`: ${why}`; }
        }
    }
    if (isSet(fields.spec)) {
        const spec = fields.spec;
        if (typeof spec !== 'object' || Array.isArray(spec)) { return '`spec` must be a mapping.'; }
        const form = (spec as Record<string, unknown>).form;
        if (form !== undefined && !(TODO_SPEC_FORMS as readonly string[]).includes(String(form))) {
            return `\`spec.form\` must be one of ${TODO_SPEC_FORMS.join(', ')}: "${String(form)}".`;
        }
        const items = (spec as Record<string, unknown>).changeItems;
        if (items !== undefined && (!Array.isArray(items) || items.some((c) => !CHANGE_ITEM_PATTERN.test(String(c))))) {
            return '`spec.changeItems` must be a list of `<product>@<version>#<change item id>` (e.g. `tom_uam@1.1.0#CHI-ITEM-3`).';
        }
    }
    return undefined;
}

function eventError(raw: unknown): string | undefined {
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) { return 'an event is a mapping.'; }
    const e = raw as Record<string, unknown>;
    const allowed = ['when', 'flow', 'from', 'to', 'action', 'quest', 'run', 'instructions'];
    const unknown = Object.keys(e).find((k) => !allowed.includes(k));
    if (unknown) { return `unknown key "${unknown}"; allowed: ${allowed.join(', ')}.`; }
    if (!(TODO_EVENT_WHEN as readonly string[]).includes(String(e.when))) {
        return `\`when\` must be one of ${TODO_EVENT_WHEN.join(', ')}.`;
    }
    const actions = e.action === undefined ? [] : Array.isArray(e.action) ? e.action : [e.action];
    const bad = actions.find((a) => !(TODO_EVENT_ACTIONS as readonly string[]).includes(String(a)));
    if (bad !== undefined) { return `\`action\` "${String(bad)}" is none of ${TODO_EVENT_ACTIONS.join(', ')}.`; }
    if (!actions.length && !e.instructions) { return 'an event needs an `action` or `instructions`.'; }
    if (e.flow !== undefined && e.when !== 'flow') { return '`flow` only on a `flow` event.'; }
    if ((e.from !== undefined || e.to !== undefined) && e.when === 'member_added') { return '`member_added` has no `from` / `to`.'; }
    return undefined;
}

/**
 * `resources` checked with the resource notation: each entry in its normal form (an older form mapped), or the
 * refusal of the first entry the notation refuses.
 */
export function normaliseTodoResources(resources: unknown): { resources?: string[]; error?: string; mapped?: string[] } {
    if (resources === undefined || resources === null) { return {}; }
    if (!Array.isArray(resources)) { return { error: '`resources` must be a list of resources.' }; }
    const out: string[] = [];
    const mapped: string[] = [];
    for (const r of resources) {
        try {
            const normal = normaliseTodoResource(String(r));
            if (normal !== String(r)) { mapped.push(`${String(r)} → ${normal}`); }
            out.push(normal);
        } catch (e) {
            if (e instanceof TodoResourceError) { return { error: `\`resources\`: ${e.message}` }; }
            throw e;
        }
    }
    return { resources: out, mapped };
}

/** A reference entry's record: `<quest>/<id>` split, or undefined when `ref` is not one. */
export function parsePointerRef(ref: unknown): { quest: string; id: string } | undefined {
    if (typeof ref !== 'string' || !QUALIFIED_TODO_PATTERN.test(ref)) { return undefined; }
    const slash = ref.indexOf('/');
    return { quest: ref.slice(0, slash), id: ref.slice(slash + 1) };
}

/** Why a reference entry `{id, ref, ...}` is not one: other keys, a malformed ref, an id other than the record's. */
export function pointerRefusal(entry: Record<string, unknown>): string | undefined {
    const ref = parsePointerRef(entry.ref);
    if (!ref) { return `\`ref\` must read \`<quest>/<id>\`: "${String(entry.ref)}".`; }
    if (ref.id !== entry.id) { return `A reference entry's id is its record's: write \`id: ${ref.id}\` for \`ref: ${String(entry.ref)}\`.`; }
    const others = Object.keys(entry).filter((k) => k !== 'id' && k !== 'ref' && entry[k] !== undefined);
    if (others.length) { return `A reference entry has exactly \`id\` and \`ref\`; ${others.join(', ')} belong in the record ${String(entry.ref)}.`; }
    return undefined;
}

/** The refusal of a write into a reference entry, naming its record. */
export function pointerWriteRefusal(questId: string, todoId: string, ref: string): string {
    return `"${todoId}" in quest "${questId}" is a reference entry to ${ref}: write the record instead (tomAi_updateQuestTodo with questId "${ref.split('/')[0]}" and todoId "${ref.split('/').slice(1).join('/')}"). A reference entry holds only \`id\` and \`ref\`.`;
}
