/**
 * The todo panel's quest/product picker and PRODUCT TODOS (media/questTodoPanel/main.js, the host
 * handlers/questTodoPanel-handler.ts; release_cycles 01b_rcy4), in a JSDOM running the real script with the host stubbed.
 *
 *   TPP-1 one quest with products: the select (the quest, quest only, each product); a choice posts qtSetScope with
 *         `product`, "The quest" without it; the product badge on rows while the choice is the quest, not with a choice
 *   TPP-2 several quests: the Products button (with the number of quests narrowed) posts qtPickScopeProduct; a quest
 *         without products shows no picker
 *   TPP-3 PRODUCT TODOS: "No product selected" with Select product… (qtSelectProduct), the scope button selects too;
 *         a selected product loads its todos (qtGetTodos of the scope), a new selection loads again
 *   TPP-4 the host: the scope follows the selection, the list is filtered by the choice, the two view ids, the command
 *         and its use by PRODUCT MANAGEMENT, the move's two entries
 */

import test, { describe } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { JSDOM } from 'jsdom';

const ROOT = join(__dirname, '..', '..', '..');
const media = (...p: string[]): string => readFileSync(join(ROOT, 'media', ...p), 'utf-8');
const src = (...p: string[]): string => readFileSync(join(ROOT, 'src', ...p), 'utf-8');

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Win = any;

function setup(t: { after(fn: () => void): void }, config: Record<string, unknown> = {}): { w: Win; d: Win; posted: Win[] } {
    const dom = new JSDOM(`<body>${media('questTodoPanel', 'fragment.html')}</body>`, { runScripts: 'outside-only' });
    const w = dom.window as Win;
    t.after(() => w.close());
    const posted: Win[] = [];
    w.vscode = { postMessage: (m: Win) => posted.push(JSON.parse(JSON.stringify(m))), getState: () => undefined, setState: () => undefined };
    w.eval(`var qtViewConfig = ${JSON.stringify(config)};\n` + media('shared', 'mdOverlay.js') + media('questTodoPanel', 'grouping.js') + media('questTodoPanel', 'main.js'));
    return { w, d: w.document, posted };
}

const scopeMsg = (scope: Record<string, unknown>, quests: string[], extra: Record<string, unknown> = {}): Record<string, unknown> => ({
    type: 'qtScope', available: true, scope: { files: { live: true, archived: false, deleted: false }, order: 'combined', ...scope }, quests,
    plain: false, buttonText: quests.join(', '), prefix: false,
    productChoices: { qa: [{ id: 'uam', name: 'Tom UAM' }, { id: 'web', name: 'Web' }] }, ...extra,
});
const ROWS = [
    { id: 't1', title: 'Quest todo', status: 'not-started', _sourceFile: 'qa/todos.qa.todo.yaml' },
    { id: 'u1', title: 'UAM todo', status: 'not-started', product: 'uam', _sourceFile: 'qa/todos.qa.todo.yaml' },
];
const badges = (w: Win): string[] => {
    // The rows sit in collapsed prefix groups until opened.
    w.eval('qtRenderList(); qtExpandAllGroups(); qtRenderList();');
    return [...w.document.querySelectorAll('.qt-product-badge')].map((b: Win) => b.textContent);
};

describe('the quest/product picker and PRODUCT TODOS', () => {
    test('TPP-1: one quest with products', (t) => {
        const { w, d, posted } = setup(t, { scopeInstance: 'tom-todo' });
        w.qtHandleMessage(scopeMsg({ kind: 'one', quest: 'qa' }, ['qa']));
        const sel = d.getElementById('qt-product-select');
        assert.equal(sel.style.display, '');
        assert.deepEqual([...sel.options].map((o: Win) => [o.value, o.textContent]), [['*', 'The quest'], ['', 'Quest only'], ['uam', 'uam — Tom UAM'], ['web', 'web — Web']]);
        assert.equal(sel.value, '*');
        assert.equal(d.getElementById('qt-product-btn').style.display, 'none');
        w.qtHandleMessage({ type: 'qtTodos', todos: ROWS, questId: '__all_quests__', file: 'all', scoped: true });
        assert.deepEqual(badges(w), ['uam'], 'the badge while the picker shows the whole quest');
        sel.value = 'uam';
        sel.dispatchEvent(new w.Event('change'));
        assert.equal(posted.at(-1).type, 'qtSetScope');
        assert.equal(posted.at(-1).scope.product, 'uam');
        sel.value = '';
        sel.dispatchEvent(new w.Event('change'));
        assert.equal(posted.at(-1).scope.product, '', 'quest only');
        w.qtHandleMessage(scopeMsg({ kind: 'one', quest: 'qa', product: 'uam' }, ['qa']));
        assert.equal(d.getElementById('qt-product-select').value, 'uam');
        w.qtHandleMessage({ type: 'qtTodos', todos: [ROWS[1]], questId: '__all_quests__', file: 'all', scoped: true });
        assert.deepEqual(badges(w), [], 'no badge under a product choice');
        sel.value = '*';
        sel.dispatchEvent(new w.Event('change'));
        assert.equal('product' in posted.at(-1).scope, false, 'The quest: the choice cleared');
    });

    test('TPP-2: several quests', (t) => {
        const { w, d, posted } = setup(t, { scopeInstance: 'tom-todo' });
        w.qtHandleMessage(scopeMsg({ kind: 'workspace', productByQuest: { qa: 'web' } }, ['qa', 'qb']));
        const btn = d.getElementById('qt-product-btn');
        assert.equal(btn.style.display, '');
        assert.equal(btn.textContent.trim(), 'Products (1)');
        assert.equal(d.getElementById('qt-product-select').style.display, 'none');
        btn.click();
        assert.deepEqual(posted.at(-1), { type: 'qtPickScopeProduct' });
        w.qtHandleMessage(scopeMsg({ kind: 'one', quest: 'qb' }, ['qb'], { productChoices: {} }));
        assert.equal(d.getElementById('qt-product-select').style.display, 'none', 'a quest without products: no picker');
        assert.equal(d.getElementById('qt-product-btn').style.display, 'none');
    });

    test('TPP-3: PRODUCT TODOS follows the selection', (t) => {
        const { w, d, posted } = setup(t, { scopeInstance: 'product-todos', followsProductSelection: true });
        w.qtHandleMessage(scopeMsg({ kind: 'one', quest: '', product: '' }, [], { productFollowsSelection: true, selectedProduct: null, buttonText: 'No product selected' }));
        assert.equal(d.getElementById('qt-product-none').style.display, '');
        assert.match(d.getElementById('qt-product-none').textContent, /No product selected\./);
        d.getElementById('qt-product-none-pick').click();
        assert.deepEqual(posted.at(-1), { type: 'qtSelectProduct' });
        d.getElementById('qt-scope-btn').click();
        assert.deepEqual(posted.at(-1), { type: 'qtSelectProduct' }, 'the scope button selects another product');
        assert.equal(d.getElementById('qt-product-select').style.display, 'none');

        const before = posted.length;
        w.qtHandleMessage(scopeMsg({ kind: 'one', quest: 'qa', product: 'uam' }, ['qa'], { productFollowsSelection: true, selectedProduct: { ref: 'uam@qa', name: 'Tom UAM' }, buttonText: 'uam@qa' }));
        assert.equal(d.getElementById('qt-product-none').style.display, 'none');
        assert.equal(d.querySelector('#qt-scope-btn .qt-scope-name').textContent, 'uam@qa');
        assert.ok(posted.slice(before).some((m: Win) => m.type === 'qtGetTodos' && m.questId === '__all_quests__'), 'its todos are loaded');
        const again = posted.length;
        w.qtHandleMessage(scopeMsg({ kind: 'one', quest: 'qa', product: 'web' }, ['qa'], { productFollowsSelection: true, selectedProduct: { ref: 'web@qa', name: 'Web' }, buttonText: 'web@qa' }));
        assert.ok(posted.slice(again).some((m: Win) => m.type === 'qtGetTodos'), 'a new selection loads again');
    });

    test('TPP-4: the host', () => {
        const handler = src('handlers', 'questTodoPanel-handler.ts');
        assert.match(handler, /if \(cfg\.followsProductSelection\) \{\s*const selected = windowSelection\(\)\?\.getSelection\(\)\.product;/);
        assert.match(handler, /const choice = scopeProductChoice\(scope, qid\);\s*for \(const t of items\) \{\s*if \(!todoInProductChoice\(t, choice\)\) \{ continue; \}/);
        assert.match(handler, /windowSelection\(\)\?\.onDidChangeSelection\(\(\) => \{\s*_postScope\(cfg/);
        assert.match(handler, /case 'qtPickScopeProduct':/);
        assert.match(handler, /picked\.choice\.kind === 'pickProduct' \|\| picked\.choice\.kind === 'clearProduct'/);
        const sidebar = src('handlers', 'sidebarNotes-handler.ts');
        assert.match(sidebar, /productTodos: 'tomAi\.productTodos'/);
        assert.match(sidebar, /productTodosProduct: 'tomAi\.productTodosProduct'/);
        assert.match(sidebar, /registerCommand\(SHOW_PRODUCT_TODOS_COMMAND/);
        assert.match(src('handlers', 'productManagement-handler.ts'), /todos: 'tomAi\.showProductTodos'/);
        const pkg = JSON.parse(readFileSync(join(ROOT, 'package.json'), 'utf-8'));
        assert.deepEqual(pkg.contributes.views['tomAi-todo-sidebar'].map((v: Win) => v.id), ['tomAi.tomTodo', 'tomAi.questTodosTodo', 'tomAi.productTodos'], 'only todo lists: the issue views in @TOM PRODUCT (10_rcy7) and @TOM RELEASE (10_rcy6)');
        assert.deepEqual(pkg.contributes.views['tomAi-product-sidebar'].map((v: Win) => [v.id, v.name])[1], ['tomAi.productTodosProduct', 'PRODUCT TODOS'], 'the second view of @TOM PRODUCT, after PRODUCT (the whole list: sidebarContainers.test.ts)');
        assert.ok(pkg.contributes.commands.some((c: Win) => c.command === 'tomAi.showProductTodos'));
    });
});
