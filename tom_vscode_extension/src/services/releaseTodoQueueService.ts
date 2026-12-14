/* eslint-disable @typescript-eslint/naming-convention -- the todo schema's YAML keys (snake_case) */
/**
 * Queuing a release phase todo in the lane that runs it (collab_execution 08_cex10; the pure part:
 * utils/releaseTodoQueue.ts), normally its release's lane `rel-<product>-<major>_<minor>_<patch>`. Starting the release
 * itself is the release start (tomAi_startRelease), not this.
 *
 * {@link queueReleaseTodo} runs the steps in order, and nothing is queued before the last check passed:
 *
 * 1. the checks of utils/releaseTodoPlan.ts for the release todo and the release phase todo;
 * 2. the release lease: queuing into a release lane whose release does not hold `named://release/<product>@<line>` is
 *    refused (an emergency release holds none); a release phase todo queued outside a release lane claims nothing;
 * 3. the queuing dialog (the effective revisioning mode, the work type, the review setting, the members for partners),
 *    skipped with a token of the dialog or of the process ask; Cancel queues nothing; an agent's call opens it for
 *    you and waits (no deputy);
 * 4. the way: the process way when a process was chosen, else the manual way;
 * 5. the members for partners: each placed with the request to the partner's quest master (services/partnerMembers.ts);
 * 6. the queuing itself: a process item of the release phase todo (process way; 08_cex12 fills it) or its manual lane
 *    (services/releaseManualLane.ts: group walks, Notifies, Waits, phase holds) in the lane;
 * 7. the release phase todo to `in-progress`, and the record `config/release-todo-run.<id>.yaml`.
 *
 * {@link pickProcess} is the process ask (DP-2401): the fitting processes of a level and `none`, answered at once when
 * there is nothing else to choose, else your picker; its token lets the queuing skip the dialog.
 *
 * vscode-free: everything goes through {@link ReleaseTodoQueuePorts}.
 */

import {
    readReleaseTodoPlan, type PlanLookup, type PlanPhaseTodo, type ReleaseTodoPlan,
} from '../utils/releaseTodoPlan';
import { lineOfVersion } from './releaseLease';
import type { PlaceInput, PlaceResult } from './partnerMembers';
import { parseReleaseRunName, releaseRunName } from '../utils/processRuns';
import { WORK_TYPE_NONE } from '../utils/workType';
import {
    ChoiceTokens, PICK_PROCESS_LEVELS, dialogAnswerRefusal, partnerRows, preselectWorkType, releaseTodoRunText,
    type PickProcessLevel, type QueueDialogAnswer, type QueueDialogModel,
} from '../utils/releaseTodoQueue';

export interface ReleaseTodoQueuePorts {
    lookup: PlanLookup;
    /** The fitting processes of `level` for a unit of `quest` (its todo `todo` when given) queued in `run`. */
    fittingProcesses(quest: string, level: PickProcessLevel, todo?: string, run?: string): string[];
    /** The effective revisioning mode of the release phase todo queued in `run`, as a line. */
    modeLine(quest: string, todo: string, run: string): string;
    /** The run's todo work type (its settings, else the quest's). */
    runTodoWorkType(quest: string, run: string): string | undefined;
    /** The review setting of the release phase todo queued in `run`, as a line. */
    reviewLine(quest: string, todo: string, run: string): string;
    /** The release todo's `release-kind` (its `tom_specs` variables). */
    releaseKind(quest: string, releaseTodo: string): string | undefined;
    /** Who holds the release lease of `product`'s line: its lane; undefined: nobody; `unavailable`: no leases here. */
    releaseLeaseHolder(product: string, line: string): Promise<{ lane: string; quest: string } | undefined | 'unavailable'>;
    /** The quests a member may be sent to (every quest but the owner). */
    partnerQuests(owner: string): string[];
    /** The queuing dialog; undefined: Cancel. Waits as long as it takes. */
    dialog(model: QueueDialogModel): Promise<QueueDialogAnswer | undefined>;
    /** Your picker; undefined: dismissed. No deadline. */
    pick(o: { title: string; prompt: string; items: Array<{ label: string; value: string; description?: string }> }): Promise<string | undefined>;
    notifyUser(title: string, text: string): void;
    placePartner(input: PlaceInput): Promise<PlaceResult>;
    /** Step 6, the process way: a process item of `todo` in `run`. */
    queueProcessItem(quest: string, run: string, process: string, todo: string): Promise<{ ok: true; itemId: string } | { ok: false; error: string }>;
    /** Step 6, the manual way: the release phase todo's lane in `run` (services/releaseManualLane.ts); the first item and the lane. */
    queueManual(plan: ReleaseTodoPlan, run: string, todo: string): Promise<{ ok: true; itemId: string; lane: Array<{ key: string; item: string }> } | { ok: false; error: string }>;
    setInProgress(quest: string, todo: string): void;
    /** Set a todo's status (a release phase todo with nothing to run: completed). */
    setTodoStatus(quest: string, todo: string, status: string): void;
    readRunRecord(quest: string, todo: string): string | undefined;
    writeRunRecord(quest: string, todo: string, text: string): void;
    tokens: ChoiceTokens;
    now(): Date;
}

/** Who queues: you (the Queue action, the command) or an agent (`<quest>/<run>`). */
export interface QueueCaller {
    quest: string;
    agent?: string;
}

export interface QueueReleaseTodoInput {
    releasePhaseTodo?: string;
    run?: string;
    workType?: string;
    token?: string;
    /** member → partner quest: proposed to you in the dialog (never placed without it). */
    partners?: Record<string, string>;
}

type Json = Record<string, unknown>;
const refuse = (code: string, error: string, extra: Json = {}): Json => ({ ok: false, code, error, ...extra });
const str = (v: unknown): string | undefined => (typeof v === 'string' && v.trim() ? v.trim() : undefined);

/** The release todo whose `comprised_of` holds `phaseTodo` (in the owning quest). */
function releaseTodoOf(lookup: PlanLookup, quest: string, phaseTodo: string): string | undefined {
    return lookup.liveRecords(quest).find((r) => r.entry.group_kind === 'release' && Array.isArray(r.entry.comprised_of)
        && (r.entry.comprised_of as unknown[]).map(String).some((m) => m === phaseTodo || m === `${quest}/${phaseTodo}`))?.id;
}

/** Step 2: why `run` may not take the release's work; undefined when it may. */
async function leaseRefusal(ports: ReleaseTodoQueuePorts, plan: ReleaseTodoPlan, run: string): Promise<Json | undefined> {
    const lane = parseReleaseRunName(run);
    if (!lane) { return undefined; }
    const release = `${lane.product}@${lane.version}`;
    if (plan.release !== release) {
        return refuse('otherReleaseLane', `${run} is the lane of release ${release}, not of ${plan.release ?? 'this release todo'}'s release: queue it in its own release's lane.`);
    }
    if (ports.releaseKind(plan.quest, plan.releaseTodo) === 'emergency') { return undefined; }
    const line = lineOfVersion(lane.version);
    const holder = line ? await ports.releaseLeaseHolder(lane.product, line) : undefined;
    if (holder === 'unavailable') { return refuse('noLeases', 'The leases are not available in this window: the release lease cannot be checked.'); }
    if (!holder || holder.lane !== run) {
        return refuse('noReleaseLease',
            `The release ${release} does not hold its release lease named://release/${lane.product}@${line ?? '?'}${holder ? ` (the lane ${holder.lane} of quest ${holder.quest} holds it)` : ''}: start the release (tomAi_startRelease) or claim it (tomAi_claimReleaseLease) before queuing into ${run}.`,
            { resource: `named://release/${lane.product}@${line ?? '?'}`, ...(holder ? { heldBy: holder } : {}) });
    }
    return undefined;
}

/** Step 3: the dialog's model. */
function dialogModel(ports: ReleaseTodoQueuePorts, plan: ReleaseTodoPlan, phase: PlanPhaseTodo, run: string, caller: QueueCaller, proposed: Record<string, string>): QueueDialogModel {
    const fitting = ports.fittingProcesses(plan.quest, 'release-todo', phase.id, run);
    const own = str(phase.record?.entry.work_type);
    return {
        quest: plan.quest,
        releaseTodo: plan.releaseTodo,
        releasePhaseTodo: phase.id,
        ...(str(phase.record?.entry.title) ? { title: str(phase.record?.entry.title) } : {}),
        ...(plan.release ? { release: plan.release } : {}),
        run,
        mode: ports.modeLine(plan.quest, phase.id, run),
        workTypes: fitting,
        workType: preselectWorkType(own, ports.runTodoWorkType(plan.quest, run), fitting),
        review: ports.reviewLine(plan.quest, phase.id, run),
        partnerRows: partnerRows(phase, plan.quest, plan.release, ports.lookup.placements(plan.quest), proposed),
        partnerQuests: ports.partnerQuests(plan.quest),
        ...(caller.agent ? { askedBy: caller.agent } : {}),
        warnings: plan.findings.filter((f) => f.severity === 'warning').map((f) => `${f.todo}: ${f.message}`),
    };
}

/** tomAi_queueReleaseTodo. */
export async function queueReleaseTodo(ports: ReleaseTodoQueuePorts, input: QueueReleaseTodoInput, caller: QueueCaller): Promise<Json> {
    const quest = caller.quest;
    const phaseId = str(input.releasePhaseTodo);
    if (!phaseId) { return refuse('noReleasePhaseTodo', '`releasePhaseTodo` names the release phase todo to queue.'); }
    const phaseRecord = ports.lookup.record(quest, phaseId);
    if (!phaseRecord || phaseRecord.quest !== quest || phaseRecord.entry.group_kind !== 'release_phase') {
        return refuse('notReleasePhaseTodo', `${quest}/${phaseId} is no release phase todo of this window's quest.`);
    }
    const releaseTodo = releaseTodoOf(ports.lookup, quest, phaseId);
    if (!releaseTodo) { return refuse('noReleaseTodo', `${phaseId} is a member of no release todo of quest ${quest}.`); }
    const status = str(phaseRecord.entry.status);
    if (status === 'completed' || status === 'cancelled') { return refuse('phaseDone', `${phaseId} is ${status}: there is nothing to queue.`); }
    if (ports.readRunRecord(quest, phaseId) !== undefined) {
        return refuse('alreadyQueued', `${phaseId} is queued already (config/release-todo-run.${phaseId}.yaml records it): a release phase todo keeps the way it started with.`);
    }
    // 1. The checks, before anything is queued.
    const plan = readReleaseTodoPlan(quest, releaseTodo, ports.lookup);
    const errors = plan.findings.filter((f) => f.severity === 'error');
    if (errors.length) { return refuse('planRefused', `The release todo ${releaseTodo} does not pass its checks: ${errors.map((f) => f.message).join(' ')}`, { findings: errors }); }
    const phase = plan.phaseTodos.find((p) => p.id === phaseId);
    if (!phase) { return refuse('notInPlan', `${phaseId} is not among the release phase todos of ${releaseTodo}.`); }
    // The lane: the release's own, unless one is named.
    let run = str(input.run);
    if (!run) {
        const at = plan.release?.lastIndexOf('@') ?? -1;
        try { run = releaseRunName(plan.release!.slice(0, at), plan.release!.slice(at + 1)); } catch {
            return refuse('noReleaseLane', `The release todo ${releaseTodo} names no release (\`<product>@<version>\`): name the lane with \`run\`.`);
        }
    }
    // 2. The lease.
    const lease = await leaseRefusal(ports, plan, run);
    if (lease) { return lease; }
    // Nothing to walk or wait for (only empty groups of this quest, or every member done): no item, completed now.
    if (nothingToRun(phase)) {
        ports.setTodoStatus(quest, phaseId, 'completed');
        return { ok: true, releasePhaseTodo: phaseId, releaseTodo, run, nothingToRun: true, completed: true };
    }
    // 3. The choices: from a token, else the dialog.
    let choice: QueueDialogAnswer;
    let chosenBy: 'user' | 'token';
    const workType = str(input.workType);
    const model = dialogModel(ports, plan, phase, run, caller, input.partners ?? {});
    if (input.token) {
        const taken = ports.tokens.take(input.token, quest, phaseId);
        if (!taken.ok) { return refuse(taken.code, taken.error); }
        if (workType && workType !== taken.token.workType) {
            return refuse('tokenMismatch', `The token chose ${taken.token.workType}, not ${workType}.`);
        }
        if (taken.token.kind === 'pick' && input.partners && Object.keys(input.partners).length) {
            return refuse('partnersNeedDialog', 'Members are sent to partners only from the queuing dialog: queue without a token to propose them there.');
        }
        choice = { workType: taken.token.workType, partners: { ...(taken.token.partners ?? {}) } };
        chosenBy = 'token';
        const bad = dialogAnswerRefusal(model, choice);
        if (bad) { return refuse('tokenStale', `The token's choice no longer fits: ${bad}.`); }
    } else {
        if (workType) {
            return refuse('tokenRequired', '`workType` is taken only with a token of the queuing dialog or of the process ask (tomAi_pickProcess): ask first, or leave it out to get the dialog.');
        }
        if (caller.agent) {
            ports.notifyUser('Queue a release phase todo', `${caller.agent} asks to queue ${phaseId} (${plan.release ?? releaseTodo}) in ${run}: the queuing dialog is open for you.`);
        }
        const answer = await ports.dialog(model);
        if (!answer) { return refuse('cancelled', `You cancelled the queuing of ${phaseId}: nothing was queued.`); }
        const bad = dialogAnswerRefusal(model, answer);
        if (bad) { return refuse('invalidChoice', bad); }
        choice = answer;
        chosenBy = 'user';
    }
    // 4. The way.
    const way = choice.workType === WORK_TYPE_NONE ? 'manual' as const : 'process' as const;
    // 5. The members for partners.
    const placements: Array<{ member: string; partner: string; delivered?: string; error?: string }> = [];
    for (const [member, partner] of Object.entries(choice.partners)) {
        const r = await ports.placePartner({ owner: quest, releaseTodo, member, partnerQuest: partner, note: `queued with release phase todo ${phaseId}` });
        placements.push(r.ok && r.action === 'placed' ? { member, partner, delivered: r.delivered } : { member, partner, error: r.ok ? 'not placed' : String(r.error) });
    }
    // 6. The queuing itself.
    const queued = way === 'process'
        ? await ports.queueProcessItem(quest, run, choice.workType, phaseId)
        : await ports.queueManual(plan, run, phaseId);
    if (!queued.ok) {
        return refuse('queueFailed', `${phaseId} was not queued in ${run}: ${queued.error}`, placements.length ? { placements } : {});
    }
    // 7. In progress, and the record.
    ports.setInProgress(quest, phaseId);
    ports.writeRunRecord(quest, phaseId, releaseTodoRunText({
        releasePhaseTodo: phaseId, releaseTodo, ...(plan.release ? { release: plan.release } : {}), run, way,
        ...(way === 'process' ? { process: choice.workType } : {}), item: queued.itemId, mode: model.mode, review: model.review,
        chosenBy, ...(caller.agent ? { askedBy: caller.agent } : {}), placements, ...('lane' in queued ? { lane: queued.lane as Array<{ key: string; item: string }> } : {}), queuedAt: ports.now().toISOString(),
    }));
    // The dialog's token: the same choices once more (e.g. after a failed queuing elsewhere).
    const token = chosenBy === 'user'
        ? ports.tokens.issue({ kind: 'dialog', quest, level: 'release-todo', workType: choice.workType, todo: phaseId, ...(Object.keys(choice.partners).length ? { partners: choice.partners } : {}) })
        : undefined;
    return {
        ok: true, releasePhaseTodo: phaseId, releaseTodo, ...(plan.release ? { release: plan.release } : {}), run, way,
        ...(way === 'process' ? { process: choice.workType } : {}), item: queued.itemId, chosenBy, placements,
        record: `config/release-todo-run.${phaseId}.yaml`, ...(token ? { token } : {}),
        ...(model.warnings.length ? { warnings: model.warnings } : {}),
    };
}

export interface PickProcessInput {
    quest?: string;
    level?: string;
    proposal?: string;
    /** The todo the pick is for: its token then serves only that todo. */
    todo?: string;
}

/** tomAi_pickProcess: the process ask. */
export async function pickProcess(ports: ReleaseTodoQueuePorts, input: PickProcessInput, caller: QueueCaller): Promise<Json> {
    const quest = str(input.quest) ?? caller.quest;
    const level = str(input.level) as PickProcessLevel | undefined;
    if (!level || !PICK_PROCESS_LEVELS.includes(level)) { return refuse('invalidLevel', `\`level\` is one of ${PICK_PROCESS_LEVELS.join(', ')}.`); }
    const todo = str(input.todo);
    const fitting = ports.fittingProcesses(quest, level, todo);
    const proposal = str(input.proposal);
    if (proposal && proposal !== WORK_TYPE_NONE && !fitting.includes(proposal)) {
        return refuse('unfittingProposal', `${proposal} is no fitting ${level} process here; the fitting ones: ${fitting.join(', ') || 'none'}.`, { fitting });
    }
    const answer = (process: string, askedUser: boolean): Json => ({
        ok: true, quest, level, process, askedUser, fitting,
        token: ports.tokens.issue({ kind: 'pick', quest, level, workType: process, ...(todo ? { todo } : {}) }),
    });
    // Nothing else to choose: answered at once.
    if (fitting.length === 0 && (!proposal || proposal === WORK_TYPE_NONE)) { return answer(WORK_TYPE_NONE, false); }
    if (fitting.length === 1 && (!proposal || proposal === fitting[0])) { return answer(fitting[0], false); }
    const first = proposal ?? fitting[0];
    const ordered = [first, ...[...fitting, WORK_TYPE_NONE].filter((v) => v !== first)];
    const picked = await ports.pick({
        title: `The ${level} process${todo ? ` for ${todo}` : ''}`,
        prompt: `${caller.agent ? `${caller.agent} asks: ` : ''}which process runs it (${quest})?${proposal ? ` Proposed: ${proposal}.` : ''}`,
        items: ordered.map((v) => ({ label: v === WORK_TYPE_NONE ? 'none (manual)' : v, value: v, ...(v === proposal ? { description: 'proposed' } : {}) })),
    });
    if (picked === undefined) { return refuse('dismissed', 'You closed the picker: no process was chosen.'); }
    return answer(picked, true);
}

/** Whether release phase todo `phase` has nothing to run: every member done, or an empty group of this quest. */
function nothingToRun(phase: PlanPhaseTodo): boolean {
    return phase.members.length > 0 && phase.members.every((m) => m.status === 'completed' || m.status === 'cancelled' || m.status === 'missing' || (m.where === 'walked' && m.empty === true));
}
