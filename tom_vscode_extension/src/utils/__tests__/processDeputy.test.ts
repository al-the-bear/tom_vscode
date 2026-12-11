/**
 * Who decides for the user (collab_execution 07_cex4, utils/processDeputy.ts, utils/deputySetting.ts). Pure.
 *
 *   PDEP-1 the verdict: the user for a user step, `decidedBy: user`, a loop at its cap, a deputy that failed or handed
 *          back; else the deputy named (default the judge), at once or after `userFirst`
 *   PDEP-2 where the question goes: the judge in the asking lane; the coordinator — a release lane's release master, else
 *          the quest master; the quest keeper; a coordinator escalates to the user only
 *   PDEP-3 the question: its placeholders and built-in text per kind, the tool that answers it, the Assist prompt used
 *   PDEP-4 patience and the user's first chance
 *   DSET-1 the deputy setting at its levels: a process forcing the user, the run, the quest, the workspace, the default
 *   DSET-2 its scope (asks of queued processes only), its texts, its stored form and problems
 */

import test, { describe } from 'node:test';
import assert from 'node:assert/strict';

import {
    deputyAssistUse, deputyMover, deputyPatienceOf, deputyQuestionText, deputyQuestionValues, deputyTarget, DEPUTY_TOOLS, escalationOf,
    patienceOver, processDeputy, userFirstOver,
} from '../processDeputy';
import {
    answeredMark, askCoveredByDeputy, deputySettingProblem, deputySettingText, deputySettingToYaml, handOverNote, normalizeDeputySetting, resolveDeputySetting,
} from '../deputySetting';

describe('deputies', () => {
    test('PDEP-1: the verdict', () => {
        assert.deepEqual(processDeputy('user-step', undefined), { who: 'user', why: 'a user-action step is the user\'s' });
        assert.equal(processDeputy('gate', { decidedBy: 'user' }).who, 'user');
        assert.deepEqual(processDeputy('gate', undefined), { who: 'judge', userFirst: 0 }, 'agent by default, the judge at once');
        assert.deepEqual(processDeputy('decision', { deputy: 'coordinator', userFirst: 15 }), { who: 'coordinator', userFirst: 15 });
        assert.deepEqual(processDeputy('repeat', { deputy: 'questKeeper' }), { who: 'questKeeper', userFirst: 0 });
        assert.deepEqual(processDeputy('subprocess', undefined), { who: 'judge', userFirst: 0 });
        assert.equal(processDeputy('gate', undefined, { atCap: true }).who, 'user', 'the cap');
        assert.equal(processDeputy('gate', undefined, { deputyFailed: true }).who, 'user');
        assert.equal(processDeputy('gate', { deputy: 'coordinator' }, { handedBack: true }).who, 'user', 'handed back: no second deputy');
    });

    test('PDEP-2: where the question goes', () => {
        assert.deepEqual(deputyTarget('judge', { quest: 'q', run: 'r1' }), { deputy: 'judge', quest: 'q', run: 'r1', via: 'judge-item', role: 'quality_assurance' });
        assert.deepEqual(deputyTarget('coordinator', { quest: 'uam', run: 'rel-tom_uam-1_2_0' }), { deputy: 'coordinator', quest: 'uam', run: 'rel-tom_uam-1_2_0', via: 'event-item', role: 'release_master' }, 'a release lane: its release master');
        assert.deepEqual(deputyTarget('coordinator', { quest: 'uam', run: 'r1' }), { deputy: 'coordinator', quest: 'uam', run: 'quest-master', via: 'message-item', role: 'quest_master' }, 'else the quest master');
        assert.deepEqual(deputyTarget('questKeeper', { quest: 'uam', run: 'r1' }).run, 'quest-keeper');
        assert.equal(escalationOf(deputyTarget('coordinator', { quest: 'uam', run: 'r1' })), 'user', 'never another quest\'s run');
        assert.deepEqual([deputyMover('judge'), deputyMover('coordinator'), deputyMover('questKeeper')], ['judge', 'coordinator', 'questKeeper']);
    });

    test('PDEP-3: the question', () => {
        const q = { kind: 'repeat' as const, deputy: 'judge' as const, item: 'p1', process: 'proc', todo: 't1', position: 'a › s2', choices: ['Repeat the step s2', 'Go on to s3'], lastAnswer: 'all green', iteration: 1, cap: 2 };
        const v = deputyQuestionValues(q);
        assert.deepEqual([v.deputy, v.tool, v.iteration, v.choices], ['the judge', 'tomAi_decideGate', 'iteration 1 of at most 2', '- Repeat the step s2\n- Go on to s3']);
        assert.match(deputyQuestionText(q), /\*\*the judge decides for the user\*\* — whether to repeat the level or go on of the process proc on t1 \(item p1\) at a › s2, iteration 1 of at most 2/);
        const sub = deputyQuestionText({ kind: 'subprocess', deputy: 'coordinator', item: 'p1', suggestions: [{ process: 'deep', reason: 'needs a closer look', followUp: 'go-on' }] });
        assert.match(sub, /- deep \(follow-up go-on\): needs a closer look/);
        assert.match(sub, /tomAi_chooseSubprocess/);
        const ask = deputyQuestionText({ kind: 'ask', deputy: 'questKeeper', item: 'i9', ask: { id: 'a1', kind: 'question', title: 'Which?', text: '1. Which one?' } });
        assert.match(ask, /the quest keeper answers for the user\*\* — the question a1 \(question\) of queue item i9: Which\?/);
        assert.deepEqual([DEPUTY_TOOLS.gate, DEPUTY_TOOLS.subprocess, DEPUTY_TOOLS.ask], ['tomAi_decideGate', 'tomAi_chooseSubprocess', 'tomAi_answerForUser']);
        assert.deepEqual([deputyAssistUse('gate'), deputyAssistUse('repeat'), deputyAssistUse('subprocess'), deputyAssistUse('ask')], ['decisionJudge', 'decisionJudge', 'subprocessJudge', 'askDeputy']);
    });

    test('PDEP-4: patience and the first chance', () => {
        assert.deepEqual([deputyPatienceOf(undefined), deputyPatienceOf(5), deputyPatienceOf(0), deputyPatienceOf('x')], [30, 5, 30, 30]);
        assert.equal(patienceOver(0, 29 * 60_000, 30), false);
        assert.equal(patienceOver(0, 30 * 60_000, 30), true);
        assert.equal(userFirstOver(1000, 999), false);
        assert.equal(userFirstOver(1000, 1000), true);
    });

    test('DSET-1: the setting at its levels', () => {
        assert.deepEqual(resolveDeputySetting({}), { who: 'user', afterMinutes: 0, source: 'default' }, 'wait for me by default');
        assert.deepEqual(resolveDeputySetting({ workspace: { who: 'judge', afterMinutes: 15 } }), { who: 'judge', afterMinutes: 15, source: 'workspace' });
        assert.deepEqual(resolveDeputySetting({ quest: { who: 'coordinator', afterMinutes: 5 }, workspace: { who: 'judge', afterMinutes: 15 } }), { who: 'coordinator', afterMinutes: 5, source: 'quest' });
        assert.deepEqual(resolveDeputySetting({ run: { who: 'user' }, quest: { who: 'coordinator' } }), { who: 'user', afterMinutes: 0, source: 'run' }, 'the run waits for you though the quest names a deputy');
        assert.deepEqual(resolveDeputySetting({ process: 'user', run: { who: 'judge', afterMinutes: 1 } }), { who: 'user', afterMinutes: 0, source: 'process' }, 'a process forces the user');
        assert.deepEqual(resolveDeputySetting({ run: { who: 'nobody' }, quest: { who: 'questKeeper', afterMinutes: 7 } }), { who: 'questKeeper', afterMinutes: 0, source: 'quest' }, 'an unknown level passes, an unknown minute is 0');
    });

    test('DSET-2: scope, texts, form', () => {
        assert.equal(askCoveredByDeputy({ process: { id: 'p' } }), true, 'a process item');
        assert.equal(askCoveredByDeputy({ processChild: { item: 'p' } }), true, 'an item its step queued');
        assert.equal(askCoveredByDeputy({ processItem: true }), true);
        assert.equal(askCoveredByDeputy({}), false, 'a plain item');
        assert.equal(askCoveredByDeputy(undefined), false, 'the chat panel');
        assert.equal(deputySettingText({ who: 'user', afterMinutes: 0 }), 'wait for me');
        assert.equal(deputySettingText({ who: 'judge', afterMinutes: 15 }), 'the judge after 15 min');
        assert.equal(handOverNote('judge', 15), 'answered by the judge in 15 min unless you answer');
        assert.equal(handOverNote('questKeeper', 0), 'answered by the quest keeper at once unless you answer');
        assert.equal(answeredMark('coordinator'), 'answered for the user by the coordinator');
        assert.deepEqual(normalizeDeputySetting('judge'), { who: 'judge' });
        assert.deepEqual(deputySettingToYaml({ who: 'judge', afterMinutes: 3 }), { who: 'judge', afterMinutes: 3 });
        assert.deepEqual(deputySettingToYaml({ who: 'user', afterMinutes: 3 }), { who: 'user' });
        assert.equal(deputySettingProblem({ who: 'judge', afterMinutes: 4 }), 'afterMinutes is one of 0, 1, 3, 5, 15, 30, 60, 120');
        assert.equal(deputySettingProblem({ who: 'boss' }), 'who is one of user, judge, coordinator, questKeeper');
        assert.equal(deputySettingProblem(undefined), undefined);
    });
});
