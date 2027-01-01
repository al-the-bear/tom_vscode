/**
 * A quest keeper request too large for the context (services/keeperOverLimit.ts, keepersize1).
 *
 *   KOL-1 the sizes in a refusal: the Agent SDK's form (request, limit, conversation) and the direct API's
 *   KOL-2 the budget check before sending: under and over the budget
 *   KOL-3 the Needs attention entry: the parts with their sizes (the rest as the model counted it), the three answers
 *   KOL-4 wiring: the queue checks the budget before a keeper item is sent and stops a refused one without a retry,
 *         with the entry; the questkeeper role type and the quest keeper's role configuration
 */

import test, { describe } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

import { KEEPER_PROMPT_TOKEN_BUDGET, OVER_LIMIT_ACTIONS, checkKeeperPrompt, overLimitAttention, parseRefusalSizes } from '../keeperOverLimit.js';

const SDK = 'Agent SDK failed: invalid_request — Prompt is too long · the request is ~1059021 tokens (limit 1000000) but this conversation is only ~414902 tokens — the rest is system prompt, tool definitions, and attachment content.';
const EXT = join(__dirname, '..', '..', '..');

describe('a quest keeper request too large for the context', () => {
    test('KOL-1: the sizes in a refusal', () => {
        assert.deepEqual(parseRefusalSizes(SDK), { requestTokens: 1059021, limitTokens: 1000000, conversationTokens: 414902 });
        assert.deepEqual(parseRefusalSizes('400 invalid_request_error: prompt is too long: 1055184 tokens > 1000000 maximum'), { requestTokens: 1055184, limitTokens: 1000000 });
        assert.deepEqual(parseRefusalSizes('Prompt is too long'), {});
        assert.deepEqual(parseRefusalSizes(undefined), {});
    });

    test('KOL-2: the budget check', () => {
        assert.equal(KEEPER_PROMPT_TOKEN_BUDGET, 100_000);
        assert.deepEqual(checkKeeperPrompt('x'.repeat(4000)), { promptTokens: 1000, budget: 100_000, over: false });
        const big = checkKeeperPrompt('x'.repeat(1_608_485));
        assert.equal(big.over, true, 'the webwork prompt of 2026-12-28 is over the budget');
        assert.equal(checkKeeperPrompt('x'.repeat(800), 100).over, true);
    });

    test('KOL-3: the Needs attention entry', () => {
        const e = overLimitAttention({ quest: 'webwork', itemId: 'b39566d9', keeperKind: 'what-changed', cause: 'refused', promptTokens: 402121, budget: 100_000, sizes: parseRefusalSizes(SDK) });
        assert.equal(e.title, 'Quest keeper of webwork: a request too large for the context');
        assert.match(e.text, /refused the quest keeper's what-changed item `b39566d9`/);
        assert.match(e.text, /It is not retried/);
        assert.match(e.text, /\| This prompt \(estimated\) \| ~402,121 \|/);
        assert.match(e.text, /\| The whole request \(as refused\) \| ~1,059,021 \|/);
        assert.match(e.text, /\| The model's limit \| ~1,000,000 \|/);
        assert.match(e.text, /\| The conversation \(as the model counted it\) \| ~414,902 \|/);
        assert.match(e.text, /\| The rest: system prompt, tool definitions, attachments \(as the model counted it\) \| ~644,119 \|/);
        assert.deepEqual(e.actions.map((a) => [a.id, a.label, a.kind]), [
            [OVER_LIMIT_ACTIONS.fresh, 'Start the quest keeper fresh', 'answer'],
            [OVER_LIMIT_ACTIONS.resend, 'Resend', 'answer'],
            [OVER_LIMIT_ACTIONS.leave, 'Leave it', 'answer'],
        ]);
        const b = overLimitAttention({ quest: 'q', itemId: 'i', keeperKind: 'heartbeat', cause: 'budget', promptTokens: 120_000, budget: 100_000 });
        assert.match(b.text, /was not sent: its prompt is over the quest keeper's budget/);
        assert.ok(!b.text.includes('whole request'), 'no refusal sizes before sending');
    });

    test('KOL-4: wiring', () => {
        const queue = readFileSync(join(EXT, 'src', 'managers', 'promptQueueManager.ts'), 'utf8');
        const send = queue.slice(queue.indexOf('private async sendItem(item: QueuedPrompt)'), queue.indexOf('if (isControlItem(item))', queue.indexOf('private async sendItem(item: QueuedPrompt)')));
        assert.match(send, /if \(item\.keeperKind\) \{\s*const check = checkKeeperPrompt\(item\.originalText \?\? ''\);\s*if \(check\.over\) \{\s*this\._stopKeeperOverLimit\(item, 'budget'/, 'the budget is checked before sending');
        const refused = queue.slice(queue.indexOf('if (isUnretryableRequestError(searchText))'), queue.indexOf('// Generic (non-rate-limit) failure'));
        assert.match(refused, /if \(item\.keeperKind && isPromptTooLong\(searchText\)\) \{\s*this\._stopKeeperOverLimit\(item, 'refused'/, 'a refused keeper item: the entry, no retry');
        assert.match(queue, /private _stopKeeperOverLimit[\s\S]{0,400}this\._failUnretried\(item, err, scope/);
        assert.match(queue, /live\.reportKeeperOverLimit\(/);
        const ai = join(EXT, '..', '..', '..', '_ai');
        assert.match(readFileSync(join(ai, 'roles', 'quest_keeper', 'role-config.yaml'), 'utf8'), /^roleType: questkeeper$/m);
        const type = readFileSync(join(ai, 'role-types', 'questkeeper', 'role-type.yaml'), 'utf8');
        assert.match(type, /mode: selected/);
        for (const tool of ['tomAi_archiveQuestTodos', 'tomAi_editFile', 'tomAi_listQueue', 'tomAi_gitWrite', 'tomAi_decideGate']) { assert.ok(type.includes(`- ${tool}\n`), tool); }
        for (const tool of ['tomAi_addQueueItem', 'tomAi_specSetContent', 'tomAi_startProcess']) { assert.ok(!type.includes(`- ${tool}\n`), `not ${tool}`); }
    });
});
