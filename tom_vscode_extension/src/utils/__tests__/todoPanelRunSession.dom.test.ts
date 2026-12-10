/**
 * The todo panel without a run and a session of its own (vscimpb139; media/questTodoPanel), in both quest todo
 * views — the @TOM sidebar's QUEST TODOS (a fixed quest) and @WS › Quest TODO (the quest select) — in a JSDOM
 * running the real script. Where an item goes is asked when it is queued or sent (the host's queue-target flow).
 *
 *   TD-1 the top bar has no session button and no Run select; the Done notification toggle and the template button
 *        stay; the view asks for the toggle's state (qtGetDoneNotification), not for a run and session
 *   TD-2 the todo detail's Run row has Send, Queue and Queue as todo item, without a session or a run, and their
 *        tooltips say the host asks where
 *   TD-3 the host's qtDoneNotification sets the toggle; the buttons post their messages with no run or session
 *   TD-4 the default queue buttons (vscimpb151): the bar's default Save to Queue first, then the one that asks; the
 *        detail's default queue button first; both post `defaultTarget: true`; the detail's buttons are icon buttons
 *   TD-5 the queue-place switch and the Fresh toggle: in the bar before the queue buttons and as the first two buttons
 *        of a todo's Run row; a click posts qtSetQueueToggle and shows on every copy; the host's qtQueueToggles sets
 *        them. The switch (vscimpb181) goes end → top → next → end, its icon the place (the numbered list, the arrow
 *        up, the arrow up to a point), pressed for top and next, the tooltip naming the state and what a click does;
 *        Fresh is a pressed toggle; the tooltips say what they do
 *   TD-6 a group todo's Run row ends with two GROUP item buttons (after Start process…): in the default run (`defaultTarget: true`) and
 *        with options, both posting qtQueueTodoGroup; a plain todo has none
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

const VIEWS: Array<[string, Record<string, unknown>]> = [
    ['QUEST TODOS (sidebar)', { mode: 'fixed-file', fixedQuestId: 'q1', hideQuestSelect: true, hideFileSelect: false }],
    ['@WS › Quest TODO', {}],
];

function setup(t: { after(fn: () => void): void }, config: Record<string, unknown>): { w: Win; posted: Win[] } {
    const dom = new JSDOM(`<body>${media('questTodoPanel', 'fragment.html')}</body>`, { runScripts: 'outside-only' });
    const w = dom.window as Win;
    t.after(() => w.close());
    const posted: Win[] = [];
    w.vscode = { postMessage: (m: Win) => posted.push(JSON.parse(JSON.stringify(m))), getState: () => undefined, setState: () => undefined };
    w.eval(`var qtViewConfig = ${JSON.stringify(config)};\n` + media('shared', 'mdOverlay.js') + media('questTodoPanel', 'grouping.js') + media('questTodoPanel', 'main.js'));
    w.eval("qtCurrentQuestId = 'q1';");
    return { w, posted };
}

for (const [name, config] of VIEWS) {
    describe(`todo panel without run and session — ${name}`, () => {
        test('TOPARU-1: the top bar', (t) => {
            const { w, posted } = setup(t, config);
            const bar = w.document.querySelector('.qt-top-chat-group');
            assert.ok(bar, 'the bar\'s send group');
            assert.equal(w.document.querySelector('.qt-run-session, .qt-run-select, [data-qt-pick-session]'), null, 'no session button, no Run select');
            assert.ok(bar.querySelector('#qt-done-notification'), 'the Done notification toggle stays');
            assert.ok(bar.querySelector('#qt-template-btn'), 'the template button stays');
            assert.ok(posted.some((m) => m.type === 'qtGetDoneNotification'));
            assert.equal(posted.some((m) => m.type === 'qtGetRunSession'), false);
        });

        test('TOPARU-2: the detail\'s Run row', (t) => {
            const { w } = setup(t, config);
            w.qtRenderDetail({ id: 'a1', title: 'A', status: 'not-started', _sourceFile: 'todos.q1.todo.yaml' });
            const row = w.document.querySelector('#qt-detail-pane .qt-todo-buttons');
            assert.ok(row);
            assert.equal(row.querySelector('.qt-run-session, .qt-run-select, .qt-session-btn'), null);
            const chat = row.querySelector('.qt-todo-btn[data-qt-todo-btn="chat"]');
            const queue = row.querySelector('.qt-todo-btn[data-qt-todo-btn="queue"]');
            assert.ok(chat && queue && row.querySelector('.qt-queue-item-detail-btn'));
            assert.match(chat.title, /a free session of this window \(asked for\)/);
            assert.match(queue.title, /asks the quest, run and free session \(at the end, the top or next as the queue-place switch says\)/);
            assert.doesNotMatch(row.innerHTML, /panel(&#39;|')s session and run/);
        });

        test('TOPARU-3: the toggle\'s state and the buttons\' messages', (t) => {
            const { w, posted } = setup(t, config);
            w.qtHandleMessage({ type: 'qtDoneNotification', on: false });
            assert.equal(w.document.getElementById('qt-done-notification').getAttribute('aria-pressed'), 'false');
            w.qtHandleMessage({ type: 'qtDoneNotification', on: true });
            assert.equal(w.document.getElementById('qt-done-notification').getAttribute('aria-pressed'), 'true');
            w.qtRenderDetail({ id: 'a1', title: 'A', status: 'not-started', _sourceFile: 'todos.q1.todo.yaml' });
            posted.length = 0;
            w.document.querySelector('.qt-todo-btn[data-qt-todo-btn="queue"]').click();
            const msg = posted.find((m) => m.type === 'qtTodoButton');
            assert.ok(msg, 'the Queue button posts qtTodoButton');
            assert.equal(msg.target, 'queue');
            assert.equal('run' in msg || 'session' in msg, false, 'no run or session: the host asks');
        });

        test('TOPARU-4: the default queue buttons', (t) => {
            const { w, posted } = setup(t, config);
            const bar = w.document.querySelector('.qt-top-chat-group');
            const ids = [...bar.querySelectorAll('button')].map((b: Win) => b.id).filter(Boolean);
            assert.ok(ids.indexOf('qt-btn-add-queue-default') >= 0 && ids.indexOf('qt-btn-add-queue-default') < ids.indexOf('qt-btn-add-queue'), ids.join(', '));
            w.qtRenderDetail({ id: 'a1', title: 'A', status: 'not-started', _sourceFile: 'todos.q1.todo.yaml' });
            const row = w.document.querySelector('#qt-detail-pane .qt-todo-buttons');
            const kinds = [...row.querySelectorAll('.qt-todo-btn')].map((b: Win) => b.getAttribute('data-qt-todo-btn'));
            assert.deepEqual(kinds, ['queueDefault', 'chat', 'queue'], 'the default queue button first');
            for (const b of row.querySelectorAll('button')) { assert.equal((b as Win).textContent.trim(), '', 'icon only'); }
            posted.length = 0;
            row.querySelector('[data-qt-todo-btn="queueDefault"]').click();
            const msg = posted.find((m) => m.type === 'qtTodoButton');
            assert.deepEqual([msg.target, msg.defaultTarget], ['queue', true]);
            posted.length = 0;
            w.qtSelectedTodoId = 'a1';
            w.document.getElementById('qt-btn-add-queue-default').click();
            const bm = posted.find((m) => m.type === 'qtAddCurrentTodoToQueue');
            assert.ok(bm, posted.map((m) => m.type).join(', '));
            assert.deepEqual([bm.todoId, bm.defaultTarget], ['a1', true]);
        });

        test('TOPARU-5: the queue-place switch and the Fresh toggle', (t) => {
            const { w, posted } = setup(t, config);
            const bar = w.document.querySelector('.qt-top-chat-group');
            const order = [...bar.querySelectorAll('button')].map((b: Win) => b.getAttribute('data-qt-queue-toggle') || b.id);
            assert.ok(order.indexOf('place') >= 0 && order.indexOf('place') < order.indexOf('fresh') && order.indexOf('fresh') < order.indexOf('qt-btn-add-queue-default'), order.join(', '));
            w.qtRenderDetail({ id: 'a1', title: 'A', status: 'not-started', _sourceFile: 'todos.q1.todo.yaml' });
            const row = w.document.querySelector('#qt-detail-pane .qt-todo-buttons');
            const rowButtons = [...row.querySelectorAll('button')] as Win[];
            assert.deepEqual(rowButtons.slice(0, 2).map((b) => b.getAttribute('data-qt-queue-toggle')), ['place', 'fresh'], 'the first buttons of the row');
            const places = (): Win[] => [...w.document.querySelectorAll('[data-qt-queue-toggle="place"]')];
            const freshs = (): Win[] => [...w.document.querySelectorAll('[data-qt-queue-toggle="fresh"]')];
            assert.equal(places().length, 2, 'the bar\'s and the row\'s');
            const expect = (place: string, icon: string, pressed: boolean, title: RegExp): void => {
                for (const b of places()) {
                    assert.equal(b.getAttribute('data-qt-place'), place, 'every copy');
                    assert.equal(b.getAttribute('aria-pressed'), pressed ? 'true' : 'false');
                    assert.equal(b.classList.contains('pressed'), pressed, 'pressed look for top and next');
                    assert.ok(b.querySelector('.' + icon), `${place}: ${icon}`);
                    assert.match(b.title, title);
                }
            };
            expect('end', 'codicon-list-ordered', false, /^Queue place: end — .* at the end of its run’s queue\. Click to switch to top \(/);
            const clicks: string[] = [];
            for (const [place, icon, title] of [
                ['top', 'codicon-arrow-up', /^Queue place: top — .* at the top of its run’s queue, behind the item running.* Click to switch to next \(/],
                ['next', 'codicon-debug-step-out', /^Queue place: next — .* between the iterations of a running loop\. Click to switch to end \(/],
                ['end', 'codicon-list-ordered', /^Queue place: end — /],
            ] as Array<[string, string, RegExp]>) {
                posted.length = 0;
                (clicks.length % 2 ? bar.querySelector('[data-qt-queue-toggle="place"]') : rowButtons[0]).click();
                clicks.push(place);
                assert.deepEqual(posted.find((m) => m.type === 'qtSetQueueToggle'), { type: 'qtSetQueueToggle', which: 'place', place });
                expect(place, icon, place !== 'end', title);
            }
            posted.length = 0;
            bar.querySelector('[data-qt-queue-toggle="fresh"]').click();
            assert.deepEqual(posted.find((m) => m.type === 'qtSetQueueToggle'), { type: 'qtSetQueueToggle', which: 'fresh', on: true });
            for (const b of freshs()) {
                assert.equal(b.getAttribute('aria-pressed'), 'true');
                assert.ok(b.classList.contains('pressed'));
                assert.match(b.title, /^Fresh: on — .* a new one-prompt session based on the session picked/);
            }
            // The host's state wins, and a row rendered afterwards shows it.
            w.qtHandleMessage({ type: 'qtQueueToggles', place: 'top', fresh: true });
            w.qtRenderDetail({ id: 'a2', title: 'B', status: 'not-started', _sourceFile: 'todos.q1.todo.yaml' });
            expect('top', 'codicon-arrow-up', true, /^Queue place: top/);
            for (const b of freshs()) { assert.equal(b.getAttribute('aria-pressed'), 'true'); }
            w.qtHandleMessage({ type: 'qtQueueToggles', place: 'end', fresh: false });
            expect('end', 'codicon-list-ordered', false, /^Queue place: end/);
            for (const b of freshs()) { assert.equal(b.classList.contains('pressed'), false); }
        });

        test('TOPARU-6: a group todo\'s GROUP item buttons', (t) => {
            const { w, posted } = setup(t, config);
            w.qtRenderDetail({ id: 'a1', title: 'A', status: 'not-started', _sourceFile: 'todos.q1.todo.yaml' });
            assert.equal(w.document.querySelectorAll('#qt-detail-pane .qt-group-item-btn').length, 0, 'a plain todo has none');
            w.qtRenderDetail({ id: 'g1', title: 'G', status: 'group', comprised_of: ['a1'], _sourceFile: 'todos.q1.todo.yaml' });
            const row = w.document.querySelector('#qt-detail-pane .qt-todo-buttons');
            const buttons = [...row.querySelectorAll('button')] as Win[];
            assert.equal(buttons.length, 9, 'the two toggles, the four run buttons, Start process…, the two group buttons');
            assert.ok(buttons[6].classList.contains('qt-start-process-btn'), 'Start process… behind the four run buttons (02b_rcy1c)');
            assert.deepEqual(buttons.slice(7).map((b) => b.getAttribute('data-qt-group-item')), ['default', 'ask'], 'the group buttons last');
            assert.match(buttons[7].title, /^Queue as group in the default run \(default@default\)/);
            assert.match(buttons[8].title, /^Queue as group with options: .* asks the quest, run and free session/);
            posted.length = 0;
            buttons[7].click();
            assert.deepEqual(posted.find((m) => m.type === 'qtQueueTodoGroup'), { type: 'qtQueueTodoGroup', questId: posted.find((m) => m.type === 'qtQueueTodoGroup').questId, todoId: 'g1', sourceFile: 'todos.q1.todo.yaml', defaultTarget: true });
            posted.length = 0;
            buttons[8].click();
            const asked = posted.find((m) => m.type === 'qtQueueTodoGroup');
            assert.deepEqual([asked.todoId, 'defaultTarget' in asked], ['g1', false], 'with options: the host asks');
        });
    });
}