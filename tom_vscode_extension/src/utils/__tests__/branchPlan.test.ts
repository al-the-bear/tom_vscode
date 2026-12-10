/**
 * The branch a queued unit works on (collab_execution 06_cex3, utils/branchPlan.ts) and the run setting
 * `branches-auto-merge` (utils/runQueueSettings.ts).
 *
 *   BRPL-1 a release-branch mode with a release: the release branch, not ending with the unit; main or no release: none
 *   BRPL-2 a unit-branch planner is asked first and ends with its unit; unregistered, the release branch again
 *   BRPL-3 the automatic merge: a process's override, else the run's setting, else on; a merge step only for a branch
 *          that ends with its unit
 *   BRPL-4 the merge todo (tags, role, the branch named) and the merge item's text
 *   BRPL-5 the persisted branch work read back
 *   BRPL-6 the run setting read, written and left out of Make default and the start values
 */

/* eslint-disable @typescript-eslint/naming-convention -- the settings file's keys */

import test, { describe } from 'node:test';
import assert from 'node:assert/strict';

import {
    effectiveAutoMerge, isMergeTodoOf, mergeItemText, mergeTodoRecord, needsMergeStep, parseBranchWork, planBranch, planBranchName,
    registerUnitBranchPlanner, unitKey, type PlannedUnit,
} from '../branchPlan';
import type { ResolvedRevisioningMode } from '../revisioningMode';
import { BUILTIN_RUN_QUEUE_SETTINGS, DEFAULT_SETTING_FIELDS, applyRunQueueKeys, readRunQueueSettings, runQueueSettingsToKeys } from '../runQueueSettings';

const unit: PlannedUnit = { kind: 'group', quest: 'q1', id: 'g1' };
const inRelease: ResolvedRevisioningMode = { mode: 'releasebranch-strict', source: 'quest', release: { version: '1.2.0', product: 'app', from: 'release-todo', name: 'rel' }, branch: 'release/1.2.0' };

describe('branch plans', () => {
    test('BRPL-1: the release branch', () => {
        assert.deepEqual(planBranch(unit, inRelease), { kind: 'release', id: '1.2.0', release: 'app@1.2.0', endsWithUnit: false });
        assert.equal(planBranch(unit, { mode: 'main', source: 'default', release: inRelease.release }), undefined);
        assert.equal(planBranch(unit, { mode: 'releasebranch-free', source: 'quest', missingRelease: 'none' }), undefined);
        assert.equal(planBranchName({ kind: 'release', id: '1.2.0' }), 'release/1.2.0');
    });

    test('BRPL-2: a unit-branch planner first', () => {
        const off = registerUnitBranchPlanner((u) => (u.id?.startsWith('fx') ? { kind: 'fixture', id: u.id, endsWithUnit: true, repositories: ['app'] } : undefined));
        try {
            assert.deepEqual(planBranch({ kind: 'todo', quest: 'q1', id: 'fx1' }, inRelease), { kind: 'fixture', id: 'fx1', endsWithUnit: true, repositories: ['app'] });
            assert.equal(planBranch(unit, inRelease)?.kind, 'release', 'a unit it has no plan for: the release branch');
        } finally { off(); }
        assert.equal(planBranch({ kind: 'todo', quest: 'q1', id: 'fx1' }, inRelease)?.kind, 'release');
    });

    test('BRPL-3: the automatic merge', () => {
        assert.equal(effectiveAutoMerge(undefined, undefined), true);
        assert.equal(effectiveAutoMerge(undefined, false), false);
        assert.equal(effectiveAutoMerge(true, false), true, 'the process override wins');
        assert.equal(effectiveAutoMerge(false, true), false);
        assert.equal(effectiveAutoMerge('no', false), false, 'an override that is no boolean is none');
        const unitBranch = { kind: 'fixture', id: 'fx1', endsWithUnit: true };
        assert.equal(needsMergeStep(unitBranch, true), true);
        assert.equal(needsMergeStep(unitBranch, false), false);
        assert.equal(needsMergeStep({ kind: 'release', id: '1.2.0', endsWithUnit: false }, true), false, 'a release branch is merged at the release step');
        assert.equal(needsMergeStep(undefined, true), false);
    });

    test('BRPL-4: the merge todo and the merge item', () => {
        const plan = { kind: 'fixture', id: 'fxg', endsWithUnit: true };
        const t = mergeTodoRecord(plan, 'fxg', { app: '/r/app@fixture-fxg' }, 'merge_aljv-fxg');
        assert.deepEqual([t.id, t.title, t.status, t.role, t.tags], ['merge_aljv-fxg', 'Merge fixture/fxg of the group fxg', 'not-started', 'release_engineer', ['merge', 'merge-branch:fixture/fxg']]);
        assert.match(String(t.description), /tomAi_mergeBranch \{repository: "app", branch: "fixture\/fxg"\}/);
        assert.match(String(t.description), /DONE WHEN every repository's branch is merged/);
        assert.equal(isMergeTodoOf(t as { tags: string[] }, 'fixture/fxg'), true);
        assert.equal(isMergeTodoOf(t as { tags: string[] }, 'fixture/other'), false);
        assert.equal(isMergeTodoOf({ tags: ['merge'] }, 'fixture/fxg'), false);
        assert.match(mergeItemText({ kind: 'fixture', id: 'fx2', endsWithUnit: true }, 'fx2', { app: '/w' }), /^The todo `fx2` has ended on its branch\.[\s\S]*tomAi_removeBranch/);
    });

    test('BRPL-5: the branch work read back', () => {
        assert.deepEqual(parseBranchWork({ preparedFor: 'todo:t1', plan: { kind: 'release', id: '1.2.0', release: 'app@1.2.0', endsWithUnit: false }, worktrees: { app: '/w', bad: 3 }, mergeItem: 'm1' }),
            { preparedFor: 'todo:t1', plan: { kind: 'release', id: '1.2.0', release: 'app@1.2.0', endsWithUnit: false }, worktrees: { app: '/w' }, mergeItem: 'm1' });
        assert.equal(parseBranchWork({ worktrees: {} }), undefined);
        assert.equal(parseBranchWork('x'), undefined);
        assert.deepEqual([unitKey({ kind: 'prompt', quest: 'q' }), unitKey(unit)], ['prompt', 'group:g1']);
    });

    test('BRPL-6: the run setting', () => {
        const off = applyRunQueueKeys(BUILTIN_RUN_QUEUE_SETTINGS, { 'branches-auto-merge': false });
        assert.equal(off.branchesAutoMerge, false);
        assert.equal(runQueueSettingsToKeys(off)['branches-auto-merge'], false);
        assert.equal(runQueueSettingsToKeys(BUILTIN_RUN_QUEUE_SETTINGS)['branches-auto-merge'], '', 'unset written as empty');
        assert.equal(applyRunQueueKeys(off, { 'branches-auto-merge': '' }).branchesAutoMerge, undefined);
        assert.equal(applyRunQueueKeys(BUILTIN_RUN_QUEUE_SETTINGS, { 'branches-auto-merge': 'no' }).branchesAutoMerge, undefined, 'no boolean: ignored');
        assert.equal(DEFAULT_SETTING_FIELDS.includes('branchesAutoMerge'), false, 'the run\'s own, not copied by Make default');
        const stored = readRunQueueSettings({ 'branches-auto-merge': false, runs: { r1: { 'branches-auto-merge': false } } });
        assert.equal(stored.start.branchesAutoMerge, undefined, 'no workspace level');
        assert.equal(stored.runs.get('r1')?.branchesAutoMerge, false);
    });
});
