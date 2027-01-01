/**
 * Switching the profile once (profkind1, src/services/profileSwitch.ts), with a fake port.
 *
 *   PS-1 a quest: its default written, its runs reset — the window's quest through the queue, another quest in the
 *        settings file; every quest of the workspace also clears the start values; an unknown profile or no quest is
 *        refused and nothing is written
 *   PS-2 another quest's runs in the settings file: each run's default profile and configuration cleared ('' = unset),
 *        the runs that named one listed, other quests and other keys untouched
 *   PS-3 the summary line
 */

/* eslint-disable @typescript-eslint/naming-convention -- queue-settings keys and profile ids as written */

import { describe, test } from 'node:test';
import assert from 'node:assert/strict';

import { clearedQuestRunProfiles, profileSwitchSummary, switchQuestProfile, type ProfileSwitchPort } from '../profileSwitch';

function port(windowQuest = 'q1') {
    const calls: string[] = [];
    const p: ProfileSwitchPort = {
        profiles: () => [{ id: 'direct', name: 'Opus (direct)' }, { id: 'sdk' }],
        windowQuest: () => windowQuest,
        setQuestDefault: (quest, id) => { calls.push(`default ${quest}=${id}`); },
        resetWindowRuns: (alsoStart) => { calls.push(`window runs${alsoStart ? ' +start' : ''}`); return ['default', 'planning']; },
        resetQuestRuns: (quest) => { calls.push(`file runs ${quest}`); return quest === 'q2' ? ['default'] : []; },
        log: () => undefined,
    };
    return { p, calls };
}

describe('switching the profile once', () => {
    test('PS-1: a quest, every quest, refusals', () => {
        const one = port();
        const r = switchQuestProfile(one.p, 'direct', ['q1']);
        assert.deepEqual(one.calls, ['default q1=direct', 'window runs']);
        assert.deepEqual(r, { ok: true, profile: { id: 'direct', name: 'Opus (direct)' }, quests: [{ quest: 'q1', runsReset: ['default', 'planning'] }] });
        const all = port();
        switchQuestProfile(all.p, 'sdk', ['q1', 'q2', 'q3', 'q2'], true);
        assert.deepEqual(all.calls, ['default q1=sdk', 'window runs +start', 'default q2=sdk', 'file runs q2', 'default q3=sdk', 'file runs q3'], 'each quest once');
        const refused = port();
        assert.deepEqual(switchQuestProfile(refused.p, 'gone', ['q1']), { ok: false, error: 'There is no Anthropic profile "gone".', quests: [] });
        assert.equal(switchQuestProfile(refused.p, 'sdk', []).ok, false);
        assert.deepEqual(refused.calls, [], 'nothing written');
    });

    test('PS-2: another quest\'s runs in the settings file', () => {
        const byQuest = {
            q2: { default: { 'default-anthropic-profile-id': 'sdk', 'auto-send': true }, planning: { 'default-anthropic-config-id': 'c1' }, r3: { 'auto-send': false } },
            q9: { default: { 'default-anthropic-profile-id': 'keep' } },
        };
        const r = clearedQuestRunProfiles(byQuest, 'q2', 'default-anthropic-profile-id', 'default-anthropic-config-id');
        assert.deepEqual(r.runs, ['default', 'planning']);
        assert.deepEqual(r.value.q2, {
            default: { 'default-anthropic-profile-id': '', 'default-anthropic-config-id': '', 'auto-send': true },
            planning: { 'default-anthropic-config-id': '', 'default-anthropic-profile-id': '' },
            r3: { 'auto-send': false, 'default-anthropic-profile-id': '', 'default-anthropic-config-id': '' },
        });
        assert.deepEqual(r.value.q9, byQuest.q9, 'another quest untouched');
        assert.deepEqual(clearedQuestRunProfiles(undefined, 'q2', 'a', 'b'), { value: {}, runs: [] });
    });

    test('PS-3: the summary', () => {
        const one = port();
        assert.equal(profileSwitchSummary(switchQuestProfile(one.p, 'direct', ['q1'])), 'Quest q1 now uses "Opus (direct)"; runs reset: default, planning.');
        assert.equal(profileSwitchSummary({ ok: false, error: 'x', quests: [] }), 'Switch profile: x');
    });
});
