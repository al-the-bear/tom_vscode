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
import { ChoiceTokens, releaseTodoRunFile, type PickProcessLevel } from '../utils/releaseTodoQueue';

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
    const { ADD_QUEUE_ITEM_TOOL } = require('./prompt-queue-tools') as typeof import('./prompt-queue-tools');
    const text = await ADD_QUEUE_ITEM_TOOL.execute(input as never);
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
        queueManual: (_quest, run, todo) => addQueueItem({ group: todo, run, process: 'none', deferSend: false, confirm: true }),
        setInProgress: (quest, todo) => {
            (require('../managers/questTodoManager') as typeof import('../managers/questTodoManager')).updateTodo(quest, todo, { status: 'in-progress' } as never);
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

/** The caller of a tool: an agent of the window's quest, in the lane its queue item runs in. */
function agentCaller(): QueueCaller {
    const quest = (require('../utils/workspacePaths') as typeof import('../utils/workspacePaths')).WsPaths.getWorkspaceQuestId() || 'default';
    let run = 'default';
    try { run = (require('../services/queueRoleContext') as typeof import('../services/queueRoleContext')).currentQueueRole()?.run ?? run; } catch { /* outside the queue */ }
    return { quest, agent: `${quest}/${run}` };
}

/** The Queue action: you queue release phase todo `todoId` of the window's quest; the answer is shown. */
export async function queueReleaseTodoAsUser(todoId: string): Promise<Record<string, unknown>> {
    const quest = (require('../utils/workspacePaths') as typeof import('../utils/workspacePaths')).WsPaths.getWorkspaceQuestId() || 'default';
    const r = await queueReleaseTodo(liveReleaseTodoQueuePorts(), { releasePhaseTodo: todoId }, { quest });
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
