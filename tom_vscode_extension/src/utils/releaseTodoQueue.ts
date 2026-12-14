/**
 * Queuing a release phase todo, the pure part (collab_execution 08_cex10; the service: services/releaseTodoQueueService.ts).
 *
 * - {@link preselectWorkType}: the work type the queuing dialog starts with — the release phase todo's own
 *   `work_type`, else the run's todo work type when it fits, else the only fitting process, else `none` (manual).
 * - {@link partnerRows}: what the dialog offers for partners — every group or todo of the owning quest in the release
 *   phase todo that its owner walks (to be sent to a todo-based partner, or run here), and the members already placed.
 * - {@link ChoiceTokens}: the tokens the queuing dialog and the process ask answer. A token carries what you chose; a
 *   `workType` given to tomAi_queueReleaseTodo is accepted only with one. One use each, an hour long.
 * - {@link releaseTodoRunText}: `config/release-todo-run.<release phase todo id>.yaml`, the record of a queuing.
 *
 * Vscode-free.
 */

import { parse as parseYaml, stringify as stringifyYaml } from 'yaml';

import type { PlanPhaseTodo } from './releaseTodoPlan';
import type { PartnerPlacement } from './releaseTodoMembers';
import { placementInForce } from './releaseTodoMembers';
import { WORK_TYPE_NONE } from './workType';

/** The levels the process ask picks for (the input kinds of the todo processes). */
export const PICK_PROCESS_LEVELS = ['release-todo', 'group', 'todo'] as const;
export type PickProcessLevel = (typeof PICK_PROCESS_LEVELS)[number];

/** The work type the queuing dialog starts with. */
export function preselectWorkType(own: string | undefined, runWorkType: string | undefined, fitting: readonly string[]): string {
    const ownValue = own?.trim();
    if (ownValue && (ownValue === WORK_TYPE_NONE || fitting.includes(ownValue))) { return ownValue; }
    const run = runWorkType?.trim();
    if (run && fitting.includes(run)) { return run; }
    if (fitting.length === 1) { return fitting[0]; }
    return WORK_TYPE_NONE;
}

/** One member the dialog shows under *Members for partners*. */
export interface PartnerRow {
    /** The member's id in the owning quest. */
    member: string;
    kind: 'group' | 'todo';
    title?: string;
    /** Already placed (in force): the partner quest and the placement's state. Not offered again. */
    placed?: { partner: string; state: string };
    /** The partner proposed for it (an agent's `partners`), else undefined: run here. */
    proposed?: string;
}

/**
 * The members of `phase` a todo-based partner may run: the owning quest's groups and todos at its top level that the
 * owner walks, and those already placed for `release`. `proposed` maps a member to the partner an agent proposes.
 */
export function partnerRows(phase: PlanPhaseTodo, owner: string, release: string | undefined, placements: readonly PartnerPlacement[], proposed: Readonly<Record<string, string>> = {}): PartnerRow[] {
    const rows: PartnerRow[] = [];
    for (const m of phase.members) {
        if (m.quest !== owner || m.where === 'foreign') { continue; }
        const placed = placements.find((p) => p.member === m.id && p.release === release && placementInForce(p));
        if (m.where === 'partner' || placed) {
            rows.push({ member: m.id, kind: m.kind, ...(m.title ? { title: m.title } : {}), placed: { partner: placed?.partner ?? m.partner ?? '?', state: placed?.state ?? 'placed' } });
            continue;
        }
        if (m.status === 'completed' || m.status === 'cancelled' || m.status === 'missing') { continue; }
        rows.push({ member: m.id, kind: m.kind, ...(m.title ? { title: m.title } : {}), ...(proposed[m.id] ? { proposed: proposed[m.id] } : {}) });
    }
    return rows;
}

/** What the queuing dialog shows. */
export interface QueueDialogModel {
    quest: string;
    releaseTodo: string;
    releasePhaseTodo: string;
    title?: string;
    release?: string;
    run: string;
    /** The effective revisioning mode, as a line (`releasebranch-strict (from the release todo r1), branch release/1.2.0`). */
    mode: string;
    /** The fitting release-todo processes; `none` (manual) is always offered too. */
    workTypes: string[];
    workType: string;
    /** The review setting, as a line. */
    review: string;
    partnerRows: PartnerRow[];
    /** The quests a member may be sent to. */
    partnerQuests: string[];
    /** Set when an agent asked: `<quest>/<run>`. */
    askedBy?: string;
    /** The plan's warnings. */
    warnings: string[];
}

/** What you chose in the dialog. */
export interface QueueDialogAnswer {
    workType: string;
    /** member → partner quest, for the members sent to partners. */
    partners: Record<string, string>;
}

/** Why `answer` cannot be taken for `model`; undefined when it can. */
export function dialogAnswerRefusal(model: Pick<QueueDialogModel, 'workTypes' | 'partnerRows' | 'partnerQuests'>, answer: QueueDialogAnswer): string | undefined {
    if (answer.workType !== WORK_TYPE_NONE && !model.workTypes.includes(answer.workType)) { return `"${answer.workType}" is none of the fitting processes (${model.workTypes.join(', ') || 'none'}) nor none`; }
    for (const [member, partner] of Object.entries(answer.partners)) {
        const row = model.partnerRows.find((r) => r.member === member);
        if (!row) { return `${member} is no member of the release phase todo that a partner may run`; }
        if (row.placed) { return `${member} is placed in ${row.placed.partner} already`; }
        if (!model.partnerQuests.includes(partner)) { return `there is no partner quest ${partner}`; }
    }
    return undefined;
}

// ---------------------------------------------------------------------------
// Tokens
// ---------------------------------------------------------------------------

/** What a token carries. */
export interface ChoiceToken {
    kind: 'dialog' | 'pick';
    quest: string;
    level: PickProcessLevel;
    /** The process chosen, or `none`. */
    workType: string;
    /** The release phase todo it is for (the dialog's always; the process ask's when it named one). */
    todo?: string;
    /** The dialog's members for partners. */
    partners?: Record<string, string>;
    issuedAt: number;
}

export type TokenCheck = { ok: true; token: ChoiceToken } | { ok: false; code: string; error: string };

/** How long a token is good for. */
export const TOKEN_LIFETIME_MS = 60 * 60_000;

/** The tokens of this window: one use each. */
export class ChoiceTokens {
    private readonly tokens = new Map<string, ChoiceToken>();
    private seq = 0;

    constructor(private readonly now: () => number = () => Date.now()) {}

    issue(t: Omit<ChoiceToken, 'issuedAt'>): string {
        const id = `rtq-${this.now().toString(36)}-${(++this.seq).toString(36)}`;
        this.tokens.set(id, { ...t, issuedAt: this.now() });
        return id;
    }

    /** Take `id` for queuing `todo` of `quest`: checked, and used up when it fits. */
    take(id: string, quest: string, todo: string): TokenCheck {
        const t = this.tokens.get(id);
        if (!t || this.now() - t.issuedAt > TOKEN_LIFETIME_MS) {
            this.tokens.delete(id);
            return { ok: false, code: 'unknownToken', error: `"${id}" is no token of this window (or it was used or is older than an hour): ask with tomAi_pickProcess, or queue without a work type to get the dialog.` };
        }
        if (t.quest !== quest) { return { ok: false, code: 'tokenOtherQuest', error: `The token was given for quest ${t.quest}, not ${quest}.` }; }
        if (t.level !== 'release-todo') { return { ok: false, code: 'tokenOtherLevel', error: `The token picked a ${t.level} process, not a release-todo process.` }; }
        if (t.todo && t.todo !== todo) { return { ok: false, code: 'tokenOtherTodo', error: `The token was given for the release phase todo ${t.todo}, not ${todo}.` }; }
        this.tokens.delete(id);
        return { ok: true, token: t };
    }
}

// ---------------------------------------------------------------------------
// The record
// ---------------------------------------------------------------------------

/** The record's file name. */
export function releaseTodoRunFile(releasePhaseTodo: string): string {
    return `release-todo-run.${releasePhaseTodo}.yaml`;
}

/** The record of one queuing. */
export interface ReleaseTodoRunRecord {
    releasePhaseTodo: string;
    releaseTodo: string;
    release?: string;
    run: string;
    way: 'process' | 'manual';
    process?: string;
    item?: string;
    mode: string;
    review: string;
    chosenBy: 'user' | 'token';
    askedBy?: string;
    placements: Array<{ member: string; partner: string; delivered?: string; error?: string }>;
    /** The manual way's lane: each entry's key and queue item (08_cex11). */
    lane?: Array<{ key: string; item: string }>;
    queuedAt: string;
}

/** The record's YAML text. */
export function releaseTodoRunText(r: ReleaseTodoRunRecord): string {
    /* eslint-disable @typescript-eslint/naming-convention -- the record file's keys */
    const doc = {
        release_phase_todo: r.releasePhaseTodo,
        release_todo: r.releaseTodo,
        ...(r.release ? { release: r.release } : {}),
        run: r.run,
        way: r.way,
        ...(r.process ? { process: r.process } : {}),
        ...(r.item ? { item: r.item } : {}),
        revisioning_mode: r.mode,
        review: r.review,
        chosen_by: r.chosenBy,
        ...(r.askedBy ? { asked_by: r.askedBy } : {}),
        placements: r.placements,
        ...(r.lane ? { lane: r.lane } : {}),
        queued_at: r.queuedAt,
    };
    /* eslint-enable @typescript-eslint/naming-convention */
    return `# The queuing of release phase todo ${r.releasePhaseTodo} (tomAi_queueReleaseTodo).\n${stringifyYaml(doc)}`;
}

/** What a re-plan reads from a record: the way, the run, the release todo and the manual lane; undefined for no record. */
export function parseReleaseTodoRunRecord(text: string): ParsedRunRecord | undefined {
    let doc: Record<string, unknown>;
    try { doc = (parseYaml(text) ?? {}) as Record<string, unknown>; } catch { return undefined; }
    if (typeof doc.way !== 'string' || typeof doc.run !== 'string' || typeof doc.release_todo !== 'string') { return undefined; }
    const lane = Array.isArray(doc.lane)
        ? (doc.lane as Array<Record<string, unknown>>).filter((s) => typeof s?.key === 'string' && typeof s?.item === 'string').map((s) => ({ key: String(s.key), item: String(s.item) }))
        : [];
    const reported = Array.isArray(doc.hand_changes_reported) ? (doc.hand_changes_reported as unknown[]).map(String) : [];
    return {
        way: doc.way, run: doc.run, releaseTodo: doc.release_todo, lane,
        ...(typeof doc.item === 'string' ? { item: doc.item } : {}),
        ...(typeof doc.release === 'string' ? { release: doc.release } : {}),
        ...(typeof doc.process === 'string' ? { process: doc.process } : {}),
        handChangesReported: reported,
    };
}

/** What the control actions read from a record (08_cex11/13). */
export interface ParsedRunRecord {
    way: string;
    run: string;
    releaseTodo: string;
    lane: Array<{ key: string; item: string }>;
    /** The process item (process way) or the lane's first item (manual way). */
    item?: string;
    release?: string;
    process?: string;
    /** The hand changes already reported to the release master (`<kind>:<key>`). */
    handChangesReported: string[];
}

/** The record with `fields` (its YAML keys) replaced, its heading comment kept. */
export function withRecordFields(text: string, fields: Record<string, unknown>): string {
    const head = text.match(/^(#[^\n]*\n)*/)?.[0] ?? '';
    const doc = (parseYaml(text) ?? {}) as Record<string, unknown>;
    return `${head}${stringifyYaml({ ...doc, ...fields })}`;
}

/** The record with its manual lane replaced (a re-plan). */
export function withLane(text: string, lane: ReadonlyArray<{ key: string; item: string }>): string {
    return withRecordFields(text, { lane });
}
