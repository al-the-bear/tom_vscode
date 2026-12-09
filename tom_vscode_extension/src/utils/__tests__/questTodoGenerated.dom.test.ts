/**
 * The todo panel and the generated wrappers (media/questTodoPanel/main.js, collab_execution 04_cex6).
 *
 *   QTG-1 a generated group is hidden by default (the "hide generated" toggle pressed); toggled, it shows with its
 *         auto badge; the choice is kept with the panel's state
 *   QTG-2 the list row's data (todoListItem) carries `generated`
 */

/* eslint-disable @typescript-eslint/naming-convention -- the todo schema's YAML keys */
import test, { describe } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { JSDOM } from 'jsdom';

import { todoListItem } from '../todoListItem.js';

function media(...parts: string[]): string {
    return readFileSync(join(__dirname, '..', '..', '..', 'media', ...parts), 'utf-8');
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Win = any;

function setup(t: { after(fn: () => void): void }): { w: Win; posted: Win[] } {
    const dom = new JSDOM(`<body>${media('questTodoPanel', 'fragment.html')}</body>`, { runScripts: 'outside-only' });
    const w = dom.window as Win;
    t.after(() => w.close());
    const posted: Win[] = [];
    w.vscode = { postMessage: (m: Win) => posted.push(m), getState: () => undefined, setState: () => undefined };
    w.eval('var qtViewConfig = {};\n' + media('questTodoPanel', 'grouping.js') + media('questTodoPanel', 'main.js'));
    return { w, posted };
}

const todos = [
    { id: 'auto_akbc-t1', title: 'One (group around t1)', status: 'group', comprised_of: ['t1'], generated: true },
    { id: 't1', title: 'One', status: 'in-progress' },
];

describe('todo panel: generated wrappers', () => {
    test('QTG-1: hidden by default, shown with the auto badge', (t) => {
        const { w, posted } = setup(t);
        w.eval(`qtTodos = ${JSON.stringify(todos)}; qtGroupByPrefix = false;`);
        w.qtRenderList();
        const ids = (): string[] => [...w.document.querySelectorAll('.qt-todo-item')].map((e: Win) => e.getAttribute('data-qt-id'));
        assert.deepEqual(ids(), ['t1'], 'hidden by default');
        const btn = w.document.getElementById('qt-btn-hide-generated');
        assert.equal(btn.getAttribute('aria-pressed'), 'true');
        btn.dispatchEvent(new w.Event('click'));
        assert.equal(btn.getAttribute('aria-pressed'), 'false');
        assert.deepEqual(ids().sort(), ['auto_akbc-t1', 't1']);
        const badge = w.document.querySelector('.qt-todo-item[data-qt-id="auto_akbc-t1"] .qt-auto-badge');
        assert.equal(badge.textContent, 'auto');
        assert.equal(w.document.querySelector('.qt-todo-item[data-qt-id="t1"] .qt-auto-badge'), null);
        const saved = posted.filter((m) => m.type === 'qtSaveState').pop();
        assert.equal(saved.state.hideGenerated, false, 'kept with the panel state');
        // Restored from the state.
        w.qtHandleMessage({ type: 'qtState', state: { hideGenerated: true } });
        assert.equal(btn.getAttribute('aria-pressed'), 'true');
    });

    test('QTG-2: the row data', () => {
        assert.equal(todoListItem({ id: 'w', description: '', status: 'group', generated: true } as never, 'f').generated, true);
        assert.equal(todoListItem({ id: 't', description: '', status: 'open' } as never, 'f').generated, undefined);
    });
});
