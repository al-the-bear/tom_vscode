/**
 * The RELEASE PLANNING board model (release_cycles 08a_rcy3; utils/releasePlanningBoard.ts).
 *
 *   RPB-1 the columns: the open releases in version order (a released one left out), the emergency marked, the
 *         categories each kind takes, planned or in work; the product picker only for several products
 *   RPB-2 the candidates tree: stage groups (by their title), deferred features, accepted issues, requests, own todos;
 *         a card's source, requester, needed-by, age, blocked mark and proposed category
 *   RPB-3 a release's cards: a change-set member with its CI id and confirmed category, a proposal card, an item of
 *         the PRM without a member
 *   RPB-4 the level marks: level, ciNoTodo, ciTwoTodos, ciStateMismatch, ciTodoNotInSet
 *   RPB-5 the moves: a take (accepted, the kind's categories, a C feature not blocked), back to the candidates (asking
 *         from specified on), between releases, a left item, a proposal only in its column
 */

import test, { describe } from 'node:test';
import assert from 'node:assert/strict';

import { allowedMove, buildPlanningBoard, levelMarks, CANDIDATES_COLUMN, type BoardInput, type ReleaseColumn } from '../releasePlanningBoard';

function input(): BoardInput {
    return {
        quest: 'uam', product: 'tom_uam', products: ['tom_uam'], today: '2026-12-15',
        tools: { startRelease: false, syncSpecTodos: true },
        candidates: [
            { member: 'uam/stg', record: 'uam/stg', holder: 'uam/cand', holderKind: 'candidates', title: 'Stage 2', status: 'group' },
            { member: 'uam/feat1', record: 'uam/feat1', holder: 'uam/stg', holderKind: 'stage', title: 'Feature one', status: 'not-started', flow: 'accepted', category: 'C', created: '2026-12-05' },
            { member: 'uam/feat2', record: 'uam/feat2', holder: 'uam/stg', holderKind: 'stage', title: 'Feature two', status: 'not-started', flow: 'accepted', category: 'C', blockedBy: ['core/k2'] },
            { member: 'uam/def1', record: 'uam/def1', holder: 'uam/def', holderKind: 'deferred', title: 'Deferred one', status: 'not-started', flow: 'accepted', category: 'C' },
            { member: 'uam/k1', record: 'core/k1', holder: 'uam/cand', holderKind: 'candidates', title: 'Export API', status: 'not-started', flow: 'proposed', category: 'A',
                variables: { requesterQuest: 'core', requesterRelease: 'tom_core@2.0.0', neededByRelease: 'tom_core@2.0.0', neededByContract: 'phase4' } },
            { member: 'uam/iss', record: 'uam/iss', holder: 'uam/cand', holderKind: 'candidates', title: 'A crash', status: 'not-started', flow: 'accepted', category: 'F', issue: true },
            { member: 'uam/own1', record: 'uam/own1', holder: 'uam/cand', holderKind: 'candidates', title: 'Own one', status: 'not-started', flow: 'accepted', category: 'B', due: '2027-01-10',
                variables: { category: 'B', proposedFor: 'tom_uam@1.3.0' } },
            { member: 'uam/own2', record: 'uam/own2', holder: 'uam/chs12', holderKind: 'change_set', release: 'tom_uam@1.2.0', title: 'Own two', status: 'in-progress', flow: 'accepted', category: 'B' },
            { member: 'uam/own3', record: 'uam/own3', holder: 'uam/chs13', holderKind: 'change_set', release: 'tom_uam@1.3.0', title: 'Own three', status: 'not-started', flow: 'accepted', category: 'D' },
        ],
        releases: [
            { release: 'tom_uam@1.3.0', version: '1.3.0', kind: 'minor', line: '1.x', status: 'planned', path: 'tom_uam/tom_specs/releases/1.3.0', items: [] },
            { release: 'tom_uam@1.1.0', version: '1.1.0', kind: 'minor', status: 'released', items: [] },
            { release: 'tom_uam@1.2.1', version: '1.2.1', kind: 'emergency', line: '1.x', status: 'inWork', items: [] },
            {
                release: 'tom_uam@1.2.0', version: '1.2.0', kind: 'minor', line: '1.x', status: 'inWork', path: 'tom_uam/tom_specs/releases/1.2.0', started: true,
                items: [
                    { id: 'CHI-ITEM-1', todo: 'uam/own2', status: 'specified', category: 'bInternal' },
                    { id: 'CHI-ITEM-2', todo: 'uam/gone', status: 'taken', category: 'dFix' },
                    { id: 'CHI-ITEM-3', todo: 'uam/x', status: 'proposed', category: 'aRequest' },
                ],
            },
        ],
        changeItemTodos: [
            { record: 'uam/own2', title: 'Own two', changeItem: 'tom_uam@1.2.0#CHI-ITEM-1' },
            { record: 'uam/x', title: 'X', changeItem: 'tom_uam@1.2.0#CHI-ITEM-3' },
        ],
    };
}

const col = (b: ReturnType<typeof buildPlanningBoard>, release: string): ReleaseColumn => b.columns.find((c) => c.release === release)!;

describe('RPB the RELEASE PLANNING board', () => {
    test('RPB-1: the columns', () => {
        const b = buildPlanningBoard(input());
        assert.deepEqual(b.columns.map((c) => [c.release, c.kind, c.planned, c.emergency]), [
            ['tom_uam@1.2.0', 'minor', false, false], ['tom_uam@1.2.1', 'emergency', false, true], ['tom_uam@1.3.0', 'minor', true, false],
        ]);
        assert.deepEqual(col(b, 'tom_uam@1.2.1').accepts, ['D', 'F']);
        assert.deepEqual(col(b, 'tom_uam@1.2.0').accepts, ['A', 'B', 'C', 'D', 'F']);
        assert.equal(col(b, 'tom_uam@1.2.0').started, true);
        assert.equal(b.showProductPicker, false);
        assert.equal(buildPlanningBoard({ ...input(), products: ['tom_uam', 'tom_uam_web'] }).showProductPicker, true);
        assert.deepEqual(b.tools, { startRelease: false, syncSpecTodos: true });
    });

    test('RPB-2: the candidates tree', () => {
        const b = buildPlanningBoard(input());
        assert.deepEqual(b.candidates.sections.map((s) => [s.label, s.cards.map((c) => c.key)]), [
            ['Stage 2', ['uam/feat1', 'uam/feat2']], ['Deferred features', ['uam/def1']], ['Accepted issues', ['uam/iss']], ['Requests', ['uam/k1']], ['Own todos', ['uam/own1']],
        ]);
        const k1 = b.candidates.sections.find((s) => s.kind === 'requests')!.cards[0];
        assert.deepEqual([k1.todo, k1.source, k1.requester, k1.neededBy, k1.category, k1.categoryConfirmed], ['core/k1', 'request', 'core (tom_core@2.0.0)', { release: 'tom_core@2.0.0', byContract: 'phase4' }, 'A', false]);
        const feat1 = b.candidates.sections[0].cards[0];
        assert.deepEqual([feat1.source, feat1.age], ['specification', 10]);
        assert.deepEqual(b.candidates.sections[0].cards[1].blockedBy, ['core/k2']);
        assert.equal(b.candidates.sections.find((s) => s.kind === 'own')!.cards[0].due, '2027-01-10');
    });

    test('RPB-3: a release\'s cards', () => {
        const b = buildPlanningBoard(input());
        const inWork = col(b, 'tom_uam@1.2.0');
        assert.deepEqual(inWork.cards.map((c) => [c.key, c.ci, c.category, c.categoryConfirmed, c.prmStatus, !!c.proposal]), [
            ['uam/own2', 'CHI-ITEM-1', 'B', true, 'specified', false],
            ['uam/gone', 'CHI-ITEM-2', 'D', true, 'taken', false],
            ['uam/x', 'CHI-ITEM-3', 'A', true, 'proposed', true],
        ]);
        assert.equal(inWork.proposals, 1);
        const planned = col(b, 'tom_uam@1.3.0');
        assert.deepEqual(planned.cards.map((c) => [c.key, c.prmStatus, !!c.proposal]), [['uam/own3', 'planned', false], ['uam/own1', 'proposed', true]]);
        assert.equal(planned.proposals, 1);
    });

    test('RPB-4: the level marks', () => {
        const b = buildPlanningBoard(input());
        const marks = col(b, 'tom_uam@1.2.0').cards.map((c) => [c.key, c.level]);
        assert.deepEqual(marks, [['uam/own2', []], ['uam/gone', ['ciNoTodo']], ['uam/x', ['ciTodoNotInSet']]]);
        const release = { release: 'p@1.0.0', version: '1.0.0', kind: 'minor', status: 'inWork', items: [{ id: 'CHI-ITEM-1', todo: 'q/a', status: 'dropped' }, { id: 'CHI-ITEM-2', todo: 'q/b', status: 'taken' }] };
        const m = levelMarks(release, [
            { record: 'q/a', changeItem: 'p@1.0.0#CHI-ITEM-1' },
            { record: 'q/b', changeItem: 'p@1.0.0#CHI-ITEM-2' }, { record: 'q/c', changeItem: 'p@1.0.0#CHI-ITEM-2' },
            { record: 'q/d', changeItem: 'p@1.0.0#CHI-ITEM-9' },
        ], new Set(['q/a', 'q/b', 'q/c', 'q/d']));
        assert.deepEqual([...m], [['q/a', ['ciStateMismatch']], ['q/b', ['ciTwoTodos']], ['q/c', ['ciTwoTodos']], ['q/d', ['ciTodoNotInSet']]]);
    });

    test('RPB-5: the moves', () => {
        const b = buildPlanningBoard(input());
        const card = (key: string) => [...b.candidates.sections.flatMap((s) => s.cards), ...b.columns.flatMap((c) => c.cards)].find((c) => c.key === key)!;
        const IN = 'release:tom_uam@1.2.0';
        const EM = 'release:tom_uam@1.2.1';
        const PL = 'release:tom_uam@1.3.0';
        assert.equal(card('uam/feat1').targets[IN], null);
        assert.equal(card('uam/feat1').targets[EM], 'an emergency release takes no category C');
        assert.equal(card('uam/feat2').targets[IN], 'it is blocked by core/k2');
        assert.equal(card('uam/k1').targets[IN], 'it is proposed, not accepted');
        assert.equal(card('uam/iss').targets[EM], null);
        assert.equal(card('uam/own2').targets[CANDIDATES_COLUMN], null);
        assert.deepEqual(card('uam/own2').asks, [CANDIDATES_COLUMN, PL], 'a specified item asks you before it is dropped or moved');
        assert.equal(card('uam/own2').targets[EM], 'an emergency release takes no category B');
        assert.equal(card('uam/own3').targets[EM], null, 'an emergency takes an item planned for a minor');
        assert.equal(card('uam/own3').asks, undefined);
        assert.equal(card('uam/own1').targets.candidates, undefined, 'a candidate card has no move to its own column');
        const proposal = col(b, 'tom_uam@1.3.0').cards.find((c) => c.key === 'uam/own1')!;
        assert.equal(proposal.targets[IN], 'a proposal is confirmed in its column, or withdrawn');
        assert.equal(proposal.targets[CANDIDATES_COLUMN], null);
        // A left item, the same column, a move of a specified item between two releases in work.
        const inWork = col(b, 'tom_uam@1.2.0');
        const em = col(b, 'tom_uam@1.2.1');
        assert.deepEqual(allowedMove({ prmStatus: 'dropped', category: 'B' }, IN, CANDIDATES_COLUMN), { ok: false, reason: 'its item is dropped already' });
        assert.deepEqual(allowedMove({ category: 'B' }, IN, inWork), { ok: false, reason: 'it is in this column already' });
        assert.deepEqual(allowedMove({ prmStatus: 'specified', category: 'D' }, IN, em, inWork), { ok: false, reason: 'tom_uam@1.2.1 is in work: an item from specified on moves to a planned release' });
    });
});
