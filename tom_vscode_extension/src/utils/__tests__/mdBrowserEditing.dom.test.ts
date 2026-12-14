/**
 * The Markdown Browser's in-place editing, in a JSDOM running the real
 * webview script (media/markdownBrowser/main.js + blocks.js + marked).
 *
 *   MD-1  an answer button follows every `**Answer:**` outside code
 *   MD-2  the answer editor: 5 rows, its button hidden while open, Save sends
 *         the answer's lines, what was there and the lines with the answer written
 *   MD-3  a successful save closes the editor; a refused one keeps it open with the reason
 *   MD-4  edit mode: an edit and an insert button at the end of every editable block, shown only in edit mode
 *   MD-5  edit opens the block's source with the blank line before it and sends the
 *         text as typed (removing that newline merges); insert appends to the block
 *   MD-6  a refresh of the same file while an editor with typed text is open is held (the bar asks; Keep my
 *         text applies it when the editor closes); an editor with nothing typed goes and the refresh shows
 *         (mdBrowserAutoUpdate.dom.test.ts has the rest)
 *   MD-7  with CR/LF on and nothing converted (no line map) every control is there, as with it off
 *   MD-8  GFM: a table renders as a table (marked's defaults are kept)
 *   MD-9  a save patches the shown document in place; the file's refresh with the same text renders nothing
 *   MD-10 a refresh with unchanged text keeps the rendered nodes
 *   MD-11 an existing answer opens in the editor and saving replaces it, quote lines included
 *   MD-13 inline review marks render as visible marks with an icon each: added, removed, changed (old and
 *         new), highlighted with a comment, a comment alone; not inside code; the answer and edit maps
 *         still find their lines
 *   MD-12 comments: the comment button adds a comment block after a paragraph (the editor opens with the
 *         arrow and the next id, the text is written under `> `); a comment block's own button reopens it
 *         without the `>`; saving it empty asks again, then removes the block
 *   MD-14 review: in edit mode a change mark has accept / reject buttons and an inline comment a remove
 *         button, each posting one decision for that mark (its markup and occurrence in the block); a comment
 *         block is removed with one click; accept all / reject all post one decision for the document; the
 *         navigation pair steps through changes, comments, inline comments, questions or unanswered questions
 *         (the mode picked in the action bar), and on an unanswered question opens its answer prefilled with
 *         the recommended option; the answer button prefills it too, and its options popup answers with one click
 *   MD-15 CR/LF on: blocks whose lines are file lines keep their edit, comment and answer buttons and post
 *         file line numbers (the host's line map); a block holding converted line breaks gets none
 *   MD-16 navigating after a save or a decision goes on from there: a saved answer is no longer
 *         unanswered and next goes to the question after it (also with every question as targets);
 *         after a mark is decided, next goes to the mark that followed it; other kinds go on from the
 *         current target (after it while it is still one of them, else from its place)
 *   MD-17 an answer editor's third button, Save and next, saves and opens the next unanswered question
 *         (without saving when nothing changed)
 *   MD-18 going to a question shows the question at the top of the view, its answer editor below it
 *   MD-19 the navigation steps through several kinds at once: the kinds are ticked in a popup opened from
 *         the action bar (Unanswered by default; its label names them: one, "Changes + 2", "All", "Nothing"); the targets of every
 *         ticked kind in document order; an unanswered question opens its answer only while Unanswered is
 *         ticked; with nothing ticked the arrows do nothing
 *   MD-20 Reload always renders the file again: also when its text is unchanged, and with an editor open
 *         (the editor goes; the reading position stays)
 *   MD-21 while a change to the document is being saved (a save, Save and next, a one-click answer, a
 *         review decision, accept / reject all) the document is busy: a wait indicator, no interaction;
 *         the host's answer (the save's result, the new content, or a failed review) ends it
 *   MD-22 while a text area is open, the text search and the review navigation are disabled
 *   MD-12-C a SOM document: the host's next comment number is used when higher; blocks in a form's
 *         fields offer no comment (comments go into the preamble); stale ranges (another text) are ignored
 *   MD-23 the navigation shows how many targets the ticked kinds have and which one is current (`2/4`,
 *         `–/4` before the first step), following each step, each change of the kinds and a change of the
 *         document (a question answered is no longer a target of Unanswered)
 *   MD-24 an inline comment is edited in place: a lone comment through the runtime (a reviewMark `edit`;
 *         saved empty, `remove`); a highlight's comment emptied is written here, the highlight staying and
 *         offering Add a comment; a comment holding a mark delimiter is refused in the editor
 *   MD-25 comments on changes (SOM §11.9.3): a change's own comment is drawn inside it once (no quote shown
 *         again) with its edit / remove; the change keeps accept / reject; a change without one has Comment,
 *         which opens an empty editor and posts a reviewMark `comment`; a change comment left by a decided
 *         change shows the change and its outcome as a label; both count as inline comments
 *   MD-26 form tables (05b_rdv1): a form table edited and saved is patched in place and stays a form table
 *         (compact, no comment button); a section table's rows keep their anchors after the patch
 *   MD-27 attributed marks (mdbmark1): a mark with an attribution token (`{@alice}`, `{@bob <time>}`, the change
 *         time a runtime change comment carries) is accepted, rejected, removed, commented and its comment edited —
 *         the page posts the mark without its token, the host (review-marks.ts reviewMarkEdit) finds it and writes
 *         the decision; among two identical marks the occurrence picks the one meant
 */

import test, { describe } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { JSDOM } from 'jsdom';
import { reviewMarkEdit } from '../../services/review-marks.js';

const ROOT = join(__dirname, '..', '..', '..');
const asset = (file: string): string => readFileSync(join(ROOT, 'media', 'markdownBrowser', file), 'utf-8');
const MARKED = readFileSync(join(ROOT, 'node_modules', 'marked', 'lib', 'marked.umd.js'), 'utf-8');

const DOC = [
    '# Review',
    '',
    'Is the plan right?',
    '**Answer:**',
    '',
    '- item one',
    '- item two',
    '',
    '```',
    '**Answer:** not a marker',
    '```',
].join('\n');

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Win = any;

function setup(): { window: Win; posted: Array<Record<string, unknown>> } {
    const body = asset('index.html').split('<body>')[1].split('<script')[0].replace(/\{\{[a-zA-Z]+\}\}/g, '');
    const dom = new JSDOM(`<!DOCTYPE html><head><style>${asset('style.css')}</style></head><body>${body}</body>`, { runScripts: 'outside-only', pretendToBeVisual: true });
    const window = dom.window as Win;
    const posted: Array<Record<string, unknown>> = [];
    window.acquireVsCodeApi = () => ({ postMessage: (m: Record<string, unknown>) => posted.push(m), setState: () => undefined });
    window.eval(MARKED);
    window.eval(readFileSync(join(ROOT, 'media', 'shared', 'mdQuestions.js'), 'utf-8'));
    window.eval(asset('blocks.js'));
    window.eval(asset('teamReview.js'));
    window.eval(asset('main.js'));
    // The writes' change times (SOM §11.9.10) are mdBrowserChangeTimes.dom.test.ts's: here the clock gives none, so
    // each write is compared with its text exactly.
    window.mdbReviewTime = () => '';
    return { window, posted };
}

function send(window: Win, msg: Record<string, unknown>): void {
    window.dispatchEvent(new window.MessageEvent('message', { data: msg }));
}
const content = (text: string, extra: Record<string, unknown> = {}): Record<string, unknown> =>
    ({ type: 'mdContent', content: text, filePath: '/ws/review.md', relativePath: 'review.md', crlf: false, ...extra });
const $ = (window: Win, sel: string): Win[] => [...window.document.querySelectorAll(sel)];
/** Tick exactly these kinds in the navigation's kind popup. */
const pickKinds = (window: Win, kinds: string[]): void => {
    const boxes = [...window.document.querySelectorAll('#navKindPop input[data-nav-kind]')] as Win[];
    boxes.forEach((b) => { b.checked = kinds.includes(b.dataset.navKind); });
    boxes[0].dispatchEvent(new window.Event('change', { bubbles: true }));
};
const lastEdit = (posted: Array<Record<string, unknown>>): Record<string, unknown> =>
    [...posted].reverse().find((m) => m.type === 'applyEdit')!;

describe('Markdown Browser editing', () => {
    test('MBE-1: answer buttons', () => {
        const { window } = setup();
        send(window, content(DOC));
        const buttons = $(window, '.mdb-answer-btn');
        assert.equal(buttons.length, 1, 'the marker inside code gets none');
        assert.equal(buttons[0].previousElementSibling.textContent, 'Answer:');
    });

    test('MD-2/MD-3: the answer editor', () => {
        const { window, posted } = setup();
        send(window, content(DOC));
        const btn = $(window, '.mdb-answer-btn')[0];
        btn.click();
        const area = $(window, '.mdb-editor textarea')[0];
        assert.equal(area.rows, 5);
        assert.equal(btn.style.display, 'none', 'the button gives way to save / discard');
        area.value = 'Yes, go ahead.';
        $(window, '.mdb-editor-btn')[0].click();
        const edit = lastEdit(posted);
        assert.deepEqual(
            { startLine: edit.startLine, endLine: edit.endLine, expected: edit.expected, replacement: edit.replacement, filePath: edit.filePath },
            { startLine: 3, endLine: 4, expected: '**Answer:**', replacement: '**Answer:** Yes, go ahead.', filePath: '/ws/review.md' },
        );

        send(window, { type: 'editResult', ok: false, error: 'The file changed', editId: edit.editId });
        assert.equal($(window, '.mdb-editor').length, 1, 'a refused save keeps the text');
        assert.match($(window, '.mdb-editor-status')[0].textContent, /changed/);
        $(window, '.mdb-editor-btn')[0].click();
        send(window, { type: 'editResult', ok: true, editId: lastEdit(posted).editId });
        assert.equal($(window, '.mdb-editor').length, 0);
        assert.equal(btn.style.display, '');
    });

    test('MD-4/MD-5: edit mode', () => {
        const { window, posted } = setup();
        send(window, content(DOC));
        const actions = $(window, '.mdb-block-actions');
        assert.equal(actions.length, 3, 'paragraph, list, code — not the heading');
        const shown = (): string => window.getComputedStyle(actions[0]).display;
        assert.equal(shown(), 'none', 'hidden by default');
        window.document.getElementById('editModeBtn').click();
        assert.equal(shown(), 'flex', 'edit mode shows them');

        actions[0].querySelector('.mdb-edit-btn').click();
        const area = $(window, '.mdb-editor textarea')[0];
        assert.equal(area.value, '\nIs the plan right?\n**Answer:**', 'with the newline that separates it from the block before');
        area.value = 'Is the plan right? (v2)\n**Answer:**\n';
        $(window, '.mdb-editor-btn')[0].click();
        assert.deepEqual(
            (({ startLine, endLine, expected, replacement }) => ({ startLine, endLine, expected, replacement }))(lastEdit(posted) as never),
            { startLine: 1, endLine: 4, expected: '\nIs the plan right?\n**Answer:**', replacement: 'Is the plan right? (v2)\n**Answer:**\n' },
            'sent exactly as typed',
        );
        $(window, '.mdb-editor-btn')[1].click();

        $(window, '.mdb-block-actions')[1].querySelector('.mdb-insert-btn').click();
        const insert = $(window, '.mdb-editor textarea')[0];
        assert.equal(insert.value, '');
        insert.value = '\n\nA new paragraph.';
        $(window, '.mdb-editor-btn')[0].click();
        const e = lastEdit(posted);
        assert.equal(e.startLine, 5);
        assert.equal(e.endLine, 7);
        assert.equal(e.replacement, '- item one\n- item two\n\nA new paragraph.', 'appended directly at the end');
    });

    test('MBE-6: a refresh is held while an editor holds typed text', () => {
        const { window } = setup();
        send(window, content(DOC));
        $(window, '.mdb-answer-btn')[0].click();
        $(window, '.mdb-editor textarea')[0].value = 'typed';
        send(window, content(`${DOC}\n\nAdded elsewhere.`));
        window.document.querySelector('#mdbChangeBar [data-change-action="keep"]').click();
        assert.equal($(window, '.mdb-editor').length, 1, 'the open editor survives');
        assert.ok(!window.document.getElementById('contentArea').textContent.includes('Added elsewhere'));
        $(window, '.mdb-editor-btn')[1].click();
        assert.ok(window.document.getElementById('contentArea').textContent.includes('Added elsewhere'), 'applied once closed');
    });

    test('MBE-7: CR/LF on, nothing converted', () => {
        const { window } = setup();
        window.document.getElementById('editModeBtn').click();
        send(window, content(DOC, { crlf: true, lineMap: null }));
        assert.equal($(window, '.mdb-answer-btn').length, 1, 'the shown lines are the file\'s lines');
        assert.ok($(window, '.mdb-block-actions').length > 0);
    });

    test('MBE-8: GFM tables', () => {
        const { window } = setup();
        send(window, content('Intro\n\n| Field | Meaning |\n|---|---|\n| a | first |\n| b | ~~second~~ |'));
        assert.equal($(window, 'table').length, 1);
        assert.equal($(window, 'tbody tr').length, 2);
        assert.equal($(window, 'del').length, 1, 'strikethrough');
    });

    test('MBE-9: a save patches in place', () => {
        const { window, posted } = setup();
        const doc = '# T\n\nfirst\n\nsecond\n\nthird';
        send(window, content(doc));
        window.document.getElementById('editModeBtn').click();
        const firstNode = $(window, '#contentArea p')[0];
        $(window, '.mdb-block-actions')[1].querySelector('.mdb-edit-btn').click();
        const area = $(window, '.mdb-editor textarea')[0];
        assert.equal(area.value, '\nsecond');
        area.value = 'second, merged';
        $(window, '.mdb-editor-btn')[0].click();
        const edit = lastEdit(posted);
        send(window, { type: 'editResult', editId: edit.editId, ok: true });
        assert.equal($(window, '.mdb-editor').length, 0, 'closed');
        assert.deepEqual($(window, '#contentArea p').map((p: Win) => p.textContent.trim()), ['first\nsecond, merged', 'third']);
        assert.equal($(window, '#contentArea h1').length, 1);
        const merged = $(window, '#contentArea p')[0];
        assert.notEqual(merged, firstNode, 'the region was re-rendered');
        // The refresh the save causes carries the same text: nothing re-renders.
        send(window, content('# T\n\nfirst\nsecond, merged\n\nthird'));
        assert.equal($(window, '#contentArea p')[0], merged);
        // The patched block is editable at its new lines.
        $(window, '.mdb-block-actions')[1].querySelector('.mdb-edit-btn').click();
        const again = $(window, '.mdb-editor textarea')[0];
        assert.equal(again.value, '\nthird');
        again.value = '\nthird!';
        $(window, '.mdb-editor-btn')[0].click();
        assert.deepEqual([lastEdit(posted).startLine, lastEdit(posted).endLine], [4, 6]);
    });

    test('MBE-10: unchanged text keeps the nodes', () => {
        const { window } = setup();
        send(window, content(DOC));
        const p = $(window, '#contentArea p')[0];
        send(window, content(DOC));
        assert.equal($(window, '#contentArea p')[0], p);
        send(window, content(`${DOC}\n\nmore`));
        assert.notEqual($(window, '#contentArea p')[0], p, 'changed text renders again');
    });

    test('MBE-11: editing an existing answer', () => {
        const { window, posted } = setup();
        const doc = ['> **BQ-1:** Which?', '>', '> **Answer:** (c) ', '>', '> *Next:* x', '', 'after'].join('\n');
        send(window, content(doc));
        $(window, '.mdb-answer-btn')[0].click();
        const area = $(window, '.mdb-editor textarea')[0];
        assert.equal(area.value, '(c)', 'the answer as written, to edit');
        area.value = '(c) and\nmore detail';
        $(window, '.mdb-editor-btn')[0].click();
        const edit = lastEdit(posted);
        assert.deepEqual([edit.startLine, edit.endLine, edit.expected, edit.replacement],
            [2, 3, '> **Answer:** (c) ', '> **Answer:** (c) and\n> more detail']);
        send(window, { type: 'editResult', ok: true, editId: edit.editId });
        // Shown again after the save: the two-line answer opens whole.
        $(window, '.mdb-answer-btn')[0].click();
        assert.equal($(window, '.mdb-editor textarea')[0].value, '(c) and\nmore detail');
        $(window, '.mdb-editor-btn')[1].click();
        $(window, '.mdb-answer-btn')[0].click();
        $(window, '.mdb-editor-btn')[0].click();
        assert.equal(lastEdit(posted).editId, edit.editId, 'unchanged: nothing is sent');
    });

    test('MBE-12: comment blocks', () => {
        const { window, posted } = setup();
        const doc = ['# T', '', 'First para.', '', '> ⬆️ **C-4** (Bob): old remark', '> more', '', 'Last para.'].join('\n');
        send(window, content(doc, { author: 'Alexis' }));
        const edit = (): Record<string, unknown> => {
            const e = lastEdit(posted);
            return { startLine: e.startLine, endLine: e.endLine, expected: e.expected, replacement: e.replacement };
        };
        // The comment block: its own button, always there; no raw edit / insert of it.
        const commentBlock = $(window, '.mdb-block').find((b: Win) => b.textContent.includes('old remark'));
        assert.equal(commentBlock.querySelectorAll('.mdb-comment-edit-btn').length, 1);
        assert.equal(commentBlock.querySelectorAll('.mdb-edit-btn, .mdb-insert-btn').length, 0);
        assert.equal(commentBlock.querySelectorAll('.mdb-comment-btn').length, 1, 'another comment can follow it');

        // Adding after a paragraph.
        const first = $(window, '.mdb-block').find((b: Win) => b.textContent.includes('First para.'));
        first.querySelector('.mdb-comment-btn').click();
        const area = $(window, '.mdb-editor textarea')[0];
        assert.equal(area.value, '⬆️ **C-5** (Alexis): ', 'the arrow, the next id and the OS user as author; no `>`');
        area.value += 'please clarify\nsecond line';
        $(window, '.mdb-editor-btn')[0].click();
        assert.deepEqual(edit(), { startLine: 2, endLine: 3, expected: 'First para.',
            replacement: 'First para.\n\n> ⬆️ **C-5** (Alexis): please clarify\n> second line' });
        send(window, { type: 'editResult', ok: false, error: 'x', editId: lastEdit(posted).editId });
        $(window, '.mdb-editor-btn')[1].click();

        // Reopening and editing.
        commentBlock.querySelector('.mdb-comment-edit-btn').click();
        const again = $(window, '.mdb-editor textarea')[0];
        assert.equal(again.value, '⬆️ **C-4** (Bob): old remark\nmore');
        again.value = '⬆️ **C-4** (Bob): new remark';
        $(window, '.mdb-editor-btn')[0].click();
        assert.deepEqual(edit(), { startLine: 4, endLine: 6, expected: '> ⬆️ **C-4** (Bob): old remark\n> more',
            replacement: '> ⬆️ **C-4** (Bob): new remark' }, 'another author is kept');
        send(window, { type: 'editResult', ok: false, error: 'x', editId: lastEdit(posted).editId });

        // Emptied: asks again, then removes the block and the blank line around it.
        const count = posted.filter((m) => m.type === 'applyEdit').length;
        const open = $(window, '.mdb-editor textarea')[0];
        open.value = '';
        $(window, '.mdb-editor-btn')[0].click();
        assert.equal(posted.filter((m) => m.type === 'applyEdit').length, count, 'nothing sent yet');
        assert.match($(window, '.mdb-editor-status')[0].textContent, /again/);
        $(window, '.mdb-editor-btn')[0].click();
        assert.deepEqual(edit(), { startLine: 3, endLine: 7, expected: '\n> ⬆️ **C-4** (Bob): old remark\n> more\n', replacement: '' });
    });

    test('MD-12-B: a comment keeps a blank line before the block after it', () => {
        const { window, posted } = setup();
        send(window, content('Para\n- item'));
        window.document.getElementById('editModeBtn').click();
        $(window, '.mdb-block')[0].querySelector('.mdb-comment-btn').click();
        const area = $(window, '.mdb-editor textarea')[0];
        assert.equal(area.value, '⬆️ **C-1** ');
        area.value += 'x';
        $(window, '.mdb-editor-btn')[0].click();
        assert.equal(lastEdit(posted).replacement, 'Para\n\n> ⬆️ **C-1** x\n', 'else `- item` would continue the quote');
    });
    test('MD-12-C: comments in a SOM document', () => {
        const { window } = setup();
        const doc = ['#### <!--[FRED]--> Details', '', 'Why these fields?', '', 'Description: The system must do it.', '', 'Category: Pricing', '', '#### <!--[FREP]--> Priority', '', 'Priority: must'].join('\n');
        send(window, content(doc));
        window.document.getElementById('editModeBtn').click();
        const block = (needle: string): Win => $(window, '.mdb-block').find((b: Win) => b.textContent.includes(needle));
        const visible = (b: Win): boolean => window.getComputedStyle(b.querySelector('.mdb-comment-btn')).display !== 'none';
        assert.equal(visible(block('Description:')), true, 'before the host has spoken: every paragraph');
        send(window, { type: 'somComments', filePath: '/ws/review.md', contentLength: doc.length, nextCommentNumber: 6, formFieldRanges: [[4, 8], [10, 11]] });
        assert.equal(visible(block('Why these fields?')), true, 'the preamble keeps its comment button');
        assert.equal(visible(block('Description:')), false, 'a form field: no comment after it');
        assert.equal(visible(block('Category:')), false);
        assert.equal(visible(block('Priority: must')), false);
        block('Why these fields?').querySelector('.mdb-comment-btn').click();
        assert.equal($(window, '.mdb-editor textarea')[0].value, '⬆️ **C-6** ', 'the runtime\'s next id');
        $(window, '.mdb-editor-btn')[1].click();
        send(window, { type: 'somComments', filePath: '/ws/review.md', contentLength: doc.length + 1, nextCommentNumber: 9, formFieldRanges: [[2, 3]] });
        assert.equal(visible(block('Why these fields?')), true, 'ranges for another text are ignored');
        send(window, content(doc.replace('Why', 'How')));
        assert.equal(visible(block('Description:')), true, 'new content: the old ranges are gone');
    });

    test('MBE-14: reviewing changes, comments and questions', () => {
        const { window, posted } = setup();
        const doc = [
            '# Review',                                                              // 0
            '',                                                                      // 1
            'Keep {++ two ++} copies and {++ two ++} logs, {-- old --} {~~ a ~> b ~~} ok.', // 2
            '',                                                                      // 3
            'Orders {== are archived ==}{>> how long? <<} nightly{>> check <<}.',  // 4
            '',                                                                      // 5
            '> ⬆️ **C-1** (Bob): a remark',                                          // 6
            '',                                                                      // 7
            '> **❓ BQ-01 — scope:** which scope?',                                  // 8
            '> - (a) narrow',                                                        // 9
            '> - **(b)** wide',                                                      // 10
            '> **Answer:**',                                                         // 11
            '',                                                                      // 12
            '> **❓ BQ-02 — size:** which size?',                                    // 13
            '> - (a) small',                                                         // 14
            '> **Answer:** (a)',                                                     // 15
        ].join('\n');
        send(window, content(doc));
        window.document.getElementById('editModeBtn').click();
        const last = (type: string): Win => [...posted].reverse().find((m) => m.type === type);

        // One mark, one click: the decision names the mark by its markup and occurrence in the block.
        const adds = $(window, '.mdb-rm[data-kind="change"]');
        assert.equal(adds.length, 4, 'two additions, a deletion, a substitution');
        adds[1].querySelector('.mdb-rm-accept').click();
        assert.deepEqual(
            (({ startLine, endLine, expected, markup, occurrence, decision }) => ({ startLine, endLine, expected, markup, occurrence, decision }))(last('reviewMark')),
            { startLine: 2, endLine: 3, expected: doc.split('\n')[2], markup: '{++ two ++}', occurrence: 1, decision: 'accept' });
        adds[3].querySelector('.mdb-rm-reject').click();
        assert.deepEqual([last('reviewMark').markup, last('reviewMark').decision], ['{~~ a ~> b ~~}', 'reject']);
        const notes = $(window, '.mdb-rm[data-kind="note"]');
        assert.equal(notes.length, 2, 'the highlight with its comment, and the lone comment');
        assert.equal(notes[0].querySelector('.mdb-rm-accept'), null, 'a comment is not accepted or rejected');
        notes[0].querySelector('.mdb-rm-remove').click();
        assert.deepEqual([last('reviewMark').markup, last('reviewMark').decision], ['{== are archived ==}{>> how long? <<}', 'remove']);

        // A comment block goes with one click.
        $(window, '.mdb-comment-block')[0].querySelector('.mdb-comment-remove-btn').click();
        assert.deepEqual((({ startLine, endLine, expected, replacement }) => ({ startLine, endLine, expected, replacement }))(lastEdit(posted)),
            { startLine: 5, endLine: 8, expected: '\n> ⬆️ **C-1** (Bob): a remark\n', replacement: '' });

        // The whole document.
        window.document.getElementById('acceptAllBtn').click();
        assert.deepEqual((({ filePath, decision }) => ({ filePath, decision }))(last('reviewAllChanges')), { filePath: '/ws/review.md', decision: 'accept' });
        window.document.getElementById('rejectAllBtn').click();
        assert.equal(last('reviewAllChanges').decision, 'reject');

        // Navigation: the mode picked in the action bar, then next / previous.
        const next = window.document.getElementById('navNextBtn');
        const prev = window.document.getElementById('navPrevBtn');
        const current = (): Win => window.document.querySelector('.mdb-nav-current');
        pickKinds(window, ['changes']);
        next.click();
        assert.equal(current(), adds[0]);
        next.click();
        assert.equal(current(), adds[1]);
        prev.click();
        assert.equal(current(), adds[0]);
        prev.click();
        assert.equal(current(), adds[3], 'wraps around');
        pickKinds(window, ['comments']);
        next.click();
        assert.ok(current().classList.contains('mdb-comment-block'));
        pickKinds(window, ['inline']);
        next.click();
        assert.equal(current(), notes[0]);
        pickKinds(window, ['questions']);
        next.click();
        next.click();
        assert.equal(current(), $(window, '.mdb-answer-btn')[1], 'every question, answered or not');
        assert.equal($(window, '.mdb-editor').length, 0, 'questions mode only goes there');
        pickKinds(window, ['unanswered']);
        next.click();
        assert.equal(current(), $(window, '.mdb-answer-btn')[0]);
        assert.equal($(window, '.mdb-editor textarea')[0].value, '(b)', 'opened with the recommended option');
        $(window, '.mdb-editor-btn')[1].click();

        // The answer button prefills too; its popup answers with one click.
        const answer = $(window, '.mdb-answer-btn')[0];
        answer.click();
        assert.equal($(window, '.mdb-editor textarea')[0].value, '(b)');
        $(window, '.mdb-editor-btn')[1].click();
        answer.dispatchEvent(new window.MouseEvent('mouseenter'));
        const options = $(window, '.mdb-options-pop .mdb-option');
        assert.deepEqual(options.map((o: Win) => o.textContent.trim()), ['(a) narrow', '(b) wide', 'Write an answer…']);
        assert.ok(options[1].classList.contains('mdb-option-recommended'));
        options[0].click();
        assert.deepEqual((({ startLine, endLine, expected, replacement }) => ({ startLine, endLine, expected, replacement }))(lastEdit(posted)),
            { startLine: 11, endLine: 12, expected: '> **Answer:**', replacement: '> **Answer:** (a)' });
        const answered = $(window, '.mdb-answer-btn')[1];
        answered.click();
        assert.equal($(window, '.mdb-editor textarea')[0].value, '(a)', 'an answered question opens with its answer');
    });

    test('MBE-15: editing with CR/LF on', () => {
        const { window, posted } = setup();
        // File: 0 '# T', 1 '', 2 'json: "a\\nb"', 3 '', 4 'Plain para.', 5 '', 6 '**Answer:**'
        // Shown (converted): the escaped break splits line 2 into two shown lines.
        const shown = ['# T', '', 'json: "a', 'b"', '', 'Plain para.', '', '**Answer:**'].join('\n');
        send(window, content(shown, { crlf: true, lineMap: [0, 1, -1, -1, 3, 4, 5, 6] }));
        window.document.getElementById('editModeBtn').click();
        const block = (needle: string): Win => $(window, '.mdb-block').find((b: Win) => b.textContent.includes(needle));
        assert.equal(block('json:').querySelectorAll('.mdb-edit-btn').length, 0, 'converted line breaks: no edit');
        assert.equal(block('Plain para.').querySelectorAll('.mdb-edit-btn').length, 1, 'a block of file lines keeps its buttons');
        assert.equal($(window, '.mdb-answer-btn').length, 1, 'answers too');
        block('Plain para.').querySelector('.mdb-insert-btn').click();
        const area = $(window, '.mdb-editor textarea')[0];
        area.value = ' More.';
        $(window, '.mdb-editor-btn')[0].click();
        const edit = lastEdit(posted);
        assert.deepEqual([edit.startLine, edit.endLine, edit.expected], [4, 5, 'Plain para.'], 'file lines, not shown lines');
        assert.match(String(edit.replacement), /^Plain para\. ?More\.$/);
    });

    test('MBE-13: inline review marks', () => {
        const { window } = setup();
        const text = [
            'The system {++ must ++}{-- should --} keep {~~ two ~> three ~~} copies.',
            '',
            'Orders {== are archived ==}{>> after how long? <<} nightly{>> check with OPS <<}.',
            '',
            'Code: `{++ not a mark ++}`',
            '',
            '> **Answer:** {++ yes ++}',
        ].join('\n');
        send(window, content(text));
        const add = $(window, 'ins.mdb-cm-add')[0];
        assert.equal(add.textContent.trim(), 'must');
        assert.ok(add.querySelector('.codicon-diff-added'), 'an icon marks it');
        const del = $(window, 'del.mdb-cm-del')[0];
        assert.equal(del.textContent.trim(), 'should');
        assert.ok(del.querySelector('.codicon-diff-removed'));
        const sub = $(window, '.mdb-cm-sub')[0];
        assert.equal(sub.querySelector('del').textContent, 'two');
        assert.equal(sub.querySelector('ins').textContent, 'three');
        assert.ok(sub.querySelector('.codicon-diff-modified'));
        const hl = $(window, 'mark.mdb-cm-mark')[0];
        assert.equal(hl.textContent.trim(), 'are archived');
        assert.equal(hl.getAttribute('title'), 'after how long?');
        const notes = $(window, '.mdb-cm-comment');
        assert.deepEqual(notes.map((n: Win) => n.textContent.trim()), ['after how long?', 'check with OPS']);
        assert.ok(notes.every((n: Win) => n.querySelector('.codicon-comment')));
        assert.equal($(window, 'code')[0].textContent, '{++ not a mark ++}', 'code keeps its text');
        assert.equal($(window, '.mdb-answer-btn').length, 1, 'a mark in an answer does not hide its marker');
    });

    const QUESTIONS = [
        '# Q',                                     // 0
        '',                                        // 1
        '> **❓ BQ-01 — scope:** which scope?',    // 2
        '> - (a) narrow',                          // 3
        '> - **(b)** wide',                        // 4
        '> **Answer:**',                           // 5
        '',                                        // 6
        '> **❓ BQ-02 — size:** which size?',      // 7
        '> - **(a)** small',                       // 8
        '> **Answer:**',                           // 9
        '',                                        // 10
        '> **❓ BQ-03 — colour:** which colour?',  // 11
        '> - **(c)** red',                         // 12
        '> **Answer:**',                           // 13
    ].join('\n');
    const pickMode = (window: Win, value: string): void => pickKinds(window, [value]);
    const nextBtn = (window: Win): Win => window.document.getElementById('navNextBtn');
    const current = (window: Win): Win => window.document.querySelector('.mdb-nav-current');
    const answerIndex = (window: Win, el: Win): number => $(window, '.mdb-answer-btn').indexOf(el);

    test('MBE-16: navigation goes on after a save or a decision', () => {
        const { window, posted } = setup();
        send(window, content(QUESTIONS));
        pickMode(window, 'unanswered');
        nextBtn(window).click();
        assert.equal(answerIndex(window, current(window)), 0);
        $(window, '.mdb-editor-btn')[0].click();
        send(window, { type: 'editResult', ok: true, editId: lastEdit(posted).editId });
        assert.equal($(window, '.mdb-answer-btn')[0].dataset.unanswered, undefined, 'the saved answer is answered');
        nextBtn(window).click();
        assert.equal(answerIndex(window, current(window)), 1, 'the next question, not the same one again');
        $(window, '.mdb-editor-btn')[1].click();

        pickMode(window, 'questions');
        nextBtn(window).click();
        assert.equal(answerIndex(window, current(window)), 2, 'other kinds go on from the current target');
        current(window).click();
        $(window, '.mdb-editor-btn')[0].click();
        send(window, { type: 'editResult', ok: true, editId: lastEdit(posted).editId });
        nextBtn(window).click();
        assert.equal(answerIndex(window, current(window)), 0, 'after the last question: around to the first');

        // A decided mark: next goes to the one that took its place.
        const marks = 'Keep {++ one ++} and {++ two ++} and {++ three ++}.';
        send(window, content(marks));
        window.document.getElementById('editModeBtn').click();
        pickMode(window, 'changes');
        nextBtn(window).click();
        nextBtn(window).click();
        current(window).querySelector('.mdb-rm-accept').click();
        send(window, content('Keep {++ one ++} and two and {++ three ++}.'));
        nextBtn(window).click();
        assert.equal(current(window).dataset.raw, '{++ three ++}');
    });

    test('MBE-17: Save and next', () => {
        const { window, posted } = setup();
        send(window, content(QUESTIONS));
        $(window, '.mdb-answer-btn')[0].click();
        const buttons = $(window, '.mdb-editor-btn');
        assert.deepEqual(buttons.map((b: Win) => b.textContent.trim()), ['Save', 'Discard', 'Save and next']);
        buttons[2].click();
        const edit = lastEdit(posted);
        assert.equal(edit.replacement, '> **Answer:** (b)');
        send(window, { type: 'editResult', ok: true, editId: edit.editId });
        assert.equal(answerIndex(window, current(window)), 1, 'the next unanswered question');
        assert.equal($(window, '.mdb-editor textarea')[0].value, '(a)', 'opened with its recommended option');

        // Nothing changed: no save, straight on.
        const before = posted.length;
        $(window, '.mdb-answer-btn')[1].style.display = '';
        $(window, '.mdb-editor-btn')[1].click();
        send(window, content(QUESTIONS.replace('> **Answer:**\n\n> **❓ BQ-03', '> **Answer:** (a)\n\n> **❓ BQ-03')));
        $(window, '.mdb-answer-btn')[1].click();
        $(window, '.mdb-editor-btn')[2].click();
        assert.equal(posted.filter((m) => m.type === 'applyEdit').length, posted.slice(0, before).filter((m) => m.type === 'applyEdit').length);
        assert.equal(answerIndex(window, current(window)), 2, 'went on without saving');
        assert.equal($(window, '.mdb-editor').length, 1, 'only the next one is open');
    });

    test('MBE-18: going to a question shows the question', () => {
        const { window } = setup();
        send(window, content(QUESTIONS));
        const area = window.document.getElementById('contentArea');
        const rect = (top: number, height: number): () => Record<string, number> => () => ({ top, bottom: top + height, left: 0, right: 0, width: 0, height });
        area.getBoundingClientRect = rect(0, 400);
        Object.defineProperty(area, 'clientHeight', { value: 400 });
        pickMode(window, 'questions');
        nextBtn(window).click();
        const question = $(window, '.mdb-answer-btn')[1].closest('.mdb-block');
        question.getBoundingClientRect = rect(500, 60);
        $(window, '.mdb-answer-btn')[1].getBoundingClientRect = rect(540, 20);
        area.scrollTop = 1000;
        nextBtn(window).click();
        assert.equal(answerIndex(window, current(window)), 1);
        assert.equal(area.scrollTop, 1492, 'the question at the top (8px pad), not its answer button');
    });

    test('MBE-19: several kinds at once', () => {
        const { window } = setup();
        const doc = [
            '# R',                                          // 0
            '',                                             // 1
            'Keep {++ two ++} copies.',                     // 2
            '',                                             // 3
            '> **❓ BQ-01 — scope:** which scope?',        // 4
            '> - **(a)** narrow',                           // 5
            '> **Answer:** (a)',                            // 6
            '',                                             // 7
            'Then {-- old --} text.',                       // 8
            '',                                             // 9
            '> **❓ BQ-02 — size:** which size?',          // 10
            '> - **(b)** big',                              // 11
            '> **Answer:**',                                // 12
        ].join('\n');
        send(window, content(doc));
        const btn = window.document.getElementById('navKindBtn');
        const pop = window.document.getElementById('navKindPop');
        assert.equal(btn.textContent.trim(), 'Unanswered', 'unanswered questions by default: the usual review');
        assert.ok(pop.hidden, 'the popup is closed');
        btn.click();
        assert.equal(pop.hidden, false, 'the button opens it');
        const label = (): string => btn.textContent.trim();

        pickKinds(window, ['changes', 'questions']);
        assert.equal(label(), 'Changes + 1');
        const seen: string[] = [];
        for (let i = 0; i < 5; i++) {
            nextBtn(window).click();
            const c = current(window);
            seen.push(c.classList.contains('mdb-rm') ? c.dataset.raw : `Q${answerIndex(window, c) + 1}`);
        }
        assert.deepEqual(seen, ['{++ two ++}', 'Q1', '{-- old --}', 'Q2', '{++ two ++}'], 'both kinds, in document order');
        assert.equal($(window, '.mdb-editor').length, 0, 'questions without Unanswered only go there');

        pickKinds(window, ['changes', 'unanswered']);
        nextBtn(window).click();
        nextBtn(window).click();
        assert.equal(answerIndex(window, current(window)), 1);
        assert.equal($(window, '.mdb-editor').length, 1, 'with Unanswered ticked an unanswered question opens');
        $(window, '.mdb-editor-btn')[1].click();

        pickKinds(window, ['changes', 'comments', 'inline', 'questions', 'unanswered', 'marked', 'agent', 'errors', 'releaseChanges']);
        assert.equal(label(), 'All');
        pickKinds(window, []);
        assert.equal(label(), 'Nothing');
        const before = current(window);
        nextBtn(window).click();
        assert.equal(current(window), before, 'nothing ticked: the arrows do nothing');
    });

    test('MBE-20: reload', () => {
        const { window, posted } = setup();
        send(window, content(DOC));
        const first = $(window, '.mdb-block')[0];
        window.document.getElementById('reloadBtn').click();
        assert.equal(posted[posted.length - 1].type, 'reload');
        send(window, content(DOC));
        assert.notEqual($(window, '.mdb-block')[0], first, 'rendered again although the text is the same');
        assert.equal(window.document.getElementById('contentArea').scrollTop, 0);

        $(window, '.mdb-answer-btn')[0].click();
        assert.equal($(window, '.mdb-editor').length, 1);
        window.document.getElementById('reloadBtn').click();
        send(window, content(DOC.replace('Is the plan right?', 'Is the plan still right?')));
        assert.equal($(window, '.mdb-editor').length, 0, 'the open editor goes');
        assert.match(window.document.getElementById('contentArea').textContent, /still right/, 'the new text is shown, not held');
        const kept = $(window, '.mdb-block')[0];
        send(window, content(DOC.replace('Is the plan right?', 'Is the plan still right?')));
        assert.equal($(window, '.mdb-block')[0], kept, 'without Reload an unchanged refresh still renders nothing');
    });

    test('MBE-21: busy while saving', () => {
        const { window, posted } = setup();
        send(window, content(QUESTIONS));
        const body = window.document.body;
        const area = window.document.getElementById('contentArea');
        const overlay = window.document.getElementById('busyOverlay');
        const busy = (): boolean => body.classList.contains('mdb-busy');
        assert.equal(busy(), false);
        assert.ok(overlay.hidden, 'no indicator');

        $(window, '.mdb-answer-btn')[0].click();
        $(window, '.mdb-editor-btn')[0].click();
        assert.equal(busy(), true, 'saving');
        assert.equal(overlay.hidden, false, 'the indicator shows');
        assert.match(overlay.textContent, /Saving/);
        assert.equal(area.hasAttribute('inert'), true, 'the document takes no input');
        send(window, { type: 'editResult', ok: true, editId: lastEdit(posted).editId });
        assert.equal(busy(), false, 'the result ends it');
        assert.equal(area.hasAttribute('inert'), false);

        $(window, '.mdb-answer-btn')[1].click();
        $(window, '.mdb-editor-btn')[0].click();
        send(window, { type: 'editResult', ok: false, error: 'changed', editId: lastEdit(posted).editId });
        assert.equal(busy(), false, 'a refused save ends it too');
        $(window, '.mdb-editor-btn')[1].click();

        window.document.getElementById('acceptAllBtn').click();
        assert.equal(busy(), true, 'accept all');
        send(window, { type: 'actionDone' });
        assert.equal(busy(), false, 'the host says it is done (nothing changed, or it failed)');
        window.document.getElementById('rejectAllBtn').click();
        assert.equal(busy(), true);
        send(window, content(QUESTIONS.replace('which size?', 'which sizes?')));
        assert.equal(busy(), false, 'the new content ends it');
    });

    test('MBE-22: no search or navigation while a text area is open', () => {
        const { window } = setup();
        send(window, content(QUESTIONS));
        const ids = ['searchInput', 'searchClearBtn', 'navPrevBtn', 'navNextBtn', 'navKindBtn'];
        const disabled = (): boolean[] => ids.map((id) => window.document.getElementById(id).disabled);
        assert.deepEqual(disabled(), ids.map(() => false));
        $(window, '.mdb-answer-btn')[0].click();
        assert.deepEqual(disabled(), ids.map(() => true), 'an editor is open');
        $(window, '.mdb-editor-btn')[1].click();
        assert.deepEqual(disabled(), ids.map(() => false), 'closed again');
    });

    test('MBE-23: the navigation count', async () => {
        const { window } = setup();
        const doc = [
            '# R', '',
            'Keep {++ two ++} copies.', '',
            '> **❓ BQ-01 — scope:** which scope?', '> - **(a)** narrow', '> **Answer:** (a)', '',
            'Then {-- old --} text.', '',
            '> **❓ BQ-02 — size:** which size?', '> - **(b)** big', '> **Answer:**',
        ].join('\n');
        send(window, content(doc));
        const count = (): string => window.document.getElementById('navCount').textContent;
        await new Promise((r) => setTimeout(r, 150));
        assert.equal(count(), '–/1', 'Unanswered by default: one target, none current yet');
        pickKinds(window, ['changes', 'questions']);
        assert.equal(count(), '–/4');
        nextBtn(window).click();
        assert.equal(count(), '1/4');
        nextBtn(window).click();
        assert.equal(count(), '2/4');
        window.document.getElementById('navPrevBtn').click();
        assert.equal(count(), '1/4');
        pickKinds(window, ['changes']);
        assert.equal(count(), '1/2', 'the current change is one of the changes');
        pickKinds(window, []);
        assert.equal(count(), '', 'nothing ticked: no count');

        pickKinds(window, ['unanswered']);
        assert.equal(count(), '–/1');
        send(window, content(doc.replace('> **Answer:**\n', '> **Answer:** (b)\n').replace(/> \*\*Answer:\*\*$/, '> **Answer:** (b)')));
        await new Promise((r) => setTimeout(r, 150));
        assert.equal(count(), '0/0', 'the document changed: nothing unanswered is left');
    });

    test('MBE-24: editing an inline comment', () => {
        const { window, posted } = setup();
        send(window, content(['# Notes', '', 'Orders {== are archived ==}{>> how long? <<} nightly{>> check <<}.'].join('\n')));
        window.document.getElementById('editModeBtn').click();
        const notes = (): Win[] => $(window, '.mdb-rm[data-kind="note"]');
        const last = (type: string): Win => [...posted].reverse().find((m) => m.type === type);
        assert.deepEqual(notes().map((n) => n.querySelector('.mdb-rm-edit').title), ['Edit this comment', 'Edit this comment']);

        // The lone comment: the runtime writes it (editMarkComment).
        notes()[1].querySelector('.mdb-rm-edit').click();
        let area = $(window, '.mdb-editor textarea')[0];
        assert.equal(area.value, 'check', 'opened on the comment text');
        area.value = 'check twice';
        $(window, '.mdb-editor-btn')[0].click();
        assert.deepEqual((({ startLine, endLine, markup, occurrence, decision, text }) => ({ startLine, endLine, markup, occurrence, decision, text }))(last('reviewMark')),
            { startLine: 2, endLine: 3, markup: '{>> check <<}', occurrence: 0, decision: 'edit', text: 'check twice' });
        assert.equal($(window, '.mdb-editor').length, 0, 'the editor closed');
        send(window, { type: 'actionDone' });

        // Saved empty, a lone comment is removed.
        notes()[1].querySelector('.mdb-rm-edit').click();
        $(window, '.mdb-editor textarea')[0].value = '  ';
        $(window, '.mdb-editor-btn')[0].click();
        assert.deepEqual([last('reviewMark').markup, last('reviewMark').decision], ['{>> check <<}', 'remove']);
        send(window, { type: 'actionDone' });

        // The highlight's, emptied: the comment goes, the highlight stays — and offers to add one.
        notes()[0].querySelector('.mdb-rm-edit').click();
        area = $(window, '.mdb-editor textarea')[0];
        assert.equal(area.value, 'how long?');
        area.value = '';
        $(window, '.mdb-editor-btn')[0].click();
        assert.equal(lastEdit(posted).replacement, 'Orders {== are archived ==} nightly{>> check <<}.');
        send(window, { type: 'editResult', ok: true, editId: lastEdit(posted).editId });
        assert.equal(notes()[0].querySelector('.mdb-rm-edit').title, 'Add a comment');

        // A comment cannot hold a mark delimiter: the editor says so and keeps the text.
        notes()[1].querySelector('.mdb-rm-edit').click();
        const before = posted.length;
        $(window, '.mdb-editor textarea')[0].value = 'a <<} b';
        $(window, '.mdb-editor-btn')[0].click();
        assert.equal(posted.length, before, 'nothing written');
        assert.match(window.document.querySelector('.mdb-editor-status').textContent, /cannot contain/);
    });

    test('MBE-25: comments on changes', () => {
        const { window, posted } = setup();
        send(window, content(['# Notes', '',
            'Expire after {~~ 30 ~> 15 ~~}{>> [~~ 30 ~> 15 ~~] why shorter? <<} minutes{++ on shared devices ++}.', '',
            'Kept 15{>> [~~ 30 ~> 15 ~~ | accepted] why shorter? <<} days.'].join('\n')));
        window.document.getElementById('editModeBtn').click();
        const last = (type: string): Win => [...posted].reverse().find((m) => m.type === type);
        const changes = $(window, '.mdb-rm[data-kind="change"]');
        assert.equal(changes.length, 2);

        // The commented change: its comment is drawn inside it, once, with its own buttons; no Comment button.
        const sub = changes[0];
        assert.equal(sub.dataset.raw, '{~~ 30 ~> 15 ~~}');
        assert.equal(sub.querySelector(':scope > .mdb-rm-actions .mdb-rm-comment'), null, 'it has its comment');
        const own = sub.querySelector('.mdb-rm[data-kind="note"]');
        assert.equal(own.dataset.raw, '{>> [~~ 30 ~> 15 ~~] why shorter? <<}');
        assert.equal(own.textContent.trim(), 'why shorter?', 'the quote is not shown a second time');
        own.querySelector('.mdb-rm-edit').click();
        const area = $(window, '.mdb-editor textarea')[0];
        assert.equal(area.value, 'why shorter?', 'opened on the comment, without the quote');
        area.value = 'is 15 enough?';
        $(window, '.mdb-editor-btn')[0].click();
        assert.deepEqual([last('reviewMark').markup, last('reviewMark').decision, last('reviewMark').text],
            ['{>> [~~ 30 ~> 15 ~~] why shorter? <<}', 'edit', 'is 15 enough?']);
        send(window, { type: 'actionDone' });
        sub.querySelector(':scope > .mdb-rm-actions .mdb-rm-accept').click();
        assert.deepEqual([last('reviewMark').markup, last('reviewMark').decision], ['{~~ 30 ~> 15 ~~}', 'accept'], 'the change is decided on its own');
        send(window, { type: 'actionDone' });

        // A change without a comment: Comment opens an empty editor; the runtime writes it.
        const add = changes[1];
        add.querySelector('.mdb-rm-comment').click();
        const box = $(window, '.mdb-editor textarea')[0];
        assert.equal(box.value, '');
        $(window, '.mdb-editor-btn')[0].click();
        assert.match(window.document.querySelector('.mdb-editor-status').textContent, /Write the comment first/);
        box.value = 'needed?';
        $(window, '.mdb-editor-btn')[0].click();
        assert.deepEqual((({ markup, occurrence, decision, text }) => ({ markup, occurrence, decision, text }))(last('reviewMark')),
            { markup: '{++ on shared devices ++}', occurrence: 0, decision: 'comment', text: 'needed?' });
        send(window, { type: 'actionDone' });

        // A change comment left by a decided change: the change and its outcome as a label, then the comment.
        const notes = $(window, '.mdb-rm[data-kind="note"]');
        const decided = notes[notes.length - 1];
        assert.equal(decided.dataset.raw, '{>> [~~ 30 ~> 15 ~~ | accepted] why shorter? <<}');
        assert.match(decided.textContent, /30\s*→\s*15\s*\(accepted\):\s*why shorter\?/);
        decided.querySelector('.mdb-rm-remove').click();
        assert.deepEqual([last('reviewMark').markup, last('reviewMark').decision], ['{>> [~~ 30 ~> 15 ~~ | accepted] why shorter? <<}', 'remove']);
        assert.equal(notes.length, 2, 'both change comments count as inline comments for the navigation');
    });

    test('MBE-26: a form table edited and saved', () => {
        const { window, posted } = setup();
        const doc = ['# T', '', '| TomSpecField | Value |', '| --- | --- |', '| DataType | uuid |', '',
            '| Section | TomSpecField | Value |', '| --- | --- | --- |', '| KEATT-REFE-REF | Ref | role |', '', 'after'].join('\n');
        send(window, content(doc));
        window.document.getElementById('editModeBtn').click();
        const form = (): Win => $(window, 'table')[0];
        const before = form();
        form().closest('.mdb-block').querySelector('.mdb-edit-btn').click();
        const area = $(window, '.mdb-editor textarea')[0];
        area.value = area.value.replace('uuid', 'text');
        $(window, '.mdb-editor-btn')[0].click();
        send(window, { type: 'editResult', editId: lastEdit(posted).editId, ok: true });
        assert.notEqual(form(), before, 'patched: the table re-rendered');
        assert.ok(form().textContent.includes('text'));
        assert.ok(form().classList.contains('mdb-form-table'), 'still a form table');
        assert.ok(form().closest('.mdb-block').classList.contains('mdb-no-comment'), 'still without a comment button');
        assert.ok(window.document.getElementById('KEATT-REFE-REF'), 'the section table\'s anchor');
        // The section table itself edited: its row anchored again.
        $(window, 'table')[1].closest('.mdb-block').querySelector('.mdb-edit-btn').click();
        const again = $(window, '.mdb-editor textarea')[0];
        again.value = again.value.replace('role', 'user');
        $(window, '.mdb-editor-btn')[0].click();
        send(window, { type: 'editResult', editId: lastEdit(posted).editId, ok: true });
        const row = window.document.getElementById('KEATT-REFE-REF');
        assert.ok(row && row.textContent.includes('user') && row.classList.contains('mdb-id-row'), 'the patched row is anchored');
    });
    test('MBE-27: attributed marks, decided through the page and the host', () => {
        const T = '2026-11-05T10:00+01:00';
        const doc = ['# Notes', '',
            `Users {++ must ++}{@alice} log in {-- twice --}{@bob ${T}} with {~~ a password ~> a key ~~}{@carol} {++ must ++}{@dave}.`, '',
            `Orders {== are archived ==}{>> how long? <<}{@bob ${T}} nightly{>> check <<}{@erin}.`, '',
            `Expire after {~~ 30 ~> 15 ~~}{@alice}{>> [~~ 30 ~> 15 ~~] why shorter? <<}{@${T}} minutes.`].join('\n');
        const { window, posted } = setup();
        send(window, content(doc));
        window.document.getElementById('editModeBtn').click();
        const last = (): Win => [...posted].reverse().find((m) => m.type === 'reviewMark');
        /** What the host writes for the page's last reviewMark: the block decided by the runtime. */
        const host = (): string => {
            const m = last();
            const r = reviewMarkEdit(doc, { startLine: m.startLine, endLine: m.endLine, expected: m.expected, markup: m.markup, occurrence: m.occurrence, decision: m.decision, text: m.text });
            assert.equal(r.ok, true, `${m.decision} ${m.markup}: ${JSON.stringify(r)}`);
            return r.ok ? r.text.split('\n')[m.startLine] : '';
        };
        const changes = $(window, '.mdb-rm[data-kind="change"]');
        assert.deepEqual(changes.map((c) => [c.dataset.raw, c.dataset.authors]), [
            ['{++ must ++}', 'alice'], ['{-- twice --}', 'bob'], ['{~~ a password ~> a key ~~}', 'carol'], ['{++ must ++}', 'dave'], ['{~~ 30 ~> 15 ~~}', 'alice'],
        ]);
        // Accept and reject, each kind of change; the second `{++ must ++}` is the one its occurrence names.
        changes[0].querySelector('.mdb-rm-accept').click();
        assert.equal(host(), `Users must log in {-- twice --}{@bob ${T}} with {~~ a password ~> a key ~~}{@carol} {++ must ++}{@dave}.`);
        changes[1].querySelector('.mdb-rm-reject').click();
        assert.match(host(), /^Users \{\+\+ must \+\+\}\{@alice\} log in twice with/);
        changes[2].querySelector('.mdb-rm-accept').click();
        assert.match(host(), / with a key \{\+\+ must \+\+\}\{@dave\}\.$/);
        changes[3].querySelector('.mdb-rm-reject').click();
        assert.equal(last().occurrence, 1);
        assert.equal(host(), `Users {++ must ++}{@alice} log in {-- twice --}{@bob ${T}} with {~~ a password ~> a key ~~}{@carol}.`);
        // Remove: a commented highlight and a lone comment, both attributed.
        const notes = $(window, '.mdb-rm[data-kind="note"]');
        notes[0].querySelector('.mdb-rm-remove').click();
        assert.equal(host(), 'Orders are archived nightly{>> check <<}{@erin}.');
        notes[1].querySelector('.mdb-rm-remove').click();
        assert.equal(host(), `Orders {== are archived ==}{>> how long? <<}{@bob ${T}} nightly.`);
        // Comment an attributed change: the runtime writes the change comment after its token.
        changes[0].querySelector('.mdb-rm-comment').click();
        $(window, '.mdb-editor textarea')[0].value = 'why must?';
        $(window, '.mdb-editor-btn')[0].click();
        assert.deepEqual([last().markup, last().decision, last().text], ['{++ must ++}', 'comment', 'why must?']);
        assert.match(host(), /^Users \{\+\+ must \+\+\}\{@alice\}\{>> \[\+\+ must \+\+\] why must\? <<\}\{@[0-9T:+-]+\} log in/);
        send(window, { type: 'actionDone' });
        // Edit the comments: a change comment with its change time, and a highlight's attributed one.
        const changeComment = changes[4].querySelector('.mdb-rm[data-kind="note"]');
        changeComment.querySelector('.mdb-rm-edit').click();
        $(window, '.mdb-editor textarea')[0].value = 'because of the audit';
        $(window, '.mdb-editor-btn')[0].click();
        assert.match(host(), /^Expire after \{~~ 30 ~> 15 ~~\}\{@alice\}\{>> \[~~ 30 ~> 15 ~~\] because of the audit <<\}\{@[0-9T:+-]+\} minutes\.$/);
        send(window, { type: 'actionDone' });
        notes[0].querySelector('.mdb-rm-edit').click();
        $(window, '.mdb-editor textarea')[0].value = 'seven years';
        $(window, '.mdb-editor-btn')[0].click();
        assert.equal(last().decision, 'edit');
        assert.match(host(), /^Orders \{== are archived ==\}\{>> seven years <<\}\{@bob [0-9T:+-]+\} nightly/);
        // Changes taken back by their changes' own comment: accepting the commented change keeps its comment.
        changes[4].querySelector('.mdb-rm-accept').click();
        assert.match(host(), /^Expire after 15\{>> \[~~ 30 ~> 15 ~~ \| accepted\] why shorter\? <<\}/);
    });
});
