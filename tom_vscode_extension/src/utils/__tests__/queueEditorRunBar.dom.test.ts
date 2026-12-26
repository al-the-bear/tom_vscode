/**
 * The queue editor's run bar (media/queueEditor/main.js; the idea remote_control, part-queue), in JSDOM.
 *
 *   QRB-1 the run's context row carries the run bar with the buttons the host sent (Pause or Resume, Proceed, Resend);
 *         a run that offers none has no bar, so the desk's row is as before
 *   QRB-2 the buttons post `runControl {run, action}`, `proceedRun {run}` and `resendLastPrompt {id}`
 *   QRB-3 on the remote: the page is marked, the toolbar's inline `onclick` handlers (blocked by the remote policy) are
 *         bound as listeners, and the toolbar folds into a menu button; at the desk none of it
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
});
