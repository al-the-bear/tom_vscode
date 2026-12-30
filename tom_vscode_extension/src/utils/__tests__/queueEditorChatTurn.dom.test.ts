/**
 * A running chat entry gets what a sending item has (rmcfollow7; media/shared/queueEntryRenderFunctions.js
 * `itemHasRunningTurn`, media/queueEditor/main.js): the controls of a running turn on a chat send whose turn runs in
 * this window (`runningTurn`, set by the host).
 *
 *   QECT-1 a `chat` entry with a running turn: the interrupt button (interruptForContinuation with its id, the chat
 *          send's own tooltip), the message button of the header (canMessageRunning), the waiting badges — ❓ ANSWER
 *          NEEDED for a turn waiting for the user's answer, ⏳ the background wait with Wait without limit and Keep
 *          waiting (prolong the wait) and its Message button, ⏳ the tomAi_waitFor wait — the soft interrupt panel
 *          with the chat send's tooltips and the INTERRUPTING label; the chat headline stays CHAT
 *   QECT-2 a `chat-sent` entry with the same fields: none of them; a `chat` entry whose turn runs in no window here
 *          (no `runningTurn`): none either
 *   QECT-3 the queue-only controls of a sending item (Interrupt and move to Staged, Continue, Resend this stage) are
 *          not drawn on a running chat entry
 *   QECT-4 the tab header's interrupt button is enabled while a chat send runs (its tooltip and icon from the chat
 *          entry) and posts interruptActiveForContinuation; disabled when no turn runs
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

function setup(t: { after(fn: () => void): void }, items: unknown[], posted: unknown[] = []): Win {
    const html = readMedia('queueEditor', 'index.html').replace(/<script[\s\S]*?<\/script>/g, '');
    const dom = new JSDOM(html, { runScripts: 'outside-only' });
    const w = dom.window as Win;
    t.after(() => w.close());
    w.acquireVsCodeApi = () => ({ postMessage: (m: unknown) => { posted.push(m); }, setState: () => undefined, getState: () => ({}) });
    w.__INIT__ = {
        state: { items, autoSend: true, processRuns: ['default'], currentRun: 'default', runQueueSettings: {} },
        queueDefaultPickerHtml: '<select id="queueDefault-transport-profile"></select>',
        addFormPickerHtml: '<select id="addForm-transport-profile"></select>',
    };
    w.eval([
        readMedia('shared', 'queueEntryUtils.js'),
        readMedia('shared', 'queueEntryRenderFunctions.js'),
        readMedia('shared', 'queueEntryMessageHandlers.js'),
        readMedia('queueEditor', 'main.js'),
    ].join('\n;\n'));
    return w;
}

const REQUESTED = { phase: 'requested', requestedAt: Date.now(), timeoutMs: 15000 };
const BACKGROUND = { line: '1 task, running 2 min, limit 6 h', limit: '6 h', unlimited: false, items: [{ id: 'b1', kind: 'task', description: 'npm test' }] };
const WAIT = { reason: 'pub.dev limit', until: new Date(Date.now() + 3_600_000).toISOString(), untilLabel: '14:20', left: 'until 14:20 (1 h left)', since: new Date().toISOString() };
/** Everything a running turn can show at once. */
const TURN = {
    canMessageRunning: true,
    canMessageWait: true,
    waitingForUser: ['question'],
    questionView: { firstLine: 'Which order?', since: '14:02' },
    backgroundWaitView: BACKGROUND,
    waitForView: WAIT,
    softInterruptView: REQUESTED,
};
const chat = (id: string, status: 'chat' | 'chat-sent', extra: Record<string, unknown>) => ({
    id, status, itemKind: 'chat', chatSource: 'panel', session: 'chat', type: 'normal', template: '(None)',
    createdAt: '2026-12-30T10:00:00.000Z', originalText: 'hello', expandedText: 'hello', ...extra,
});
const row = (w: Win, id: string): Win => [...w.document.querySelectorAll('.queue-item')].find((e: Win) => e.getAttribute('data-qid') === id);

describe('Prompt Queue editor — a running chat entry', () => {
    test('QECT-1: the controls of a running turn', (t) => {
        const w = setup(t, [chat('c1', 'chat', { ...TURN, runningTurn: true, chatActive: true })]);
        const r = row(w, 'c1');
        assert.ok(r, 'the row');
        const interrupt = r.querySelector('.status-icons .codicon-watch');
        assert.ok(interrupt, 'the interrupt button (requested: the watch icon)');
        assert.match(interrupt.getAttribute('onclick'), /interruptForContinuation\('c1'\)/);
        const fresh = row(setup(t, [chat('c0', 'chat', { runningTurn: true })]), 'c0').querySelector('.status-icons .codicon-debug-disconnect');
        assert.match(fresh.getAttribute('title'), /^Interrupt this chat send: soft first — the next tool result is held and the turn goes on when you cancel the interruption; the send is stopped after 15 s/);
        assert.ok(r.querySelector('.queue-message-btn'), 'the header\'s message button');
        assert.match(r.querySelector('.queue-message-btn').getAttribute('onclick'), /toggleRunningMessage\('c1'\)/);
        const label = r.querySelector('.status-left').textContent;
        assert.match(label, /^SENDING CHAT/, 'the chat headline stays (a running chat send reads SENDING CHAT)');
        assert.match(label, /INTERRUPTING/, 'the soft interrupt label');
        const bg = r.querySelector('.bg-wait');
        assert.ok(bg, 'the background wait');
        assert.match(bg.querySelector('.bg-wait-badge').textContent, /Waiting for background work — 1 task, running 2 min, limit 6 h/);
        assert.deepEqual([...bg.querySelectorAll('.bg-wait-btn')].map((b: Win) => b.getAttribute('data-bg-action')), ['waitWithoutLimit', 'keepWaiting', 'stopWaiting']);
        assert.match(bg.querySelector('[data-bg-action="keepWaiting"]').textContent, /Keep waiting up to 6 h/);
        assert.match(bg.querySelector('[data-bg-action="keepWaiting"]').getAttribute('onclick'), /backgroundWaitAction\('c1', 'keepWaiting'\)/);
        assert.ok(bg.querySelector('.wait-msg-btn[data-wait-msg="open"]'), 'its Message button');
        const wf = r.querySelector('.wait-for');
        assert.ok(wf, 'the tomAi_waitFor wait');
        assert.match(wf.querySelector('.wait-for-badge').textContent, /Waiting: pub\.dev limit/);
        assert.match(wf.querySelector('.wait-for-btn').getAttribute('onclick'), /interruptWaitFor\('c1'\)/);
        const panel = r.querySelector('.soft-interrupt-panel');
        assert.ok(panel, 'the soft interrupt panel');
        assert.equal(panel.querySelector('[data-soft="hard"]').getAttribute('title'), 'End the turn now: the chat send is stopped');
        assert.equal(panel.querySelector('[data-soft="cancel"]').getAttribute('title'), 'Withdraw the interruption: the turn goes on');
        // Waiting for the user's answer: the ❓ badge (shown when no interruption takes the label's place).
        const asking = row(setup(t, [chat('c2', 'chat', { waitingForUser: ['question'], questionView: TURN.questionView, runningTurn: true })]), 'c2');
        assert.match(asking.querySelector('.status-left').textContent, /❓ ANSWER NEEDED/);
        assert.match(asking.querySelector('.answer-needed-label').title, /Which order\? \(since 14:02\)/);
        assert.ok(asking.classList.contains('waiting-for-user'));
    });

    test('QECT-2: an ended chat entry, and one whose turn runs elsewhere, show none of them', (t) => {
        for (const [what, item] of [
            ['chat-sent', chat('e1', 'chat-sent', { ...TURN, runningTurn: true })],
            ['chat without a turn here', chat('e2', 'chat', { ...TURN, canMessageRunning: false, canMessageWait: false })],
        ] as const) {
            const r = row(setup(t, [item]), item.id);
            assert.equal(r.querySelector('.status-icons .codicon-watch, .status-icons .codicon-debug-disconnect'), null, `${what}: no interrupt`);
            assert.equal(r.querySelector('.queue-message-btn'), null, `${what}: no message button`);
            assert.equal(r.querySelector('.bg-wait'), null, `${what}: no background wait`);
            assert.equal(r.querySelector('.wait-for'), null, `${what}: no waitFor`);
            assert.equal(r.querySelector('.soft-interrupt-panel'), null, `${what}: no soft interrupt panel`);
            assert.doesNotMatch(r.querySelector('.status-left').textContent, /INTERRUPTING/, `${what}: no label`);
        }
    });

    test('QECT-3: the queue-only controls stay off a chat entry', (t) => {
        const r = row(setup(t, [chat('c3', 'chat', { ...TURN, runningTurn: true, lastDispatched: { kind: 'main' } })]), 'c3');
        const titles = [...r.querySelectorAll('.status-icons .codicon')].map((e: Win) => e.getAttribute('title'));
        for (const queueOnly of ['Interrupt and move to Staged', 'Resend this stage (end the running turn and send the same prompt again)']) {
            assert.ok(!titles.includes(queueOnly), queueOnly);
        }
        assert.ok(!titles.some((x: string | null) => /^Continue \(asks first/.test(x ?? '')), 'no Continue');
    });

    test('QECT-4: the tab header\'s interrupt button while a chat send runs', (t) => {
        const posted: Win[] = [];
        const w = setup(t, [chat('c4', 'chat', { runningTurn: true })], posted);
        const btn = w.document.getElementById('interruptForContinuationBtn');
        assert.equal(btn.disabled, false, 'enabled');
        assert.match(btn.title, /^Interrupt this chat send: soft first/);
        assert.ok(btn.querySelector('.codicon-debug-disconnect'));
        assert.equal(btn.getAttribute('onclick'), 'interruptActiveForContinuation()');
        w.interruptActiveForContinuation();
        assert.ok(posted.some((m) => m?.type === 'interruptActiveForContinuation'), JSON.stringify(posted));
        const idle = setup(t, [chat('c5', 'chat', {}), chat('c6', 'chat-sent', { runningTurn: true })]);
        assert.equal(idle.document.getElementById('interruptForContinuationBtn').disabled, true, 'no running turn: disabled');
    });
});
