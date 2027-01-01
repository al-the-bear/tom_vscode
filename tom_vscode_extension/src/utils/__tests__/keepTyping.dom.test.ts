/**
 * A rebuild that never interrupts typing (qafocus1, media/shared/keepTyping.js), in a JSDOM running the real script.
 *
 *   KT-1 a textarea found again by its key (`id`, `data-…`): the same element after the rebuild, its text as typed (a
 *        trailing space the model does not have), the caret in the middle, the scroll, the focus
 *   KT-2 a field with neither (the Prompt Queue's fields that write back only on change): found by its place; a text
 *        input the same; a rebuild that no longer makes the field leaves it out; a field without the focus is rebuilt
 *   KT-3 the Prompt Queue editor loads it before its main script and rebuilds its list through it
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

function page(t: { after(fn: () => void): void }): Win {
    const w = new JSDOM('<!DOCTYPE html><body><div id="box"></div></body>', { runScripts: 'outside-only' }).window as Win;
    t.after(() => w.close());
    w.eval(readMedia('shared', 'keepTyping.js'));
    return w;
}

describe('keeping the typing through a rebuild', () => {
    test('KT-1: a field with a key', (t) => {
        const w = page(t);
        const box = w.document.getElementById('box');
        const render = (model: string, n: number): string => `<p>refresh ${n}</p><textarea data-dec-field="q1|d1#0">${model}</textarea><textarea id="other">x</textarea>`;
        box.innerHTML = render('', 0);
        const ta = box.querySelector('textarea[data-dec-field]');
        ta.focus();
        ta.value = 'write the docs ';
        ta.setSelectionRange(6, 6);
        ta.scrollTop = 0;
        for (let n = 1; n <= 3; n++) { w.TomKeepTyping.keep(box, () => { box.innerHTML = render('write the docs', n); }); }
        assert.equal(box.querySelector('p').textContent, 'refresh 3', 'rebuilt');
        assert.equal(box.querySelector('textarea[data-dec-field]'), ta, 'the same element');
        assert.equal(w.document.activeElement, ta);
        assert.equal(ta.value, 'write the docs ', 'the text as typed, the trailing space kept');
        assert.deepEqual([ta.selectionStart, ta.selectionEnd], [6, 6], 'the caret in the middle');
        assert.equal(box.querySelectorAll('textarea').length, 2, 'nothing doubled');
        // By id as well.
        const other = box.querySelector('#other');
        other.focus();
        other.value = 'xy';
        other.setSelectionRange(1, 2);
        w.TomKeepTyping.keep(box, () => { box.innerHTML = render('', 4); });
        assert.equal(box.querySelector('#other'), other);
        assert.equal(w.document.activeElement, other);
        assert.deepEqual([other.value, other.selectionStart, other.selectionEnd], ['xy', 1, 2]);
    });

    test('KT-2: a field without a key; an input; a field gone; no focus', (t) => {
        const w = page(t);
        const box = w.document.getElementById('box');
        // The Prompt Queue's fields that write back on change: the model still holds the old text while one is typed in.
        const render = (n: number): string => `<div class="item"><span>${n}</span><textarea onchange="void 0">old text</textarea><input type="text" value="old"></div>`;
        box.innerHTML = render(0);
        const ta = box.querySelector('textarea');
        ta.focus();
        ta.value = 'old text and new ';
        ta.setSelectionRange(9, 9);
        w.TomKeepTyping.keep(box, () => { box.innerHTML = render(1); });
        assert.equal(box.querySelector('textarea'), ta, 'found by its place');
        assert.equal(ta.value, 'old text and new ', 'not reset to the model\'s text');
        assert.equal(w.document.activeElement, ta);
        assert.equal(ta.selectionStart, 9);
        const input = box.querySelector('input');
        input.focus();
        input.value = 'old and more ';
        input.setSelectionRange(3, 3);
        w.TomKeepTyping.keep(box, () => { box.innerHTML = render(2); });
        assert.equal(box.querySelector('input'), input);
        assert.deepEqual([input.value, input.selectionStart, w.document.activeElement === input], ['old and more ', 3, true]);
        // The field is no longer made: left out.
        w.TomKeepTyping.keep(box, () => { box.innerHTML = '<p>nothing to type in</p>'; });
        assert.equal(box.querySelector('input'), null);
        // No field has the focus: an ordinary rebuild.
        box.innerHTML = render(3);
        const before = box.querySelector('textarea');
        w.document.body.focus();
        w.TomKeepTyping.keep(box, () => { box.innerHTML = render(4); });
        assert.notEqual(box.querySelector('textarea'), before, 'rebuilt as before');
    });

    test('KT-3: the Prompt Queue editor uses it', () => {
        const html = readMedia('queueEditor', 'index.html');
        assert.ok(html.indexOf('{{sharedUri}}/keepTyping.js') >= 0 && html.indexOf('{{sharedUri}}/keepTyping.js') < html.indexOf('{{baseUri}}/main.js'), 'loaded before the editor\'s script');
        assert.match(readMedia('queueEditor', 'main.js'), /window\.TomKeepTyping\.keep\(list, function\(\) \{ list\.innerHTML = html; \}\)/);
        const qa = readMedia('qaPanel', 'index.html');
        assert.ok(qa.indexOf('{{sharedUri}}/keepTyping.js') >= 0 && qa.indexOf('{{sharedUri}}/keepTyping.js') < qa.indexOf('{{baseUri}}/main.js'), 'the Q&A page too');
    });
});
