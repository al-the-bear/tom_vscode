/**
 * A team review (SOM §11.9.8, §11.9.9; CC-64, CC-65; Webwork FQ-11): files
 * only, in one layout the extension's round tools, the MD Browser's team
 * review and Webwork all write and read.
 *
 *     reviews/<review-name>/
 *       review.yaml                  the set: documents, members, coordinator, rounds, sent marks
 *       round-<n>/
 *         outbound/base/<files>      the documents as sent to everyone (the merge base)
 *         outbound/<member>/<files>  optional: only when that member gets something different
 *         returned/<member>/<files>  what each member sent back
 *         consolidated/<files>       the merged documents and merge-report.json
 *
 * The state is read from the folder: *prepared* (the base is there, or the
 * member's own outbound folder), *sent* (a mark in review.yaml), *returned*
 * (files in `returned/<member>/`), *valid* (the runtime's structure check
 * against the base), *consolidated* (the merged files are there and every
 * conflict is decided). Nothing is written into a returned file: whose it is
 * says its folder.
 *
 * The round folder of the layout before it (`round.yaml`, `base.<ext>`, one
 * copy per member at the top, `merged/`) is still read: {@link parseLegacyRound}
 * and the names below say what it holds; services/reviewFolder.ts converts it.
 *
 * Also the text rules the round tools share for SOM values and plain annotated
 * Markdown alike: a conflict block's decision, and the review counts of a
 * plain Markdown file. vscode-free; no fs.
 */

import { parse, stringify } from 'yaml';

/** review.yaml's format version. */
export const REVIEW_FORMAT = 2;
export const REVIEW_FILE = 'review.yaml';
/** The folder that holds the reviews, in a storage location beside the documents. */
export const REVIEWS_FOLDER = 'reviews';
export const OUTBOUND_FOLDER = 'outbound';
/** `outbound/base/`: what goes out to everyone, the merge base. */
export const BASE_FOLDER = 'base';
export const RETURNED_FOLDER = 'returned';
export const CONSOLIDATED_FOLDER = 'consolidated';
export const MERGE_REPORT_FILE = 'merge-report.json';
export const MEMBER_ID = /^[a-z0-9_]+$/;

/** A round's folder name: `round-<n>`. */
export function roundFolderName(n: number): string {
    return `round-${n}`;
}

/** The round number a folder name names (`round-3` → 3), or null. */
export function roundNumberOf(folderName: string): number | null {
    const m = /^round-([1-9][0-9]*)$/.exec(folderName);
    return m ? Number(m[1]) : null;
}

/** A member of the review's team, or a guest (a copy from somebody not on it). */
export interface RoundMember {
    memberId: string;
    displayName: string;
    role: string;
}

/** A document of the review set. */
export interface ReviewDocument {
    /** The reviewed document, workspace-relative. */
    document: string;
    /** Its file name in the round folders (`outbound/base/<file>`, `returned/<member>/<file>`, `consolidated/<file>`). */
    file: string;
    /** `som` (a TomSpecs document) or `markdown` (plain annotated Markdown). */
    kind: 'som' | 'markdown';
}

/** One round of a review. */
export interface ReviewRoundRecord {
    number: number;
    /** ISO time the round was created. */
    created: string;
    /** The round's date (YYYY-MM-DD): the revision entry's, and generated item ids'. */
    date: string;
    /** The team the round started with. */
    team: RoundMember[];
    /** Sent marks: member id → ISO time the copies went out (Webwork, the user by hand). */
    sent: Record<string, string>;
    /** The last merge: when, the merged files and the report (review-folder relative). */
    merged?: { at: string; files: string[]; report: string };
}

/** review.yaml: the set. */
export interface ReviewSet {
    format: number;
    /** The review's name (its folder's). */
    name: string;
    documents: ReviewDocument[];
    /** The team now (the next round starts with it). */
    members: RoundMember[];
    /** The member who coordinates the review (its owner), when the team names one. */
    coordinator?: string;
    /** The revision entry's author (the coordinator, else the user). */
    author: string;
    /** Copies from people not on the team, as named when they came back. */
    guests: RoundMember[];
    /**
     * Guests accepted for the next round only (team_document_review's 03 Hand
     * Back, design decision PD-11): the next round's 01 Prepare offers them at
     * its team question. Written by the process, kept by every round tool.
     */
    nextRound?: RoundMember[];
    rounds: ReviewRoundRecord[];
}

/** A document's file extension: `.tomspecs.yaml`, `.tomspecs.md`, `.docspecs.md` (a DocSpecs document), `.yaml`, `.md`. */
export function documentExtension(file: string): string {
    const lower = file.toLowerCase();
    if (lower.endsWith('.tomspecs.yaml')) { return '.tomspecs.yaml'; }
    if (lower.endsWith('.tomspecs.md')) { return '.tomspecs.md'; }
    if (lower.endsWith('.docspecs.md')) { return file.slice(-'.docspecs.md'.length); }
    const m = /\.[^./\\]+$/.exec(file);
    return m ? m[0] : '';
}

/** The default review name: `<document stem>-<YYYYMMDD-HHMM>`. */
export function defaultReviewName(documentFile: string, now: Date = new Date()): string {
    const base = documentFile.split(/[\\/]/).pop() ?? 'document';
    const stem = base.slice(0, base.length - documentExtension(base).length) || base;
    const p = (n: number): string => String(n).padStart(2, '0');
    return `${stem}-${now.getFullYear()}${p(now.getMonth() + 1)}${p(now.getDate())}-${p(now.getHours())}${p(now.getMinutes())}`;
}

/** Check a team: member ids `[a-z0-9_]+`, each once, a display name and a role. */
export function checkTeam(team: readonly RoundMember[]): string | null {
    if (!team.length) { return 'the review needs at least one member'; }
    const seen = new Set<string>();
    for (const m of team) {
        if (!m || typeof m.memberId !== 'string' || !MEMBER_ID.test(m.memberId)) { return `"${m?.memberId ?? ''}" is not a member id (lowercase letters, digits and _)`; }
        if (seen.has(m.memberId)) { return `the member ${m.memberId} is listed twice`; }
        seen.add(m.memberId);
        if (!m.displayName || !m.role) { return `the member ${m.memberId} needs a display name and a role`; }
    }
    return null;
}

export function stringifyReview(review: ReviewSet): string {
    return stringify(review, { lineWidth: 0 });
}

const memberList = (v: unknown): RoundMember[] => (Array.isArray(v) ? v as RoundMember[] : []);

/** Read review.yaml; throws with the reason when it is not one. */
export function parseReview(text: string): ReviewSet {
    const raw = parse(text) as Partial<ReviewSet> | null;
    if (!raw || typeof raw !== 'object' || raw.format !== REVIEW_FORMAT || !Array.isArray(raw.documents) || !raw.documents.length
        || !Array.isArray(raw.members) || !Array.isArray(raw.rounds)) {
        throw new Error(`${REVIEW_FILE} is not a review (format ${REVIEW_FORMAT}: documents, members, rounds)`);
    }
    const documents = raw.documents.map((d) => {
        if (!d || typeof d.document !== 'string' || typeof d.file !== 'string' || (d.kind !== 'som' && d.kind !== 'markdown')) {
            throw new Error(`${REVIEW_FILE}: a document needs \`document\`, \`file\` and \`kind\` (som, markdown)`);
        }
        return { document: d.document, file: d.file, kind: d.kind };
    });
    const rounds = raw.rounds.map((r, i) => {
        if (!r || typeof r !== 'object' || r.number !== i + 1) { throw new Error(`${REVIEW_FILE}: round ${i + 1} is not numbered ${i + 1}`); }
        return {
            number: r.number,
            created: String(r.created ?? ''),
            date: String(r.date ?? ''),
            team: Array.isArray(r.team) ? r.team as RoundMember[] : memberList(raw.members),
            sent: r.sent && typeof r.sent === 'object' && !Array.isArray(r.sent) ? Object.fromEntries(Object.entries(r.sent).map(([k, v]) => [k, String(v)])) : {},
            ...(r.merged ? { merged: r.merged } : {}),
        };
    });
    return {
        format: REVIEW_FORMAT,
        name: String(raw.name ?? ''),
        documents,
        members: memberList(raw.members),
        ...(typeof raw.coordinator === 'string' && raw.coordinator ? { coordinator: raw.coordinator } : {}),
        author: String(raw.author ?? ''),
        guests: memberList(raw.guests),
        // Kept as written when it is a list, as `guests` is; a merge rewrites review.yaml from this value.
        ...(Array.isArray(raw.nextRound) ? { nextRound: raw.nextRound as RoundMember[] } : {}),
        rounds,
    };
}

// ---- The layout before (a round folder of its own) -------------------------

/** The round file of the layout before. */
export const LEGACY_ROUND_FILE = 'round.yaml';
/** Its merged folder. */
export const LEGACY_MERGED_FOLDER = 'merged';

/** round.yaml of the layout before: one document, one round. */
export interface LegacyRound {
    document: string;
    kind: 'som' | 'markdown';
    /** The base file in the round folder (`base.<ext>`). */
    base: string;
    /** The copies' file extension, with its dot. */
    extension: string;
    created: string;
    date: string;
    author: string;
    team: RoundMember[];
    guests: RoundMember[];
    nextRound?: RoundMember[];
    merged?: { at: string; file: string; report: string };
}

/** Read round.yaml of the layout before; throws with the reason when it is not one. */
export function parseLegacyRound(text: string): LegacyRound {
    const raw = parse(text) as Partial<LegacyRound> & { format?: number } | null;
    if (!raw || typeof raw !== 'object' || raw.format !== 1 || typeof raw.document !== 'string' || typeof raw.base !== 'string'
        || !Array.isArray(raw.team) || (raw.kind !== 'som' && raw.kind !== 'markdown') || typeof raw.extension !== 'string') {
        throw new Error(`${LEGACY_ROUND_FILE} is not a review round (format 1: document, kind, base, extension, team)`);
    }
    return {
        document: raw.document,
        kind: raw.kind,
        base: raw.base,
        extension: raw.extension,
        created: String(raw.created ?? ''),
        date: String(raw.date ?? ''),
        author: String(raw.author ?? ''),
        team: raw.team as RoundMember[],
        guests: memberList(raw.guests),
        ...(Array.isArray(raw.nextRound) ? { nextRound: raw.nextRound as RoundMember[] } : {}),
        ...(raw.merged ? { merged: raw.merged } : {}),
    };
}

/** The member id a file of a legacy round folder names (`alice.md`); null for the base and anything else. */
export function legacyMemberOfFile(fileName: string, extension: string): string | null {
    if (!fileName.endsWith(extension)) { return null; }
    const id = fileName.slice(0, fileName.length - extension.length);
    return id !== 'base' && MEMBER_ID.test(id) ? id : null;
}

// ---- Conflict blocks (SOM §11.9.8) ------------------------------------------

/** A conflict block's header line: `> ⚖️ **X-<n> — <topic>:** …`. */
const CONFLICT_HEADER = /^> ?⚖️? ?\*\*(X-[1-9][0-9]*) — /;
const DECISION_LINE = /^> ?\*\*Decision:\*\*/;

/** A conflict as plain text shows it: id, the alternative letters, the decision written ('' when open). */
export interface TextConflict {
    id: string;
    line: number;
    letters: string[];
    decision: string;
}

function blockEnd(lines: readonly string[], start: number): number {
    let end = start;
    while (end + 1 < lines.length && lines[end + 1].startsWith('>')) { end++; }
    return end;
}

/** The conflict blocks of a text (a SOM value or a plain Markdown file), in order. */
export function textConflicts(text: string): TextConflict[] {
    const lines = text.split('\n');
    const out: TextConflict[] = [];
    for (let i = 0; i < lines.length; i++) {
        const head = CONFLICT_HEADER.exec(lines[i].replace('⚖️', '⚖️'));
        if (!head) { continue; }
        const end = blockEnd(lines, i);
        const letters: string[] = [];
        let decision = '';
        for (let k = i + 1; k <= end; k++) {
            const inner = lines[k].replace(/^> ?/, '');
            const alt = /^- \(([a-z])\)/.exec(inner);
            if (alt) { letters.push(alt[1]); }
            if (DECISION_LINE.test(lines[k])) {
                decision = [inner.replace(/^\*\*Decision:\*\*/, ''), ...lines.slice(k + 1, end + 1).map((l) => l.replace(/^> ?/, ''))].join('\n').trim();
                break;
            }
        }
        out.push({ id: head[1], line: i, letters, decision });
        i = end;
    }
    return out;
}

/**
 * `text` with conflict `id`'s `**Decision:**` set to `decision` — a letter of
 * its alternatives or `base` (written `(a)`, `(base)`), or rewritten text
 * ('' reopens it). Null when the
 * text holds no such conflict. Throws for a letter it has no alternative for.
 */
export function setConflictDecisionText(text: string, id: string, decision: string): string | null {
    const lines = text.split('\n');
    const conflict = textConflicts(text).find((c) => c.id === id);
    if (!conflict) { return null; }
    // A letter or `base`, bare or in brackets, is written `(a)` / `(base)`: the form the runtime reads as a choice.
    let d = decision.trim();
    const choice = /^\(?([a-z]|base)\)?$/.exec(d);
    if (choice) {
        if (choice[1] !== 'base' && !conflict.letters.includes(choice[1])) {
            throw new Error(`the conflict ${id} has no alternative (${choice[1]}); it has ${conflict.letters.map((l) => `(${l})`).join(', ') || 'none'} and (base)`);
        }
        d = `(${choice[1]})`;
    }
    const end = blockEnd(lines, conflict.line);
    let at = -1;
    for (let k = conflict.line + 1; k <= end; k++) { if (DECISION_LINE.test(lines[k])) { at = k; break; } }
    const written = d ? d.split('\n') : [''];
    const block = [`> **Decision:**${written[0] ? ` ${written[0]}` : ''}`, ...written.slice(1).map((l) => (l ? `> ${l}` : '>'))];
    if (at < 0) {
        lines.splice(end + 1, 0, '>', ...block);
    } else {
        lines.splice(at, end - at + 1, ...block);
    }
    return lines.join('\n');
}

/** The review counts of a plain annotated Markdown file (the round status of a Markdown round). */
export function plainReviewCounts(text: string): { comments: number; questions: number; conflicts: number; openConflicts: number; marks: number } {
    const lines = text.split('\n');
    const conflicts = textConflicts(text);
    return {
        comments: lines.filter((l) => /^> ?⬆️ ?\*\*C-[0-9]+\*\*/.test(l)).length,
        questions: lines.filter((l) => /^> ?\*\*❓ /.test(l)).length,
        conflicts: conflicts.length,
        openConflicts: conflicts.filter((c) => !c.decision).length,
        marks: (text.match(/\{(\+\+|--|~~|==|>>)/g) ?? []).length,
    };
}

/** The `#` headings of a Markdown text, in order (what a copy of a plain Markdown round must keep). */
export function headingPaths(text: string): string[] {
    const out: string[] = [];
    const stack: string[] = [];
    let fence = false;
    for (const line of text.split('\n')) {
        if (/^(```|~~~)/.test(line)) { fence = !fence; continue; }
        if (fence) { continue; }
        const h = /^(#{1,6})\s+(.*?)\s*$/.exec(line);
        if (!h) { continue; }
        stack.length = h[1].length - 1;
        stack[h[1].length - 1] = h[2];
        out.push(stack.filter(Boolean).join(' / '));
    }
    return out;
}
