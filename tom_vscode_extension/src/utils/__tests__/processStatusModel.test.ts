/**
 * When the Process status editor regenerates the status matrix (src/utils/processStatusModel.ts, vscimpb202).
 *
 *   PS-1 a step or phase ending (the position moves: phase, step, sub-step, an iteration, finished) regenerates it
 *   PS-2 a step starting (its Proceed's items run) regenerates it; a step stopping without moving (failed, dropped)
 *        does not; nothing changing does not
 *   PS-3 the first look (the editor just opened), another run or another quest does not
 *   PS-4 a spec section: the TomSpecs processes, and any run naming its spec-root
 */

import test, { describe } from 'node:test';
import assert from 'node:assert/strict';

import { hasSpecSection, matrixRefreshDue, processStatusKey, type ProcessStatusPosition } from '../processStatusModel.js';

const at: ProcessStatusPosition = {
    quest: 'tom_uam', run: 'tom_specs', process: 'tom_specs', phase: 'phase3', phaseIteration: 1, step: '03-iteration', stepIteration: 2,
    substep: '', substepIteration: 1, completed: false, running: false,
};

describe('process status refresh', () => {
    test('PRSTMO-1: the position moves', () => {
        for (const change of [{ step: '04-final-consistency' }, { phase: 'phase4' }, { stepIteration: 3 }, { phaseIteration: 2 }, { substep: '01-a' }, { substepIteration: 2 }, { completed: true }]) {
            assert.equal(matrixRefreshDue(at, { ...at, ...change }), true, JSON.stringify(change));
        }
    });

    test('PRSTMO-2: a step starts', () => {
        assert.equal(matrixRefreshDue(at, { ...at, running: true }), true, 'Proceed: the step runs');
        assert.equal(matrixRefreshDue({ ...at, running: true }, { ...at, running: false }), false, 'stopped where it was');
        assert.equal(matrixRefreshDue({ ...at, running: true }, { ...at, running: true }), false);
        assert.equal(matrixRefreshDue(at, { ...at }), false, 'nothing changed');
        assert.equal(matrixRefreshDue({ ...at, running: true }, { ...at, step: '04-final-consistency', running: false }), true, 'the step ended and the position moved');
    });

    test('PRSTMO-3: first look, another run', () => {
        assert.equal(matrixRefreshDue(undefined, at), false);
        assert.equal(matrixRefreshDue(at, { ...at, run: 'another', step: 'x' }), false);
        assert.equal(matrixRefreshDue(at, { ...at, quest: 'q2', step: 'x' }), false);
        assert.notEqual(processStatusKey(at), processStatusKey({ ...at, running: true }));
    });

    test('PRSTMO-4: which runs have a spec section', () => {
        assert.equal(hasSpecSection('tom_specs', undefined), true);
        assert.equal(hasSpecSection('tom_specs_small_change', ''), true);
        assert.equal(hasSpecSection('idea_to_todos', undefined), false);
        assert.equal(hasSpecSection('idea_to_todos', 'tom_uam/tom_specs'), true);
        assert.equal(hasSpecSection('idea_to_todos', '  '), false);
    });
});
