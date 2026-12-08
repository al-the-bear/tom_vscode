/**
 * The quest/product picker's scope and the Move to entries (utils/todoPanelScope.ts, utils/todoDestinationPicker.ts;
 * release_cycles 01b_rcy4), over a fixture quest with todos of two products and of the quest itself.
 *
 *   TPS-1 each product choice: the quest (every todo), quest only (no product), a product (its todos)
 *   TPS-2 the scope keeps the choice: `product` with one quest, `productByQuest` with several; a bad value dropped;
 *         a product choice makes the scope not plain; withProductChoice sets and clears it; the labels
 *   TPS-3 Move to: "Move to product…" when the quest has products, "Move to quest (no product)" when a moved todo
 *         has a product; neither for todos of several quests
 */

import test, { describe } from 'node:test';
import assert from 'node:assert/strict';

import {
    isPlainScope, normalizeTodoPanelScope, productChoiceLabel, scopeProductChoice, todoInProductChoice, withProductChoice,
} from '../todoPanelScope.js';
import { todoMoveOptions } from '../todoDestinationPicker.js';

const TODOS = [
    { id: 'q1' },
    { id: 'q2', product: '' },
    { id: 'u1', product: 'uam' },
    { id: 'u2', product: 'uam' },
    { id: 'w1', product: 'web' },
];
const shown = (choice: string | undefined): string[] => TODOS.filter((t) => todoInProductChoice(t, choice)).map((t) => t.id);

describe('the quest/product picker', () => {
    test('TPS-1: each product choice', () => {
        assert.deepEqual(shown(undefined), ['q1', 'q2', 'u1', 'u2', 'w1'], 'the quest: every todo');
        assert.deepEqual(shown(''), ['q1', 'q2'], 'quest only');
        assert.deepEqual(shown('uam'), ['u1', 'u2']);
        assert.deepEqual(shown('web'), ['w1']);
        assert.deepEqual(shown('none'), []);
    });

    test('TPS-2: the scope keeps the choice', () => {
        const one = normalizeTodoPanelScope({ kind: 'one', quest: 'qa', product: 'uam' }, 'qa');
        assert.equal(one.product, 'uam');
        assert.equal(scopeProductChoice(one, 'qa'), 'uam');
        assert.equal(normalizeTodoPanelScope({ kind: 'one', quest: 'qa', product: '' }, 'qa').product, '', 'quest only is kept');
        assert.equal(normalizeTodoPanelScope({ kind: 'one', quest: 'qa', product: 3 }, 'qa').product, undefined, 'a bad value dropped');
        const many = normalizeTodoPanelScope({ kind: 'workspace', product: 'uam', productByQuest: { qa: 'uam', qb: '', qc: 7 } }, 'qa');
        assert.equal(many.product, undefined, 'product belongs to a one-quest scope');
        assert.deepEqual(many.productByQuest, { qa: 'uam', qb: '' });
        assert.equal(scopeProductChoice(many, 'qb'), '');
        assert.equal(scopeProductChoice(many, 'qx'), undefined);

        const plain = normalizeTodoPanelScope({ kind: 'one', quest: 'qa' }, 'qa');
        assert.equal(isPlainScope(plain, ['qa'], 'qa'), true);
        assert.equal(isPlainScope(one, ['qa'], 'qa'), false, 'a product choice is no plain scope');
        assert.equal(isPlainScope(withProductChoice(one, 'qa', undefined), ['qa'], 'qa'), true, 'cleared again');
        const set = withProductChoice(many, 'qc', 'web');
        assert.deepEqual(set.productByQuest, { qa: 'uam', qb: '', qc: 'web' });
        assert.equal(withProductChoice(withProductChoice(withProductChoice(set, 'qa', undefined), 'qb', undefined), 'qc', undefined).productByQuest, undefined);
        assert.deepEqual([undefined, '', 'uam'].map(productChoiceLabel), ['the quest', 'quest only', 'uam']);
    });

    test('TPS-3: the Move to entries', () => {
        const origin = { questId: 'qa', inQuestMainFile: true, inWorkspaceFile: false };
        const kinds = (opts: Parameters<typeof todoMoveOptions>[1]): string[] => todoMoveOptions([origin], opts).map((o) => o.choice.kind);
        assert.deepEqual(kinds({ products: 2, withProduct: true }), ['pickGroup', 'pickProduct', 'clearProduct', 'workspace', 'pickQuest']);
        assert.deepEqual(kinds({ products: 2 }), ['pickGroup', 'pickProduct', 'workspace', 'pickQuest'], 'no todo with a product: no Move to quest');
        assert.deepEqual(kinds({ products: 0, withProduct: true }), ['pickGroup', 'clearProduct', 'workspace', 'pickQuest'], 'a quest without products: only back to the quest');
        const labels = todoMoveOptions([origin], { products: 1, withProduct: true }).map((o) => o.label);
        assert.ok(labels.includes('$(package) Move to product…'));
        assert.ok(labels.includes('$(home) Move to quest (no product)'));
        const twoQuests = todoMoveOptions([origin, { ...origin, questId: 'qb' }], { products: 2, withProduct: true }).map((o) => o.choice.kind);
        assert.ok(!twoQuests.includes('pickProduct') && !twoQuests.includes('clearProduct'), 'todos of several quests: neither');
    });
});
