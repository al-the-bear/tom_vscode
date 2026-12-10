/**
 * tomAi_getWorkType and tomAi_setWorkType (collab_execution 05_cex1, services/workTypeService.ts), with the ports
 * stubbed.
 *
 *   WS-1 get: the effective values with their source, both levels, the mode, the fitting processes, the run's category,
 *        `locked`; another quest answers its quest level, its runs refused
 *   WS-2 the refusals: level, category, value, an unfitting process (with the fitting ones), a locked run, a standard
 *        run's queued prompt of another category
 *   WS-3 an agent's todo work type: taken when the level holds none or the same; else the user picks — the proposal
 *        first, the current marked; their pick written; dismissed: nothing written
 *   WS-4 an agent's prompt work type: written as given, each change a USER NOTIFICATIONS entry (old, new, the agent's
 *        run); no change, no entry; the quest level
 *   WS-5 the mode change: the unfitting values listed, cleared once confirmed; not confirmed, kept
 */

/* eslint-disable @typescript-eslint/naming-convention -- process definition, todo and settings-file keys */

import test, { describe } from 'node:test';
import assert from 'node:assert/strict';

import { getWorkType, onQuestModeChange, setWorkType, type WorkTypePorts } from '../workTypeService';
import type { WorkTypeProcess, WorkTypeSettings } from '../../utils/workType';

type Json = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any

const P = (id: string, categories: string[], kind?: string, modes?: string[]): WorkTypeProcess =>
    ({ id, categories, ...(kind ? { input: { kind } } : {}), ...(modes ? { revisioning_mode: modes } : {}) } as unknown as WorkTypeProcess);

function ports(o: { pick?: string; confirm?: boolean; mode?: string } = {}) {
    const runs = new Map<string, WorkTypeSettings | undefined>([['chg1', undefined], ['planning', { queuedPrompt: 'planning' }]]);
    const quests = new Map<string, WorkTypeSettings | undefined>([['q1', { chatPrompt: 'chat' }], ['q2', { todo: 'group_flow' }]]);
    const notes: string[] = [];
    const picks: Json[] = [];
    const confirms: string[] = [];
    const p: WorkTypePorts = {
        windowQuest: () => 'q1',
        windowRun: () => 'chg1',
        processes: () => [
            P('group_flow', ['todo-execution'], 'group'), P('todo_flow', ['todo-execution'], 'todo', ['main']), P('todo_prompt', ['todo-execution']),
            P('queued', ['queued-prompt-execution']), P('queued2', ['queued-prompt-execution']), P('chat', ['chat-prompt-execution']),
            P('planning', ['planning']), P('design', ['user-process']),
        ],
        questMode: () => o.mode,
        laneProcesses: (run) => (run === 'chg9' ? ['design'] : []),
        runs: () => [...runs].map(([run, workType]) => ({ run, ...(workType ? { workType } : {}) })),
        runWorkType: (run) => runs.get(run),
        setRunWorkType: (run, v) => { runs.set(run, v); },
        questWorkType: (q) => quests.get(q),
        setQuestWorkType: (q, v) => { quests.set(q, v); },
        callerRun: () => 'agent-run',
        pick: async (x) => { picks.push(x); return o.pick; },
        notify: (title, message) => { notes.push(`${title}: ${message}`); },
        confirm: async (message, detail) => { confirms.push(`${message}\n${detail}`); return o.confirm ?? false; },
    };
    return { p, runs, quests, notes, picks, confirms };
}

describe('the work type tools', () => {
    test('WOTYSE-1: get', () => {
        const { p, runs } = ports();
        runs.set('chg1', { todo: 'todo_flow' });
        const r = getWorkType(p, {});
        assert.deepEqual([r.ok, r.quest, r.run, r.runCategory, r.mode], [true, 'q1', 'chg1', null, null]);
        assert.deepEqual((r.effective as Json).todo, { value: 'todo_flow', source: 'run' });
        assert.deepEqual((r.effective as Json).chatPrompt, { value: 'chat', source: 'quest' });
        assert.deepEqual((r.effective as Json).queuedPrompt, { value: 'none', source: 'built-in' });
        assert.deepEqual(r.levels, { run: { todo: 'todo_flow' }, quest: { chatPrompt: 'chat' } });
        assert.deepEqual(r.fitting, { releaseTodo: [], group: ['group_flow'], todo: ['todo_flow'], queuedPrompt: ['queued', 'queued2'], chatPrompt: ['chat'] });
        const planning = getWorkType(p, { run: 'planning' });
        assert.deepEqual([planning.runCategory, (planning.fitting as Json).queuedPrompt], ['planning', ['planning']]);
        assert.match(String(getWorkType(p, { run: 'rel-web-1_0_0' }).locked), /release start/);
        const other = getWorkType(p, { quest: 'q2' });
        assert.deepEqual([other.run, other.levels], [undefined, { quest: { todo: 'group_flow' } }], 'another quest: its quest level');
        assert.equal(getWorkType(p, { quest: 'q2', run: 'x' }).code, 'otherQuestRun');
    });

    test('WOTYSE-2: the refusals', async () => {
        const { p, runs } = ports();
        const set = (input: Json) => setWorkType(p, input as never, 'agent');
        assert.equal((await set({ level: 'workspace', category: 'todo', value: 'none' })).code, 'invalidLevel');
        assert.equal((await set({ level: 'run', category: 'flow', value: 'none' })).code, 'invalidCategory');
        assert.equal((await set({ level: 'run', category: 'todo', value: ' ' })).code, 'invalidValue');
        const bad = await set({ level: 'run', category: 'todo', value: 'todo_prompt' });
        assert.deepEqual([bad.code, /no release-todo, group or todo process/.test(String(bad.error)), bad.fitting], ['invalidWorkType', true, ['group_flow', 'todo_flow', 'none']]);
        assert.equal((await set({ level: 'run', category: 'todo', value: 'gone' })).code, 'invalidWorkType');
        assert.equal((await set({ level: 'run', run: 'rel-web-1_0_0', category: 'queuedPrompt', value: 'none' })).code, 'workTypeLocked');
        assert.match(String((await set({ level: 'run', run: 'chg9', category: 'todo', value: 'none' })).error), /follows the user-led process design/);
        const standard = await set({ level: 'run', run: 'planning', category: 'queuedPrompt', value: 'queued' });
        assert.deepEqual([standard.code, standard.fitting], ['invalidWorkType', ['planning', 'none']], 'a standard run takes only its category and none');
        assert.equal(runs.get('chg1'), undefined, 'nothing written');
    });

    test('WOTYSE-3: an agent\'s todo work type is a proposal', async () => {
        const { p, runs, picks, notes } = ports({ pick: 'group_flow' });
        const taken = await setWorkType(p, { level: 'run', category: 'todo', value: 'todo_flow' }, 'agent');
        assert.deepEqual([taken.ok, taken.value, taken.previous, taken.changed, taken.askedUser], [true, 'todo_flow', null, true, undefined], 'nothing chosen yet: taken');
        assert.deepEqual(runs.get('chg1'), { todo: 'todo_flow' });
        assert.equal((await setWorkType(p, { level: 'run', category: 'todo', value: 'todo_flow' }, 'agent')).changed, false, 'the same: taken, no change');
        const asked = await setWorkType(p, { level: 'run', category: 'todo', value: 'none' }, 'agent');
        assert.deepEqual([asked.ok, asked.value, asked.askedUser, asked.proposal], [true, 'group_flow', true, 'none'], 'the user picked another');
        assert.deepEqual(picks[0].items.map((i: Json) => [i.value, i.description ?? '']), [['none', 'proposed'], ['group_flow', ''], ['todo_flow', 'now']], 'the proposal first, the current marked');
        assert.deepEqual(runs.get('chg1'), { todo: 'group_flow' });
        assert.equal(notes.length, 0, 'the todo category writes no notification');
        const { p: p2, runs: runs2 } = ports({ pick: undefined });
        runs2.set('chg1', { todo: 'todo_flow' });
        const declined = await setWorkType(p2, { level: 'run', category: 'todo', value: 'group_flow' }, 'agent');
        assert.deepEqual([declined.ok, declined.code, declined.value], [false, 'declined', 'todo_flow']);
        assert.deepEqual(runs2.get('chg1'), { todo: 'todo_flow' }, 'nothing written');
        const byUser = await setWorkType(p2, { level: 'run', category: 'todo', value: 'group_flow' }, 'user');
        assert.deepEqual([byUser.ok, byUser.askedUser, runs2.get('chg1')], [true, undefined, { todo: 'group_flow' }], 'the user sets it directly');
    });

    test('WOTYSE-4: an agent\'s prompt work type', async () => {
        const { p, runs, quests, notes, picks } = ports();
        runs.set('chg1', { queuedPrompt: 'queued' });
        const r = await setWorkType(p, { level: 'run', category: 'queuedPrompt', value: 'queued2' }, 'agent');
        assert.deepEqual([r.ok, r.value, r.previous], [true, 'queued2', 'queued']);
        assert.deepEqual(notes, ['Work type changed: The queuedPrompt work type of the run chg1: queued → queued2 — set by an agent of run agent-run.']);
        assert.equal(picks.length, 0, 'no picker');
        await setWorkType(p, { level: 'run', category: 'queuedPrompt', value: 'queued2' }, 'agent');
        assert.equal(notes.length, 1, 'no change, no entry');
        await setWorkType(p, { level: 'quest', category: 'chatPrompt', value: 'none' }, 'agent');
        assert.deepEqual(quests.get('q1'), { chatPrompt: 'none' });
        assert.match(notes[1], /The chatPrompt work type of the quest q1: chat → none/);
    });

    test('WOTYSE-5: the mode change', async () => {
        const { p, runs, quests, confirms } = ports({ confirm: true });
        runs.set('chg1', { todo: 'todo_flow', queuedPrompt: 'queued' });
        quests.set('q1', { todo: 'todo_flow' });
        const cleared = await onQuestModeChange(p, 'releasebranch-strict');
        assert.deepEqual(cleared.map((u) => [u.level, u.run ?? null, u.value]), [['run', 'chg1', 'todo_flow'], ['quest', null, 'todo_flow']]);
        assert.match(confirms[0], /leaves 2 work type value\(s\) unfitting[\s\S]*run chg1: todo todo_flow/);
        assert.deepEqual([runs.get('chg1'), quests.get('q1')], [{ queuedPrompt: 'queued' }, undefined]);
        const kept = ports({ confirm: false });
        kept.quests.set('q1', { todo: 'todo_flow' });
        assert.deepEqual(await onQuestModeChange(kept.p, 'releasebranch-strict'), []);
        assert.deepEqual(kept.quests.get('q1'), { todo: 'todo_flow' }, 'not confirmed: kept');
        assert.deepEqual(await onQuestModeChange(kept.p, 'main'), [], 'nothing unfitting: nothing asked');
    });
});
