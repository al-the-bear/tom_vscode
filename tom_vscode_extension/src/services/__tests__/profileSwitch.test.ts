/**
 * The profile defaults (profkind1, profui1; src/services/profileSwitch.ts), with a fake port and a fake picker.
 *
 *   PS-1 applying a default: the window's quest through its queue, a quest of another open window through its window,
 *        another quest in its files; a window that does not answer is named; with every quest the start values are
 *        cleared too; an unknown profile or no quest is refused and nothing is written; the switch command resets runs
 *   PS-2 another quest's runs in the settings file: each run's default profile and configuration cleared ('' = unset),
 *        the runs that named one listed (and listed alone, for the confirmation); other quests untouched
 *   PS-3 the align sequence: Escape at the first, second or third step writes nothing; *Reset all runs of this
 *        quest* resets only this quest's runs; *all open windows* with *Reset all runs* and *all quests* with *Leave
 *        the runs* reach the right quests the right way; the confirmation names each quest and the runs it changes
 *   PS-4 the quest default button: none (the workspace default, named) first, each profile with its kind and the
 *        no-API-key mark, the current one marked; a pick writes this quest's default; Escape or the same pick writes
 *        nothing; none removes it
 *   PS-5 the button's state and the summary lines
 */

/* eslint-disable @typescript-eslint/naming-convention -- queue-settings keys as written */
import { describe, test } from 'node:test';
import assert from 'node:assert/strict';

import {
    alignProfileDefaults, applyProfileDefault, clearedQuestRunProfiles, pickQuestDefaultProfile, profileSwitchLines, profileSwitchSummary,
    questDefaultProfileState, questRunsNamingProfile, switchQuestProfile, type ProfileSwitchPort, type WindowAlignAnswer,
} from '../profileSwitch';
import type { PageConfirmRequest, PagePickRequest, PagePickResult, PickerPort } from '../../utils/pageHost';

function port(o: { own?: string; questDefault?: string; open?: string[]; all?: string[]; answers?: Record<string, WindowAlignAnswer | undefined> } = {}) {
    const calls: string[] = [];
    const p: ProfileSwitchPort = {
        profiles: () => [{ id: 'direct', name: 'Opus (direct)', kind: 'direct API', noApiKey: true }, { id: 'sdk', kind: 'Agent SDK' }],
        windowQuest: () => o.own ?? 'q1',
        questDefault: () => o.questDefault,
        workspaceDefault: () => 'sdk',
        setQuestDefault: (quest, id) => { calls.push(`default ${quest}=${id ?? '(none)'}`); },
        resetWindowRuns: (alsoStart) => { calls.push(`window runs${alsoStart ? ' +start' : ''}`); return ['default', 'planning']; },
        resetQuestRuns: (quest) => { calls.push(`file runs ${quest}`); return quest === 'q3' ? ['default'] : []; },
        runsToReset: (quest) => (quest === 'q1' ? ['default', 'planning'] : quest === 'q3' ? ['default'] : []),
        openWindowQuests: () => o.open ?? [],
        workspaceQuests: () => o.all ?? ['q1'],
        askWindow: async (quest, id, reset) => { calls.push(`ask ${quest}=${id ?? '(none)'}${reset ? ' reset' : ''}`); return o.answers?.[quest]; },
        log: () => undefined,
    };
    return { p, calls };
}

/** A picker answering the scripted rows by their value, `undefined` = Escape; the confirmation by `confirm`. */
function picker(answers: Array<string | undefined>, confirm = true) {
    const asked: Array<PagePickRequest<unknown> | PageConfirmRequest> = [];
    const p: PickerPort = {
        pick: async <T>(req: PagePickRequest<T>): Promise<PagePickResult<T> | undefined> => {
            asked.push(req as PagePickRequest<unknown>);
            const want = answers.shift();
            if (want === undefined) { return undefined; }
            return req.items.find((i) => i.value === want) as PagePickResult<T>;
        },
        input: async () => undefined,
        confirm: async (req) => { asked.push(req); return confirm; },
    };
    return { p, asked };
}

describe('the profile defaults', () => {
    test('PS-1: applying a default', async () => {
        const one = port({ open: ['q2'], answers: { q2: { ok: true, runsReset: ['default'] } } });
        const r = await applyProfileDefault(one.p, { profileId: 'direct', quests: ['q1', 'q2', 'q3', 'q2'], resetRuns: true });
        assert.deepEqual(one.calls, ['default q1=direct', 'window runs', 'ask q2=direct reset', 'default q3=direct', 'file runs q3'], 'each quest once, each where it lives');
        assert.deepEqual(r.quests.map((q) => [q.quest, q.via, q.runsReset]), [['q1', 'this window', ['default', 'planning']], ['q2', 'its window', ['default']], ['q3', 'files', ['default']]]);
        assert.deepEqual([r.ok, r.notAnswered], [true, []]);
        const silent = port({ open: ['q2'] });
        const s = await applyProfileDefault(silent.p, { profileId: 'sdk', quests: ['q2'], resetRuns: false });
        assert.deepEqual([s.notAnswered, s.quests], [['q2'], []], 'a window that does not answer is named');
        const all = port();
        await applyProfileDefault(all.p, { profileId: undefined, quests: ['q1'], resetRuns: true, allQuests: true });
        assert.deepEqual(all.calls, ['default q1=(none)', 'window runs +start'], 'none: the workspace default; every quest: the start values too');
        const refused = port();
        assert.equal((await applyProfileDefault(refused.p, { profileId: 'gone', quests: ['q1'], resetRuns: true })).error, 'There is no Anthropic profile "gone".');
        assert.equal((await applyProfileDefault(refused.p, { profileId: 'sdk', quests: [], resetRuns: true })).ok, false);
        assert.deepEqual(refused.calls, [], 'nothing written');
        const cmd = port();
        await switchQuestProfile(cmd.p, 'sdk', ['q1']);
        assert.deepEqual(cmd.calls, ['default q1=sdk', 'window runs'], 'the command resets the runs');
    });

    test('PS-2: another quest\'s runs in the settings file', () => {
        const byQuest = {
            q2: { default: { 'default-anthropic-profile-id': 'sdk', 'auto-send': true }, planning: { 'default-anthropic-config-id': 'c1' }, r3: { 'auto-send': false } },
            q9: { default: { 'default-anthropic-profile-id': 'keep' } },
        };
        assert.deepEqual(questRunsNamingProfile(byQuest, 'q2', 'default-anthropic-profile-id', 'default-anthropic-config-id'), ['default', 'planning']);
        const r = clearedQuestRunProfiles(byQuest, 'q2', 'default-anthropic-profile-id', 'default-anthropic-config-id');
        assert.deepEqual(r.runs, ['default', 'planning']);
        assert.deepEqual(r.value.q2, {
            default: { 'default-anthropic-profile-id': '', 'default-anthropic-config-id': '', 'auto-send': true },
            planning: { 'default-anthropic-config-id': '', 'default-anthropic-profile-id': '' },
            r3: { 'auto-send': false, 'default-anthropic-profile-id': '', 'default-anthropic-config-id': '' },
        });
        assert.deepEqual(r.value.q9, byQuest.q9, 'another quest untouched');
        assert.deepEqual(clearedQuestRunProfiles(undefined, 'q2', 'a', 'b'), { value: {}, runs: [] });
        assert.deepEqual(questRunsNamingProfile(undefined, 'q2', 'a', 'b'), []);
    });

    test('PS-3: the align sequence', async () => {
        // Escape at each step: nothing written.
        for (const answers of [[undefined], ['open-windows', undefined]] as Array<Array<string | undefined>>) {
            const x = port({ questDefault: 'direct', open: ['q2'] });
            assert.equal(await alignProfileDefaults(picker(answers).p, x.p), undefined);
            assert.deepEqual(x.calls, []);
        }
        const declined = port({ questDefault: 'direct', open: ['q2'] });
        assert.equal(await alignProfileDefaults(picker(['all-quests', 'reset'], false).p, declined.p), undefined, 'the confirmation declined');
        assert.deepEqual(declined.calls, []);
        // Reset all runs of this quest.
        const own = port({ questDefault: 'direct' });
        const ownPick = picker(['reset-runs']);
        const r1 = await alignProfileDefaults(ownPick.p, own.p);
        assert.deepEqual(own.calls, ['default q1=direct', 'window runs']);
        assert.equal(ownPick.asked.length, 2, 'where, then the confirmation: no question about the runs');
        assert.match((ownPick.asked[1] as PageConfirmRequest).text, /^q1: default "Opus \(direct\)", 2 runs reset \(default, planning\)$/);
        assert.deepEqual(r1?.quests.map((q) => q.quest), ['q1']);
        // All open windows, runs reset.
        const open = port({ questDefault: 'direct', open: ['q2'], answers: { q2: { ok: true, runsReset: ['default'] } } });
        const r2 = await alignProfileDefaults(picker(['open-windows', 'reset']).p, open.p);
        assert.deepEqual(open.calls, ['default q1=direct', 'window runs', 'ask q2=direct reset']);
        assert.deepEqual(r2?.quests.map((q) => [q.quest, q.via]), [['q1', 'this window'], ['q2', 'its window']]);
        // All quests, runs left; q2's window does not answer.
        const all = port({ questDefault: 'direct', open: ['q2'], all: ['q1', 'q2', 'q3'] });
        const allPick = picker(['all-quests', 'leave']);
        const r3 = await alignProfileDefaults(allPick.p, all.p);
        assert.deepEqual(all.calls, ['default q1=direct', 'ask q2=direct', 'default q3=direct'], 'no run reset anywhere');
        assert.deepEqual(r3?.notAnswered, ['q2']);
        assert.equal((allPick.asked[2] as PageConfirmRequest).text, 'q1: default "Opus (direct)", runs left as they are\nq2: default "Opus (direct)", runs left as they are\nq3: default "Opus (direct)", runs left as they are');
        assert.equal((allPick.asked[2] as PageConfirmRequest).title, 'Change the profile defaults of 3 quests?');
    });

    test('PS-4: the quest default button', async () => {
        const x = port({ questDefault: 'sdk' });
        const pick = picker(['direct']);
        assert.equal(await pickQuestDefaultProfile(pick.p, x.p), 'direct');
        const rows = (pick.asked[0] as PagePickRequest<string>).items;
        assert.deepEqual(rows.map((r) => [r.label, r.description, r.active === true]), [
            ['None: the workspace default', 'the profile marked as default (sdk)', false],
            ['Opus (direct)', 'direct · direct API · no API key in this window', false],
            ['sdk', 'sdk · Agent SDK · the quest default now', true],
        ]);
        assert.deepEqual(x.calls, ['default q1=direct']);
        const esc = port({ questDefault: 'sdk' });
        assert.equal(await pickQuestDefaultProfile(picker([undefined]).p, esc.p), undefined);
        assert.equal(await pickQuestDefaultProfile(picker(['sdk']).p, esc.p), undefined, 'the same one: unchanged');
        assert.deepEqual(esc.calls, []);
        const none = port({ questDefault: 'sdk' });
        assert.equal(await pickQuestDefaultProfile(picker(['']).p, none.p), '');
        assert.deepEqual(none.calls, ['default q1=(none)']);
    });

    test('PS-5: the button\'s state and the summary', () => {
        const profiles = [{ id: 'a', name: 'A' }, { id: 'b', name: 'B', isDefault: true }];
        assert.deepEqual(questDefaultProfileState({ defaultProfileId: 'a', profiles }), { id: 'a', name: 'A', workspaceId: 'b', workspaceName: 'B' });
        assert.deepEqual(questDefaultProfileState({ defaultProfileId: 'gone', profiles }), { workspaceId: 'b', workspaceName: 'B' });
        const result = { ok: true, profile: { id: 'direct', name: 'Opus (direct)' }, quests: [{ quest: 'q1', via: 'this window' as const, runsReset: ['default', 'planning'], ok: true }, { quest: 'q3', via: 'files' as const, runsReset: [], ok: true }], notAnswered: ['q2'] };
        assert.deepEqual(profileSwitchLines(result), [
            'Quest q1 uses "Opus (direct)"; runs reset: default, planning.',
            'Quest q3 uses "Opus (direct)" (its files).',
            'No answer from the window of q2: it takes the change when it can.',
        ]);
        assert.equal(profileSwitchSummary({ ok: false, error: 'x', quests: [], notAnswered: [] }), 'Profile defaults: x');
    });
});
