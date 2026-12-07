/**
 * The target picker flow of the ANTHROPIC/LLM chat subpanel (utils/chatTargetFlow.ts).
 *
 *   CTF-1 which messages ask, and which steps: Send, Send reusable prompt, Save to Queue / on top / next all three;
 *         the control item the run only; anything else none
 *   CTF-2 step 1: the last choice first (session and role, or the run for the control item), then the runs, the
 *         panel's run marked
 *   CTF-3 step 2: the run's default role first (naming it when the run has one), then the roles, the current marked
 *   CTF-4 the titles name the action and the step
 */

import test, { describe } from 'node:test';
import assert from 'node:assert/strict';

import { CHAT_TARGET_FLOWS, LAST_CHOICE, chatTargetActionName, chatTargetRoleOptions, chatTargetRoleText, chatTargetRunOptions, chatTargetStepTitle } from '../chatTargetFlow.js';

describe('chat target flow', () => {
    test('CTF-1: which messages ask', () => {
        assert.deepEqual(CHAT_TARGET_FLOWS, { sendAnthropic: 'full', sendReusablePrompt: 'full', addToQueue: 'full', addControlItem: 'run' });
        assert.equal(CHAT_TARGET_FLOWS.cancel, undefined);
    });

    test('CTF-2: step 1', () => {
        const runs = [{ run: 'default', label: 'default (PROCESS view)' }, { run: 'collab', label: 'collab — ideas' }];
        const full = chatTargetRunOptions({ session: 'idea@collab', run: 'collab', role: 'idea_author' }, runs, 'full');
        assert.deepEqual(full.map((o) => [o.label, o.value]), [['$(history) Last choice', LAST_CHOICE], ['default (PROCESS view)', 'default'], ['$(check) collab — ideas', 'collab']]);
        assert.equal(full[0].description, 'idea@collab · role idea_author');
        const runOnly = chatTargetRunOptions({ session: 'idea@collab', run: 'collab', role: '' }, runs, 'run');
        assert.equal(runOnly[0].description, 'run collab', 'the control item: the run only');
        assert.equal(chatTargetRoleText('', 'reviewer'), 'run default role (reviewer)');
        assert.equal(chatTargetRoleText(''), 'run default role');
    });

    test('CTF-3: step 2', () => {
        const opts = chatTargetRoleOptions(['reviewer', 'writer'], 'writer', 'reviewer');
        assert.deepEqual(opts.map((o) => [o.label, o.value]), [['Run default role', ''], ['reviewer', 'reviewer'], ['$(check) writer', 'writer']]);
        assert.equal(opts[0].description, 'reviewer');
        assert.equal(chatTargetRoleOptions([], '')[0].label, '$(check) Run default role');
    });

    test('CTF-4: titles', () => {
        assert.equal(chatTargetStepTitle('Send', 1), 'Send — 1. the last choice or a run');
        assert.equal(chatTargetStepTitle('Queue next', 3, 'collab'), 'Queue next — 3. the session in run collab');
        assert.deepEqual(
            [{ type: 'sendAnthropic' }, { type: 'sendReusablePrompt' }, { type: 'addControlItem' }, { type: 'addToQueue' }, { type: 'addToQueue', top: true }, { type: 'addToQueue', next: true }].map(chatTargetActionName),
            ['Send', 'Send reusable prompt', 'Add control item', 'Save to Queue', 'Queue on top', 'Queue next'],
        );
    });
});
