/* eslint-disable @typescript-eslint/naming-convention -- the todo schema's YAML keys (snake_case) */
/**
 * Removing the last entry of a list field in the todo detail form (media/questTodoPanel/main.js `qtCollectFormData`,
 * `qtFormList`), in a JSDOM running the real script. The host reads `undefined` as "leave the field as it is" and `[]`
 * as "remove it" (questTodoManager `updateTodoInFile`), so an emptied list must be sent as `[]`.
 *
 *   QTLC-1 the last blocked-by badge, the last dependency badge and the last tag removed with their ×: the auto-save
 *          sends `[]` for that field
 *   QTLC-2 references and decisions emptied in the detail form are sent as `[]`; a todo that never had a list sends
 *          `[]` too (the save's unchanged check reads `[]` and absent as the same)
 *   QTLC-3 the new-todo form sends nothing (`undefined`) for its empty lists
 */

import test, { describe } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { JSDOM } from 'jsdom';

const ROOT = join(__dirname, '..', '..', '..');
const media = (...p: string[]): string => readFileSync(join(ROOT, 'media', ...p), 'utf-8');

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Win = any;

function setup(t: { after(fn: () => void): void }): { w: Win; d: Win; posted: Win[] } {
    const dom = new JSDOM(`<body>${media('questTodoPanel', 'fragment.html')}</body>`, { runScripts: 'outside-only' });
    const w = dom.window as Win;
    t.after(() => w.close());
    const posted: Win[] = [];
    w.vscode = { postMessage: (m: Win) => posted.push(JSON.parse(JSON.stringify(m))), getState: () => undefined, setState: () => undefined };
    w.eval('var qtViewConfig = {};\n' + media('shared', 'mdOverlay.js') + media('questTodoPanel', 'grouping.js') + media('questTodoPanel', 'main.js'));
    w.eval("qtCurrentQuestId = 'q1'; qtQuestList = ['q1'];");
    return { w, d: w.document, posted };
}
const wait = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms));
/** The last save's updates, sent with `null` for `undefined` (JSON drops undefined: `'absent'` then). */
const lastSave = (posted: Win[]): Win => posted.filter((m) => m.type === 'qtSaveTodo').pop();
const has = (o: Win, k: string): boolean => Object.prototype.hasOwnProperty.call(o, k);

const TODO = {
    id: 't1', title: 'One of each', status: 'not-started', description: 'D', _sourceFile: 'todos.q1.todo.yaml',
    tags: ['only-tag'], dependencies: ['d1'], blocked_by: ['x1'],
    references: [{ path: 'a.md' }], decisions: [{ summary: 's', decision_needed: 'Which?' }],
};

describe('removing the last entry of a list field', () => {
    test('QTLC-1: the last badge and the last tag', async (t) => {
        const { w, d, posted } = setup(t);
        w.qtRenderDetail(JSON.parse(JSON.stringify(TODO)));
        const removeBadge = async (cat: string, id: string): Promise<Win> => {
            const x = d.querySelector(`.qt-badge-remove[data-qt-badge-cat="${cat}"][data-qt-badge-id="${id}"]`);
            assert.ok(x, `the × of ${cat} ${id}`);
            x.dispatchEvent(new w.Event('click', { bubbles: true }));
            await wait(700);
            return lastSave(posted).updates;
        };
        let u = await removeBadge('blocked-by', 'x1');
        assert.deepEqual(u.blocked_by, [], 'blocked_by sent empty');
        assert.deepEqual(u.dependencies, ['d1'], 'the others as they are');
        u = await removeBadge('deps', 'd1');
        assert.deepEqual([u.dependencies, u.blocked_by], [[], []]);
        const tagX = d.querySelector('#qt-d-tags .qt-remove-tag[data-qt-tag="only-tag"]');
        assert.ok(tagX, 'the tag chip\'s ×');
        tagX.dispatchEvent(new w.Event('click', { bubbles: true }));
        await wait(700);
        u = lastSave(posted).updates;
        assert.deepEqual(u.tags, [], 'tags sent empty');
        assert.equal(lastSave(posted).todoId, 't1');
    });

    test('QTLC-2: references, decisions, and a todo without lists', (t) => {
        const { w } = setup(t);
        w.qtRenderDetail(JSON.parse(JSON.stringify(TODO)));
        w.eval('qtFormRefs = []; qtFormDecisions = [];');
        const u = JSON.parse(w.eval('JSON.stringify(qtCollectFormData())'));
        assert.deepEqual([u.references, u.decisions], [[], []]);
        w.qtRenderDetail({ id: 't2', title: 'Bare', status: 'not-started', description: 'D' });
        const bare = JSON.parse(w.eval('JSON.stringify(qtCollectFormData())'));
        for (const k of ['tags', 'dependencies', 'blocked_by', 'references', 'decisions']) { assert.deepEqual(bare[k], [], k); }
    });

    test('QTLC-3: the new-todo form sends nothing for its empty lists', (t) => {
        const { w } = setup(t);
        w.qtRenderDetail(JSON.parse(JSON.stringify(TODO)));
        w.qtShowNewTodoForm('n1');
        const u = JSON.parse(w.eval('JSON.stringify(qtCollectFormData())'));
        for (const k of ['tags', 'dependencies', 'blocked_by', 'references', 'decisions']) { assert.equal(has(u, k), false, `${k} not sent`); }
    });
});
