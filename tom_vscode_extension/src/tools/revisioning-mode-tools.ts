/**
 * The revisioning mode tools (collab_execution 06_cex1; utils/revisioningMode.ts, services/revisioningModeService.ts):
 *
 *   - tomAi_getRevisioningMode — the quest's mode, and with `todo` the mode a queued unit takes (its levels, its
 *     release, its branch, a missing release)
 *   - tomAi_setRevisioningMode — the quest's mode, written only after the user confirms; the work types it leaves
 *     unfitting cleared after a second confirmation
 *
 * The live lookups are services/revisioningModeLookup.ts; here the chat variables `revisioning-mode` /
 * `revisioning-mode-source` of the prompt being sent ({@link liveCurrentPromptMode}).
 */

import * as vscode from 'vscode';

import type { SharedToolDefinition } from './shared-tool-registry';
import { liveWorkTypePorts, workTypeModeChanged } from './work-type-tools';
import { readQuestRevisioningMode, writeQuestRevisioningMode } from '../managers/extensionConfigStore';
import { questRevisioningMode, setRevisioningMode, type RevisioningModePorts } from '../services/revisioningModeService';
import { liveProcessTodoMode, liveQuestUnitMode, liveUnitMode } from '../services/revisioningModeLookup';
import {
    REVISIONING_MODE_SOURCE_VARIABLE, REVISIONING_MODE_VALUES, REVISIONING_MODE_VARIABLE, type ResolvedRevisioningMode,
} from '../utils/revisioningMode';
import { currentQueueItemId } from '../services/userWaits';
import { processTodoOf } from '../utils/processItem';
import { workTypeUnitOf } from '../utils/workTypeItems';
import { normalizeRun } from '../utils/processRuns';
import { workTypesUnfittingMode } from '../utils/workType';
import { BRANCH_WORKTREES_VARIABLE } from '../utils/branchPlan';

/**
 * The mode of the prompt being sent: the queue item it runs as (a process item's todo, a queued todo or group, a
 * queued prompt in its run), else the window quest's mode in the window's run.
 */
export function liveCurrentPromptMode(): ResolvedRevisioningMode | undefined {
    const wt = liveWorkTypePorts();
    const quest = wt.windowQuest();
    if (!quest) { return undefined; }
    const id = currentQueueItemId();
    let item: { process?: { id: string; todo: string }; repeatCount?: number | string; run?: string } | undefined;
    try {
        // eslint-disable-next-line @typescript-eslint/no-require-imports -- loaded lazily: the queue imports the tools' neighbours
        item = id ? (require('../managers/promptQueueManager') as typeof import('../managers/promptQueueManager')).PromptQueueManager.instance.getById(id) : undefined;
    } catch { item = undefined; }
    const run = item ? normalizeRun(item.run) : wt.windowRun();
    if (item?.process) {
        const [q, todo] = processTodoOf(item.process, quest);
        return liveProcessTodoMode(q, todo, run);
    }
    const unit = item ? workTypeUnitOf(item) : { kind: 'prompt' as const };
    return unit.kind === 'prompt' ? liveQuestUnitMode(quest, run) : liveUnitMode(unit.quest, { kind: unit.kind, id: unit.id }, run);
}

/**
 * The worktrees of the prompt being sent (06_cex3): its queue item's branches, else those of the process item that
 * queued it; undefined when it runs on the main clones.
 */
export function liveCurrentBranchWorktrees(): Record<string, string> | undefined {
    const id = currentQueueItemId();
    if (!id) { return undefined; }
    try {
        // eslint-disable-next-line @typescript-eslint/no-require-imports -- loaded lazily: the queue imports the tools' neighbours
        const queue = (require('../managers/promptQueueManager') as typeof import('../managers/promptQueueManager')).PromptQueueManager.instance;
        let item = queue.getById(id);
        for (let hops = 0; item && hops < 4; hops++) {
            const worktrees = item.branchWork?.worktrees;
            if (worktrees && Object.keys(worktrees).length) { return worktrees; }
            const parent = item.processChild?.item ?? item.queuedByItem;
            item = parent ? queue.getById(parent) : undefined;
        }
    } catch { /* no queue: no branches */ }
    return undefined;
}

/**
 * Activation: the built-in chat variables `revisioning-mode` and `revisioning-mode-source`, given to every prompt, and
 * `branchWorktrees` (JSON, repository → worktree) for a prompt that runs on branches.
 */
export function registerRevisioningModeVariables(context: vscode.ExtensionContext): void {
    try {
        // eslint-disable-next-line @typescript-eslint/no-require-imports -- loaded lazily: the store is up at activation
        const store = (require('../managers/chatVariablesStore') as typeof import('../managers/chatVariablesStore')).ChatVariablesStore.instance;
        context.subscriptions.push(store.registerDerivedVariables({
            values: (): Record<string, string> => {
                const mode = liveCurrentPromptMode();
                const worktrees = liveCurrentBranchWorktrees();
                return {
                    ...(mode ? { [REVISIONING_MODE_VARIABLE]: mode.mode, [REVISIONING_MODE_SOURCE_VARIABLE]: mode.source } : {}),
                    ...(worktrees ? { [BRANCH_WORKTREES_VARIABLE]: JSON.stringify(worktrees) } : {}),
                };
            },
        }));
    } catch { /* no chat variables store: the variables are not given */ }
}

/** The live ports of the mode change. */
export function liveRevisioningModePorts(): RevisioningModePorts {
    const wt = liveWorkTypePorts();
    return {
        windowQuest: () => wt.windowQuest(),
        readMode: (quest) => readQuestRevisioningMode(quest),
        writeMode: (quest, mode) => writeQuestRevisioningMode(mode, quest),
        confirm: async (message, detail) => (await vscode.window.showWarningMessage(message, { modal: true, detail }, 'Set the mode')) === 'Set the mode',
        modeChanged: (mode) => workTypeModeChanged(mode),
        unfitting: (mode) => {
            const quest = wt.windowQuest();
            return quest ? workTypesUnfittingMode(wt.runs(), wt.questWorkType(quest), mode, wt.processes()) : [];
        },
    };
}

export interface GetRevisioningModeInput {
    todo?: string;
    group?: boolean;
    run?: string;
}

export function getRevisioningModeImpl(ports: Pick<RevisioningModePorts, 'windowQuest' | 'readMode'>, input: GetRevisioningModeInput, unitMode = liveUnitMode): string {
    const q = questRevisioningMode(ports);
    if (!q.quest) { return JSON.stringify({ ok: false, code: 'noQuest', error: 'This window has no quest.' }); }
    const base = { ok: true, quest: q.quest, questMode: q.mode, written: q.written, modes: REVISIONING_MODE_VALUES };
    const id = input?.todo?.trim();
    if (!id) { return JSON.stringify(base, null, 2); }
    const unit = unitMode(q.quest, { kind: input.group ? 'group' : 'todo', id }, input.run);
    return JSON.stringify({ ...base, unit: { todo: id, kind: input.group ? 'group' : 'todo', ...unit } }, null, 2);
}

export const GET_REVISIONING_MODE_TOOL: SharedToolDefinition<GetRevisioningModeInput> = {
    name: 'tomAi_getRevisioningMode',
    displayName: 'Get Revisioning Mode',
    description:
        'The revisioning mode: where a unit\'s code is worked on — `main` (the main branch; no parallel release development in the code), ' +
        '`releasebranch-strict` or `releasebranch-free` (the release\'s branch `release/<version>`). Answers the quest\'s mode (`questMode`, ' +
        'default main, and `written` as its configuration holds it). With `todo`: the mode that todo takes when queued alone (or as a group ' +
        'with `group: true`) in `run` — `mode`, its `source` (release-todo, group, todo, quest, default; a member\'s own value inside a queued ' +
        'unit is not applied), `from` (the todo that decided), `ignored` (values that are no mode), its `release` (a release run, else the ' +
        'release todo up its chain), `branch`, and `missingRelease` when a release-branch mode has no release (such a unit stops before it ' +
        'starts). Read-only.',
    tags: ['process', 'queue', 'tom-ai-chat'],
    readOnly: true,
    inputSchema: {
        type: 'object',
        properties: {
            todo: { type: 'string', description: 'A todo id of the window\'s quest: the mode it takes when queued.' },
            group: { type: 'boolean', description: 'With `todo`: queued as a group (its members\' own values are not applied). Default false.' },
            run: { type: 'string', description: 'With `todo`: the run that queues it (a release run names its release).' },
        },
    },
    execute: async (input) => getRevisioningModeImpl(liveRevisioningModePorts(), input),
};

export interface SetRevisioningModeInput {
    mode: string;
}

export async function setRevisioningModeImpl(ports: RevisioningModePorts, input: SetRevisioningModeInput): Promise<string> {
    return JSON.stringify(await setRevisioningMode(ports, input?.mode), null, 2);
}

export const SET_REVISIONING_MODE_TOOL: SharedToolDefinition<SetRevisioningModeInput> = {
    name: 'tomAi_setRevisioningMode',
    displayName: 'Set Revisioning Mode',
    description:
        'Set the quest\'s revisioning mode (`revisioning_mode` of extension_config.<quest>.yaml): `main`, `releasebranch-strict` or ' +
        '`releasebranch-free`. Written only after the user confirms (no deadline; `declined` when they do not). The work types of the runs ' +
        'and the quest whose todo process no longer fits the mode are listed and cleared after a second confirmation (`cleared`). Refused: ' +
        '`invalidMode` (with `modes`), `noQuest`. Answers `{ok, quest, mode, previous, changed, cleared}`.',
    tags: ['process', 'queue', 'tom-ai-chat'],
    readOnly: false,
    requiresApproval: true,
    inputSchema: {
        type: 'object',
        required: ['mode'],
        properties: {
            mode: { type: 'string', enum: [...REVISIONING_MODE_VALUES], description: 'The quest\'s new revisioning mode.' },
        },
    },
    execute: async (input) => setRevisioningModeImpl(liveRevisioningModePorts(), input),
};

// eslint-disable-next-line @typescript-eslint/no-explicit-any
export const REVISIONING_MODE_TOOLS: SharedToolDefinition<any>[] = [GET_REVISIONING_MODE_TOOL, SET_REVISIONING_MODE_TOOL];
