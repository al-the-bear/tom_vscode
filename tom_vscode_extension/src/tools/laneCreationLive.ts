/**
 * The live ports of lane creation (collab_execution 05_cex2, services/laneCreation.ts): the process store creates
 * the lane, the prompt queue keeps its settings, the session store its default session, the chat variables store its
 * variables; roles, guideline choices and profiles are checked as tomAi_sendItemToQuest checks them; the work type's
 * processes, mode and picker are tomAi_getWorkType's (work-type-tools.ts). Another quest is reached through a window
 * request (`createLane`, services/windowRequests.ts): answered by its open window, else taken by its window when it
 * starts. Everything is required lazily: the tools are loaded in tests without `vscode`.
 */

/* eslint-disable @typescript-eslint/no-require-imports -- loaded lazily: see the module comment */

import { createLane, type CreateLaneInput, type LaneCreationPorts } from '../services/laneCreation';

/** How long a creation in another quest's open window is waited for. */
const WINDOW_ANSWER_MS = 20_000;

function store(): import('../managers/processStateStore').ProcessStateStore {
    const s = (require('../managers/processStateStore.js') as typeof import('../managers/processStateStore')).ProcessStateStore.instance;
    if (!s) { throw new Error('the process store is not initialised'); }
    return s;
}

function sessionsFolder(quest: string): string | undefined {
    try {
        return (require('../services/memory-service.js') as typeof import('../services/memory-service')).TwoTierMemoryService.instance.agentSdkSessionsFolder(quest);
    } catch { return undefined; }
}

function sendAccess(): typeof import('./chat-enhancement-tools').liveQuestSendAccess {
    return (require('./chat-enhancement-tools.js') as typeof import('./chat-enhancement-tools')).liveQuestSendAccess;
}

/** The live ports; `by` decides the change source of the run's creation and variables. */
export function liveLaneCreationPorts(by: 'agent' | 'user'): LaneCreationPorts {
    const workType = (require('./work-type-tools.js') as typeof import('./work-type-tools')).liveWorkTypePorts();
    const sessions = require('../services/agentSdkSessionStore.js') as typeof import('../services/agentSdkSessionStore');
    const requests = require('../services/windowRequests.js') as typeof import('../services/windowRequests');
    const source = by === 'user' ? 'user' : 'agent';
    return {
        windowQuest: () => store().activeQuest,
        questExists: (quest) => sendAccess().questExists(quest),
        lanes: () => store().runs().map((r) => r.run),
        roleError: (role) => {
            const { roleRefusal } = require('../utils/roleNames.js') as typeof import('../utils/roleNames');
            const paths = (require('../utils/workspacePaths.js') as typeof import('../utils/workspacePaths')).WsPaths;
            return roleRefusal(role, paths.ai('roles'));
        },
        guidelinesError: (value) => {
            const { guidelinesRefusal } = require('./aspect-guideline-tools.js') as typeof import('./aspect-guideline-tools');
            return guidelinesRefusal(value, sendAccess().aspectSections);
        },
        profileExists: (id) => sendAccess().profileExists(id),
        sessionExists: (name) => {
            const folder = sessionsFolder(store().activeQuest);
            return !!folder && !!sessions.readSession(folder, name);
        },
        processes: () => workType.processes(),
        questMode: (quest) => workType.questMode(quest),
        questWorkType: (quest) => workType.questWorkType(quest),
        // The recorded choice of a release-todo queuing dialog or a prompt's process ask comes with 08_cex10.
        recordedTodoWorkType: () => undefined,
        pick: (o) => workType.pick(o),
        createLane: (run, select, releaseStart) => {
            const r = store().createRun(run, undefined, source, select, undefined, { releaseStart });
            return r.ok ? { ok: true } : { ok: false, error: r.error ?? 'the lane was not created' };
        },
        createSession: (name, spec) => {
            const folder = sessionsFolder(store().activeQuest);
            if (!folder) { return { ok: false, error: 'the session store is not available here' }; }
            // The base `default@default` is made when missing, as the lane's default session would make it.
            sessions.ensureRunDefaultSession(folder, 'default');
            const made = sessions.createSession(folder, name, {
                basedOn: spec.basedOn,
                ...(spec.mode ? { mode: spec.mode as never } : {}),
                ...(spec.profile ? { profile: { id: spec.profile } } : {}),
            });
            return made.ok ? { ok: true } : { ok: false, error: made.error };
        },
        setRunSettings: (run, patch) => {
            const queue = (require('../managers/promptQueueManager.js') as typeof import('../managers/promptQueueManager')).PromptQueueManager.instance;
            // Its settings as created (an auto-send among them names where it came from, pausesrc1).
            queue.setRunQueueSettings(run, patch, `lane creation of ${run} (by ${source})`);
        },
        setVariables: (run, variables) => {
            const chat = (require('../managers/chatVariablesStore.js') as typeof import('../managers/chatVariablesStore')).ChatVariablesStore.instance;
            chat.withRun(run, () => chat.setCustomBulk(variables, source));
        },
        windowOpen: (quest) => sendAccess().liveWindows(quest).length > 0,
        askWindow: async (quest, input) => {
            const handle = requests.postWindowRequest({ quest }, { type: 'createLane', input: input as unknown as Record<string, unknown> }, { reply: true, watch: false });
            if (!handle) { return { error: 'the request could not be written' }; }
            const until = Date.now() + WINDOW_ANSWER_MS;
            while (Date.now() < until) {
                await new Promise((r) => setTimeout(r, 200));
                const reply = requests.readRequestReply(handle);
                if (reply) { return reply.ok && reply.detail ? { json: reply.detail } : { error: reply.error ?? 'no answer' }; }
            }
            requests.withdrawWindowRequest(handle);
            return { error: `no answer within ${WINDOW_ANSWER_MS / 1000} s (the request was withdrawn)` };
        },
        // The quest's request folder: its window takes it when it starts (no reply: nobody waits for it).
        postToInbox: (quest, input) => requests.postWindowRequest({ quest }, { type: 'createLane', input: input as unknown as Record<string, unknown> }, { watch: false }) !== undefined,
    };
}

/** Another window's `createLane` request, carried out here as an agent's call: the reply carries the tool's JSON. */
export async function createLaneHere(input: unknown): Promise<{ ok: boolean; detail?: string; error?: string }> {
    const args = input && typeof input === 'object' ? { ...(input as CreateLaneInput) } : ({} as CreateLaneInput);
    // Never routed on: the request is for this window's own quest.
    delete args.quest;
    const result = await createLane(liveLaneCreationPorts('agent'), args, { by: 'agent' });
    return { ok: result.ok === true, detail: JSON.stringify(result, null, 2), ...(result.ok ? {} : { error: String(result.error ?? 'not created') }) };
}

/** The release start's own call (tomAi_startRelease): the only one that may create a `rel-…` lane. */
export function createReleaseLane(input: CreateLaneInput): ReturnType<typeof createLane> {
    // The release start sets its lane's work type itself: taken as given, not as an agent's proposal.
    return createLane(liveLaneCreationPorts('agent'), input, { by: 'user', releaseStart: true });
}
