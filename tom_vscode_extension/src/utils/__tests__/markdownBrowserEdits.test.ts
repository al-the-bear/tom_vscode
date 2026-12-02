/**
 * The Markdown Browser's file edit: replace a line range, guarded by the text
 * the browser saw there.
 *
 *   ME-1  replaces the range, keeps the rest byte for byte
 *   ME-2  appending at the end of a block (replacement = old text + insertion)
 *   ME-3  CRLF files keep CRLF, the expected text compares without the CR
 *   ME-4  a file that changed underneath is refused, nothing written
 *   ME-5  a range outside the file is refused
 *   ME-6  the replacement goes in as written: dropping a leading newline merges, extra newlines stay
 *   HE-1  edit with the holder: the YAML beside the rendition, the edited text, the holder's section (its anchor)
 *   HE-2  refused: no rendition, no YAML beside it, no anchor, lines that moved
 */

import test, { describe } from 'node:test';
import assert from 'node:assert/strict';

import { applyMdLineEdit, holderEditPlan } from '../markdownBrowserEdits.js';

const FILE = 'a\nb\nc\n\nd\n';

describe('applyMdLineEdit', () => {
    test('ME-1: replaces the range', () => {
        assert.deepEqual(applyMdLineEdit(FILE, { startLine: 1, endLine: 3, expected: 'b\nc', replacement: 'B\nC\nC2' }),
            { ok: true, text: 'a\nB\nC\nC2\n\nd\n' });
    });

    test('ME-2: appending to a block', () => {
        assert.deepEqual(applyMdLineEdit(FILE, { startLine: 4, endLine: 5, expected: 'd', replacement: 'd and more\n\nnew para' }),
            { ok: true, text: 'a\nb\nc\n\nd and more\n\nnew para\n' });
    });

    test('ME-3: CRLF', () => {
        const crlf = 'a\r\nb\r\nc\r\n';
        assert.deepEqual(applyMdLineEdit(crlf, { startLine: 1, endLine: 2, expected: 'b', replacement: 'x\ny' }),
            { ok: true, text: 'a\r\nx\r\ny\r\nc\r\n' });
    });

    test('ME-4: changed underneath', () => {
        const r = applyMdLineEdit(FILE, { startLine: 1, endLine: 2, expected: 'old b', replacement: 'x' });
        assert.equal(r.ok, false);
        assert.match(!r.ok ? r.reason : '', /changed/);
    });

    test('ME-5: out of range', () => {
        assert.equal(applyMdLineEdit(FILE, { startLine: 4, endLine: 99, expected: 'd', replacement: 'x' }).ok, false);
        assert.equal(applyMdLineEdit(FILE, { startLine: -1, endLine: 1, expected: 'a', replacement: 'x' }).ok, false);
        assert.equal(applyMdLineEdit(FILE, { startLine: 2, endLine: 1, expected: '', replacement: 'x' }).ok, false);
    });

    test('ME-6: the replacement as written', () => {
        const doc = 'one\n\ntwo\n\nthree\n';
        assert.deepEqual(applyMdLineEdit(doc, { startLine: 1, endLine: 3, expected: '\ntwo', replacement: 'two' }),
            { ok: true, text: 'one\ntwo\n\nthree\n' }, 'the blank line before is gone: merged');
        assert.deepEqual(applyMdLineEdit(doc, { startLine: 1, endLine: 3, expected: '\ntwo', replacement: '\n| a | b |\n|---|---|\n| 1 | 2 |\n\n' }),
            { ok: true, text: 'one\n\n| a | b |\n|---|---|\n| 1 | 2 |\n\n\n\nthree\n' });
    });
});

describe('holderEditPlan', () => {
    const rendition = '# <!--[QAP]--> <a id="QAP"></a> Plan\n\n## <!--[ACRITL]--> <a id="ACRITL"></a> Acceptance Criteria\n\n| Category | business |\n';
    const edit = { anchor: 'ACRITL', startLine: 3, endLine: 5, expected: '\n| Category | business |', replacement: '\n| Category | operational |' };

    test('HE-1: the YAML, the edited rendition and the holder\'s section', () => {
        assert.deepEqual(holderEditPlan('d/x.tomspecs.md', rendition, edit, () => true), {
            ok: true,
            yaml: 'd/x.tomspecs.yaml',
            editedRendition: rendition.replace('business', 'operational'),
            section: 'ACRITL',
        });
    });

    test('HE-2: refused', () => {
        assert.equal(holderEditPlan('d/x.md', rendition, edit, () => true).ok, false);
        assert.equal(holderEditPlan('d/x.tomspecs.md', rendition, edit, () => false).ok, false);
        const noAnchor = holderEditPlan('d/x.tomspecs.md', rendition, { ...edit, anchor: ' ' }, () => true);
        assert.match(noAnchor.ok ? '' : noAnchor.reason, /names no holder/);
        assert.equal(holderEditPlan('d/x.tomspecs.md', rendition, { ...edit, expected: '\n| Category | other |' }, () => true).ok, false, 'lines moved');
    });
});
