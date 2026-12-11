/* eslint-disable @typescript-eslint/naming-convention -- the todo schema's YAML keys (snake_case) */
/**
 * The review tools and what a verdict does (collab_execution 07_cex10; the records: utils/reviewRecords.ts; the setting
 * and the review todo: utils/reviewSetting.ts, services/reviewTodos.ts).
 *
 * - {@link recordReviewStart}: when a unit's work starts (the GROUP walk, a process loop, a single todo's item), the
 *   commit each of its repositories has then — the base of a review range on main.
 * - {@link getReviewContext} (`tomAi_getReviewContext`): the members, the ranges (on a branch from its base to its
 *   head, on main from the recorded start to the head, limited to the unit's paths), others' commits in them, the
 *   earlier rounds, how the unit ran, the resolved review setting and an open review todo.
 * - {@link recordReview} (`tomAi_recordReview`): the review file, the round's review todo completed, a failed round's
 *   rework (one todo per repository) and next review todo, the round limit, the log. A second verdict for a round is
 *   refused. A process step that stands in for the review records too, without a review todo: its rework is filed,
 *   its own step repeats (DP-1502).
 * - {@link resolveReviewLimit} (`tomAi_resolveReviewLimit`): the round-limit decision applied — the user's answer
 *   written on the group, else a deputy's choice under DP-1503.
 * - {@link mergeReviewCheck}: the merge's predicate (services/branches.ts `setMergeReviewCheck`).
 */

import {
    REVIEW_CHECKS, followUpTodo, lastVerdict, limitChoiceRefusal, limitDecision, limitEventTarget, limitEventText, limitReached, numberFindings,
    openFindings, planRework, reviewFileText, verdictProblem,
    type LimitChoice, type ReviewCheckResult, type ReviewFinding, type ReviewRange, type ReviewRound, type ReviewState, type ReviewVerdict,
} from '../utils/reviewRecords';
import { isReviewTodo, planReviewTodo, reviewLine, type ResolvedReview, type ReviewTodoRecord } from '../utils/reviewSetting';
import { ensureReviewTodo, resolveReviewFor, type FoundTodo, type ReviewPorts } from './reviewTodos';

/** A commit as the ranges list it. */
export interface RangeCommit { sha: string; subject: string; author?: string }

export interface ReviewToolPorts extends ReviewPorts {
    /** Write fields of a todo (status, notes, decisions); `undefined` values are left as they are. */
    update(quest: string, id: string, fields: Record<string, unknown>): void;
    readState(quest: string, unit: string): ReviewState;
    writeState(quest: string, unit: string, state: ReviewState): void;
    /** Write `name` into the unit's review folder; answers its path (workspace-relative). */
    writeFile(quest: string, unit: string, name: string, text: string): string;
    /** The repositories a unit works in (repos.yaml paths) with the paths inside each it names. */
    repositories(quest: string, id: string): Promise<Array<{ repository: string; paths: string[] }>>;
    /** The commit a repository's followed branch has now. */
    head(repository: string): Promise<string | undefined>;
    /** The commits `from..to` of a repository, newest first, limited to `paths` when given. */
    commits(repository: string, from: string, to: string, paths?: readonly string[]): Promise<RangeCommit[]>;
    /** The branches the unit works on (its own, or its release's). */
    branches(quest: string, id: string): Array<{ repository: string; branch: string; worktree: string; baseSha: string }>;
    /** The unit's resources by repository (a rework todo's `resources`: its repository's only). */
    resourcesByRepository?(quest: string, id: string): Promise<Record<string, string[]>>;
    /** How the run runs now: its process and the commit aspect in effect. */
    howRan?(run: string): { process?: string; commit?: string };
    sendEvent(quest: string, run: string, role: string, text: string): void;
    /** Record a verdict in the branch registry's log for the unit's branches (the review state a merge checks). */
    branchLog?(quest: string, id: string, run: string, detail: string): void;
    notify(text: string): void;
    log(line: string): void;
    now(): Date;
    /** The deputy's delay before it may answer the limit decision (the deputy setting's minutes). */
    deputyDelayMinutes(quest: string, run: string): number;
    /** Queue items after a single todo's item (its rework and next review). */
    queueAfter?(quest: string, run: string, items: Array<{ text: string; role?: string; review?: boolean }>): void;
    /** The release (`product`, `version`) a todo belongs to, from its release todo's `release` key. */
    releaseKeyOf?(quest: string, id: string): { product: string; version: string } | undefined;
    releaseRun?(product: string, version: string): string;
}

/** A unit: a group or a single todo, found. */
interface Unit { found: FoundTodo; isGroup: boolean; members: FoundTodo[] }

function unitOf(ports: ReviewToolPorts, quest: string, ref: string): Unit | undefined {
    const found = ports.find(quest, ref);
    if (!found) { return undefined; }
    const ids = found.record.comprised_of ?? [];
    const isGroup = found.record.status === 'group' || ids.length > 0;
    const members = ids.map((m) => ports.find(found.quest, m)).filter((m): m is FoundTodo => !!m);
    return { found, isGroup, members };
}

const OPEN = (status: unknown): boolean => status !== 'completed' && status !== 'cancelled' && status !== 'failed';

/** The live start recorder (tools/review-tools.ts installs it at activation; services cannot reach the resource lookup). */
let startRecorder: ((quest: string, ref: string, run: string) => void) | undefined;

/** Install (or remove) the start recorder. */
export function setReviewStartRecorder(fn: ((quest: string, ref: string, run: string) => void) | undefined): void { startRecorder = fn; }

/** A unit's work starts with its review on: record its base commits (a no-op before activation installed the recorder). */
export function noteReviewStart(quest: string, ref: string, run: string): void {
    try { startRecorder?.(quest, ref, run); } catch { /* the work goes on without the base */ }
}

/** Record when a unit's work starts: per repository its commit (once; a later start keeps the first). */
export async function recordReviewStart(ports: ReviewToolPorts, quest: string, ref: string, run: string): Promise<boolean> {
    const unit = unitOf(ports, quest, ref);
    if (!unit) { return false; }
    const state = ports.readState(unit.found.quest, unit.found.record.id);
    if (state.started) { return false; }
    const repositories: Record<string, string> = {};
    for (const r of await ports.repositories(unit.found.quest, unit.found.record.id)) {
        const head = await ports.head(r.repository);
        if (head) { repositories[r.repository] = head; }
    }
    const how = ports.howRan?.(run) ?? {};
    ports.writeState(unit.found.quest, unit.found.record.id, { ...state, started: { at: ports.now().toISOString(), run, ...how, repositories } });
    return true;
}

/** What `tomAi_getReviewContext` answers. */
export interface ReviewContext {
    unit: { quest: string; id: string; title?: string; kind: 'group' | 'todo' };
    members: Array<{ id: string; title?: string; description?: string; status?: string; completion?: string; review?: boolean }>;
    ranges: ReviewRange[];
    earlierRounds: Array<{ round: number; verdict: ReviewVerdict; at: string; file?: string; findings: ReviewFinding[] }>;
    howRan: { run?: string; process?: string; commit?: string; startedAt?: string };
    setting: ResolvedReview & { line: string };
    openReviewTodo?: string;
    /** Who reviews the unit: its built-in review todo, else a process step that stands in. */
    reviewedBy: 'review-todo' | 'process-step';
    nextRound: number;
}

/** The review context of a group or a single todo. */
export async function getReviewContext(ports: ReviewToolPorts, input: { quest: string; ref: string; run: string }): Promise<ReviewContext | { error: string }> {
    const unit = unitOf(ports, input.quest, input.ref);
    if (!unit) { return { error: `No todo or group "${input.ref}" in quest ${input.quest}.` }; }
    const { found } = unit;
    const state = ports.readState(found.quest, found.record.id);
    const memberIds = new Set([found.record.id, ...unit.members.map((m) => m.record.id)]);
    const listed = unit.isGroup ? unit.members : [found];
    const members = listed.map((m) => {
        const r = m.record as ReviewTodoRecord & { description?: string; last_answer?: string; notes?: string };
        return {
            id: r.id, ...(r.title ? { title: r.title } : {}), ...(r.description ? { description: r.description } : {}), ...(r.status ? { status: r.status } : {}),
            ...(r.last_answer ? { completion: r.last_answer } : {}), ...(isReviewTodo(r) ? { review: true } : {}),
        };
    });
    const ranges: ReviewRange[] = [];
    const branches = ports.branches(found.quest, found.record.id);
    const repositories = await ports.repositories(found.quest, found.record.id);
    const isOther = (c: RangeCommit): boolean => ![...memberIds].some((id) => c.subject.includes(id));
    for (const b of branches) {
        const to = await ports.head(b.worktree) ?? 'HEAD';
        const commits = await ports.commits(b.worktree, b.baseSha, to);
        ranges.push({ repository: b.repository, on: 'branch', from: b.baseSha, to, branch: b.branch, worktree: b.worktree, commits: commits.map((c) => ({ ...c, other: isOther(c) })) });
    }
    for (const r of repositories) {
        if (branches.some((b) => b.repository === r.repository)) { continue; }
        const from = state.started?.repositories[r.repository];
        const to = await ports.head(r.repository);
        if (!from || !to) { continue; }
        const commits = await ports.commits(r.repository, from, to, r.paths);
        ranges.push({ repository: r.repository, on: 'main', from, to, ...(r.paths.length ? { paths: r.paths } : {}), commits: commits.map((c) => ({ ...c, other: isOther(c) })) });
    }
    const setting = resolveReviewFor(ports, input.quest, input.ref, input.run);
    const open = unit.members.find((m) => isReviewTodo(m.record) && OPEN(m.record.status));
    const recorded = Math.max(0, ...state.rounds.map((r) => r.round));
    return {
        unit: { quest: found.quest, id: found.record.id, ...(found.record.title ? { title: found.record.title } : {}), kind: unit.isGroup ? 'group' : 'todo' },
        members,
        ranges,
        earlierRounds: state.rounds.map((r) => ({ round: r.round, verdict: r.verdict, at: r.at, ...(r.file ? { file: r.file } : {}), findings: r.findings })),
        howRan: { ...(state.started?.run ? { run: state.started.run } : {}), ...(state.started?.process ? { process: state.started.process } : {}), ...(state.started?.commit ? { commit: state.started.commit } : {}), ...(state.started?.at ? { startedAt: state.started.at } : {}) },
        setting: { ...setting, line: reviewLine(setting) },
        ...(open ? { openReviewTodo: open.record.id } : {}),
        reviewedBy: open ? 'review-todo' : 'process-step',
        nextRound: open && typeof open.record.review_round === 'number' ? open.record.review_round : recorded + 1,
    };
}

/** What `tomAi_recordReview` takes. */
export interface RecordReviewInput {
    quest: string;
    ref: string;
    run: string;
    round: number;
    verdict: string;
    checks?: ReviewCheckResult[];
    findings?: ReviewFinding[];
    by?: string;
}

/** What it did. */
export interface RecordReviewResult {
    ok: true;
    unit: string;
    round: number;
    verdict: ReviewVerdict;
    file: string;
    completed?: string;
    rework?: string[];
    nextReview?: string;
    limit?: string;
    followUp?: string;
    queued?: number;
}

/** Record a round's verdict. */
export async function recordReview(ports: ReviewToolPorts, input: RecordReviewInput): Promise<RecordReviewResult | { ok: false; code: string; error: string }> {
    const refuse = (code: string, error: string) => ({ ok: false as const, code, error });
    const unit = unitOf(ports, input.quest, input.ref);
    if (!unit) { return refuse('unknownUnit', `No todo or group "${input.ref}" in quest ${input.quest}.`); }
    const findingsIn = input.findings ?? [];
    const problem = verdictProblem(input.round, input.verdict, findingsIn);
    if (problem) { return refuse('invalidVerdict', problem); }
    for (const c of input.checks ?? []) {
        if (!(REVIEW_CHECKS as readonly string[]).includes(c.check)) { return refuse('invalidVerdict', `no check "${String(c.check)}" (checks: ${REVIEW_CHECKS.join(', ')})`); }
    }
    const { found } = unit;
    const unitQuest = found.quest;
    const unitId = found.record.id;
    const state = ports.readState(unitQuest, unitId);
    if (state.rounds.some((r) => r.round === input.round)) { return refuse('roundRecorded', `Round ${input.round} of ${unitId} has its verdict already; a second one is refused.`); }
    const verdict = input.verdict as ReviewVerdict;
    const findings = numberFindings(input.round, findingsIn);
    const at = ports.now().toISOString();
    const context = await getReviewContext(ports, { quest: input.quest, ref: input.ref, run: input.run });
    const ranges = 'error' in context ? [] : context.ranges;
    const earlier = state.rounds.flatMap((r) => r.findings.map((f) => ({ id: f.id ?? '', text: f.text, status: (findings.some((g) => g.text === f.text) ? 'still open' : 'fixed') as 'fixed' | 'still open' })));
    const file = ports.writeFile(unitQuest, unitId, `review-${input.round}.md`, reviewFileText({ unit: unitId, quest: unitQuest, round: input.round, verdict, at, ...(input.by ? { by: input.by } : {}), ranges, checks: input.checks ?? [], findings, earlier }));
    const result: RecordReviewResult = { ok: true, unit: `${unitQuest}/${unitId}`, round: input.round, verdict, file };
    // The round's review todo is done with its verdict (a process step that stands in has none).
    const reviewTodo = unit.members.find((m) => m.record.review_round === input.round && OPEN(m.record.status));
    if (reviewTodo) {
        ports.update(reviewTodo.quest, reviewTodo.record.id, { status: 'completed' });
        result.completed = reviewTodo.record.id;
    }
    const round: ReviewRound = { round: input.round, verdict, at, ...(input.by ? { by: input.by } : {}), file, findings };
    const next: ReviewState = { ...state, rounds: [...state.rounds, round] };
    if (verdict === 'passed') {
        const advisory = input.round >= 2 ? findings.filter((f) => f.severity === 'advisory') : [];
        if (advisory.length) {
            const todo = followUpTodo({ groupId: unitId, findings: advisory, reviewFile: file, dateCode: ports.dateCode(), kind: 'advisory' });
            ports.create(unitQuest, todo, unitId);
            result.followUp = String(todo.id);
        }
    } else if (verdict === 'inconclusive') {
        // The round does not count; the user is asked at once, as at the limit.
        next.limit = { at, reason: `round ${input.round} was inconclusive (a check could not be run)` };
        result.limit = next.limit.reason;
    } else if (limitReached(next)) {
        next.limit = { at, reason: `${next.rounds.filter((r) => r.verdict === 'failed').length} review rounds failed` };
        result.limit = next.limit.reason;
    } else if (unit.isGroup) {
        const resourcesByRepository = (await ports.resourcesByRepository?.(unitQuest, unitId)) ?? {};
        const members = unit.members.map((m) => ({ id: (found.record.comprised_of ?? [])[unit.members.indexOf(m)] ?? m.record.id, tags: m.record.tags }));
        const plan = planRework({
            group: { id: unitId, ...(found.record.title ? { title: found.record.title } : {}), ...((role) => (typeof role === 'string' ? { role } : {}))((found.record as unknown as { role?: unknown }).role) },
            members, round: input.round, findings, reviewFile: file, dateCode: ports.dateCode(),
            taken: (id) => !!ports.find(unitQuest, id),
            isMerge: (m) => Array.isArray(m.tags) && m.tags.includes('merge'),
            resourcesOf: (repository) => resourcesByRepository[repository],
            // A process step standing in for the review repeats itself: no next review todo then.
            nextReview: reviewTodo ? (withRework) => {
                const plan2 = planReviewTodo(found.record, withRework.map((m) => ({ id: m.id })), {
                    quest: unitQuest, groupQuest: unitQuest, setting: { review: true, source: 'group' }, dateCode: ports.dateCode(),
                });
                return plan2.action === 'add' ? { ...plan2.todo, review_round: input.round + 1, title: String(plan2.todo.title).replace(/round \d+/, `round ${input.round + 1}`) } : undefined;
            } : undefined,
        });
        const near = (found.record.comprised_of ?? []).at(-1) ?? unitId;
        for (const t of plan.rework) { ports.create(unitQuest, t, near.includes('/') ? unitId : near); }
        if (plan.review) { ports.create(unitQuest, plan.review, near.includes('/') ? unitId : near); }
        ports.setMembers(unitQuest, unitId, plan.comprisedOf);
        round.rework = plan.rework.map((t) => String(t.id));
        result.rework = round.rework;
        if (plan.review) { result.nextReview = String(plan.review.id); }
    } else {
        // A single todo outside a group: its rework and the next review are queued as items after it.
        const items = findings.filter((f) => input.round === 1 || f.severity === 'blocking').map((f) => ({ text: `**Rework** — ${unitId}, finding ${f.id} of review round ${input.round} (${file}): ${f.text}${f.change ? `\n\nRequired change: ${f.change}` : ''}` }));
        items.push({ text: `**Review** — the todo ${unitId}, round ${input.round + 1}: check that the findings of round ${input.round} (${file}) are fixed; record the verdict with \`tomAi_recordReview {todoId: "${unitId}", round: ${input.round + 1}, verdict, checks, findings}\`.`, review: true } as never);
        ports.queueAfter?.(unitQuest, input.run, items);
        result.queued = items.length;
    }
    ports.writeState(unitQuest, unitId, next);
    if (next.limit && !state.limit?.at) { raiseLimit(ports, unitQuest, unitId, input.run, next.limit.reason); }
    ports.branchLog?.(unitQuest, unitId, input.run, `review round ${input.round} ${verdict}`);
    ports.log(`review: ${unitQuest}/${unitId} round ${input.round} ${verdict}${result.rework?.length ? `, rework ${result.rework.join(', ')}` : ''}${result.limit ? `, ${result.limit}` : ''}`);
    ports.notify(`Review round ${input.round} of ${unitId}: ${verdict}${result.limit ? ` — ${result.limit}: a decision is needed` : ''}.`);
    return result;
}

/** File the limit decision on the group and send the event item to the release master (else the quest master). */
function raiseLimit(ports: ReviewToolPorts, quest: string, unitId: string, run: string, reason: string): void {
    ports.update(quest, unitId, { status: 'decision-needed', decisions: [limitDecision(unitId, reason)] });
    const release = ports.releaseKeyOf?.(quest, unitId);
    const target = limitEventTarget(quest, release, ports.releaseRun ?? ((p, v) => `rel-${p}-${v.replace(/\./g, '_')}`));
    ports.sendEvent(target.quest, target.run, target.role, limitEventText(unitId, quest, reason, ports.deputyDelayMinutes(quest, run)));
}

/** What `tomAi_resolveReviewLimit` takes: the group, and a deputy's choice (the user's is read from the group's decision). */
export interface ResolveLimitInput { quest: string; ref: string; run: string; choice?: string; reason?: string }

const USER_ANSWER = /^\s*\(?([abc])\)?|another round|stop the group|accept as it is/i;

/** The user's answer written into the group's decision, as a choice. */
function userChoiceOf(decisions: unknown): LimitChoice | undefined {
    const list = Array.isArray(decisions) ? decisions as Array<{ summary?: string; decision?: unknown }> : [];
    const d = list.find((x) => typeof x.summary === 'string' && x.summary.startsWith('Review of '));
    const text = typeof d?.decision === 'string' ? d.decision : '';
    const m = USER_ANSWER.exec(text);
    if (!m) { return undefined; }
    const word = (m[1] ?? m[0]).toLowerCase();
    return word === 'a' || word.startsWith('another') ? 'Another round' : word === 'b' || word.startsWith('stop') ? 'Stop the group' : 'Accept as it is';
}

/** Apply the round-limit decision. */
export function resolveReviewLimit(ports: ReviewToolPorts, input: ResolveLimitInput): { ok: true; choice: LimitChoice; by: 'user' | 'deputy'; filed?: string[] } | { ok: false; code: string; error: string } {
    const unit = unitOf(ports, input.quest, input.ref);
    if (!unit) { return { ok: false, code: 'unknownUnit', error: `No group "${input.ref}" in quest ${input.quest}.` }; }
    const { found } = unit;
    const state = ports.readState(found.quest, found.record.id);
    const userChoice = userChoiceOf((found.record as { decisions?: unknown }).decisions);
    const by: 'user' | 'deputy' = userChoice ? 'user' : 'deputy';
    const choice = userChoice ?? input.choice;
    if (!choice) { return { ok: false, code: 'noChoice', error: 'The user has not answered the decision yet: a deputy names its choice (Another round or Stop the group) and a reason.' }; }
    if (by === 'deputy' && !input.reason?.trim()) { return { ok: false, code: 'noReason', error: 'A deputy gives its reason.' }; }
    const refusal = limitChoiceRefusal(choice, by, state, ports.now(), ports.deputyDelayMinutes(found.quest, input.run));
    if (refusal) { return { ok: false, code: 'refused', error: refusal }; }
    const decided = choice as LimitChoice;
    const next: ReviewState = { ...state, limit: { ...state.limit!, decided, by, decidedAt: ports.now().toISOString() } };
    const filed: string[] = [];
    if (decided === 'Another round') {
        next.extraRounds = (state.extraRounds ?? 0) + 1;
        if (by === 'deputy') { next.deputyExtraRounds = (state.deputyExtraRounds ?? 0) + 1; }
        ports.update(found.quest, found.record.id, { status: 'group', decisions: [] });
        ports.writeState(found.quest, found.record.id, next);
        // The open findings go to one more rework and a review: as a failed round would.
        const open = openFindings(state);
        const plan = planRework({
            group: { id: found.record.id }, members: unit.members.map((m, i) => ({ id: (found.record.comprised_of ?? [])[i] ?? m.record.id, tags: m.record.tags })),
            round: Math.max(0, ...state.rounds.map((r) => r.round)), findings: open, reviewFile: state.rounds.at(-1)?.file ?? '', dateCode: ports.dateCode(),
            taken: (id) => !!ports.find(found.quest, id), isMerge: (m) => Array.isArray(m.tags) && m.tags.includes('merge'),
        });
        for (const t of plan.rework) { ports.create(found.quest, t, found.record.id); filed.push(String(t.id)); }
        ports.setMembers(found.quest, found.record.id, plan.comprisedOf);
        const review = ensureReviewTodo(ports, found.quest, found.record.id, input.run);
        if (review.action === 'add') { filed.push(String(review.todo.id)); }
    } else if (decided === 'Stop the group') {
        ports.writeState(found.quest, found.record.id, next);
        ports.update(found.quest, found.record.id, { status: 'failed', decisions: [] });
    } else {
        ports.writeState(found.quest, found.record.id, next);
        const open = openFindings(state);
        if (open.length) {
            const todo = followUpTodo({ groupId: found.record.id, findings: open, reviewFile: state.rounds.at(-1)?.file, dateCode: ports.dateCode(), kind: 'accepted' });
            ports.create(found.quest, todo, found.record.id);
            filed.push(String(todo.id));
        }
        ports.update(found.quest, found.record.id, { status: 'group', decisions: [] });
    }
    ports.log(`review: ${found.quest}/${found.record.id} limit decided by the ${by}: ${decided}${input.reason ? ` (${input.reason})` : ''}`);
    ports.notify(`Review of ${found.record.id}: ${decided}, decided by ${by === 'user' ? 'you' : 'a deputy'}.`);
    return { ok: true, choice: decided, by, ...(filed.length ? { filed } : {}) };
}

/**
 * The merge's review check for the units a branch carries (`units`): each whose review is on must have passed its
 * last counted round. A unit whose review is off passes, the reason naming *review off* and its level.
 */
export function mergeReviewCheck(ports: ReviewToolPorts, units: ReadonlyArray<{ quest: string; id: string }>, run: string): { passed: boolean; reason?: string } {
    const off: string[] = [];
    for (const u of units) {
        const setting = resolveReviewFor(ports, u.quest, u.id, run);
        if (!setting.review) { off.push(`${u.id}: ${reviewLine(setting)}`); continue; }
        const last = lastVerdict(ports.readState(u.quest, u.id));
        if (last !== 'passed') { return { passed: false, reason: `the review of ${u.id} has ${last ? `not passed (its last round ${last})` : 'no verdict yet'}` }; }
    }
    return off.length && off.length === units.length ? { passed: true, reason: `review off (${off.join('; ')})` } : { passed: true };
}
