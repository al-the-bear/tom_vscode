/**
 * The work type tools (collab_execution 05_cex1): tomAi_getWorkType reads, tomAi_setWorkType writes
 * (services/workTypeService.ts, utils/workType.ts). A call through them is an agent's.
 *
 * The live ports: the run levels are the prompt queue's run settings (`workType`), the quest level the section
 * `workType` of `extension_config.<quest>.yaml`, the processes those of `_ai/processes/`, the user's picker
 * tomAi_askUserPicker's (no deadline), the notifications the USER NOTIFICATIONS log. {@link workTypeModeChanged} is the
 * hook the quest's mode change (06_cex1) calls.
 */

import * as vscode from 'vscode';

import type { SharedToolDefinition } from './shared-tool-registry';
import { ASK_USER_PICKER_TOOL } from './user-interaction-tools';
import { ProcessStateStore } from '../managers/processStateStore';
import { listTodoProcesses } from '../managers/todoProcessPositions';
import { readQuestRevisioningMode, readQuestWorkType, writeQuestWorkType } from '../managers/extensionConfigStore';
import { ProcessRepository } from '../utils/processRepository';
import { WsPaths } from '../utils/workspacePaths';
import { DEFAULT_RUN, normalizeRun } from '../utils/processRuns';
import { currentInteractionRun } from '../services/userWaits';
import { emitNotifications } from '../services/notificationLog';
import { userNotifiedDraft } from '../services/userNotificationEmitter';
import { getWorkType, onQuestModeChange, setWorkType, type SetWorkTypeInput, type WorkTypePorts } from '../services/workTypeService';
import type { UnfittingWorkType, WorkTypeProcess } from '../utils/workType';
import { effectiveQuestMode } from '../utils/revisioningMode';

/** The prompt queue, once it is up. */
function queue(): import('../managers/promptQueueManager').PromptQueueManager | undefined {
    try {
        // eslint-disable-next-line @typescript-eslint/no-require-imports -- loaded lazily: the queue manager imports the tools' neighbours
        return (require('../managers/promptQueueManager') as typeof import('../managers/promptQueueManager')).PromptQueueManager.instance;
    } catch { return undefined; }
}

/** The live ports. */
export function liveWorkTypePorts(): WorkTypePorts {
    const windowQuest = (): string => ProcessStateStore.instance?.activeQuest || WsPaths.getWorkspaceQuestId() || '';
    return {
        windowQuest,
        windowRun: () => ProcessStateStore.instance?.currentRun ?? DEFAULT_RUN,
        processes: () => {
            const dir = WsPaths.ai('processes');
            return dir ? new ProcessRepository(dir, WsPaths.ai('quests') ?? '').list().flatMap((e) => (e.definition ? [e.definition as WorkTypeProcess] : [])) : [];
        },
        // The quest's revisioning mode (06_cex1): its `revisioning_mode`, else main.
        questMode: (quest) => effectiveQuestMode(readQuestRevisioningMode(quest)),
        laneProcesses: (run) => listTodoProcesses(windowQuest()).filter((r) => r.run === normalizeRun(run) && r.levels[0]?.completed !== true).map((r) => r.process),
        runs: () => queue()?.allRunQueueSettings().map((r) => ({ run: r.run, ...(r.settings.workType ? { workType: r.settings.workType } : {}) })) ?? [],
        runWorkType: (run) => {
            const q = queue();
            return q && q.hasOwnRunSettings(run) ? q.runQueueSettings(run).workType : undefined;
        },
        setRunWorkType: (run, value) => {
            const q = queue();
            if (!q) { throw new Error('the prompt queue is not up: the run\'s work type cannot be written'); }
            q.setRunQueueSettings(run, { workType: value });
        },
        questWorkType: (quest) => readQuestWorkType(quest),
        setQuestWorkType: (quest, value) => writeQuestWorkType(value, quest),
        callerRun: () => currentInteractionRun(),
        pick: async (o) => {
            const answer = JSON.parse(await ASK_USER_PICKER_TOOL.execute({ title: o.title, prompt: o.prompt, items: o.items }) as string) as { selected?: { value?: string } | null };
            return answer.selected?.value || undefined;
        },
        notify: (title, message) => emitNotifications([userNotifiedDraft({ title, message })]),
        confirm: async (message, detail) => (await vscode.window.showWarningMessage(message, { modal: true, detail }, 'Clear them')) === 'Clear them',
    };
}

/** The quest's mode changed (06_cex1): list the work type values it leaves unfitting and clear them once confirmed. */
export function workTypeModeChanged(mode: string): Promise<UnfittingWorkType[]> {
    return onQuestModeChange(liveWorkTypePorts(), mode);
}

export interface GetWorkTypeInput { run?: string; quest?: string }

export async function getWorkTypeImpl(ports: WorkTypePorts, input: GetWorkTypeInput): Promise<string> {
    return JSON.stringify(getWorkType(ports, input ?? {}), null, 2);
}

export async function setWorkTypeImpl(ports: WorkTypePorts, input: SetWorkTypeInput): Promise<string> {
    return JSON.stringify(await setWorkType(ports, input ?? ({} as SetWorkTypeInput), 'agent'), null, 2);
}

export const GET_WORK_TYPE_TOOL: SharedToolDefinition<GetWorkTypeInput> = {
    name: 'tomAi_getWorkType',
    displayName: 'Get Work Type',
    description:
        'The work type: which process runs a queued todo (`todo`), a queued prompt (`queuedPrompt`) and a chat prompt (`chatPrompt`) — a ' +
        'process id or `none`. Per category the effective value with its `source` (`run`, `quest`, `built-in` none), `invalid` (a missing ' +
        'process, another category, a todo process that is no release-todo, group or todo process, one unfitting the quest\'s mode) and ' +
        '`locked` (a release run, a run following a user-led process); both levels as written (`levels.run`, `levels.quest`), the quest\'s ' +
        '`mode`, the fitting processes (release-todo, group, todo, queued and chat prompt) and the run\'s predefined `runCategory` (planning, ' +
        'quest-keeper, quest-master, release-master). `run` defaults to the window\'s; another `quest` answers its quest level. Read-only.',
    tags: ['process', 'queue', 'tom-ai-chat'],
    readOnly: true,
    inputSchema: {
        type: 'object',
        properties: {
            run: { type: 'string', description: 'The run. Default: the window\'s.' },
            quest: { type: 'string', description: 'The quest. Default: the window\'s; another quest answers its quest level only.' },
        },
    },
    execute: async (input) => getWorkTypeImpl(liveWorkTypePorts(), input),
};

export const SET_WORK_TYPE_TOOL: SharedToolDefinition<SetWorkTypeInput> = {
    name: 'tomAi_setWorkType',
    displayName: 'Set Work Type',
    description:
        'Set the work type of a `category` (`todo`, `queuedPrompt`, `chatPrompt`) at a `level` (`run` — default the window\'s, or `quest`; ' +
        'no workspace level) to `value`: a process id or `none`. Refused: an unknown level or category, a process that does not fit ' +
        '(`invalidWorkType`, with the fitting ones; a standard run\'s queued prompts take only its category and `none`), a locked run ' +
        '(`workTypeLocked`: a release run, a run following a user-led process). A `todo` value is a proposal: written when it changes ' +
        'nothing the user chose, else the user picks (the proposal first, no deadline; `declined` when they keep theirs). A prompt ' +
        'value is written, each change a USER NOTIFICATIONS entry with the old and new value and your run. Answers `{ok, value, previous, ' +
        'changed, askedUser?, proposal?}`.',
    tags: ['process', 'queue', 'tom-ai-chat'],
    readOnly: false,
    inputSchema: {
        type: 'object',
        required: ['level', 'category', 'value'],
        properties: {
            level: { type: 'string', enum: ['run', 'quest'], description: 'The run\'s settings or the quest\'s `workType` section.' },
            category: { type: 'string', enum: ['todo', 'queuedPrompt', 'chatPrompt'], description: 'What the work type is for.' },
            value: { type: 'string', description: 'A process id, or `none`.' },
            run: { type: 'string', description: 'With level run: the run. Default: the window\'s.' },
        },
    },
    execute: async (input) => setWorkTypeImpl(liveWorkTypePorts(), input),
};
