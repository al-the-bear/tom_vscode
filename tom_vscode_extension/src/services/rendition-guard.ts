/**
 * The rendition guard, in the extension: a rendition (`*.tomspecs.md`) is not overwritten while it holds review
 * annotations its YAML of record lacks — an answer to a question (the team's or a member's), a comment block, or an
 * inline comment (a reply in a comment thread) typed into the rendition and not imported yet. The same reading as
 * tomspecs' (tom_specs_clitool `lib/src/rendition_guard.dart`), with the bundled runtime's review annotations, for the
 * tools that write a rendition without tomspecs (tomAi_specConvert). The tools that run tomspecs give it the rendition
 * of record beside its copy, so tomspecs refuses (`renditionHoldsReview`) on its own.
 */

import * as fs from 'fs';

import { SpecDocument, SpecReviewAnnotations } from 'tom_som_typescript_runtime';

/** One review annotation a rendition holds that its YAML of record lacks. */
export interface RenditionReviewLoss {
    /** `answer`, `individualAnswer`, `comment` or `reply`. */
    kind: 'answer' | 'individualAnswer' | 'comment' | 'reply';
    /** The question id (an answer) or the comment id; null for a comment without one and for a reply. */
    id: string | null;
    /** The id of the nearest heading above it in the rendition, or null above the first heading. */
    section: string | null;
    /** The answer, comment or reply text, whitespace collapsed. */
    text: string;
}

const norm = (s: string): string => s.replace(/\s+/g, ' ').trim();
const HEADING = /^#{1,6} .*?<!--\[([^\]]+)\]-->/;

/** The review annotations `rendition` (a rendition's text) holds that `record` (its YAML of record, decoded) lacks. */
export function renditionReviewLosses(rendition: string, record: SpecDocument): RenditionReviewLoss[] {
    const answers = new Map<string, string>();
    const individual = new Set<string>();
    const comments = new Set<string>();
    const replies = new Set<string>();
    for (const a of new SpecReviewAnnotations(record).list()) {
        if (a.kind === 'question') {
            if (a.id !== null) { answers.set(a.id, norm(a.answer)); }
            for (const i of a.answers) { individual.add(`${a.id} ${i.members.join(',')} ${norm(i.answer)}`); }
        } else if (a.kind === 'comment') {
            comments.add(norm(a.text));
        } else if (a.kind !== 'conflict' && a.comment && a.comment.trim()) {
            replies.add(norm(a.comment));
        }
    }
    const whole = new SpecDocument();
    whole.setContent('RENDITION/content', rendition);
    const lines = rendition.split('\n');
    const section = (line: number): string | null => {
        for (let i = Math.min(Math.max(line, 0), lines.length - 1); i >= 0; i--) {
            const m = HEADING.exec(lines[i]);
            if (m) { return m[1]; }
        }
        return null;
    };
    const out: RenditionReviewLoss[] = [];
    for (const a of new SpecReviewAnnotations(whole).list()) {
        if (a.kind === 'question') {
            const answer = norm(a.answer);
            if (answer && answers.get(a.id ?? '') !== answer) {
                out.push({ kind: 'answer', id: a.id, section: section(a.line), text: answer });
            }
            for (const i of a.answers) {
                const text = norm(i.answer);
                if (text && !individual.has(`${a.id} ${i.members.join(',')} ${text}`)) {
                    out.push({ kind: 'individualAnswer', id: a.id, section: section(a.line), text: `${i.members.join(', ')}: ${text}` });
                }
            }
        } else if (a.kind === 'comment') {
            if (!comments.has(norm(a.text))) { out.push({ kind: 'comment', id: a.id, section: section(a.line), text: norm(a.text) }); }
        } else if (a.kind !== 'conflict' && a.comment && a.comment.trim() && !replies.has(norm(a.comment))) {
            out.push({ kind: 'reply', id: null, section: section(a.line), text: norm(a.comment) });
        }
    }
    return out;
}

/** The losses writing the rendition at `renditionPath` would cause, given `record`; none when no rendition is there. */
export function renditionWriteLosses(renditionPath: string, record: SpecDocument): RenditionReviewLoss[] {
    if (!fs.existsSync(renditionPath)) { return []; }
    return renditionReviewLosses(fs.readFileSync(renditionPath, 'utf8'), record);
}

/** A loss as a refusal names it: kind, id and section. */
export const renditionLossLabel = (l: RenditionReviewLoss): string => [l.kind, l.id, l.section ? `in ${l.section}` : null].filter(Boolean).join(' ');
