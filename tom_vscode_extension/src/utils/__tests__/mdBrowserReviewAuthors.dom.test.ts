/**
 * The Markdown Browser's review authors, the check-here marker and long comments, in a JSDOM running the
 * real webview script (media/markdownBrowser/main.js + blocks.js + marked + media/shared/mdOverlay.js).
 *
 *   RA-1 `___check here___` is drawn as a badge; the navigation kind "Marked: check here" steps through them
 *   RA-2 authors: a comment block's `(author)`, an attribution token after a mark (`{@alice}`) and after a
 *        change's own comment become `data-authors`; an agent's (`agent_<role>`, `agent:<role>`) `data-agent`;
 *        the token is shown once
 *   RA-3 the kind "Agent comments" finds the agents' comment blocks and inline comments only
 *   RA-4 Whose: the popup lists the document's authors and "(no author)"; unticking one leaves its comments
 *        and changes out of the arrows and the count; questions are not filtered
 *   RA-5 a comment longer than 200 characters (block or inline) gets the overlay and preview-editor buttons,
 *        a short one none; they post renderMarkdown / openMarkdownPreview with the whole comment, and the host's
 *        markdownHtml opens the overlay
 *   RA-6 the helpers: mdbCommentAuthor, mdbCommentHeader, mdbCommentBody, mdbAttribution, mdbIsAgentAuthor
 *   RA-7 change times (SOM §11.9.10) are not authors: a comment header's `(agent_x, 2026-11-07T14:05+01:00)`
 *        and `(2026-11-07T14:05+01:00)`, a token's `{@alice 2026-11-07T14:05+01:00}` and `{@2026-11-07T14:05+01:00}`
 *        give the authors without the time (none for the time alone); the agent flag holds
 *   RA-8 the check-here comment mark `{>> check here: <why> <<}` (SOM §11.9.3), in a value and at the start of a
 *        comment block, is drawn as the eye badge followed by its why; "Marked: check here" steps through the marks
 *        and the older flags alike; a plain comment mark gets no badge
 *   RA-9 `{name}` placeholders in prose are text: `{name}`, `[a label]{name}`, `{user_id}` and `[x]{key=v}` render
 *        as written, no reading-notation span; a span `[x]{.provenance}` still is one
 */

import test, { describe } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { JSDOM } from 'jsdom';

const ROOT = join(__dirname, '..', '..', '..');
const asset = (file: string): string => readFileSync(join(ROOT, 'media', 'markdownBrowser', file), 'utf-8');
const MARKED = readFileSync(join(ROOT, 'node_modules', 'marked', 'lib', 'marked.umd.js'), 'utf-8');
const OVERLAY = readFileSync(join(ROOT, 'media', 'shared', 'mdOverlay.js'), 'utf-8');

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Win = any;

function setup(): { window: Win; posted: Array<Record<string, unknown>> } {
    const body = asset('index.html').split('<body>')[1].split('<script')[0].replace(/\{\{[a-zA-Z]+\}\}/g, '');
    const dom = new JSDOM(`<!DOCTYPE html><head><style>${asset('style.css')}</style></head><body>${body}</body>`, { runScripts: 'outside-only', pretendToBeVisual: true });
    const window = dom.window as Win;
    const posted: Array<Record<string, unknown>> = [];
    window.acquireVsCodeApi = () => ({ postMessage: (m: Record<string, unknown>) => posted.push(m), setState: () => undefined });
    window.eval(MARKED);
    window.eval(OVERLAY);
    window.eval(readFileSync(join(ROOT, 'media', 'shared', 'mdQuestions.js'), 'utf-8'));
    window.eval(asset('blocks.js'));
    window.eval(asset('teamReview.js'));
    window.eval(asset('main.js'));
    return { window, posted };
}
const send = (window: Win, msg: Record<string, unknown>): void => { window.dispatchEvent(new window.MessageEvent('message', { data: msg })); };
const show = (window: Win, text: string): void =>
    send(window, { type: 'mdContent', content: text, filePath: '/ws/review.md', relativePath: 'review.md', crlf: false });
const $ = (window: Win, sel: string): Win[] => [...window.document.querySelectorAll(sel)];
const pickKinds = (window: Win, kinds: string[]): void => {
    const boxes = $(window, '#navKindPop input[data-nav-kind]');
    boxes.forEach((b) => { b.checked = kinds.includes(b.dataset.navKind); });
    boxes[0].dispatchEvent(new window.Event('change', { bubbles: true }));
};
const count = (window: Win): string => window.document.getElementById('navCount').textContent;
const openPopup = (window: Win): void => { window.document.getElementById('navKindBtn').click(); };

const LONG = 'This needs a closer look because the retention rule contradicts the archive section, '
    + 'and the two cannot both hold once the ledger is replayed after a restore; the reviewer should decide '
    + 'which of the two wins before the gate.';

const DOC = [
    '# Review',
    '',
    'The retention period is {~~30~>15~~}{@alice} days. ___check here___',
    '',
    '> ⬆️ **C-1** (agent_spec_author): ___check here___ the retention conflicts with §4.',
    '',
    'Archive after a year.{>> keep it? <<}{@agent:reviewer} And {>> short note <<}',
    '',
    '> ⬆️ **C-2** (Alexis): ' + LONG,
    '',
    '> ⬆️ **C-3**: unsigned',
    '',
    'A change with a comment: {++ new ++}{>>[++ new ++] why added? <<}{@agent_spec_author}',
    '',
    'Is the plan right?',
    '**Answer:**',
].join('\n');

describe('Markdown Browser: review authors, check-here, long comments', () => {
    test('RA-1: the check-here marker', () => {
        const { window } = setup();
        show(window, DOC);
        const marks = $(window, '.mdb-check-here');
        assert.equal(marks.length, 2);
        assert.match(marks[0].textContent, /check here/);
        assert.doesNotMatch(window.document.querySelector('.markdown-body').textContent, /___/);
        pickKinds(window, ['marked']);
        assert.equal(count(window), '–/2');
    });

    test('RA-2: authors on comments and marks', () => {
        const { window } = setup();
        show(window, DOC);
        const blocks = $(window, '.mdb-comment-block');
        assert.deepEqual(blocks.map((b) => [b.dataset.authors ?? '', b.dataset.agent ?? '']),
            [['agent_spec_author', '1'], ['Alexis', ''], ['', '']]);
        const change = $(window, '.mdb-rm[data-kind="change"]')[0];
        assert.equal(change.dataset.authors, 'alice');
        assert.equal(change.dataset.agent, undefined);
        const notes = $(window, '.mdb-rm[data-kind="note"]');
        assert.deepEqual(notes.map((n) => n.dataset.authors ?? ''), ['agent:reviewer', '', 'agent_spec_author']);
        assert.deepEqual(notes.map((n) => n.dataset.agent ?? ''), ['1', '', '1']);
        const text = window.document.querySelector('.markdown-body').textContent;
        assert.equal(text.split('{@alice}').length - 1, 1, 'the token is shown once');
        assert.equal(text.split('{@agent_spec_author}').length - 1, 1);
    });

    test('RA-3: agent comments', () => {
        const { window } = setup();
        show(window, DOC);
        pickKinds(window, ['agent']);
        assert.equal(count(window), '–/3', 'C-1, the inline comment and the change comment');
        window.document.getElementById('navNextBtn').click();
        assert.ok(window.document.querySelector('.mdb-nav-current').classList.contains('mdb-comment-block'));
    });

    test('RA-4: whose comments and changes', () => {
        const { window } = setup();
        show(window, DOC);
        openPopup(window);
        const authors = $(window, '#navAuthors input[data-nav-author]');
        assert.deepEqual(authors.map((b) => b.dataset.navAuthor), ['Alexis', 'alice', 'agent_spec_author', 'agent:reviewer', '']);
        assert.ok(authors.every((b) => b.checked));
        assert.match(window.document.getElementById('navAuthors').textContent, /\(no author\)/);
        pickKinds(window, ['comments', 'changes', 'inline', 'questions']);
        assert.equal(count(window), '–/9', '3 blocks, 2 changes, 3 inline comments, 1 question');
        const untick = (name: string) => {
            const box = authors.find((b) => b.dataset.navAuthor === name);
            box.checked = false;
            box.dispatchEvent(new window.Event('change', { bubbles: true }));
        };
        untick('alice');
        assert.equal(count(window), '–/8');
        untick('');
        assert.equal(count(window), '–/5', 'C-3, the unsigned inline comment and the unsigned change go too');
        untick('agent_spec_author');
        assert.equal(count(window), '–/3', 'C-1 and the change comment go; the question stays');
        openPopup(window);
        openPopup(window);
        assert.equal($(window, '#navAuthors input[data-nav-author="alice"]')[0].checked, false, 'the choice survives reopening');
    });

    test('RA-5: long comments open in the overlay or the preview editor', () => {
        const { window, posted } = setup();
        show(window, DOC + '\n\nInline: {>> ' + LONG + ' <<}\n');
        const views = $(window, '.mdb-md-view');
        assert.equal(views.length, 2, 'C-2 and the long inline comment; the short ones none');
        const [overlayBtn, editorBtn] = [...views[0].querySelectorAll('.mdb-md-btn')] as Win[];
        overlayBtn.click();
        editorBtn.click();
        assert.deepEqual(posted.filter((m) => m.type === 'renderMarkdown' || m.type === 'openMarkdownPreview').map((m) => [m.type, m.markdown, m.title]),
            [['renderMarkdown', LONG, 'Comment — Alexis'], ['openMarkdownPreview', LONG, 'Comment — Alexis']]);
        send(window, { type: 'markdownHtml', title: 'Comment — Alexis', html: '<p>rendered</p>' });
        const overlay = window.document.querySelector('.tom-md-overlay');
        assert.ok(overlay.classList.contains('visible'));
        assert.match(overlay.textContent, /rendered/);
        const inline = views[1].querySelector('.mdb-md-btn');
        assert.equal(inline.dataset.md, LONG);
    });

    test('RA-6: the helpers', () => {
        const { window } = setup();
        assert.equal(window.mdbCommentAuthor('> ⬆️ **C-12** (agent_spec_author): text'), 'agent_spec_author');
        assert.equal(window.mdbCommentAuthor('> ⬆️ **C-3**: text'), '');
        assert.equal(window.mdbCommentBody('⬆️ **C-12** (Alexis): the text'), 'the text');
        assert.deepEqual(JSON.parse(JSON.stringify(window.mdbAttribution('{@agent_x +bob -carol} rest'))),
            { raw: '{@agent_x +bob -carol}', authors: ['agent_x'], voters: ['bob', 'carol'], votes: [{ member: 'bob', vote: 'accept' }, { member: 'carol', vote: 'reject' }], changedAt: '' });
        assert.deepEqual(JSON.parse(JSON.stringify(window.mdbAttribution('{@alice +bob 2026-11-07T14:05+01:00}'))),
            { raw: '{@alice +bob 2026-11-07T14:05+01:00}', authors: ['alice'], voters: ['bob'], votes: [{ member: 'bob', vote: 'accept' }], changedAt: '2026-11-07T14:05+01:00' });
        assert.deepEqual(JSON.parse(JSON.stringify(window.mdbAttribution('{@2026-11-08T09:00Z}'))),
            { raw: '{@2026-11-08T09:00Z}', authors: [], voters: [], votes: [], changedAt: '2026-11-08T09:00Z' });
        assert.deepEqual([...window.mdbAttribution('{@alice 2026-11-07}').authors], ['alice', '2026-11-07'], 'not of the time\'s shape: a member id');
        assert.deepEqual(JSON.parse(JSON.stringify(window.mdbCommentHeader('> ⬆️ **C-4** (Eve, 2026-11-09T17:42+01:00): text'))),
            { author: 'Eve', changedAt: '2026-11-09T17:42+01:00' });
        assert.deepEqual(JSON.parse(JSON.stringify(window.mdbCommentHeader('> ⬆️ **C-4** (2026-11-09T17:42+01:00): text'))),
            { author: '', changedAt: '2026-11-09T17:42+01:00' });
        assert.equal(window.mdbCommentBody('⬆️ **C-4** (Eve, 2026-11-09T17:42+01:00): the text'), 'the text');
        assert.equal(window.mdbAttribution('no token'), null);
        assert.deepEqual(['agent', 'agent_spec_author', 'agent:reviewer', 'Agent_X', 'agentur', 'alice'].map(window.mdbIsAgentAuthor),
            [true, true, true, true, false, false]);
    });

    test('RA-7: change times are not authors', () => {
        const { window } = setup();
        show(window, [
            '# Review',
            '',
            'Kept {~~30~>15~~}{@alice 2026-11-07T14:05+01:00} days and {++ more ++}{@2026-11-07T14:05+01:00}.',
            '',
            '> ⬆️ **C-1** (agent_spec_author, 2026-11-07T14:05+01:00): timed.',
            '',
            '> ⬆️ **C-2** (2026-11-07T14:05+01:00): time alone.',
            '',
            'A change: {++ new ++}{>>[++ new ++] why? <<}{@agent_spec_author 2026-11-08T09:00Z}',
        ].join('\n'));
        const blocks = $(window, '.mdb-comment-block');
        assert.deepEqual(blocks.map((b) => [b.dataset.authors ?? '', b.dataset.agent ?? '']), [['agent_spec_author', '1'], ['', '']]);
        const changes = $(window, '.mdb-rm[data-kind="change"]');
        assert.deepEqual(changes.map((c) => c.dataset.authors ?? ''), ['alice', '', '']);
        const notes = $(window, '.mdb-rm[data-kind="note"]');
        assert.deepEqual(notes.map((n) => [n.dataset.authors ?? '', n.dataset.agent ?? '']), [['agent_spec_author', '1']]);
    });

    test('RA-8: the check-here comment mark', () => {
        const { window } = setup();
        show(window, [
            '# Review',
            '',
            'Keep the data for 30 days.{>> check here: the retention conflicts with §4 <<}{@agent_spec_author}',
            '',
            '> ⬆️ **C-1** (agent_spec_author): {>> Check here: the archive is undecided <<} see §5.',
            '',
            'An older flag. ___check here___',
            '',
            'A plain note.{>> just a note <<}',
        ].join('\n'));
        const marks = $(window, '.mdb-check-here');
        assert.equal(marks.length, 3, 'two comment marks and the older flag');
        const inValue = window.document.querySelector('.mdb-cm-check-here');
        assert.match(inValue.textContent, /check here\s*the retention conflicts with §4/);
        assert.doesNotMatch(inValue.textContent, /check here:/, 'the prefix is the badge');
        assert.equal($(window, '.mdb-cm-check-here').length, 2);
        assert.equal(inValue.closest('.mdb-rm').dataset.authors, 'agent_spec_author', 'still a comment mark with its author');
        const plain = $(window, '.mdb-rm[data-kind="note"]').find((n) => /just a note/.test(n.textContent));
        assert.equal(plain.querySelector('.mdb-check-here'), null, 'a plain comment gets no badge');
        pickKinds(window, ['marked']);
        assert.equal(count(window), '–/3');
    });

    test('RA-9: {name} placeholders are text', () => {
        const { window } = setup();
        show(window, [
            '# Placeholders',
            '',
            'The template writes {name} and {user_id} into [a label]{name}, and [x]{key=v} stays too.',
            '',
            'A span [taken from the brief]{.provenance} is one.',
        ].join('\n'));
        const body = window.document.querySelector('.markdown-body');
        const first = body.querySelectorAll('p')[0];
        assert.equal(first.textContent, 'The template writes {name} and {user_id} into [a label]{name}, and [x]{key=v} stays too.');
        assert.equal(first.querySelector('.mdb-rs'), null, 'no reading-notation span in the placeholders\' paragraph');
        assert.ok(body.querySelectorAll('p')[1].querySelector('.mdb-rs'), 'a real span is still one');
    });
});
