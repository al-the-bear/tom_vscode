/**
 * A finished subprocess's outputs as the level below keeps them (utils/processStack.ts endNestedLevel). Pure.
 *
 *   PSO-1 `subOutputs` and the run record's `outputs` are separate objects: one object in two places is written as a
 *         YAML anchor and alias, which the todo file did not read back (07_cex4 found it with a subprocess handing an
 *         output back inside a queued process)
 */

import test, { describe } from 'node:test';
import assert from 'node:assert/strict';
import * as YAML from 'yaml';

import { endNestedLevel, pushNestedLevel } from '../processStack';
import { EMPTY_PROCESS_STATE, selectProcess, type ProcessDefinition } from '../processDefinition';

const PARENT: ProcessDefinition = { id: 'parent', phases: [{ id: 'a', steps: [{ id: 'sug', prompt: 'Suggest.' }, { id: 'next', prompt: 'Next.' }] }] };
const DEEP = { id: 'deep', outputs: [{ name: 'finding', kind: 'document', value: 'deep/finding.md' }], phases: [{ id: 'a', steps: [{ id: 'look', prompt: 'Look.' }] }] } as unknown as ProcessDefinition;

describe('subprocess outputs', () => {
    test('PSO-1: handed back as separate objects', () => {
        const levels = pushNestedLevel([{ ...EMPTY_PROCESS_STATE, ...selectProcess(PARENT) }], DEEP, 'subprocess', 'go-on', new Date('2026-12-11T10:00:00Z'));
        const ended = endNestedLevel([levels[0], { ...levels[1], completed: true }], new Map([['parent', PARENT], ['deep', DEEP]]), 'finished', new Date('2026-12-11T10:05:00Z'));
        assert.ok(!('error' in ended));
        if ('error' in ended) { return; }
        const after = ended.parentAfter;
        const run = after.nestedRuns?.[after.nestedRuns.length - 1];
        assert.deepEqual(after.subOutputs?.deep, { finding: 'deep/finding.md' });
        assert.deepEqual(run?.outputs, { finding: 'deep/finding.md' });
        assert.notEqual(after.subOutputs?.deep, run?.outputs, 'not one object in two places');
        const text = YAML.stringify(after);
        assert.doesNotMatch(text, /[*]a\d|\s&a\d/, 'no anchor or alias in the written YAML');
        assert.deepEqual((YAML.parse(text) as { nestedRuns: Array<{ outputs: unknown }> }).nestedRuns.at(-1)?.outputs, { finding: 'deep/finding.md' });
    });
});
