/**
 * The text asked in the Q&A editor's page itself (qmtextarea1, media/shared/pageTextAsk.js): the quest master's
 * instruction of a Send to quest master, in a JSDOM running the real script on the real page.
 *
 *   PTA-1 the page loads it and posts through its own handle; a `pageTextAsk` opens a dialog with the title, the
 *         prompt and an empty text area (several lines); Send answers the text, lines kept
 *   PTA-2 Cancel and Escape answer cancelled; Ctrl+Enter sends; empty is an answer; a second ask cancels the first
 */

import test, { describe } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { JSDOM } from 'jsdom';

const ROOT = join(__dirname, '..', '..', '..');
const readMedia = (...parts: string[]): string => readFileSync(join(ROOT, 'media', ...parts), 'utf-8');

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Win = any;

function page(t: { after(fn: () => void): void }): { w: Win; posted: () => unknown[] } {
    const raw = readMedia('qaPanel', 'index.html');
    assert.match(raw, /\{\{sharedUri\}\}\/pageTextAsk\.js/, 'the Q&A page loads it');
    assert.match(raw, /\{\{sharedUri\}\}\/pageTextAsk\.css/);
    assert.match(readMedia('qaPanel', 'main.js'), /window\.pageTextAskPost = function \(m\) \{ vscode\.postMessage\(m\); \};/, 'it answers through the page\'s handle');
    const w = new JSDOM(raw.replace(/<script[\s\S]*?<\/script>/g, ''), { runScripts: 'outside-only' }).window as Win;
    t.after(() => w.close());
    const posted: unknown[] = [];
    w.pageTextAskPost = (m: unknown) => { posted.push(m); };
    w.eval(readMedia('shared', 'pageTextAsk.js'));
    return { w, posted: () => JSON.parse(JSON.stringify(posted)) as unknown[] };
}
const ask = (w: Win, id: string): void => {
    w.dispatchEvent(new w.MessageEvent('message', { data: { type: 'pageTextAsk', id, title: 'Send to the quest master of q1: your instruction', prompt: 'What the quest master is to do with it (optional).', placeholder: 'e.g. file a todo', value: '' } }));
};
const area = (w: Win): Win => w.document.querySelector('#tomPageTextAsk textarea');
const key = (w: Win, k: string, extra: Record<string, boolean> = {}): void => { area(w).dispatchEvent(new w.KeyboardEvent('keydown', { key: k, bubbles: true, ...extra })); };

describe('the text asked in the page', () => {
    test('PTA-1: a text area, Send', (t) => {
        const { w, posted } = page(t);
        ask(w, 'pta-1');
        const dialog = w.document.getElementById('tomPageTextAsk');
        assert.ok(dialog, 'a dialog in the page, not a VS Code input box');
        assert.equal(dialog.querySelector('.pta-title').textContent, 'Send to the quest master of q1: your instruction');
        assert.match(dialog.querySelector('.pta-prompt').textContent, /optional/);
        const text = area(w);
        assert.equal(text.tagName, 'TEXTAREA');
        assert.equal(text.value, '');
        assert.equal(text.placeholder, 'e.g. file a todo');
        text.value = 'File a todo for it\nand queue it next';
        dialog.querySelector('.pta-send').click();
        assert.deepEqual(posted(), [{ type: 'pageTextAnswer', id: 'pta-1', value: 'File a todo for it\nand queue it next' }]);
        assert.equal(w.document.getElementById('tomPageTextAsk'), null, 'closed');
    });

    test('PTA-2: Cancel, Escape, Ctrl+Enter, empty, a second ask', (t) => {
        const { w, posted } = page(t);
        ask(w, 'a');
        w.document.querySelector('.pta-cancel').click();
        ask(w, 'b');
        key(w, 'Escape');
        ask(w, 'c');
        area(w).value = 'quick';
        key(w, 'Enter', { ctrlKey: true });
        ask(w, 'd');
        w.document.querySelector('.pta-send').click();
        ask(w, 'e');
        ask(w, 'f');
        assert.deepEqual(posted(), [
            { type: 'pageTextAnswer', id: 'a', cancelled: true },
            { type: 'pageTextAnswer', id: 'b', cancelled: true },
            { type: 'pageTextAnswer', id: 'c', value: 'quick' },
            { type: 'pageTextAnswer', id: 'd', value: '' },
            { type: 'pageTextAnswer', id: 'e', cancelled: true },
        ]);
        assert.equal(w.document.querySelectorAll('#tomPageTextAsk').length, 1, 'one dialog at a time');
        key(w, 'Enter');
        assert.equal(posted().length, 5, 'Enter alone is a new line');
    });
});
