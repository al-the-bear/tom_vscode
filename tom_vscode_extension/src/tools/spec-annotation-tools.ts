/**
 * TomSpecs (SOM) review-annotation tools — the questions, reviewer comments and
 * inline marks inside a document's content values (SOM §11.9), read and edited
 * through the runtime's SpecReviewAnnotations, never by parsing the Markdown
 * here:
 *
 *   tomAi_specAnnotations        list them (or those under a path), with counts and the marks revision
 *   tomAi_specInsertComment      a comment block after a paragraph
 *   tomAi_specInsertQuestion     a question block after a paragraph, or directly after a comment
 *   tomAi_specSetAnswer          write (or clear) a question's answer
 *   tomAi_specEditComment        replace a comment's text
 *   tomAi_specAssignCommentIds   give every comment without an id the next one
 *   tomAi_specResolveAnnotation  remove one comment or question once it has been applied
 *   tomAi_specDecideMarks        accept / reject inline marks, by id or all under a path
 *   tomAi_specRemoveAllAnnotations  every mark accepted, every comment and question removed
 *
 * The writers share the edit cycle of the other spec edit tools
 * (spec-edit-core.ts): revision check, read-only refusal, dry run with diff,
 * validation before and after. Each is also a batch op of tomAi_specApplyEdits
 * ({@link ANNOTATION_BATCH_OPS}). Reading a document without its annotations is
 * tomAi_specRender with `withoutAnnotations`.
 *
 * Positions inside a value are 0-based line numbers; paragraphs are the
 * blank-line separated blocks of the value (annotation blocks count; a blank
 * line inside fenced code does not end one).
 */

import {
    K_SPEC_HEADLINE_FIELD,
    NotationFindingCode,
    SpecDocument,
    applyInlineMarksText,
    scanNotation,
    SpecMarkDecision,
    SpecNodeKind,
    SpecQuestionDraft,
    SpecReviewAnnotations,
    type SpecMarkDecisionValue,
    type SpecReviewAnnotation,
} from 'tom_som_typescript_runtime';

import { SharedToolDefinition } from './shared-tool-registry';
import { FILE_PARAM, FIRST_LOOK, PATH_PARAM_HINT, SpecToolDeps, documentHeader, failure, json, liveDeps, loadDocument, memberAuthorFor, resolveInput, toWorkspacePath } from './spec-tool-common';
import {
    EDIT_PARAMS,
    RESULT_NOTE,
    SpecEditRefusal,
    VALUE_LEAVES,
    editTool,
    requireKind,
    runEdit,
    type EditContext,
    type OpInput,
    type OpOutcome,
    type SpecEditOptions,
} from './spec-edit-core';
import { SomSpecInspector } from '../services/som-spec-inspector';
import { decideMarksInRelease, removeAllAnnotationsInRelease } from '../services/review-marks';
import { CHANGE_ITEMS_PARAM } from './spec-release-marks';
import { findSpecDocuments } from './spec-tools';
import type { LoadedSomDocument } from '../services/som-document-store';

// ---------------------------------------------------------------------------
// Inputs
// ---------------------------------------------------------------------------

export type AnnotationKind = 'comment' | 'question' | 'mark' | 'conflict';

export interface SpecAnnotationsInput {
    /** One document: its annotations listed. Or pass `dir`. */
    file?: string;
    /** A folder: the counts of every SOM document under it, no lists. */
    dir?: string;
    /** With `dir`: at most this many documents (default 200, max 2000). */
    maxResults?: number;
    /** With `dir`: how long the search and the reading may take, in ms (default 10 s, max 120 s). */
    timeBudgetMs?: number;
    /** Only the annotations at or below this path. */
    path?: string;
    kinds?: AnnotationKind[];
    /** Questions without a team answer, and conflicts without a decision, only. */
    openOnly?: boolean;
    /** At most this many of each kind (default 200). */
    limit?: number;
}

/** Where an annotation goes: a content value, or a form field's value. */
interface ValueTarget {
    path: string;
    field?: string;
}

/**
 * Where in a value an annotation goes: after paragraph `afterParagraph`, or
 * after the paragraph a text anchor names — exactly one of the three.
 */
/** The change time a write records (SOM §11.9.10); default now. */
interface ChangeTime {
    /** `2026-11-07T14:05+01:00`: seconds cut, the offset kept as given. */
    at?: string;
}

interface ParagraphAnchor {
    afterParagraph?: number;
    /** The paragraph that begins with this text (both trimmed, case-sensitive). */
    afterTextStart?: string;
    /** The paragraph that contains this text. */
    afterTextContains?: string;
}

export interface SpecInsertCommentInput extends SpecEditOptions, ValueTarget, ParagraphAnchor, ChangeTime {
    text: string;
    author?: string;
    id?: string;
}

export interface SpecQuestionInput {
    id: string;
    topic: string;
    text: string;
    options?: string[];
    recommended?: string;
    recommendation?: string;
    assumption?: string;
    starred?: boolean;
}

export interface SpecInsertQuestionInput extends SpecEditOptions, ParagraphAnchor, ChangeTime {
    question: SpecQuestionInput;
    afterComment?: string;
    path?: string;
    field?: string;
}

export interface SpecSetAnswerInput extends SpecEditOptions, ChangeTime {
    questionId: string;
    answer: string;
    /** A review member's individual answer `**Answer (<id>):**` (§11.9.8); default the user's member id; '' the team answer. */
    author?: string;
}

export interface SpecEditCommentInput extends SpecEditOptions, ChangeTime {
    commentId: string;
    text: string;
}

export interface SpecAssignCommentIdsInput extends SpecEditOptions {
    floor?: number;
}

export interface SpecResolveAnnotationInput extends SpecEditOptions {
    id: string;
}

export interface SpecDecideMarksInput extends SpecEditOptions {
    decisions?: Record<string, string>;
    all?: 'accept' | 'reject';
    path?: string;
    marksRevision?: string;
}

export type SpecRemoveAllAnnotationsInput = SpecEditOptions;

export interface SpecCommentChangeInput extends SpecEditOptions, ChangeTime {
    markId: string;
    text: string;
    author?: string;
    marksRevision?: string;
}

export interface SpecEditMarkCommentInput extends SpecEditOptions, ChangeTime {
    markId: string;
    text: string;
    marksRevision?: string;
}

// ---------------------------------------------------------------------------
// Shared
// ---------------------------------------------------------------------------

const DEFAULT_LIMIT = 200;

/** The document's root id qualifies a comment id cited outside it (`SBP C-12`). */
function annotationsOf(document: LoadedSomDocument['document'], loaded: LoadedSomDocument): SpecReviewAnnotations {
    return new SpecReviewAnnotations(document, { qualifier: loaded.root.sectionId ?? null });
}

/**
 * The annotations an edit writes through. With the document's model, a marked
 * write compares a Markdown value in its canonical form (SOM §11.3, *Markdown
 * inside a value*): a reformatting is no change mark.
 */
function notesOf(ctx: EditContext): SpecReviewAnnotations {
    return new SpecReviewAnnotations(ctx.loaded.document, {
        qualifier: ctx.loaded.root.sectionId ?? null,
        model: ctx.editor.reflection.model,
    });
}

function invalid(message: string): never {
    throw new SpecEditRefusal('invalidInput', message);
}

function requireText(value: unknown, name: string): string {
    if (typeof value !== 'string' || value.trim() === '') { invalid(`\`${name}\` must be a non-empty string.`); }
    return value as string;
}

function requireParagraph(value: unknown): number {
    if (!Number.isInteger(value) || (value as number) < -1) { invalid('`afterParagraph` must be a whole number, -1 for the start of the value.'); }
    return value as number;
}

/** How long a candidate's text is quoted when an anchor is refused. */
const CANDIDATE_EXCERPT = 80;

const hasAnchor = (a: ParagraphAnchor): boolean =>
    a.afterParagraph !== undefined || a.afterTextStart !== undefined || a.afterTextContains !== undefined;

/**
 * The paragraph index an annotation goes after: `afterParagraph` as given, or
 * the one paragraph a text anchor names, looked up in the runtime's paragraph
 * listing — the same paragraphs `afterParagraph` counts — without the
 * annotation blocks, which are not the text an anchor means.
 */
function resolveParagraph(notes: SpecReviewAnnotations, target: ValueTarget, anchor: ParagraphAnchor): number {
    const given = [anchor.afterParagraph, anchor.afterTextStart, anchor.afterTextContains].filter((a) => a !== undefined).length;
    if (given !== 1) {
        invalid('Say where it goes with exactly one of `afterParagraph` (a number), `afterTextStart` or `afterTextContains` (text of the paragraph).');
    }
    if (anchor.afterParagraph !== undefined) { return requireParagraph(anchor.afterParagraph); }
    const byStart = anchor.afterTextStart !== undefined;
    const needle = requireText(byStart ? anchor.afterTextStart : anchor.afterTextContains, byStart ? 'afterTextStart' : 'afterTextContains');
    const paragraphs = notes.paragraphs({ path: target.path, field: target.field || null }).filter((p) => p.annotation === null);
    const matches = paragraphs.filter((p) => (byStart ? p.text.trim().startsWith(needle.trim()) : p.text.includes(needle)));
    const excerpt = (text: string): string => {
        const flat = text.replace(/\s+/g, ' ').trim();
        return flat.length > CANDIDATE_EXCERPT ? `${flat.slice(0, CANDIDATE_EXCERPT)}…` : flat;
    };
    const how = byStart ? 'begins with' : 'contains';
    if (matches.length === 0) {
        throw new SpecEditRefusal('anchorNotFound', `No paragraph of the value ${how} "${needle}" (annotation blocks are not counted).`, {
            paragraphs: paragraphs.map((p) => ({ index: p.index, text: excerpt(p.text) })),
        });
    }
    if (matches.length > 1) {
        throw new SpecEditRefusal('anchorAmbiguous', `${matches.length} paragraphs ${how} "${needle}"; name one by more of its text, or by \`afterParagraph\`.`, {
            candidates: matches.map((p) => ({ index: p.index, text: excerpt(p.text) })),
        });
    }
    return matches[0].index;
}

/**
 * The value an annotation goes into must exist: a content / scalar leaf, a field of a form, or the text a node holds
 * itself (a narrative section, whose text the document keeps at the section's own path).
 */
function requireValue(ctx: EditContext, target: ValueTarget): void {
    const res = ctx.inspector.resolve(target.path);
    if (target.field === undefined || target.field === null || target.field === '') {
        if (OWN_TEXT_KINDS.includes(res.kind) && ctx.loaded.document.content(target.path) !== null) { return; }
        requireKind(res, target.path, VALUE_LEAVES, 'a content value (name a form with `field` for a form field, or a section that holds text of its own)');
        return;
    }
    requireKind(res, target.path, [SpecNodeKind.FORM], 'a form');
    const fields = ctx.editor.formFields(target.path).map((f) => f.name);
    if (!fields.includes(target.field)) {
        throw new SpecEditRefusal('unknownField', `'${target.field}' is not a field of the form at ${target.path}.`, { fields });
    }
}

/** The nodes whose own text a document may hold at their path: a narrative section's (no content child of its own). */
const OWN_TEXT_KINDS: readonly string[] = [SpecNodeKind.SECTION, SpecNodeKind.COMPLEX, SpecNodeKind.LIST_ITEM_COMPLEX, SpecNodeKind.ROOT];

/** Where the annotation with this id is (a comment's qualified id matches too); null when it is not there. */
function locate(notes: SpecReviewAnnotations, id: string): SpecReviewAnnotation | null {
    return notes.list().find((a) => a.id === id || a.qualifiedId === id) ?? null;
}

function countsOf(notes: SpecReviewAnnotations): Record<string, number> {
    return notes.counts().toJson();
}

function commentView(a: SpecReviewAnnotation): Record<string, unknown> {
    return { id: a.id, qualifiedId: a.qualifiedId, author: a.author, changedAt: a.changedAt, text: a.text, context: a.context, path: a.path, field: a.field, line: a.line };
}

function questionView(a: SpecReviewAnnotation): Record<string, unknown> {
    return {
        id: a.id, topic: a.topic, text: a.text,
        options: a.options.map((o) => ({ letter: o.letter, text: o.text, bold: o.bold })),
        recommended: a.recommended, answer: a.answer, answerLetter: a.answerLetter, open: a.open,
        unresolved: a.unresolved, changedAt: a.changedAt, answerChangedAt: a.answerChangedAt,
        answers: a.answers.map((x) => x.toJson()),
        starred: a.starred, combined: a.combined, path: a.path, field: a.field, line: a.line,
    };
}

/** A conflict block (SOM §11.9.8): the base, the members' alternatives, the decision (`decision` '' while open). */
function conflictView(a: SpecReviewAnnotation): Record<string, unknown> {
    return {
        id: a.id, topic: a.topic, text: a.text, base: a.base,
        alternatives: a.alternatives.map((x) => x.toJson()),
        decision: a.answer, open: a.open, unresolved: a.unresolved,
        path: a.path, field: a.field, line: a.line,
    };
}

type ReviewCounts = {
    questions: number; openQuestions: number; answeredQuestions: number; unresolvedQuestions: number;
    comments: number; marks: number; conflicts: number; openConflicts: number;
};
const COUNT_KEYS = ['questions', 'openQuestions', 'answeredQuestions', 'unresolvedQuestions', 'comments', 'marks', 'conflicts', 'openConflicts'] as const;

/** The counts over annotations already listed (and scoped). */
function countList(all: readonly SpecReviewAnnotation[]): ReviewCounts {
    const questions = all.filter((a) => a.kind === 'question');
    const conflicts = all.filter((a) => a.kind === 'conflict');
    return {
        questions: questions.length,
        openQuestions: questions.filter((q) => q.open).length,
        answeredQuestions: questions.filter((q) => !q.open).length,
        unresolvedQuestions: questions.filter((q) => q.unresolved).length,
        comments: all.filter((a) => a.kind === 'comment').length,
        marks: all.filter((a) => a.kind === 'mark').length,
        conflicts: conflicts.length,
        openConflicts: conflicts.filter((c) => c.open || c.unresolved).length,
    };
}

// ---------------------------------------------------------------------------
// Reading
// ---------------------------------------------------------------------------

/** The annotation counts of one loaded document. */
function annotationCounts(notes: SpecReviewAnnotations): ReviewCounts {
    return countList(notes.list());
}

/** The `dir` form: per document under the folder, its counts and its annotation findings; and the totals. */
async function annotationsAcrossFolder(deps: SpecToolDeps, input: SpecAnnotationsInput): Promise<string> {
    const found = await findSpecDocuments(deps, input);
    const documents: Record<string, unknown>[] = [];
    let stoppedBy: string | null = found.stoppedBy;
    const totals: Record<string, number> = { documents: 0, withAnnotations: 0, findings: 0, ...Object.fromEntries(COUNT_KEYS.map((k) => [k, 0])) };
    for (const doc of found.documents) {
        if (Date.now() > found.deadline) { stoppedBy = 'time'; break; }
        const file = String(doc.file);
        try {
            const loaded = loadDocument(deps, file);
            const notes = annotationsOf(loaded.document, loaded);
            const counts = annotationCounts(notes);
            const findings = notes.validate().length;
            documents.push({ file, root: loaded.root.sectionId ?? loaded.root.type, counts, findings });
            totals.documents++;
            if (counts.questions + counts.comments + counts.marks + counts.conflicts > 0) { totals.withAnnotations++; }
            for (const k of COUNT_KEYS) { totals[k] += counts[k]; }
            totals.findings += findings;
        } catch (e) {
            documents.push({ file, error: (e as Error).message });
        }
    }
    return json({
        ok: true,
        searched: found.searched,
        search: found.search,
        documents,
        totals,
        ...(stoppedBy ? { truncated: true, stoppedBy } : {}),
    });
}

/** The value a plain Markdown file is read as: the whole text, one value of a document of its own. */
const PLAIN_VALUE = 'MD/content';

/** A plain annotated Markdown file: not a `*.tomspecs.yaml`, and the store does not read it as a SOM document. */
function isPlainMarkdown(deps: SpecToolDeps, absolute: string): boolean {
    return /\.(md|markdown)$/i.test(absolute) && !/\.tomspecs\.yaml$/i.test(absolute) && deps.store.peek(absolute) === null;
}

/**
 * An annotation view of a plain Markdown file: no document path or field, and
 * `line` the file's line (1-based; the runtime counts the one value from 0).
 */
function plainView(view: Record<string, unknown>): Record<string, unknown> {
    const { path: _path, field: _field, line, ...rest } = view;
    return { ...rest, line: typeof line === 'number' ? line + 1 : line };
}

/**
 * The review annotations of a plain annotated Markdown file — what a team
 * review round of one merges into it (SOM §11.9.8): comments, questions with
 * the team answer and the members' individual answers, inline marks with
 * their authors and votes, conflict blocks with base, alternatives (their
 * members) and decision. Read by the runtime's SpecReviewAnnotations over the
 * whole text as one value, as tomAi_specMergeReviews merges such a file.
 */
function plainAnnotations(deps: SpecToolDeps, absolute: string, input: SpecAnnotationsInput): string {
    if (input.path) {
        return json({ ok: false, code: 'invalidInput', error: 'A plain Markdown file has no document paths; leave out `path`.' });
    }
    const { text, revision } = deps.store.readText(absolute);
    const doc = new SpecDocument();
    doc.loadJson({ content: { [PLAIN_VALUE]: text } });
    const notes = new SpecReviewAnnotations(doc);
    const all = notes.list();
    const counts = countList(all);
    const kinds = new Set<AnnotationKind>(input.kinds && input.kinds.length ? input.kinds : ['comment', 'question', 'mark', 'conflict']);
    const limit = input.limit && input.limit > 0 ? input.limit : DEFAULT_LIMIT;
    const comments = kinds.has('comment') ? all.filter((a) => a.kind === 'comment').map((a) => plainView(commentView(a))) : [];
    const questions = kinds.has('question') ? all.filter((a) => a.kind === 'question' && (!input.openOnly || a.open)).map((a) => plainView(questionView(a))) : [];
    const marks = kinds.has('mark') ? notes.listMarks().map((m) => plainView(m.toJson({ team: true }))) : [];
    const conflicts = kinds.has('conflict')
        ? all.filter((a) => a.kind === 'conflict' && (!input.openOnly || a.open || a.unresolved)).map((a) => plainView(conflictView(a))) : [];
    const truncated = [comments, questions, marks, conflicts].some((l) => l.length > limit);
    const findings = notes.validate().map((e) => ({ code: e.code, message: e.message }));
    return json({
        ok: true,
        document: { file: toWorkspacePath(deps, absolute), format: 'markdown', plainMarkdown: true, revision },
        counts,
        comments: comments.slice(0, limit),
        questions: questions.slice(0, limit),
        marks: marks.slice(0, limit),
        conflicts: conflicts.slice(0, limit),
        findings,
        ...(truncated ? { truncated: true } : {}),
    });
}

export async function specAnnotationsImpl(deps: SpecToolDeps, input: SpecAnnotationsInput): Promise<string> {
    try {
        if ((input.file && input.dir) || (!input.file && !input.dir)) {
            return json({ ok: false, code: 'invalidInput', error: 'Pass `file` (one document, its annotations listed) or `dir` (a folder, counts per document), not both.' });
        }
        if (input.dir) { return await annotationsAcrossFolder(deps, input); }
        const absolute = resolveInput(deps, input.file as string);
        if (isPlainMarkdown(deps, absolute)) { return plainAnnotations(deps, absolute, input); }
        const loaded = loadDocument(deps, input.file as string);
        const scope = input.path || null;
        if (scope) { new SomSpecInspector(deps.service, loaded.document).resolve(scope); }
        const inScope = (p: string): boolean => !scope || p === scope || p.startsWith(`${scope}/`);
        const notes = annotationsOf(loaded.document, loaded);
        const all = notes.list().filter((a) => inScope(a.path));
        const questions = all.filter((a) => a.kind === 'question');
        const counts = countList(all);
        const kinds = new Set<AnnotationKind>(input.kinds && input.kinds.length ? input.kinds : ['comment', 'question', 'mark', 'conflict']);
        const limit = input.limit && input.limit > 0 ? input.limit : DEFAULT_LIMIT;
        const comments = kinds.has('comment') ? all.filter((a) => a.kind === 'comment').map(commentView) : [];
        const shownQuestions = kinds.has('question') ? questions.filter((q) => !input.openOnly || q.open).map(questionView) : [];
        // The team form (SOM §11.9.8): each mark with its `authors` and `votes`.
        const marks = kinds.has('mark') ? notes.listMarks({ path: scope }).map((m) => m.toJson({ team: true })) : [];
        const conflicts = kinds.has('conflict')
            ? all.filter((a) => a.kind === 'conflict' && (!input.openOnly || a.open || a.unresolved)).map(conflictView) : [];
        const truncated = [comments, shownQuestions, marks, conflicts].some((l) => l.length > limit);
        const findings = notes.validate().filter((e) => inScope(e.path)).map((e) => ({ path: e.path, code: e.code, message: e.message }));
        return json({
            ok: true,
            document: documentHeader(deps, loaded),
            ...(scope ? { path: scope } : {}),
            counts,
            marksRevision: notes.revision(),
            comments: comments.slice(0, limit),
            questions: shownQuestions.slice(0, limit),
            marks: marks.slice(0, limit),
            conflicts: conflicts.slice(0, limit),
            findings,
            ...(truncated ? { truncated: true } : {}),
        });
    } catch (e) {
        return failure(e);
    }
}

// ---------------------------------------------------------------------------
// The operations — single tools and batch ops alike
// ---------------------------------------------------------------------------

function opInsertComment(deps: SpecToolDeps, ctx: EditContext, input: OpInput<SpecInsertCommentInput>): OpOutcome {
    requireValue(ctx, input);
    const notes = notesOf(ctx);
    const id = notes.insertComment({
        path: input.path,
        field: input.field || null,
        afterParagraph: resolveParagraph(notes, input, input),
        text: requireText(input.text, 'text'),
        author: input.author || deps.agentAuthor?.() || null,
        id: input.id || null,
        ...atOf(input),
    });
    return { touched: input.path, result: { id, path: input.path, counts: countsOf(notes) } };
}

/** `{at}` when the caller gave a change time; else nothing (the runtime takes the clock's). */
function atOf(input: ChangeTime): { at?: string } {
    if (input.at === undefined || input.at === null || input.at === '') { return {}; }
    if (typeof input.at !== 'string') { invalid('`at` is a change time, e.g. `2026-11-07T14:05+01:00`.'); }
    return { at: input.at };
}

function draftOf(q: SpecQuestionInput | undefined): SpecQuestionDraft {
    if (!q || typeof q !== 'object') { invalid('`question` is required: {id, topic, text, options?, recommended?, …}.'); }
    return new SpecQuestionDraft({
        id: requireText(q.id, 'question.id'),
        topic: requireText(q.topic, 'question.topic'),
        text: requireText(q.text, 'question.text'),
        options: Array.isArray(q.options) ? q.options.map(String) : [],
        recommendation: q.recommendation ?? '',
        assumption: q.assumption ?? '',
        starred: q.starred === true,
        recommended: q.recommended || null,
    });
}

function opInsertQuestion(_deps: SpecToolDeps, ctx: EditContext, input: OpInput<SpecInsertQuestionInput>): OpOutcome {
    const draft = draftOf(input.question);
    const notes = notesOf(ctx);
    if (input.afterComment) {
        const comment = locate(notes, input.afterComment);
        notes.insertQuestionAfterComment(input.afterComment, draft, atOf(input));
        const where = comment?.path ?? '';
        return { touched: where, result: { id: draft.id, path: where, counts: countsOf(notes) } };
    }
    if (!input.path || !hasAnchor(input)) {
        invalid('Say where the question goes: `afterComment` (a comment id), or `path` with `afterParagraph`, `afterTextStart` or `afterTextContains`.');
    }
    requireValue(ctx, { path: input.path, field: input.field });
    const afterParagraph = resolveParagraph(notes, { path: input.path, field: input.field }, input);
    notes.insertQuestion({ path: input.path, field: input.field || null, afterParagraph, question: draft, ...atOf(input) });
    return { touched: input.path, result: { id: draft.id, path: input.path, counts: countsOf(notes) } };
}

function opSetAnswer(deps: SpecToolDeps, ctx: EditContext, input: OpInput<SpecSetAnswerInput>): OpOutcome {
    const notes = notesOf(ctx);
    const id = requireText(input.questionId, 'questionId');
    if (typeof input.answer !== 'string') { invalid('`answer` must be a string; "" reopens the question.'); }
    if (input.author !== undefined && typeof input.author !== 'string') { invalid('`author` must be a review member id, or "" for the team answer.'); }
    const where = locate(notes, id)?.path ?? '';
    // A member's individual answer when a member id names it (the call's, else the user's); else the team answer.
    const author = memberAuthorFor(deps, input.author);
    notes.setAnswer(id, input.answer, { ...(author ? { author } : {}), ...atOf(input) });
    return { touched: where, result: { questionId: id, path: where, ...(author ? { author } : {}), counts: countsOf(notes) } };
}

function opEditComment(_deps: SpecToolDeps, ctx: EditContext, input: OpInput<SpecEditCommentInput>): OpOutcome {
    const notes = notesOf(ctx);
    const id = requireText(input.commentId, 'commentId');
    const text = requireText(input.text, 'text');
    const where = locate(notes, id)?.path ?? '';
    notes.editComment(id, text, atOf(input));
    return { touched: where, result: { commentId: id, path: where } };
}

function opAssignCommentIds(_deps: SpecToolDeps, ctx: EditContext, input: OpInput<SpecAssignCommentIdsInput>): OpOutcome {
    const notes = notesOf(ctx);
    const unnamed = notes.list().filter((a) => a.kind === 'comment' && !a.id).map((a) => a.path);
    const assigned = notes.assignCommentIds(input.floor !== undefined ? { floor: input.floor } : {});
    return { touched: [...new Set(unnamed)], result: { assigned } };
}

function opResolveAnnotation(_deps: SpecToolDeps, ctx: EditContext, input: OpInput<SpecResolveAnnotationInput>): OpOutcome {
    const notes = notesOf(ctx);
    const id = requireText(input.id, 'id');
    const found = locate(notes, id);
    notes.resolve(id);
    return { touched: found?.path ?? '', result: { resolved: id, kind: found?.kind ?? null, path: found?.path ?? null, counts: countsOf(notes) } };
}

const DECISIONS: readonly string[] = [SpecMarkDecision.ACCEPT, SpecMarkDecision.REJECT, SpecMarkDecision.LEAVE];

function opDecideMarks(_deps: SpecToolDeps, ctx: EditContext, input: OpInput<SpecDecideMarksInput>): OpOutcome {
    const notes = notesOf(ctx);
    if (input.path) { ctx.inspector.resolve(input.path); }
    // In a release in work an accepted proposal is a change of the release: written as a release change mark.
    if (ctx.changes) { return decideMarksOfRelease(ctx, notes, input); }
    if (ctx.inReleaseInWork) {
        if (acceptsProposal(notes, input)) { throw noChangeItemsForProposal(); }
        return decideMarksOfRelease(ctx, notes, input);
    }
    let report;
    if (input.all !== undefined) {
        if (input.all !== 'accept' && input.all !== 'reject') { invalid('`all` is "accept" or "reject".'); }
        if (input.decisions) { invalid('Give `decisions` or `all`, not both.'); }
        const scope = { path: input.path || null };
        report = input.all === 'accept' ? notes.acceptAllMarks(scope) : notes.rejectAllMarks(scope);
    } else {
        const entries = input.decisions && typeof input.decisions === 'object' ? Object.entries(input.decisions) : [];
        if (entries.length === 0) { invalid('Give `decisions` ({"M-2": "accept", …}) or `all` ("accept" / "reject").'); }
        for (const [id, decision] of entries) {
            if (!DECISIONS.includes(decision)) { invalid(`Mark ${id}: "${decision}" is not accept, reject or leave.`); }
        }
        report = notes.decideMarks(Object.fromEntries(entries) as Record<string, SpecMarkDecisionValue>, { revision: input.marksRevision || notes.revision() });
    }
    const touched = [...new Set(report.applied.map((a) => a.path))];
    return { touched: touched.length ? touched : (input.path || ''), result: { ...report.toJson(), marksRevision: notes.revision(), counts: countsOf(notes) } };
}

/**
 * tomAi_specDecideMarks in a release in work (release_cycles 05a_rcy3b, services/review-marks.ts): an accepted
 * proposal becomes a release change mark naming the change items, the section's heading change ids updated; a
 * rejection, a comment removed and a highlight's comment taken are written as before.
 */
function decideMarksOfRelease(ctx: EditContext, notes: SpecReviewAnnotations, input: OpInput<SpecDecideMarksInput>): OpOutcome {
    const decisions = new Map<string, 'accept' | 'reject'>();
    if (input.all !== undefined) {
        if (input.all !== 'accept' && input.all !== 'reject') { invalid('`all` is "accept" or "reject".'); }
        if (input.decisions) { invalid('Give `decisions` or `all`, not both.'); }
        const under = input.path || null;
        for (const m of notes.listMarks()) {
            // As accept all / reject all: change comments and release change marks stay.
            if (m.releaseChange || m.quotedChange !== null) { continue; }
            if (under && m.path !== under && !m.path.startsWith(`${under}/`)) { continue; }
            decisions.set(m.id, input.all);
        }
    } else {
        const entries = input.decisions && typeof input.decisions === 'object' ? Object.entries(input.decisions) : [];
        if (entries.length === 0) { invalid('Give `decisions` ({"M-2": "accept", …}) or `all` ("accept" / "reject").'); }
        if (input.marksRevision && input.marksRevision !== notes.revision()) {
            throw new SpecEditRefusal('annotationRefused', `the document changed since revision ${input.marksRevision} (now ${notes.revision()}); list the marks again`);
        }
        for (const [id, decision] of entries) {
            if (!DECISIONS.includes(decision)) { invalid(`Mark ${id}: "${decision}" is not accept, reject or leave.`); }
            if (decision !== 'leave') { decisions.set(id, decision as 'accept' | 'reject'); }
        }
    }
    const paths = new Map(notes.listMarks().map((m) => [m.id, m.path]));
    const touched = [...new Set([...decisions.keys()].map((id) => paths.get(id) ?? ''))].filter(Boolean);
    const decided = decisions.size ? decideMarksInRelease(ctx.loaded.document, ctx.changes!, decisions) : 0;
    const after = notesOf(ctx);
    return { touched: touched.length ? touched : (input.path || ''), result: { decided, marksRevision: after.revision(), counts: countsOf(after) } };
}

/** An accepted proposal in a release in work without a change writer (a batch that named no change item for it). */
function noChangeItemsForProposal(): SpecEditRefusal {
    return new SpecEditRefusal('noActiveChangeItem', 'Accepting a reviewer\'s proposal in a release in work is a change of the release: give `changeItems`, or set the run\'s chat variable `active-change-items`.');
}

/** Whether a decide-marks call accepts a reviewer's change proposal (in a release in work: a change of the release). */
export function acceptsProposal(notes: SpecReviewAnnotations, input: Pick<SpecDecideMarksInput, 'all' | 'decisions' | 'path'>): boolean {
    const proposals = notes.listMarks().filter((m) => !m.releaseChange && m.quotedChange === null && ['insertion', 'deletion', 'substitution'].includes(m.markKind));
    if (input.all !== undefined) {
        const under = input.path || null;
        return input.all === 'accept' && proposals.some((m) => !under || m.path === under || m.path.startsWith(`${under}/`));
    }
    const accepted = new Set(Object.entries(input.decisions ?? {}).filter(([, d]) => d === 'accept').map(([id]) => id));
    return proposals.some((m) => accepted.has(m.id));
}

/** The path of an inline mark by id, for the edit's `touched`; '' when the id is unknown (the runtime refuses it). */
function markPath(notes: SpecReviewAnnotations, id: string): string {
    return notes.listMarks().find((m) => m.id === id)?.path ?? '';
}

/**
 * Comment a change (SpecReviewAnnotations.commentChange, SOM §11.9.3): a change
 * comment, quoting the change, written right after the change mark `markId`.
 */
function opCommentChange(deps: SpecToolDeps, ctx: EditContext, input: OpInput<SpecCommentChangeInput>): OpOutcome {
    const notes = notesOf(ctx);
    const id = requireText(input.markId, 'markId');
    const text = requireText(input.text, 'text');
    const where = markPath(notes, id);
    const commentId = notes.commentChange(id, text, {
        revision: input.marksRevision || notes.revision(),
        ...(input.author || deps.agentAuthor ? { author: input.author || deps.agentAuthor!() } : {}),
        ...atOf(input),
    });
    return { touched: where, result: { markId: id, commentId, path: where, marksRevision: notes.revision(), counts: countsOf(notes) } };
}

/**
 * Replace the comment of an inline comment, a change comment (its quote kept)
 * or a commented highlight (SpecReviewAnnotations.editMarkComment).
 */
function opEditMarkComment(_deps: SpecToolDeps, ctx: EditContext, input: OpInput<SpecEditMarkCommentInput>): OpOutcome {
    const notes = notesOf(ctx);
    const id = requireText(input.markId, 'markId');
    const text = requireText(input.text, 'text');
    const where = markPath(notes, id);
    notes.editMarkComment(id, text, { revision: input.marksRevision || notes.revision(), ...atOf(input) });
    return { touched: where, result: { markId: id, path: where, marksRevision: notes.revision() } };
}

/**
 * Remove every annotation of the document (SpecReviewAnnotations.removeAllAnnotations):
 * every inline mark accepted, every comment and question block removed. The
 * runtime works on the whole document. Answers what was removed — the counts
 * before — and the marks it accepted; malformed marks stay and are reported.
 */
function opRemoveAllAnnotations(_deps: SpecToolDeps, ctx: EditContext, _input: OpInput<SpecRemoveAllAnnotationsInput>): OpOutcome {
    const notes = notesOf(ctx);
    const before = notes.list();
    if (ctx.changes || ctx.inReleaseInWork) {
        // In a release in work the release change marks stay (the round end removes them, after its report), the
        // reviewers' accepted proposals become release change marks, and a conflict is not applied here.
        const conflicts = before.filter((a) => a.kind === 'conflict');
        if (conflicts.length) {
            throw new SpecEditRefusal('conflictInRelease',
                `The document holds conflict blocks (${conflicts.map((c) => c.id).join(', ')}): in a release in work a decided conflict is not applied by removing the annotations. Write the decided text with tomAi_specSetContent and remove the block. Nothing was removed.`);
        }
        if (!ctx.changes && acceptsProposal(notes, { all: 'accept' })) { throw noChangeItemsForProposal(); }
        const removed = removeAllAnnotationsInRelease(ctx.loaded.document, ctx.changes);
        return { touched: [...new Set(before.map((a) => a.path))], result: { removed, counts: countsOf(notesOf(ctx)) } };
    }
    const questions = before.filter((a) => a.kind === 'question');
    const removed = {
        comments: before.filter((a) => a.kind === 'comment').length,
        questions: questions.length,
        openQuestions: questions.filter((q) => q.open).length,
        marks: before.filter((a) => a.kind === 'mark').length,
        conflicts: before.filter((a) => a.kind === 'conflict').length,
    };
    // Why here and not only in the runtime: the refusal names every conflict still to decide.
    const undecided = before.filter((a) => a.kind === 'conflict' && (a.open || a.unresolved));
    if (undecided.length) {
        throw new SpecEditRefusal('conflictUndecided',
            `${undecided.length === 1 ? 'A conflict is' : `${undecided.length} conflicts are`} not decided yet (${undecided.map((c) => c.id).join(', ')}); decide them with tomAi_specDecideConflicts first. Nothing was removed.`);
    }
    const report = notes.removeAllAnnotations();
    const touched = [...new Set(before.map((a) => a.path))];
    return { touched, result: { removed, ...report.toJson(), counts: countsOf(notes) } };
}

/**
 * Write `text` at `path` / `field` as a marked change against the value there
 * now (SpecReviewAnnotations.setMarked, SOM §11.9.3): a reviewer accepting
 * every mark gets `text`, rejecting every mark the value as it was. A value
 * that already holds marks is compared from its original, so editing a passage
 * again updates its mark. The caller has turned the value into the text its
 * type reads (a typed value reads as its old value until accepted; a headline is
 * `K_SPEC_HEADLINE_FIELD`).
 *
 * A marked write is marked throughout, or refused: a change the runtime cannot
 * mark exactly (a difference in fenced code, text holding mark delimiters) would
 * reach the value unmarked, so it is refused (`markInexact`) and nothing is
 * written. A mark must stay outside the reading notation (SOM §14): when the
 * runtime's word-level marks cross the boundary of a citation, span or div
 * (`markAcrossNotation`), the changed lines are marked whole instead; when that
 * does not round-trip either, the write is refused (`markAcrossNotation`).
 */
export function writeMarked(ctx: EditContext, path: string, field: string | null, text: string, author: string | null = null, at: string | null = null): { exact: boolean } {
    const doc = ctx.loaded.document;
    const before = valueAt(doc, path, field);
    const change = notesOf(ctx).setMarked({ path, field, text, ...(author ? { author } : {}), ...atOf({ at: at ?? undefined }) });
    const where = `${path}${field && field !== K_SPEC_HEADLINE_FIELD ? ` / ${field}` : field === K_SPEC_HEADLINE_FIELD ? ' (headline)' : ''}`;
    if (!change.exact) {
        throw new SpecEditRefusal('markInexact',
            `The change at ${where} cannot be written as inline marks throughout (a difference inside fenced code, or text holding mark delimiters): part of it would reach the value unmarked. Nothing was written. Change the passage outside the code, or write it plain (\`marked: false\`) and say so in a comment.`,
            { path, ...(field ? { field } : {}) });
    }
    const written = valueAt(doc, path, field);
    if (notationCrossings(written) <= notationCrossings(before)) { return { exact: true }; }
    // The word-level marks cross the reading notation: mark the changed lines whole, when the value held no marks before.
    const whole = applyInlineMarksText(before, { accept: true }) === before ? wholeLineMarks(written) : null;
    if (whole === null || notationCrossings(whole) > notationCrossings(before)) {
        throw new SpecEditRefusal('markAcrossNotation',
            `The change at ${where} would put an inline mark across the boundary of a citation, span or div of the reading notation (SOM §14), and the changed lines cannot be marked whole instead. Nothing was written. Change the whole notation element (e.g. the citation \`(-> FR-64)\` with its text), or split the edit.`,
            { path, ...(field ? { field } : {}) });
    }
    setValueAt(doc, path, field, whole);
    return { exact: true };
}

/** The text at `path` / `field` ('' when none): content, a form field, or a headline. */
function valueAt(doc: SpecDocument, path: string, field: string | null): string {
    return (field === K_SPEC_HEADLINE_FIELD ? doc.headline(path) : field === null ? doc.content(path) : doc.formField(path, field)) ?? '';
}

function setValueAt(doc: SpecDocument, path: string, field: string | null, value: string): void {
    if (field === K_SPEC_HEADLINE_FIELD) { doc.setHeadline(path, value); } else if (field === null) { doc.setContent(path, value); } else { doc.setFormField(path, field, value); }
}

/** How many inline marks of `text` cross the boundary of a reading-notation element. */
export function notationCrossings(text: string): number {
    return scanNotation(text, { tomSpecs: true }).findings.filter((f) => f.code === NotationFindingCode.MARK_ACROSS_NOTATION).length;
}

/** What leads a line and stays outside a whole-line mark: indentation, block-quote and list markers. */
const LINE_LEAD = /^(?:[ \t]*(?:>[ \t]?|[-*+][ \t]+|\d+[.)][ \t]+))*[ \t]*/;

/** The fresh attribution token after the first change mark of `marked` (`{@agent_x 2026-…}`), or ''. */
const ATTRIBUTION = /(?:\+\+\}|--\}|~~\})(\{@[^}]*\})/;

/**
 * `marked` (a value with change marks, none before) re-marked with whole lines: the lines that differ between its
 * rejected and accepted text become one substitution each `{~~ old line ~> new line ~~}` when both sides have as many
 * lines, else `{-- old line --}` / `{++ new line ++}` (blank lines and indentation outside the marks, as the runtime's
 * whole-line marks are; list and block-quote markers too); each mark is followed by the attribution token the runtime gave its marks.
 * Null when that does not reproduce both texts exactly.
 */
export function wholeLineMarks(marked: string): string | null {
    const oldText = applyInlineMarksText(marked, { accept: false });
    const newText = applyInlineMarksText(marked, { accept: true });
    const token = ATTRIBUTION.exec(marked)?.[1] ?? '';
    const ol = oldText.split('\n');
    const nl = newText.split('\n');
    let p = 0;
    while (p < ol.length && p < nl.length && ol[p] === nl[p]) { p++; }
    let q = 0;
    while (q < ol.length - p && q < nl.length - p && ol[ol.length - 1 - q] === nl[nl.length - 1 - q]) { q++; }
    const mark = (line: string, d: string): string | null => {
        const lead = LINE_LEAD.exec(line)![0];
        const body = line.slice(lead.length);
        if (body.trim() === '') { return null; }
        return `${lead}{${d} ${body.trimEnd()} ${d}}${token}`;
    };
    const oldLines = ol.slice(p, ol.length - q);
    const newLines = nl.slice(p, nl.length - q);
    let changed: string[];
    if (oldLines.length === newLines.length) {
        // As many lines on both sides: each changed line one substitution, so the value keeps its lines.
        changed = oldLines.map((o, i) => {
            const n = newLines[i];
            if (o === n) { return n; }
            const lead = LINE_LEAD.exec(n)![0];
            const ob = o.slice(lead.length);
            const nb = n.slice(lead.length);
            if (!o.startsWith(lead) || ob.trim() === '' || nb.trim() === '') { return null; }
            return `${lead}{~~ ${ob.trimEnd()} ~> ${nb.trimEnd()} ~~}${token}`;
        }).filter((l): l is string => l !== null);
        if (changed.length !== newLines.length) { changed = []; }
    } else { changed = []; }
    if (changed.length === 0) {
        const del = oldLines.map((l) => mark(l, '--')).filter((l): l is string => l !== null);
        const ins = newLines.map((l) => mark(l, '++')).filter((l): l is string => l !== null);
        changed = [...del, ...ins];
    }
    const out = [...nl.slice(0, p), ...changed, ...nl.slice(nl.length - q)].join('\n');
    const roundTrips = applyInlineMarksText(out, { accept: true }) === newText && applyInlineMarksText(out, { accept: false }) === oldText;
    return roundTrips ? out : null;
}

/** The annotation tools write no specification text through the editor: no change item needed in a release (spec-release-marks.ts). */
const ANNOTATES = { textWrite: false } as const;

/** The annotation operations tomAi_specApplyEdits runs, with the single tools' arguments. */
export const ANNOTATION_BATCH_OPS: Record<string, (deps: SpecToolDeps, ctx: EditContext, input: never) => OpOutcome> = {
    insertComment: opInsertComment,
    insertQuestion: opInsertQuestion,
    setAnswer: opSetAnswer,
    editComment: opEditComment,
    assignCommentIds: opAssignCommentIds,
    resolveAnnotation: opResolveAnnotation,
    decideMarks: opDecideMarks,
    commentChange: opCommentChange,
    editMarkComment: opEditMarkComment,
    removeAllAnnotations: opRemoveAllAnnotations,
};

export async function specInsertCommentImpl(deps: SpecToolDeps, input: SpecInsertCommentInput): Promise<string> {
    return runEdit(deps, input, (ctx) => opInsertComment(deps, ctx, input), ANNOTATES);
}
export async function specInsertQuestionImpl(deps: SpecToolDeps, input: SpecInsertQuestionInput): Promise<string> {
    return runEdit(deps, input, (ctx) => opInsertQuestion(deps, ctx, input), ANNOTATES);
}
export async function specSetAnswerImpl(deps: SpecToolDeps, input: SpecSetAnswerInput): Promise<string> {
    return runEdit(deps, input, (ctx) => opSetAnswer(deps, ctx, input), ANNOTATES);
}
export async function specEditCommentImpl(deps: SpecToolDeps, input: SpecEditCommentInput): Promise<string> {
    return runEdit(deps, input, (ctx) => opEditComment(deps, ctx, input), ANNOTATES);
}
export async function specAssignCommentIdsImpl(deps: SpecToolDeps, input: SpecAssignCommentIdsInput): Promise<string> {
    return runEdit(deps, input, (ctx) => opAssignCommentIds(deps, ctx, input), ANNOTATES);
}
export async function specResolveAnnotationImpl(deps: SpecToolDeps, input: SpecResolveAnnotationInput): Promise<string> {
    return runEdit(deps, input, (ctx) => opResolveAnnotation(deps, ctx, input), ANNOTATES);
}
export async function specDecideMarksImpl(deps: SpecToolDeps, input: SpecDecideMarksInput): Promise<string> {
    // Accepting a proposal changes the text: in a release in work it needs change items.
    return runEdit(deps, input, (ctx) => opDecideMarks(deps, ctx, input), (loaded) => ({ textWrite: acceptsProposal(annotationsOf(loaded.document, loaded), input) }));
}

/** Whether a batch entry accepts a reviewer's proposal (decideMarks accepting one, removeAllAnnotations): a text write in a release. */
export function batchEntryAcceptsProposal(loaded: LoadedSomDocument, op: string, args: Record<string, unknown>): boolean {
    const notes = annotationsOf(loaded.document, loaded);
    if (op === 'removeAllAnnotations') { return acceptsProposal(notes, { all: 'accept' }); }
    return op === 'decideMarks' && acceptsProposal(notes, args as Pick<SpecDecideMarksInput, 'all' | 'decisions' | 'path'>);
}
export async function specCommentChangeImpl(deps: SpecToolDeps, input: SpecCommentChangeInput): Promise<string> {
    return runEdit(deps, input, (ctx) => opCommentChange(deps, ctx, input), ANNOTATES);
}
export async function specEditMarkCommentImpl(deps: SpecToolDeps, input: SpecEditMarkCommentInput): Promise<string> {
    return runEdit(deps, input, (ctx) => opEditMarkComment(deps, ctx, input), ANNOTATES);
}
export async function specRemoveAllAnnotationsImpl(deps: SpecToolDeps, input: SpecRemoveAllAnnotationsInput): Promise<string> {
    // Removing every annotation accepts every proposal: in a release in work that needs change items.
    return runEdit(deps, input, (ctx) => opRemoveAllAnnotations(deps, ctx, input),
        (loaded) => ({ textWrite: acceptsProposal(annotationsOf(loaded.document, loaded), { all: 'accept' }) }));
}

// ---------------------------------------------------------------------------
// Tool definitions
// ---------------------------------------------------------------------------

const NOTATION =
    ' Notation (SOM §11.9): comment `> ⬆️ **C-12** (author, change time): text`; question `> **❓ BQ-81 — topic:** …` with options and `> **Answer:**`; inline marks `{++…++}` `{--…--}` `{~~…~>…~~}` `{==…==}{>>…<<}` `{>>…<<}`; a change comment `{>>[~~…~>…~~] …<<}` quotes its change.';
/** FIRST_LOOK, short: the two insert tools carry the notation and the paragraph rules, which leave no room for it (TD-3). */
const PATHS_FIRST = ' Paths and editability: tomAi_specOutline.';
const PARAGRAPHS =
    'Paragraphs are the value\'s blank-line separated blocks, from 0 (-1 = the start); or name one by `afterTextStart` / `afterTextContains` (no match, or more than one, is refused with the candidates).';
const ANCHOR_PARAMS = {
    afterTextStart: { type: 'string', description: 'Instead of `afterParagraph`: the paragraph that begins with this text.' },
    afterTextContains: { type: 'string', description: 'Instead of `afterParagraph`: the paragraph that contains this text.' },
};
const TARGET_PARAMS = {
    path: { type: 'string', description: `The value: a content path (\`…/content\`), a form with \`field\`, or a narrative section's own text (the section's path). ${PATH_PARAM_HINT}` },
    field: { type: 'string', description: 'The form field whose value holds the annotation; omit for content.' },
};
const QUESTION_SCHEMA = {
    type: 'object',
    description: 'The question block to write.',
    properties: {
        id: { type: 'string', description: 'The question id, e.g. `BQ-90`.' },
        topic: { type: 'string', description: 'What it is about, one or two words.' },
        text: { type: 'string', description: 'The question; may span lines.' },
        options: { type: 'array', items: { type: 'string' }, description: 'Option lines, each `(a) text`, `(b) text`, … in order.' },
        recommended: { type: 'string', description: 'The recommended option\'s letter; that option is written bold.' },
        recommendation: { type: 'string', description: 'Why that option, written as a `*Recommendation:*` line.' },
        assumption: { type: 'string', description: 'The working assumption until it is answered.' },
        starred: { type: 'boolean', description: 'Mark it ★ (important).' },
    },
    required: ['id', 'topic', 'text'],
};

export const SPEC_ANNOTATIONS_TOOL: SharedToolDefinition<SpecAnnotationsInput> = {
    name: 'tomAi_specAnnotations',
    displayName: 'Spec: Annotations',
    description:
        'The review annotations of a TomSpecs document or a plain annotated Markdown file: `comments` (with author), `questions` (the team `answer` and the members\' individual `answers`, §11.9.8), `marks` (`M-<n>` with `authors` and `votes`, and `marksRevision` for tomAi_specDecideMarks), `conflicts` (`X-<n>`: base, alternatives with their members, decision — tomAi_specDecideConflicts), their `counts` and the runtime\'s `findings`. `path`, `kinds`, `openOnly` and `limit` (default 200) narrow it. With `dir` instead of `file`: the counts of every SOM document under the folder, no lists. A plain Markdown file (e.g. a merged team review round, tomAi_specMergeReviews) is read whole, as one value: no `path`, no `marksRevision`, each entry\'s `line` the file line (1-based).' + NOTATION + FIRST_LOOK,
    tags: ['tomspecs', 'som', 'docspecs', 'tom-ai-chat'],
    readOnly: true,
    inputSchema: {
        type: 'object',
        properties: {
            file: { ...FILE_PARAM, description: `${FILE_PARAM.description} Or pass \`dir\`.` },
            dir: { type: 'string', description: 'A folder (workspace-relative or absolute): the counts of every SOM document under it, instead of one document\'s lists.' },
            maxResults: { type: 'number', description: 'With `dir`: at most this many documents. Default 200, max 2000.' },
            timeBudgetMs: { type: 'number', description: 'With `dir`: how long it may take, in ms. Default 10000, max 120000.' },
            path: { type: 'string', description: `Only annotations at or below this path. ${PATH_PARAM_HINT}` },
            kinds: { type: 'array', items: { type: 'string', enum: ['comment', 'question', 'mark', 'conflict'] }, description: 'Which lists to fill; default all four.' },
            openOnly: { type: 'boolean', description: 'Only questions without a team answer and conflicts without a decision.' },
            limit: { type: 'number', description: 'At most this many of each kind. Default 200.' },
        },
    },
    execute: async (input) => specAnnotationsImpl(liveDeps(), input),
};

/** The optional change time of a write (SOM §11.9.10). */
const AT_PARAM = {
    at: { type: 'string', description: 'The change time to record, `2026-11-07T14:05+01:00` (seconds cut, offset kept). Default now; give it when the change was made earlier (e.g. carried over from another copy).' },
};

export const SPEC_INSERT_COMMENT_TOOL = editTool<SpecInsertCommentInput>(
    { name: 'tomAi_specInsertComment', displayName: 'Spec: Insert Comment' },
    'Insert a reviewer comment `> ⬆️ **C-<n>** (author, time): text` after a paragraph; its id `id` or the next free one (answered). '
    + 'Signed `agent_<role>` by default; `{>> check here: <why> <<}` flags what needs the reviewer. ' + PARAGRAPHS + NOTATION + PATHS_FIRST + RESULT_NOTE,
    {
        ...EDIT_PARAMS, ...TARGET_PARAMS,
        afterParagraph: { type: 'number', description: 'The paragraph (0-based) the comment follows; -1 for the start of the value.' },
        ...ANCHOR_PARAMS,
        text: { type: 'string', description: 'The comment.' },
        author: { type: 'string', description: 'Who writes it. Default `agent_<role>` (the role you work in); give the user\'s name only when writing on their behalf.' },
        id: { type: 'string', description: 'The id to write, e.g. `C-12`; default the next free one.' },
        ...AT_PARAM,
    },
    ['file', 'path', 'text'],
    specInsertCommentImpl,
);

export const SPEC_INSERT_QUESTION_TOOL = editTool<SpecInsertQuestionInput>(
    { name: 'tomAi_specInsertQuestion', displayName: 'Spec: Insert Question' },
    'Insert a question block (SOM §11.9.2) after a comment (`afterComment`) or a paragraph of the value at `path`; the runtime writes the header, the options (the recommended one bold) and an empty `> **Answer:**`. ' + PARAGRAPHS + NOTATION + PATHS_FIRST + RESULT_NOTE,
    {
        ...EDIT_PARAMS, ...TARGET_PARAMS,
        question: QUESTION_SCHEMA,
        afterComment: { type: 'string', description: 'Insert directly after this comment (e.g. `C-12`).' },
        afterParagraph: { type: 'number', description: 'With `path`: the paragraph (0-based) the question follows; -1 for the start.' },
        ...ANCHOR_PARAMS,
        ...AT_PARAM,
    },
    ['file', 'question'],
    specInsertQuestionImpl,
);

export const SPEC_SET_ANSWER_TOOL = editTool<SpecSetAnswerInput>(
    { name: 'tomAi_specSetAnswer', displayName: 'Spec: Set Answer' },
    'Write the answer of a question after its `**Answer:**` (SpecReviewAnnotations.setAnswer): the option letter first '
    + 'when it picks one, `(b) because …`; several lines stay inside the quote. "" clears it and reopens the question. '
    + 'An unknown question id is refused (`annotationRefused`).' + FIRST_LOOK + RESULT_NOTE,
    {
        ...EDIT_PARAMS,
        questionId: { type: 'string', description: 'The question id, e.g. `BQ-81` (from tomAi_specAnnotations).' },
        answer: { type: 'string', description: 'The answer; "" reopens the question.' },
        author: { type: 'string', description: 'A review member id: writes that member\'s individual answer `**Answer (<id>):**` (§11.9.8) instead of the team answer. Default: the user\'s member id when set (Configuration editor, Team review); "" writes the team answer.' },
        ...AT_PARAM,
    },
    ['file', 'questionId', 'answer'],
    specSetAnswerImpl,
);

export const SPEC_EDIT_COMMENT_TOOL = editTool<SpecEditCommentInput>(
    { name: 'tomAi_specEditComment', displayName: 'Spec: Edit Comment' },
    'Replace the text of a comment block; its marker, id and author stay as written, its change time becomes the edit\'s (SpecReviewAnnotations.editComment). '
    + 'A qualified id (`SBP C-12`) is accepted; an unknown one is refused (`annotationRefused`).' + FIRST_LOOK + RESULT_NOTE,
    {
        ...EDIT_PARAMS,
        commentId: { type: 'string', description: 'The comment id, e.g. `C-12`.' },
        text: { type: 'string', description: 'The new text.' },
        ...AT_PARAM,
    },
    ['file', 'commentId', 'text'],
    specEditCommentImpl,
);

export const SPEC_ASSIGN_COMMENT_IDS_TOOL = editTool<SpecAssignCommentIdsInput>(
    { name: 'tomAi_specAssignCommentIds', displayName: 'Spec: Assign Comment Ids' },
    'Give every comment block without an id the next free `C-<n>`, in document order, so each can be cited and '
    + 'resolved (SpecReviewAnnotations.assignCommentIds). Answers the ids as `assigned` ([] when every comment has one); '
    + 'nothing else changes.' + FIRST_LOOK + RESULT_NOTE,
    {
        ...EDIT_PARAMS,
        floor: { type: 'number', description: 'Number from above this, when higher than the document\'s highest (e.g. ids used elsewhere).' },
    },
    ['file'],
    specAssignCommentIdsImpl,
);

export const SPEC_RESOLVE_ANNOTATION_TOOL = editTool<SpecResolveAnnotationInput>(
    { name: 'tomAi_specResolveAnnotation', displayName: 'Spec: Resolve Annotation' },
    'Remove one comment or question by id once it has been applied to the document (SpecReviewAnnotations.resolve); a '
    + 'qualified comment id (`SBP C-12`) is accepted. A question of a combined block takes only its own lines. The '
    + 'surrounding text stays. Inline marks are decided with tomAi_specDecideMarks instead.' + FIRST_LOOK + RESULT_NOTE,
    {
        ...EDIT_PARAMS,
        id: { type: 'string', description: 'A comment id (`C-12`, `SBP C-12`) or a question id (`BQ-81`).' },
    },
    ['file', 'id'],
    specResolveAnnotationImpl,
);

export const SPEC_DECIDE_MARKS_TOOL = editTool<SpecDecideMarksInput>(
    { name: 'tomAi_specDecideMarks', displayName: 'Spec: Decide Marks' },
    'Accept or reject inline marks (SOM §11.9.3): `decisions` maps `M-<n>` ids from tomAi_specAnnotations to "accept" / "reject" / "leave", checked against `marksRevision` (a stale one is refused, nothing changes); or `all` with an optional `path`. Accepting takes the change and removes a comment mark; rejecting undoes it. Answers `applied` and the `malformed` marks left as written. In a release in work an accepted proposal becomes a release change mark naming `changeItems` (llm_tools.md § 4.23d).' + FIRST_LOOK + RESULT_NOTE,
    {
        ...EDIT_PARAMS,
        changeItems: CHANGE_ITEMS_PARAM,
        decisions: { type: 'object', additionalProperties: { type: 'string', enum: ['accept', 'reject', 'leave'] }, description: 'Mark id → decision, e.g. {"M-2": "accept"}.' },
        marksRevision: { type: 'string', description: 'The `marksRevision` the ids were read at (tomAi_specAnnotations).' },
        all: { type: 'string', enum: ['accept', 'reject'], description: 'Decide every mark under `path` the same way.' },
        path: { type: 'string', description: `With \`all\`: only marks at or below this path. ${PATH_PARAM_HINT}` },
    },
    ['file'],
    specDecideMarksImpl,
);

export const SPEC_COMMENT_CHANGE_TOOL = editTool<SpecCommentChangeInput>(
    { name: 'tomAi_specCommentChange', displayName: 'Spec: Comment a Change' },
    'Comment on a change mark by its `M-<n>` id: the comment is written after the change, quoting it (`{~~ 30 ~> 15 ~~}{>> [~~ 30 ~> 15 ~~] why shorter? <<}`), so it stays readable once the change is decided. Answers `commentId`. Refused: a stale `marksRevision`, a mark that is not a change, a change already commented, an empty text or one holding a mark delimiter or a blank line. Edit it with tomAi_specEditMarkComment.' + FIRST_LOOK + RESULT_NOTE,
    {
        ...EDIT_PARAMS,
        markId: { type: 'string', description: 'The change mark\'s id, e.g. `M-3` (from tomAi_specAnnotations).' },
        text: { type: 'string', description: 'The comment.' },
        author: { type: 'string', description: 'A review member id, written in the attribution token `{@author time}` after the comment (§11.9.8, §11.9.10). Default `agent_<role>` (the role you work in).' },
        marksRevision: { type: 'string', description: 'The `marksRevision` the id was read at; default the document as it is now.' },
        ...AT_PARAM,
    },
    ['file', 'markId', 'text'],
    specCommentChangeImpl,
);

export const SPEC_EDIT_MARK_COMMENT_TOOL = editTool<SpecEditMarkCommentInput>(
    { name: 'tomAi_specEditMarkComment', displayName: 'Spec: Edit Inline Comment' },
    'Replace the comment of an inline mark by its `M-<n>` id (SpecReviewAnnotations.editMarkComment): a `{>> comment <<}`, '
    + 'a change comment (its quote, outcome included, stays as written) or a commented highlight; an attribution token '
    + 'keeps its authors and takes the edit\'s change time. Refused, nothing changed: an unknown id or a stale `marksRevision`, a mark holding no comment, an empty text '
    + 'or one holding a mark delimiter or a blank line. Comment blocks (`C-<n>`) are edited with tomAi_specEditComment.'
    + FIRST_LOOK + RESULT_NOTE,
    {
        ...EDIT_PARAMS,
        markId: { type: 'string', description: 'The mark\'s id, e.g. `M-4` (from tomAi_specAnnotations).' },
        text: { type: 'string', description: 'The new comment.' },
        marksRevision: { type: 'string', description: 'The `marksRevision` the id was read at; default the document as it is now.' },
        ...AT_PARAM,
    },
    ['file', 'markId', 'text'],
    specEditMarkCommentImpl,
);

export const SPEC_REMOVE_ALL_ANNOTATIONS_TOOL = editTool<SpecRemoveAllAnnotationsInput>(
    { name: 'tomAi_specRemoveAllAnnotations', displayName: 'Spec: Remove All Annotations' },
    'Remove every review annotation of the whole document: every inline mark accepted, every conflict\'s decision applied, every comment, question and conflict block removed, answered or not (a review round\'s step 05). Refused (`conflictUndecided`, nothing removed) while a conflict has no decision or an `open:` one (tomAi_specDecideConflicts). Collect the answers first (tomAi_specWriteAnswers). Part of a document: tomAi_specDecideMarks `all`, tomAi_specResolveAnnotation. Answers `removed`, `applied`, `malformed`. In a release in work: release change marks stay, proposals become ones (llm_tools.md § 4.23d).' + FIRST_LOOK + RESULT_NOTE,
    { ...EDIT_PARAMS, changeItems: CHANGE_ITEMS_PARAM },
    ['file'],
    specRemoveAllAnnotationsImpl,
);

// eslint-disable-next-line @typescript-eslint/no-explicit-any
export const SPEC_ANNOTATION_TOOLS: SharedToolDefinition<any>[] = [
    SPEC_ANNOTATIONS_TOOL,
    SPEC_INSERT_COMMENT_TOOL,
    SPEC_INSERT_QUESTION_TOOL,
    SPEC_SET_ANSWER_TOOL,
    SPEC_EDIT_COMMENT_TOOL,
    SPEC_ASSIGN_COMMENT_IDS_TOOL,
    SPEC_RESOLVE_ANNOTATION_TOOL,
    SPEC_DECIDE_MARKS_TOOL,
    SPEC_COMMENT_CHANGE_TOOL,
    SPEC_EDIT_MARK_COMMENT_TOOL,
    SPEC_REMOVE_ALL_ANNOTATIONS_TOOL,
];
