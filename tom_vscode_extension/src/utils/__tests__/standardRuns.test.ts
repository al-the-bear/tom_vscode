/**
 * Standard runs, release lanes and hidden runs (utils/processRuns.ts, services/standardRunLanes.ts,
 * utils/runActivity.ts runsForDisplay, utils/runQueueSettings.ts `hidden`; collab_execution 02_cex1).
 *
 *   SR-1 the reserved names: the standard runs refused as new runs; the prefix `rel-` refused outside the release
 *        start, accepted with its flag (and then only in its own form)
 *   SR-2 releaseRunName and its inverse; a version or product that does not fit
 *   SR-3 the lanes at start: planning, quest-keeper and quest-master with their role and default session (the
 *        informed session first, the other two based on it); a role not there yet is left out and written once it
 *        exists; nothing changed on a second start
 *   SR-4 hidden: the three standard runs but default by default, a run's setting wins, a release lane never; the
 *        setting read and written in the settings file
 *   SR-5 the Runs list: hidden runs left out unless shown, a hidden run that needs the user shown all the same,
 *        release lanes apart, grouped by product, by version
 */

import test, { describe } from 'node:test';
import assert from 'node:assert/strict';

import {
    STANDARD_RUNS, hiddenByDefault, isReleaseRun, isRunHidden, isStandardRun, parseReleaseRunName, releaseRunName, runNameError,
} from '../processRuns.js';
import { ensureStandardRunLanes, type StandardLaneDeps } from '../../services/standardRunLanes.js';
import { BUILTIN_RUN_QUEUE_SETTINGS, applyRunQueueKeys, runQueueSettingsToKeys } from '../runQueueSettings.js';
import { runsForDisplay, type RunActivityState } from '../runActivity.js';

describe('standard runs and release lanes', () => {
    test('STRU-1: the reserved names', () => {
        assert.deepEqual([...STANDARD_RUNS], ['default', 'planning', 'quest-keeper', 'quest-master']);
        for (const name of STANDARD_RUNS) {
            assert.match(runNameError(name) ?? '', /is a standard run/, name);
            assert.equal(isStandardRun(name), true);
        }
        assert.equal(runNameError('chg-12_a'), null);
        assert.equal(runNameError('master-control'), null, 'no master-control run any more');
        assert.match(runNameError('rel-tom_uam-1_1_0') ?? '', /reserved for release lanes/);
        assert.match(runNameError('rel-anything') ?? '', /reserved for release lanes/);
        assert.equal(runNameError('rel-tom_uam-1_1_0', { releaseStart: true }), null, 'the release start may');
        assert.match(runNameError('rel-tom_uam-1.1.0', { releaseStart: true }) ?? '', /is no run name/, 'no dots');
        assert.match(runNameError('rel-foo', { releaseStart: true }) ?? '', /is no release lane/);
        assert.equal(runNameError('relay', {}), null, 'only the prefix rel- with its dash');
    });

    test('STRU-2: releaseRunName and its inverse', () => {
        assert.equal(releaseRunName('tom_uam', '1.1.0'), 'rel-tom_uam-1_1_0');
        assert.deepEqual(parseReleaseRunName('rel-tom_uam-1_1_0'), { product: 'tom_uam', version: '1.1.0' });
        assert.deepEqual(parseReleaseRunName(releaseRunName('web', '10.0.12')), { product: 'web', version: '10.0.12' });
        assert.equal(parseReleaseRunName('default'), undefined);
        assert.equal(parseReleaseRunName('rel-tom_uam-1_1'), undefined);
        assert.throws(() => releaseRunName('Tom', '1.0.0'), /no release lane/);
        assert.throws(() => releaseRunName('tom_uam', '1.0'), /no release lane/);
        assert.equal(isReleaseRun('rel-tom_uam-1_1_0'), true);
        assert.equal(isReleaseRun('planning'), false);
    });

    test('STRU-3: the lanes at start', () => {
        const settings = new Map<string, { defaultRole?: string; workType?: Record<string, string> }>();
        const sessions = new Map<string, { mode: string; basedOn?: string }>();
        const roles = new Set(['todo_planner']);
        const deps: StandardLaneDeps = {
            hasRunSettings: (run) => settings.has(run),
            runRole: (run) => settings.get(run)?.defaultRole,
            runWorkType: (run) => settings.get(run)?.workType,
            // The work type (05_cex1): only `planning` has its category's default process here.
            defaultProcessOf: (category) => (category === 'planning' ? 'planning' : undefined),
            setRunSettings: (run, patch) => settings.set(run, { ...(settings.get(run) ?? {}), ...patch }),
            roleExists: (role) => roles.has(role),
            sessionExists: (name) => sessions.has(name),
            createSession: (name, opts) => {
                if (opts.basedOn && !sessions.has(opts.basedOn)) { return { ok: false, error: `no ${opts.basedOn}` }; }
                sessions.set(name, opts);
                return { ok: true };
            },
        };
        const first = ensureStandardRunLanes(deps);
        assert.deepEqual(first.lanes, ['quest-keeper', 'planning', 'quest-master']);
        assert.deepEqual(first.roles, ['planning'], 'only the roles that exist');
        assert.deepEqual(first.errors, []);
        assert.deepEqual(Object.fromEntries(sessions), {
            'default@quest-keeper': { mode: 'continue' },
            'default@planning': { mode: 'per-prompt', basedOn: 'default@quest-keeper' },
            'default@quest-master': { mode: 'continue', basedOn: 'default@quest-keeper' },
        });
        assert.equal(settings.get('planning')?.defaultRole, 'todo_planner');
        assert.equal(settings.get('quest-keeper')?.defaultRole, undefined);
        // Explicit work type values (05_cex1): the queued prompts the category's default process, else none.
        assert.deepEqual(first.workTypes, ['quest-keeper', 'planning', 'quest-master']);
        assert.deepEqual(settings.get('planning')?.workType, { todo: 'none', queuedPrompt: 'planning', chatPrompt: 'none' });
        assert.deepEqual(settings.get('quest-master')?.workType, { todo: 'none', queuedPrompt: 'none', chatPrompt: 'none' });
        // A lane made before the work type existed gets it at the next start; a value chosen stays.
        settings.set('quest-keeper', { ...settings.get('quest-keeper'), workType: undefined });
        settings.set('planning', { ...settings.get('planning'), workType: { queuedPrompt: 'none' } });
        // The roles come later: the next start writes them; a role chosen by hand stays.
        roles.add('quest_keeper');
        roles.add('quest_master');
        settings.set('quest-master', { ...settings.get('quest-master'), defaultRole: 'my_role' });
        const second = ensureStandardRunLanes(deps);
        assert.deepEqual(second, { lanes: [], roles: ['quest-keeper'], sessions: [], workTypes: ['quest-keeper'], errors: [] });
        assert.deepEqual(settings.get('planning')?.workType, { queuedPrompt: 'none' }, 'chosen: kept');
        assert.equal(settings.get('quest-master')?.defaultRole, 'my_role');
        assert.deepEqual(ensureStandardRunLanes(deps), { lanes: [], roles: [], sessions: [], workTypes: [], errors: [] }, 'nothing left to do');
    });

    test('STRU-4: hidden', () => {
        assert.deepEqual(STANDARD_RUNS.map(hiddenByDefault), [false, true, true, true]);
        assert.equal(isRunHidden('planning', undefined), true);
        assert.equal(isRunHidden('planning', false), false, 'the setting wins');
        assert.equal(isRunHidden('chg1', true), true);
        assert.equal(isRunHidden('chg1', undefined), false);
        assert.equal(isRunHidden('rel-tom_uam-1_1_0', true), false, 'a release lane is never hidden');
        const s = applyRunQueueKeys(BUILTIN_RUN_QUEUE_SETTINGS, { hidden: true });
        assert.equal(s.hidden, true);
        assert.equal(runQueueSettingsToKeys(s).hidden, true);
        assert.equal(runQueueSettingsToKeys(BUILTIN_RUN_QUEUE_SETTINGS).hidden, '', 'unset written as ""');
        assert.equal(applyRunQueueKeys(s, { hidden: '' }).hidden, undefined, '"" back to the default');
    });

    test('STRU-5: the Runs list', () => {
        const run = (name: string, hidden = false, state: RunActivityState = 'idle'): { run: string; hidden?: true; state: RunActivityState } => ({ run: name, state, ...(hidden ? { hidden: true as const } : {}) });
        const runs = [
            run('default'), run('planning', true), run('quest-keeper', true, 'waiting for user'), run('quest-master', true),
            run('rel-web-2_0_0'), run('rel-tom_uam-1_10_0'), run('rel-tom_uam-1_2_0'), run('chg1'),
        ];
        const shown = runsForDisplay(runs, { showHidden: false });
        assert.deepEqual(shown.runs.map((r) => r.run), ['default', 'quest-keeper', 'chg1'], 'a hidden run that needs you is shown');
        assert.equal(shown.hiddenCount, 2);
        assert.deepEqual(shown.releaseGroups.map((g) => [g.product, g.runs.map((r) => r.run)]), [
            ['tom_uam', ['rel-tom_uam-1_2_0', 'rel-tom_uam-1_10_0']],
            ['web', ['rel-web-2_0_0']],
        ]);
        const all = runsForDisplay(runs, { showHidden: true });
        assert.deepEqual(all.runs.map((r) => r.run), ['default', 'planning', 'quest-keeper', 'quest-master', 'chg1']);
        assert.equal(all.hiddenCount, 0);
    });
});
