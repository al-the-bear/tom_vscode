/* eslint-disable @typescript-eslint/no-require-imports -- the live ports load the window's modules on use */
/**
 * Queuing a release phase todo (collab_execution 08_cex10; the service: services/releaseTodoQueueService.ts):
 * `tomAi_queueReleaseTodo` and the process ask `tomAi_pickProcess`, their live ports, and the command
 * `tomAi.queueReleaseTodo` the RELEASE TODOS editor's Queue action calls (you queue: the dialog opens for you).
 */

import * as fs from 'fs';
import * as path from 'path';

import type { SharedToolDefinition } from './shared-tool-registry';
import {
    pickProcess, queueReleaseTodo, type PickProcessInput, type QueueCaller, type QueueReleaseTodoInput, type ReleaseTodoQueuePorts,
} from '../services/releaseTodoQueueService';
import { ChoiceTokens, parseReleaseTodoRunRecord, releaseTodoRunFile, withLane, type PickProcessLevel } from '../utils/releaseTodoQueue';
import type { ManualLanePorts } from '../services/releaseManualLane';
import type { QueueControl } from '../utils/queueControlItems';
import type { PlanLookup } from '../utils/releaseTodoPlan';

/** The command the Queue action on a release phase todo runs: `{todoId}` (the window's quest). */
export const QUEUE_RELEASE_TODO_COMMAND = 'tomAi.queueReleaseTodo';

/** The window's tokens (the dialog's and the process ask's). */
const tokens = new ChoiceTokens();

const levelKey = (level: PickProcessLevel): 'releaseTodo' | 'group' | 'todo' => (level === 'release-todo' ? 'releaseTodo' : level);

/** The queuing dialog, set by the extension at activation (handlers/releaseTodoQueueDialog.ts: tools/ import no handlers/). */
let dialogHost: ReleaseTodoQueuePorts['dialog'] | undefined;

/** Set the queuing dialog the live ports open. */
export function setReleaseTodoQueueDialog(show: ReleaseTodoQueuePorts['dialog'] | undefined): void { dialogHost = show; }

function questsRoot(): string {
    const root = (require('../utils/workspacePaths') as typeof import('../utils/workspacePaths')).WsPaths.ai('quests');
    if (!root) { throw new Error('There is no _ai folder in this workspace.'); }
    return root;
}

const runRecordPath = (quest: string, todo: string): string => path.join(questsRoot(), quest, 'config', releaseTodoRunFile(todo));

/** The answer of tomAi_addQueueItem's own path (its checks apply): the item id, or the error. */
async function addQueueItem(input: Record<string, unknown>): Promise<{ ok: true; itemId: string } | { ok: false; error: string }> {
    const { addQueueItemImpl } = require('./prompt-queue-tools') as typeof import('./prompt-queue-tools');
    const { livePromptQueueAccess } = require('./chat-enhancement-tools') as typeof import('./chat-enhancement-tools');
    const text = await addQueueItemImpl(livePromptQueueAccess, input as never);
    try {
        const r = JSON.parse(String(text)) as { id?: string; error?: string; ok?: boolean };
        return r.id ? { ok: true, itemId: r.id } : { ok: false, error: r.error ?? String(text) };
    } catch { return { ok: false, error: String(text) }; }
}

/** The live ports. */
export function liveReleaseTodoQueuePorts(): ReleaseTodoQueuePorts {
    const { livePlanLookup } = require('./release-todo-tools') as typeof import('./release-todo-tools');
    const workType = () => (require('./work-type-tools') as typeof import('./work-type-tools')).liveWorkTypePorts();
    const modes = () => require('../services/revisioningModeLookup') as typeof import('../services/revisioningModeLookup');
    const lookup = livePlanLookup();
    return {
        lookup,
        fittingProcesses: (quest, level, todo, run) => {
            const { fittingTodoProcesses } = require('../utils/workType') as typeof import('../utils/workType');
            const ports = workType();
            const mode = todo ? modes().liveProcessTodoMode(quest, todo, run).mode : ports.questMode(quest);
            return fittingTodoProcesses({ processes: ports.processes(), ...(mode ? { questMode: mode } : {}) })[levelKey(level)];
        },
        modeLine: (quest, todo, run) => {
            const m = modes().liveUnitMode(quest, { kind: 'group', id: todo }, run);
            return `${m.mode} (from the ${m.source}${m.from ? ` ${m.from}` : ''})${m.branch ? `, branch ${m.branch}` : ''}`;
        },
        runTodoWorkType: (quest, run) => {
            const ports = workType();
            return ports.runWorkType(run)?.todo ?? ports.questWorkType(quest)?.todo;
        },
        reviewLine: (quest, todo, run) => {
            const { resolveReviewFor, liveReviewPorts } = require('../services/reviewTodos') as typeof import('../services/reviewTodos');
            const { reviewLine } = require('../utils/reviewSetting') as typeof import('../utils/reviewSetting');
            return reviewLine(resolveReviewFor(liveReviewPorts(), quest, todo, run));
        },
        releaseKind: (quest, releaseTodo) => {
            const { readTodoProcess } = require('../managers/todoProcessPositions') as typeof import('../managers/todoProcessPositions');
            return readTodoProcess({ quest, todoId: releaseTodo, process: 'tom_specs' })?.variables['release-kind'];
        },
        releaseLeaseHolder: async (product, line) => {
            const { liveReleaseLeasePorts } = require('./leasesLive') as typeof import('./leasesLive');
            const { releaseLeaseOf } = require('../services/releaseLease') as typeof import('../services/releaseLease');
            const p = liveReleaseLeasePorts();
            if (!p) { return 'unavailable'; }
            const held = await releaseLeaseOf(p, product, line);
            return held ? { lane: held.holder.lane, quest: held.holder.quest } : undefined;
        },
        partnerQuests: (owner) => lookup.quests().filter((q) => q !== owner).sort(),
        dialog: async (model) => {
            if (!dialogHost) { throw new Error('the queuing dialog is not set up in this window'); }
            return dialogHost(model);
        },
        pick: async (o) => {
            const vscode = require('vscode') as typeof import('vscode');
            const picked = await vscode.window.showQuickPick(o.items, { title: o.title, placeHolder: o.prompt, ignoreFocusOut: true });
            return picked?.value;
        },
        notifyUser: (title, text) => { void (require('vscode') as typeof import('vscode')).window.showInformationMessage(`${title}: ${text}`); },
        placePartner: async (input) => {
            const { placePartnerMember } = require('../services/partnerMembers') as typeof import('../services/partnerMembers');
            const { livePartnerMemberPorts } = require('./partner-member-tools') as typeof import('./partner-member-tools');
            return placePartnerMember(livePartnerMemberPorts(), input);
        },
        queueProcessItem: (_quest, run, process, todo) => addQueueItem({ process: { id: process, todo }, run, deferSend: false }),
        queueManual: async (plan, run, todo) => {
            try {
                const { queueManualLane } = require('../services/releaseManualLane') as typeof import('../services/releaseManualLane');
                const lane = await queueManualLane(liveManualLanePorts(lookup), plan, todo, run);
                return { ok: true, itemId: lane[0].item, lane };
            } catch (e) { return { ok: false, error: (e as Error).message }; }
        },
        setTodoStatus: (quest, todo, status) => {
            (require('../managers/questTodoManager') as typeof import('../managers/questTodoManager')).updateTodoRecord(quest, todo, { status });
        },
        setInProgress: (quest, todo) => {
            (require('../managers/questTodoManager') as typeof import('../managers/questTodoManager')).updateTodoRecord(quest, todo, { status: 'in-progress' });
        },
        readRunRecord: (quest, todo) => { try { return fs.readFileSync(runRecordPath(quest, todo), 'utf-8'); } catch { return undefined; } },
        writeRunRecord: (quest, todo, text) => {
            const file = runRecordPath(quest, todo);
            fs.mkdirSync(path.dirname(file), { recursive: true });
            fs.writeFileSync(file, text, 'utf-8');
        },
        tokens,
        now: () => new Date(),
    };
}

/** The live ports of the manual lane (services/releaseManualLane.ts): this window's queue. */
export function liveManualLanePorts(lookup: PlanLookup): ManualLanePorts {
    const queue = () => (require('../managers/promptQueueManager') as typeof import('../managers/promptQueueManager')).PromptQueueManager.instance;
    return {
        lookup,
        enqueueControl: async (run, control) => {
            const { controlText } = require('../utils/queueControlItems') as typeof import('../utils/queueControlItems');
            return (await queue().enqueue({ originalText: controlText(control), control, run, runIsExplicit: true, initialStatus: 'pending', deferSend: true })).id;
        },
        enqueueWalk: async (quest, run, kind, id, session) => {
            const { todoQueueItemSpec, todoItemPromptText } = require('../utils/todoQueueItems') as typeof import('../utils/todoQueueItems');
            const { effectiveGroupDefault } = require('../utils/groupPrompts') as typeof import('../utils/groupPrompts');
            const { groupPromptDirs } = require('../services/groupPromptDirs') as typeof import('../services/groupPromptDirs');
            const { readGroupPrompts } = require('../services/groupPromptStore') as typeof import('../services/groupPromptStore');
            const { findTodoRecordById, todoForQueueItemOf } = require('../managers/questTodoManager') as typeof import('../managers/questTodoManager');
            const spec = todoQueueItemSpec(kind, quest, id, todoForQueueItemOf(findTodoRecordById(quest, id)));
            if (!spec.ok) { throw new Error(spec.error); }
            const dirs = groupPromptDirs(quest);
            const walkPrompt = effectiveGroupDefault(dirs ? readGroupPrompts(dirs) : []).text;
            const item = await queue().enqueue({
                originalText: kind === 'todo' ? todoItemPromptText(walkPrompt) : walkPrompt, repeatCount: spec.repeatCount, todoIdPattern: spec.todoIdPattern,
                run, runIsExplicit: true, workType: 'none', processChoice: 'none', session: { ...session }, initialStatus: 'pending', deferSend: true,
            });
            return item.id;
        },
        setRunVariables: (run, variables) => {
            const vars = (require('../managers/chatVariablesStore') as typeof import('../managers/chatVariablesStore')).ChatVariablesStore.instance;
            vars.withRun(run, () => vars.setCustomBulk(variables, 'agent'));
        },
        itemStatus: (id) => queue().getById(id)?.status,
        removeItem: (id) => { queue().remove(id); },
        runAutoSend: (run) => queue().runQueueSettings(run).autoSend !== false,
        setRunAutoSend: (run, on, source, opts) => { queue().setRunAutoSend(run, on, source, opts); },
    };
}

/**
 * The re-plan of a release's manual lanes (tomAi_updateReleaseTodo changed release todo `releaseTodo` of `quest`): each
 * release phase todo queued the manual way is rebuilt from its current phase on; its record keeps the new lane.
 */
export async function rebuildManualLanesLive(quest: string, releaseTodo: string): Promise<Array<{ phaseTodo: string; removed: number; added: number }>> {
    const { livePlanLookup } = require('./release-todo-tools') as typeof import('./release-todo-tools');
    const { readReleaseTodoPlan } = require('../utils/releaseTodoPlan') as typeof import('../utils/releaseTodoPlan');
    const { rebuildManualLane } = require('../services/releaseManualLane') as typeof import('../services/releaseManualLane');
    const lookup = livePlanLookup();
    const plan = readReleaseTodoPlan(quest, releaseTodo, lookup);
    const done: Array<{ phaseTodo: string; removed: number; added: number }> = [];
    for (const pt of plan.phaseTodos) {
        let text: string;
        try { text = fs.readFileSync(runRecordPath(quest, pt.id), 'utf-8'); } catch { continue; }
        const rec = parseReleaseTodoRunRecord(text);
        if (!rec || rec.way !== 'manual' || rec.releaseTodo !== releaseTodo) { continue; }
        const r = await rebuildManualLane(liveManualLanePorts(lookup), plan, pt.id, rec.run, rec.lane);
        fs.writeFileSync(runRecordPath(quest, pt.id), withLane(text, r.lane), 'utf-8');
        done.push({ phaseTodo: pt.id, removed: r.removed.length, added: r.added.length });
    }
    return done;
}

/** How long the live phase hold keeps a verdict before it reads the todo files of every quest again. */
const PHASE_HOLD_LOOK_MS = 10_000;
const phaseHoldSeen = new Map<string, { at: number; generation: number; verdict: ReturnType<typeof import('../utils/releaseTodoPlan').phaseHoldVerdict> }>();

/** The queue's phase-hold generation (PromptQueueManager.recheckPhaseHolds bumps it: a todo file changed, a heartbeat, a resend, the timer). */
function phaseHoldGeneration(): number {
    try { return (require('../managers/promptQueueManager') as typeof import('../managers/promptQueueManager')).PromptQueueManager.instance.phaseHoldGeneration; } catch { return 0; }
}

/**
 * The live phase hold (the manual way's `phase-hold` items, 08_cex11; a process item's hold, 08_cex12): the plan read
 * from the todo files on disk. `control.releaseTodo` unset: the release todo holding `phaseTodo` (a process item knows
 * its release phase todo only). A verdict is kept for 10 s, unless the queue's phase-hold generation moved on.
 */
export function livePhaseHoldLook(quest: string, control: Pick<QueueControl, 'releaseTodo' | 'phaseTodo' | 'phase'>): ReturnType<typeof import('../utils/releaseTodoPlan').phaseHoldVerdict> {
    const key = `${quest}/${control.releaseTodo ?? ''}/${control.phaseTodo}#${control.phase}`;
    const seen = phaseHoldSeen.get(key);
    const generation = phaseHoldGeneration();
    if (seen && seen.generation === generation && Date.now() - seen.at < PHASE_HOLD_LOOK_MS) { return seen.verdict; }
    const { livePlanLookup } = require('./release-todo-tools') as typeof import('./release-todo-tools');
    const { readReleaseTodoPlan, phaseHoldVerdict } = require('../utils/releaseTodoPlan') as typeof import('../utils/releaseTodoPlan');
    const lookup = livePlanLookup();
    const releaseTodo = control.releaseTodo ?? releaseTodoHolding(lookup, quest, control.phaseTodo ?? '');
    const verdict = releaseTodo
        ? phaseHoldVerdict(readReleaseTodoPlan(quest, releaseTodo, lookup), { phaseTodo: control.phaseTodo ?? '', phase: control.phase ?? 0 })
        : { verdict: 'inconsistent' as const, reason: `${quest}/${control.phaseTodo} is a member of no release todo of quest ${quest}` };
    if (verdict.verdict === 'release') { phaseHoldSeen.delete(key); } else { phaseHoldSeen.set(key, { at: Date.now(), generation, verdict }); }
    return verdict;
}

/** The release todo of `quest` whose `comprised_of` holds `phaseTodo`. */
export function releaseTodoHolding(lookup: PlanLookup, quest: string, phaseTodo: string): string | undefined {
    return lookup.liveRecords(quest).find((r) => r.entry.group_kind === 'release' && Array.isArray(r.entry.comprised_of)
        && (r.entry.comprised_of as unknown[]).map(String).some((m) => m === phaseTodo || m === `${quest}/${phaseTodo}`))?.id;
}

/** An inconsistent phase hold stopped a process item: an event to the release's coordinator (its release master). */
export function livePhaseHoldInconsistent(quest: string, phaseTodo: string, reason: string): void {
    const { liveReleaseEvent } = require('./release-todo-control-tools') as typeof import('./release-todo-control-tools');
    liveReleaseEvent(quest, phaseTodo, `**Phase hold inconsistent** — the process item of ${quest}/${phaseTodo} stopped: ${reason}`, { kind: 'phase-hold-inconsistent', quest, phaseTodo, reason });
}

/** The caller of a tool: an agent of the window's quest, in the lane its queue item runs in. */
function agentCaller(): QueueCaller {
    const quest = (require('../utils/workspacePaths') as typeof import('../utils/workspacePaths')).WsPaths.getWorkspaceQuestId() || 'default';
    let run = 'default';
    try { run = (require('../services/queueRoleContext') as typeof import('../services/queueRoleContext')).currentQueueRole()?.run ?? run; } catch { /* outside the queue */ }
    return { quest, agent: `${quest}/${run}` };
}

/** The Queue action: you queue release phase todo `todoId` of the window's quest (in `run`, default its release's lane); the answer is shown. */
export async function queueReleaseTodoAsUser(todoId: string, run?: string): Promise<Record<string, unknown>> {
    const quest = (require('../utils/workspacePaths') as typeof import('../utils/workspacePaths')).WsPaths.getWorkspaceQuestId() || 'default';
    const r = await queueReleaseTodo(liveReleaseTodoQueuePorts(), { releasePhaseTodo: todoId, ...(run ? { run } : {}) }, { quest });
    const vscode = require('vscode') as typeof import('vscode');
    if (r.ok) {
        void vscode.window.showInformationMessage(`${todoId} queued in ${String(r.run)} (${String(r.way)} way${r.process ? `: ${String(r.process)}` : ''}).`);
    } else if (r.code !== 'cancelled') {
        void vscode.window.showWarningMessage(`${todoId} was not queued: ${String(r.error)}`);
    }
    return r;
}

export const QUEUE_RELEASE_TODO_TOOL: SharedToolDefinition<QueueReleaseTodoInput> = {
    name: 'tomAi_queueReleaseTodo',
    displayName: 'Queue Release Phase Todo',
    description:
        'Queue a release phase todo (`releasePhaseTodo`, of this window\'s quest) in the lane that runs it: `run`, default its release\'s lane '
        + '`rel-<product>-<major>_<minor>_<patch>`. In order: the release todo\'s checks (`planRefused` with `findings`); the release lease — a release '
        + 'lane whose release does not hold `named://release/<product>@<line>` is refused (`noReleaseLease`; an emergency release holds none); '
        + 'the queuing dialog, opened for the user and waited for (no deadline, no deputy): the revisioning mode, the work type (the fitting '
        + 'release-todo processes and none = manual), the review setting, the members for partners (`partners` {member: quest} are proposals '
        + 'shown there); Cancel queues nothing (`cancelled`). `workType` is taken only with `token` (of tomAi_pickProcess or of an earlier '
        + 'dialog), which skips the dialog. Then the members chosen for partners are placed with a request to each partner\'s quest master, '
        + 'one process item (a process chosen) or a group walk (none) is queued, the todo goes to in-progress and '
        + '`config/release-todo-run.<id>.yaml` records it. Answers `{ok, run, way, process?, item, placements, record, token?}`. Starting '
        + 'the release itself is tomAi_startRelease.',
    tags: ['queue', 'release', 'tom-ai-chat'],
    readOnly: false,
    requiresApproval: false,
    inputSchema: {
        type: 'object',
        required: ['releasePhaseTodo'],
        properties: {
            releasePhaseTodo: { type: 'string', description: 'The release phase todo (`group_kind: release_phase`) of this window\'s quest.' },
            run: { type: 'string', description: 'The lane. Default: its release\'s lane.' },
            workType: { type: 'string', description: 'A process id or `none`; only with `token`.' },
            token: { type: 'string', description: 'A token of tomAi_pickProcess (level release-todo) or of an earlier queuing dialog.' },
            partners: { type: 'object', additionalProperties: { type: 'string' }, description: 'Member → partner quest, proposed in the dialog.' },
        },
    },
    execute: async (input) => JSON.stringify(await queueReleaseTodo(liveReleaseTodoQueuePorts(), input ?? {}, agentCaller())),
};

export const PICK_PROCESS_TOOL: SharedToolDefinition<PickProcessInput> = {
    name: 'tomAi_pickProcess',
    displayName: 'Pick Process',
    description:
        'The process ask: which process runs a unit of `level` (`release-todo`, `group` or `todo`) in `quest` (default this window\'s). The '
        + 'fitting processes of the level (their revisioning modes fit the quest\'s, or `todo`\'s own) and none (manual). Answered at once when '
        + 'there is nothing else to choose (no fitting process, or one and no other proposal); otherwise the user\'s picker, `proposal` '
        + 'preselected, no deadline, no deputy. Answers `{ok, process, askedUser, fitting, token}`: the token lets tomAi_queueReleaseTodo '
        + 'take the process without its dialog (with `todo` it serves that todo only). Refused: `invalidLevel`, `unfittingProposal`, `dismissed`.',
    tags: ['queue', 'release', 'tom-ai-chat'],
    readOnly: false,
    requiresApproval: false,
    inputSchema: {
        type: 'object',
        required: ['level'],
        properties: {
            quest: { type: 'string' },
            level: { type: 'string', enum: ['release-todo', 'group', 'todo'] },
            proposal: { type: 'string', description: 'A process id or `none`, preselected.' },
            todo: { type: 'string', description: 'The todo the pick is for: its mode decides the fitting processes, and the token serves only it.' },
        },
    },
    execute: async (input) => JSON.stringify(await pickProcess(liveReleaseTodoQueuePorts(), input ?? {}, agentCaller())),
};

export const RELEASE_TODO_QUEUE_TOOLS = [QUEUE_RELEASE_TODO_TOOL, PICK_PROCESS_TOOL];
