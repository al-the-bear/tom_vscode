/**
 * A team review round (SOM §11.9.8, §11.9.9), files only (CC-64): the round
 * folder, the members' copies, their status, the merge and the conflict
 * decisions — through the TypeScript runtime's merge API (mergeReviews), for
 * TomSpecs documents and plain annotated Markdown alike.
 *
 *   tomAi_specReviewRoundCreate   a review (or its next round): review.yaml, round-<n>/outbound/base/
 *   tomAi_specReviewRoundStatus   per member: prepared, sent, returned, valid, counts; guests; consolidated
 *   tomAi_specMergeReviews        merge returned/<member>/ into consolidated/ with merge-report.json
 *   tomAi_specDecideConflicts     write conflict decisions (`**Decision:**`)
 *
 * The folder layout and the text rules are src/utils/reviewRound.ts, the folder on disk
 * (and the conversion of a round folder of the layout before) src/services/reviewFolder.ts.
 */

import * as fs from 'fs';
import * as path from 'path';

import {
    SpecReviewAnnotations,
    SpecReviewMergeError,
    mergeReviews,
    type SpecDocument,
    type SpecReviewMember,
} from 'tom_som_typescript_runtime';

import { SharedToolDefinition } from './shared-tool-registry';
import { FILE_PARAM, SpecToolDeps, failure, json, liveDeps, resolveInput, toWorkspacePath } from './spec-tool-common';
import { EDIT_PARAMS, SpecEditRefusal, editFailure, runEdit } from './spec-edit-core';
import type { LoadedSomDocument } from '../services/som-document-store';
import { MEMBER_LIST, documentTeam, pathsOfClass, readTeamMembers } from '../services/review-team';
import {
    BASE_FOLDER, MEMBER_ID, OUTBOUND_FOLDER, RETURNED_FOLDER, REVIEWS_FOLDER, REVIEW_FILE, REVIEW_FORMAT,
    checkTeam, defaultReviewName, headingPaths, plainReviewCounts, setConflictDecisionText, textConflicts,
    type ReviewDocument, type ReviewRoundRecord, type ReviewSet, type RoundMember,
} from '../utils/reviewRound';
import {
    baseFile, consolidatedFile, convertLegacyRound, isLegacyRound, locateReview, mergeReportFile, mergeReportText, readReview,
    returnedFile, returnedMembers, roundFolder, writeReview, type LocatedReview,
} from '../services/reviewFolder';

// ---------------------------------------------------------------------------
// Inputs
// ---------------------------------------------------------------------------

export interface SpecReviewRoundCreateInput {
    /** The document to review: a TomSpecs document or a plain Markdown file. */
    file?: string;
    /** More documents of the same review set. */
    files?: string[];
    /** The review folder; an existing review gets its next round. Default `<storage>/reviews/<name>`. */
    review?: string;
    /** The folder that holds `reviews/`; default the (first) document's folder. */
    storage?: string;
    /** The review's name; default `<document stem>-<YYYYMMDD-HHMM>`. */
    name?: string;
    /** The team; default the document's own review team, else the blueprint's (SOM only). */
    members?: RoundMember[];
    /** The solution blueprint the team falls back to; default found beside the document or above it. */
    sbp?: string;
    /** The revision entry's author; default the team's owner, else the first member. */
    author?: string;
    /** The round's date (YYYY-MM-DD); default today. */
    date?: string;
}

export interface SpecReviewRoundStatusInput {
    round: string;
}

export interface SpecMergeReviewsInput {
    round: string;
    /** Names and roles of guests (copies from people not on the team); kept in review.yaml. */
    guests?: RoundMember[];
    /** Merge copies identical to the base too (a member who returned it unchanged). Default false. */
    includeUnchanged?: boolean;
    /** The id prefix of the questions the merge writes (default `RQ`). */
    questionPrefix?: string;
    dryRun?: boolean;
}

export interface SpecDecideConflictsInput {
    file: string;
    /** Conflict id → a letter of its alternatives, `base`, or rewritten text; '' reopens it. */
    decisions: Record<string, string>;
    expectedRevision?: string;
    dryRun?: boolean;
}

/** A refusal of a round tool: the code and what helps correct it. */
class RoundRefusal extends Error {
    constructor(readonly code: string, message: string, readonly details: Record<string, unknown> = {}) {
        super(message);
    }
}

function roundFailure(e: unknown): string {
    if (e instanceof RoundRefusal) { return json({ ok: false, code: e.code, error: e.message, ...e.details }); }
    if (e instanceof SpecReviewMergeError) { return json({ ok: false, code: 'structureMismatch', error: e.message }); }
    return failure(e);
}

const today = (): string => {
    const d = new Date();
    const p = (n: number): string => String(n).padStart(2, '0');
    return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
};

// ---------------------------------------------------------------------------
// The team (C-59, C-66): the document's own, else the blueprint's for its
// document type, else the blueprint's default; the most specific replaces.
// ---------------------------------------------------------------------------

/** The nodes of `className` under the blueprint's own root. */
function pathsOfSbpClass(deps: SpecToolDeps, doc: SpecDocument, className: string): string[] {
    return pathsOfClass(deps.service.model, doc, 'SBP', className);
}

/** `D04RequirementsSpecification` → `d04`. */
export function documentTypeCode(rootType: string): string | null {
    const m = /^D([0-9]{2})/.exec(rootType);
    return m ? `d${m[1]}` : null;
}

/** The solution blueprint beside the document or in a folder above it (inside the workspace). */
function findBlueprint(deps: SpecToolDeps, documentPath: string): string | null {
    let dir = path.dirname(documentPath);
    for (let level = 0; level < 5; level++) {
        let names: string[] = [];
        try { names = fs.readdirSync(dir); } catch { names = []; }
        for (const name of names.sort()) {
            if (!/\.tomspecs\.(md|yaml)$/.test(name)) { continue; }
            const file = path.join(dir, name);
            if (file === documentPath) { continue; }
            const peek = deps.store.peek(file);
            if (peek && peek.root.sectionId === 'SBP') { return file; }
        }
        const up = path.dirname(dir);
        if (up === dir || path.relative(deps.wsRoot, up).startsWith('..')) { break; }
        dir = up;
    }
    return null;
}

interface TeamSource { members: Array<RoundMember & { owner?: boolean }>; source: string }

function resolveTeam(deps: SpecToolDeps, loaded: LoadedSomDocument, sbp: string | undefined): TeamSource | null {
    const rootId = loaded.root.sectionId;
    if (rootId) {
        const own = documentTeam(loaded.document, rootId);
        if (own.length) { return { members: own, source: 'document' }; }
    }
    const sbpPath = sbp ? resolveInput(deps, sbp) : findBlueprint(deps, loaded.filePath);
    if (!sbpPath) { return null; }
    const blueprint = deps.store.load(sbpPath);
    const where = toWorkspacePath(deps, sbpPath);
    const code = documentTypeCode(loaded.root.type);
    const entries = pathsOfSbpClass(deps, blueprint.document, 'DocumentReviewTeamEntry');
    for (const entry of entries) {
        // The enum names the type in full (`d04RequirementsSpecification`); its `d04` prefix is enough.
        const type = (blueprint.document.formField(`${entry}/content`, 'documentType') ?? '').trim();
        if (code && (type === code || type.startsWith(code))) {
            const members = readTeamMembers(blueprint.document, `${entry}/${MEMBER_LIST}`);
            if (members.length) { return { members, source: `${where} (${code})` }; }
        }
    }
    for (const team of pathsOfSbpClass(deps, blueprint.document, 'ReviewTeam')) {
        if (entries.some((e) => team.startsWith(`${e}/`))) { continue; }
        const members = readTeamMembers(blueprint.document, `${team}/${MEMBER_LIST}`);
        if (members.length) { return { members, source: `${where} (default team)` }; }
    }
    return null;
}

// ---------------------------------------------------------------------------
// The review folder (utils/reviewRound.ts, services/reviewFolder.ts)
// ---------------------------------------------------------------------------

/** A plain Markdown file is one the store does not read as a SOM document. */
function isSomFile(deps: SpecToolDeps, absolute: string): boolean {
    return /\.tomspecs\.yaml$/i.test(absolute) || deps.store.peek(absolute) !== null;
}

function ownerOf(team: ReadonlyArray<RoundMember & { owner?: boolean }>): RoundMember | undefined {
    return team.find((m) => m.owner) ?? team[0];
}

/** A round folder of the layout before, converted in place; what was moved (answered as `converted`). */
function convertIfLegacy(deps: SpecToolDeps, folder: string): Record<string, unknown> | undefined {
    if (!isLegacyRound(folder)) { return undefined; }
    try {
        const done = convertLegacyRound(folder);
        return { from: 'round.yaml', moved: done.moved, dropped: done.dropped };
    } catch (e) {
        throw new RoundRefusal('notARound', `${toWorkspacePath(deps, folder)}: ${(e as Error).message}`);
    }
}

/** The review a `round` input names (a review folder, a round-<n> folder, a round folder of the layout before — converted). */
function openReview(deps: SpecToolDeps, roundInput: string): LocatedReview & { converted?: Record<string, unknown> } {
    if (!roundInput) { throw new RoundRefusal('invalidInput', '`round` names the review folder (or one of its round-<n> folders), as tomAi_specReviewRoundCreate answered it.'); }
    const target = resolveInput(deps, roundInput);
    const converted = convertIfLegacy(deps, target);
    let located: LocatedReview | null;
    try {
        located = locateReview(target);
    } catch (e) {
        throw new RoundRefusal('notARound', (e as Error).message);
    }
    if (!located || !located.review.rounds.length) { throw new RoundRefusal('notARound', `${toWorkspacePath(deps, target)} is in no review (no ${REVIEW_FILE}).`); }
    if (located.round > located.review.rounds.length) { throw new RoundRefusal('notARound', `The review has no round ${located.round}.`); }
    return { ...located, ...(converted ? { converted } : {}) };
}

export async function specReviewRoundCreateImpl(deps: SpecToolDeps, input: SpecReviewRoundCreateInput): Promise<string> {
    try {
        if (input.date !== undefined && !/^[0-9]{4}-[0-9]{2}-[0-9]{2}$/.test(input.date)) { throw new RoundRefusal('invalidInput', '`date` is YYYY-MM-DD.'); }
        const named = [...(input.file ? [input.file] : []), ...(input.files ?? [])];
        const paths = named.map((f) => resolveInput(deps, f));
        for (const [i, p] of paths.entries()) { if (!fs.existsSync(p)) { throw new RoundRefusal('notFound', `${named[i]} does not exist.`); } }
        if (!paths.length && !input.review) { throw new RoundRefusal('invalidInput', '`file` (or `files`) names the document to review; `review` an existing review for its next round.'); }

        const folder = input.review
            ? resolveInput(deps, input.review)
            : path.join(input.storage ? resolveInput(deps, input.storage) : path.dirname(paths[0]), REVIEWS_FOLDER, input.name ?? defaultReviewName(paths[0]));
        const converted = convertIfLegacy(deps, folder);
        const existing = fs.existsSync(path.join(folder, REVIEW_FILE)) ? readReview(folder) : null;

        // The documents: the review's own for its next round; else the ones named.
        let documents: ReviewDocument[];
        if (existing) {
            const wanted = paths.map((p) => toWorkspacePath(deps, p)).sort();
            const held = existing.documents.map((d) => d.document).sort();
            if (wanted.length && wanted.join('\n') !== held.join('\n')) {
                throw new RoundRefusal('documentsDiffer', `The review ${toWorkspacePath(deps, folder)} reviews ${held.join(', ')}; a new round reviews the same documents (name another \`review\` for others).`, { documents: held });
            }
            documents = existing.documents;
        } else {
            if (!paths.length) { throw new RoundRefusal('invalidInput', `${toWorkspacePath(deps, folder)} holds no review yet: name its documents with \`file\` (or \`files\`).`); }
            documents = paths.map((p) => ({ document: toWorkspacePath(deps, p), file: path.basename(p), kind: isSomFile(deps, p) ? 'som' : 'markdown' }));
            const names = documents.map((d) => d.file);
            const twice = names.find((n, i) => names.indexOf(n) !== i);
            if (twice) { throw new RoundRefusal('invalidInput', `Two documents are named ${twice}: a review holds each file name once.`); }
        }
        const absolute = documents.map((d) => resolveInput(deps, d.document));
        for (const [i, p] of absolute.entries()) { if (!fs.existsSync(p)) { throw new RoundRefusal('notFound', `${documents[i].document} does not exist.`); } }

        let team: TeamSource | null = null;
        if (input.members && input.members.length) {
            team = { members: input.members, source: 'members' };
        } else if (existing) {
            team = { members: existing.members, source: REVIEW_FILE };
        } else {
            const som = documents.findIndex((d) => d.kind === 'som');
            if (som >= 0) { team = resolveTeam(deps, deps.store.load(absolute[som]), input.sbp); }
        }
        if (!team) {
            throw new RoundRefusal('noTeam', documents.some((d) => d.kind === 'som')
                ? 'Neither the document nor a solution blueprint names a review team; pass `members` ([{memberId, displayName, role}]).'
                : 'A plain Markdown file names no team; pass `members` ([{memberId, displayName, role}]).');
        }
        const members: RoundMember[] = team.members.map((m) => ({ memberId: m.memberId, displayName: m.displayName, role: m.role }));
        const bad = checkTeam(members);
        if (bad) { throw new RoundRefusal('invalidTeam', bad); }

        const n = (existing?.rounds.length ?? 0) + 1;
        if (fs.existsSync(roundFolder(folder, n))) {
            throw new RoundRefusal('exists', `${toWorkspacePath(deps, roundFolder(folder, n))} exists already; name another \`review\`.`);
        }
        const owner = ownerOf(team.members);
        const review: ReviewSet = {
            format: REVIEW_FORMAT,
            name: existing?.name || path.basename(folder),
            documents,
            members,
            ...(existing?.coordinator ? { coordinator: existing.coordinator } : (owner ? { coordinator: owner.memberId } : {})),
            author: input.author ?? (existing?.author || owner?.displayName || members[0].displayName),
            guests: existing?.guests ?? [],
            ...(existing?.nextRound ? { nextRound: existing.nextRound } : {}),
            rounds: [...(existing?.rounds ?? []), { number: n, created: new Date().toISOString(), date: input.date ?? today(), team: members, sent: {} }],
        };
        const outbound = documents.map((d, i) => {
            const base = baseFile(folder, n, d.file);
            fs.mkdirSync(path.dirname(base), { recursive: true });
            fs.writeFileSync(base, deps.store.readText(absolute[i]).text, 'utf8');
            return { document: d.document, kind: d.kind, base: toWorkspacePath(deps, base) };
        });
        writeReview(folder, review);
        return json({
            ok: true,
            review: toWorkspacePath(deps, folder),
            round: n,
            roundFolder: toWorkspacePath(deps, roundFolder(folder, n)),
            documents: outbound,
            kind: documents[0].kind,
            teamSource: team.source,
            team: members,
            base: outbound[0].base,
            returnTo: Object.fromEntries(members.map((m) => [m.memberId, toWorkspacePath(deps, path.join(roundFolder(folder, n), RETURNED_FOLDER, m.memberId))])),
            ...(converted ? { converted } : {}),
            next: 'Send everyone the files of outbound/base/ (a member who gets something different: outbound/<member>/); each puts what they send back into returned/<member>/. tomAi_specReviewRoundStatus says who returned, tomAi_specMergeReviews merges into consolidated/.',
        });
    } catch (e) {
        return roundFailure(e);
    }
}

// ---------------------------------------------------------------------------
// Status
// ---------------------------------------------------------------------------

interface CopyCheck {
    document: string;
    file: string;
    returned: boolean;
    /** The returned file differs from the base. */
    changed: boolean;
    valid: boolean;
    problem?: string;
    counts?: Record<string, number>;
}

interface RoundDocument extends ReviewDocument {
    baseText: string;
    baseLoaded: LoadedSomDocument | null;
}

interface RoundContext extends LocatedReview {
    record: ReviewRoundRecord;
    documents: RoundDocument[];
    converted?: Record<string, unknown>;
}

function roundContext(deps: SpecToolDeps, roundInput: string): RoundContext {
    const located = openReview(deps, roundInput);
    const record = located.review.rounds[located.round - 1];
    const documents = located.review.documents.map((d) => {
        const basePath = baseFile(located.folder, located.round, d.file);
        if (!fs.existsSync(basePath)) { throw new RoundRefusal('notARound', `The round's base ${toWorkspacePath(deps, basePath)} is missing.`); }
        return { ...d, baseText: fs.readFileSync(basePath, 'utf8'), baseLoaded: d.kind === 'som' ? deps.store.load(basePath) : null };
    });
    return { ...located, record, documents };
}

/** Checks one returned file against its base: read, structure (a one-copy merge), counts. Never writes. */
function checkCopy(deps: SpecToolDeps, ctx: RoundContext, member: RoundMember, doc: RoundDocument): CopyCheck {
    const file = returnedFile(ctx.folder, ctx.round, member.memberId, doc.file);
    const view: CopyCheck = { document: doc.document, file: toWorkspacePath(deps, file), returned: fs.existsSync(file), changed: false, valid: false };
    if (!view.returned) { return view; }
    const text = fs.readFileSync(file, 'utf8');
    view.changed = text !== doc.baseText;
    const options = { team: ctx.record.team, date: ctx.record.date, author: ctx.review.author, model: deps.service.model };
    try {
        if (doc.baseLoaded) {
            const copy = deps.store.load(file);
            if (copy.root.type !== doc.baseLoaded.root.type) {
                return { ...view, problem: `The copy is a ${copy.root.type}, the base a ${doc.baseLoaded.root.type}.` };
            }
            view.counts = new SpecReviewAnnotations(copy.document, { qualifier: copy.root.sectionId ?? null }).counts().toJson();
            mergeReviews(doc.baseLoaded.document, [{ ...member, document: copy.document }], options);
        } else {
            view.counts = plainReviewCounts(text);
            const missing = headingPaths(doc.baseText).filter((h) => !headingPaths(text).includes(h));
            if (missing.length) { return { ...view, problem: `Headings of the base are missing: ${missing.slice(0, 5).join('; ')}${missing.length > 5 ? ' …' : ''}` }; }
            mergeReviews(doc.baseText, [{ ...member, document: text }], options);
        }
        view.valid = true;
        return view;
    } catch (e) {
        // A copy whose structure does not fit the base (CC-65, C-43), or one that does not read.
        return { ...view, problem: (e as Error).message };
    }
}

/** A member's state in the round: prepared, sent, returned (every document), valid (every returned one). */
function memberState(deps: SpecToolDeps, ctx: RoundContext, member: RoundMember) {
    const documents = ctx.documents.map((d) => checkCopy(deps, ctx, member, d));
    const own = fs.existsSync(path.join(roundFolder(ctx.folder, ctx.round), OUTBOUND_FOLDER, member.memberId));
    const returned = documents.filter((d) => d.returned);
    const invalid = returned.find((d) => !d.valid);
    return {
        memberId: member.memberId,
        prepared: own || ctx.documents.every((d) => fs.existsSync(baseFile(ctx.folder, ctx.round, d.file))),
        outbound: toWorkspacePath(deps, path.join(roundFolder(ctx.folder, ctx.round), OUTBOUND_FOLDER, own ? member.memberId : BASE_FOLDER)),
        sent: ctx.record.sent[member.memberId] ?? null,
        returned: returned.length === documents.length,
        changed: returned.some((d) => d.changed),
        valid: returned.length > 0 && !invalid,
        ...(invalid ? { problem: invalid.problem } : {}),
        documents,
    };
}

/** Member folders in `returned/` of nobody on the round's team: guests. */
function guestIds(ctx: RoundContext): string[] {
    const team = new Set(ctx.record.team.map((m) => m.memberId));
    return returnedMembers(ctx.folder, ctx.round).filter((id) => MEMBER_ID.test(id) && !team.has(id));
}

/** The consolidated documents: there, and their open conflicts. */
function consolidatedState(deps: SpecToolDeps, ctx: RoundContext) {
    const documents = ctx.documents.map((d) => {
        const file = consolidatedFile(ctx.folder, ctx.round, d.file);
        if (!fs.existsSync(file)) { return { document: d.document, file: toWorkspacePath(deps, file), merged: false, openConflicts: [] as string[] }; }
        let open: string[];
        if (d.kind === 'som') {
            const loaded = deps.store.load(file);
            open = new SpecReviewAnnotations(loaded.document).list().filter((a) => a.kind === 'conflict' && (a.open || a.unresolved)).map((a) => a.id ?? '');
        } else {
            open = textConflicts(fs.readFileSync(file, 'utf8')).filter((c) => !c.decision || /^open:/i.test(c.decision)).map((c) => c.id);
        }
        return { document: d.document, file: toWorkspacePath(deps, file), merged: true, openConflicts: open };
    });
    return { consolidated: documents.every((d) => d.merged && !d.openConflicts.length), documents };
}

export async function specReviewRoundStatusImpl(deps: SpecToolDeps, input: SpecReviewRoundStatusInput): Promise<string> {
    try {
        const ctx = roundContext(deps, input.round);
        const members = ctx.record.team.map((m) => ({ displayName: m.displayName, role: m.role, ...memberState(deps, ctx, m) }));
        const guests = guestIds(ctx).map((memberId) => {
            const known = ctx.review.guests.find((g) => g.memberId === memberId);
            const state = memberState(deps, ctx, known ?? { memberId, displayName: memberId, role: 'guest' });
            return { ...state, guest: true, named: Boolean(known), ...(known ? { displayName: known.displayName, role: known.role } : {}) };
        });
        const consolidated = consolidatedState(deps, ctx);
        return json({
            ok: true,
            review: toWorkspacePath(deps, ctx.folder),
            round: ctx.round,
            rounds: ctx.review.rounds.length,
            roundFolder: toWorkspacePath(deps, roundFolder(ctx.folder, ctx.round)),
            documents: ctx.documents.map((d) => ({ document: d.document, kind: d.kind, base: toWorkspacePath(deps, baseFile(ctx.folder, ctx.round, d.file)) })),
            kind: ctx.documents[0].kind,
            date: ctx.record.date,
            members,
            guests,
            consolidated,
            summary: {
                members: members.length,
                prepared: members.filter((m) => m.prepared).length,
                sent: members.filter((m) => m.sent).length,
                returned: members.filter((m) => m.returned).length,
                invalid: [...members, ...guests].filter((m) => m.documents.some((d) => d.returned && !d.valid)).length,
                guests: guests.length,
                unnamedGuests: guests.filter((g) => !g.named).length,
                consolidated: consolidated.consolidated,
            },
            ...(ctx.record.merged ? { merged: ctx.record.merged } : {}),
            ...(ctx.converted ? { converted: ctx.converted } : {}),
        });
    } catch (e) {
        return roundFailure(e);
    }
}

// ---------------------------------------------------------------------------
// Merge
// ---------------------------------------------------------------------------

const count = (report: Record<string, unknown>, key: string): number => (report[key] as unknown[] | undefined)?.length ?? 0;

export async function specMergeReviewsImpl(deps: SpecToolDeps, input: SpecMergeReviewsInput): Promise<string> {
    try {
        const ctx = roundContext(deps, input.round);
        const named = new Map(ctx.review.guests.map((g) => [g.memberId, g] as const));
        for (const g of input.guests ?? []) { named.set(g.memberId, g); }
        const guestNames = guestIds(ctx);
        const unnamed = guestNames.filter((id) => !named.has(id) || !named.get(id)?.displayName || !named.get(id)?.role);
        if (unnamed.length) {
            throw new RoundRefusal('guestUnnamed',
                `Copies from people not on the team: ${unnamed.join(', ')}. Ask each one's name and role and pass them as \`guests\` ([{memberId, displayName, role}]); they are kept in ${REVIEW_FILE}.`,
                { guests: unnamed });
        }
        const guests = guestNames.map((id) => named.get(id) as RoundMember);
        const bad = guests.length ? checkTeam(guests) : null;
        if (bad) { throw new RoundRefusal('invalidInput', `guests: ${bad}`); }

        const people = [...ctx.record.team, ...guests];
        const plan = ctx.documents.map((doc) => {
            const checks = people.map((m) => ({ member: m, check: checkCopy(deps, ctx, m, doc) }));
            const merging = checks.filter((c) => c.check.returned && (input.includeUnchanged || c.check.changed));
            return { doc, checks, merging };
        });
        const invalid = plan.flatMap((p) => p.merging.filter((c) => !c.check.valid));
        if (invalid.length) {
            throw new RoundRefusal('structureMismatch',
                'Some returned copies do not fit the base, so nothing was merged; their reviewers fix them, or the copy is replaced by a fresh one.',
                { copies: invalid.map((c) => ({ memberId: c.member.memberId, file: c.check.file, problem: c.check.problem })) });
        }
        if (!plan.some((p) => p.merging.length)) { throw new RoundRefusal('nothingReturned', 'No returned copy differs from the base yet: nobody has returned one.'); }

        const options = {
            team: ctx.record.team, date: ctx.record.date, author: ctx.review.author, model: deps.service.model,
            ...(input.questionPrefix ? { questionPrefix: input.questionPrefix } : {}),
        };
        const results = plan.filter((p) => p.merging.length).map((p) => {
            const copyPath = (m: RoundMember): string => returnedFile(ctx.folder, ctx.round, m.memberId, p.doc.file);
            let mergedText: string;
            let report: Record<string, unknown>;
            if (p.doc.baseLoaded) {
                const copies = p.merging.map((c) => ({ ...c.member, document: deps.store.load(copyPath(c.member)).document }));
                const result = mergeReviews(p.doc.baseLoaded.document, copies, options);
                mergedText = deps.store.render({ ...p.doc.baseLoaded, document: result.merged });
                report = result.report.toJson();
            } else {
                const copies = p.merging.map((c) => ({ ...c.member, document: fs.readFileSync(copyPath(c.member), 'utf8') }));
                const result = mergeReviews(p.doc.baseText, copies, options);
                mergedText = result.merged;
                report = result.report.toJson();
            }
            return {
                doc: p.doc, mergedText, report,
                mergedPath: consolidatedFile(ctx.folder, ctx.round, p.doc.file),
                mergedCopies: p.merging.map((c) => c.member.memberId),
                notReturned: p.checks.filter((c) => !p.merging.includes(c)).map((c) => c.member.memberId),
            };
        });
        const reportPath = mergeReportFile(ctx.folder, ctx.round);
        if (!input.dryRun) {
            for (const r of results) {
                fs.mkdirSync(path.dirname(r.mergedPath), { recursive: true });
                fs.writeFileSync(r.mergedPath, r.mergedText, 'utf8');
            }
            fs.writeFileSync(reportPath, mergeReportText(results.map((r) => ({ file: r.doc.file, document: r.doc.document, report: r.report }))), 'utf8');
            const rel = (p: string): string => path.relative(ctx.folder, p).split(path.sep).join('/');
            const rounds = ctx.review.rounds.map((round) => (round.number === ctx.round
                ? { ...round, merged: { at: new Date().toISOString(), files: results.map((r) => rel(r.mergedPath)), report: rel(reportPath) } }
                : round));
            writeReview(ctx.folder, { ...ctx.review, guests, rounds });
        }
        const summaryOf = (report: Record<string, unknown>): Record<string, number> => ({
            conflicts: count(report, 'conflicts'), votes: count(report, 'votes'), unanimous: count(report, 'unanimous'),
            answers: count(report, 'answers'), comments: count(report, 'comments'), additions: count(report, 'additions'),
            guestQuestions: count(report, 'guestQuestions'),
        });
        const documents = results.map((r) => ({
            document: r.doc.document,
            merged: toWorkspacePath(deps, r.mergedPath),
            mergedCopies: r.mergedCopies,
            notReturned: r.notReturned,
            summary: summaryOf(r.report),
            report: r.report,
            ...(input.dryRun ? { mergedText: r.mergedText } : {}),
        }));
        const summary: Record<string, number> = {};
        for (const d of documents) { for (const [k, v] of Object.entries(d.summary)) { summary[k] = (summary[k] ?? 0) + v; } }
        const one = documents.length === 1 ? documents[0] : null;
        return json({
            ok: true,
            written: !input.dryRun,
            review: toWorkspacePath(deps, ctx.folder),
            round: ctx.round,
            merged: documents[0].merged,
            reportFile: toWorkspacePath(deps, reportPath),
            mergedCopies: [...new Set(documents.flatMap((d) => d.mergedCopies))],
            notReturned: [...new Set(documents.flatMap((d) => d.notReturned))],
            notMerged: plan.filter((p) => !p.merging.length).map((p) => p.doc.document),
            summary,
            documents,
            ...(one ? { report: one.report } : {}),
            ...(input.dryRun && one ? { mergedText: one.mergedText } : {}),
            ...(ctx.converted ? { converted: ctx.converted } : {}),
            next: summary.conflicts
                ? `Decide the ${summary.conflicts} conflict(s) in the consolidated document(s) with tomAi_specDecideConflicts (tomAi_specAnnotations lists them).`
                : 'No conflicts: review the consolidated document(s); tomAi_specRemoveAllAnnotations finishes each once every question is answered.',
        });
    } catch (e) {
        return roundFailure(e);
    }
}

// ---------------------------------------------------------------------------
// Conflict decisions
// ---------------------------------------------------------------------------

function checkDecisions(decisions: unknown): Array<[string, string]> {
    if (!decisions || typeof decisions !== 'object' || Array.isArray(decisions)) {
        throw new SpecEditRefusal('invalidInput', '`decisions` maps conflict ids to a decision, e.g. {"X-1": "a", "X-2": "base"}.');
    }
    const entries = Object.entries(decisions as Record<string, unknown>);
    if (!entries.length) { throw new SpecEditRefusal('invalidInput', '`decisions` is empty.'); }
    for (const [id, d] of entries) {
        if (!/^X-[1-9][0-9]*$/.test(id)) { throw new SpecEditRefusal('invalidInput', `"${id}" is not a conflict id (X-<n>).`); }
        if (typeof d !== 'string') { throw new SpecEditRefusal('invalidInput', `The decision for ${id} is not text.`); }
    }
    return entries as Array<[string, string]>;
}

function decideInText(text: string, id: string, decision: string): string | null {
    try {
        return setConflictDecisionText(text, id, decision);
    } catch (e) {
        throw new SpecEditRefusal('unknownAlternative', (e as Error).message);
    }
}

export async function specDecideConflictsImpl(deps: SpecToolDeps, input: SpecDecideConflictsInput): Promise<string> {
    let absolute: string;
    try {
        absolute = resolveInput(deps, input.file);
    } catch (e) {
        return failure(e);
    }
    if (isSomFile(deps, absolute)) {
        return runEdit(deps, input, (ctx) => {
            const entries = checkDecisions(input.decisions);
            const conflicts = new SpecReviewAnnotations(ctx.loaded.document).list().filter((a) => a.kind === 'conflict');
            const touched: string[] = [];
            for (const [id, decision] of entries) {
                const at = conflicts.find((c) => c.id === id);
                if (!at) { throw new SpecEditRefusal('unknownConflict', `The document has no conflict ${id}; it has ${conflicts.map((c) => c.id).join(', ') || 'none'}.`); }
                const doc = ctx.loaded.document;
                const value = (at.field ? doc.formField(at.path, at.field) : doc.content(at.path)) ?? '';
                const next = decideInText(value, id, decision);
                if (next === null) { throw new SpecEditRefusal('unknownConflict', `The conflict ${id} is not where it was listed.`); }
                if (at.field) { doc.setFormField(at.path, at.field, next); } else { doc.setContent(at.path, next); }
                touched.push(at.path);
            }
            const after = new SpecReviewAnnotations(ctx.loaded.document).list().filter((a) => a.kind === 'conflict');
            return {
                touched,
                result: {
                    decided: entries.map(([id, decision]) => ({ id, decision: decision.trim() })),
                    openConflicts: after.filter((c) => c.open || c.unresolved).map((c) => c.id),
                },
            };
        }, { textWrite: false });
    }
    try {
        if (!/\.md$/i.test(absolute)) { throw new SpecEditRefusal('invalidInput', `Not a TomSpecs document or a Markdown file: ${input.file}`); }
        const entries = checkDecisions(input.decisions);
        const { text, revision } = deps.store.readText(absolute);
        let next = text;
        for (const [id, decision] of entries) {
            const written = decideInText(next, id, decision);
            if (written === null) {
                throw new SpecEditRefusal('unknownConflict', `The file has no conflict ${id}; it has ${textConflicts(text).map((c) => c.id).join(', ') || 'none'}.`);
            }
            next = written;
        }
        const saved = await deps.store.writeText(absolute, next, { baseRevision: revision, expectedRevision: input.expectedRevision, dryRun: input.dryRun });
        return json({
            ok: true,
            written: saved.written,
            revision: saved.revision,
            file: toWorkspacePath(deps, absolute),
            decided: entries.map(([id, decision]) => ({ id, decision: decision.trim() })),
            openConflicts: textConflicts(next).filter((c) => !c.decision || /^open:/i.test(c.decision)).map((c) => c.id),
            ...(input.dryRun ? { diff: saved.diff } : {}),
        });
    } catch (e) {
        return editFailure(e);
    }
}

// ---------------------------------------------------------------------------
// Tool definitions
// ---------------------------------------------------------------------------

const ROUND_PARAM = { type: 'string', description: 'The review folder (its last round), or one of its `round-<n>` folders (workspace-relative or absolute), as tomAi_specReviewRoundCreate answered it; a round folder of the layout before (`round.yaml`) is converted first.' };
const MEMBER_SCHEMA = {
    type: 'object',
    properties: {
        memberId: { type: 'string', description: 'Lowercase letters, digits and `_`, e.g. `alice`.' },
        displayName: { type: 'string' },
        role: { type: 'string', description: 'e.g. `product owner`, `architect`.' },
    },
    required: ['memberId', 'displayName', 'role'],
};
const FOLDER =
    ' Layout (`_agent_guidelines/team_review_layout.md`): `reviews/<name>/review.yaml`; per round `round-<n>/outbound/base/` (`outbound/<member>/` optional), `returned/<member>/`, `consolidated/` with `merge-report.json`; a `round.yaml` folder of the layout before is converted first (`converted`). A TomSpecs document: look first with tomAi_specOutline or tomAi_specReflect.';

export const SPEC_REVIEW_ROUND_CREATE_TOOL: SharedToolDefinition<SpecReviewRoundCreateInput> = {
    name: 'tomAi_specReviewRoundCreate',
    displayName: 'Spec: Create Review Round',
    description:
        'Start a team review round (SOM §11.9.8) of one or more documents (`file`, `files`: TomSpecs documents or plain Markdown): a new review `reviews/<name>/` in `storage` (default the document\'s folder), or with `review` an existing review\'s next round; `outbound/base/` gets the documents as they are now. The team is `members`, else the review\'s, else the document\'s own review team, else the solution blueprint\'s team for its document type, else its default team (`sbp`, or found beside the document or above); a plain Markdown file needs `members`. Refused: no team (`noTeam`), a bad team (`invalidTeam`), other documents than the review\'s (`documentsDiffer`).' + FOLDER,
    tags: ['tomspecs', 'som', 'docspecs', 'review', 'files', 'tom-ai-chat'],
    readOnly: false,
    requiresApproval: true,
    inputSchema: {
        type: 'object',
        properties: {
            file: { ...FILE_PARAM, description: 'The document to review: a TomSpecs document or a plain Markdown file, workspace-relative or absolute.' },
            files: { type: 'array', items: { type: 'string' }, description: 'More documents of the same review set.' },
            review: { type: 'string', description: 'The review folder; an existing review (or a round folder of the layout before) gets its next round. Default `<storage>/reviews/<name>`.' },
            storage: { type: 'string', description: 'The folder that holds `reviews/`. Default: the (first) document\'s folder.' },
            name: { type: 'string', description: 'The review\'s name. Default `<document stem>-<YYYYMMDD-HHMM>`.' },
            members: { type: 'array', items: MEMBER_SCHEMA, description: 'The team, in order. Default: the document\'s or the blueprint\'s review team.' },
            sbp: { type: 'string', description: 'The solution blueprint whose teams apply. Default: found beside the document or in a folder above it.' },
            author: { type: 'string', description: 'The merged revision entry\'s author. Default: the team\'s owner, else the first member.' },
            date: { type: 'string', description: 'The round\'s date, YYYY-MM-DD (the revision entry\'s, and generated item ids\'). Default today.' },
        },
    },
    approvalSummary: (input) => `Create a review round for ${[input.file, ...(input.files ?? [])].filter(Boolean).join(', ') || input.review}${input.review ? ` in ${input.review}` : ''}`,
    execute: async (input) => specReviewRoundCreateImpl(liveDeps(), input),
};

export const SPEC_REVIEW_ROUND_STATUS_TOOL: SharedToolDefinition<SpecReviewRoundStatusInput> = {
    name: 'tomAi_specReviewRoundStatus',
    displayName: 'Spec: Review Round Status',
    description:
        'Where a team review round stands, read from the folder, per member: `prepared` (the base, or the member\'s own outbound folder), `sent` (the mark in review.yaml), `returned` (its files in `returned/<member>/`; `changed` when one differs from the base), `valid` (each reads and its structure fits the base; else its `problem`, CC-65), and per document its annotation `counts`. `guests`: returned folders of people not on the team (`named` once their name and role are in review.yaml). `consolidated`: the merged documents are there and every conflict is decided (`openConflicts`). Writes nothing but a conversion.' + FOLDER,
    tags: ['tomspecs', 'som', 'docspecs', 'review', 'files', 'tom-ai-chat'],
    readOnly: true,
    inputSchema: { type: 'object', required: ['round'], properties: { round: ROUND_PARAM } },
    execute: async (input) => specReviewRoundStatusImpl(liveDeps(), input),
};

export const SPEC_MERGE_REVIEWS_TOOL: SharedToolDefinition<SpecMergeReviewsInput> = {
    name: 'tomAi_specMergeReviews',
    displayName: 'Spec: Merge Reviews',
    description:
        'Merge a round\'s returned copies (SOM §11.9.9, the runtime\'s mergeReviews) into `consolidated/<file>` per document in the team notation — marks naming their authors and votes, individual answers `**Answer (alice, bob):**`, conflict blocks `X-<n>` where members changed one passage differently, a question proposing each guest — and write the report (per document: conflicts, votes, unanimous, answers, comments, additions, guestQuestions, revision) to `consolidated/merge-report.json`. Copies identical to the base are left out unless `includeUnchanged`. Refused, nothing written: a guest copy without name and role (`guestUnnamed`: ask, pass `guests`), a copy that does not fit the base (`structureMismatch`), nothing returned (`nothingReturned`). `dryRun` answers the merged text. Then tomAi_specDecideConflicts; tomAi_describeTool has the long form.' + FOLDER,
    tags: ['tomspecs', 'som', 'docspecs', 'review', 'edit', 'files', 'tom-ai-chat'],
    readOnly: false,
    requiresApproval: true,
    inputSchema: {
        type: 'object',
        required: ['round'],
        properties: {
            round: ROUND_PARAM,
            guests: { type: 'array', items: MEMBER_SCHEMA, description: 'Name and role of each guest\'s reviewer (its `returned/<member>` folder names the member id); kept in review.yaml.' },
            includeUnchanged: { type: 'boolean', description: 'Merge copies identical to the base too. Default false.' },
            questionPrefix: { type: 'string', description: 'The id prefix of the questions the merge writes. Default `RQ`.' },
            dryRun: { type: 'boolean', description: 'Answer the merged text and the report, write nothing. Default false.' },
        },
    },
    approvalSummary: (input) => `Merge the review round ${input.round}${input.dryRun ? ' (dry run)' : ''}`,
    execute: async (input) => specMergeReviewsImpl(liveDeps(), input),
};

export const SPEC_DECIDE_CONFLICTS_TOOL: SharedToolDefinition<SpecDecideConflictsInput> = {
    name: 'tomAi_specDecideConflicts',
    displayName: 'Spec: Decide Conflicts',
    description:
        'Decide conflict blocks (SOM §11.9.8) of a merged TomSpecs document or plain Markdown file, like tomAi_specDecideMarks for marks: `decisions` maps `X-<n>` to a letter of its alternatives (written `(a)`), `base` (keep the base text, written `(base)`), or rewritten text (`open: …` hands it back); "" reopens it. The decision is written after the block\'s `> **Decision:**`; tomAi_specRemoveAllAnnotations applies it. Refused, nothing written: an unknown conflict (`unknownConflict`), a letter it has no alternative for (`unknownAlternative`). Answers `decided` and the `openConflicts` left. Written like every edit: refused when the file is dirty in an editor or has changed since `expectedRevision`; `dryRun` answers the diff. tomAi_specAnnotations lists the conflicts, of a plain Markdown file too; for a TomSpecs document look first with tomAi_specOutline or tomAi_specReflect.',
    tags: ['tomspecs', 'som', 'docspecs', 'review', 'edit', 'tom-ai-chat'],
    readOnly: false,
    requiresApproval: true,
    inputSchema: {
        type: 'object',
        required: ['file', 'decisions'],
        properties: {
            ...EDIT_PARAMS,
            file: { ...FILE_PARAM, description: 'The merged document: a TomSpecs document or a plain Markdown file.' },
            decisions: { type: 'object', additionalProperties: { type: 'string' }, description: 'Conflict id → decision, e.g. {"X-1": "a", "X-2": "base", "X-3": "The limit is 150 EUR."}.' },
        },
    },
    approvalSummary: (input) => `Decide ${Object.keys(input.decisions ?? {}).join(', ')} in ${input.file}${input.dryRun ? ' (dry run)' : ''}`,
    execute: async (input) => specDecideConflictsImpl(liveDeps(), input),
};

// eslint-disable-next-line @typescript-eslint/no-explicit-any
export const SPEC_REVIEW_ROUND_TOOLS: SharedToolDefinition<any>[] = [
    SPEC_REVIEW_ROUND_CREATE_TOOL,
    SPEC_REVIEW_ROUND_STATUS_TOOL,
    SPEC_MERGE_REVIEWS_TOOL,
    SPEC_DECIDE_CONFLICTS_TOOL,
];

export type { SpecReviewMember };
