/**
 * The revisioning mode resolver (collab_execution 06_cex1, utils/revisioningMode.ts).
 *
 *   REVMODE-1 every level: the release todo, the queued group, the queued todo, the quest, the default; the first that
 *             sets a mode wins
 *   REVMODE-2 unset levels are passed; values that are no mode (the old `featurebranch-*`) are skipped and reported,
 *             at a todo level and at the quest's
 *   REVMODE-3 a member's own mode is not applied inside its queued group, applied when it is queued alone
 *   REVMODE-4 the release: a release run names it, else the release todo up the chain; the branch `release/<version>`
 *             in a release-branch mode; outside every release `missingRelease`, never in `main`
 *   REVMODE-5 the process's declared modes against the unit's (`processModeMismatch`)
 *   REVMODE-6 the chain up from a unit through `partOf`: nearest first, other quests' groups, cycles passed
 *   REVMODE-7 the quest's effective mode and the predicates
 */

/* eslint-disable @typescript-eslint/naming-convention -- the todo schema's YAML keys */

import test, { describe } from 'node:test';
import assert from 'node:assert/strict';

import {
    DEFAULT_REVISIONING_MODE, describeSource, effectiveQuestMode, isReleaseBranchMode, isReleaseTodo, isRevisioningMode,
    modeChainOf, processModeMismatch, releaseOfTodo, resolveRevisioningMode, type ModeTodo,
} from '../revisioningMode';

const REL: ModeTodo = { id: 'rel', group_kind: 'release', release: 'app@1.2.0' };

describe('resolveRevisioningMode', () => {
    test('REVMODE-1: every level, the first that sets a mode wins', () => {
        const todo: ModeTodo = { id: 't1', revisioning_mode: 'releasebranch-free' };
        const group: ModeTodo = { id: 'g1', revisioning_mode: 'releasebranch-free' };
        const relStrict: ModeTodo = { ...REL, revisioning_mode: 'releasebranch-strict' };
        // The release todo above everything.
        assert.deepEqual(
            [resolveRevisioningMode({ kind: 'todo', todo, chain: [group, relStrict] }, 'main').mode, resolveRevisioningMode({ kind: 'todo', todo, chain: [group, relStrict] }, 'main').source],
            ['releasebranch-strict', 'release-todo'],
        );
        // The queued release todo itself.
        const ownRelease = resolveRevisioningMode({ kind: 'group', todo: relStrict, chain: [] }, 'main');
        assert.equal(ownRelease.source, 'release-todo');
        assert.equal(ownRelease.from, 'rel');
        // The queued group.
        const g = resolveRevisioningMode({ kind: 'group', todo: group, chain: [] }, 'main');
        assert.deepEqual([g.mode, g.source, g.from], ['releasebranch-free', 'group', 'g1']);
        // The queued todo.
        const t = resolveRevisioningMode({ kind: 'todo', todo: { id: 't1', revisioning_mode: 'main' }, chain: [] }, 'releasebranch-strict');
        assert.deepEqual([t.mode, t.source, t.from], ['main', 'todo', 't1']);
        // The quest's, then the default.
        assert.deepEqual(pick(resolveRevisioningMode({ kind: 'todo', todo: { id: 't1' } }, 'main')), ['main', 'quest']);
        assert.deepEqual(pick(resolveRevisioningMode({ kind: 'prompt' }, undefined)), [DEFAULT_REVISIONING_MODE, 'default']);
    });

    test('REVMODE-2: unset levels are passed, unknown values skipped and reported', () => {
        const r = resolveRevisioningMode({ kind: 'todo', todo: { id: 't1', revisioning_mode: 'featurebranch-strict' }, chain: [{ ...REL }] }, 'featurebranch-free');
        assert.deepEqual(pick(r), ['main', 'default']);
        assert.deepEqual(r.ignored, [
            { level: 'todo', id: 't1', value: 'featurebranch-strict' },
            { level: 'quest', value: 'featurebranch-free' },
        ]);
        // A release todo without a mode is passed; its release still counts.
        const passed = resolveRevisioningMode({ kind: 'todo', todo: { id: 't1' }, chain: [REL] }, 'releasebranch-free');
        assert.deepEqual(pick(passed), ['releasebranch-free', 'quest']);
        assert.equal(passed.branch, 'release/1.2.0');
        assert.equal(passed.ignored, undefined);
        // A blank value is unset.
        assert.deepEqual(pick(resolveRevisioningMode({ kind: 'todo', todo: { id: 't1', revisioning_mode: '  ' } }, '  ')), ['main', 'default']);
    });

    test('REVMODE-3: a member\'s own mode inside its unit and alone', () => {
        const member: ModeTodo = { id: 'm1', revisioning_mode: 'releasebranch-free' };
        const group: ModeTodo = { id: 'g1' };
        // Queued as the group: the group's level and the quest's decide; the member is not the unit.
        assert.deepEqual(pick(resolveRevisioningMode({ kind: 'group', todo: group, chain: [] }, 'main')), ['main', 'quest']);
        // A group seen in a member's chain never sets the mode at the group level (only the queued unit does).
        assert.deepEqual(pick(resolveRevisioningMode({ kind: 'todo', todo: { id: 'm2' }, chain: [{ id: 'g1', revisioning_mode: 'releasebranch-free' }] }, 'main')), ['main', 'quest']);
        // Queued alone: its own value.
        assert.deepEqual(pick(resolveRevisioningMode({ kind: 'todo', todo: member, chain: [group] }, 'main')), ['releasebranch-free', 'todo']);
    });

    test('REVMODE-4: the release, its branch, a missing release', () => {
        const fromRun = resolveRevisioningMode({ kind: 'todo', todo: { id: 't1' } }, 'releasebranch-strict', 'rel-app-2_0_1');
        assert.deepEqual(fromRun.release, { version: '2.0.1', product: 'app', from: 'release-run', name: 'rel-app-2_0_1' });
        assert.equal(fromRun.branch, 'release/2.0.1');
        assert.equal(fromRun.missingRelease, undefined);
        // The release run wins over the release todo.
        assert.equal(resolveRevisioningMode({ kind: 'todo', todo: { id: 't1' }, chain: [REL] }, 'releasebranch-strict', 'rel-app-2_0_1').release?.version, '2.0.1');
        const fromTodo = resolveRevisioningMode({ kind: 'todo', todo: { id: 't1' }, chain: [{ id: 'g1' }, REL] }, 'releasebranch-free', 'r1');
        assert.deepEqual(fromTodo.release, { version: '1.2.0', product: 'app', from: 'release-todo', name: 'rel' });
        assert.equal(fromTodo.branch, 'release/1.2.0');
        // Outside every release in a release-branch mode.
        const missing = resolveRevisioningMode({ kind: 'todo', todo: { id: 't1' } }, 'releasebranch-strict', 'r1');
        assert.equal(missing.branch, undefined);
        assert.match(missing.missingRelease ?? '', /releasebranch-strict \(the quest's\) works on a release branch, but the todo t1 belongs to no release/);
        assert.match(resolveRevisioningMode({ kind: 'prompt' }, 'releasebranch-free').missingRelease ?? '', /the queued prompt belongs to no release/);
        // In main: no branch and nothing missing, the release still reported.
        const main = resolveRevisioningMode({ kind: 'todo', todo: { id: 't1' }, chain: [REL] }, 'main');
        assert.equal(main.branch, undefined);
        assert.equal(main.missingRelease, undefined);
        assert.equal(main.release?.version, '1.2.0');
        assert.equal(resolveRevisioningMode({ kind: 'todo', todo: { id: 't1' } }, 'main').missingRelease, undefined);
    });
});

describe('the helpers', () => {
    test('REVMODE-5: processModeMismatch', () => {
        const unit = { mode: 'main' as const, source: 'group' as const, from: 'g1' };
        assert.equal(processModeMismatch('p', [], unit), undefined);
        assert.equal(processModeMismatch('p', ['main', 'releasebranch-free'], unit), undefined);
        assert.equal(processModeMismatch('p', ['releasebranch-strict'], unit), 'the process p works in the revisioning mode releasebranch-strict, but the unit\'s mode is main (from the group g1)');
        assert.match(processModeMismatch('p', ['releasebranch-strict', 'releasebranch-free'], { mode: 'main', source: 'default' }) ?? '', /modes releasebranch-strict, releasebranch-free, but the unit's mode is main \(the default\)$/);
    });

    test('REVMODE-6: modeChainOf', () => {
        const todos: Record<string, ModeTodo & { partOf: string[] }> = {
            'q1/t1': { id: 't1', partOf: ['g1', 'q2/rel'] },
            'q1/g1': { id: 'g1', revisioning_mode: 'main', partOf: ['g2'] },
            'q1/g2': { id: 'g2', partOf: ['g1'] },
            'q2/rel': { ...REL, partOf: [] },
        };
        const lookup = (quest: string, id: string) => todos[`${quest}/${id}`];
        const r = modeChainOf({ quest: 'q1', id: 't1' }, lookup);
        assert.deepEqual(r.todo, { id: 't1' });
        assert.deepEqual(r.chain.map((t) => t.id), ['g1', 'rel', 'g2']);
        assert.deepEqual(r.chain[1], REL);
        assert.deepEqual(modeChainOf({ quest: 'q1', id: 'gone' }, lookup), { chain: [] });
        // A group that is a member of itself through another: each once.
        assert.deepEqual(modeChainOf({ quest: 'q1', id: 'g1' }, lookup).chain.map((t) => t.id), ['g2']);
    });

    test('REVMODE-7: the quest\'s mode and the predicates', () => {
        assert.equal(effectiveQuestMode(undefined), 'main');
        assert.equal(effectiveQuestMode(' releasebranch-free '), 'releasebranch-free');
        assert.equal(effectiveQuestMode('featurebranch-strict'), 'main');
        assert.equal(isRevisioningMode('main'), true);
        assert.equal(isRevisioningMode('featurebranch-free'), false);
        assert.equal(isReleaseBranchMode('releasebranch-strict'), true);
        assert.equal(isReleaseBranchMode('main'), false);
        assert.equal(isReleaseTodo({ group_kind: 'release_phase' }), true);
        assert.equal(isReleaseTodo({ group_kind: 'group' }), false);
        assert.deepEqual(releaseOfTodo({ id: 'r', release: '3.0.0' }), { version: '3.0.0', from: 'release-todo', name: 'r' });
        assert.equal(releaseOfTodo({ id: 'r', release: 'app@next' }), undefined);
        assert.equal(describeSource({ source: 'release-todo', from: 'rel' }), 'from the release todo rel');
    });
});

function pick(r: { mode: string; source: string }): [string, string] {
    return [r.mode, r.source];
}
