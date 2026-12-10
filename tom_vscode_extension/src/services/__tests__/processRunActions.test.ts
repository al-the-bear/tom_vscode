/**
 * The PROCESS view's run messages (src/services/processRunActions.ts) against a fake store and fake pickers.
 *
 *   RA-1 a new run's name: not empty, the run-name rules (`default` reserved), not a run the quest has
 *   RA-2 a click on a run selects it; on the current one it changes nothing
 *   RA-3 +: the name, then the lane is created (a lane runs no process: none is asked); dismissed creates nothing;
 *        a name the input box let through but the rules refuse is refused again
 *   RA-4 trash: the runs but `default` to choose from; nothing chosen or not confirmed deletes nothing; the
 *        confirmation names the runs and, when it is among them, this window's run; only `default`: refused
 *   RA-5 the message routing: the three run messages are handled, any other is not
 *   RA-7 the new-run dialog's settings (05_cex2): after the name, the settings step; its choices reach the creation;
 *        dismissed creates nothing; `rel-…` names refused; the menu's rows and what they hand on
 *   RA-6 the runs' sessions (`<session>@<run>`, vscimpb44): after the runs are deleted they are offered for deletion
 *        (named in the question); declined, they stay; no session, no question
 */

import test, { describe } from 'node:test';
import assert from 'node:assert/strict';

import {
    createRunAction, deleteRunsAction, handleRunMessage, laneDialogInput, laneDialogRows, runNameInputError, selectRunAction,
    type LaneDialogChoices, type RunListEntry, type RunStorePort, type RunUiPort,
} from '../processRunActions.js';

function fakeStore(runs: RunListEntry[], sessions: string[] = []): RunStorePort & { calls: string[] } {
    const calls: string[] = [];
    return {
        runSessions: (r) => sessions.filter((s) => r.some((run) => s.endsWith(`@${run}`))),
        deleteRunSessions: (r) => { calls.push(`delete sessions of ${r.join(',')}`); return sessions; },
        calls,
        runs: () => runs,
        selectRun: (run) => { calls.push(`select ${run}`); return { ok: true }; },
        createRun: (run, settings) => { calls.push(`create ${run}${settings && Object.keys(settings).length ? ` ${JSON.stringify(settings)}` : ''}`); return { ok: true }; },
        deleteRuns: (r) => { calls.push(`delete ${r.join(',')}`); return { ok: true }; },
    };
}
const entry = (run: string, current = false, process = 'main'): RunListEntry => ({ run, process, position: 'P1 › Plan', changed: '2026-11-11T07:00:00.000Z', current });

function fakeUi(answers: { name?: string; runs?: string[]; confirm?: boolean }): RunUiPort & { seen: Record<string, unknown>[] } {
    const seen: Record<string, unknown>[] = [];
    return {
        seen,
        inputRunName: async (validate) => { seen.push({ validate }); return answers.name; },
        pickRuns: async (items) => { seen.push({ runs: items }); return answers.runs; },
        confirm: async (message, detail, button) => { seen.push({ message, detail, button }); return answers.confirm === true; },
    };
}

describe('the PROCESS view\'s run messages', () => {
    test('PRA-1: a new run\'s name', () => {
        assert.match(runNameInputError('  ', []) ?? '', /Enter the name/);
        assert.match(runNameInputError('a b', []) ?? '', /no run name/);
        assert.match(runNameInputError('x.y', []) ?? '', /no run name/, 'no dot: it is part of a file name');
        assert.equal(runNameInputError('default', []), '"default" is a standard run: every quest has it already');
        assert.equal(runNameInputError('chg1', ['default', 'chg1']), 'The quest has a run "chg1" already.');
        assert.equal(runNameInputError(' chg2 ', ['default', 'chg1']), undefined);
    });

    test('PRA-2: select', () => {
        const store = fakeStore([entry('default', true), entry('chg1')]);
        assert.deepEqual(selectRunAction(store, 'chg1'), { ok: true });
        assert.deepEqual(selectRunAction(store, 'default'), { ok: true });
        assert.deepEqual(store.calls, ['select chg1'], 'the current run again: no change');
        assert.deepEqual(selectRunAction(store, ''), { ok: false, error: 'no run named' });
    });

    test('PRA-3: create a lane', async () => {
        const store = fakeStore([entry('default', true)]);
        const ui = fakeUi({ name: ' chg1 ' });
        assert.deepEqual(await createRunAction(store, ui), { ok: true });
        assert.deepEqual(store.calls, ['create chg1'], 'a lane, no process');
        assert.equal(ui.seen.length, 1, 'only the name is asked');
        const validate = ui.seen[0].validate as (v: string) => string | undefined;
        assert.equal(validate('default'), '"default" is a standard run: every quest has it already');
        const dismissed = fakeStore([entry('default', true)]);
        assert.equal(await createRunAction(dismissed, fakeUi({ name: undefined })), undefined);
        assert.deepEqual(dismissed.calls, [], 'dismissed: nothing created');
        assert.deepEqual(await createRunAction(dismissed, fakeUi({ name: 'default' })), { ok: false, error: '"default" is a standard run: every quest has it already' });
    });

    test('PRA-4: delete', async () => {
        const store = fakeStore([entry('chg1', true), entry('default'), entry('chg2', false, '')]);
        const ui = fakeUi({ runs: ['chg1', 'chg2'], confirm: true });
        assert.deepEqual(await deleteRunsAction(store, ui), { ok: true });
        assert.deepEqual((ui.seen[0].runs as Array<{ run: string; description: string }>).map((i) => [i.run, i.description]),
            [['chg1', 'main — P1 › Plan · this window\'s run'], ['chg2', 'no process yet']], 'default is not offered');
        assert.equal(ui.seen[1].message, 'Delete 2 runs: chg1, chg2?');
        assert.match(String(ui.seen[1].detail), /"chg1" is this window's run: the window goes back to "default"\./);
        assert.equal(ui.seen[1].button, 'Delete 2 runs');
        assert.deepEqual(store.calls, ['delete chg1,chg2']);
        const keep = fakeStore([entry('default', true), entry('chg1')]);
        assert.equal(await deleteRunsAction(keep, fakeUi({ runs: ['chg1'], confirm: false })), undefined);
        assert.equal(await deleteRunsAction(keep, fakeUi({ runs: [] })), undefined);
        assert.equal(await deleteRunsAction(keep, fakeUi({ runs: undefined })), undefined);
        assert.deepEqual(keep.calls, [], 'nothing deleted');
        const one = fakeUi({ runs: ['chg1'], confirm: false });
        await deleteRunsAction(keep, one);
        assert.equal(one.seen[1].message, 'Delete the run "chg1"?');
        assert.doesNotMatch(String(one.seen[1].detail), /this window's run/);
        assert.deepEqual(await deleteRunsAction(fakeStore([entry('default', true)]), fakeUi({})), { ok: false, error: 'the quest has no run besides its standard runs, which are never deleted' });
    });

    test('PRA-5: the routing', async () => {
        const store = fakeStore([entry('default', true), entry('chg1')]);
        assert.deepEqual(await handleRunMessage({ type: 'selectRun', run: 'chg1' }, store, fakeUi({})), { handled: true, result: { ok: true } });
        assert.deepEqual(await handleRunMessage({ type: 'createRun' }, store, fakeUi({})), { handled: true, result: undefined });
        assert.deepEqual(await handleRunMessage({ type: 'deleteRuns' }, store, fakeUi({})), { handled: true, result: undefined });
        assert.deepEqual(await handleRunMessage({ type: 'action' }, store, fakeUi({})), { handled: false });
    });

    test('PRA-6: the runs\' sessions are offered for deletion', async () => {
        const store = fakeStore([entry('default', true), entry('chg1'), entry('chg2')], ['design@chg1', 'review@chg1', 'design@chg2', 'design']);
        const ui = fakeUi({ runs: ['chg1'], confirm: true });
        assert.deepEqual(await deleteRunsAction(store, ui), { ok: true });
        assert.equal(ui.seen[2].message, 'Also delete the 2 sessions of the run?');
        assert.match(String(ui.seen[2].detail), /^design@chg1, review@chg1 — /);
        assert.deepEqual(store.calls, ['delete chg1', 'delete sessions of chg1']);
        let asked = 0;
        const declining: RunUiPort = { ...fakeUi({ runs: ['chg2'] }), confirm: async () => { asked++; return asked === 1; } };
        const keep = fakeStore([entry('default', true), entry('chg2')], ['design@chg2']);
        assert.deepEqual(await deleteRunsAction(keep, declining), { ok: true });
        assert.deepEqual(keep.calls, ['delete chg2'], 'declined: the sessions stay');
        const none = fakeStore([entry('default', true), entry('chg3')]);
        const ui3 = fakeUi({ runs: ['chg3'], confirm: true });
        await deleteRunsAction(none, ui3);
        assert.equal(ui3.seen.length, 2, 'no session: no second question');
    });
    test('PRA-7: the new-run dialog\'s settings', async () => {
        const store = fakeStore([entry('default', true)]);
        const settings = { settings: { defaultRole: 'coder', workType: { todo: 'group_flow' } }, hidden: true };
        const ui: RunUiPort = { ...fakeUi({ name: 'chg3' }), laneSettings: async (run) => (run === 'chg3' ? settings : undefined) };
        assert.deepEqual(await createRunAction(store, ui), { ok: true });
        assert.deepEqual(store.calls, [`create chg3 ${JSON.stringify(settings)}`], 'the dialog\'s choices reach the creation');
        const dismissed = fakeStore([entry('default', true)]);
        assert.equal(await createRunAction(dismissed, { ...fakeUi({ name: 'chg4' }), laneSettings: async () => undefined }), undefined);
        assert.deepEqual(dismissed.calls, [], 'dismissed: nothing created');
        assert.match(runNameInputError('rel-web-1_0_0', []) ?? '', /reserved for release lanes/, 'no rel- names');
        const c: LaneDialogChoices = { workType: { queuedPrompt: 'none' }, guidelines: { style: 'terse' }, session: { mode: 'per-prompt' }, autoSend: false };
        assert.deepEqual(laneDialogRows(c).map((r) => `${r.label}: ${r.value}`), [
            'Work type — todos: the quest\'s', 'Work type — queued prompts: none', 'Work type — chat prompts: the quest\'s',
            'Role: the default role', 'Guideline choices: style=terse', 'Default profile: the queue\'s default', 'Auto-send: off', 'Hidden: no',
            'Default session based on: default@default', 'Default session lifetime: per-prompt', 'Default session profile: the base\'s',
        ]);
        assert.deepEqual(laneDialogInput(c), { settings: { workType: { queuedPrompt: 'none' }, guidelines: { style: 'terse' }, autoSend: false }, session: { mode: 'per-prompt' } });
        assert.deepEqual(laneDialogInput({ workType: {}, guidelines: {}, session: {} }), {}, 'nothing chosen: nothing named');
    });
});
