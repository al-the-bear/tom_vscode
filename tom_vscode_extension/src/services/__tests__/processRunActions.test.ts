/**
 * The PROCESS view's run messages (src/services/processRunActions.ts) against a fake store and fake pickers.
 *
 *   RA-1 a new run's name: not empty, the run-name rules (`default` reserved), not a run the quest has
 *   RA-2 a click on a run selects it; on the current one it changes nothing
 *   RA-3 +: the name, then the process (none yet first, then the processes); either dismissed creates nothing;
 *        a name the input box let through but the rules refuse is refused again
 *   RA-4 trash: the runs but `default` to choose from; nothing chosen or not confirmed deletes nothing; the
 *        confirmation names the runs and, when it is among them, this window's run; only `default`: refused
 *   RA-5 the message routing: the three run messages are handled, any other is not
 *   RA-6 the runs' sessions (`<session>@<run>`, vscimpb44): after the runs are deleted they are offered for deletion
 *        (named in the question); declined, they stay; no session, no question
 */

import test, { describe } from 'node:test';
import assert from 'node:assert/strict';

import {
    createRunAction, deleteRunsAction, handleRunMessage, runNameInputError, selectRunAction,
    type RunListEntry, type RunStorePort, type RunUiPort,
} from '../processRunActions.js';

function fakeStore(runs: RunListEntry[], sessions: string[] = []): RunStorePort & { calls: string[] } {
    const calls: string[] = [];
    return {
        runSessions: (r) => sessions.filter((s) => r.some((run) => s.endsWith(`@${run}`))),
        deleteRunSessions: (r) => { calls.push(`delete sessions of ${r.join(',')}`); return sessions; },
        calls,
        runs: () => runs,
        processes: () => [{ id: 'main', name: 'Main' }, { id: 'change', name: '' }, { id: 'design', name: 'Design', subject: true }],
        selectRun: (run) => { calls.push(`select ${run}`); return { ok: true }; },
        createRun: (run, process, subject) => { calls.push(`create ${run} ${process ?? '-'}${subject !== undefined ? ` subject=${subject}` : ''}`); return { ok: true }; },
        deleteRuns: (r) => { calls.push(`delete ${r.join(',')}`); return { ok: true }; },
    };
}
const entry = (run: string, current = false, process = 'main'): RunListEntry => ({ run, process, position: 'P1 › Plan', changed: '2026-11-11T07:00:00.000Z', current });

function fakeUi(answers: { name?: string; process?: string | null; runs?: string[]; confirm?: boolean; subject?: string }): RunUiPort & { seen: Record<string, unknown>[] } {
    const seen: Record<string, unknown>[] = [];
    return {
        seen,
        inputRunName: async (validate) => { seen.push({ validate }); return answers.name; },
        pickProcess: async (items) => { seen.push({ processes: items }); return answers.process; },
        inputSubject: async (defaultValue) => { seen.push({ subjectDefault: defaultValue }); return answers.subject; },
        pickRuns: async (items) => { seen.push({ runs: items }); return answers.runs; },
        confirm: async (message, detail, button) => { seen.push({ message, detail, button }); return answers.confirm === true; },
    };
}

describe('the PROCESS view\'s run messages', () => {
    test('RA-1: a new run\'s name', () => {
        assert.match(runNameInputError('  ', []) ?? '', /Enter the name/);
        assert.match(runNameInputError('a b', []) ?? '', /no run name/);
        assert.match(runNameInputError('x.y', []) ?? '', /no run name/, 'no dot: it is part of a file name');
        assert.equal(runNameInputError('default', []), '"default" is a standard run: every quest has it already');
        assert.equal(runNameInputError('chg1', ['default', 'chg1']), 'The quest has a run "chg1" already.');
        assert.equal(runNameInputError(' chg2 ', ['default', 'chg1']), undefined);
    });

    test('RA-2: select', () => {
        const store = fakeStore([entry('default', true), entry('chg1')]);
        assert.deepEqual(selectRunAction(store, 'chg1'), { ok: true });
        assert.deepEqual(selectRunAction(store, 'default'), { ok: true });
        assert.deepEqual(store.calls, ['select chg1'], 'the current run again: no change');
        assert.deepEqual(selectRunAction(store, ''), { ok: false, error: 'no run named' });
    });

    test('RA-3: create', async () => {
        const store = fakeStore([entry('default', true)]);
        const ui = fakeUi({ name: ' chg1 ', process: 'main' });
        assert.deepEqual(await createRunAction(store, ui), { ok: true });
        assert.deepEqual(store.calls, ['create chg1 main']);
        const validate = ui.seen[0].validate as (v: string) => string | undefined;
        assert.equal(validate('default'), '"default" is a standard run: every quest has it already');
        assert.deepEqual((ui.seen[1].processes as Array<{ id: string; label: string }>).map((i) => [i.id, i.label]),
            [['', '— no process yet —'], ['main', 'Main'], ['change', 'change'], ['design', 'Design']]);
        assert.equal(ui.seen.some((s) => 'subjectDefault' in s), false, 'a process without process-subject: no subject asked');
    });

    test('RA-3b: create with a subject (vscimpb156)', async () => {
        // A process that declares process-subject: the run's name offered as the editable default.
        let store = fakeStore([entry('default', true)]);
        let ui = fakeUi({ name: ' chg2 ', process: 'design', subject: 'Revision of tom_specs' });
        assert.deepEqual(await createRunAction(store, ui), { ok: true });
        assert.deepEqual(ui.seen.find((s) => 'subjectDefault' in s), { subjectDefault: 'chg2' });
        assert.deepEqual(store.calls, ['create chg2 design subject=Revision of tom_specs']);
        // An empty answer keeps the run's name.
        store = fakeStore([entry('default', true)]);
        ui = fakeUi({ name: 'chg3', process: 'design', subject: '  ' });
        await createRunAction(store, ui);
        assert.deepEqual(store.calls, ['create chg3 design subject=chg3']);
        // Dismissed: nothing is created.
        store = fakeStore([entry('default', true)]);
        ui = fakeUi({ name: 'chg4', process: 'design' });
        assert.equal(await createRunAction(store, ui), undefined);
        assert.deepEqual(store.calls, []);
        // No process yet: no subject asked.
        const none = fakeStore([entry('default', true)]);
        assert.deepEqual(await createRunAction(none, fakeUi({ name: 'chg2', process: null })), { ok: true });
        assert.deepEqual(none.calls, ['create chg2 -'], 'none yet');
        const dismissed = fakeStore([entry('default', true)]);
        assert.equal(await createRunAction(dismissed, fakeUi({ name: undefined })), undefined);
        assert.equal(await createRunAction(dismissed, fakeUi({ name: 'chg3', process: undefined })), undefined);
        assert.deepEqual(dismissed.calls, [], 'dismissed: nothing created');
        assert.deepEqual(await createRunAction(dismissed, fakeUi({ name: 'default', process: 'main' })), { ok: false, error: '"default" is a standard run: every quest has it already' });
    });

    test('RA-4: delete', async () => {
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

    test('RA-5: the routing', async () => {
        const store = fakeStore([entry('default', true), entry('chg1')]);
        assert.deepEqual(await handleRunMessage({ type: 'selectRun', run: 'chg1' }, store, fakeUi({})), { handled: true, result: { ok: true } });
        assert.deepEqual(await handleRunMessage({ type: 'createRun' }, store, fakeUi({})), { handled: true, result: undefined });
        assert.deepEqual(await handleRunMessage({ type: 'deleteRuns' }, store, fakeUi({})), { handled: true, result: undefined });
        assert.deepEqual(await handleRunMessage({ type: 'action' }, store, fakeUi({})), { handled: false });
    });

    test('RA-6: the runs\' sessions are offered for deletion', async () => {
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
});
