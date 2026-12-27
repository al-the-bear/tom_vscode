/**
 * The status body replaced on a refresh (media/statusPage/listeners.js `spApplyStatusHtml`, used by the Status Page and
 * the @WS Settings section), in JSDOM; and the filter that refreshes the Status Page only when what the remote control
 * card shows changed (handlers/remoteServer-handler.ts `remoteCardChangeFilter`).
 *
 *   SPR-1 a value typed and not saved survives a refresh, with the focus and the caret; a refresh showing the same value
 *         (saved) drops the kept edit, so a later refresh shows the stored value again
 *   SPR-2 the folded sections stay folded; a checkbox and a select keep their changed state
 *   SPR-3 both pages use it: the Status Page's handler and the @WS Settings section's
 *   SPR-4 the change filter: the same signature calls nothing (the heartbeats), a changed one calls once
 */

import test, { describe } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { JSDOM } from 'jsdom';

import { installVscodeStub } from '../../tools/__tests__/_vscode-stub.js';
installVscodeStub({});

import { remoteCardChangeFilter } from '../../handlers/remoteServer-handler.js';

const media = (...p: string[]): string => readFileSync(join(__dirname, '..', '..', '..', 'media', ...p), 'utf-8');

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Win = any;

function body(contact: string, port = '19400', push = true, fold = false): string {
    return '<div class="sp-section-header sp-collapsible" data-collapse="remoteSettings"><span class="sp-collapse-icon">▼</span></div>'
        + `<div class="sp-collapse-content${fold ? ' sp-collapsed' : ''}" id="sp-remoteSettings">`
        + `<input type="text" data-remote-field="push.contact" value="${contact}">`
        + `<input type="number" data-remote-field="port" value="${port}">`
        + `<input type="checkbox" data-remote-field="push.enabled"${push ? ' checked' : ''}>`
        + '<select id="sp-mode"><option value="a">a</option><option value="b">b</option></select>'
        + '</div>';
}

function setup(t: { after(fn: () => void): void }): { w: Win; panel: Win; apply(html: string): void } {
    const dom = new JSDOM('<!DOCTYPE html><body><div id="settings-status-panel"></div></body>', { runScripts: 'outside-only' });
    const w = dom.window as Win;
    t.after(() => w.close());
    w.vscode = { postMessage: () => undefined };
    w.eval(media('statusPage', 'listeners.js'));
    const panel = w.document.getElementById('settings-status-panel');
    return { w, panel, apply: (html) => w.spApplyStatusHtml(panel, html) };
}

const field = (w: Win, name: string): Win => w.document.querySelector(`[data-remote-field="${name}"]`);

describe('the status body replaced on a refresh', () => {
    test('SPR-1: a typed value survives a refresh', (t) => {
        const { w, apply } = setup(t);
        apply(body(''));
        const contact = field(w, 'push.contact');
        contact.focus();
        contact.value = 'me@exam';
        contact.setSelectionRange(7, 7);
        contact.dispatchEvent(new w.Event('input', { bubbles: true }));
        apply(body(''));
        const after = field(w, 'push.contact');
        assert.notEqual(after, contact, 'the body was replaced');
        assert.equal(after.value, 'me@exam', 'the typed value kept');
        assert.equal(w.document.activeElement, after, 'the focus kept');
        assert.deepEqual([after.selectionStart, after.selectionEnd], [7, 7], 'the caret kept');
        assert.equal(field(w, 'port').value, '19400', 'an untouched field shows the refreshed value');
        // Saved: the refresh shows the typed value, the kept edit is dropped.
        after.value = 'me@example.org';
        after.dispatchEvent(new w.Event('input', { bubbles: true }));
        apply(body('me@example.org'));
        assert.equal(field(w, 'push.contact').value, 'me@example.org');
        apply(body('stored@example.org'));
        assert.equal(field(w, 'push.contact').value, 'stored@example.org', 'after the save the stored value shows again');
    });

    test('SPR-2: folds, checkboxes and selects', (t) => {
        const { w, apply } = setup(t);
        apply(body('', '19400', true, true));
        apply(body(''));
        assert.ok(w.document.getElementById('sp-remoteSettings').classList.contains('sp-collapsed'), 'still folded');
        const push = field(w, 'push.enabled');
        push.checked = false;
        push.dispatchEvent(new w.Event('change', { bubbles: true }));
        const mode = w.document.getElementById('sp-mode');
        mode.value = 'b';
        mode.dispatchEvent(new w.Event('change', { bubbles: true }));
        apply(body(''));
        assert.equal(field(w, 'push.enabled').checked, false);
        assert.equal(w.document.getElementById('sp-mode').value, 'b');
    });

    test('SPR-3: both pages use it', () => {
        assert.match(media('statusPage', 'main.js'), /spApplyStatusHtml\(document\.getElementById\('settings-status-panel'\), html\)/);
        assert.match(media('wsPanel', 'main.js'), /spApplyStatusHtml\(document\.getElementById\('settings-status-panel'\), msg\.html\)/);
    });

    test('SPR-4: the change filter', () => {
        let sig = 'a';
        let calls = 0;
        const changed = remoteCardChangeFilter(() => sig, () => { calls += 1; });
        changed();
        changed();
        assert.equal(calls, 0, 'the same state: no refresh');
        sig = 'b';
        changed();
        changed();
        assert.equal(calls, 1, 'a change: one refresh');
    });
});
