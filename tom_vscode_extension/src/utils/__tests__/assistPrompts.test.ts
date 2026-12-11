/**
 * The Assist prompts (ccparity_i_assist-3): one template category, the
 * template each use runs chosen on the Status Page (src/utils/assistPrompts.ts).
 *
 *   AP-1 each use resolves its chosen template; without a choice (or with one that is gone) its default template;
 *        without that the built-in text
 *   AP-2 filling: the use's placeholders once (a value is never expanded again), a missing value empty, another
 *        use's placeholder left as written
 *   AP-3 the five defaults are seeded by id, once, an edited one kept, the choices untouched
 *   AP-4 the out-of-budget prompt is the template's: the built-in default is the text the code built (stopped
 *        profile, model, session, time, message, live trail, original prompt); a chosen template replaces it;
 *        the queue passes the config's section
 *   AP-5 the three prompts that write a note (Explain in detail, Explain a decision, Grill me at a decision) ask
 *        for every file as a Markdown link relative to the note, which the MD Browser follows; a default still
 *        holding the text without that rule is brought to the current one
 *   AP-6 Finish review round tells one document from several: one is shown itself, its current version in
 *        front; several get the review document ${reviewFile}; a default still holding the earlier text is
 *        brought to the current one
 *   AP-8 Finish review round and Gate decision tell the user the run waits (tomAi_notifyUser: the run, the step,
 *        the document) before they show the document and wait; a default still holding the earlier text is brought
 *        to the current one
 *   AP-7 Promote memory: the prompt names the quest, its memory folder and this host's candidates file; it reads every
 *        host's candidates, presents them as a list (tomAi_askInMdBrowser / tomAi_askUser), asks which to promote into
 *        which curated file, writes them with the memory tools and removes them from the candidates files; the chat
 *        panel queues it with the panel's target, staged or pending as the subpanel's queue mode says
 */

import test, { describe } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

import {
    ASSIST_PROMPT_INFO, ASSIST_PROMPT_USES, buildAssistPrompt, ensureDefaultAssistPrompts, fillAssistPrompt, resolveAssistPrompt,
    type AssistPromptsSection,
} from '../assistPrompts';
import { outOfBudgetPrompt, type OutOfBudgetMark } from '../outOfBudget';
import { hostSlugOf } from '../hostSlug';

const ROOT = join(__dirname, '..', '..', '..');

describe('Assist prompts', () => {
    test('AP-1: each use resolves its chosen template', () => {
        assert.deepEqual([...ASSIST_PROMPT_USES], ['grillMe', 'explainInDetail', 'explainDecision', 'grillMeDecision', 'finishReviewRound', 'gateDecision', 'gateDecisionAgent', 'gateJudge', 'decisionJudge', 'subprocessJudge', 'askDeputy', 'outOfBudget', 'backgroundWork', 'promoteMemory']);
        assert.deepEqual(ASSIST_PROMPT_USES.map((u) => ASSIST_PROMPT_INFO[u].label),
            ['Grill me', 'Explain in detail', 'Explain a decision', 'Grill me at a decision', 'Finish review round', 'Gate decision', 'Gate result (agent-decided gate)', 'Judge the gate', 'Deputy: decide a process decision', 'Deputy: choose a suggested subprocess', 'Deputy: answer an agent\'s ask', 'Out of budget', 'Background work reminder', 'Promote memory']);
        const config: { assistPrompts?: AssistPromptsSection } = {};
        ensureDefaultAssistPrompts(config);
        const section = config.assistPrompts!;
        for (const use of ASSIST_PROMPT_USES) {
            // No choice: the use's default template.
            const d = resolveAssistPrompt(section, use);
            assert.deepEqual([d.id, d.source, d.template], [ASSIST_PROMPT_INFO[use].defaultId, 'default', ASSIST_PROMPT_INFO[use].defaultBody], use);
            // A chosen template.
            section.templates!.push({ id: `${use}-mine`, name: `Mine for ${use}`, template: `my ${use}` });
            (section.selected ??= {})[use] = `${use}-mine`;
        }
        for (const use of ASSIST_PROMPT_USES) {
            const r = resolveAssistPrompt(section, use);
            assert.deepEqual([r.id, r.name, r.template, r.source], [`${use}-mine`, `Mine for ${use}`, `my ${use}`, 'selected'], use);
        }
        // A choice whose template is gone: the default again; no templates at all: the built-in text.
        assert.equal(resolveAssistPrompt({ selected: { grillMe: 'gone' }, templates: section.templates }, 'grillMe').source, 'default');
        const builtIn = resolveAssistPrompt(undefined, 'explainDecision');
        assert.deepEqual([builtIn.id, builtIn.source, builtIn.template], ['explain-decision', 'builtIn', ASSIST_PROMPT_INFO.explainDecision.defaultBody]);
    });

    test('AP-2: filling the placeholders', () => {
        const body = 'Q ${questionId} in ${file}: ${questionBlock} | ${noteFile} | ${quest}';
        assert.equal(
            fillAssistPrompt('grillMe', body, { questionId: 'CC-1', file: 'a.md', questionBlock: 'has ${questionId} inside' }),
            'Q CC-1 in a.md: has ${questionId} inside | ${noteFile} | ${quest}',
            'once; another use\'s placeholder and the prompt\'s own stay');
        assert.equal(fillAssistPrompt('grillMe', '[${file}]', {}), '[]', 'a missing value is empty');
        assert.equal(buildAssistPrompt({ selected: { finishReviewRound: 'x' }, templates: [{ id: 'x', name: 'X', template: 'Finish ${step} of ${process}' }] },
            'finishReviewRound', { step: 's2', process: 'tom_specs' }), 'Finish s2 of tom_specs');
        // Every default uses only its own placeholders.
        for (const use of ASSIST_PROMPT_USES) {
            const used = [...ASSIST_PROMPT_INFO[use].defaultBody.matchAll(/\$\{(\w+)\}/g)].map((m) => m[1]);
            assert.ok(used.length > 0, use);
            for (const p of used) { assert.ok(p in ASSIST_PROMPT_INFO[use].placeholders, `${use}: \${${p}} is declared`); }
        }
    });

    test('AP-3: seeding the defaults', () => {
        const config: { assistPrompts?: AssistPromptsSection } = { assistPrompts: { selected: { grillMe: 'mine' }, templates: [{ id: 'grill-me', name: 'Grill me', template: 'edited' }] } };
        assert.equal(ensureDefaultAssistPrompts(config), true);
        assert.deepEqual(config.assistPrompts!.templates!.map((t) => t.id), ['grill-me', 'explain-in-detail', 'explain-decision', 'grill-me-decision', 'finish-review-round', 'gate-decision', 'gate-decision-agent', 'gate-judge', 'decision-judge', 'subprocess-judge', 'ask-deputy', 'out-of-budget', 'background-work-reminder', 'promote-memory']);
        assert.equal(config.assistPrompts!.templates![0].template, 'edited', 'an existing one is kept');
        assert.deepEqual(config.assistPrompts!.selected, { grillMe: 'mine' }, 'the choices stay');
        assert.equal(ensureDefaultAssistPrompts(config), false, 'once');
        const seeded = src('src', 'extension.ts');
        assert.match(seeded, /if \(ensureDefaultAssistPrompts\(stcConfig\)\)/, 'seeded at activation');
    });

    test('AP-5: notes link their files', () => {
        for (const use of ['explainInDetail', 'explainDecision', 'grillMeDecision'] as const) {
            const body = ASSIST_PROMPT_INFO[use].defaultBody;
            assert.match(body, /Name every file as a Markdown link relative to the note/, use);
            // The text before the rule, as a workspace seeded it: seeding replaces it. Back then the decision
            // prompts' note had only Back to the decision, not the decision's own choices.
            const before = body.replace(/\n {3}Name every file as a Markdown link[^\n]*/, '')
                .replace('its bar carries the decision\'s own choices — a click takes that choice — and **Back to the decision**, which reopens', 'its button **Back to the decision** reopens')
                .replace(' When my click took a choice (`decisionTaken` in the answer), the extension made it — end your answer.', '');
            assert.notEqual(before, body);
            const config: { assistPrompts?: AssistPromptsSection } = {
                assistPrompts: { templates: [{ id: ASSIST_PROMPT_INFO[use].defaultId, name: 'x', template: before }] },
            };
            ensureDefaultAssistPrompts(config);
            const seeded = config.assistPrompts!.templates!.find((t) => t.id === ASSIST_PROMPT_INFO[use].defaultId)!;
            assert.equal(seeded.template, body, `${use}: an unedited earlier default is replaced`);
        }
    });

    test('AP-6: a review of several documents gets a review document', () => {
        const info = ASSIST_PROMPT_INFO.finishReviewRound;
        assert.ok('reviewFile' in info.placeholders);
        const filled = buildAssistPrompt(undefined, 'finishReviewRound', {
            process: 'p', step: 's', resultsFile: 'the document this step produced', reviewFile: 'review_a_b_repetition_2_20261112_090507.md',
        });
        assert.match(filled, /One document: make sure its current version is open and in front/);
        assert.match(filled, /Several documents: write the review document `review_a_b_repetition_2_20261112_090507\.md`/);
        assert.match(filled, /older copies/);
        // The text before it, as a workspace seeded it: seeding replaces it.
        const before = [
            '**Finish review round** — put the results in front of the user for the review, ${step} of process ${process}.',
            '',
            '1. Show ${resultsFile} with tomAi_askInMdBrowser: `finishReviewRound: true`, the title `Review: ${step}`; Keep this file is the user\'s to decide. If the call is refused (no review follows), open the document with tomAi_openInMdBrowser instead and say so.',
            '2. Wait for the answer. On `finish` the extension has confirmed the review, closed that panel and moved the process on — the next step\'s prompt is queued, or the decision is open: report its `summary` in one line and end your answer. Do not move the process or queue anything yourself.',
            '3. On anything else (the panel closed, a timeout) report it and end without moving the process.',
        ].join('\n');
        const config: { assistPrompts?: AssistPromptsSection } = {
            assistPrompts: { templates: [{ id: info.defaultId, name: 'x', template: before }] },
        };
        ensureDefaultAssistPrompts(config);
        assert.equal(config.assistPrompts!.templates!.find((t) => t.id === info.defaultId)!.template, info.defaultBody);
    });

    test('AP-8: a review and a gate tell the user the run waits', () => {
        for (const use of ['finishReviewRound', 'gateDecision'] as const) {
            const info = ASSIST_PROMPT_INFO[use];
            assert.ok('run' in info.placeholders, use);
            const filled = buildAssistPrompt(undefined, use, {
                process: 'tom_specs', run: 'r2', step: 'Phase 3 / 03 / 01 Answer the Questions', resultsFile: 'the document', reviewFile: 'review.md',
            });
            const notify = filled.indexOf('tomAi_notifyUser');
            assert.ok(notify > 0, `${use}: notifies`);
            assert.match(filled, /the title `Waiting for you: Phase 3 \/ 03 \/ 01 Answer the Questions`/);
            assert.match(filled, /the run `r2` of process tom_specs/);
            assert.ok(notify < filled.indexOf('with tomAi_askInMdBrowser'), `${use}: before the document is shown and waited on`);
            // The text before the notification, as a workspace seeded it: seeding replaces it.
            const before = info.defaultBody
                .replace(/\n2\. Tell the user the run waits for them[^\n]*/, '')
                .replace('\n3. ', '\n2. ').replace('\n4. ', '\n3. ').replace('\n5. ', '\n4. ');
            assert.notEqual(before, info.defaultBody);
            const config: { assistPrompts?: AssistPromptsSection } = {
                assistPrompts: { templates: [{ id: info.defaultId, name: 'x', template: before }] },
            };
            ensureDefaultAssistPrompts(config);
            assert.equal(config.assistPrompts!.templates!.find((t) => t.id === info.defaultId)!.template, info.defaultBody, `${use}: upgraded`);
        }
        // The process prompts fill the run (processActionService).
        const service = src('src', 'services', 'processActionService.ts');
        assert.equal((service.match(/run: store\.currentRun,\s*step: positionText\(/g) ?? []).length, 2, 'the two Assist prompt fills: Finish review round and Gate decision');
    });

    test('AP-4: the out-of-budget prompt is the template\'s', () => {
        const mark: OutOfBudgetMark = {
            profileId: 'opus-direct', profileName: 'Opus — Direct', model: 'claude-opus-5-5', session: 'p2',
            message: 'Your credit balance is too low.', at: '2026-11-07T10:00:00.000Z',
        };
        const opts = { quest: 'q', toProfileName: 'Opus — SDK', runsInSession: 'default', originalPrompt: 'Do todo x' };
        const builtIn = outOfBudgetPrompt(mark, opts);
        assert.equal(builtIn, [
            '**Out of budget — continuing on profile "Opus — SDK".**',
            '',
            'The prompt below was running on profile "Opus — Direct" (opus-direct, model claude-opus-5-5) in session "p2" and stopped at 2026-11-07T10:00:00.000Z: Your credit balance is too low.',
            'It is sent again on profile "Opus — SDK". It runs in session "default": session "p2" keeps its conversation where profile "Opus — SDK" cannot continue it.',
            '',
            'What the stopped run had already done is in that session\'s live trail, `_ai/quests/q/history/' + hostSlugOf() + '/sessions/p2/live-trail.md`; changes it made and did not commit are in the working trees (`git status`). Read them first and continue the work from where it stopped — do not start it over.',
            '',
            '---',
            '',
            'Do todo x',
        ].join('\n'));
        assert.equal(outOfBudgetPrompt(mark, opts, { templates: [] }), builtIn, 'no template: the built-in text');
        const chosen: AssistPromptsSection = {
            selected: { outOfBudget: 'short' },
            templates: [{ id: 'short', name: 'Short', template: '${stoppedProfile}/${stoppedModel}/${stoppedSession}/${stoppedAt}/${budgetMessage}/${liveTrail} → ${toProfile}\n${originalPrompt}' }],
        };
        assert.equal(outOfBudgetPrompt(mark, opts, chosen),
            'Opus — Direct/claude-opus-5-5/p2/2026-11-07T10:00:00.000Z/Your credit balance is too low./`_ai/quests/q/history/' + hostSlugOf() + '/sessions/p2/live-trail.md` → Opus — SDK\nDo todo x');
        assert.match(outOfBudgetPrompt({ ...mark, model: undefined }, opts), /\(opus-direct, model unknown\)/);
        assert.match(src('src', 'managers', 'promptQueueManager.ts'), /originalPrompt: resolveResendText\(last, item\.expandedText\),\n {8}\}, config\?\.assistPrompts\);/);
    });
});

describe('Promote memory', () => {
    test('AP-7: the prompt and how the panel queues it', () => {
        const text = buildAssistPrompt(undefined, 'promoteMemory', { quest: 'q1', memoryFolder: '_ai/quests/q1/memory/', ownCandidatesFile: 'candidates.mbp.md' });
        assert.match(text, /quest q1/);
        assert.match(text, /`_ai\/quests\/q1\/memory\/`/);
        assert.match(text, /this host's is `candidates\.mbp\.md`, the other hosts' are the other `candidates\.<host>\.md` files/);
        const steps = ['tomAi_readMemory', 'tomAi_askInMdBrowser', 'tomAi_askUser', 'which to promote and into which curated file', 'tomAi_saveMemory', 'Remove the promoted and the dropped entries from the candidates files'];
        const at = steps.map((s) => text.indexOf(s));
        assert.ok(at.every((i, k) => i >= 0 && (k === 0 || i > at[k - 1])), text);
        assert.doesNotMatch(text, /\$\{(quest|memoryFolder|ownCandidatesFile)\}/, 'every placeholder filled');
        assert.deepEqual(Object.keys(ASSIST_PROMPT_INFO.promoteMemory.placeholders), ['quest', 'memoryFolder', 'ownCandidatesFile']);

        const panel = src('src', 'handlers', 'chatPanel-handler.ts');
        const promote = panel.slice(panel.indexOf("case 'promoteMemory':"), panel.indexOf('break;', panel.indexOf("case 'promoteMemory':")));
        assert.match(promote, /this\._handleAddToQueue\(this\._promoteMemoryPrompt\(\), '', undefined, \{/);
        assert.match(promote, /usePanelTarget: true/, 'the panel\'s run and session');
        assert.match(promote, /staged: message\.initialStatus === 'staged'/, 'the subpanel\'s queue mode');
        assert.match(panel, /buildAssistPrompt\(loadSendToChatConfig\(\)\?\.assistPrompts, 'promoteMemory', \{[\s\S]{0,200}ownCandidatesFile: TwoTierMemoryService\.instance\.candidatesFile\(\)/);
    });
});

function src(...p: string[]): string {
    return readFileSync(join(ROOT, ...p), 'utf-8');
}
