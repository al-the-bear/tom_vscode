/* eslint-disable @typescript-eslint/naming-convention -- the todo schema's YAML keys (snake_case) */
/**
 * The RELEASE TODOS editor's tree and edits (utils/releaseTodosTree.ts, release_cycles 10_rcy5) on an in-memory
 * todo store read by the real TodoResolver.
 *
 *   RTT-1 the tree: release todo → three release phase todos in `phases` order with their release phase → nested
 *         groups → todos; inherited and own work types; the process badge; a pointer to another quest's group shown
 *         with its quest, read-only; a deleted member; the phase hold; the phases without a release phase todo
 *   RTT-2 each edit's tool calls: add a release phase todo, add an existing member (own todo, another quest's group by
 *         reference), add a new todo and a new group, move between release phase todos, between a group and a
 *         release phase todo, reorder (release phase todo and group), remove (one; several ask you), remove a
 *         release phase todo, set the work type
 *   RTT-3 every rule's refusal: one release phase todo per phase, a group in two releases, a member twice, a
 *         dependency on a later phase (added, moved, and a member of an earlier phase depending on it), another
 *         quest's group read-only, a pointer to a pointer, a deleted member only removable, a todo of another quest
 */

import { describe, test } from 'node:test';
import assert from 'node:assert/strict';

import { planReleaseTodosEdit } from '../releaseTodosTree.js';
import { fixtureTree, type T } from './_releaseTodosFixture.js';

describe('the RELEASE TODOS tree (10_rcy5)', () => {
    test('RTT-1: the tree', () => {
        const { tree } = fixtureTree();
        const n = (k: string) => tree.nodes.get(k)!;
        assert.deepEqual(tree.root.children.map((p) => [p.key, p.kind, p.releasePhase, p.phaseOrder]), [['q/ph1', 'phase', 'phase1', 0], ['q/ph2', 'phase', 'phase2', 1], ['q/ph3', 'phase', 'phase3', 2]]);
        assert.deepEqual(n('q/g1').children.map((c) => [c.key, c.kind]), [['q/t1', 'todo'], ['q/g1b', 'group']]);
        assert.deepEqual(n('q/g1b').children.map((c) => c.key), ['q/t2']);
        assert.deepEqual([n('q/g1').workType, n('q/g1').workTypeInherited], ['tom_group', undefined]);
        assert.deepEqual([n('q/t1').workType, n('q/t1').workTypeInherited], ['tom_dev', undefined]);
        assert.deepEqual([n('q/t2').workType, n('q/t2').workTypeInherited], ['tom_group', true], 'inherited through the nested group');
        assert.deepEqual(n('q/t4').badge, { text: 'tom_dev: implement › code', light: 'running' });
        const cg = n('q/cgp');
        assert.deepEqual([cg.kind, cg.pointer, cg.otherQuest, cg.readOnly, cg.quest, cg.id, cg.title], ['group', true, 'core', true, 'core', 'cg', 'Core group']);
        assert.deepEqual(cg.children.map((c) => [c.key, c.readOnly]), [['core/c1', true]]);
        assert.equal(n('q/told').gone, 'deleted');
        assert.equal(n('q/ph2').hold, 'waits for core/cg', 'the first open release phase todo waits on another quest');
        assert.equal(n('q/ph3').hold, undefined);
        assert.deepEqual(tree.missingPhases, ['phase4']);
        assert.equal(n('q/t1').done, true);
    });

    test('RTT-2: the edits\' tool calls', () => {
        const { tree, resolver } = fixtureTree();
        const plan = (e: Parameters<typeof planReleaseTodosEdit>[2]) => planReleaseTodosEdit(tree, resolver, e);
        const rt = (changes: unknown[]) => ({ tool: 'tomAi_updateReleaseTodo', input: { release: 'app@1.5.0', changes } });
        assert.deepEqual(plan({ kind: 'addPhaseTodo', releasePhase: 'phase4' }), { ok: true, calls: [rt([{ op: 'addPhaseTodo', releasePhase: 'phase4' }])] });
        assert.deepEqual(plan({ kind: 'addMember', parent: 'q/ph3', member: 'q/t5' }), { ok: true, calls: [rt([{ op: 'addMember', phaseTodo: 'ph3', member: 't5' }])] });
        assert.deepEqual(plan({ kind: 'addMember', parent: 'q/ph3', member: 'core/cg2' }), { ok: true, calls: [rt([{ op: 'addMember', phaseTodo: 'ph3', member: 'core/cg2' }])] }, 'another quest\'s group by reference');
        assert.deepEqual(plan({ kind: 'addMember', parent: 'q/g2', member: 'q/t5' }), { ok: true, calls: [{ tool: 'tomAi_updateQuestTodo', input: { questId: 'q', todoId: 'g2', updates: { comprised_of: ['t4', 't5'], phases: [['t4', 't5']] } } }] });
        assert.deepEqual(plan({ kind: 'addNew', parent: 'q/ph3', id: 'new1_aa-x', title: 'New', group: false }), { ok: true, calls: [
            { tool: 'tomAi_createQuestTodo', input: { questId: 'q', todo: { id: 'new1_aa-x', title: 'New', description: 'New', status: 'not-started' } } },
            rt([{ op: 'addMember', phaseTodo: 'ph3', member: 'new1_aa-x' }]),
        ] });
        const g = plan({ kind: 'addNew', parent: 'q/g2', id: 'ng1_aa-x', title: 'New group', group: true });
        assert.ok(g.ok && g.calls[0].input.todo && (g.calls[0].input.todo as T).status === 'group');
        assert.deepEqual(plan({ kind: 'move', member: 'q/g2', to: 'q/ph3' }), { ok: true, calls: [rt([{ op: 'moveMember', member: 'g2', to: 'ph3' }])] });
        assert.deepEqual(plan({ kind: 'move', member: 'q/t4', to: 'q/ph2' }), { ok: true, calls: [
            { tool: 'tomAi_updateQuestTodo', input: { questId: 'q', todoId: 'g2', updates: { comprised_of: [], phases: [] } } },
            rt([{ op: 'addMember', phaseTodo: 'ph2', member: 't4' }]),
        ] });
        assert.deepEqual(plan({ kind: 'reorder', parent: 'q/ph2', phase: 0, members: ['q/cgp', 'q/g2'] }), { ok: true, calls: [rt([{ op: 'reorder', phaseTodo: 'ph2', phase: 0, members: ['cgp', 'g2'] }])] });
        assert.deepEqual(plan({ kind: 'reorder', parent: 'q/g1', phase: 0, members: ['q/g1b', 'q/t1'] }), { ok: true, calls: [{ tool: 'tomAi_updateQuestTodo', input: { questId: 'q', todoId: 'g1', updates: { comprised_of: ['g1b', 't1'] } } }] });
        assert.deepEqual(plan({ kind: 'remove', parent: 'q/ph3', members: ['q/told'] }), { ok: true, calls: [rt([{ op: 'removeMember', phaseTodo: 'ph3', member: 'told' }])] }, 'a deleted member is removed');
        const two = plan({ kind: 'remove', parent: 'q/ph2', members: ['q/g2', 'q/cgp'] });
        assert.ok(two.ok && two.confirm, 'more than one member at once asks you');
        assert.deepEqual(plan({ kind: 'removePhaseTodo', phaseTodo: 'q/ph1' }), { ok: true, calls: [rt([{ op: 'removePhaseTodo', phaseTodo: 'ph1' }])] });
        assert.deepEqual(plan({ kind: 'setWorkType', node: 'q/t3', workType: 'tom_dev' }), { ok: true, calls: [{ tool: 'tomAi_updateQuestTodo', input: { questId: 'q', todoId: 't3', updates: { work_type: 'tom_dev' } } }] });
    });

    test('RTT-3: every rule refuses', () => {
        const { tree, resolver } = fixtureTree();
        const code = (e: Parameters<typeof planReleaseTodosEdit>[2]): string => { const r = planReleaseTodosEdit(tree, resolver, e); return r.ok ? 'ok' : r.code; };
        assert.equal(code({ kind: 'addPhaseTodo', releasePhase: 'phase2' }), 'phaseTodoTwice');
        assert.equal(code({ kind: 'addMember', parent: 'q/ph3', member: 'q/gx' }), 'groupInTwoReleases');
        assert.equal(code({ kind: 'addMember', parent: 'q/ph3', member: 'q/t4' }), 'memberTwice');
        assert.equal(code({ kind: 'addMember', parent: 'q/ph1', member: 'q/t6' }), 'dependencyOrder', 't6 needs t3, a member of phase 3');
        assert.equal(code({ kind: 'move', member: 'q/t3', to: 'q/ph1' }), 'dependencyOrder', 't3 depends on g2 of phase 2');
        assert.equal(code({ kind: 'move', member: 'q/g2', to: 'q/ph3' }), 'ok');
        assert.equal(code({ kind: 'addMember', parent: 'q/cgp', member: 'q/t5' }), 'foreignGroup');
        assert.equal(code({ kind: 'reorder', parent: 'q/cgp', phase: 0, members: ['core/c1'] }), 'foreignGroup');
        assert.equal(code({ kind: 'setWorkType', node: 'core/c1', workType: 'x' }), 'foreignGroup');
        assert.equal(code({ kind: 'move', member: 'core/c1', to: 'q/ph3' }), 'foreignGroup');
        assert.equal(code({ kind: 'remove', parent: 'q/ph2', members: ['q/cgp'] }), 'ok', 'its pointer is removed here');
        assert.equal(code({ kind: 'addMember', parent: 'q/ph3', member: 'q/pp' }), 'pointerToPointer');
        assert.equal(code({ kind: 'move', member: 'q/told', to: 'q/ph2' }), 'gone');
        assert.equal(code({ kind: 'setWorkType', node: 'q/told', workType: 'x' }), 'gone');
        assert.equal(code({ kind: 'addMember', parent: 'q/ph3', member: 'core/ct' }), 'foreignTodo');
        assert.equal(code({ kind: 'addMember', parent: 'q/t3', member: 'q/t5' }), 'notAContainer');
        assert.equal(code({ kind: 'move', member: 'q/g1', to: 'q/g1b' }), 'intoItself');
        assert.equal(code({ kind: 'reorder', parent: 'q/ph2', phase: 0, members: ['q/g2'] }), 'reorderMismatch');
        const r = planReleaseTodosEdit(tree, resolver, { kind: 'move', member: 'q/t3', to: 'q/ph1' });
        assert.ok(!r.ok && r.node === 'q/t3' && /later phase/.test(r.reason), 'the reason shown on the node');
    });
});
