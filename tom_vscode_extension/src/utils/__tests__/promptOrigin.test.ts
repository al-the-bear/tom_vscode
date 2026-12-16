/* eslint-disable @typescript-eslint/naming-convention -- the chat variables' names and the todo schema's keys */
/**
 * Where a prompt came from and the process it runs through (collab_execution 09_cex9; utils/promptOrigin.ts), pure.
 *
 *   PO-1 the origin as the ten `prompt-origin-*` chat variables, per button: Send now (fresh, based on the panel's
 *        session, no place), Send when reached (next), Save to Queue (end), Queue on top (top), Queue next (next)
 *   PO-2 the origin and the item process written to the queue file and read back; malformed ones read as nothing
 *   PO-3 what an item filed: the todos whose filed_by.item names it — the candidates with their candidates group, the
 *        groups, the release todo their release phase todo belongs to; the line naming them
 *   PO-4 the now path prompt: a single-prompt process's step; none for several steps or sub-steps
 */

import test, { describe } from 'node:test';
import assert from 'node:assert/strict';

import {
    itemProcessFiled, itemProcessLine, parseItemProcess, parsePromptOrigin, PROMPT_ORIGIN_VARIABLES, promptOriginToYaml,
    promptOriginVariables, singleStepPrompt, type PromptOrigin,
} from '../promptOrigin';
import { promptInputBlock } from '../processItem';

describe('prompt origin and item process', () => {
    test('PO-1: the chat variables per button', () => {
        const panel = { run: 'r1', profile: 'sdk', template: 't1', role: 'software_engineer', guidelines: { commit: 'per-group' } };
        const now: PromptOrigin = { ...panel, session: 'chat~fresh-1@r1', baseSession: 'chat@r1', fresh: true, mode: 'now' };
        const vars = promptOriginVariables(now);
        assert.deepEqual(Object.keys(vars), [...PROMPT_ORIGIN_VARIABLES]);
        assert.deepEqual(vars, {
            'prompt-origin-run': 'r1', 'prompt-origin-session': 'chat~fresh-1@r1', 'prompt-origin-base-session': 'chat@r1',
            'prompt-origin-fresh': 'true', 'prompt-origin-profile': 'sdk', 'prompt-origin-template': 't1', 'prompt-origin-role': 'software_engineer',
            'prompt-origin-guidelines': '{"commit":"per-group"}', 'prompt-origin-mode': 'now', 'prompt-origin-place': '',
        });
        const places: Array<[string, PromptOrigin]> = [
            ['Send when reached', { ...panel, session: 'chat@r1', mode: 'when-reached', place: 'next' }],
            ['Save to Queue', { run: 'default', mode: 'when-reached', place: 'end' }],
            ['Queue on top', { ...panel, mode: 'when-reached', place: 'top' }],
            ['Queue next', { ...panel, mode: 'when-reached', place: 'next' }],
        ];
        for (const [button, o] of places) {
            const v = promptOriginVariables(o);
            assert.equal(v['prompt-origin-mode'], 'when-reached', button);
            assert.equal(v['prompt-origin-place'], o.place, button);
            assert.equal(v['prompt-origin-fresh'], 'false', button);
        }
        assert.equal(promptOriginVariables({ run: 'default', mode: 'when-reached', place: 'end' })['prompt-origin-session'], '', 'the default run: nothing of the panel');
    });

    test('PO-2: the queue file', () => {
        const o: PromptOrigin = { run: 'r1', session: 's@r1', baseSession: 'b@r1', fresh: true, profile: 'p', template: 't', role: 'r', guidelines: { a: 'x' }, mode: 'now', place: 'top' };
        assert.deepEqual(parsePromptOrigin(promptOriginToYaml(o)), o);
        assert.equal(parsePromptOrigin({ run: 'r1' }), undefined, 'a mode is required');
        assert.equal(parsePromptOrigin({ mode: 'now' }), undefined, 'a run is required');
        assert.equal(parsePromptOrigin('x'), undefined);
        assert.deepEqual(parseItemProcess({ process: 'prompt_qa', mode: 'now' }), { process: 'prompt_qa', mode: 'now' });
        assert.deepEqual(parseItemProcess({ process: 'prompt_qa' }), { process: 'prompt_qa', mode: 'when-reached' });
        assert.equal(parseItemProcess({}), undefined);
    });

    test('PO-3: what an item filed', () => {
        const todos = [
            { id: 'cand', status: 'group', group_kind: 'candidates', comprised_of: ['c1', 'c2', 'old'] },
            { id: 'c1', status: 'not-started', filed_by: { item: 'i1' } },
            { id: 'c2', status: 'not-started', filed_by: { item: 'i1' } },
            { id: 'old', status: 'not-started', filed_by: { item: 'i0' } },
            { id: 'rel', status: 'group', group_kind: 'release', comprised_of: ['ph1'] },
            { id: 'ph1', status: 'group', group_kind: 'release_phase', comprised_of: ['g1'] },
            { id: 'g1', status: 'group', comprised_of: ['t1'], filed_by: { item: 'i2' } },
            { id: 't1', status: 'not-started', filed_by: { item: 'i2' } },
            { id: 'g2', status: 'group', comprised_of: [], filed_by: { item: 'i2' } },
        ];
        assert.deepEqual(itemProcessFiled('i1', todos), { candidates: ['c1', 'c2'], candidatesGroup: 'cand', groups: [] });
        assert.deepEqual(itemProcessFiled('i2', todos), { candidates: [], groups: ['g1', 'g2'], releaseTodo: 'rel' });
        assert.deepEqual(itemProcessFiled('i9', todos), { candidates: [], groups: [] });
        assert.equal(itemProcessLine({ process: 'prompt_qa', mode: 'now' }, itemProcessFiled('i1', todos)), 'process prompt_qa (now) · candidates c1, c2 in cand');
        assert.equal(itemProcessLine({ process: 'prompt_qa', mode: 'when-reached' }, itemProcessFiled('i2', todos)), 'process prompt_qa (when reached) · groups g1, g2 · release todo rel');
        assert.equal(itemProcessLine({ process: 'prompt_qa', mode: 'when-reached' }), 'process prompt_qa (when reached)', 'nothing filed yet');
    });

    test('PO-4: the now path prompt', () => {
        const one = { id: 'prompt_qa', phases: [{ steps: [{ prompt: 'Split the prompt.' }] }] };
        assert.equal(singleStepPrompt(one), 'Split the prompt.');
        assert.equal(promptInputBlock('Fix the parser', 'Split the prompt.'), 'The prompt to work on:\n\nFix the parser\n\n---\n\nSplit the prompt.', 'what the queue\'s process item sends too');
        assert.equal(singleStepPrompt({ id: 'x', phases: [{ steps: [{ prompt: 'a' }, { prompt: 'b' }] }] }), undefined, 'two steps: when reached');
        assert.equal(singleStepPrompt({ id: 'x', phases: [{ steps: [{ prompt: 'a' }] }, { steps: [{ prompt: 'b' }] }] }), undefined);
        assert.equal(singleStepPrompt({ id: 'x', phases: [{ steps: [{ prompt: 'a', substeps: [{}] }] }] }), undefined);
        assert.equal(singleStepPrompt(undefined), undefined);
    });
});
