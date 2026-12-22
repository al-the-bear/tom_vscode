/**
 * A team review's folder on disk (the layout: utils/reviewRound.ts): where a
 * review is, which round a path names, the files of a member, and the
 * conversion of a round folder of the layout before.
 *
 * vscode-free (the MD Browser's team lookup and the round tools share it).
 */

import * as fs from 'fs';
import * as path from 'path';

import {
    BASE_FOLDER, CONSOLIDATED_FOLDER, LEGACY_MERGED_FOLDER, LEGACY_ROUND_FILE, MERGE_REPORT_FILE, OUTBOUND_FOLDER,
    RETURNED_FOLDER, REVIEW_FILE, REVIEW_FORMAT,
    legacyMemberOfFile, parseLegacyRound, parseReview, roundFolderName, roundNumberOf, stringifyReview,
    type ReviewSet, type RoundMember,
} from '../utils/reviewRound';

/** A review as a path names it: its folder, review.yaml, and the round the path is in (else the last). */
export interface LocatedReview {
    folder: string;
    review: ReviewSet;
    round: number;
}

/** The round folder `round-<n>` of a review. */
export function roundFolder(reviewFolder: string, n: number): string {
    return path.join(reviewFolder, roundFolderName(n));
}

/** `outbound/base/<file>`: the document as sent to everyone, the merge base. */
export function baseFile(reviewFolder: string, n: number, file: string): string {
    return path.join(roundFolder(reviewFolder, n), OUTBOUND_FOLDER, BASE_FOLDER, file);
}

/** `outbound/<member>/<file>`: what that member got, when it differs from the base. */
export function memberOutboundFile(reviewFolder: string, n: number, memberId: string, file: string): string {
    return path.join(roundFolder(reviewFolder, n), OUTBOUND_FOLDER, memberId, file);
}

/** `returned/<member>/<file>`: what the member sent back. */
export function returnedFile(reviewFolder: string, n: number, memberId: string, file: string): string {
    return path.join(roundFolder(reviewFolder, n), RETURNED_FOLDER, memberId, file);
}

/** `consolidated/<file>`: the merged document. */
export function consolidatedFile(reviewFolder: string, n: number, file: string): string {
    return path.join(roundFolder(reviewFolder, n), CONSOLIDATED_FOLDER, file);
}

/** `consolidated/merge-report.json`. */
export function mergeReportFile(reviewFolder: string, n: number): string {
    return path.join(roundFolder(reviewFolder, n), CONSOLIDATED_FOLDER, MERGE_REPORT_FILE);
}

/** The member folders under `returned/` (team and guests alike), sorted. */
export function returnedMembers(reviewFolder: string, n: number): string[] {
    const dir = path.join(roundFolder(reviewFolder, n), RETURNED_FOLDER);
    try {
        return fs.readdirSync(dir, { withFileTypes: true }).filter((e) => e.isDirectory() && !e.name.startsWith('.')).map((e) => e.name).sort();
    } catch {
        return [];
    }
}

export function readReview(folder: string): ReviewSet {
    return parseReview(fs.readFileSync(path.join(folder, REVIEW_FILE), 'utf8'));
}

export function writeReview(folder: string, review: ReviewSet): void {
    fs.mkdirSync(folder, { recursive: true });
    fs.writeFileSync(path.join(folder, REVIEW_FILE), stringifyReview(review), 'utf8');
}

/**
 * The review a path names: a review folder (its last round), a `round-<n>`
 * folder, or any file or folder inside one (its round). Null when no
 * review.yaml is at the path or up to four folders above it.
 */
export function locateReview(target: string): LocatedReview | null {
    let dir = target;
    let round: number | null = null;
    for (let level = 0; level <= 4; level++) {
        const n = roundNumberOf(path.basename(dir));
        if (n !== null && round === null) { round = n; }
        const file = path.join(dir, REVIEW_FILE);
        if (fs.existsSync(file)) {
            const review = parseReview(fs.readFileSync(file, 'utf8'));
            return { folder: dir, review, round: round ?? Math.max(1, review.rounds.length) };
        }
        const up = path.dirname(dir);
        if (up === dir) { break; }
        dir = up;
    }
    return null;
}

/** Whether `folder` is a round folder of the layout before (round.yaml, no review.yaml). */
export function isLegacyRound(folder: string): boolean {
    return fs.existsSync(path.join(folder, LEGACY_ROUND_FILE)) && !fs.existsSync(path.join(folder, REVIEW_FILE));
}

/** What a conversion did, folder-relative. */
export interface LegacyConversion {
    moved: Array<{ from: string; to: string }>;
    /** Member copies identical to the base: never returned, so not kept. */
    dropped: string[];
}

function move(from: string, to: string): void {
    fs.mkdirSync(path.dirname(to), { recursive: true });
    fs.renameSync(from, to);
}

/**
 * Convert a round folder of the layout before into a review in place: the
 * folder becomes the review folder with round 1 — `base.<ext>` into
 * `outbound/base/`, a member's copy that differs from the base into
 * `returned/<member>/`, `merged/` into `consolidated/` (its report wrapped as
 * the new report is), `round.yaml` into `review.yaml`. A copy identical to the
 * base was never returned and is dropped. Throws when round.yaml does not read.
 */
export function convertLegacyRound(folder: string): LegacyConversion {
    const old = parseLegacyRound(fs.readFileSync(path.join(folder, LEGACY_ROUND_FILE), 'utf8'));
    const file = path.basename(old.document);
    const done: LegacyConversion = { moved: [], dropped: [] };
    const rel = (p: string): string => path.relative(folder, p).split(path.sep).join('/');
    const relocate = (from: string, to: string): void => { move(from, to); done.moved.push({ from: rel(from), to: rel(to) }); };

    const basePath = path.join(folder, old.base);
    const baseText = fs.existsSync(basePath) ? fs.readFileSync(basePath, 'utf8') : null;
    for (const name of fs.readdirSync(folder).sort()) {
        const id = legacyMemberOfFile(name, old.extension);
        if (!id) { continue; }
        const copy = path.join(folder, name);
        if (baseText !== null && fs.readFileSync(copy, 'utf8') === baseText) {
            fs.rmSync(copy);
            done.dropped.push(name);
        } else {
            relocate(copy, returnedFile(folder, 1, id, file));
        }
    }
    if (baseText !== null) { relocate(basePath, baseFile(folder, 1, file)); }

    let merged: ReviewSet['rounds'][number]['merged'];
    const mergedDir = path.join(folder, LEGACY_MERGED_FOLDER);
    if (fs.existsSync(mergedDir)) {
        for (const name of fs.readdirSync(mergedDir).sort()) {
            const from = path.join(mergedDir, name);
            if (name === MERGE_REPORT_FILE) {
                const report = JSON.parse(fs.readFileSync(from, 'utf8')) as Record<string, unknown>;
                const to = mergeReportFile(folder, 1);
                fs.mkdirSync(path.dirname(to), { recursive: true });
                fs.writeFileSync(to, mergeReportText([{ file, document: old.document, report }]), 'utf8');
                fs.rmSync(from);
                done.moved.push({ from: rel(from), to: rel(to) });
            } else {
                relocate(from, consolidatedFile(folder, 1, name));
            }
        }
        fs.rmdirSync(mergedDir);
        if (old.merged) {
            merged = { at: old.merged.at, files: [rel(consolidatedFile(folder, 1, file))], report: rel(mergeReportFile(folder, 1)) };
        }
    }

    const coordinator = old.team.find((m) => m.displayName === old.author)?.memberId;
    writeReview(folder, {
        format: REVIEW_FORMAT,
        name: path.basename(folder),
        documents: [{ document: old.document, file, kind: old.kind }],
        members: old.team,
        ...(coordinator ? { coordinator } : {}),
        author: old.author,
        guests: old.guests,
        ...(old.nextRound ? { nextRound: old.nextRound } : {}),
        rounds: [{ number: 1, created: old.created, date: old.date, team: old.team, sent: {}, ...(merged ? { merged } : {}) }],
    });
    fs.rmSync(path.join(folder, LEGACY_ROUND_FILE));
    return done;
}

/** One merged document in the report. */
export interface MergeReportEntry {
    file: string;
    document: string;
    report: Record<string, unknown>;
}

/** `consolidated/merge-report.json`: the runtime's report per merged document. */
export function mergeReportText(entries: MergeReportEntry[]): string {
    return `${JSON.stringify({ format: REVIEW_FORMAT, documents: entries }, null, 2)}\n`;
}

/**
 * The team of the round a file belongs to, as the MD Browser names and colours
 * the members: the round's team in order, then the review's guests marked.
 * The file is in a review (a base, a member's outbound or returned copy, a
 * consolidated document), or in a round folder of the layout before
 * (`round.yaml` beside it or above `merged/`; read, not converted: a reader
 * moves no files). Null when the file is in no review.
 */
export function reviewTeamOf(filePath: string): { reviewFile: string; members: Array<RoundMember & { guest?: boolean }> } | null {
    let located: LocatedReview | null = null;
    // A review.yaml that does not read (another file of that name) is no review: the legacy lookup goes on.
    try { located = locateReview(path.dirname(filePath)); } catch { located = null; }
    if (located) {
        const round = located.review.rounds[located.round - 1];
        const team = round?.team ?? located.review.members;
        return {
            reviewFile: path.join(located.folder, REVIEW_FILE),
            members: [...team.map((m) => ({ ...m })), ...located.review.guests.map((g) => ({ ...g, guest: true }))],
        };
    }
    const dir = path.dirname(filePath);
    for (const folder of [dir, path.dirname(dir)]) {
        const file = path.join(folder, LEGACY_ROUND_FILE);
        if (!fs.existsSync(file)) { continue; }
        try {
            const round = parseLegacyRound(fs.readFileSync(file, 'utf8'));
            return { reviewFile: file, members: [...round.team.map((m) => ({ ...m })), ...round.guests.map((g) => ({ ...g, guest: true }))] };
        } catch {
            return null;
        }
    }
    return null;
}
