/**
 * Deciding inline review marks (CriticMarkup, SOM §11.9.3) in Markdown text
 * through the TomSpecs runtime's annot4 API — what the Markdown Browser's
 * accept / reject / remove buttons do. The text (a block, or a whole file) is
 * held as one content value of a scratch `SpecDocument`, so the runtime's own
 * rules decide what the text becomes: accepted changes stay, rejected ones are
 * undone, a removed comment leaves the text it was on, and the whitespace rules
 * hold. Any Markdown file works this way, a TomSpecs document or not, and a
 * SOM document that loads read-only (parse rejections) too: only the marks'
 * text changes.
 *
 * vscode-free.
 */

import {
    K_SPEC_HEADLINE_FIELD, SpecDocument, SpecMarkDecision, SpecReviewAnnotations, releaseCleanText, removeAnnotationBlocksText,
    replaceAnnotationBlocksText, type SpecChangeWriter, type SpecMarkDecisionValue,
} from 'tom_som_typescript_runtime';

import { applyMdLineEdit, type MdLineEditResult } from '../utils/markdownBrowserEdits';

const SCRATCH = 'text';

/** The kinds that are changes; highlights and comments are not. */
const CHANGE_KINDS = new Set<string>(['insertion', 'deletion', 'substitution']);

/**
 * A change a reviewer decides: a change mark that is not a release change mark. A release change mark (its
 * change-item token `{#…}`, SOM §11.9.3) records what a release changed and is never accepted or rejected here.
 */
const isReviewChange = (m: { markKind: string; releaseChange: boolean }): boolean => CHANGE_KINDS.has(m.markKind) && !m.releaseChange;

/**
 * A mark's identity as the Markdown Browser names it: its markup without the tokens after it — the attribution token
 * `{@…}` (SOM §11.9.8, written by every member, agent and runtime change comment) and the change-item token `{#…}`.
 * The runtime's `markup` carries them; the page posts the mark alone (its `data-raw`), and counts its `occurrence` among
 * the marks of the block with the same identity — the runtime's list order, so both count alike.
 */
export function markIdentity(markup: string): string {
    return markup.replace(/(?:\{[@#][^{}]*\})+$/, '');
}

/** The marks of `notes` whose identity is `markup`'s, in document order. */
function marksNamed(notes: SpecReviewAnnotations, markup: string): ReturnType<SpecReviewAnnotations['listMarks']> {
    const id = markIdentity(markup);
    return notes.listMarks().filter((m) => markIdentity(m.markup) === id);
}

/** The refusal of a release change mark. */
const RELEASE_CHANGE_REFUSAL = 'This is a release change mark (it names the change items it belongs to): it records what the release changed and is not accepted or rejected.';

function scratch(text: string): { doc: SpecDocument; notes: SpecReviewAnnotations } {
    const doc = new SpecDocument();
    doc.setContent(SCRATCH, text);
    return { doc, notes: new SpecReviewAnnotations(doc) };
}

export type MarkDecisionResult = { ok: true; text: string } | { ok: false; reason: string };

/**
 * `text` with one mark decided: the `occurrence`-th (0-based) mark whose markup
 * is `markup`, its tokens aside ({@link markIdentity}). `accept` takes a change (and removes a highlight or a comment,
 * keeping the text it was on); `reject` undoes a change. A release change mark is refused.
 */
export function decideMark(
    text: string,
    mark: { markup: string; occurrence: number; decision: 'accept' | 'reject' },
): MarkDecisionResult {
    const { doc, notes } = scratch(text);
    const same = marksNamed(notes, mark.markup);
    const entry = same[mark.occurrence];
    if (!entry) {
        return { ok: false, reason: `The mark ${mark.markup} is not in the text (any more). Reload the document.` };
    }
    if (entry.releaseChange) { return { ok: false, reason: RELEASE_CHANGE_REFUSAL }; }
    const decision: SpecMarkDecisionValue = mark.decision === 'accept' ? SpecMarkDecision.ACCEPT : SpecMarkDecision.REJECT;
    notes.decideMarks({ [entry.id]: decision }, { revision: notes.revision() });
    return { ok: true, text: doc.content(SCRATCH) ?? '' };
}

/**
 * `text` with a comment written through the runtime (SOM §11.9.3): `comment`
 * puts a change comment, quoting the change, right after the
 * `occurrence`-th change mark whose markup is `markup`, its tokens aside (`commentChange`);
 * `edit` replaces the comment of a comment mark, a change comment (its quote
 * kept) or a commented highlight (`editMarkComment`). The runtime refuses an
 * empty text, one holding a mark delimiter or a blank line, a change that has
 * its comment already and a mark that is not a change (comment) or holds no
 * comment (edit); its reason is passed on.
 */
export function commentMark(
    text: string,
    mark: { markup: string; occurrence: number; op: 'comment' | 'edit'; comment: string },
): MarkDecisionResult {
    const { doc, notes } = scratch(text);
    const entry = marksNamed(notes, mark.markup)[mark.occurrence];
    if (!entry) {
        return { ok: false, reason: `The mark ${mark.markup} is not in the text (any more). Reload the document.` };
    }
    if (entry.releaseChange) { return { ok: false, reason: RELEASE_CHANGE_REFUSAL }; }
    try {
        if (mark.op === 'comment') {
            notes.commentChange(entry.id, mark.comment.trim(), { revision: notes.revision() });
        } else {
            notes.editMarkComment(entry.id, mark.comment.trim(), { revision: notes.revision() });
        }
    } catch (err) {
        return { ok: false, reason: err instanceof Error ? err.message : String(err) };
    }
    return { ok: true, text: doc.content(SCRATCH) ?? '' };
}

/**
 * `text` with every change mark accepted or rejected; highlights and comments
 * stay for their own decision, and a change's comment records the outcome. Release change marks stay.
 */
export function decideAllChanges(text: string, decision: 'accept' | 'reject'): { text: string; decided: number } {
    const { doc, notes } = scratch(text);
    const changes = notes.listMarks().filter(isReviewChange);
    if (changes.length === 0) { return { text, decided: 0 }; }
    const value: SpecMarkDecisionValue = decision === 'accept' ? SpecMarkDecision.ACCEPT : SpecMarkDecision.REJECT;
    notes.decideMarks(Object.fromEntries(changes.map((m) => [m.id, value])), { revision: notes.revision() });
    return { text: doc.content(SCRATCH) ?? '', decided: changes.length };
}

/**
 * `text` with every change mark `author` made (its attribution token names
 * them, alone or with others, SOM §11.9.8) accepted or rejected — "accept all
 * of Bob's". Votes do not count as authorship; other marks and release change marks stay.
 */
export function decideAuthorChanges(text: string, author: string, decision: 'accept' | 'reject'): { text: string; decided: number } {
    const { doc, notes } = scratch(text);
    const changes = notes.listMarks().filter((m) => isReviewChange(m) && m.authors.includes(author));
    if (changes.length === 0) { return { text, decided: 0 }; }
    const value: SpecMarkDecisionValue = decision === 'accept' ? SpecMarkDecision.ACCEPT : SpecMarkDecision.REJECT;
    notes.decideMarks(Object.fromEntries(changes.map((m) => [m.id, value])), { revision: notes.revision() });
    return { text: doc.content(SCRATCH) ?? '', decided: changes.length };
}

/**
 * `fileText` with one mark of a block decided, for the Markdown Browser: lines
 * `startLine..endLine` must still hold `expected` (what the browser showed);
 * the decided block replaces them. `remove` takes a comment or a highlight's
 * comment out, the text it was on staying; `comment` and `edit` write `text`
 * (commentMark).
 */
export function reviewMarkEdit(
    fileText: string,
    edit: {
        startLine: number; endLine: number; expected: string; markup: string; occurrence: number;
        decision: 'accept' | 'reject' | 'remove' | 'comment' | 'edit';
        /** For `comment` and `edit`: the comment's text. */
        text?: string;
    },
    /** In a release in work: the release's writer, for an accepted proposal (release_cycles 05a_rcy3b). */
    writerFor?: ReleaseWriterFor,
): MdLineEditResult {
    const check = applyMdLineEdit(fileText, { startLine: edit.startLine, endLine: edit.endLine, expected: edit.expected, replacement: edit.expected });
    if (!check.ok) { return check; }
    const block = edit.expected.replace(/\r\n/g, '\n');
    const decided = edit.decision === 'comment' || edit.decision === 'edit'
        ? commentMark(block, { markup: edit.markup, occurrence: edit.occurrence, op: edit.decision, comment: edit.text ?? '' })
        : writerFor
            ? decideMarkInRelease(block, { markup: edit.markup, occurrence: edit.occurrence, decision: edit.decision === 'reject' ? 'reject' : 'accept' }, writerFor)
            : decideMark(block, { markup: edit.markup, occurrence: edit.occurrence, decision: edit.decision === 'reject' ? 'reject' : 'accept' });
    if (!decided.ok) { return decided; }
    return applyMdLineEdit(fileText, { startLine: edit.startLine, endLine: edit.endLine, expected: edit.expected, replacement: decided.text });
}

// ---------------------------------------------------------------------------
// In a release in work (release_cycles 05a_rcy3b): accepted proposals and text edits as release change marks
// ---------------------------------------------------------------------------

/** Makes the release's write path for a document (spec-release-marks.ts); refuses as that module does. */
export type ReleaseWriterFor = (document: SpecDocument) => SpecChangeWriter;

/** The text of a value: content (`field` null), a form field, or the headline (`@headline`). */
export function valueOf(doc: SpecDocument, path: string, field: string | null): string {
    if (field === null) { return doc.content(path) ?? ''; }
    if (field === K_SPEC_HEADLINE_FIELD) { return doc.headline(path) ?? ''; }
    return doc.formField(path, field) ?? '';
}
export function setValueOf(doc: SpecDocument, path: string, field: string | null, text: string): void {
    if (field === null) { doc.setContent(path, text); } else if (field === K_SPEC_HEADLINE_FIELD) { doc.setHeadline(path, text); } else { doc.setFormField(path, field, text); }
}

/**
 * Decide inline marks of `doc` in a release in work (SOM §11.9.3): the runtime's `decideMarks` with the release's
 * change writer, which writes a reviewer's accepted change proposal as a release change mark (it keeps the other
 * proposals and records the section's heading change ids); a rejection, a comment or highlight removed is written as
 * without a writer. An accepted proposal needs the writer (the release's change items); release change marks are
 * refused. Answers the marks decided.
 */
export function decideMarksInRelease(doc: SpecDocument, writer: SpecChangeWriter | null, decisions: ReadonlyMap<string, 'accept' | 'reject'>): number {
    const byId = new Map(new SpecReviewAnnotations(doc).listMarks().map((m) => [m.id, m]));
    for (const [id, decision] of decisions) {
        const m = byId.get(id);
        if (!m) { throw new Error(`no inline mark ${id} in the document`); }
        if (m.releaseChange) { throw new Error(RELEASE_CHANGE_REFUSAL); }
        if (decision === 'accept' && CHANGE_KINDS.has(m.markKind) && !writer) {
            throw new Error('An accepted proposal is a change of the release: it needs the release\'s change items.');
        }
    }
    const notes = new SpecReviewAnnotations(doc, { changeWriter: writer });
    const values = new Map<string, SpecMarkDecisionValue>();
    for (const [id, decision] of decisions) { values.set(id, decision === 'accept' ? SpecMarkDecision.ACCEPT : SpecMarkDecision.REJECT); }
    notes.decideMarks(values, { revision: notes.revision() });
    return decisions.size;
}

/** The marks of `doc` a decide-all takes: the reviewers' change proposals (never a release change), optionally of one author. */
function proposalIds(doc: SpecDocument, author?: string): string[] {
    return new SpecReviewAnnotations(doc).listMarks()
        .filter((m) => isReviewChange(m) && (author === undefined || m.authors.includes(author)))
        .map((m) => m.id);
}

const SCRATCH_RELEASE = 'text';
function scratchOf(text: string): SpecDocument {
    const doc = new SpecDocument();
    doc.setContent(SCRATCH_RELEASE, text);
    return doc;
}

/**
 * {@link decideMark} in a release in work: an accepted change proposal becomes a release change mark through the
 * writer `writerFor` makes (asked for only then: a rejection needs no change item).
 */
export function decideMarkInRelease(text: string, mark: { markup: string; occurrence: number; decision: 'accept' | 'reject' }, writerFor: ReleaseWriterFor): MarkDecisionResult {
    const doc = scratchOf(text);
    const entry = marksNamed(new SpecReviewAnnotations(doc), mark.markup)[mark.occurrence];
    if (!entry) { return { ok: false, reason: `The mark ${mark.markup} is not in the text (any more). Reload the document.` }; }
    if (entry.releaseChange) { return { ok: false, reason: RELEASE_CHANGE_REFUSAL }; }
    if (mark.decision === 'reject' || !CHANGE_KINDS.has(entry.markKind)) { return decideMark(text, mark); }
    try {
        decideMarksInRelease(doc, writerFor(doc), new Map([[entry.id, 'accept']]));
    } catch (e) {
        return { ok: false, reason: e instanceof Error ? e.message : String(e) };
    }
    return { ok: true, text: doc.content(SCRATCH_RELEASE) ?? '' };
}

/**
 * {@link decideAllChanges} / {@link decideAuthorChanges} in a release in work: accepting writes every proposal (of
 * `author`, when given) as a release change mark; rejecting is plain. Release change marks stay.
 */
export function decideChangesInRelease(text: string, decision: 'accept' | 'reject', writerFor: ReleaseWriterFor, author?: string): { text: string; decided: number } {
    if (decision === 'reject') { return author === undefined ? decideAllChanges(text, 'reject') : decideAuthorChanges(text, author, 'reject'); }
    const doc = scratchOf(text);
    const ids = proposalIds(doc, author);
    if (ids.length === 0) { return { text, decided: 0 }; }
    decideMarksInRelease(doc, writerFor(doc), new Map(ids.map((id) => [id, 'accept'])));
    return { text: doc.content(SCRATCH_RELEASE) ?? '', decided: ids.length };
}

/** Whether `before` → `after` changes specification text: not only blocks (an answer, a comment) or proposals. */
export function editsSpecificationText(before: string, after: string): boolean {
    const clean = (t: string): string => releaseCleanText(removeAnnotationBlocksText(t.replace(/\r\n/g, '\n')));
    return clean(before) !== clean(after);
}

/**
 * A block edit `before` → `after` in a release in work: an edit of annotations only (an answer, a comment, a
 * proposal) is written as it is; an edit of the text is written as release change marks through the writer — the
 * block's annotations as `after` has them (an answer written with it is kept), its text marked against the round
 * original, the reviewers' proposals it does not touch kept. A text edit that also adds or removes a comment or
 * question block is refused (`mixedEdit`: do them one after the other).
 */
export function releaseTextEdit(before: string, after: string, writerFor: ReleaseWriterFor): MarkDecisionResult {
    if (!editsSpecificationText(before, after)) { return { ok: true, text: after }; }
    const base = replaceAnnotationBlocksText(before.replace(/\r\n/g, '\n'), after.replace(/\r\n/g, '\n'));
    if (base === null) {
        return { ok: false, reason: 'mixedEdit: this edit changes the text and adds or removes a comment or question block at once; in a release in work write the comment and the text change one after the other.' };
    }
    const doc = scratchOf(base);
    try {
        writerFor(doc).setValue(SCRATCH_RELEASE, null, releaseCleanText(after.replace(/\r\n/g, '\n')));
    } catch (e) {
        return { ok: false, reason: e instanceof Error ? e.message : String(e) };
    }
    return { ok: true, text: doc.content(SCRATCH_RELEASE) ?? '' };
}

/** A line of a quote block (a comment or question block, or a quote of the text): it starts with `>`. */
const QUOTE_LINE = /^[ \t]*>/;

/**
 * {@link releaseTextEdit} for the MD Browser's line edit of `fileText` (mdbrelanswer1). The page posts an answer, an
 * option pick or a proposed answer as the answer's lines only, not its question block, and on that fragment no
 * question block is found, so the answer would be marked. When the first edited line is a quote line, the edit is
 * decided on the whole quote block around the edited lines (the file's lines before and after): an edit of
 * annotations only there is written as it is. Otherwise, and for a text edit, as {@link releaseTextEdit} decides on
 * the posted lines. Lines as `applyMdLineEdit` counts them: from 0, `endLine` exclusive.
 */
export function releaseLineEdit(
    fileText: string, edit: { startLine: number; endLine: number; expected: string; replacement: string }, writerFor: ReleaseWriterFor,
): MarkDecisionResult {
    const lines = fileText.split(/\r?\n/);
    const { startLine, endLine } = edit;
    if (startLine >= 0 && startLine < lines.length && endLine >= startLine && endLine <= lines.length && QUOTE_LINE.test(lines[startLine])) {
        let start = startLine;
        while (start > 0 && QUOTE_LINE.test(lines[start - 1])) { start--; }
        let end = endLine;
        while (end < lines.length && QUOTE_LINE.test(lines[end])) { end++; }
        if (start < startLine || end > endLine) {
            const before = lines.slice(start, end).join('\n');
            const after = [...lines.slice(start, startLine), ...edit.replacement.split(/\r\n|\r|\n/), ...lines.slice(endLine, end)].join('\n');
            if (!editsSpecificationText(before, after)) { return { ok: true, text: edit.replacement }; }
        }
    }
    return releaseTextEdit(edit.expected, edit.replacement, writerFor);
}

/**
 * Every annotation of `doc` removed in a release in work, its release change marks kept (the round end removes them,
 * after its report): the runtime's `removeAllAnnotations` with the release's change writer — every reviewer's mark
 * accepted, a change proposal as a release change mark, then every comment and question block removed. Without a
 * writer (no change items) there is no proposal to accept (the caller refuses one first): the other marks are
 * decided and the blocks removed, the release change marks kept. The caller refuses conflict blocks first. Answers
 * what was removed.
 */
export function removeAllAnnotationsInRelease(doc: SpecDocument, writer: SpecChangeWriter | null): { marks: number; blocks: number } {
    const before = new SpecReviewAnnotations(doc);
    const marks = before.listMarks().filter((m) => !m.releaseChange);
    const blocks = before.list().filter((a) => a.kind === 'comment' || a.kind === 'question');
    if (writer) {
        new SpecReviewAnnotations(doc, { changeWriter: writer }).removeAllAnnotations();
        return { marks: marks.length, blocks: blocks.length };
    }
    if (marks.length > 0) { decideMarksInRelease(doc, null, new Map(marks.map((m) => [m.id, 'accept']))); }
    const values = new Map(blocks.map((a) => [`${a.path}\u0000${a.field ?? ''}`, { path: a.path, field: a.field ?? null }]));
    for (const v of values.values()) {
        const text = valueOf(doc, v.path, v.field);
        const without = removeAnnotationBlocksText(text);
        if (without !== text) { setValueOf(doc, v.path, v.field, without); }
    }
    return { marks: marks.length, blocks: blocks.length };
}
