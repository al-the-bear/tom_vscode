/**
 * An ask's prompts and Give me more details (src/utils/askPrompts.ts) and their answer in the shared answer path
 * of the ask views (src/tools/ask-user-tool.ts panelAnswer).
 *
 *   AK-1 `prompts` checked: a list of {label, text}, the text required, the label defaulting to its first line, at
 *        most 8; tomAi_askUser refuses a bad list before asking and hands the prompts and the session to the ask
 *   AK-2 a prompt button: answers as Submit / Send answers does, queues the prompt for the ask (run, session, item)
 *        and the answer says it runs after the turn; a prompt that cannot be queued is reported, the ask still answered
 *   AK-3 Give me more details: the template `ask-more-details` (the store's body, else the built-in one) filled with
 *        the title, the numbered questions and the user's words (the Send answers composition when choices were
 *        picked); `${…}` the user typed stays as typed; other messages as before (submit, answers, choice)
 */

import { describe, test } from 'node:test';
import assert from 'node:assert/strict';

import {
    ASK_MORE_DETAILS_TEMPLATE_BODY, MAX_ASK_PROMPTS, answerWithPrompt, askMoreDetailsAnswer, checkAskPrompts, type AskPrompt,
} from '../askPrompts.js';
import { askUserImpl, panelAnswer, type AskUserDeps } from '../../tools/ask-user-tool.js';
import { AskUserRegistry, type PendingAsk } from '../../services/askUserRegistry.js';
import { layoutChoices, type AskChoice } from '../askChoices.js';

const CHOICES: AskChoice[] = [{ id: 'y', label: 'Yes', kind: 'answer' }, { id: 'n', label: 'No', kind: 'answer' }];
const pendingAsk = (over: Partial<PendingAsk> = {}): PendingAsk => ({
    requestId: 'r1', questions: ['Ship it?', 'Which tag?'], title: 'Release', createdAt: 1, choices: [], layout: [], run: 'chg1',
    prompts: [{ label: 'Then publish', text: 'Publish the release.' }], session: 'work@chg1', queueItemId: 'item-1', ...over,
});

describe('ask prompts', () => {
    test('ASPR-1: prompts checked and handed to the ask', async () => {
        assert.deepEqual(checkAskPrompts(undefined), { ok: true, prompts: [] });
        assert.deepEqual(checkAskPrompts([{ text: 'Do it\nnow' }, { label: ' L ', text: 't' }]), { ok: true, prompts: [{ label: 'Do it', text: 'Do it\nnow' }, { label: 'L', text: 't' }] });
        assert.deepEqual(checkAskPrompts([{ label: 'x' }]), { ok: false, error: 'prompts[0]: `text` is required (the prompt to queue)' });
        assert.equal(checkAskPrompts('x').ok, false);
        assert.match((checkAskPrompts(Array.from({ length: MAX_ASK_PROMPTS + 1 }, () => ({ text: 't' }))) as { error: string }).error, /too many prompts \(9\)/);

        const registry = new AskUserRegistry({ genId: () => 'req-9', now: () => 5 });
        const box: { opened?: PendingAsk } = {};
        const openedAsk = (): PendingAsk | undefined => box.opened;
        const deps: AskUserDeps = {
            registry,
            loadConfig: () => ({ maxWaitMinutes: 0, fallbackPrompt: 'fb' } as never),
            onOpen: (p) => { box.opened = p; },
            onResolve: () => undefined,
            session: () => 'work@chg1',
        };
        assert.match(await askUserImpl(deps, { questions: ['Q?'], prompts: [{ label: 'nothing' }] }), /^askUser error: prompts\[0\]: `text` is required.*Nothing was asked\.$/);
        assert.equal(box.opened, undefined, 'nothing asked');
        const answer = askUserImpl(deps, { questions: ['Q?'], prompts: [{ label: 'Next', text: 'Do the next step' }] });
        assert.deepEqual(openedAsk()?.prompts, [{ label: 'Next', text: 'Do the next step' }]);
        assert.equal(openedAsk()?.session, 'work@chg1');
        registry.submit('req-9', 'ok', 'vscode');
        assert.equal(await answer, 'ok');
    });

    test('ASPR-2: a prompt button answers and queues', async () => {
        const queued: Array<[string, AskPrompt]> = [];
        const deps = { queuePrompt: async (p: PendingAsk, prompt: AskPrompt) => { queued.push([p.requestId, prompt]); return { ok: true as const }; } };
        const plain = await panelAnswer(deps, pendingAsk(), { type: 'submit', requestId: 'r1', text: 'Yes, v2.', promptIndex: 0 });
        assert.equal(plain, 'Yes, v2.\n\n(With this answer the user queued your prompt "Then publish": it runs after this turn, in this run and session. Do not do its work now.)');
        assert.deepEqual(queued, [['r1', { label: 'Then publish', text: 'Publish the release.' }]]);
        const withChoices = pendingAsk({ questions: ['Ship it? {{choice:y}} {{choice:n}}'], choices: CHOICES, layout: layoutChoices(['Ship it? {{choice:y}} {{choice:n}}'], CHOICES) });
        const composed = await panelAnswer(deps, withChoices, { type: 'answers', requestId: 'r1', answers: [{ choiceId: 'y', text: '' }], text: 'today', promptIndex: 0 });
        assert.match(composed!, /^The answers, numbered like the questions:\n1\. chose "Yes"/);
        assert.match(composed!, /queued your prompt "Then publish"/);
        assert.equal(queued.length, 2);
        // Without the index, or an unknown one: no prompt.
        assert.equal(await panelAnswer(deps, pendingAsk(), { type: 'submit', text: 'x' }), 'x');
        assert.equal(await panelAnswer(deps, pendingAsk(), { type: 'submit', text: 'x', promptIndex: 5 }), 'x');
        assert.equal(queued.length, 2);
        // A prompt that cannot be queued: said in the answer, the ask answered anyway.
        const failing = await panelAnswer({ queuePrompt: async () => { throw new Error('no queue'); } }, pendingAsk(), { type: 'submit', text: 'x', promptIndex: 0 });
        assert.equal(failing, answerWithPrompt('x', { label: 'Then publish', text: '' }, { ok: false, error: 'no queue' }));
        assert.match(failing!, /could not be queued: no queue/);
        assert.match((await panelAnswer({}, pendingAsk(), { type: 'submit', text: 'x', promptIndex: 0 }))!, /could not be queued: this view cannot queue prompts/);
    });

    test('ASPR-3: Give me more details', async () => {
        const built = await panelAnswer({}, pendingAsk(), { type: 'moreDetails', requestId: 'r1', text: 'What does ${quest} mean?' });
        assert.equal(built, askMoreDetailsAnswer(pendingAsk(), 'What does ${quest} mean?', ASK_MORE_DETAILS_TEMPLATE_BODY));
        assert.match(built!, /^I need more details before I can answer "Release"\./);
        assert.match(built!, /## Your questions\n\n1\. Ship it\?\n2\. Which tag\?\n/);
        assert.match(built!, /## My words\n\nWhat does \$\{quest\} mean\?\n/, 'as typed');
        assert.match(built!, /call `tomAi_askUser` again with the explained questions/);
        assert.match(askMoreDetailsAnswer({ questions: ['Q?'] }, ''), /answer "your questions"[\s\S]*## My words\n\n\(nothing more\)/);
        const store = await panelAnswer({ moreDetailsTemplate: () => 'Explain ${askTitle}: ${userText}' }, pendingAsk(), { type: 'moreDetails', text: 'pls' });
        assert.equal(store, 'Explain Release: pls', 'the store\'s body wins');
        const withChoices = pendingAsk({ questions: ['Ship it? {{choice:y}} {{choice:n}}'], choices: CHOICES, layout: layoutChoices(['Ship it? {{choice:y}} {{choice:n}}'], CHOICES) });
        const picked = await panelAnswer({ moreDetailsTemplate: () => '${userText}' }, withChoices, { type: 'moreDetails', answers: [{ choiceId: 'n', text: 'why?' }], text: '' });
        assert.match(picked!, /^The answers, numbered like the questions:\n1\. chose "No"/, 'the picks go with it as the user\'s words');
        // The other messages as before.
        assert.equal(await panelAnswer({}, pendingAsk(), { type: 'reveal' }), undefined);
        assert.equal(await panelAnswer({}, pendingAsk(), { type: 'choice', choiceId: 'zz' }), 'Unknown choice "zz".');
    });
});
