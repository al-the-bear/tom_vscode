/**
 * Creating a lane (collab_execution 05_cex2, services/laneCreation.ts — tomAi_createProcessRun and the new-run
 * dialog), the ports stubbed.
 *
 *   LC-1 the refusals, nothing written: `process`, `product`, `release` (`laneOnly`, naming tomAi_startProcess and
 *        tomAi_startRelease); `rel-…` (accepted with the release start's flag); a taken or reserved name; an unknown
 *        role, guideline choice or profile; a session's lifetime or base; the variables; a work-type process of the
 *        wrong category, a todo process that is no release-todo, group or todo process, one unfitting the quest's mode
 *   LC-2 one checked write: the default session as asked (based on default@default), the lane created and selected,
 *        the settings under the queue's names, the variables; the answer
 *   LC-3 an agent's `workType.todo`: taken as the single fitting process, as the quest's todo work type, as the recorded
 *        choice; else the user's picker (the proposal first) — their pick written, dismissed nothing created; the
 *        user's own value taken as given
 *   LC-4 another quest: through its open window (the creation forwarded without `quest`), else into its inbox; an
 *        unknown quest refused; the checks that need no lane list run first
 *   LC-5 the `createLane` window request: another window of the quest takes it and answers the creation's JSON in the
 *        reply; one left while no window of the quest is open (the inbox) is taken when its window starts
 */

/* eslint-disable @typescript-eslint/naming-convention -- process definition keys */

import test, { describe } from 'node:test';
import assert from 'node:assert/strict';

import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';

import { createLane, type CreateLaneInput, type LaneCreationPorts } from '../laneCreation';
import { configureWindowRequests, postWindowRequest, readRequestReply, takeWindowRequests } from '../windowRequests';
import type { WorkTypeProcess, WorkTypeSettings } from '../../utils/workType';

type Json = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any

const P = (id: string, categories: string[], kind?: string, modes?: string[]): WorkTypeProcess =>
    ({ id, categories, ...(kind ? { input: { kind } } : {}), ...(modes ? { revisioning_mode: modes } : {}) } as unknown as WorkTypeProcess);

function ports(o: { processes?: WorkTypeProcess[]; questWorkType?: WorkTypeSettings; recorded?: string; pick?: string; mode?: string; windowOpen?: boolean } = {}) {
    const log: string[] = [];
    const picks: Json[] = [];
    const asked: Json[] = [];
    const inbox: Json[] = [];
    const p: LaneCreationPorts = {
        windowQuest: () => 'q1',
        questExists: (q) => ['q1', 'q2'].includes(q),
        lanes: () => ['default', 'planning', 'chg1'],
        roleError: (role) => (['coder', 'default'].includes(role) ? undefined : `there is no role "${role}"`),
        guidelinesError: (g) => ((g as Json).style === 'bogus' ? 'aspect style has no choice "bogus"' : undefined),
        profileExists: (id) => id === 'opus',
        sessionExists: (name) => ['default@default', 'work'].includes(name),
        processes: () => o.processes ?? [P('group_flow', ['todo-execution'], 'group'), P('todo_flow', ['todo-execution'], 'todo', ['main']), P('todo_prompt', ['todo-execution']), P('queued', ['queued-prompt-execution'])],
        questMode: () => o.mode,
        questWorkType: () => o.questWorkType,
        recordedTodoWorkType: () => o.recorded,
        pick: async (x) => { picks.push(x); return o.pick; },
        createLane: (run, select, releaseStart) => { log.push(`lane ${run} select=${select} release=${releaseStart}`); return { ok: true }; },
        createSession: (name, spec) => { log.push(`session ${name} ${JSON.stringify(spec)}`); return { ok: true }; },
        setRunSettings: (run, patch) => { log.push(`settings ${run} ${JSON.stringify(patch)}`); },
        setVariables: (run, vars) => { log.push(`variables ${run} ${JSON.stringify(vars)}`); },
        windowOpen: () => o.windowOpen === true,
        askWindow: async (quest, input) => { asked.push({ quest, input }); return { json: JSON.stringify({ ok: true, run: input.run, created: true, delivered: 'local' }) }; },
        postToInbox: (quest, input) => { inbox.push({ quest, input }); return true; },
    };
    return { p, log, picks, asked, inbox };
}

const agent = { by: 'agent' as const };
const make = (p: LaneCreationPorts, input: Partial<CreateLaneInput> & Json, opts: { by: 'agent' | 'user'; releaseStart?: boolean } = agent) => createLane(p, { run: 'chg2', ...input } as CreateLaneInput, opts);

describe('creating a lane', () => {
    test('LC-1: the refusals', async () => {
        const { p, log } = ports();
        for (const key of ['process', 'product', 'release']) {
            const r = await make(p, { [key]: 'x' });
            assert.equal(r.code, 'laneOnly', key);
            assert.match(String(r.error), new RegExp(`a lane has no ${key}[\\s\\S]*tomAi_startProcess[\\s\\S]*tomAi_startRelease`));
        }
        assert.equal((await make(p, { run: 'rel-web-1_0_0' })).code, 'releaseLane');
        assert.equal((await make(p, { run: 'rel-web-1_0_0' }, { by: 'agent', releaseStart: true })).ok, true, 'the release start\'s own call');
        assert.match(log.pop()!, /lane rel-web-1_0_0 select=true release=true/);
        log.length = 0;
        const codes = async (input: Json) => (await make(p, input)).code;
        assert.equal(await codes({ run: 'chg1' }), 'runTaken');
        assert.equal(await codes({ run: 'planning' }), 'invalidName', 'a standard run');
        assert.equal(await codes({ run: 'a.b' }), 'invalidName');
        assert.equal(await codes({ settings: { defaultRole: 'nobody' } }), 'unknownRole');
        assert.equal(await codes({ settings: { guidelines: { style: 'bogus' } } }), 'unknownGuidelines');
        assert.equal(await codes({ settings: { defaultProfile: 'gone' } }), 'unknownProfile');
        assert.equal(await codes({ session: { profile: 'gone' } }), 'unknownProfile');
        assert.equal(await codes({ session: { mode: 'forever' } }), 'invalidSession');
        assert.equal(await codes({ session: { basedOn: 'nope' } }), 'invalidSession');
        assert.equal(await codes({ variables: { 'a b': 'x' } }), 'invalidVariables');
        const wrong = await make(p, { settings: { workType: { queuedPrompt: 'todo_flow' } } });
        assert.deepEqual([wrong.code, /is no queued-prompt-execution process/.test(String(wrong.error))], ['invalidWorkType', true]);
        assert.match(String((await make(p, { settings: { workType: { todo: 'todo_prompt' } } })).error), /no release-todo, group or todo process/);
        const mode = await make(ports({ mode: 'releasebranch-strict' }).p, { settings: { workType: { todo: 'todo_flow' } } });
        assert.match(String(mode.error), /todo_flow runs in the revisioning modes main, not in the quest's releasebranch-strict/, 'naming both');
        assert.deepEqual(log, [], 'nothing written');
    });

    test('LC-2: one checked write', async () => {
        const { p, log } = ports();
        const r = await make(p, {
            settings: { workType: { queuedPrompt: 'queued', chatPrompt: 'none' }, defaultRole: 'coder', guidelines: { style: 'terse' }, defaultProfile: 'opus', autoSend: false },
            session: { mode: 'per-prompt', profile: 'opus' }, hidden: true, variables: { design: 'd1' }, select: false,
        }, { by: 'user' });
        assert.deepEqual(log, [
            'session default@chg2 {"basedOn":"default@default","mode":"per-prompt","profile":"opus"}',
            'lane chg2 select=false release=false',
            'settings chg2 {"workType":{"queuedPrompt":"queued","chatPrompt":"none"},"defaultRole":"coder","guidelines":{"style":"terse"},"defaultAnthropicProfileId":"opus","autoSend":false,"hidden":true}',
            'variables chg2 {"design":"d1"}',
        ]);
        assert.deepEqual([r.ok, r.quest, r.run, r.created, r.delivered, r.selected, r.workTypeChosenBy], [true, 'q1', 'chg2', true, 'local', false, null]);
        assert.deepEqual(r.session, { name: 'default@chg2', basedOn: 'default@default', mode: 'per-prompt', profile: 'opus' });
        const { p: p2, log: log2 } = ports();
        const plain = await make(p2, {});
        assert.deepEqual([plain.ok, log2], [true, ['lane chg2 select=true release=false']], 'no session asked: the lane makes its own');
    });

    test('LC-3: an agent\'s todo work type', async () => {
        const single = ports({ processes: [P('todo_flow', ['todo-execution'], 'todo')] });
        assert.equal((await make(single.p, { settings: { workType: { todo: 'todo_flow' } } })).workTypeChosenBy, 'singleFit');
        assert.equal((await make(ports({ questWorkType: { todo: 'group_flow' } }).p, { settings: { workType: { todo: 'group_flow' } } })).workTypeChosenBy, 'questWorkType');
        assert.equal((await make(ports({ recorded: 'todo_flow' }).p, { settings: { workType: { todo: 'todo_flow' } } })).workTypeChosenBy, 'recordedChoice');
        const asked = ports({ pick: 'group_flow' });
        const r = await make(asked.p, { settings: { workType: { todo: 'todo_flow' } } });
        assert.deepEqual([r.ok, r.workTypeChosenBy, (r.settings as Json).workType.todo], [true, 'user', 'group_flow']);
        assert.deepEqual(asked.picks[0].items.map((i: Json) => [i.value, i.description ?? '']), [['todo_flow', 'proposed'], ['group_flow', ''], ['none', '']], 'the proposal first');
        const dismissed = ports({ pick: undefined });
        const d = await make(dismissed.p, { settings: { workType: { todo: 'todo_flow' } } });
        assert.deepEqual([d.ok, d.code, dismissed.log], [false, 'declined', []], 'dismissed: nothing created');
        const user = ports();
        const u = await make(user.p, { settings: { workType: { todo: 'todo_flow' } } }, { by: 'user' });
        assert.deepEqual([u.workTypeChosenBy, user.picks.length], ['given', 0], 'the user\'s own value');
    });

    test('LC-4: another quest', async () => {
        const open = ports({ windowOpen: true });
        const r = await make(open.p, { quest: 'q2', settings: { defaultRole: 'coder' } });
        assert.deepEqual([r.ok, r.quest, r.delivered, r.created], [true, 'q2', 'window', true]);
        assert.deepEqual(open.asked, [{ quest: 'q2', input: { run: 'chg2', settings: { defaultRole: 'coder' } } }], 'forwarded without `quest`');
        assert.deepEqual(open.log, [], 'nothing created here');
        const closed = ports();
        const c = await make(closed.p, { quest: 'q2' });
        assert.deepEqual([c.ok, c.delivered, c.created, closed.inbox.length], [true, 'inbox', false, 1]);
        assert.match(String(c.note), /creates the lane when it starts/);
        assert.equal((await make(ports().p, { quest: 'q9' })).code, 'unknownQuest');
        assert.equal((await make(ports({ windowOpen: true }).p, { quest: 'q2', settings: { defaultRole: 'nobody' } })).code, 'unknownRole', 'checked before it goes');
        assert.equal((await make(ports().p, { quest: 'q2', run: 'chg1' })).ok, true, 'its lanes are its window\'s to check');
    });
    test('LC-5: the createLane window request', async () => {
        const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'lane-requests-'));
        const handlers = (taken: Json[]) => ({
            answerAsk: () => false, resumeRun: () => false,
            createLane: async (input: Record<string, unknown>) => { taken.push(input); return { ok: true, detail: JSON.stringify({ ok: true, run: input.run, created: true }) }; },
        });
        try {
            // Window A of q1 asks q2's open window B.
            configureWindowRequests(dir, 'win-a', 'q1');
            const handle = postWindowRequest({ quest: 'q2' }, { type: 'createLane', input: { run: 'chg7' } }, { reply: true, watch: false })!;
            configureWindowRequests(dir, 'win-b', 'q2');
            const taken: Json[] = [];
            assert.equal(takeWindowRequests(handlers(taken)), 1);
            assert.deepEqual(taken, [{ run: 'chg7' }]);
            await new Promise((r) => setTimeout(r, 20));
            configureWindowRequests(dir, 'win-a', 'q1');
            assert.deepEqual(JSON.parse(readRequestReply(handle)!.detail!), { ok: true, run: 'chg7', created: true }, 'the creation\'s JSON in the reply');
            // No window of q2 open: the request waits in its inbox until a window of q2 starts.
            postWindowRequest({ quest: 'q2' }, { type: 'createLane', input: { run: 'chg8' } }, { watch: false });
            configureWindowRequests(dir, 'win-c', 'q2');
            const later: Json[] = [];
            assert.equal(takeWindowRequests(handlers(later)), 1);
            assert.deepEqual(later, [{ run: 'chg8' }]);
        } finally {
            configureWindowRequests(undefined, undefined);
            fs.rmSync(dir, { recursive: true, force: true });
        }
    });
});
