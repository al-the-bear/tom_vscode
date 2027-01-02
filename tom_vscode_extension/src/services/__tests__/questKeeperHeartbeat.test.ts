/**
 * The quest keeper's heartbeat (services/questKeeperHeartbeat.ts; collab_execution 02_cex6), over a fake port.
 *
 *   HB-1 firing: the informed session is needed, the prompt (template, session trails, status check) is queued
 *   HB-2 the nothing-new skip: unchanged files queue nothing and do not read the informed session in; a change
 *        fires; Heartbeat now fires anyway
 *   HB-3 one at a time: a heartbeat while the last still waits is dropped
 *   HB-4 the end: the live trails trimmed, the files after it the next base (its own turn is no news); a failed one
 *        leaves the base
 *   HB-5 the setup: the group (system, owner quest-keeper) with its two entries once; a group there is kept; the
 *        marker stops a deleted group from coming back
 *   HB-6 the prompt: the built-in template, a configured one with its placeholders, the status check
 *   QKH-7 the weekly nature check (aog6): due — run, recorded, its findings in the prompt (repairs with their commands,
 *         decisions as todos), and a run with findings is news although nothing else changed; not due — not run, the
 *         last run and the next due date in the prompt; a run without findings and nothing else new is nothing new
 *         (recorded all the same); 0 days — never run; a run that throws is recorded as not run
 */

import test, { describe } from 'node:test';
import assert from 'node:assert/strict';

import {
    DEFAULT_HEARTBEAT_TIMES, HEARTBEAT_GROUP, QuestKeeperHeartbeat, ensureHeartbeatGroup, formatStatusCheck, heartbeatEntrySpecs, heartbeatPrompt,
    heartbeatSignature, type HeartbeatPort, type HeartbeatState, type StatusCheck, type WatchedFile,
} from '../questKeeperHeartbeat.js';
import type { TimedRequestSpec } from '../../utils/timedStore.js';
import type { NatureCheckRun } from '../heartbeatNatureCheck.js';
import type { TimerGroup } from '../../utils/timerGroups.js';

const STATUS: StatusCheck = {
    openDecisions: [{ id: 'd1_x-decide', title: 'Pick one' }],
    blocked: [{ id: 'b1_x-wait', title: 'Waits', why: 'blocked by a1_x' }],
    cancelledSince: [{ id: 'c1_x-gone', title: 'Dropped' }],
    stuckItems: [{ id: 'q-9', run: 'default', status: 'error', why: 'overloaded' }],
};

interface Fake extends HeartbeatPort {
    state: HeartbeatState;
    files: WatchedFile[];
    queued: Array<{ id: string; text: string; status: string }>;
    informed: string[];
    trims: number;
    template_: string | undefined;
}

function fake(): Fake {
    let seq = 0;
    const f: Fake = {
        state: {},
        files: [{ path: '/q/history/trail.mbp.md', size: 10, mtimeMs: 1000 }, { path: '/q/todos.q.todo.yaml', size: 20, mtimeMs: 2000 }],
        queued: [],
        informed: [],
        trims: 0,
        template_: undefined,
        quest: () => 'q1',
        readState: () => JSON.parse(JSON.stringify(f.state)) as HeartbeatState,
        writeState: (s) => { f.state = JSON.parse(JSON.stringify(s)) as HeartbeatState; },
        watchedFiles: () => f.files.map((x) => ({ ...x })),
        itemStatus: (id) => f.queued.find((q) => q.id === id)?.status,
        ensureInformed: async (need) => { f.informed.push(need); },
        sessionTrailsSince: () => [{ session: 'default@default', file: '_ai/quests/q1/history/mbp/sessions/default@default/live-trail.md', modified: new Date('2026-12-08T10:00:00Z') }],
        statusCheck: () => STATUS,
        template: () => f.template_,
        enqueue: async (text) => { const id = `h${++seq}`; f.queued.push({ id, text, status: 'pending' }); return { id }; },
        trimLiveTrails: () => { f.trims++; },
        now: () => new Date('2026-12-08T12:30:00Z'),
        log: () => undefined,
    };
    return f;
}

describe('the quest keeper\'s heartbeat', () => {
    test('QKH-1: firing', async () => {
        const f = fake();
        const h = new QuestKeeperHeartbeat(f);
        assert.equal(await h.beat(), 'queued', 'no base yet: something to report');
        assert.deepEqual(f.informed, ['heartbeat'], 'the informed session is needed');
        const text = f.queued[0].text;
        assert.match(text, /heartbeat\*\* for the quest `q1`/);
        assert.match(text, /no earlier heartbeat on this host[\s\S]*`default@default`: `_ai\/quests\/q1\/history\/mbp\/sessions\/default@default\/live-trail\.md`/);
        assert.match(text, /quest_keeper\.q1\.md/);
        assert.match(text, /\*\*Status check:\*\*[\s\S]*`d1_x-decide` — Pick one[\s\S]*`b1_x-wait` — Waits \(blocked by a1_x\)[\s\S]*`c1_x-gone`[\s\S]*q-9 in run default: error — overloaded/);
        assert.deepEqual([f.state.openItem, f.state.lastOutcome?.outcome], ['h1', 'queued']);
    });

    test('QKH-2: the nothing-new skip', async () => {
        const f = fake();
        f.state = { lastSignature: heartbeatSignature(f.files), lastHeartbeatAt: '2026-12-08T09:00:00.000Z' };
        const h = new QuestKeeperHeartbeat(f);
        assert.equal(await h.beat(), 'nothing new');
        assert.deepEqual([f.queued.length, f.informed.length], [0, 0], 'nothing queued, the informed session not read in');
        assert.equal(f.state.lastOutcome?.outcome, 'nothing new');
        f.files[1].mtimeMs = 3000;
        assert.equal(await h.beat(), 'queued', 'a todo file changed');
        assert.match(f.queued[0].text, /since the last heartbeat \(2026-12-08T09:00:00\.000Z\)/);
        const g = fake();
        g.state = { lastSignature: heartbeatSignature(g.files) };
        assert.equal(await new QuestKeeperHeartbeat(g).beat({ force: true }), 'queued', 'Heartbeat now: no skip');
    });

    test('QKH-3: one at a time', async () => {
        const f = fake();
        const h = new QuestKeeperHeartbeat(f);
        await h.beat();
        f.files[0].size = 99;
        assert.equal(await h.beat(), 'in flight', 'the last still waits: dropped');
        assert.equal(f.queued.length, 1);
        f.queued[0].status = 'sent';
        assert.equal(await h.beat(), 'queued', 'once it went, the next goes');
    });

    test('QKH-4: the end', async () => {
        const f = fake();
        const h = new QuestKeeperHeartbeat(f);
        await h.beat();
        f.files[0].size = 55; // the heartbeat's own turn writes the trail
        h.finished('h1', 'done');
        assert.equal(f.trims, 1, 'the live trails trimmed');
        assert.equal(f.state.openItem, undefined);
        assert.equal(f.state.lastHeartbeatAt, '2026-12-08T12:30:00.000Z');
        assert.equal(f.state.lastSignature, heartbeatSignature(f.files), 'its own turn is no news');
        assert.equal(await h.beat(), 'nothing new');
        h.finished('other', 'done');
        assert.equal(f.trims, 1, 'another item is not its');
        const g = fake();
        const hg = new QuestKeeperHeartbeat(g);
        g.state = { lastSignature: 'base' };
        await hg.beat();
        hg.finished('h1', 'error');
        assert.deepEqual([g.trims, g.state.lastSignature, g.state.openItem], [0, 'base', undefined], 'a failed heartbeat leaves the base');
    });

    test('QKH-5: the setup', () => {
        const groups: TimerGroup[] = [];
        const entries: TimedRequestSpec[] = [];
        let marked = false;
        const store = {
            groups: () => groups,
            setGroup: (name: string, patch: Partial<TimerGroup>) => { groups.push({ name, system: !!patch.system, enabled: patch.enabled !== false, ...(patch.owner ? { owner: patch.owner } : {}) }); },
            addEntry: (spec: TimedRequestSpec) => { entries.push(spec); },
            entries: () => entries,
        };
        const marker = { written: () => marked, write: () => { marked = true; } };
        assert.equal(ensureHeartbeatGroup(store, 'q1', marker), true, 'a new quest');
        assert.deepEqual(groups, [{ name: HEARTBEAT_GROUP, system: true, enabled: true, owner: { kind: 'quest-keeper', id: 'q1' } }]);
        assert.deepEqual(entries.map((e) => [e.kind, e.run, e.session, e.group, e.scheduleMode, e.scheduledTimes?.[0].time]), [
            ['heartbeat', 'quest-keeper', 'default@quest-keeper', 'quest-keeper', 'scheduled', '12:30'],
            ['heartbeat', 'quest-keeper', 'default@quest-keeper', 'quest-keeper', 'scheduled', '21:00'],
        ]);
        assert.equal(marked, true);
        groups.length = 0;
        entries.length = 0;
        assert.equal(ensureHeartbeatGroup(store, 'q1', marker), false, 'deleted by the user: not written again');
        assert.deepEqual([groups.length, entries.length], [0, 0]);
        // An existing quest whose group is there already (written by @T: Create New Quest): kept, the marker set.
        marked = false;
        groups.push({ name: HEARTBEAT_GROUP, system: true, enabled: false });
        assert.equal(ensureHeartbeatGroup(store, 'q1', marker), false);
        assert.deepEqual([groups.length, entries.length, groups[0].enabled, marked], [1, 0, false, true], 'its switch as you left it');
        assert.deepEqual(DEFAULT_HEARTBEAT_TIMES, ['12:30', '21:00']);
        assert.equal(heartbeatEntrySpecs('q1', ['07:00']).length, 1);
    });

    test('QKH-6: the prompt', () => {
        const trails = '- trails';
        const status = formatStatusCheck({ openDecisions: [], blocked: [], cancelledSince: [], stuckItems: [] }, undefined);
        assert.match(status, /Open decisions \(0\):\n- none/);
        const builtIn = heartbeatPrompt('q1', undefined, trails, status);
        assert.match(builtIn, /overview\.q1\.md[\s\S]*quest_keeper\.q1\.md/);
        assert.ok(!builtIn.includes('${'), 'every placeholder filled');
        const configured = heartbeatPrompt('q1', 'Keep ${quest} tidy.\n${heartbeatSessions}\nDone.', trails, status);
        assert.equal(configured.split('\n').slice(0, 3).join('\n'), 'Keep q1 tidy.\n- trails\nDone.');
        assert.match(heartbeatPrompt('q1', 'No placeholder.', trails, status), /^No placeholder\.\n\n- trails\n\n\*\*Status check:\*\*/, 'the trails appended');
        assert.equal(heartbeatSignature([{ path: 'b', size: 1, mtimeMs: 2 }, { path: 'a', size: 3, mtimeMs: 4 }]), 'a:3:4|b:1:2', 'in path order');
    });

    test('QKH-7: the weekly nature check', async () => {
        const withCheck = (run: () => Promise<NatureCheckRun>, days = 7): Fake & { runs: number } => {
            const f = fake() as Fake & { runs: number };
            f.runs = 0;
            f.natureCheck = { intervalDays: () => days, run: async () => { f.runs++; return run(); } };
            return f;
        };
        const findings: NatureCheckRun = { ok: true, checked: ['inhouse/ws/tom_ai/vscode'], outside: [], findings: [
            { kind: 'repair', code: 'natures.declared.missing', project: 'tom_ai/vscode/api', nature: 'tom-published', message: 'add it', fix: 'cd tom_ai/vscode/api && buildkit :check --scope "$PWD" --rule natures.declared --fix' },
            { kind: 'decide', code: 'natures.declared.unknown', project: 'tom_ai/vscode/core', nature: 'tom-old', message: 'unknown nature' },
        ] };
        // Due, with findings, nothing else new: queued all the same, the run recorded, the findings in the prompt.
        const f = withCheck(async () => findings);
        f.state = { lastSignature: heartbeatSignature(f.files), lastHeartbeatAt: '2026-12-08T09:00:00.000Z' };
        assert.equal(await new QuestKeeperHeartbeat(f).beat(), 'queued', 'findings are news');
        assert.equal(f.runs, 1);
        assert.deepEqual(f.state.natureCheck, { at: '2026-12-08T12:30:00.000Z', findings: 2, repairable: 1, decisions: 1 });
        const text = f.queued[0].text;
        assert.match(text, /\*\*Status check:\*\*[\s\S]*\*\*Nature check\*\*[\s\S]*ran now: 2 finding\(s\), 1 to repair, 1 to decide/, 'after the status check');
        assert.match(text, /Repair in this heartbeat[\s\S]*--rule natures\.declared --fix`[\s\S]*\*\*Decide\*\* \(1\)[\s\S]*`tom-old`/);
        // Not due a day later: not run; the last run and the next due date in the prompt.
        f.files[1].mtimeMs = 9999;
        f.queued[0].status = 'sent';
        f.now = () => new Date('2026-12-09T12:30:00Z');
        assert.equal(await new QuestKeeperHeartbeat(f).beat(), 'queued', 'a todo file changed');
        assert.equal(f.runs, 1, 'not run again inside the week');
        assert.match(f.queued[1].text, /last run 2026-12-08T12:30:00\.000Z: 2 finding\(s\); next due 2026-12-15\./);
        // Due without findings and nothing else new: nothing new, but the run is recorded.
        const g = withCheck(async () => ({ ok: true, findings: [], checked: ['r'], outside: [] }));
        g.state = { lastSignature: heartbeatSignature(g.files), natureCheck: { at: '2026-12-01T12:30:00.000Z', findings: 2, repairable: 2, decisions: 0 } };
        assert.equal(await new QuestKeeperHeartbeat(g).beat(), 'nothing new');
        assert.deepEqual([g.runs, g.queued.length, g.state.natureCheck?.at, g.state.natureCheck?.findings], [1, 0, '2026-12-08T12:30:00.000Z', 0], 'recorded, nothing queued');
        // Off: never run.
        const h = withCheck(async () => findings, 0);
        assert.equal(await new QuestKeeperHeartbeat(h).beat(), 'queued');
        assert.equal(h.runs, 0);
        assert.match(h.queued[0].text, /- off \(`questKeeperHeartbeat\.natureCheckDays` is 0\)/);
        // A run that throws: recorded as not run, said in the prompt.
        const k = withCheck(async () => { throw new Error('buildkit crashed'); });
        assert.equal(await new QuestKeeperHeartbeat(k).beat(), 'queued');
        assert.equal(k.state.natureCheck?.error, 'buildkit crashed');
        assert.match(k.queued[0].text, /could not run: buildkit crashed/);
        // A port without the check: no section.
        const plain = fake();
        await new QuestKeeperHeartbeat(plain).beat();
        assert.doesNotMatch(plain.queued[0].text, /Nature check/);
    });
});
