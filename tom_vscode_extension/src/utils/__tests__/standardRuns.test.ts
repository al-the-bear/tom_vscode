/**
 * Standard runs, release lanes and hidden runs (utils/processRuns.ts, services/standardRunLanes.ts,
 * utils/runActivity.ts runsForDisplay, utils/runQueueSettings.ts `hidden`; collab_execution 02_cex1).
 *
 *   SR-1 the reserved names: the standard runs refused as new runs; the prefix `rel-` refused outside the release
 *        start, accepted with its flag (and then only in its own form)
 *   SR-2 releaseRunName and its inverse; a version or product that does not fit
 *   SR-3 the lanes at start: planning, quest-keeper and quest-master with their role and default session (the
 *        informed session first, planning based on it, the quest master's a normal session); a role not there yet is
 *        left out and written once it exists; nothing changed on a second start
 *   SR-8 (qmsession1) the lane table: the quest-master lane's session has no base, planning's still has one
 *   SR-7 (qmsession1) an existing default@quest-master still based on default@quest-keeper (the former default) loses
 *        its base, once; a base set to another session is kept; planning keeps its base
 *   SR-4 hidden: the three standard runs but default by default, a run's setting wins, a release lane never; the
 *        setting read and written in the settings file
 *   SR-5 the Runs list: hidden runs left out unless shown, a hidden run that needs the user shown all the same,
 *        release lanes apart, grouped by product, by version
 *   SR-6 the standard lanes send by themselves: a new lane and an older one (once) get Auto-Start and auto-send on,
 *        Auto-Pause off, marked `standard-lane-defaults`; a later change is kept; the marker read and written
 */

import test, { describe } from 'node:test';
import assert from 'node:assert/strict';

import {
    STANDARD_RUNS, hiddenByDefault, isReleaseRun, isRunHidden, isStandardRun, parseReleaseRunName, releaseRunName, runNameError,
} from '../processRuns.js';
import { STANDARD_LANE_SEND, ensureStandardRunLanes, type StandardLaneDeps } from '../../services/standardRunLanes.js';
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
        const settings = new Map<string, { defaultRole?: string; workType?: Record<string, string>; autoStart?: boolean; autoSend?: boolean; autoPause?: boolean; standardLaneDefaults?: boolean }>();
        const sessions = new Map<string, { mode: string; basedOn?: string }>();
        const roles = new Set(['todo_planner']);
        const deps: StandardLaneDeps = {
            hasRunSettings: (run) => settings.has(run),
            runRole: (run) => settings.get(run)?.defaultRole,
            runWorkType: (run) => settings.get(run)?.workType,
            // The work type (05_cex1): only `planning` has its category's default process here.
            defaultProcessOf: (category) => (category === 'planning' ? 'planning' : undefined),
            setRunSettings: (run, patch) => settings.set(run, { ...(settings.get(run) ?? {}), ...patch }),
            laneDefaultsApplied: (run) => settings.get(run)?.standardLaneDefaults === true,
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
        assert.deepEqual(first.sendDefaults, ['quest-keeper', 'planning', 'quest-master']);
        assert.deepEqual(first.roles, ['planning'], 'only the roles that exist');
        assert.deepEqual(first.errors, []);
        assert.deepEqual(Object.fromEntries(sessions), {
            'default@quest-keeper': { mode: 'continue' },
            'default@planning': { mode: 'per-prompt', basedOn: 'default@quest-keeper' },
            'default@quest-master': { mode: 'continue' },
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
        assert.deepEqual(second, { lanes: [], roles: ['quest-keeper'], sessions: [], workTypes: ['quest-keeper'], sendDefaults: [], unbased: [], errors: [] });
        assert.deepEqual(settings.get('planning')?.workType, { queuedPrompt: 'none' }, 'chosen: kept');
        assert.equal(settings.get('quest-master')?.defaultRole, 'my_role');
        assert.deepEqual(ensureStandardRunLanes(deps), { lanes: [], roles: [], sessions: [], workTypes: [], sendDefaults: [], unbased: [], errors: [] }, 'nothing left to do');
    });

    test('STRU-8: the lane table', async () => {
        const { STANDARD_RUN_LANES, FORMER_STANDARD_SESSION_BASES } = await import('../processRuns.js');
        const lane = (run: string) => STANDARD_RUN_LANES.find((l) => l.run === run)!;
        assert.deepEqual(lane('quest-master').session, { mode: 'continue' }, 'a normal session, no base');
        assert.equal(lane('planning').session.basedOn, 'default@quest-keeper', 'planning keeps its base');
        assert.deepEqual(FORMER_STANDARD_SESSION_BASES, { 'quest-master': 'default@quest-keeper' });
    });

    test('STRU-7: the quest master\'s session is a normal one', () => {
        const sessions = new Map<string, { mode: string; basedOn?: string }>([
            ['default@quest-keeper', { mode: 'continue' }],
            ['default@planning', { mode: 'per-prompt', basedOn: 'default@quest-keeper' }],
            ['default@quest-master', { mode: 'continue', basedOn: 'default@quest-keeper' }],
        ]);
        const deps: StandardLaneDeps = {
            hasRunSettings: () => true, runRole: () => 'x', setRunSettings: () => undefined, laneDefaultsApplied: () => true,
            runWorkType: () => ({ todo: 'none', queuedPrompt: 'none', chatPrompt: 'none' }),
            roleExists: () => false,
            sessionExists: (name) => sessions.has(name),
            createSession: () => ({ ok: true }),
            sessionBase: (name) => sessions.get(name)?.basedOn,
            dropSessionBase: (name) => { const r = sessions.get(name)!; delete r.basedOn; },
        };
        const first = ensureStandardRunLanes(deps);
        assert.deepEqual(first.unbased, ['default@quest-master'], 'the former default\'s base goes');
        assert.equal(sessions.get('default@quest-master')?.basedOn, undefined);
        assert.equal(sessions.get('default@planning')?.basedOn, 'default@quest-keeper', 'planning keeps its base');
        assert.deepEqual(ensureStandardRunLanes(deps).unbased, [], 'once');
        // A base the user set is kept.
        sessions.set('default@quest-master', { mode: 'continue', basedOn: 'my-context' });
        assert.deepEqual(ensureStandardRunLanes(deps).unbased, []);
        assert.equal(sessions.get('default@quest-master')?.basedOn, 'my-context');
    });

    test('STRU-6: the standard lanes send by themselves', () => {
        assert.deepEqual({ ...STANDARD_LANE_SEND }, { autoStart: true, autoSend: true, autoPause: false, standardLaneDefaults: true });
        // Lanes made before the send defaults existed: Auto-Start off, Auto-Pause on (the built-in), no marker.
        const off = { autoStart: false, autoSend: false, autoPause: true };
        const settings = new Map<string, Record<string, unknown>>([['quest-keeper', { ...off }], ['planning', { ...off }], ['quest-master', { ...off }]]);
        const deps: StandardLaneDeps = {
            hasRunSettings: (run) => settings.has(run),
            runRole: () => undefined,
            runWorkType: () => ({ todo: 'none' }),
            setRunSettings: (run, patch) => settings.set(run, { ...(settings.get(run) ?? {}), ...patch }),
            laneDefaultsApplied: (run) => settings.get(run)?.standardLaneDefaults === true,
            roleExists: () => false,
            sessionExists: () => true,
            createSession: () => ({ ok: true }),
        };
        const first = ensureStandardRunLanes(deps);
        assert.deepEqual(first.sendDefaults, ['quest-keeper', 'planning', 'quest-master'], 'an older lane gets them once');
        for (const run of ['quest-keeper', 'planning', 'quest-master']) {
            assert.deepEqual(settings.get(run), { autoStart: true, autoSend: true, autoPause: false, standardLaneDefaults: true }, run);
        }
        // The user turns Auto-Start of a lane off again: kept.
        settings.set('quest-master', { ...settings.get('quest-master'), autoStart: false, autoPause: true });
        assert.deepEqual(ensureStandardRunLanes(deps).sendDefaults, [], 'applied once');
        assert.equal(settings.get('quest-master')?.autoStart, false);
        // The marker in the settings file.
        // eslint-disable-next-line @typescript-eslint/naming-convention -- the settings file's key
        const s = applyRunQueueKeys(BUILTIN_RUN_QUEUE_SETTINGS, { 'standard-lane-defaults': true });
        assert.equal(s.standardLaneDefaults, true);
        assert.equal(runQueueSettingsToKeys(s)['standard-lane-defaults'], true);
        assert.equal(runQueueSettingsToKeys(BUILTIN_RUN_QUEUE_SETTINGS)['standard-lane-defaults'], '', 'unset written as ""');
        // eslint-disable-next-line @typescript-eslint/naming-convention -- the settings file's key
        assert.equal(applyRunQueueKeys(s, { 'standard-lane-defaults': '' }).standardLaneDefaults, undefined);
        assert.equal(BUILTIN_RUN_QUEUE_SETTINGS.standardLaneDefaults, undefined, 'no other run carries it');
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
