/**
 * Who wrote a review annotation, as far as agents are concerned — pure.
 *
 * An agent signs what it writes into a reviewed document (comment blocks,
 * change comments, attribution tokens) as `agent_<role>`, the role it works in
 * (`agent` without one). The underscore form, not `agent:<role>`: the TomSpecs
 * runtime takes review member ids as `[a-z0-9_]+` only (attribution tokens,
 * answer authors), and one form everywhere keeps the MD Browser's filter by
 * author simple. A hand-written `agent:<role>` is still recognised as an
 * agent's.
 *
 * The review comment mark `{>> check here: <why> <<}` (SOM §11.9.3) flags what
 * especially needs the reviewer's eye, with the reason; the MD Browser draws it
 * with the eye badge. The older flag `___check here___` (bold italics, which
 * the canonical value Markdown refuses) is still drawn the same way.
 */

/** The text a check-here comment mark starts with. */
export const CHECK_HERE_MARKER = 'check here:';

/** The check-here comment mark for `why`: `{>> check here: <why> <<}` (a `<<}` inside the why is broken up). */
export function checkHereMark(why: string): string {
    const text = String(why ?? '').replace(/\s+/g, ' ').trim().replace(/<<\}/g, '<< }');
    return `{>> ${CHECK_HERE_MARKER}${text ? ` ${text}` : ''} <<}`;
}

/** The author id an agent working in `role` signs with: `agent_<role>`, the role lower-cased to `[a-z0-9_]`. */
export function agentAuthorId(role: string | undefined): string {
    const slug = String(role ?? '')
        .trim()
        .toLowerCase()
        .replace(/[^a-z0-9_]+/g, '_')
        .replace(/^_+|_+$/g, '');
    return slug ? `agent_${slug}` : 'agent';
}

/** A review member id as the TomSpecs runtime takes it: `[a-z0-9_]+` (attribution tokens, answer authors). */
export const REVIEW_MEMBER_ID_PATTERN = /^[a-z0-9_]+$/;

/**
 * The current user's member id in the review teams (`review.memberId`, the
 * Configuration editor's Team review): '' when unset or not a member id. A member of a
 * document's review team is named by it (SOM 1.7: `ReviewTeamMember.memberId`;
 * the owner is the member with `owner: true`, CC-91).
 */
export function reviewMemberId(config: { review?: { memberId?: unknown } } | null | undefined): string {
    const raw = typeof config?.review?.memberId === 'string' ? config.review.memberId.trim() : '';
    return REVIEW_MEMBER_ID_PATTERN.test(raw) ? raw : '';
}

/** Whether `author` is an agent's (`agent`, `agent_<role>` or `agent:<role>`). */
export function isAgentAuthor(author: string | undefined | null): boolean {
    return /^agent(?:[_:].+)?$/i.test(String(author ?? '').trim());
}
