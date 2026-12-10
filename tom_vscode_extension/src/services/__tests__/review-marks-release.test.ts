/**
 * Release change marks (release_cycles 05a_rcy1, src/services/review-marks.ts): a change mark carrying the
 * change-item token `{#…}` (SOM §11.9.3) records what a release changed; the MD Browser never decides it.
 *
 *   RELMARK-1 deciding or commenting one is refused with the reason, the text unchanged
 *   RELMARK-2 accept all / reject all and one member's changes leave it; the review proposals beside it are decided
 */

import test, { describe } from 'node:test';
import assert from 'node:assert/strict';

import { commentMark, decideAllChanges, decideAuthorChanges, decideMark } from '../review-marks.js';

const RELEASE = '{++ new ++}{@alice}{#CHI-ITEM-3,CHI-ITEM-7}';
const TEXT = `A ${RELEASE} rule and a {++ proposed ++}{@alice} word.`;

describe('release change marks', () => {
    test('RELMARK-1: one is never decided or commented', () => {
        for (const decision of ['accept', 'reject'] as const) {
            const r = decideMark(TEXT, { markup: RELEASE, occurrence: 0, decision });
            assert.equal(r.ok, false);
            assert.match((r as { reason: string }).reason, /release change mark/);
        }
        const c = commentMark(TEXT, { markup: RELEASE, occurrence: 0, op: 'comment', comment: 'why?' });
        assert.equal(c.ok, false);
        assert.match((c as { reason: string }).reason, /release change mark/);
        const proposal = decideMark(TEXT, { markup: '{++ proposed ++}{@alice}', occurrence: 0, decision: 'accept' });
        assert.deepEqual(proposal, { ok: true, text: `A ${RELEASE} rule and a proposed word.` }, 'the proposal beside it is decided');
    });

    test('RELMARK-2: decide all and one member\'s changes leave it', () => {
        assert.deepEqual(decideAllChanges(TEXT, 'accept'), { text: `A ${RELEASE} rule and a proposed word.`, decided: 1 });
        assert.deepEqual(decideAllChanges(TEXT, 'reject'), { text: `A ${RELEASE} rule and a word.`, decided: 1 });
        assert.deepEqual(decideAllChanges(`Only ${RELEASE} here.`, 'accept'), { text: `Only ${RELEASE} here.`, decided: 0 });
        assert.deepEqual(decideAuthorChanges(TEXT, 'alice', 'accept'), { text: `A ${RELEASE} rule and a proposed word.`, decided: 1 });
    });
});
