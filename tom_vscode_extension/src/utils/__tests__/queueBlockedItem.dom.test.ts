/**
 * A queue item held at a blocked todo in the Prompt Queue editor, and the todo panel's queue marks with a long run
 * name (media/shared/queueEntryRenderFunctions.js, media/queueEditor/main.js, media/questTodoPanel/main.js).
 *
 *   QB-1 the held item's header has Stop (back to staged), Continue (a walk or GROUP item: skipBlockedTodo) and Run
 *        anyway (runBlockedTodoAnyway); a single todo's has no Continue; the hint is black on the amber header
 *   QB-6 (pefix3) the hint reads `⛔ blocked by: <quest>/<id> (<status>)` — one blocker, two comma-separated, an old
 *        stored value naming a bare id; another reason `blocked until …`; the tooltip keeps the long form
 *   QB-8 (verblock1) an item held at a todo that waits for a published version: the hint names the version and the
 *        time of the check, and Check now posts checkVersionBlocks; an item held by a todo blocker has no Check now
 *   QB-2 the toolbar's Stop and Interrupt are enabled while the run has a held item
 *   QB-4 an item held at a todo's open decisions (decision-needed) has Stop (back to staged) and no Continue or Run
 *        anyway; a pending item has no Stop
 *   QB-3 a queue mark names a long run by its first 15 characters; the group header's label keeps its room
 *   QB-5 (pefix2a) a held head item offers the move-in-front controls: on the held item "Let the next pending item
 *        go first" (moveDown), on the pending items Move up and Send next (moveUp, moveToFront); an item placed in
 *        front of a held item is listed above it, the others below
 *   QB-7 (rmcfollow17) a held item has the position controls of a pending item: Move up, Move down (its tooltip: the
 *        next item goes first, the held item checks its todo again when it is the head) and Move to top; the first
 *        item of its lane (after the item sending) has no Move up and no Move to top, the last no Move down; the list
 *        shows the pending and held items in their stored order
 */

import test, { describe } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { JSDOM } from 'jsdom';

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Win = any;

const media = (...parts: string[]): string => readFileSync(join(__dirname, '..', '..', '..', 'media', ...parts), 'utf-8');

function editor(t: { after(fn: () => void): void }, items: unknown[]): { w: Win; posted: Win[] } {
    const html = media('queueEditor', 'index.html').replace(/<script[\s\S]*?<\/script>/g, '');
    const dom = new JSDOM(html, { runScripts: 'outside-only' });
    const w = dom.window as Win;
    t.after(() => w.close());
    const posted: Win[] = [];
    w.acquireVsCodeApi = () => ({ postMessage: (m: Win) => posted.push(JSON.parse(JSON.stringify(m))), setState: () => undefined, getState: () => ({}) });
    w.__INIT__ = {
        state: { items, autoSend: false, processRuns: ['default'], currentRun: 'default' },
        queueDefaultPickerHtml: '<select id="queueDefault-transport-profile"></select>',
        addFormPickerHtml: '<select id="addForm-transport-profile"></select>',
    };
    w.eval([media('shared', 'queueEntryUtils.js'), media('shared', 'queueEntryRenderFunctions.js'), media('shared', 'queueEntryMessageHandlers.js'), media('queueEditor', 'main.js')].join('\n;\n'));
    return { w, posted };
}

const base = { type: 'normal', template: '(None)', createdAt: '2026-11-19T10:00:00.000Z', run: 'default' };
const WALK = { ...base, id: 'w1', status: 'todo-blocked', originalText: 'walk', expandedText: 'walk', repeatCount: 'tj*', blockedOn: 'todo tj1_x waits for gate8 (in-progress)', blockedActions: { canSkip: true, canRunAnyway: true } };
const SINGLE = { ...base, id: 's1', status: 'todo-blocked', originalText: 'one', expandedText: 'one', todoIdPattern: 'tl1_x', blockedOn: 'todo tl1_x waits for gate8 (in-progress)', blockedActions: { canSkip: false, canRunAnyway: true } };

/** Run the handler of an inline onclick (JSDOM does not run inline handlers from the page's script scope). */
const click = (w: Win, el: Win): void => { w.eval(el.getAttribute('onclick')); };

describe('a held queue item', () => {
    test('QBI-1: its buttons and its hint', (t) => {
        const { w, posted } = editor(t, [WALK, SINGLE]);
        const header = (id: string): Win => w.document.querySelector(`.queue-item[data-id="${id}"] .status-bar`) ?? [...w.document.querySelectorAll('.queue-item')].find((e: Win) => e.innerHTML.includes(`'${id}'`)).querySelector('.status-bar');
        const walk = header('w1');
        const stop = walk.querySelector('.codicon-debug-stop');
        const skip = walk.querySelector('.codicon-debug-step-over');
        const anyway = walk.querySelector('.codicon-run-all');
        assert.ok(stop && skip && anyway, 'Stop, Continue and Run anyway');
        click(w, skip);
        click(w, anyway);
        click(w, stop);
        assert.deepEqual(posted.filter((m) => ['skipBlockedTodo', 'runBlockedTodoAnyway', 'setItemStatus'].includes(m.type)).map((m) => [m.type, m.id, m.status].filter(Boolean)),
            [['skipBlockedTodo', 'w1'], ['runBlockedTodoAnyway', 'w1'], ['setItemStatus', 'w1', 'staged']]);
        const single = header('s1');
        assert.equal(single.querySelector('.codicon-debug-step-over'), null, 'a single todo has no Continue');
        assert.ok(single.querySelector('.codicon-run-all'));
        assert.equal(walk.querySelector('.todo-blocked-badge').textContent, '[\u26d4 blocked by: gate8 (in-progress)]', 'an old stored value: the bare id as stored');
        assert.match(media('shared', 'queueEntryStyles.css'), /\.todo-blocked-badge \{ color: #000;/, 'black on the amber header');
    });

    test('QBI-2: Stop and Interrupt in the toolbar', (t) => {
        const { w } = editor(t, [WALK]);
        assert.equal(w.document.getElementById('stopActiveBtn').disabled, false);
        assert.match(w.document.getElementById('stopActiveBtn').title, /held at a blocked todo/);
        assert.equal(w.document.getElementById('interruptForContinuationBtn').disabled, false);
    });
});

describe('an item held at a version blocker', () => {
    test('QBI-8: the version in the hint, Check now', (t) => {
        const held = (id: string, blockedOn: string) => ({ ...base, id, status: 'todo-blocked', originalText: id, expandedText: id, repeatCount: `${id}*`, blockedOn, blockedActions: { canSkip: true, canRunAnyway: true } });
        const { w, posted } = editor(t, [
            held('ver', 'todo tv2_x is blocked until tom_x ≥ 1.121.0 — now 1.120.0 ✗ (checked 12:40)'),
            held('dep', 'todo tw1_x waits for q1/gate1 (in-progress)'),
        ]);
        const header = (id: string): Win => [...w.document.querySelectorAll('.queue-item')].find((e: Win) => e.innerHTML.includes(`'${id}'`)).querySelector('.status-bar');
        assert.equal(header('ver').querySelector('.todo-blocked-badge').textContent, '[\u26d4 blocked until tom_x ≥ 1.121.0 — now 1.120.0 ✗ (checked 12:40)]');
        const check = [...header('ver').querySelectorAll('button')].find((b: Win) => b.textContent === 'Check now');
        assert.ok(check, 'Check now beside the version blocker');
        w.eval(`(function (event) { ${check.getAttribute('onclick')} })({ stopPropagation: function () {} })`);
        assert.deepEqual(posted.filter((m) => m.type === 'checkVersionBlocks'), [{ type: 'checkVersionBlocks', id: 'ver' }]);
        assert.equal([...header('dep').querySelectorAll('button')].some((b: Win) => b.textContent === 'Check now'), false, 'none for a todo blocker');
    });
});

describe('an item held at open decisions', () => {
    test('QBI-4: its Stop', (t) => {
        const DECISION = { ...base, id: 'd1', status: 'decision-needed', originalText: 'walk', expandedText: 'walk', repeatCount: 'tk*' };
        const PENDING = { ...base, id: 'p1', status: 'pending', originalText: 'p', expandedText: 'p' };
        const { w, posted } = editor(t, [DECISION, PENDING]);
        const header = (id: string): Win => [...w.document.querySelectorAll('.queue-item')].find((e: Win) => e.innerHTML.includes(`'${id}'`)).querySelector('.status-bar');
        const stop = header('d1').querySelector('.codicon-debug-stop');
        assert.ok(stop, 'Stop');
        assert.equal(stop.getAttribute('title'), "Stop: move back to Staged (answer the todo's decisions and take it out of decision-needed — Answer done or another status —, then set the item to Pending to restart it). The item is released only once its todo has left decision-needed.");
        assert.equal(header('d1').querySelector('.codicon-debug-step-over'), null, 'no Continue');
        assert.equal(header('d1').querySelector('.codicon-run-all'), null, 'no Run anyway');
        assert.equal(header('p1').querySelector('.codicon-debug-stop'), null, 'a pending item has none');
        click(w, stop);
        assert.deepEqual(posted.filter((m) => m.type === 'setItemStatus').map((m) => [m.id, m.status]), [['d1', 'staged']]);
    });

    test('QBI-6: the blocked hint', (t) => {
        const held = (id: string, blockedOn: string) => ({ ...base, id, status: 'todo-blocked', originalText: id, expandedText: id, todoIdPattern: `${id}_x`, blockedOn, blockedActions: { canSkip: false, canRunAnyway: true } });
        const { w } = editor(t, [
            held('one', 'todo 01_aifmt-2_aktn-allowlist-guard waits for vscode_extension/01_aifmt-5_aktn-format-version-11 (not-started)'),
            held('two', 'todo tw1_x waits for q1/gate1 (in-progress), other/far1 (not found)'),
            held('until', 'todo tu1_x is blocked until tom_d4rt >= 1.225.0'),
            held('free', 'something else'),
        ]);
        const badge = (id: string): Win => [...w.document.querySelectorAll('.queue-item')].find((e: Win) => e.innerHTML.includes(`'${id}'`)).querySelector('.todo-blocked-badge');
        assert.equal(badge('one').textContent, '[\u26d4 blocked by: vscode_extension/01_aifmt-5_aktn-format-version-11 (not-started)]');
        assert.equal(badge('two').textContent, '[\u26d4 blocked by: q1/gate1 (in-progress), other/far1 (not found)]');
        assert.equal(badge('until').textContent, '[\u26d4 blocked until tom_d4rt >= 1.225.0]');
        assert.equal(badge('free').textContent, '[\u26d4 blocked: something else]');
        assert.match(badge('one').getAttribute('title'), /^Held: todo 01_aifmt-2_aktn-allowlist-guard waits for vscode_extension\/01_aifmt-5_aktn-format-version-11 \(not-started\)\./, 'the tooltip keeps the long form');
    });

    test('QBI-5: the move-in-front controls on a held head item', (t) => {
        const HELD = { ...base, id: 'h1', status: 'decision-needed', originalText: 'walk', expandedText: 'walk', repeatCount: 'tk*' };
        const P1 = { ...base, id: 'p1', status: 'pending', originalText: 'p1', expandedText: 'p1' };
        const P2 = { ...base, id: 'p2', status: 'pending', originalText: 'p2', expandedText: 'p2' };
        const { w, posted } = editor(t, [HELD, P1, P2]);
        const itemOf = (id: string): Win => [...w.document.querySelectorAll('.queue-item')].find((e: Win) => e.innerHTML.includes(`'${id}'`));
        const letAhead = itemOf('h1').querySelector('.held-let-ahead');
        assert.ok(letAhead, 'the held item lets the next pending item go first');
        assert.match(letAhead.getAttribute('title'), /Let the next pending item go first/);
        click(w, letAhead);
        click(w, itemOf('p1').querySelector('.codicon-chevron-up'));
        // Move to the top: the arrow up, the queue's top (vscimpb181).
        click(w, itemOf('p2').querySelector('.codicon-arrow-up.move-to-top-btn'));
        assert.deepEqual(posted.filter((m) => ['moveDown', 'moveUp', 'moveToFront'].includes(m.type)).map((m) => [m.type, m.id]),
            [['moveDown', 'h1'], ['moveUp', 'p1'], ['moveToFront', 'p2']]);
        assert.equal(itemOf('p1').querySelector('.held-let-ahead'), null, 'a pending item has none');

        const { w: w2 } = editor(t, [P1, HELD, P2]);
        const order = [...w2.document.querySelectorAll('.queue-item')].map((e: Win) => ['p1', 'h1', 'p2'].find((id) => e.innerHTML.includes(`'${id}'`)));
        assert.deepEqual(order, ['p1', 'h1', 'p2'], 'p1 stands in front of the held item: listed above it');
    });
});

describe('a held item moves like a pending one (rmcfollow17)', () => {
    test('QBI-7: Move up, Move down, Move to top; the lane\'s ends; the stored order', (t) => {
        const S = { ...base, id: 's0', status: 'sending', originalText: 's0', expandedText: 's0' };
        const H1 = { ...base, id: 'h1', status: 'decision-needed', originalText: 'h1', expandedText: 'h1', repeatCount: 'tk*' };
        const P1 = { ...base, id: 'p1', status: 'pending', originalText: 'p1', expandedText: 'p1' };
        const H2 = { ...base, id: 'h2', status: 'todo-blocked', originalText: 'h2', expandedText: 'h2', todoIdPattern: 'tl1_x' };
        const OTHER = { ...base, id: 'o1', status: 'pending', originalText: 'o1', expandedText: 'o1', run: 'r2' };
        const { w, posted } = editor(t, [S, H1, P1, OTHER, H2]);
        const ids = ['s0', 'h1', 'p1', 'h2'];
        const itemOf = (id: string): Win => [...w.document.querySelectorAll('.queue-item')].find((e: Win) => e.innerHTML.includes(`'${id}'`));
        const order = [...w.document.querySelectorAll('.queue-item')].map((e: Win) => ids.find((id) => e.innerHTML.includes(`'${id}'`)));
        assert.deepEqual(order, ['s0', 'h1', 'p1', 'h2'], 'the stored order: h2 below the pending item it follows');
        const CONTROLS: Record<string, string> = { up: '.codicon-chevron-up[onclick^="moveUp"]', down: '.codicon-chevron-down[onclick^="moveDown"]', top: '.move-to-top-btn' };
        const control = (id: string, which: string): Win => itemOf(id).querySelector(CONTROLS[which]);
        const controls = (id: string): string[] => Object.keys(CONTROLS).filter((c) => control(id, c));
        assert.deepEqual(controls('h1'), ['down'], 'the first of its lane after the item sending: no Move up, no Move to top');
        assert.deepEqual(controls('p1'), ['up', 'down', 'top']);
        assert.deepEqual(controls('h2'), ['up', 'top'], 'the last of its lane (o1 is another run\'s): no Move down');
        assert.match(control('h1', 'down').getAttribute('title'), /next pending item go first.*checks its todo again when it becomes the head/);
        click(w, control('h2', 'up'));
        click(w, control('h2', 'top'));
        click(w, control('h1', 'down'));
        assert.deepEqual(posted.filter((m) => ['moveDown', 'moveUp', 'moveToFront'].includes(m.type)).map((m) => [m.type, m.id]),
            [['moveUp', 'h2'], ['moveToFront', 'h2'], ['moveDown', 'h1']]);
    });
});

describe('the todo panel\'s queue marks', () => {
    test('QBI-3: a long run name', (t) => {
        const dom = new JSDOM(`<body>${media('questTodoPanel', 'fragment.html')}</body>`, { runScripts: 'outside-only' });
        const w = dom.window as Win;
        t.after(() => w.close());
        w.vscode = { postMessage: () => undefined, getState: () => undefined, setState: () => undefined };
        w.eval('var qtViewConfig = {};\n' + media('shared', 'mdOverlay.js') + media('questTodoPanel', 'grouping.js') + media('questTodoPanel', 'main.js'));
        assert.equal(w.qtQueuedLabel(3, 'office_and_pdf_integration_prototype'), 'office_and_pdf… #3');
        assert.equal(w.qtQueuedLabel(3, 'chg1'), 'chg1 #3');
        assert.equal(w.qtQueuedLabel(3, 'default'), '#3');
        const css = media('questTodoPanel', 'style.css');
        assert.match(css, /\.qt-group-header \.qt-group-label \{[^}]*min-width: 4em/, 'the prefix keeps room');
        assert.match(css, /\.qt-group-header \.qt-group-queued \{[^}]*text-overflow: ellipsis/, 'the mark shrinks first');
    });
});
