/**
 * Queued todos (src/utils/todoQueueMarks.ts, QM-*).
 *
 *   QM-1 an item's todo id pattern: its own todoIdPattern, else a `<prefix>*` repeat count, else none
 *   QM-2 a pattern names a todo: an exact id whatever its status; `<prefix>*` the open todos with that prefix;
 *        several, comma-separated
 *   QM-3 the status rank is the queue editor's (statusSortRank in media/shared/queueEntryUtils.js), status by status
 *   QM-4 the numbers are the `#N` the queue editor shows each item with (its list rendered in jsdom)
 *   QM-5 the marks: only items that have not finished, every one that names the todo, ascending; `walks: false`
 *        keeps the exact ids only; the tooltip names the first and the others
 *   QM-6 the todo panel: a queued todo's row shows `⏵#N` with the tooltip; a group with queued todos shows the
 *        first number on its header (collapsed groups hide the rows), the tooltip naming every item and how many
 *        of its todos; `qtQueueChanged` loads the list again
 *   QM-7 each run tab numbers its own items from #1, as the editor does; the marks carry the run, the default
 *        run's items first; an item finishing moves the numbers behind it up, so the signature the panel is told
 *        on changes
 *   QM-8 the todo panel names the run of an item outside the default run (`chg1 #1`), on the row and the group
 *   QM-9 (rmcfollow13) a run with a sending (or chat) item lists it first and its parked items (`waiting`, `retry`,
 *        `error`) after it in queue order; a run without one keeps its parked items at its head; each run by its own
 *        rule; `decision-needed` stays at the head — the extension's order, its webview twin (queueDisplayRankFn in
 *        media/shared/queueEntryUtils.js) and the queue editor's list (jsdom) agree
 *   QM-10 (rmcfollow17) the pending and held items of a run with a held item are listed in queue order (a held item
 *        moved below a pending one is listed below it), an item in front of the first held one above it; the
 *        extension's numbers and the webview twin agree
 *   QM-11 (leasewait1) the todos queue items wait at for leases: the waiting claim's todo (or a TODO item's own) and, for a
 *        GROUP walk or a group process, its group, with the holders; an item not held for the wait marks nothing; the
 *        todo panel's row shows ⏳🔒 with that line; the resume note of a handed-over claim names what is claimed and
 *        what is not protected
 */

import test, { describe } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import * as vm from 'node:vm';
import { JSDOM } from 'jsdom';

import {
    queueDisplayNumbers, queueDisplayRank, queuedTodoPatterns, statusSortRank, todoIdPatternMatches, todoIdPatternOf, todoLeaseWaits, todoQueueMarkEntries, todoQueueMarks, todoQueueMarkTitle,
} from '../todoQueueMarks.js';
import { leaseHandOverResumeNote } from '../../services/queueLeases.js';

const ROOT = join(__dirname, '..', '..', '..');
const media = (...p: string[]): string => readFileSync(join(ROOT, 'media', ...p), 'utf-8');
const STATUSES = ['decision-needed', 'error', 'retry', 'waiting', 'interrupted', 'sending', 'chat', 'pending', 'staged', 'sent', 'chat-sent', 'odd'];

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Win = any;

describe('queued todos', () => {
    test('QM-1: the pattern of an item', () => {
        assert.equal(todoIdPatternOf({ todoIdPattern: 'chat9_akiq-x' }), 'chat9_akiq-x');
        assert.equal(todoIdPatternOf({ repeatCount: 'chat*' }), 'chat*', 'a group walk');
        assert.equal(todoIdPatternOf({ repeatCount: ' chat* ', todoIdPattern: '' }), 'chat*');
        assert.equal(todoIdPatternOf({ repeatCount: 3 }), undefined);
        assert.equal(todoIdPatternOf({ repeatCount: '*' }), undefined, 'a bare * names no prefix');
        assert.equal(todoIdPatternOf({ repeatCount: 'chat*', todoIdPattern: 'other1' }), 'other1', 'its own field first');
    });

    test('QM-2: which todos a pattern names', () => {
        assert.equal(todoIdPatternMatches('chat9', { id: 'chat9', status: 'completed' }), true, 'an exact id, whatever its status');
        assert.equal(todoIdPatternMatches('chat9', { id: 'chat90' }), false);
        assert.equal(todoIdPatternMatches('chat*', { id: 'chat10_x', status: 'not-started' }), true);
        assert.equal(todoIdPatternMatches('chat*', { id: 'chat10_x', status: 'completed' }), false, 'a walk passes closed todos');
        assert.equal(todoIdPatternMatches('chat*', { id: 'chat10_x', status: 'cancelled' }), false);
        assert.equal(todoIdPatternMatches('chat*', { id: 'other' }), false);
        assert.equal(todoIdPatternMatches('a1, b2', { id: 'b2' }), true, 'several');
    });

    test('QM-3: the editor\'s status rank', () => {
        const context: Record<string, unknown> = {};
        vm.createContext(context);
        vm.runInContext(media('shared', 'queueEntryUtils.js'), context);
        const webviewRank = context.statusSortRank as (s: string) => number;
        for (const status of STATUSES) {
            assert.equal(statusSortRank(status), webviewRank(status), status);
        }
    });

    test('QM-4: the numbers the queue editor shows', () => {
        const at = (m: number): string => new Date(Date.UTC(2026, 10, 9, 10, m)).toISOString();
        const base = { type: 'normal', transport: 'copilot', template: '(None)', expandedText: '', prePrompts: [], followUps: [] };
        const items = [
            { ...base, id: 's1', status: 'sent', createdAt: at(1), originalText: 'prompt-alpha' },
            { ...base, id: 'p1', status: 'pending', createdAt: at(2), originalText: 'prompt-bravo' },
            { ...base, id: 'st', status: 'staged', createdAt: at(3), originalText: 'prompt-charlie' },
            { ...base, id: 'sd', status: 'sending', createdAt: at(4), originalText: 'prompt-delta' },
            { ...base, id: 'p2', status: 'pending', createdAt: at(5), originalText: 'prompt-echo' },
            { ...base, id: 's2', status: 'sent', createdAt: at(6), originalText: 'prompt-foxtrot' },
            { ...base, id: 'dn', status: 'decision-needed', createdAt: at(7), originalText: 'prompt-golf' },
        ];
        const html = media('queueEditor', 'index.html').replace(/<script[\s\S]*?<\/script>/g, '');
        const w = new JSDOM(html, { runScripts: 'outside-only' }).window as Win;
        try {
            w.acquireVsCodeApi = () => ({ postMessage: () => undefined, setState: () => undefined, getState: () => undefined });
            w.__INIT__ = { state: { items, autoSend: false, anthropicProfiles: [] }, queueDefaultPickerHtml: '', addFormPickerHtml: '' };
            w.eval([media('shared', 'mdOverlay.js'), media('shared', 'queueEntryUtils.js'), media('shared', 'queueEntryRenderFunctions.js'), media('shared', 'queueEntryMessageHandlers.js'), media('queueEditor', 'main.js')].join('\n;\n'));
            // Each item by its unique prompt text; its number from its header.
            const shown = new Map<string, number>();
            for (const el of w.document.querySelectorAll('.queue-item')) {
                const item = items.find((i) => (el.textContent ?? '').includes(i.originalText));
                const n = /#(\d+)/.exec(el.querySelector('.item-header')?.textContent ?? '');
                if (item && n) { shown.set(item.id, Number(n[1])); }
            }
            assert.equal(shown.size, items.length, 'every item numbered');
            assert.deepEqual(queueDisplayNumbers(items), shown);
        } finally {
            w.close();
        }
    });

    test('QM-5: the marks', () => {
        const items = [
            { id: 'walk', status: 'sending', repeatCount: 'chat*' },
            { id: 'one', status: 'pending', todoIdPattern: 'chat10' },
            { id: 'done', status: 'sent', todoIdPattern: 'chat11' },
            { id: 'two', status: 'staged', todoIdPattern: 'chat10,other1' },
        ];
        const todos = [
            { id: 'chat10', status: 'not-started' },
            { id: 'chat11', status: 'not-started' },
            { id: 'chat12', status: 'completed' },
            { id: 'other1' },
            { id: 'free' },
        ];
        const marks = todoQueueMarks(items, todos);
        assert.deepEqual(Object.fromEntries(marks), { chat10: [1, 2, 3], chat11: [1], other1: [3] }, 'the walk (#1), then #2 and #3; a finished item names nothing');
        const otherQuest = todoQueueMarks(items, todos, { walks: false });
        assert.deepEqual(Object.fromEntries(otherQuest), { chat10: [2, 3], other1: [3] }, 'another quest: exact ids only');
        assert.equal(todoQueueMarkTitle([2]), 'Queued: #2');
        assert.equal(todoQueueMarkTitle([1, 2, 3]), 'Queued: #1 (first), #2, #3');
        assert.equal(todoQueueMarks([], todos).size, 0);
    });

    test('QM-6: the todo panel row and its refresh', () => {
        const html = media('questTodoPanel', 'fragment.html');
        const w = new JSDOM(`<body>${html}</body>`, { runScripts: 'outside-only' }).window as Win;
        try {
            const posted: Array<Record<string, unknown>> = [];
            w.vscode = { postMessage: (m: Record<string, unknown>) => posted.push(m), setState: () => undefined, getState: () => undefined };
            w.eval('var qtViewConfig = {};\n' + media('questTodoPanel', 'grouping.js') + media('questTodoPanel', 'main.js'));
            // The views route every `qt*` message to qtHandleMessage (media/wsPanel/main.js and the todo editors).
            const fire = (data: Record<string, unknown>): void => { w.qtHandleMessage(data); };
            fire({ type: 'qtTodos', questId: 'q1', file: 'all', todos: [
                { id: 'chat10', title: 'Queued twice', status: 'not-started', sourceFile: 'todos.q1.todo.yaml', queued: [2, 5], queuedTitle: 'Queued: #2 (first), #5' },
                { id: 'free', title: 'Not queued', status: 'not-started', sourceFile: 'todos.q1.todo.yaml' },
            ] });
            const group = w.document.querySelector('.qt-group-header[data-qt-group="chat"] .qt-group-queued');
            assert.ok(group, 'the (collapsed) group shows it');
            assert.equal(group.textContent, '⏵#2');
            assert.equal(group.getAttribute('title'), 'Queued: #2 (first), #5 — 1 of 1 todos');
            w.eval("qtExpandedGroups['#chat'] = true;");
            w.qtRenderList();
            const mark = w.document.querySelector('[data-qt-id="chat10"] .qt-queued');
            assert.ok(mark, 'the queued todo is marked');
            assert.equal(mark.textContent, '⏵#2', 'the first item\'s number');
            assert.equal(mark.getAttribute('title'), 'Queued: #2 (first), #5', 'the tooltip names every one');
            assert.equal(w.document.querySelector('[data-qt-id="free"] .qt-queued'), null);
            posted.length = 0;
            fire({ type: 'qtQueueChanged' });
            assert.deepEqual(posted.filter((m) => m.type === 'qtGetTodos').length, 1, 'the list is loaded again');
        } finally {
            w.close();
        }
    });

    test('QM-7: numbers per run, and they move on', () => {
        const items = [
            { id: 'a', status: 'sending', todoIdPattern: 't1' },
            { id: 'b', status: 'pending', todoIdPattern: 't2' },
            { id: 'r1', status: 'pending', todoIdPattern: 't2', run: 'chg1' },
            { id: 'r2', status: 'pending', todoIdPattern: 't3', processRun: { run: 'chg1' } },
        ];
        assert.deepEqual(Object.fromEntries(queueDisplayNumbers(items)), { a: 1, b: 2, r1: 1, r2: 2 }, 'every run tab from #1');
        const todos = [{ id: 't1' }, { id: 't2' }, { id: 't3' }];
        assert.deepEqual(Object.fromEntries(todoQueueMarkEntries(items, todos)), {
            t1: [{ number: 1, run: 'default' }],
            t2: [{ number: 2, run: 'default' }, { number: 1, run: 'chg1' }],
            t3: [{ number: 2, run: 'chg1' }],
        });
        assert.equal(todoQueueMarkTitle(todoQueueMarkEntries(items, todos).get('t2')!), 'Queued: #2 (first), #1 (run chg1)');
        assert.deepEqual(Object.fromEntries(todoQueueMarks(items, todos)), { t1: [1], t2: [2, 1], t3: [2] });
        // The sending item finishes: the one behind it moves up, and the signature changes.
        const before = JSON.stringify(queuedTodoPatterns(items));
        const after = items.map((i) => (i.id === 'a' ? { ...i, status: 'sent' } : i));
        assert.deepEqual(Object.fromEntries(todoQueueMarks(after, todos)), { t2: [1, 1], t3: [2] });
        assert.notEqual(JSON.stringify(queuedTodoPatterns(after)), before);
    });

    test('QM-8: the run on the mark', () => {
        const html = media('questTodoPanel', 'fragment.html');
        const w = new JSDOM(`<body>${html}</body>`, { runScripts: 'outside-only' }).window as Win;
        try {
            w.vscode = { postMessage: () => undefined, setState: () => undefined, getState: () => undefined };
            w.eval('var qtViewConfig = {};\n' + media('questTodoPanel', 'grouping.js') + media('questTodoPanel', 'main.js'));
            w.qtHandleMessage({ type: 'qtTodos', questId: 'q1', file: 'all', todos: [
                { id: 'chg1', title: 'In a run', status: 'not-started', sourceFile: 'todos.q1.todo.yaml', queued: [1], queuedRuns: ['run7'], queuedTitle: 'Queued: #1 (run run7)' },
                { id: 'chg2', title: 'Default', status: 'not-started', sourceFile: 'todos.q1.todo.yaml', queued: [3], queuedRuns: ['default'], queuedTitle: 'Queued: #3' },
            ] });
            assert.equal(w.document.querySelector('.qt-group-header[data-qt-group="chg"] .qt-group-queued').textContent, '⏵#3', 'the default run first');
            w.eval("qtExpandedGroups['#chg'] = true;");
            w.qtRenderList();
            assert.equal(w.document.querySelector('[data-qt-id="chg1"] .qt-queued').textContent, '⏵run7 #1');
            assert.equal(w.document.querySelector('[data-qt-id="chg2"] .qt-queued').textContent, '⏵#3');
            assert.match(w.document.querySelector('.qt-group-header[data-qt-group="chg"] .qt-group-queued').getAttribute('title'), /^Queued: #3 \(first\), #1 \(run run7\) — 2 of 2 todos$/);
        } finally {
            w.close();
        }
    });

    test('QM-10: pending and held items in queue order', () => {
        type Item = { id: string; status: string; run?: string };
        const context: Record<string, unknown> = {};
        vm.createContext(context);
        vm.runInContext(media('shared', 'queueEntryUtils.js'), context);
        const twinRankFn = context.queueDisplayRankFn as (items: Item[]) => (item: Item) => number;
        const numbered = (items: Item[]): string[] => [...queueDisplayNumbers(items)].filter(([id]) => !id.startsWith('o')).sort((a, b) => a[1] - b[1]).map(([id]) => id);
        const twin = (items: Item[]): string[] => {
            const own = items.filter((i) => (i.run ?? 'default') === 'default');
            const rank = twinRankFn(own);
            return own.map((item, idx) => ({ item, idx })).sort((a, b) => rank(a.item) - rank(b.item) || a.idx - b.idx).map((x) => x.item.id);
        };
        const cases: Array<[Item[], string[]]> = [
            [[{ id: 'h1', status: 'decision-needed' }, { id: 'p1', status: 'pending' }, { id: 'h2', status: 'todo-blocked' }, { id: 'p2', status: 'pending' }], ['h1', 'p1', 'h2', 'p2']],
            [[{ id: 'p1', status: 'pending' }, { id: 'h1', status: 'todo-blocked' }, { id: 'o1', status: 'pending', run: 'r2' }, { id: 'p2', status: 'pending' }, { id: 'st', status: 'staged' }], ['p1', 'h1', 'p2', 'st']],
            [[{ id: 's0', status: 'sending' }, { id: 'p1', status: 'pending' }, { id: 'h1', status: 'decision-needed' }], ['s0', 'p1', 'h1']],
        ];
        for (const [items, expected] of cases) {
            assert.deepEqual(numbered(items), expected, 'the extension\'s numbers');
            assert.deepEqual(twin(items), expected, 'the webview twin');
        }
    });

    test('QM-9: a run that sends lists its running item first, its parked items after it', () => {
        type Item = { id: string; status: string; run?: string; createdAt?: string };
        const order = (items: Item[], run = 'default'): string[] => [...queueDisplayNumbers(items)]
            .filter(([id]) => (items.find((i) => i.id === id)!.run ?? 'default') === run)
            .sort((a, b) => a[1] - b[1]).map(([id]) => id);
        const context: Record<string, unknown> = {};
        vm.createContext(context);
        vm.runInContext(media('shared', 'queueEntryUtils.js'), context);
        const twinRankFn = context.queueDisplayRankFn as (items: Item[]) => (item: Item) => number;
        /** The webview twin's order of one run, as the editor sorts it (rank, then queue order). */
        const twinOrder = (items: Item[], run = 'default'): string[] => {
            const own = items.filter((i) => (i.run ?? 'default') === run);
            const rank = twinRankFn(own);
            return own.map((item, idx) => ({ item, idx })).sort((a, b) => rank(a.item) - rank(b.item) || a.idx - b.idx).map((x) => x.item.id);
        };
        // tom_secrets_manager, 2026-12-29: the walk sends (index 30), six walk items parked behind it (39–54).
        const report: Item[] = [
            { id: 'w39', status: 'waiting' }, { id: 'w42', status: 'waiting' }, { id: 'w45', status: 'waiting' },
            { id: 's30', status: 'sending' },
            { id: 'w48', status: 'waiting' }, { id: 'w51', status: 'waiting' }, { id: 'w54', status: 'waiting' },
            { id: 'p60', status: 'pending' },
        ];
        // The queue's array order: the sending item's index 30 comes first.
        const queued = [report[3], ...report.filter((i) => i.id !== 's30')];
        const expected = ['s30', 'w39', 'w42', 'w45', 'w48', 'w51', 'w54', 'p60'];
        assert.deepEqual(order(queued), expected, 'the sending item first, the waiting ones in queue order after it');
        assert.deepEqual(twinOrder(queued), expected, 'the webview twin');
        // A stopped run (parked and pending only): the parked ones at its head, as before.
        const stopped: Item[] = [{ id: 'p1', status: 'pending' }, { id: 'w1', status: 'waiting' }, { id: 'p2', status: 'pending' }];
        assert.deepEqual(order(stopped), ['w1', 'p1', 'p2']);
        assert.deepEqual(twinOrder(stopped), ['w1', 'p1', 'p2']);
        // A retry and an error beside a sending (or chat) item.
        for (const running of ['sending', 'chat']) {
            const mixed: Item[] = [{ id: 'e1', status: 'error' }, { id: 'r1', status: 'retry' }, { id: 'run', status: running }, { id: 'p1', status: 'pending' }];
            assert.deepEqual(order(mixed), ['run', 'e1', 'r1', 'p1'], running);
            assert.deepEqual(twinOrder(mixed), ['run', 'e1', 'r1', 'p1'], `${running} (twin)`);
        }
        // Two runs: each by its own rule.
        const two: Item[] = [
            { id: 'a-w', status: 'waiting', run: 'ra' }, { id: 'a-s', status: 'sending', run: 'ra' },
            { id: 'b-w', status: 'waiting', run: 'rb' }, { id: 'b-p', status: 'pending', run: 'rb' },
        ];
        assert.deepEqual([order(two, 'ra'), order(two, 'rb')], [['a-s', 'a-w'], ['b-w', 'b-p']]);
        assert.deepEqual([twinOrder(two, 'ra'), twinOrder(two, 'rb')], [['a-s', 'a-w'], ['b-w', 'b-p']]);
        // decision-needed stays at the head (it explains why its lane holds).
        const held: Item[] = [{ id: 'dn', status: 'decision-needed' }, { id: 's1', status: 'sending' }, { id: 'w1', status: 'waiting' }];
        assert.deepEqual(order(held), ['dn', 's1', 'w1']);
        assert.deepEqual(twinOrder(held), ['dn', 's1', 'w1']);
        // An item queued in front of the held head runs first (pefix2a), as before.
        const inFront: Item[] = [{ id: 's1', status: 'sending' }, { id: 'w1', status: 'waiting' }, { id: 'dn', status: 'decision-needed' }];
        assert.deepEqual(order(inFront), ['s1', 'dn', 'w1']);
        assert.deepEqual(twinOrder(inFront), ['s1', 'dn', 'w1']);
        // The ranks themselves are twins.
        for (const items of [queued, stopped, two, held, inFront]) {
            const rank = twinRankFn(items);
            for (const item of items) { assert.equal(queueDisplayRank(items)(item), rank(item), `${item.id} ranked alike`); }
        }
        // The queue editor's list (jsdom): the report's run as the editor draws it.
        const base = { type: 'normal', transport: 'anthropic', template: '(None)', expandedText: '', prePrompts: [], followUps: [], createdAt: '2026-12-29T07:00:00.000Z' };
        const drawn = queued.map((i) => ({ ...base, ...i, originalText: `prompt-${i.id}` }));
        const html = media('queueEditor', 'index.html').replace(/<script[\s\S]*?<\/script>/g, '');
        const w = new JSDOM(html, { runScripts: 'outside-only' }).window as Win;
        try {
            w.acquireVsCodeApi = () => ({ postMessage: () => undefined, setState: () => undefined, getState: () => undefined });
            w.__INIT__ = { state: { items: drawn, autoSend: true, anthropicProfiles: [] }, queueDefaultPickerHtml: '', addFormPickerHtml: '' };
            w.eval([media('shared', 'mdOverlay.js'), media('shared', 'queueEntryUtils.js'), media('shared', 'queueEntryRenderFunctions.js'), media('shared', 'queueEntryMessageHandlers.js'), media('queueEditor', 'main.js')].join('\n;\n'));
            const shown = [...w.document.querySelectorAll('.queue-item')].map((el: Win) => /prompt-([a-z]\d+)/.exec(el.textContent ?? '')?.[1]);
            assert.deepEqual(shown, expected, 'the editor draws the running item on top');
        } finally {
            w.close();
        }
    });

    test('QM-11: the todos waiting for leases', () => {
        const text = 'waiting for leases: git://github.com/o/r#busy/ held by q2/r9/t9 on bomber';
        const waits = todoLeaseWaits([
            { id: 'a', status: 'todo-blocked', repeatCount: 'group:q1/g1', leaseWork: { wait: { text, todo: 'm2' } } },
            { id: 'b', status: 'todo-blocked', repeatCount: 1, todoIdPattern: 't5', leaseWork: { wait: { text } } },
            { id: 'c', status: 'todo-blocked', repeatCount: 1, leaseWork: { group: 'pg', wait: { text, todo: 'p1' } } },
            { id: 'd', status: 'pending', repeatCount: 'group:q1/g9', leaseWork: { wait: { text, todo: 'x1' } } },
            { id: 'e', status: 'todo-blocked', repeatCount: 'w*' },
        ]);
        assert.deepEqual([...waits.entries()], [
            ['m2', 'Waits for leases: git://github.com/o/r#busy/ held by q2/r9/t9 on bomber'],
            ['g1', 'Waits for leases (at m2): git://github.com/o/r#busy/ held by q2/r9/t9 on bomber'],
            ['t5', 'Waits for leases: git://github.com/o/r#busy/ held by q2/r9/t9 on bomber'],
            ['p1', 'Waits for leases: git://github.com/o/r#busy/ held by q2/r9/t9 on bomber'],
            ['pg', 'Waits for leases (at p1): git://github.com/o/r#busy/ held by q2/r9/t9 on bomber'],
        ], 'a TODO item\'s own todo; a group walk\'s and a group process\'s group; nothing for an item not held for the wait');
        const w = new JSDOM('<body></body>', { runScripts: 'outside-only' }).window as Win;
        try {
            w.eval('var qtViewConfig = {};\n' + media('questTodoPanel', 'grouping.js') + media('questTodoPanel', 'main.js'));
            const box = w.document.createElement('div');
            box.innerHTML = w.qtLeaseWaitMark({ leaseWait: 'Waits for leases: busy/ held by q2/r9' });
            const mark = box.querySelector('.qt-lease-wait');
            assert.equal(mark.textContent, '⏳🔒');
            assert.equal(mark.getAttribute('title'), 'Waits for leases: busy/ held by q2/r9\n(Proceed anyway in the Prompt Queue)');
            assert.equal(w.qtLeaseWaitMark({}), '');
            assert.match(media('questTodoPanel', 'main.js'), /qtQueuedMark\(t\) \+\n\s+qtLeaseWaitMark\(t\) \+/, 'on the row, after the queue mark');
        } finally { w.close(); }
        assert.equal(leaseHandOverResumeNote({ resources: ['r#a', 'r#b'], reason: 'the schema' }, { notProtected: ['r#b'] }),
            '[Sent again after your lease claim was handed over to the queue (the schema): claimed now: r#a; not protected (the user chose Proceed anyway while another run holds them): r#b. ' +
            'Look at the note your previous turn ended with, your trail and the files, and go on from there; you may now edit these resources.]');
    });
});
