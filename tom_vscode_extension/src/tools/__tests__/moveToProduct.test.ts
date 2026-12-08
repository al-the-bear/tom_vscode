/* eslint-disable @typescript-eslint/naming-convention -- the todo schema's YAML keys (snake_case) */
/**
 * tomAi_moveToProduct (tools/quest-todo-tools.ts, release_cycles 01b_rcy4) over an in-memory todo store.
 *
 *   MTP-1 a product set and removed again ("" the quest itself); a todo already there is `unchanged`
 *   MTP-2 refusals: unknownProduct (the whole call), unknownTodo, pointerEntry, productFixed (a release todo, a
 *         release phase, a candidates group, a todo with `release`, a member of a release phase at any depth),
 *         releaseInWork and changeItemPlanned for a change item; the others of the call still move
 *   MTP-3 the tool is registered with its schema
 */

import test, { describe } from 'node:test';
import assert from 'node:assert/strict';

import { withTiming } from './_timing.js';
import { MOVE_TO_PRODUCT_TOOL_DEF, moveToProductImpl, type MoveToProductDeps, type QuestTodoFull, type QuestTodoToolsDeps } from '../quest-todo-tools.js';

function fixture(): QuestTodoToolsDeps & MoveToProductDeps & { todos: Map<string, QuestTodoFull>; mutated: number } {
    const list: QuestTodoFull[] = [
        { id: 't1', description: 'quest todo', status: 'not-started' },
        { id: 't2', description: 'uam todo', status: 'not-started', product: 'uam' },
        { id: 'ptr', description: '', status: 'not-started', ref: 'qb/x1' } as QuestTodoFull,
        { id: 'rel', description: 'release', status: 'in-progress', group_kind: 'release', product: 'uam', release: 'uam@1.0.0', comprised_of: ['ph1'] },
        { id: 'ph1', description: 'phase', status: 'group', group_kind: 'release_phase', comprised_of: ['inner'] },
        { id: 'inner', description: 'a member of the phase', status: 'not-started' },
        { id: 'cand', description: 'candidates', status: 'group', group_kind: 'candidates', product: 'uam', comprised_of: [] },
        { id: 'rt', description: 'release tagged', status: 'not-started', release: 'uam@1.0.0' },
        { id: 'ci1', description: 'change item, release in work', status: 'not-started', change_item: 'uam@1.0.0#CHI-ITEM-1' },
        { id: 'ci2', description: 'change item, planned', status: 'not-started', change_item: 'uam@2.0.0#CHI-ITEM-2' },
    ];
    const todos = new Map(list.map((t) => [t.id, t]));
    const deps = {
        todos,
        mutated: 0,
        store: {
            listFiles: () => ['todos.qa.todo.yaml'],
            listTodos: () => [...todos.values()],
            findById: (_q: string, id: string) => todos.get(id),
            create: () => { throw new Error('no'); },
            update: (_q: string, id: string, u: Record<string, unknown>) => {
                const t = todos.get(id);
                if (!t) { return undefined; }
                for (const [k, v] of Object.entries(u)) { if (v === null) { delete (t as unknown as Record<string, unknown>)[k]; } else { (t as unknown as Record<string, unknown>)[k] = v; } }
                return t;
            },
            move: () => undefined,
            delete: () => false,
        },
        partOf: (_q: string, id: string) => [...todos.values()].filter((g) => g.comprised_of?.includes(id)).map((g) => g.id),
        questProducts: () => ['uam', 'web'],
        releaseInWork: (_q: string, release: string) => release === 'uam@1.0.0',
        onMutate: () => { deps.mutated++; },
    };
    return deps as never;
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
const run = async (deps: ReturnType<typeof fixture>, todoIds: string[], product: string): Promise<any> => JSON.parse(await moveToProductImpl(deps, { questId: 'qa', todoIds, product }));

describe('tomAi_moveToProduct', () => {
    test('MTP-1: set and removed again', async () => {
        const deps = fixture();
        const r = JSON.parse(await withTiming('tomAi_moveToProduct:typical', () => moveToProductImpl(deps, { questId: 'qa', todoIds: ['t1', 't2'], product: 'web' })));
        assert.deepEqual(r, { ok: true, product: 'web@qa', moved: ['t1', 't2'] });
        assert.equal(deps.todos.get('t1')?.product, 'web');
        assert.equal(deps.mutated, 1);
        const again = await run(deps, ['t1'], 'web');
        assert.deepEqual(again.unchanged, ['t1']);
        assert.deepEqual(again.moved, []);
        const back = await run(deps, ['t1', 't2'], '');
        assert.equal(back.product, 'qa (the quest itself)');
        assert.deepEqual(back.moved, ['t1', 't2']);
        assert.equal('product' in deps.todos.get('t1')!, false, 'the key removed');
    });

    test('MTP-2: the refusals', async () => {
        const deps = fixture();
        const unknown = await run(deps, ['t1'], 'nope');
        assert.equal(unknown.code, 'unknownProduct');
        assert.match(unknown.error, /its products: uam, web/);
        const r = await run(deps, ['t1', 'missing', 'ptr', 'rel', 'ph1', 'cand', 'rt', 'inner', 'ci1', 'ci2'], 'web');
        assert.equal(r.ok, false);
        assert.deepEqual(r.moved, ['t1'], 'the others still move');
        assert.deepEqual(r.refused.map((x: { id: string; code: string }) => `${x.id}:${x.code}`), [
            'missing:unknownTodo', 'ptr:pointerEntry', 'rel:productFixed', 'ph1:productFixed', 'cand:productFixed',
            'rt:productFixed', 'inner:productFixed', 'ci1:releaseInWork', 'ci2:changeItemPlanned',
        ]);
        const reasons = Object.fromEntries(r.refused.map((x: { id: string; reason: string }) => [x.id, x.reason]));
        assert.match(reasons.ptr, /reference entry to qb\/x1: its record's quest decides/);
        assert.match(reasons.inner, /in the release_phase group ph1/);
        assert.match(reasons.ci2, /release planning tools/);
        assert.equal(deps.todos.get('inner')?.product, undefined, 'nothing written for a refused todo');
    });

    test('MTP-3: registered with its schema', () => {
        assert.equal(MOVE_TO_PRODUCT_TOOL_DEF.name, 'tomAi_moveToProduct');
        assert.deepEqual(MOVE_TO_PRODUCT_TOOL_DEF.inputSchema.required, ['questId', 'todoIds', 'product']);
        assert.ok(MOVE_TO_PRODUCT_TOOL_DEF.description.length <= 1250);
    });
});
