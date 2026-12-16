/* eslint-disable @typescript-eslint/naming-convention -- prompt slots "1"-"9" are the keys the drafts store */
/**
 * The prompt quality assurance's engine pieces, webview side (collab_execution 09_cex9).
 *
 *   PQD-1 the Now / when-reached toggle beside Keep and Fresh: hidden until the host says the panel's run's
 *         chat-prompt work type is a process (chatRuns `chatProcess`), hidden again when it is none; its title names
 *         the process; pressed by default
 *   PQD-2 Send posts `processMode`: `now` while it is pressed (or hidden), `when-reached` when not pressed
 *   PQD-3 kept over a reload: restored from the drafts (only a saved false turns it off), saved with them
 *   PQD-4 the item process line in the queue editor (and so in its chat-panel view): the process and mode, the filed
 *         candidates with their candidates group, the groups and the release todo as todo links
 *   PQD-5 Delete sent chat items in the run tab's toolbar: posts clearSentChat with the tab's run, no confirm; the host
 *         clears that run's `chat-sent` items
 */

import test, { afterEach, describe } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { JSDOM } from 'jsdom';

const ROOT = join(__dirname, '..', '..', '..');
const media = (...p: string[]): string => readFileSync(join(ROOT, 'media', ...p), 'utf-8');
const src = (...p: string[]): string => readFileSync(join(ROOT, 'src', ...p), 'utf-8');

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Win = any;
const open: Win[] = [];
afterEach(() => { while (open.length) { open.pop().close(); } });

function chatPanel(): { w: Win; posted: Array<Record<string, unknown>> } {
    const html = media('chatPanel', 'index.html').replace(/<script[\s\S]*?<\/script>/g, '');
    const w = new JSDOM(html, { runScripts: 'outside-only' }).window as Win;
    open.push(w);
    const posted: Array<Record<string, unknown>> = [];
    const unwrap = (m: Record<string, unknown>): Record<string, unknown> => (m.type === 'chatTargetFlow' ? m.then as Record<string, unknown> : m);
    w.acquireVsCodeApi = () => ({ postMessage: (m: Record<string, unknown>) => posted.push(unwrap(JSON.parse(JSON.stringify(m)))), setState: () => undefined, getState: () => ({ expanded: ['anthropic'], pinned: [] }) });
    w.__INIT__ = {};
    w.eval(media('shared', 'accordion.js') + '\n;\n' + media('chatPanel', 'main.js'));
    return { w, posted };
}

const fire = (w: Win, data: Record<string, unknown>): void => { w.dispatchEvent(new w.MessageEvent('message', { data })); };
const runs = (chatProcess: unknown): Record<string, unknown> => ({ type: 'chatRuns', options: [{ run: 'r1', label: 'r1' }], windowRun: 'r1', selected: { anthropic: 'r1' }, runDefaults: {}, chatProcess });
const pauseOver = (w: Win): void => { w.eval("document.querySelectorAll('[data-paused-until]').forEach(function (b) { b.removeAttribute('data-paused-until'); b.disabled = false; });"); };

describe('the prompt quality assurance pieces (webview)', () => {
    test('PQD-1: the toggle\'s visibility', () => {
        const { w } = chatPanel();
        const doc = w.document;
        const wrap = doc.getElementById('anthropic-process-mode-wrap');
        const now = doc.getElementById('anthropic-process-now');
        assert.ok(wrap && now, 'the toggle');
        assert.equal(doc.getElementById('anthropic-fresh-session').nextElementSibling, wrap, 'right after Fresh (after Keep)');
        assert.equal(wrap.hidden, true, 'hidden without a chat-prompt process');
        assert.equal(now.checked, true, 'Now by default');
        fire(w, runs({ process: 'prompt_qa', source: 'quest' }));
        assert.equal(wrap.hidden, false, 'shown while the run\'s chat-prompt work type is a process');
        assert.match(now.title, /Chat-prompt process prompt_qa \(quest\)/);
        fire(w, runs(null));
        assert.equal(wrap.hidden, true, 'hidden again with none');
    });

    test('PQD-2: Send posts the mode', () => {
        const { w, posted } = chatPanel();
        const doc = w.document;
        fire(w, runs({ process: 'prompt_qa', source: 'run' }));
        const send = (): Record<string, unknown> | undefined => {
            doc.getElementById('anthropic-text').value = 'Fix the parser';
            pauseOver(w);
            doc.querySelector('[data-action="send"][data-id="anthropic"]').click();
            fire(w, { type: 'anthropicResult', toolCallCount: 0 });
            return posted.filter((m) => m.type === 'sendAnthropic').pop();
        };
        assert.equal(send()?.processMode, 'now');
        const now = doc.getElementById('anthropic-process-now');
        now.click();
        assert.equal(now.checked, false);
        assert.equal(send()?.processMode, 'when-reached');
    });

    test('PQD-3: kept over a reload', async () => {
        const { w, posted } = chatPanel();
        const now = w.document.getElementById('anthropic-process-now');
        fire(w, { type: 'draftsLoaded', sections: { anthropic: { activeSlot: 1, slots: { 1: '' }, processNow: false } } });
        assert.equal(now.checked, false, 'a saved false');
        fire(w, { type: 'draftsLoaded', sections: { anthropic: { activeSlot: 1, slots: { 1: '' } } } });
        assert.equal(now.checked, true, 'nothing saved: Now');
        now.checked = false;
        now.dispatchEvent(new w.Event('change'));
        await new Promise((r) => setTimeout(r, 1100));
        const saved = posted.filter((m) => m.type === 'saveDrafts').pop() as { drafts: { anthropic: { processNow: boolean } } };
        assert.equal(saved.drafts.anthropic.processNow, false);
    });

    function queueEditor(items: Array<Record<string, unknown>>): { w: Win; posted: Array<Record<string, unknown>> } {
        const html = media('queueEditor', 'index.html').replace(/<script[\s\S]*?<\/script>/g, '');
        const w = new JSDOM(html, { runScripts: 'outside-only' }).window as Win;
        open.push(w);
        const posted: Array<Record<string, unknown>> = [];
        w.acquireVsCodeApi = () => ({ postMessage: (m: Record<string, unknown>) => posted.push(m), setState: () => undefined, getState: () => undefined });
        w.__INIT__ = { state: { items, autoSend: false, anthropicProfiles: [] }, queueDefaultPickerHtml: '', addFormPickerHtml: '' };
        w.eval([media('shared', 'mdOverlay.js'), media('shared', 'queueEntryUtils.js'), media('shared', 'queueEntryRenderFunctions.js'), media('shared', 'queueEntryMessageHandlers.js'), media('queueEditor', 'main.js')].join('\n;\n'));
        return { w, posted };
    }

    test('PQD-4: the item process line', () => {
        const base = { type: 'normal', transport: 'anthropic', template: '(none)', createdAt: new Date().toISOString() };
        const { w } = queueEditor([
            { ...base, id: 'a1', status: 'chat-sent', chatSource: 'panel', originalText: 'Fix it', expandedText: 'Fix it', itemProcessView: { line: 'process prompt_qa (now) · candidates c1, c2 in cand', quest: 'q1', filed: { candidates: ['c1', 'c2'], candidatesGroup: 'cand', groups: [] } } },
            { ...base, id: 'a2', status: 'sent', originalText: 'Do more', expandedText: 'Do more', itemProcessView: { line: 'process prompt_qa (when reached) · groups g1 · release todo rel', quest: 'q1', filed: { candidates: [], groups: ['g1'], releaseTodo: 'rel' } } },
            { ...base, id: 'a3', status: 'pending', originalText: 'Plain', expandedText: 'Plain' },
        ]);
        const badge = (id: string): Win => w.document.querySelector(`[data-qid="${id}"] .item-process`);
        assert.match(badge('a1').textContent, /⚙ process prompt_qa \(now\) · candidates c1, c2 in cand/);
        assert.match(badge('a2').textContent, /process prompt_qa \(when reached\) · groups g1 · release todo rel/);
        assert.equal(badge('a3'), null, 'no line without a process');
        // The host computes it from the todos whose filed_by.item names the item.
        assert.match(src('handlers', 'queueEditor-handler.ts'), /itemProcessFiled\(item\.id, todos\)/);
    });

    test('PQD-5: Delete sent chat items', () => {
        const { w, posted } = queueEditor([]);
        const btn = w.document.getElementById('clearSentChatBtn');
        assert.ok(btn, 'in the run tab\'s toolbar');
        assert.match(btn.title, /Delete sent chat items/);
        assert.equal(btn.getAttribute('onclick'), 'clearSentChat()');
        w.clearSentChat();
        const m = posted.filter((x) => x.type === 'clearSentChat').pop();
        assert.ok(m, 'posted, no confirm');
        assert.ok('run' in m, 'with the tab\'s run');
        assert.match(src('handlers', 'queueEditor-handler.ts'), /case 'clearSentChat':\s*\n\s*qm\.clearByStatus\('chat-sent', tabRunOf\(msg\)\);/);
    });
});
