/**
 * The PROCESS view on todo processes and a queue item's process state (release_cycles 02b_rcy3): the webviews
 * (media/processPanel/main.js, media/shared/queueEntryRenderFunctions.js) with the host's state stubbed.
 *
 *   FV-1 the header: the focus todo (id, title, quest, product, process, lane), its light and text; the pin button
 *        (pinned: unpin; followed: pin the shown one)
 *   FV-2 the todo picker: the todo processes grouped by lane, each with its position text and light, the focus selected
 *   FV-3 the lane part: the focus process's items with status, stage and how many are ahead; waiting in lane with
 *        `n` items ahead; running with the item's title; none queued, no lane part
 *   FV-5 the picker's product filter (the quest/product picker for the view's quest): one product's todos, the focus
 *        kept; the choice kept in the view's state
 *   FV-6 hidden runs and release lanes (as in the Prompt Queue): the run list and the todo picker leave out the hidden
 *        runs (`hiddenRuns` from the host) and the release lanes until the header's Hidden runs / Release lanes icon
 *        buttons are pressed; the window's run, the shown todo and a todo that needs you stay; the choices are kept in
 *        the view's state
 *   FV-4 a queue item of a todo process shows the todo, the position text and the light, with Open process; an item
 *        of no todo process keeps its plain position
 */

import test, { describe } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { JSDOM } from 'jsdom';

function readMedia(...parts: string[]): string {
    return readFileSync(join(__dirname, '..', '..', '..', 'media', ...parts), 'utf-8');
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Win = any;

function processView(t: { after(fn: () => void): void }): { window: Win; posted: Win[]; show(state: Record<string, unknown>): void } {
    const html = readMedia('processPanel', 'index.html').replace(/<script[\s\S]*?<\/script>/g, '');
    const dom = new JSDOM(html, { runScripts: 'outside-only' });
    const window = dom.window as Win;
    t.after(() => window.close());
    const posted: Win[] = [];
    let viewState: Win;
    window.acquireVsCodeApi = () => ({ postMessage: (m: Win) => posted.push(JSON.parse(JSON.stringify(m))), setState: (v: Win) => { viewState = v; }, getState: () => viewState });
    window.__INIT__ = {};
    window.eval(readMedia('processPanel', 'main.js'));
    const show = (state: Record<string, unknown>): void => {
        window.dispatchEvent(new window.MessageEvent('message', { data: { ...BASE, ...state } }));
    };
    return { window, posted, show };
}

const BASE = {
    type: 'state', quest: 'q', run: 'lane1', runs: [{ run: 'lane1', process: 'flow', position: 'P1', changed: null, current: true, subject: '' }],
    state: { process: 'flow', phase: 'p1', phaseIteration: 1, step: 'work', stepIteration: 1, substep: '', substepIteration: 1 },
    processes: [], levels: [], moves: [], definition: null, documents: [], problems: [], problem: null, queuedProcesses: [],
};
const FOCUS = { todoId: 'a1', title: 'Build the parser', quest: 'q', product: 'tom_uam', process: 'flow', owner: '', run: 'lane1', pinned: false, light: 'waiting', text: 'P1 › Work · waiting', detail: 'waiting in lane lane1, 2 items ahead', position: 'P1 › Work' };
const TODOS = [
    { todoId: 'a1', process: 'flow', owner: '', title: 'Build the parser', run: 'lane1', position: 'P1 › Work', text: 'P1 › Work · waiting', light: 'waiting', current: true, completed: false, queuedBy: '' },
    { todoId: 'b1', process: 'flow', owner: '', title: 'Write the docs', run: 'lane1', position: 'P1 › Plan', text: 'P1 › Plan · running', light: 'running', current: false, completed: false, queuedBy: '' },
    { todoId: 'c1', process: 'review', owner: '', title: 'Review it', run: 'lane2', position: 'R › Read', text: 'R › Read · needs you', light: 'needs-you', current: false, completed: false, queuedBy: '' },
];
const LANE = {
    run: 'lane1', running: null, ahead: 2,
    items: [
        { id: 's1', title: 'the step before', status: 'sent', stage: 'follow-up', ahead: 0 },
        { id: 'p1', title: 'P1 › Work prompt', status: 'pending', stage: '', ahead: 2 },
    ],
};

describe('the PROCESS view on todo processes', () => {
    test('PFV-1: the header', (t) => {
        const { window, posted, show } = processView(t);
        show({ todos: TODOS, focus: FOCUS, lane: LANE });
        const head = window.document.querySelector('.focus-head');
        assert.ok(head, 'the header');
        assert.match(head.textContent, /a1\s+Build the parser/);
        assert.match(head.querySelector('.fh-where').textContent, /q · product tom_uam · flow · lane lane1/);
        assert.match(head.querySelector('.fh-state').textContent, /P1 › Work · waiting — waiting in lane lane1, 2 items ahead/);
        assert.ok(head.querySelector('.light.light-waiting'), 'its light');
        const pin = head.querySelector('button.pin');
        assert.equal(pin.classList.contains('active'), false, 'followed');
        pin.click();
        assert.deepEqual(posted.at(-1), { type: 'selectTodo', todoId: 'a1', process: 'flow' }, 'the pin pins the shown one');
        show({ todos: TODOS, focus: { ...FOCUS, pinned: true }, lane: LANE });
        const pinned = window.document.querySelector('.focus-head button.pin.active');
        assert.match(pinned.title, /Pinned to this todo/);
        pinned.click();
        assert.deepEqual(posted.at(-1), { type: 'unpin' });
    });

    test('PFV-2: the todo picker grouped by lane', (t) => {
        const { window, posted, show } = processView(t);
        show({ todos: TODOS, focus: FOCUS, lane: LANE });
        const groups = [...window.document.querySelectorAll('#sel-todo optgroup')].map((g: Win) => [g.label, [...g.querySelectorAll('option')].map((o: Win) => o.textContent)]);
        assert.deepEqual(groups, [
            ['lane lane1', ['a1 — Build the parser · flow · P1 › Work · waiting', 'b1 — Write the docs · flow · P1 › Plan · running']],
            ['lane lane2', ['c1 — Review it · review · R › Read · needs you']],
        ]);
        const select = window.document.getElementById('sel-todo');
        assert.equal(select.value, 'a1|flow|', 'the focus selected');
        assert.equal(select.querySelector('option[value="b1|flow|"]').getAttribute('data-light'), 'running');
        select.value = 'c1|review|';
        select.dispatchEvent(new window.Event('change', { bubbles: true }));
        assert.deepEqual(posted.at(-1), { type: 'selectTodo', todoId: 'c1', process: 'review' });
    });

    test('PFV-5: the product filter', (t) => {
        const { window, show } = processView(t);
        const todos = TODOS.map((x) => ({ ...x, product: x.todoId === 'b1' ? 'tom_uam' : x.todoId === 'c1' ? 'other' : '' }));
        show({ todos, focus: FOCUS, lane: LANE, products: [{ id: 'tom_uam', name: 'Tom UAM' }, { id: 'other', name: 'Other' }] });
        const product = window.document.getElementById('sel-todo-product');
        assert.deepEqual([...product.options].map((o: Win) => o.textContent), ['The quest q', 'Product Tom UAM (tom_uam)', 'Product Other (other)']);
        product.value = 'tom_uam';
        product.dispatchEvent(new window.Event('change', { bubbles: true }));
        const shown = [...window.document.querySelectorAll('#sel-todo option')].map((o: Win) => o.value);
        assert.deepEqual(shown, ['a1|flow|', 'b1|flow|'], 'the product\'s todo, and the focus kept');
        assert.equal(window.document.getElementById('sel-todo-product').value, 'tom_uam');
    });

    test('PFV-6: hidden runs and release lanes', (t) => {
        const { window, show } = processView(t);
        const run = (name: string, current = false): Win => ({ run: name, process: '', position: '', changed: null, current, subject: '' });
        const todo = (id: string, lane: string, light = 'waiting'): Win => ({ ...TODOS[1], todoId: id, run: lane, light, current: false });
        const state = {
            runs: [run('lane1', true), run('planning'), run('quest-keeper'), run('mine'), run('rel-web-2_0_0')],
            hiddenRuns: ['planning', 'quest-keeper', 'mine'],
            todos: [TODOS[0], todo('h1', 'mine'), todo('h2', 'quest-keeper', 'needs-you'), todo('r1', 'rel-web-2_0_0')],
            focus: FOCUS, lane: LANE,
        };
        show(state);
        const d = window.document;
        const runs = (): string[] => [...d.querySelectorAll('.run-item .run-name')].map((x: Win) => x.textContent);
        const picked = (): string[] => [...d.querySelectorAll('#sel-todo option')].map((o: Win) => o.value.split('|')[0]);
        assert.deepEqual(runs(), ['lane1'], 'hidden runs and release lanes left out');
        assert.deepEqual(picked(), ['a1', 'h2'], 'the shown todo and one that needs you stay');
        const hiddenBtn = d.querySelector('.runs-head button[data-run-view="hidden"]');
        const relBtn = d.querySelector('.runs-head button[data-run-view="releases"]');
        assert.ok(hiddenBtn.querySelector('.codicon-eye-closed') && relBtn.querySelector('.codicon-rocket'), 'the Prompt Queue\'s icons');
        assert.match(hiddenBtn.title, /Hidden runs left out \(3/);
        assert.match(relBtn.title, /Release lanes left out \(1/);
        hiddenBtn.click();
        assert.deepEqual(runs(), ['lane1', 'planning', 'quest-keeper', 'mine']);
        assert.deepEqual(picked(), ['a1', 'h1', 'h2']);
        assert.equal(d.querySelector('.runs-head button[data-run-view="hidden"]').getAttribute('aria-pressed'), 'true');
        d.querySelector('.runs-head button[data-run-view="releases"]').click();
        assert.deepEqual(runs(), ['lane1', 'planning', 'quest-keeper', 'mine', 'rel-web-2_0_0']);
        assert.deepEqual(picked(), ['a1', 'h1', 'h2', 'r1']);
        // The choices survive a refresh.
        show(state);
        assert.equal(runs().length, 5);
        // The window's run is listed even when hidden.
        d.querySelector('.runs-head button[data-run-view="hidden"]').click();
        show({ ...state, runs: [run('lane1'), run('mine', true)] });
        assert.deepEqual(runs(), ['lane1', 'mine'], 'mine: hidden, but the window\'s run');
    });

    test('PFV-3: the lane part', (t) => {
        const { window, show } = processView(t);
        show({ todos: TODOS, focus: FOCUS, lane: LANE });
        const part = window.document.querySelector('.lane-part');
        assert.match(part.querySelector('.lp-waiting').textContent, /waiting in lane lane1, 2 items ahead/);
        const rows = [...part.querySelectorAll('.lp-item')].map((li: Win) => li.textContent.replace(/\s+/g, ' ').trim());
        assert.deepEqual(rows, ['sent follow-up the step before', 'pending P1 › Work prompt (2 ahead)']);
        const since = new Date(Date.now() - 3 * 60_000).toISOString();
        show({ todos: TODOS, focus: { ...FOCUS, light: 'running' }, lane: { ...LANE, ahead: 0, running: { title: 'P1 › Work prompt', since } } });
        assert.match(window.document.querySelector('.lp-running').textContent, /running — P1 › Work prompt \(3 min\)/);
        show({ todos: TODOS, focus: { ...FOCUS, light: 'idle' }, lane: null });
        assert.equal(window.document.querySelector('.lane-part'), null, 'nothing queued: no lane part');
    });
});

function queueEditor(t: { after(fn: () => void): void }, items: unknown[]): { window: Win; posted: Win[] } {
    const html = readMedia('queueEditor', 'index.html').replace(/<script[\s\S]*?<\/script>/g, '');
    const dom = new JSDOM(html, { runScripts: 'outside-only' });
    const window = dom.window as Win;
    t.after(() => window.close());
    const posted: Win[] = [];
    window.acquireVsCodeApi = () => ({ postMessage: (m: Win) => posted.push(JSON.parse(JSON.stringify(m))), setState: () => undefined, getState: () => undefined });
    window.__INIT__ = {
        state: { items, autoSend: false },
        queueDefaultPickerHtml: '<select id="queueDefault-transport-profile"></select>',
        addFormPickerHtml: '<select id="addForm-transport-profile"></select>',
    };
    window.eval([
        readMedia('shared', 'queueEntryUtils.js'),
        readMedia('shared', 'queueEntryRenderFunctions.js'),
        readMedia('shared', 'queueEntryMessageHandlers.js'),
        readMedia('queueEditor', 'main.js'),
    ].join('\n;\n'));
    return { window, posted };
}

describe('a queue item\'s process state', () => {
    test('PFV-4: the state line and Open process', (t) => {
        const base = { type: 'normal', template: '(None)', createdAt: '2026-12-09T10:00:00.000Z', expandedText: 'x' };
        const run = { quest: 'q', todoId: 'a1', process: 'flow', state: { process: 'flow', phase: 'p1', phaseIteration: 1, step: 'work', stepIteration: 1, substep: '', substepIteration: 1, completed: false } };
        const { window, posted } = queueEditor(t, [
            { ...base, id: 'p', status: 'pending', originalText: 'step prompt', processRun: run, processPosition: 'q: P1 › Work',
                processState: { todoId: 'a1', process: 'flow', owner: '', text: 'P1 › Work · waiting', light: 'waiting', detail: 'waiting in lane lane1, 2 items ahead' } },
            { ...base, id: 'x', status: 'pending', originalText: 'older', processRun: { ...run, todoId: undefined }, processPosition: 'q: P1 › Work' },
        ]);
        const headers = [...window.document.querySelectorAll('.queue-item .item-header')];
        const state = headers[0].querySelector('.process-state');
        assert.ok(state.classList.contains('light-waiting'), 'its light');
        assert.equal(state.textContent, '[⚙ a1: P1 › Work · waiting]');
        assert.match(state.title, /The process flow on todo a1: P1 › Work · waiting — waiting in lane lane1, 2 items ahead/);
        // Inline handlers do not run in this JSDOM: the button names the function, which is called as the click would.
        assert.equal(headers[0].querySelector('button.process-open').getAttribute('onclick'), "openItemProcess('p')");
        window.openItemProcess('p');
        assert.deepEqual(posted.at(-1), { type: 'openItemProcess', id: 'p' });
        assert.match(headers[1].textContent, /\[⚙ q: P1 › Work\]/, 'an item of no todo process keeps its position');
        assert.equal(headers[1].querySelector('.process-state'), null);
    });
});
