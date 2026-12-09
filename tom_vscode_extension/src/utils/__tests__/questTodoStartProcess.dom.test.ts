/**
 * *Start process…* in the todo panel (and the todo editor, which runs the same script): media/questTodoPanel/main.js,
 * release_cycles 02b_rcy1c, the host stubbed.
 *
 *   QSP-1 the todo detail's Run row has the button; a click asks the host for the processes of the todo
 *   QSP-2 the host's choices show in an overlay through the shared two-level picker (categories as sections), a process
 *         on the todo already disabled, a state-only one marked; a pick asks the host to start it and closes the overlay;
 *         Close closes it without a message
 *   QSP-3 the host composes the picker into the todo script, and handles both messages
 */

import test, { describe } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { JSDOM } from 'jsdom';

const ROOT = join(__dirname, '..', '..', '..');
const media = (...parts: string[]): string => readFileSync(join(ROOT, 'media', ...parts), 'utf-8');

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Win = any;

function setup(t: { after(fn: () => void): void }): { w: Win; posted: Win[] } {
    const dom = new JSDOM(`<body>${media('questTodoPanel', 'fragment.html')}</body>`, { runScripts: 'outside-only' });
    const w = dom.window as Win;
    t.after(() => w.close());
    const posted: Win[] = [];
    // A plain copy: the window's objects are of another realm.
    w.vscode = { postMessage: (m: Win) => posted.push(JSON.parse(JSON.stringify(m))), getState: () => undefined, setState: () => undefined };
    w.eval('var qtViewConfig = {};\n' + media('shared', 'processPicker.js') + media('questTodoPanel', 'grouping.js') + media('questTodoPanel', 'main.js'));
    // A saved todo open in the detail view, its Run row drawn.
    w.eval(`qtDetailTodo = { id: 't1', title: 'One', status: 'in-progress' }; qtCurrentQuestId = 'q1';`);
    const host = w.document.createElement('div');
    host.innerHTML = w.qtTodoButtonsRow(w.qtDetailTodo);
    w.document.body.appendChild(host);
    return { w, posted };
}

describe('todo panel: Start process…', () => {
    test('QSP-1: the button asks for the processes', (t) => {
        const { w, posted } = setup(t);
        const btn = w.document.querySelector('.qt-start-process-btn');
        assert.ok(btn, 'in the Run row');
        assert.match(btn.getAttribute('title'), /^Start process…: start a process on this todo/);
        btn.dispatchEvent(new w.MouseEvent('click', { bubbles: true }));
        assert.deepEqual(posted.filter((m) => m.type === 'qtGetStartProcesses'), [{ type: 'qtGetStartProcesses', questId: 'q1', todoId: 't1' }]);
    });

    test('QSP-2: the picker, a pick, Close', (t) => {
        const { w, posted } = setup(t);
        w.qtHandleMessage({
            type: 'qtStartProcessChoices', questId: 'q1', todoId: 't1', processes: [
                { id: 'design', name: 'Design', categories: ['todo-execution'], kind: 'process' },
                { id: 'review', name: 'Review', categories: ['user-process'], kind: 'process', started: true },
                { id: 'tracking', name: 'tracking', categories: [], kind: 'flow' },
            ],
        });
        const box = w.document.getElementById('qt-start-process');
        assert.ok(box, 'the overlay');
        assert.match(box.querySelector('.qt-sp-head').textContent, /Start a process on t1/);
        const sections = [...box.querySelectorAll('.tom-pp-section')].map((s: Win) => s.getAttribute('data-section'));
        assert.deepEqual(sections, ['todo-execution', 'user-process', 'other'], 'the shared picker: categories as sections');
        const row = (id: string): Win => box.querySelector(`.qt-sp-row[data-qt-sp-process="${id}"]`);
        assert.equal(row('review').disabled, true, 'started on the todo already');
        assert.match(row('tracking').textContent, /state-only/);
        row('review').dispatchEvent(new w.MouseEvent('click', { bubbles: true }));
        assert.equal(posted.filter((m) => m.type === 'qtStartProcess').length, 0, 'a disabled row starts nothing');
        row('design').dispatchEvent(new w.MouseEvent('click', { bubbles: true }));
        assert.deepEqual(posted.filter((m) => m.type === 'qtStartProcess'), [{ type: 'qtStartProcess', questId: 'q1', todoId: 't1', process: 'design' }]);
        assert.equal(w.document.getElementById('qt-start-process'), null, 'closed after the pick');
        w.qtHandleMessage({ type: 'qtStartProcessChoices', questId: 'q1', todoId: 't1', processes: [] });
        w.document.querySelector('.qt-sp-close').dispatchEvent(new w.MouseEvent('click', { bubbles: true }));
        assert.equal(w.document.getElementById('qt-start-process'), null, 'Close');
        assert.equal(posted.filter((m) => m.type === 'qtStartProcess').length, 1);
    });

    test('QSP-3: the host', () => {
        const host = readFileSync(join(ROOT, 'src', 'handlers', 'questTodoPanel-handler.ts'), 'utf-8');
        assert.match(host, /readMediaText\('shared', 'processPicker\.js'\)/, 'the picker composed into the todo script');
        assert.match(host, /case 'qtGetStartProcesses': \{[\s\S]{0,1200}post\(\{ type: 'qtStartProcessChoices', questId, todoId, processes \}\)/);
        assert.match(host, /case 'qtStartProcess': \{[\s\S]{0,800}startProcessFlow\(ports, LIVE_START_PROCESS_UI, lanes, \{ questId, todoId, process: processId \}\)/);
    });
});
