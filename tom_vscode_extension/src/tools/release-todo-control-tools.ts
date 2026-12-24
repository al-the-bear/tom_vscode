/* eslint-disable @typescript-eslint/no-require-imports -- the live ports load the window's modules on use */
/**
 * Failures, stops and changes of a release todo, live (collab_execution 08_cex13; the rules:
 * services/releaseTodoControl.ts): the tool `tomAi_releaseTodoAction`, the command `tomAi.releaseItemAction` (the
 * item's and the notification's buttons), the watch that marks a failed release item, tells the release master and
 * offers Retry / Cancel group / Abort release todo, and the checks a todo-file change runs (release todos completed,
 * hand changes reported).
 */

import * as fs from 'fs';
import * as path from 'path';

import type { SharedToolDefinition } from './shared-tool-registry';
import {
    abortReleaseTodo, cancelFailedMember, pauseReleaseTodo, releaseFailureOf, reportFailure, reportHandChanges, resumeReleaseTodo, retryFailed,
    settleReleaseTodos, withdrawReleaseTodo, type ReleaseControlPorts,
} from '../services/releaseTodoControl';
import { QUEST_MASTER_RUN } from '../utils/releaseEventRouting';
import { parseReleaseTodoRunRecord, releaseTodoRunFile } from '../utils/releaseTodoQueue';

/** The command the failed item's and the notification's buttons run: `{itemId, action}`. */
export const RELEASE_ITEM_ACTION_COMMAND = 'tomAi.releaseItemAction';

const RECORD = /^release-todo-run\.(.+)\.yaml$/;

function questsRoot(): string {
    const root = (require('../utils/workspacePaths') as typeof import('../utils/workspacePaths')).WsPaths.ai('quests');
    if (!root) { throw new Error('There is no _ai folder in this workspace.'); }
    return root;
}
const configDir = (quest: string): string => path.join(questsRoot(), quest, 'config');
const queue = () => (require('../managers/promptQueueManager') as typeof import('../managers/promptQueueManager')).PromptQueueManager.instance;
const windowQuest = (): string => (require('../utils/workspacePaths') as typeof import('../utils/workspacePaths')).WsPaths.getWorkspaceQuestId() || 'default';

function messages() {
    const live = (require('./agentMessagesLive') as typeof import('./agentMessagesLive')).liveAgentMessages();
    if (!live) { throw new Error('the agent messages are not running in this window'); }
    return live.delivery;
}

/** An event about `quest`/`todo` to its release's coordinator (the release master), routed by 02b_rcy6. */
export function liveReleaseEvent(quest: string, todo: string, text: string, data: Record<string, unknown>): void {
    try {
        const targets = (require('../services/todoResolverLive') as typeof import('../services/todoResolverLive')).liveRouteEvent(quest, todo);
        for (const t of targets) {
            void messages().sendEvent({ quest: t.quest, run: t.run }, text, { data: { ...data, category: t.category }, ...(t.release ? { release: t.release } : {}) });
        }
    } catch { /* no messages here: the item and the log say it */ }
}

/** The live ports: this window's queue, the todo files, the event routing and the messages. */
export function liveReleaseControlPorts(): ReleaseControlPorts {
    const { livePlanLookup } = require('./release-todo-tools') as typeof import('./release-todo-tools');
    const todos = () => require('../managers/questTodoManager') as typeof import('../managers/questTodoManager');
    return {
        lookup: livePlanLookup(),
        records: (quest) => {
            let names: string[] = [];
            try { names = fs.readdirSync(configDir(quest)).filter((n) => RECORD.test(n)); } catch { return []; }
            return names.map((n) => ({ phaseTodo: RECORD.exec(n)![1], text: fs.readFileSync(path.join(configDir(quest), n), 'utf-8') }));
        },
        writeRecord: (quest, todo, text) => { fs.writeFileSync(path.join(configDir(quest), releaseTodoRunFile(todo)), text, 'utf-8'); },
        deleteRecord: (quest, todo) => { try { fs.rmSync(path.join(configDir(quest), releaseTodoRunFile(todo))); } catch { /* gone already */ } },
        items: () => queue().items.map((i) => ({
            id: i.id, status: i.status, ...(i.run ? { run: i.run } : {}), ...(i.process ? { process: { id: i.process.id, todo: i.process.todo } } : {}),
            ...(i.status === 'sending' && i.awaitingAnswer === true ? { turnRunning: true } : {}),
        })),
        retry: async (id) => {
            const item = queue().getById(id);
            if (!item) { return { ok: false, reason: `no item ${id}` }; }
            delete item.releaseFailure;
            try {
                if (item.lastDispatched) { await queue().resendLastPrompt(id); return { ok: true }; }
                const r = queue().changeItemStatus(id, 'pending');
                return r.ok ? { ok: true } : { ok: false, reason: r.reason };
            } catch (e) { return { ok: false, reason: (e as Error).message }; }
        },
        markDone: (id, answer) => { queue().markItemDone(id, answer); },
        removeItem: (id) => { queue().remove(id); },
        abortProcessItem: (id) => { queue().abortProcessItem(id); },
        cancelProcessMember: (id) => queue().cancelProcessMember(id),
        setNotifyData: (id, data) => { queue().setNotifyData(id, data); },
        runAutoSend: (run) => queue().runQueueSettings(run).autoSend !== false,
        setRunAutoSend: (run, on, source) => { queue().setRunAutoSend(run, on, source); },
        turnEnded: async (id) => {
            for (;;) {
                const item = queue().getById(id);
                if (!item || item.status !== 'sending' || item.awaitingAnswer !== true) { return; }
                await new Promise((r) => setTimeout(r, 500));
            }
        },
        setTodoStatus: (quest, id, status) => { todos().updateTodo(quest, id, { status } as never); },
        sendEvent: (quest, todo, text, data) => { liveReleaseEvent(quest, todo, text, data); },
        messageQuestMaster: (quest, text, data) => {
            try { void messages().sendEvent({ quest, run: QUEST_MASTER_RUN }, text, { data }); } catch { /* no messages here */ }
        },
        removePlacement: async (owner, releaseTodo, member, partner) => {
            const { placePartnerMember } = require('../services/partnerMembers') as typeof import('../services/partnerMembers');
            const { livePartnerMemberPorts } = require('./partner-member-tools') as typeof import('./partner-member-tools');
            const r = await placePartnerMember(livePartnerMemberPorts(), { owner, releaseTodo, member, partnerQuest: partner, remove: true });
            return r.ok ? { ok: true } : { ok: false, error: r.error };
        },
        confirm: async (question, detail) => {
            const vscode = require('vscode') as typeof import('vscode');
            return (await vscode.window.showWarningMessage(question, { modal: true, detail }, 'Remove')) === 'Remove';
        },
        takeDownAgentGroups: (release, reason) => { (require('./agentCollabLive') as typeof import('./agentCollabLive')).takeDownReleaseGroupsHere(release, reason); },
        now: () => new Date(),
    };
}

const ACTIONS = ['retry', 'cancel-group', 'abort', 'pause', 'resume', 'withdraw'] as const;
export type ReleaseTodoAction = (typeof ACTIONS)[number];

export interface ReleaseTodoActionInput {
    action?: string;
    /** The release todo (its id in this window's quest), for pause, resume, abort, withdraw. */
    releaseTodo?: string;
    /** Or the release (`<product>@<version>`): its release todo. */
    release?: string;
    /** The failed queue item, for retry and cancel-group (abort: its release todo). */
    item?: string;
}

/** The release todo an input names: `releaseTodo`, the release's, or the failed item's. */
function releaseTodoOf(ports: ReleaseControlPorts, quest: string, input: ReleaseTodoActionInput): string | undefined {
    if (input.releaseTodo?.trim()) { return input.releaseTodo.trim(); }
    if (input.release?.trim()) {
        return ports.lookup.liveRecords(quest).find((r) => r.entry.group_kind === 'release' && r.entry.release === input.release!.trim())?.id;
    }
    return input.item ? releaseFailureOf(ports, quest, input.item)?.releaseTodo : undefined;
}

/** Carry out `input.action` in `quest`. */
export async function releaseTodoActionImpl(ports: ReleaseControlPorts, quest: string, input: ReleaseTodoActionInput): Promise<Record<string, unknown>> {
    const action = input.action as ReleaseTodoAction;
    if (!ACTIONS.includes(action)) { return { ok: false, code: 'invalidAction', error: `\`action\` is one of ${ACTIONS.join(', ')}.` }; }
    if (action === 'retry' || action === 'cancel-group') {
        if (!input.item) { return { ok: false, code: 'noItem', error: `\`${action}\` names the failed queue \`item\`.` }; }
        return action === 'retry' ? retryFailed(ports, quest, input.item) : cancelFailedMember(ports, quest, input.item);
    }
    const releaseTodo = releaseTodoOf(ports, quest, input);
    if (!releaseTodo) { return { ok: false, code: 'noReleaseTodo', error: 'Name the release todo (`releaseTodo`), its `release`, or a failed `item` of it.' }; }
    switch (action) {
        case 'pause': return pauseReleaseTodo(ports, quest, releaseTodo);
        case 'resume': return resumeReleaseTodo(ports, quest, releaseTodo);
        case 'abort': return abortReleaseTodo(ports, quest, releaseTodo);
        default: return withdrawReleaseTodo(ports, quest, releaseTodo);
    }
}

/** The command: the item's or the notification's button, `{itemId, action}`; the answer is shown when it refused. */
export async function releaseItemActionCommand(args?: { itemId?: string; action?: string }): Promise<Record<string, unknown>> {
    const r = await releaseTodoActionImpl(liveReleaseControlPorts(), windowQuest(), { action: args?.action, item: args?.itemId });
    if (!r.ok) {
        const vscode = require('vscode') as typeof import('vscode');
        void vscode.window.showWarningMessage(`The release action ${args?.action ?? ''} was not taken: ${String(r.error)}`);
    }
    return r;
}

/** A failed item of a release: marked, the release master told, the user offered Retry / Cancel group / Abort release todo. */
export function handleReleaseItemFailed(itemId: string, error: string, ports: ReleaseControlPorts = liveReleaseControlPorts(), quest = windowQuest(), ask?: (text: string, choices: string[]) => Promise<string | undefined>): boolean {
    // A chosen process gone before its item started: the record goes and the queuing dialog opens again.
    if (/no process "[^"]+" under _ai\/processes/.test(error)) {
        const reopened = reopenForMissingProcess(ports, quest, itemId);
        if (reopened) { return true; }
    }
    const failure = reportFailure(ports, quest, itemId, error);
    if (!failure) { return false; }
    queue().setReleaseFailure(itemId, failure);
    const show = ask ?? (async (text: string, choices: string[]) => (await (require('vscode') as typeof import('vscode')).window.showWarningMessage(text, ...choices)));
    void show(`A release item failed: ${failure.member ? `the walk of ${failure.member}` : `the process of ${failure.phaseTodo}`} (${failure.release ?? failure.releaseTodo}). Nothing behind it is sent.`, ['Retry', 'Cancel group', 'Abort release todo'])
        .then((choice) => {
            const action = choice === 'Retry' ? 'retry' : choice === 'Cancel group' ? 'cancel-group' : choice === 'Abort release todo' ? 'abort' : undefined;
            if (action) { void releaseItemActionCommand({ itemId, action }); }
        });
    return true;
}

/** A release phase todo whose chosen process is gone before its item started: record, item and status undone, the dialog again. */
function reopenForMissingProcess(ports: ReleaseControlPorts, quest: string, itemId: string): boolean {
    for (const r of ports.records(quest)) {
        const record = parseReleaseTodoRunRecord(r.text);
        if (!record || record.way !== 'process' || record.item !== itemId) { continue; }
        ports.removeItem(itemId);
        ports.deleteRecord(quest, r.phaseTodo);
        ports.setTodoStatus(quest, r.phaseTodo, 'group');
        const { queueReleaseTodoAsUser } = require('./release-todo-queue-tools') as typeof import('./release-todo-queue-tools');
        void queueReleaseTodoAsUser(r.phaseTodo, record.run);
        return true;
    }
    return false;
}

/** After a todo-file change: release phase todos and release todos completed, hand changes reported. */
export function releaseTodoChecks(ports: ReleaseControlPorts = liveReleaseControlPorts(), quest = windowQuest()): { completed: string[]; handChanges: number } {
    const completed = settleReleaseTodos(ports, quest);
    const handChanges = reportHandChanges(ports, quest).length;
    return { completed, handChanges };
}

/**
 * Start the window's watch: a failed item of a release handled, the items failed before a reload marked again, hand
 * changes looked for when the queue changes (debounced). Answers the stop function.
 */
export function startReleaseControlWatch(): () => void {
    const q = queue();
    const quest = windowQuest();
    try {
        const ports = liveReleaseControlPorts();
        for (const item of q.items.filter((i) => i.status === 'error')) {
            const failure = releaseFailureOf(ports, quest, item.id);
            if (failure) { q.setReleaseFailure(item.id, failure); }
        }
    } catch { /* no _ai here */ }
    // After a reload the Waits and phase holds look at the store and the todo files again.
    setTimeout(() => { try { q.recheckPhaseHolds(); } catch { /* the queue is gone */ } }, 0);
    const unlisten = q.onItemFinished((item, outcome) => {
        if (outcome.kind !== 'error') { return; }
        try { handleReleaseItemFailed(item.id, outcome.message); } catch { /* not a release item */ }
    });
    let timer: ReturnType<typeof setTimeout> | undefined;
    const sub = q.onDidChange(() => {
        if (timer) { clearTimeout(timer); }
        timer = setTimeout(() => {
            timer = undefined;
            try { reportHandChanges(liveReleaseControlPorts(), windowQuest()); } catch { /* no _ai here */ }
        }, 2000);
    });
    return () => { unlisten(); sub.dispose(); if (timer) { clearTimeout(timer); } };
}

export const RELEASE_TODO_ACTION_TOOL: SharedToolDefinition<ReleaseTodoActionInput> = {
    name: 'tomAi_releaseTodoAction',
    displayName: 'Release Todo Action',
    description:
        'Stop or change a queued release todo of this window\'s quest (its release phase todos queued with tomAi_queueReleaseTodo). `action`: '
        + '`retry` (a failed `item` sent again), `cancel-group` (the failed `item`\'s member counted as finished: cancelled in its todo file; in a '
        + 'manual lane its Notify sent with `data: {outcome: cancelled}`, in the process way the loop goes on), `pause` / `resume` (the auto-send '
        + 'of its lanes; a running prompt finishes), `abort` (its unsent items removed, a running item stopped after its current prompt with its '
        + 'leases, its release phase todos back to `group`, their records removed — completed work, branches and the release lease stay; '
        + 'another quest\'s groups are never touched, that quest\'s quest master is told; partner members placed for the release are offered '
        + 'for removal), `withdraw` (the release withdrawn: aborted, the placements ended and the partners told, the release todo and its '
        + 'release phase todos cancelled). Name the release todo by `releaseTodo`, `release` or a failed `item`. A later tomAi_queueReleaseTodo '
        + 'builds only what is not completed. Refused: `invalidAction`, `noItem`, `noReleaseTodo`, `notReleaseItem`, `notQueued`, `cancelRefused`.',
    tags: ['queue', 'release', 'tom-ai-chat'],
    readOnly: false,
    requiresApproval: true,
    inputSchema: {
        type: 'object',
        required: ['action'],
        properties: {
            action: { type: 'string', enum: [...ACTIONS] },
            releaseTodo: { type: 'string' },
            release: { type: 'string' },
            item: { type: 'string' },
        },
    },
    execute: async (input) => JSON.stringify(await releaseTodoActionImpl(liveReleaseControlPorts(), windowQuest(), input ?? {})),
};

export const RELEASE_TODO_CONTROL_TOOLS = [RELEASE_TODO_ACTION_TOOL];
