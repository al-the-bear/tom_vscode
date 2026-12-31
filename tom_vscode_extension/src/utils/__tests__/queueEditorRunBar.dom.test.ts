/**
 * The queue editor's run bar (media/queueEditor/main.js; the idea remote_control, part-queue), in JSDOM.
 *
 *   QRB-1 the run's context row carries the run bar with the buttons the host sent (Pause or Resume, Proceed, Resend);
 *         a run that offers none has no bar, so the desk's row is as before
 *   QRB-2 the buttons post `runControl {run, action}`, `proceedRun {run}` and `resendLastPrompt {id}`
 *   QRB-3 on the remote: the page is marked, the toolbar's inline `onclick` handlers (blocked by the remote policy) are
 *         bound as listeners, and the toolbar folds into a menu button; at the desk none of it
 *   QRB-4 (rmcfollow19) on the remote an item's buttons work too: one delegated listener calls the function its inline
 *         `onclick` names with its literal arguments (Move up, Move down, Move to top, Skip blocked todo); a handler of
 *         another shape is not run; queueInlineCall reads the shapes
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

function setup(t: { after(fn: () => void): void }, state: Record<string, unknown>, remote = false): { window: Win; posted: Array<Record<string, unknown>> } {
    const html = readMedia('queueEditor', 'index.html').replace(/<script[\s\S]*?<\/script>/g, '');
    const dom = new JSDOM(html, { runScripts: 'outside-only' });
    const window = dom.window as Win;
    t.after(() => window.close());
    const posted: Array<Record<string, unknown>> = [];
    window.acquireVsCodeApi = () => ({ postMessage: (m: Record<string, unknown>) => posted.push({ ...m }), setState: () => undefined, getState: () => undefined });
    window.__INIT__ = { state: { items: [], autoSend: false, ...state }, ...(remote ? { remote: true } : {}) };
    window.eval([
        readMedia('shared', 'queueEntryUtils.js'),
        readMedia('shared', 'queueEntryRenderFunctions.js'),
        readMedia('shared', 'queueEntryMessageHandlers.js'),
        readMedia('queueEditor', 'main.js'),
    ].join('\n;\n'));
    return { window, posted };
}

const ACTIONS = [
    { action: 'pause', label: 'Pause', title: 'Pause run default: its sending off' },
    { action: 'proceed', label: 'Proceed', title: 'Proceed run default at p1 › draft' },
    { action: 'resend', label: 'Resend', title: 'Resend the failed item: Draft', itemId: 'q7' },
];

describe('Prompt Queue editor — the run bar', () => {
    test('QRB-1: the bar in the run\'s context row', (t) => {
        const { window } = setup(t, { runContexts: { default: { run: 'default', process: 'spec', position: 'p1 › draft', role: '', variables: {}, stateFile: '', actions: ACTIONS } } });
        const bar = window.document.querySelector('#contextSummary .run-bar');
        assert.ok(bar, 'the run bar');
        assert.equal(bar.querySelector('.ctx-label').textContent, 'Run');
        assert.deepEqual([...bar.querySelectorAll('button')].map((b: Win) => b.textContent), ['Pause', 'Proceed', 'Resend']);
        assert.equal(bar.querySelector('button[data-run-action="resend"]').title, 'Resend the failed item: Draft');
        const none = setup(t, { runContexts: { default: { run: 'default', process: '', position: '', role: '', variables: {}, stateFile: '', actions: [] } } });
        assert.equal(none.window.document.querySelector('#contextSummary .run-bar'), null, 'no buttons, no bar');
    });

    test('QRB-2: the buttons post the run controls', (t) => {
        const { window, posted } = setup(t, { runContexts: { default: { run: 'default', process: 'spec', position: 'p1', role: '', variables: {}, stateFile: '', actions: ACTIONS } } });
        for (const b of window.document.querySelectorAll('#contextSummary .run-bar button')) { b.click(); }
        assert.deepEqual(posted.filter((m) => ['runControl', 'proceedRun', 'resendLastPrompt'].includes(String(m.type))), [
            { type: 'runControl', run: 'default', action: 'pause' },
            { type: 'proceedRun', run: 'default' },
            { type: 'resendLastPrompt', id: 'q7' },
        ]);
    });

    test('QRB-3: on the remote', (t) => {
        const remote = setup(t, {}, true);
        const doc = remote.window.document;
        assert.ok(doc.body.classList.contains('qe-remote'));
        assert.ok(doc.getElementById('qeMenuBtn'), 'the toolbar\'s menu button');
        doc.getElementById('qeMenuBtn').click();
        assert.ok(doc.body.classList.contains('qe-menu-open'));
        doc.getElementById('retryAllErrorsBtn').click();
        assert.ok(remote.posted.some((m) => m.type === 'retryAllErrors'), 'an inline handler bound as a listener');
        const desk = setup(t, {});
        assert.ok(!desk.window.document.body.classList.contains('qe-remote'));
        assert.equal(desk.window.document.getElementById('qeMenuBtn'), null);
    });

    test('QRB-4: an item\'s buttons on the remote', (t) => {
        const base = { type: 'normal', template: '(None)', createdAt: '2026-12-31T10:00:00Z', run: 'default', originalText: 'x', expandedText: 'x' };
        const items = [
            { ...base, id: 'p1', status: 'pending' },
            { ...base, id: 'p2', status: 'pending' },
            { ...base, id: 'b1', status: 'todo-blocked', repeatCount: 'tj*', blockedOn: 'todo tj1 waits', blockedActions: { canSkip: true, canRunAnyway: true } },
        ];
        const remote = setup(t, { items }, true);
        const doc = remote.window.document;
        const itemOf = (id: string): Win => doc.querySelector(`.queue-item[data-qid="${id}"]`);
        itemOf('p2').querySelector('.codicon-chevron-up[onclick^="moveUp"]').click();
        itemOf('p1').querySelector('.codicon-chevron-down[onclick^="moveDown"]').click();
        itemOf('p2').querySelector('.move-to-top-btn').click();
        itemOf('b1').querySelector('.codicon-debug-step-over[onclick^="skipBlockedTodo"]').click();
        assert.deepEqual(remote.posted.filter((m) => ['moveUp', 'moveDown', 'moveToFront', 'skipBlockedTodo'].includes(String(m.type))).map((m) => [m.type, m.id]),
            [['moveUp', 'p2'], ['moveDown', 'p1'], ['moveToFront', 'p2'], ['skipBlockedTodo', 'b1']]);
        const desk = setup(t, { items });
        desk.window.document.querySelector('.queue-item[data-qid="p2"] .move-to-top-btn').click();
        assert.equal(desk.posted.filter((m) => m.type === 'moveToFront').length, 0, 'at the desk VS Code runs the inline handler itself (not under JSDOM)');
        const read = remote.window.queueInlineCall;
        assert.deepEqual(JSON.parse(JSON.stringify(read("moveUp('p\\'1')"))), { name: 'moveUp', args: ["p'1"] });
        assert.deepEqual(JSON.parse(JSON.stringify(read("event.stopPropagation(); retryAllWaiting('r2', '')"))), { name: 'retryAllWaiting', args: ['r2', ''] });
        assert.deepEqual(JSON.parse(JSON.stringify(read("setPauseAfter('q1', true)"))), { name: 'setPauseAfter', args: ['q1', true] });
        assert.deepEqual(JSON.parse(JSON.stringify(read('retryAllErrors()'))), { name: 'retryAllErrors', args: [] });
        assert.equal(read("if (x) { moveUp('a') }"), null, 'another shape');
        assert.equal(read("moveUp(a)"), null, 'a bare name is no literal');
        assert.equal(read("alert('x'); moveUp('a')"), null, 'two calls');
    });
});
