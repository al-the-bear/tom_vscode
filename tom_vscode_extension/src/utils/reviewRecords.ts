/* eslint-disable @typescript-eslint/naming-convention -- the todo schema's YAML keys (snake_case) */
/**
 * A review's records and what a verdict does (collab_execution 07_cex10, part reviews § 4–8). Pure.
 *
 * - **The checklist** ({@link REVIEW_CHECKS}): completeness, correctness and quality, analysis, tests, documentation,
 *   scope, commits; each `passed`, `failed` or `n/a` with a reason.
 * - **Findings** are `blocking` or `advisory`, per repository, each with the change it requires; numbered
 *   `R<round>-<n>` in the review file. A finding is one line there (journalwriters): its text, its change and an
 *   earlier finding's text folded to one line ({@link oneLine}), and its parenthesis labelled part by part —
 *   `(blocking; repository \`tom_ai/vscode\`; check tests)` ({@link findingHead}) — so a repository path holding
 *   `, ` or named like a check is read as what it is.
 * - **The verdict rule** ({@link verdictProblem}): round 1 fails on any finding (the first rework takes the advice
 *   while the code is fresh); round 2 and later fail only on a blocking finding. A `passed` verdict that breaks it is
 *   refused. `inconclusive` (a check could not run) does not count as a round.
 * - **The state** of a unit ({@link ReviewState}, `_ai/quests/<quest>/reviews/<unit>/state.yaml`): the commits each
 *   repository had when the unit's work started (the base of the ranges on main), each round's verdict and findings,
 *   the round-limit decision. The review files `review-<round>.md` beside it are for reading.
 * - **Rework** ({@link planRework}): one rework todo per repository with findings, filed into the group ahead of the
 *   next review todo; a process step that stands in for the review gets the rework but no next review todo (its own
 *   step repeats).
 * - **The limit** ({@link REVIEW_ROUND_LIMIT}): after three failed rounds the decision **Another round**, **Stop the
 *   group** or **Accept as it is**; a deputy may answer it after the deputy delay with Another round (once) or Stop the
 *   group, never Accept as it is (DP-1503).
 */

import * as YAML from 'yaml';
import { todoIdPrefix } from './todoDestinationPicker';
import { groupStem } from './reviewSetting';

/** The checklist, in order. */
export const REVIEW_CHECKS = ['completeness', 'correctness', 'analysis', 'tests', 'documentation', 'scope', 'commits'] as const;
export type ReviewCheckId = typeof REVIEW_CHECKS[number];

/** What each check asks (the review file's table, the role text). */
export const REVIEW_CHECK_TEXT: Readonly<Record<ReviewCheckId, string>> = {
    completeness: 'every member\'s DONE WHEN holds, item by item',
    correctness: 'no bug, unhandled edge case or security issue; the coding guidelines kept; nothing that belongs to tom_build_base implemented downstream',
    analysis: 'the analysis of every affected package and the Problems pane are clean',
    tests: 'new and changed behaviour has tests; the affected packages\' tests pass; an issue fix has its test',
    documentation: 'user documentation, guidelines and API summaries state the change as the current state',
    scope: 'nothing outside the group\'s resources changed; no stray files; nothing left in ztmp/',
    commits: 'committed and pushed as the commit aspect in effect requires',
};

export type ReviewVerdict = 'passed' | 'failed' | 'inconclusive';
export const REVIEW_VERDICTS: readonly ReviewVerdict[] = ['passed', 'failed', 'inconclusive'];

export interface ReviewCheckResult {
    check: ReviewCheckId;
    result: 'passed' | 'failed' | 'n/a';
    note?: string;
}

export interface ReviewFinding {
    /** `R<round>-<n>`, given when the round is recorded. */
    id?: string;
    severity: 'blocking' | 'advisory';
    /** The repository it is in (repos.yaml path); unset: the workspace as a whole. */
    repository?: string;
    check?: ReviewCheckId;
    text: string;
    /** The change it requires. */
    change?: string;
}

/** One recorded round. */
export interface ReviewRound {
    round: number;
    verdict: ReviewVerdict;
    at: string;
    by?: string;
    file?: string;
    findings: ReviewFinding[];
    /** The rework todos the round filed. */
    rework?: string[];
}

/** A unit's review state. */
export interface ReviewState {
    /** When the unit's work started: per repository its commit then (the base of a range on main). */
    started?: { at: string; run?: string; process?: string; commit?: string; repositories: Record<string, string> };
    rounds: ReviewRound[];
    /** The round-limit decision while it is open, and how it was answered. */
    limit?: { at: string; reason: string; decided?: LimitChoice; by?: 'user' | 'deputy'; decidedAt?: string };
    /** Rounds allowed beyond the limit (Another round), and how many of them a deputy granted. */
    extraRounds?: number;
    deputyExtraRounds?: number;
}

export const REVIEW_ROUND_LIMIT = 3;

/** The state as read (anything unreadable: none). */
export function parseReviewState(text: string | undefined): ReviewState {
    if (!text) { return { rounds: [] }; }
    try {
        const raw = YAML.parse(text) as Partial<ReviewState> | null;
        return { ...(raw ?? {}), rounds: Array.isArray(raw?.rounds) ? raw!.rounds : [] } as ReviewState;
    } catch { return { rounds: [] }; }
}

export function reviewStateText(state: ReviewState): string {
    return YAML.stringify(state);
}

/** Why a verdict cannot be recorded as given; undefined when it can. */
export function verdictProblem(round: number, verdict: string, findings: readonly ReviewFinding[]): string | undefined {
    if (!(REVIEW_VERDICTS as readonly string[]).includes(verdict)) { return `verdict is one of ${REVIEW_VERDICTS.join(', ')}`; }
    if (!Number.isInteger(round) || round < 1) { return 'round is a whole number from 1'; }
    for (const f of findings) {
        if (f.severity !== 'blocking' && f.severity !== 'advisory') { return `a finding's severity is blocking or advisory: "${String(f.severity)}"`; }
        if (!f.text?.trim()) { return 'a finding needs its text'; }
    }
    if (verdict !== 'passed') { return undefined; }
    if (findings.some((f) => f.severity === 'blocking')) { return 'a round with a blocking finding fails: record it as failed'; }
    if (round === 1 && findings.length) { return 'round 1 fails on any finding (the first rework takes the advice while the code is fresh): record it as failed'; }
    return undefined;
}

/** The findings with their ids `R<round>-<n>`. */
export function numberFindings(round: number, findings: readonly ReviewFinding[]): ReviewFinding[] {
    return findings.map((f, i) => ({ ...f, id: `R${round}-${i + 1}` }));
}

/** The failed rounds (inconclusive ones do not count). */
export function failedRounds(state: ReviewState): number {
    return state.rounds.filter((r) => r.verdict === 'failed').length;
}

/** Whether a failed round reaches the limit (three failed rounds, plus the rounds granted beyond it). */
export function limitReached(state: ReviewState): boolean {
    return failedRounds(state) >= REVIEW_ROUND_LIMIT + (state.extraRounds ?? 0);
}

/** The last verdict that counts (passed or failed), or undefined. */
export function lastVerdict(state: ReviewState): ReviewVerdict | undefined {
    return [...state.rounds].reverse().find((r) => r.verdict !== 'inconclusive')?.verdict;
}

/** A change range as the review context reports it. */
export interface ReviewRange {
    repository: string;
    /** `branch` (the unit's branch from its base) or `main` (the followed branch since the unit started). */
    on: 'branch' | 'main';
    from: string;
    to: string;
    branch?: string;
    worktree?: string;
    paths?: string[];
    commits: Array<{ sha: string; subject: string; author?: string; other?: boolean }>;
}

/** `text` on one line: every line break, and the spaces around it, one space; a table cell's `|` escaped. */
export function oneLine(text: string | undefined, opts: { cell?: boolean } = {}): string {
    const folded = (text ?? '').replace(/\s*\r?\n\s*/g, ' ').trim();
    return opts.cell ? folded.replace(/\|/g, '\\|') : folded;
}

/** A repository path as code: in backticks, doubled when it holds one. */
function codeSpan(text: string): string {
    return text.includes('`') ? `\`\` ${text} \`\`` : `\`${text}\``;
}

/**
 * A finding's parenthesis: its severity, then each part with its label, `; ` between them —
 * `blocking; repository \`tom_ai/vscode\`; check tests`. Unambiguous whatever the repository path holds.
 */
export function findingHead(f: Pick<ReviewFinding, 'severity' | 'repository' | 'check'>): string {
    return [f.severity, ...(f.repository ? [`repository ${codeSpan(oneLine(f.repository))}`] : []), ...(f.check ? [`check ${f.check}`] : [])].join('; ');
}

/** The review file's text. */
export function reviewFileText(input: {
    unit: string; quest: string; round: number; verdict: ReviewVerdict; at: string; by?: string;
    ranges: readonly ReviewRange[]; checks: readonly ReviewCheckResult[]; findings: readonly ReviewFinding[];
    earlier: ReadonlyArray<{ id: string; text: string; status: 'fixed' | 'still open' }>;
}): string {
    const lines = [
        `# Review round ${input.round} of ${input.unit}`,
        '',
        `- **Quest:** ${input.quest}`,
        `- **Verdict:** ${input.verdict}`,
        `- **Recorded:** ${input.at}${input.by ? ` by ${input.by}` : ''}`,
        '',
        '## Ranges',
        '',
        ...(input.ranges.length
            ? input.ranges.map((r) => `- \`${r.repository}\` (${r.on}${r.branch ? ` ${r.branch}` : ''}): \`${r.from.slice(0, 10)}..${r.to.slice(0, 10)}\`, ${r.commits.length} commit${r.commits.length === 1 ? '' : 's'}${r.commits.some((c) => c.other) ? `, ${r.commits.filter((c) => c.other).length} by others` : ''}`)
            : ['- (none recorded)']),
        '',
        '## Checks',
        '',
        '| # | Check | Result | Note |',
        '| --- | --- | --- | --- |',
        ...REVIEW_CHECKS.map((c, i) => {
            const r = input.checks.find((x) => x.check === c);
            return `| ${i + 1} | ${c} | ${r?.result ?? '—'} | ${oneLine(r?.note, { cell: true })} |`;
        }),
        '',
        '## Findings',
        '',
        ...(input.findings.length
            ? input.findings.flatMap((f) => [`- **${f.id}** (${findingHead(f)}): ${oneLine(f.text)}`, ...(f.change ? [`  - Required change: ${oneLine(f.change)}`] : [])])
            : ['- none']),
        ...(input.earlier.length ? ['', '## Earlier findings', '', ...input.earlier.map((e) => `- **${e.id}** ${e.status}: ${oneLine(e.text)}`)] : []),
        '',
    ];
    return lines.join('\n');
}

/** The rework that a failed round files. */
export interface ReworkPlan {
    rework: Array<Record<string, unknown>>;
    /** The next review todo, unless a process step stands in for the review. */
    review?: Record<string, unknown>;
    comprisedOf: string[];
}

/** A member as the rework plan reads it. */
export interface PlanMember {
    id: string;
    tags?: readonly string[];
}

/**
 * The rework of a failed round: one rework todo per repository with findings (round 1: every finding; later rounds:
 * the blocking ones), each holding that repository's findings with their required changes verbatim and the review
 * file, with the group's role and its resources limited to that repository; then, unless `standIn`, the next review
 * todo. All numbered after the group's last member and placed before a merge todo.
 */
export function planRework(input: {
    group: { id: string; title?: string; role?: string };
    members: readonly PlanMember[];
    round: number;
    findings: readonly ReviewFinding[];
    reviewFile: string;
    dateCode: string;
    taken?: (id: string) => boolean;
    isMerge?: (m: PlanMember) => boolean;
    nextReview?: (members: readonly PlanMember[]) => Record<string, unknown> | undefined;
    resourcesOf?: (repository: string) => string[] | undefined;
}): ReworkPlan {
    const counted = input.round === 1 ? input.findings : input.findings.filter((f) => f.severity === 'blocking');
    const byRepo = new Map<string, ReviewFinding[]>();
    for (const f of counted) {
        const key = f.repository ?? '';
        byRepo.set(key, [...(byRepo.get(key) ?? []), f]);
    }
    const prefix = input.members.map((m) => todoIdPrefix(m.id)).find((p) => p) ?? todoIdPrefix(input.group.id) ?? '';
    const numbers = input.members.map((m) => (prefix && todoIdPrefix(m.id) === prefix ? Number(/^[0-9]*[^0-9]*([0-9]+)/.exec(m.id)?.[1]) : NaN)).filter((n) => Number.isFinite(n));
    let n = (numbers.length ? Math.max(...numbers) : 0) + 1;
    const base = prefix || `${input.group.id.split('_')[0]}_`;
    const next = (tail: string): string => {
        let id = `${base}${n}_${input.dateCode}-${tail}`;
        while (input.taken?.(id)) { n++; id = `${base}${n}_${input.dateCode}-${tail}`; }
        n++;
        return id;
    };
    const rework: Array<Record<string, unknown>> = [];
    for (const [repository, findings] of byRepo) {
        const stem = repository ? repository.split('/').filter(Boolean).pop()!.replace(/[^A-Za-z0-9_-]/g, '-') : 'workspace';
        const resources = repository ? input.resourcesOf?.(repository) : undefined;
        rework.push({
            id: next(`rework${input.round}-${stem}`),
            title: `Rework after review round ${input.round} of ${input.group.id}${repository ? ` in ${repository}` : ''}`,
            status: 'not-started',
            priority: 'high',
            rework_round: input.round,
            tags: ['rework'],
            ...(input.group.role ? { role: input.group.role } : {}),
            ...(resources?.length ? { resources } : {}),
            description: [
                `Fix the findings of review round ${input.round} of the group ${input.group.id}${repository ? ` in the repository ${repository}` : ''}; the review file is ${input.reviewFile}.`,
                '',
                ...findings.flatMap((f) => [`- **${f.id ?? ''}** (${f.severity}): ${f.text}`, ...(f.change ? [`  - Required change: ${f.change}`] : [])]),
                '',
                'DONE WHEN every finding above is fixed as its required change says, the checks pass and the change is committed as the commit aspect says.',
            ].join('\n'),
        });
    }
    const members = [...input.members];
    const merge = members.findIndex((m) => input.isMerge?.(m));
    const head = merge >= 0 ? members.slice(0, merge) : members;
    const tail = merge >= 0 ? members.slice(merge) : [];
    const withRework = [...head, ...rework.map((r) => ({ id: String(r.id) }))];
    const review = input.nextReview?.(withRework);
    if (review) { review.id = next(`review${input.round + 1}-${groupStem(input.group.id)}`); }
    return { rework, ...(review ? { review } : {}), comprisedOf: [...withRework.map((m) => m.id), ...(review ? [String(review.id)] : []), ...tail.map((m) => m.id)] };
}

/** The round-limit decision's choices. */
export const LIMIT_CHOICES = ['Another round', 'Stop the group', 'Accept as it is'] as const;
export type LimitChoice = typeof LIMIT_CHOICES[number];

/** The decision entry filed on the group when the limit is reached (or a round is inconclusive). */
export function limitDecision(groupId: string, reason: string): { summary: string; decision_needed: string } {
    return {
        summary: `Review of ${groupId}: ${reason}`,
        decision_needed: `${reason} (a) Another round: the open findings go to one more rework and review; (b) Stop the group: it is set failed and its release master is told; (c) Accept as it is: the open findings become follow-up todos outside the group and the group goes on. Apply the answer with tomAi_resolveReviewLimit {groupId: "${groupId}"}.`,
    };
}

/** Why `choice` cannot be applied by `by`; undefined when it can. A deputy waits the delay, never accepts, and grants one more round once. */
export function limitChoiceRefusal(choice: string, by: 'user' | 'deputy', state: ReviewState, now: Date, deputyDelayMinutes: number): string | undefined {
    if (!(LIMIT_CHOICES as readonly string[]).includes(choice)) { return `choice is one of ${LIMIT_CHOICES.join(', ')}`; }
    if (!state.limit || state.limit.decided) { return 'there is no open review-limit decision'; }
    if (by === 'user') { return undefined; }
    if (choice === 'Accept as it is') { return 'a deputy never accepts a review as it is: only the user does (DP-1503)'; }
    if (!Number.isFinite(deputyDelayMinutes)) { return 'the deputy setting is "wait for me": only the user decides'; }
    const due = Date.parse(state.limit.at) + deputyDelayMinutes * 60_000;
    if (now.getTime() < due) { return `the user decides first: a deputy may answer from ${new Date(due).toISOString()}`; }
    if (choice === 'Another round' && (state.deputyExtraRounds ?? 0) >= 1) { return 'a deputy grants another round once: Stop the group, or wait for the user'; }
    return undefined;
}

/** The findings still open after the last failed round (the ones a rework was filed for, not fixed by a later pass). */
export function openFindings(state: ReviewState): ReviewFinding[] {
    const last = [...state.rounds].reverse().find((r) => r.verdict === 'failed');
    if (!last) { return []; }
    return last.round === 1 ? last.findings : last.findings.filter((f) => f.severity === 'blocking');
}

/** The follow-up todo of findings left open (Accept as it is) or advisory findings of a passed later round. */
export function followUpTodo(input: { groupId: string; findings: readonly ReviewFinding[]; reviewFile?: string; dateCode: string; kind: 'accepted' | 'advisory' }): Record<string, unknown> {
    return {
        id: `fu_${input.dateCode}-review-${groupStem(input.groupId)}`,
        title: input.kind === 'accepted' ? `Findings accepted as they are in ${input.groupId}` : `Advisory findings of the review of ${input.groupId}`,
        status: 'not-started',
        priority: input.kind === 'accepted' ? 'medium' : 'low',
        tags: ['review-follow-up'],
        description: [
            input.kind === 'accepted'
                ? `The review of ${input.groupId} was accepted as it is after its round limit; these findings were left open${input.reviewFile ? ` (${input.reviewFile})` : ''}:`
                : `The review of ${input.groupId} passed; its advisory findings${input.reviewFile ? ` (${input.reviewFile})` : ''}:`,
            '',
            ...input.findings.flatMap((f) => [`- **${f.id ?? ''}** (${findingHead({ severity: f.severity, ...(f.repository ? { repository: f.repository } : {}) })}): ${oneLine(f.text)}`, ...(f.change ? [`  - Suggested change: ${oneLine(f.change)}`] : [])]),
            '',
            'DONE WHEN each finding is fixed or recorded as not worth fixing.',
        ].join('\n'),
    };
}

/** The round-limit event's text. */
export function limitEventText(groupId: string, quest: string, reason: string, deputyDelayMinutes: number): string {
    return [
        `**Review limit** — the group ${groupId} of quest ${quest}: ${reason}`,
        '',
        `The user decides (the group's decision: Another round, Stop the group, Accept as it is). If the user has not answered within ${deputyDelayMinutes} minutes, you may answer as the deputy with \`tomAi_resolveReviewLimit {groupId: "${groupId}", choice, reason}\`: **Another round** (once) or **Stop the group** — never Accept as it is.`,
    ].join('\n');
}
