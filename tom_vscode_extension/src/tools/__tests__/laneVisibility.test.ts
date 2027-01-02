/**
 * A lane tomAi_createProcessRun makes in another quest is one tomAi_sendItemToQuest queues into at once (lanevis1;
 * services/laneCreation.ts, utils/targetLanes.ts, tools/send-to-quest-tools.ts): the creation and the send run with
 * the real code, the target's window and the window requests in a sandbox.
 *
 *   LV-1 through the target's open window: before the creation the run is refused (`unknownRun`); the window creates
 *        it and writes its state (its runs naming the lane) before it answers; then a GROUP item without `text` is
 *        accepted into that run, its text the target's walk prompt
 *   LV-2 through the inbox (no window of the target is open): the creation is a waiting `createLane` request, and the
 *        same GROUP item is accepted into the run it names; a request for another run names no lane
 *   LV-3 the lookup's sources one by one: the sender's stores, a `<session>@<run>` session of the target, a live
 *        window's runs (a window whose heartbeat is stale does not count), a waiting `createLane` request
 *   LV-4 a TODO item without `text` takes the TODO form of the walk prompt; with no default text at hand, or neither
 *        `todo` nor `group`, a missing `text` is still refused
 */

import test, { after, describe } from 'node:test';
import assert from 'node:assert/strict';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';

import { createLane, type CreateLaneInput, type LaneCreationPorts } from '../../services/laneCreation.js';
import { configureWindowRequests, pendingQuestRequests, postWindowRequest } from '../../services/windowRequests.js';
import { sendItemToQuestImpl, type QuestSendAccess } from '../send-to-quest-tools.js';
import { targetLaneKnown, type LaneReportingWindow, type TargetLaneSources } from '../../utils/targetLanes.js';
import type { InboxItem } from '../../utils/questInbox.js';

const DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'lane-visibility-'));
configureWindowRequests(DIR, 'w-sender', 'vscode_extension');
after(() => {
    configureWindowRequests(undefined, undefined);
    fs.rmSync(DIR, { recursive: true, force: true });
});

const WALK = 'Do the quest todo ${repeatTodoId} of this group walk';
const TODOS: Record<string, { id: string; status?: string; comprised_of?: string[] }> = {
    aog1: { id: 'aog1', status: 'not-started' },
    aog: { id: 'aog', status: 'group', comprised_of: ['aog1'] },
};

/** The target quest's window, as the sender sees it: its state file (written on the window's change) and its lanes. */
function targetWindow(open: boolean) {
    const lanes = new Set(['default']);
    const state: LaneReportingWindow = { windowId: 'w-target', activeQuest: 'tom_core', workspace: 'tom_core', heartbeat: new Date().toISOString(), runs: [{ run: 'default' }] };
    return {
        lanes,
        states: (): LaneReportingWindow[] => (open ? [{ ...state, heartbeat: new Date().toISOString(), runs: [...lanes].map((run) => ({ run })) }] : []),
    };
}

/** The sender's lane-creation ports: another quest's window, or its inbox (the real window requests). */
function creationPorts(target: ReturnType<typeof targetWindow>, open: boolean): LaneCreationPorts {
    const none = (): undefined => undefined;
    return {
        windowQuest: () => 'vscode_extension',
        questExists: (q) => ['vscode_extension', 'tom_core'].includes(q),
        lanes: () => ['default'],
        roleError: none, guidelinesError: none, profileExists: () => true, sessionExists: () => true,
        processes: () => [], questMode: none, questWorkType: none, recordedTodoWorkType: none,
        pick: async () => undefined,
        createLane: () => ({ ok: true }), createSession: () => ({ ok: true }), setRunSettings: () => undefined, setVariables: () => undefined,
        windowOpen: () => open,
        // The target window: it creates the lane and writes its state before it answers (laneCreationLive's createLaneHere).
        askWindow: async (_quest, input) => {
            target.lanes.add(input.run);
            return { json: JSON.stringify({ ok: true, run: input.run, created: true, delivered: 'local' }) };
        },
        postToInbox: (quest, input) => postWindowRequest({ quest }, { type: 'createLane', input: input as unknown as Record<string, unknown> }, { watch: false }) !== undefined,
    };
}

function sendAccess(sources: TargetLaneSources, delivered: InboxItem[], withDefault = true): QuestSendAccess {
    return {
        currentQuest: () => 'vscode_extension',
        currentRun: () => 'default',
        runExists: (q, run) => targetLaneKnown(sources, q, run),
        questExists: (q) => ['vscode_extension', 'tom_core'].includes(q),
        profileExists: () => true,
        listSessions: () => [],
        liveWindows: () => [],
        sender: () => ({ windowId: 'w-sender', host: 'mbp' }),
        deliver: (_workspace, item) => { delivered.push(item); return '/q/inbox.yaml'; },
        now: () => new Date(),
        findTodo: (q, id) => (q === 'tom_core' ? TODOS[id] : undefined),
        ...(withDefault ? { defaultTodoItemText: (_q: string, kind: 'todo' | 'group') => (kind === 'todo' ? `${WALK} (todo)` : WALK) } : {}),
    };
}

/** The live lookup's sources: nothing on the sender's disk, the target's window states and its waiting requests. */
function liveSources(states: () => readonly LaneReportingWindow[]): TargetLaneSources {
    return { storesName: () => false, sessionNames: () => [], windowStates: states, pendingRequests: (q) => pendingQuestRequests(q), now: () => Date.now() };
}

const send = async (access: QuestSendAccess, input: Record<string, unknown>): Promise<Record<string, unknown>> =>
    JSON.parse(await sendItemToQuestImpl(access, { quest: 'tom_core', confirm: true, ...input } as never));

describe('a lane just created in another quest takes an item at once', () => {
    test('LV-1: through the target\'s open window', async () => {
        const target = targetWindow(true);
        const delivered: InboxItem[] = [];
        const access = sendAccess(liveSources(target.states), delivered);
        assert.equal((await send(access, { run: 'aog', group: 'aog' })).code, 'unknownRun', 'not there yet');
        const made = await createLane(creationPorts(target, true), { quest: 'tom_core', run: 'aog', select: false } as CreateLaneInput, { by: 'agent' });
        assert.deepEqual([made.ok, made.created, made.delivered], [true, true, 'window']);
        const r = await send(access, { run: 'aog', group: 'aog' });
        assert.equal(r.ok, true, JSON.stringify(r));
        assert.deepEqual([delivered[0].run, delivered[0].text, delivered[0].repeatCount], ['aog', WALK, 'group:tom_core/aog']);
    });

    test('LV-2: through the inbox', async () => {
        const target = targetWindow(false);
        const delivered: InboxItem[] = [];
        const access = sendAccess(liveSources(target.states), delivered);
        assert.equal((await send(access, { run: 'aog2', group: 'aog' })).code, 'unknownRun');
        const made = await createLane(creationPorts(target, false), { quest: 'tom_core', run: 'aog2', select: false } as CreateLaneInput, { by: 'agent' });
        assert.deepEqual([made.ok, made.delivered], [true, 'inbox']);
        const r = await send(access, { run: 'aog2', group: 'aog' });
        assert.equal(r.ok, true, JSON.stringify(r));
        assert.deepEqual([delivered[0].run, delivered[0].text], ['aog2', WALK]);
        assert.equal((await send(access, { run: 'other', group: 'aog' })).code, 'unknownRun', 'a request for another run names no lane');
    });

    test('LV-3: the lookup\'s sources', () => {
        const base: TargetLaneSources = { storesName: () => false, sessionNames: () => [], windowStates: () => [], pendingRequests: () => [], now: () => Date.now() };
        assert.equal(targetLaneKnown(base, 'q', 'r'), false);
        assert.equal(targetLaneKnown({ ...base, storesName: (q, r) => q === 'q' && r === 'r' }, 'q', 'r'), true, 'the sender\'s stores');
        assert.equal(targetLaneKnown({ ...base, sessionNames: () => ['default@r'] }, 'q', 'r'), true, 'a session of the lane');
        assert.equal(targetLaneKnown({ ...base, sessionNames: () => ['default@rr'] }, 'q', 'r'), false);
        const win = (heartbeat: string): LaneReportingWindow => ({ windowId: 'w', activeQuest: 'q', heartbeat, runs: [{ run: 'r' }] });
        assert.equal(targetLaneKnown({ ...base, windowStates: () => [win(new Date().toISOString())] }, 'q', 'r'), true, 'a live window\'s runs');
        assert.equal(targetLaneKnown({ ...base, windowStates: () => [win('2020-01-01T00:00:00Z')] }, 'q', 'r'), false, 'a gone window does not count');
        assert.equal(targetLaneKnown({ ...base, pendingRequests: () => [{ type: 'createLane', input: { run: 'r' } }] }, 'q', 'r'), true, 'a waiting creation');
        assert.equal(targetLaneKnown({ ...base, pendingRequests: () => [{ type: 'resumeRun', input: { run: 'r' } }] }, 'q', 'r'), false);
    });

    test('LV-4: the default text', async () => {
        const delivered: InboxItem[] = [];
        const access = sendAccess(liveSources(() => []), delivered);
        assert.equal((await send(access, { todo: 'aog1' })).ok, true);
        assert.equal(delivered[0].text, `${WALK} (todo)`);
        assert.match(String((await send(access, {})).error), /`text` is required/);
        assert.match(String((await send(sendAccess(liveSources(() => []), [], false), { group: 'aog' })).error), /`text` is required/);
    });
});
