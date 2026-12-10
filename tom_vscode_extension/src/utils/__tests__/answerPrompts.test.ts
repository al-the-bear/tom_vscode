/**
 * The prompts the Q&A page queues from an answer of tomAi_answerUser (src/utils/answerPrompts.ts) and their templates
 * in the template store (src/utils/userMessageTemplateSeeds.ts).
 *
 *   AP-1 the question blocks of an answer: options, recommendation, the answer the agent filled in — a night
 *        decision's `**Answer (night mode, agent):**` and a plain `**Answer:**` — with its option letter; an open block
 *   AP-2 `${choices}`: per block its id, the pick (changed from the agent's, or kept), the user's words; no blocks
 *   AP-3 the templates filled: Send prompt with the answer, the choices, the words, the title, run and todo; Give me
 *        more details names `replaces` with the answer's id; other placeholders stay for the engine, a `${…}` written
 *        in the answer or the words is escaped; the store's edited body wins over the built-in one
 *   AP-4 the picks a webview posts are checked (a single letter, words; anything else dropped)
 *   AP-5 the seeding adds both templates once, an edited one is left alone
 */

import { describe, test } from 'node:test';
import assert from 'node:assert/strict';

import {
    ANSWER_MORE_DETAILS_TEMPLATE_ID, ANSWER_TOOL_TEMPLATE_BODY, ANSWER_TOOL_TEMPLATE_ID, answerLetter, answerPromptText, answerQuestionBlocks,
    choicesText, normalisePicks, type AnswerPromptSource,
} from '../answerPrompts.js';
import { ensureSeededUserMessageTemplates, type SeedableConfig } from '../userMessageTemplateSeeds.js';

const NIGHT = [
    'Two decisions tonight.',
    '',
    '> **❓ ND-akya-1 — cache key:** Which key does the cache use?',
    '> - (a) the file path, simple but breaks on renames',
    '> - **(b)** the content hash, survives renames',
    '> *Recommendation:* (b) — renames are common',
    '> **Answer (night mode, agent):** (b) — took the hash; commit 1234abcd',
    '',
    '> **❓ ND-akßx-2 — retries:** How often to retry?',
    '> - (a) never',
    '> - (b) three times',
    '> **Answer:** (a) no retries for now',
    '',
    '> **❓ Q-3 — naming:** Which name?',
    '> - (a) foo',
    '> - (b) bar',
    '> **Answer:**',
].join('\n');

const SOURCE: AnswerPromptSource = { id: 'ans-1', title: 'Night decision: cache', answer: NIGHT, quest: 'q1', run: 'chg1', todo: 'abc1_akya-cache' };

describe('answer prompts', () => {
    test('ANPR-1: the question blocks of an answer', () => {
        const blocks = answerQuestionBlocks(NIGHT);
        assert.deepEqual(blocks.map((b) => [b.id, b.topic, b.letter, b.answeredBy, b.recommended]), [
            ['ND-akya-1', 'cache key', 'b', 'night mode, agent', 'b'],
            ['ND-akßx-2', 'retries', 'a', '', null],
            ['Q-3', 'naming', null, '', null],
        ]);
        assert.equal(blocks[0].answer, '(b) — took the hash; commit 1234abcd');
        assert.deepEqual(blocks[0].options.map((o) => [o.letter, o.bold]), [['a', false], ['b', true]]);
        assert.equal(blocks[0].text, 'Which key does the cache use?');
        assert.equal(blocks[2].answer, '', 'an open block');
        assert.deepEqual(answerQuestionBlocks('Just an answer, no blocks.'), []);
        assert.equal(answerLetter('**(c)** because'), 'c');
        assert.equal(answerLetter('b) fine'), 'b');
        assert.equal(answerLetter('Because of x'), null);
    });

    test('ANPR-2: the choices text', () => {
        const blocks = answerQuestionBlocks(NIGHT);
        assert.equal(
            choicesText(blocks, { 'ND-akya-1': { letter: 'a', text: 'renames\nare rare here' }, 'Q-3': { letter: 'B' }, 'ND-akßx-2': { letter: 'a' } }),
            [
                '- ND-akya-1 (cache key): (a) — changed from your (b); my words: renames are rare here',
                '- ND-akßx-2 (retries): (a) — kept, as you answered',
                '- Q-3 (naming): (b) — changed',
            ].join('\n'),
        );
        assert.equal(choicesText(blocks, {}), [
            '- ND-akya-1 (cache key): (b) — kept, as you answered',
            '- ND-akßx-2 (retries): (a) — kept, as you answered',
            '- Q-3 (naming): no option picked',
        ].join('\n'));
        assert.equal(choicesText([], {}), '(the answer has no question blocks)');
    });

    test('ANPR-3: the templates filled', () => {
        const send = answerPromptText('send', SOURCE, { 'ND-akya-1': { letter: 'a' } }, '  Also check ${quest} paths.  ');
        assert.match(send, /^My response to your answer "Night decision: cache" \(run chg1, todo abc1_akya-cache\)\./);
        assert.match(send, /## My choices\n\n- ND-akya-1 \(cache key\): \(a\) — changed from your \(b\)\n- ND-akßx-2/);
        assert.match(send, /## My words\n\nAlso check \$\$\{quest\} paths\.\n/, 'the user\'s ${…} reaches the agent as written');
        assert.ok(send.includes('> **Answer (night mode, agent):** (b) — took the hash'), 'the answer is in it');
        assert.match(send, /undo what you did for yours/);
        const details = answerPromptText('details', { ...SOURCE, todo: undefined }, {}, '');
        assert.match(details, /^Give me more details on your answer "Night decision: cache" \(run chg1, todo \(none\)\)\./);
        assert.match(details, /## My words\n\n\(nothing more\)/);
        assert.match(details, /`tomAi_answerUser` with `replaces: "ans-1"`/);
        assert.match(details, /each option in full/);
        // The store's body wins; its other placeholders are left for the engine.
        const custom = answerPromptText('send', SOURCE, {}, 'go', 'For ${quest}: ${answerTitle} / ${choices} / ${userText} / $${run} / ${run}');
        assert.equal(custom, 'For ${quest}: Night decision: cache / - ND-akya-1 (cache key): (b) — kept, as you answered\n- ND-akßx-2 (retries): (a) — kept, as you answered\n- Q-3 (naming): no option picked / go / $${run} / chg1');
        assert.equal(answerPromptText('send', SOURCE, {}, '', '  '), answerPromptText('send', SOURCE, {}, '', ANSWER_TOOL_TEMPLATE_BODY), 'an empty body: the built-in one');
    });

    test('ANPR-4: the posted picks are checked', () => {
        assert.deepEqual(normalisePicks({ A: { letter: 'B', text: 'x' }, B: { letter: 'bb' }, C: { text: '  ' }, D: 'x', E: { letter: 'c' } }), { A: { letter: 'b', text: 'x' }, E: { letter: 'c' } });
        assert.deepEqual(normalisePicks(null), {});
        assert.deepEqual(normalisePicks([1]), {});
    });

    test('ANPR-5: the seeding adds both templates once', () => {
        const config: SeedableConfig = { anthropic: { userMessageTemplates: [] } };
        const changes = ensureSeededUserMessageTemplates(config, 'body');
        assert.ok(changes.includes('added "Answer: send my choices"'));
        assert.ok(changes.includes('added "Answer: give me more details"'));
        const ids = config.anthropic!.userMessageTemplates!.map((t) => t.id);
        assert.ok(ids.includes(ANSWER_TOOL_TEMPLATE_ID) && ids.includes(ANSWER_MORE_DETAILS_TEMPLATE_ID));
        const sendEntry = config.anthropic!.userMessageTemplates!.find((t) => t.id === ANSWER_TOOL_TEMPLATE_ID)!;
        sendEntry.template = 'my own ${answerText}';
        assert.deepEqual(ensureSeededUserMessageTemplates(config, 'body'), [], 'nothing again; an edited one stays');
        assert.equal(sendEntry.template, 'my own ${answerText}');
    });
});
