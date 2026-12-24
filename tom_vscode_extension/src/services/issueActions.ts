/* eslint-disable @typescript-eslint/naming-convention -- the todo schema's YAML keys (snake_case) */
/**
 * The issue buttons and the issue's mechanical path (collab_execution 11_cex2; the design
 * `_ai/quests/build_tom/issues_in_quests.md` § 7, § 9; the idea release_cycles, part *part-intake*): every change of an
 * issue item goes through issuekit, the candidate through the candidates write path (services/releaseCandidates.ts).
 *
 * - **INCOMING:** {@link acceptReport} — `issuekit :accept` creates the issue item in the owning product's issue file
 *   and marks the report (`tom-issue:<id>`, its body line, *Accepted as …*); then the candidate is filed in the
 *   product's candidates group ({@link fileIssueCandidate}) and recorded on the item (`issuekit :link --candidate`).
 *   A repository holding several products' projects asks which product owns it. {@link rejectReport} —
 *   `issuekit :reject --reason`. {@link analyseReport} — the quest's issue-evaluation process (category
 *   `issue-acceptance`, input `issue`) queued into the quest's `planning` run on an evaluation todo, the run parameter
 *   `issue-input` = `report`; {@link forwardReport} — `issuekit :forward` to the quest it belongs in.
 * - **ACCEPTED:** {@link issueMoves} / {@link moveIssue} — the issue flow's transitions the user may make, each its
 *   issuekit command; {@link newIssue} — `issuekit :new` and its candidate; {@link startEmergencyRelease} — accepts
 *   when needed, starts an emergency release of the owning product with the candidate in its change set (yours alone:
 *   refused for any other actor); {@link callOffEmergency} — the candidate back to the candidates group;
 *   {@link openInReleasePlanning} — the candidate in RELEASE PLANNING; {@link analyseIssue} — the issue-evaluation
 *   process queued on the issue item itself, `issue-input` = `item`; {@link reviseIssueCandidate} — an issue item's
 *   candidate revised (category, root cause, product), filed when missing, or withdrawn (a duplicate).
 * - **VERIFICATION:** {@link verifyIssue} — `issuekit :verify`; when issuekit cannot link the issue's tests (a language
 *   it does not scan), it says so and the user confirms from their own check (`:status <id> verifying --by user`).
 * - **The closing steps** ({@link closingSteps}), in the release run, per change item that came from an issue, once the
 *   release's delivery record says it is delivered: `issuekit :verify`; your confirmation of the fix (human-only); for
 *   an internal issue `:resolve` and `:close`; for a report from outside `:resolve`, the fix commented on the report,
 *   the label `awaiting-confirmation` and the reporter's **confirmation todo**. The issue stays `resolved` while the
 *   reporter is asked: the mirror closes the report when the issue closes (§ 7.3), so the report stays open for the
 *   reporter's answer.
 * - **The reporter's answer** ({@link recordConfirmation}): Confirmed closes the issue (and so the report); Not fixed
 *   reopens it, takes the label off and files a new candidate referencing the change item (root cause F2); a silent
 *   reporter's report is closed as fixed once the confirmation todo's `due` date (14 days) has passed —
 *   {@link onConfirmationDue}, called by the todo reminders when that date rings. The closed issue can be reopened.
 * - **A regression** ({@link fileRegressionCandidate}): an issue reopened after a change item took it gets a new
 *   candidate referencing that change item.
 *
 * Every operation answers `{ok: true, ...}` or `{ok: false, code, error}`. vscode-free: everything goes through
 * {@link IssueActionPorts}; the live ports are tools/issueActionsLive.ts.
 */

import {
    CANDIDATE_FLOW, addRequestText, ensureChangeSetGroup, moveBackToCandidates, moveToChangeSet, parseRelease, setCandidateFlow,
    setCandidateVariables, type CandidateCategory, type CandidatePorts,
} from './releaseCandidates';
import { entryOf } from '../utils/processItem';
import type { TodoProcessEntry } from '../utils/todoReleaseModel';
import { isEndStatus, type FlowFacet } from '../utils/processFlowFacet';
import { AWAITING_CONFIRMATION_LABEL, type IssueRow } from '../utils/issueItems';
import type { QueuedProcess } from '../utils/processItem';
import type { LocatedTodo } from '../utils/todoResolver';

/** The run the issue-evaluation process is queued into. */
export const ISSUE_EVALUATION_RUN = 'planning';
/** The process category of an issue-evaluation process. */
export const ISSUE_ACCEPTANCE_CATEGORY = 'issue-acceptance';
/** The run parameter an issue process reads to tell a report (`report`) from an accepted issue item (`item`). */
export const ISSUE_INPUT_VARIABLE = 'issue-input';
/** The tag of a reporter's confirmation todo. */
export const CONFIRMATION_TAG = 'issue-confirmation';
/** The tag of an evaluation todo (what the issue-evaluation process runs on). */
export const EVALUATION_TAG = 'issue-evaluation';
/** How long a reporter has to answer before the report is closed as fixed. */
export const CONFIRMATION_DAYS = 14;
/** The categories an issue's candidate may be proposed with: a defect, a fix or minimal change, added behaviour. */
export const ISSUE_CATEGORIES = ['F', 'D', 'B'] as const;
/** The root causes of a defect (category F). */
export const ROOT_CAUSES: ReadonlyArray<{ id: string; label: string }> = [
    { id: 'F1', label: 'test not derived' },
    { id: 'F2', label: 'test wrong' },
    { id: 'F3', label: 'specification implicit' },
    { id: 'F4', label: 'test type missing' },
    { id: 'F5', label: 'provider behaves otherwise' },
];

/** issuekit's answer. */
export interface IssuekitResult {
    ok: boolean;
    output: string;
    missing?: boolean;
}

/** A GitHub report's side of the closing steps (the issue provider). */
export interface IssueReportPorts {
    comment(repo: string, number: number, body: string): Promise<void>;
    /** Add (`on`) or take off a label; nothing happens when it already is so. */
    setLabel(repo: string, number: number, label: string, on: boolean): Promise<void>;
}

/** The questions an action asks the user. */
export interface IssueAskPorts {
    pick<T>(items: Array<{ label: string; description?: string; value: T }>, placeholder: string): Promise<T | undefined>;
    /** The user's confirmation; false when declined. */
    confirm(message: string, yes: string): Promise<boolean>;
}

/** A process the evaluation may run. */
export interface EvaluationProcess {
    id: string;
    name: string;
}

export interface IssueActionPorts {
    /** Run issuekit with `args` in the workspace root. */
    issuekit(args: string[]): Promise<IssuekitResult>;
    /** The candidates write path's ports (the todo files, the date code, now). */
    candidates: CandidatePorts;
    /** The quest's issue items, the archive included. */
    issues(quest: string): IssueRow[];
    /** The products of `quest` whose projects are in the GitHub repository `repo`. */
    productsForRepo(quest: string, repo: string): Promise<string[]>;
    /** The report's side; absent without a GitHub provider. */
    reports?: IssueReportPorts;
    /** The questions; absent where nobody can be asked (then an action that needs an answer is refused). */
    ask?: IssueAskPorts;
    /** The quest's issue-evaluation processes (category `issue-acceptance`, input `issue`). */
    evaluationProcesses(): EvaluationProcess[];
    /** Queue a process item into `run`. */
    queueProcess(process: QueuedProcess, run: string): Promise<{ id: string }>;
    /** Start a release (`tomAi.startRelease`); absent while no release start exists. */
    startRelease?(input: { quest: string; product: string; kind: 'emergency'; candidate: string; issue: string }): Promise<{ ok: true; release: string } | Refusal>;
    /** Open RELEASE PLANNING on `product` (`<product>@<quest>`) with `candidate` (`<quest>/<id>`) selected. */
    openReleasePlanning(product: string, candidate?: string): Promise<void> | void;
    /** The change items (`CHI-ITEM-<n>`) the delivery record of `release` says are delivered; undefined when it has none. */
    deliveredChangeItems?(release: string): string[] | undefined;
    /** Today, `YYYY-MM-DD`. */
    today(): string;
}

export type Refusal = { ok: false; code: string; error: string };
const refuse = (code: string, error: string): Refusal => ({ ok: false, code, error });
const isRefusal = (x: unknown): x is Refusal => !!x && typeof x === 'object' && (x as Refusal).ok === false;
const str = (v: unknown): string | undefined => (typeof v === 'string' && v.trim() ? v.trim() : undefined);

// ---------------------------------------------------------------------------
// Reading issuekit's answers and the references
// ---------------------------------------------------------------------------

const REPORT = /^([A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+)#(\d+)$/;

/** `<owner>/<repo>#<n>` as its parts. */
export function parseReportRef(ref: string): { repo: string; number: number } | undefined {
    const m = REPORT.exec((ref ?? '').trim());
    return m ? { repo: m[1], number: Number(m[2]) } : undefined;
}

/** The issue id issuekit names in `:accept`'s or `:new`'s answer. */
export function issueIdFromOutput(output: string): string | undefined {
    return /(?:Accepted \S+ as|was accepted as|Created issue)\s+([A-Z][A-Z0-9]{1,5}-[^\s:,()]+)/.exec(output ?? '')?.[1];
}

/** The last line issuekit wrote that says something (its error). */
function lastLine(output: string): string {
    return output.split('\n').map((l) => l.trim()).filter(Boolean).pop() ?? 'issuekit failed';
}

async function runIssuekit(ports: IssueActionPorts, args: string[]): Promise<{ ok: true; output: string } | Refusal> {
    const r = await ports.issuekit(args);
    if (r.missing) { return refuse('issuekitMissing', 'issuekit was not found (the build-tool lookup: configured, the binaries layer, PATH, the bundled copy).'); }
    if (!r.ok) { return refuse('issuekit', `issuekit ${args[0]} failed: ${lastLine(r.output)}`); }
    return { ok: true, output: r.output };
}

/** The number of a change item, from `<product>@<version>#CI-<n>`, `#CHI-ITEM-<n>` or `CHI-ITEM-<n>`. */
export function changeItemNumber(item: string): string | undefined {
    return /(?:CI|CHI-ITEM)-(\d+)$/.exec((item ?? '').trim())?.[1];
}

/** The quest's issue `id`. */
function issueOf(ports: IssueActionPorts, quest: string, id: string): IssueRow | Refusal {
    const row = ports.issues(quest).find((r) => r.id === id);
    return row ?? refuse('unknownIssue', `Quest ${quest} has no issue item "${id}".`);
}

// ---------------------------------------------------------------------------
// The candidate
// ---------------------------------------------------------------------------

/** What the candidate is proposed as. */
export interface CandidateProposal {
    /** F, D or B; default F. */
    category?: string;
    /** F1–F5, for F only. */
    rootCause?: string;
    /** An existing candidate or change item with the same cause, `<quest>/<id>`: linked, no second candidate. */
    duplicateOf?: string;
}

function checkProposal(p: CandidateProposal): Refusal | undefined {
    const category = p.category ?? 'F';
    if (!(ISSUE_CATEGORIES as readonly string[]).includes(category)) {
        return refuse('invalidCategory', `An issue's candidate is proposed as F (defect), D (fix or minimal change) or B (added behaviour), not "${category}".`);
    }
    if (p.rootCause && category !== 'F') { return refuse('rootCauseWithoutF', `A root cause is proposed for a defect (category F) only, not for ${category}.`); }
    if (p.rootCause && !ROOT_CAUSES.some((r) => r.id === p.rootCause)) {
        return refuse('invalidRootCause', `"${p.rootCause}" is no root cause: ${ROOT_CAUSES.map((r) => `${r.id} (${r.label})`).join(', ')}.`);
    }
    return undefined;
}

/** The report's reference as its correlation id: `<owner>/<repo>#<n>`. */
const reportRef = (row: IssueRow): string | undefined => (row.report ? `${row.report.repo}#${row.report.number}` : undefined);

/** A live candidate or change item of `quest` filed for the same issue or the same report (an earlier Accept). */
function sameCause(ports: IssueActionPorts, quest: string, row: IssueRow): LocatedTodo | undefined {
    const origin = reportRef(row);
    return ports.candidates.resolver().liveEntries(quest).find((t) => {
        const e = t.entry;
        if (e.status === 'cancelled' || e.status === 'completed' || str(e.group_kind)) { return false; }
        // Only a candidate (its candidate flow) or a change item; an evaluation or confirmation todo carries the ids too.
        const isCandidate = str(e.change_item) || (Array.isArray(e.processes) && (e.processes as Array<{ process?: unknown }>).some((p) => p?.process === 'candidate'));
        if (!isCandidate) { return false; }
        return e.internal_correlation_id === row.id || (!!origin && e.origin_correlation_id === origin);
    });
}

/** The candidate's text: the issue's text quoted and linked, its source and correlation. */
function candidateText(quest: string, row: IssueRow, extra?: string): string {
    const origin = reportRef(row);
    const quoted = (row.description ?? '').split('\n').map((l) => `> ${l}`.trimEnd()).join('\n');
    return [
        `The accepted issue ${quest}/${row.id}${origin ? `, from the report ${origin}${row.report?.url ? ` (${row.report.url})` : ''}` : ''}: ${row.title}`,
        ...(quoted.trim() ? ['', quoted] : []),
        ...(extra ? ['', extra] : []),
        '',
        `Source: ${origin ? `issue:${origin}` : `issue:${quest}/${row.id}`}.`,
        '',
        `DONE WHEN the release that takes this candidate delivers the fix and the issue ${row.id} is closed.`,
    ].join('\n');
}

/** Record the candidate (or change item) on the issue item. */
async function linkCandidate(ports: IssueActionPorts, issueId: string, todo: LocatedTodo): Promise<Refusal | undefined> {
    const changeItem = str(todo.entry.change_item);
    const r = await runIssuekit(ports, [':link', issueId, ...(changeItem ? ['--change-item', changeItem] : ['--candidate', `${todo.quest}/${String(todo.entry.id)}`])]);
    return isRefusal(r) ? r : undefined;
}

export type CandidateResult = { ok: true; candidate: string; duplicate: boolean } | Refusal;

/**
 * File the candidate of the issue `issueId` in the candidates group of `product` (the issue's text, the proposed
 * category and root cause, its source and the correlation ids) and record it on the item. A candidate or change item
 * with the same cause (`duplicateOf`, or one already filed for the same issue or report) is linked instead.
 * `reference` (a regression, a reporter's Not fixed) files a new one whatever exists, naming that change item; `title`
 * replaces the candidate's title (and so its id).
 */
export async function fileIssueCandidate(
    ports: IssueActionPorts,
    input: { quest: string; product: string; issue: string; reference?: { changeItem: string; why: string }; title?: string } & CandidateProposal,
): Promise<CandidateResult> {
    const wrong = checkProposal(input);
    if (wrong) { return wrong; }
    const row = issueOf(ports, input.quest, input.issue);
    if (isRefusal(row)) { return row; }
    const r = ports.candidates.resolver();
    let duplicate: LocatedTodo | undefined;
    if (input.duplicateOf) {
        const slash = input.duplicateOf.indexOf('/');
        duplicate = slash > 0 ? r.find(input.duplicateOf.slice(0, slash), input.duplicateOf.slice(slash + 1)) : r.find(input.quest, input.duplicateOf);
        if (!duplicate || duplicate.sibling !== 'live') { return refuse('unknownDuplicate', `"${input.duplicateOf}" is no live todo: name the candidate or change item with the same cause as <quest>/<id>.`); }
    } else if (!input.reference) {
        duplicate = sameCause(ports, input.quest, row);
    }
    if (duplicate) {
        const linked = await linkCandidate(ports, row.id, duplicate);
        return linked ?? { ok: true, candidate: `${duplicate.quest}/${String(duplicate.entry.id)}`, duplicate: true };
    }
    const category = (input.category ?? 'F') as CandidateCategory;
    const origin = reportRef(row);
    const filed = addRequestText(ports.candidates, {
        product: `${input.product}@${input.quest}`,
        requester: { quest: input.quest },
        title: input.title ?? (input.reference ? `${row.id} again: ${row.title}` : `${row.id}: ${row.title}`),
        text: candidateText(input.quest, row, input.reference ? `It references the change item ${input.reference.changeItem}: ${input.reference.why}` : undefined),
        category,
        ...(input.rootCause ? { rootCause: input.rootCause } : {}),
        reason: input.reference ? input.reference.why : 'an accepted issue',
        source: origin ? `issue:${origin}` : `issue:${input.quest}/${row.id}`,
        extra: { internal_correlation_id: row.id, ...(origin ? { origin_correlation_id: origin } : {}) },
        by: 'tool',
    });
    if (isRefusal(filed)) { return filed; }
    const todo = ports.candidates.resolver().find(input.quest, filed.candidate);
    if (todo) {
        const linked = await linkCandidate(ports, row.id, todo);
        if (linked) { return linked; }
    }
    return { ok: true, candidate: filed.record, duplicate: false };
}

// ---------------------------------------------------------------------------
// INCOMING: Accept, Reject, Analyse and decide
// ---------------------------------------------------------------------------

export interface AcceptInput extends CandidateProposal {
    quest: string;
    /** `<owner>/<repo>#<n>`. */
    report: string;
    /** The owning product; asked when the repository holds several of the quest's products. */
    product?: string;
    /** The product the analysis names, proposed first when asking. */
    proposedProduct?: string;
    severity?: string;
}

export type AcceptResult = { ok: true; issue: string; already: boolean; product?: string; candidate?: string; duplicate?: boolean; note?: string } | Refusal;

/** The owning product of a report: the given one, the only one, or the one the user picks among several. */
async function owningProduct(ports: IssueActionPorts, quest: string, repo: string, given?: string, proposed?: string): Promise<{ product?: string } | Refusal> {
    const all = ports.candidates.productsOf(quest);
    if (given) {
        return all.includes(given) ? { product: given } : refuse('unknownProduct', `Quest ${quest} has no product "${given}" (${all.join(', ') || 'none'}).`);
    }
    const inRepo = await ports.productsForRepo(quest, repo);
    const choices = inRepo.length ? inRepo : all;
    if (choices.length <= 1) { return { ...(choices[0] ? { product: choices[0] } : {}) }; }
    if (!ports.ask) { return refuse('productNeeded', `${repo} holds projects of several products of ${quest} (${choices.join(', ')}): name the owning product.`); }
    const ordered = proposed && choices.includes(proposed) ? [proposed, ...choices.filter((c) => c !== proposed)] : choices;
    const picked = await ports.ask.pick(ordered.map((p) => ({ label: p, ...(p === proposed ? { description: 'proposed by the analysis' } : {}), value: p })), `Which product of ${quest} owns the report from ${repo}?`);
    return picked ? { product: picked } : refuse('cancelled', 'No product was picked: nothing was accepted.');
}

/** Accept a report (see the module comment). */
export async function acceptReport(ports: IssueActionPorts, input: AcceptInput): Promise<AcceptResult> {
    const ref = parseReportRef(input.report);
    if (!ref) { return refuse('invalidReport', `Name the report as <owner>/<repo>#<number>: "${input.report}".`); }
    const wrong = checkProposal(input);
    if (wrong) { return wrong; }
    const owner = await owningProduct(ports, input.quest, ref.repo, input.product, input.proposedProduct);
    if (isRefusal(owner)) { return owner; }
    const args = [':accept', input.report.trim(), '--quest', input.quest, ...(owner.product ? ['--product', owner.product] : []), ...(input.severity ? ['--severity', input.severity] : [])];
    const run = await runIssuekit(ports, args);
    if (isRefusal(run)) { return run; }
    const issue = issueIdFromOutput(run.output);
    if (!issue) { return refuse('issuekit', `issuekit :accept named no issue id: ${lastLine(run.output)}`); }
    const already = /was accepted as/.test(run.output);
    if (!owner.product) {
        return { ok: true, issue, already, note: `Quest ${input.quest} has no product the report belongs to: no candidate was filed (a candidates group is a product's).` };
    }
    const filed = await fileIssueCandidate(ports, { quest: input.quest, product: owner.product, issue, category: input.category, rootCause: input.rootCause, duplicateOf: input.duplicateOf });
    if (isRefusal(filed)) { return { ...filed, error: `${issue} was accepted, but its candidate was not filed: ${filed.error}` }; }
    return { ok: true, issue, already, product: owner.product, candidate: filed.candidate, duplicate: filed.duplicate };
}

/** Reject a report: the reason commented, the report labelled `tom-rejected` and closed (issuekit). */
export async function rejectReport(ports: IssueActionPorts, input: { report: string; reason: string }): Promise<{ ok: true; report: string } | Refusal> {
    if (!parseReportRef(input.report)) { return refuse('invalidReport', `Name the report as <owner>/<repo>#<number>: "${input.report}".`); }
    if (!str(input.reason)) { return refuse('missingReason', 'A rejection needs its reason: it is commented on the report.'); }
    const run = await runIssuekit(ports, [':reject', input.report.trim(), '--reason', input.reason.trim()]);
    return isRefusal(run) ? run : { ok: true, report: input.report.trim() };
}

/**
 * Forward a report to another quest (it arrived in the wrong one; the design issue_evaluation, IP-11, IP-15):
 * `issuekit :forward` labels it `tom-quest:<to>` and comments it, so it leaves this quest's INCOMING and appears in
 * `to`'s. Without `to` the user picks the quest among the others; `analysis` (a Markdown file) is attached.
 */
export async function forwardReport(
    ports: IssueActionPorts,
    input: { quest: string; report: string; to?: string; analysis?: string },
): Promise<{ ok: true; report: string; to: string; already: boolean } | Refusal> {
    if (!parseReportRef(input.report)) { return refuse('invalidReport', `Name the report as <owner>/<repo>#<number>: "${input.report}".`); }
    const others = ports.candidates.quests().filter((q) => q !== input.quest).sort();
    let to = input.to;
    if (to !== undefined && !ports.candidates.quests().includes(to)) { return refuse('unknownQuest', `There is no quest "${to}".`); }
    if (to === input.quest) { return refuse('sameQuest', `${input.report} is in quest ${input.quest} already.`); }
    if (to === undefined) {
        if (!ports.ask) { return refuse('questNeeded', `Name the quest the report goes to (${others.join(', ') || 'there is no other quest'}).`); }
        to = await ports.ask.pick(others.map((q) => ({ label: q, value: q })), `The quest ${input.report} is forwarded to`);
        if (!to) { return refuse('cancelled', 'No quest was picked: nothing was forwarded.'); }
    }
    const run = await runIssuekit(ports, [':forward', input.report.trim(), '--quest', to, ...(input.analysis ? ['--analysis', input.analysis] : [])]);
    if (isRefusal(run)) { return run; }
    return { ok: true, report: input.report.trim(), to, already: /forwarded to quest \S+ already/.test(run.output) };
}

/** Whether Analyse and decide can run: the quest has an issue-evaluation process. */
export function canAnalyse(ports: IssueActionPorts): boolean {
    return ports.evaluationProcesses().length > 0;
}

/**
 * Analyse and decide: the quest's issue-evaluation process queued into its `planning` run, on an evaluation todo filed
 * for the report (a process item belongs to a todo), the report as its input. Several processes: asked each time.
 */
export async function analyseReport(
    ports: IssueActionPorts,
    input: { quest: string; report: string; title?: string; url?: string },
): Promise<{ ok: true; item: string; todo: string; process: string } | Refusal> {
    const ref = parseReportRef(input.report);
    if (!ref) { return refuse('invalidReport', `Name the report as <owner>/<repo>#<number>: "${input.report}".`); }
    const process = await pickEvaluationProcess(ports, input.quest, input.report);
    if (isRefusal(process)) { return process; }
    const c = ports.candidates;
    const id = `isseval_${c.dateCode()}-${ref.repo.split('/')[1].toLowerCase().replace(/[^a-z0-9]+/g, '-')}-${ref.number}`;
    const why = c.idRefusal?.(id) ?? (c.resolver().find(input.quest, id) ? `quest ${input.quest} has a todo ${id} already` : undefined);
    if (why) { return refuse('idRefused', why); }
    c.create(input.quest, `todos.${input.quest}.todo.yaml`, {
        id,
        title: `Evaluate the report ${input.report}${input.title ? `: ${input.title}` : ''}`,
        status: 'not-started',
        tags: [EVALUATION_TAG],
        origin_correlation_id: input.report.trim(),
        description: `The issue-evaluation process ${process.id} evaluates the report ${input.report}${input.url ? ` (${input.url})` : ''}: the kind of issue, the products and packages concerned, a proposed category and root cause, the probable effort, whether it is urgent, a recommendation. You decide; Accept does what INCOMING ISSUES' Accept does (tomAi_acceptIssue), Reject rejects the report.\n\nDONE WHEN the report is accepted (the issue item and its candidate) or rejected.`,
        ...(input.url ? { references: [{ url: input.url, description: `the report ${input.report}` }] } : {}),
    });
    const queued = await ports.queueProcess({ id: process.id, todo: id, input: { kind: 'issue', issue: input.report.trim() }, variables: { [ISSUE_INPUT_VARIABLE]: 'report' } }, ISSUE_EVALUATION_RUN);
    return { ok: true, item: queued.id, todo: `${input.quest}/${id}`, process: process.id };
}

/** The issue-evaluation process to run on `what`: the only one, or the one the user picks among several. */
async function pickEvaluationProcess(ports: IssueActionPorts, quest: string, what: string): Promise<EvaluationProcess | Refusal> {
    const processes = ports.evaluationProcesses();
    if (!processes.length) { return refuse('noProcess', `Quest ${quest} has no issue-evaluation process (category ${ISSUE_ACCEPTANCE_CATEGORY}, input issue).`); }
    if (processes.length === 1) { return processes[0]; }
    if (!ports.ask) { return refuse('processNeeded', `Several issue-evaluation processes: ${processes.map((p) => p.id).join(', ')}.`); }
    const picked = await ports.ask.pick(processes.map((p) => ({ label: p.name || p.id, description: p.id, value: p })), `The process that evaluates ${what}`);
    return picked ?? refuse('cancelled', 'No process was picked: nothing was queued.');
}

/**
 * ACCEPTED ISSUES' Analyse: the quest's issue-evaluation process queued into its `planning` run on the issue item itself
 * (no evaluation todo: the item's id is `${todo-id}`, its `issue:` mapping `${issue-…}`), the input the issue id, the run
 * parameter `issue-input` = `item` (written when the process declares it). An archived or ended issue is refused.
 */
export async function analyseIssue(
    ports: IssueActionPorts,
    input: { quest: string; issue: string },
): Promise<{ ok: true; item: string; todo: string; process: string } | Refusal> {
    const row = issueOf(ports, input.quest, input.issue);
    if (isRefusal(row)) { return row; }
    if (row.archived) { return refuse('archived', `${row.id} is archived: reopen it before it is analysed again.`); }
    if (['closed', 'duplicate', 'wontfix'].includes(row.status)) { return refuse('ended', `${row.id} is ${row.status}: reopen it before it is analysed again.`); }
    const process = await pickEvaluationProcess(ports, input.quest, row.id);
    if (isRefusal(process)) { return process; }
    const queued = await ports.queueProcess({ id: process.id, todo: row.id, input: { kind: 'issue', issue: row.id }, variables: { [ISSUE_INPUT_VARIABLE]: 'item' } }, ISSUE_EVALUATION_RUN);
    return { ok: true, item: queued.id, todo: `${input.quest}/${row.id}`, process: process.id };
}

// ---------------------------------------------------------------------------
// ACCEPTED: the status menu, New issue, the emergency, release planning
// ---------------------------------------------------------------------------

/** The moves the user may make from `status` in the issue flow (the status menu). */
export function issueMoves(facet: FlowFacet | undefined, status: string): Array<{ to: string; label: string; reopen?: boolean }> {
    if (!facet) { return []; }
    return facet.transitions
        .filter((t) => t.from === status && t.by.includes('user'))
        .map((t) => ({ to: t.to, label: facet.statuses.find((s) => s.id === t.to)?.label ?? t.to, ...(t.reopen ? { reopen: true } : {}) }));
}

/** The issuekit command of a move to `to` (`fix` for resolved, `of` for duplicate). */
export function moveArgs(id: string, to: string, o: { fix?: string; of?: string; note?: string; by?: string } = {}): string[] {
    const by = ['--by', o.by ?? 'user'];
    const note = o.note ? ['--note', o.note] : [];
    switch (to) {
        case 'analyzed': return [':analyze', id, ...by];
        case 'testing': return [':testing', id, ...note];
        case 'verifying': return [':verify', id, ...note];
        case 'resolved': return [':resolve', id, '--fix', o.fix ?? '', ...by, ...note];
        case 'closed': return [':close', id, ...by, ...note];
        case 'new': return [':reopen', id, ...by, ...note];
        case 'blocked': return [':block', id, ...by, ...note];
        case 'duplicate': return [':duplicate', id, '--of', o.of ?? '', ...by, ...note];
        case 'wontfix': return [':wontfix', id, ...by, ...note];
        default: return [':status', id, to, ...by, ...note];
    }
}

/**
 * Move the issue to `to` through its issuekit command (asking the fix for `resolved`, the duplicated issue for
 * `duplicate`). A reopened issue that a change item had taken gets its regression candidate; when that is refused, the
 * move stands and `regressionCandidateError` says why.
 */
export async function moveIssue(
    ports: IssueActionPorts,
    input: { quest: string; issue: string; to: string; fix?: string; of?: string; note?: string },
): Promise<{ ok: true; issue: string; to: string; regressionCandidate?: string; regressionCandidateError?: string } | Refusal> {
    const row = issueOf(ports, input.quest, input.issue);
    if (isRefusal(row)) { return row; }
    if (input.to === 'resolved' && !str(input.fix)) { return refuse('missingFix', 'Name the fix: it is quoted in the closing comment.'); }
    if (input.to === 'duplicate' && !str(input.of)) { return refuse('missingDuplicate', 'Name the issue this one duplicates.'); }
    const run = await runIssuekit(ports, moveArgs(row.id, input.to, input));
    if (isRefusal(run)) { return run; }
    if (input.to === 'new' && row.changeItems.length && row.product) {
        // The move is done either way; a refused candidate is named, so the user files it by hand.
        const reg = await fileRegressionCandidate(ports, { quest: input.quest, issue: row.id });
        return { ok: true, issue: row.id, to: input.to, ...(reg.ok ? { regressionCandidate: reg.candidate } : { regressionCandidateError: `${reg.code}: ${reg.error}` }) };
    }
    return { ok: true, issue: row.id, to: input.to };
}

/** New issue: an internal issue created in the quest (`issuekit :new`), its candidate filed the same way. */
export async function newIssue(
    ports: IssueActionPorts,
    input: { quest: string; title: string; product?: string; severity?: string; text?: string; context?: string; expected?: string } & CandidateProposal,
): Promise<{ ok: true; issue: string; product?: string; candidate?: string; duplicate?: boolean; note?: string } | Refusal> {
    if (!str(input.title)) { return refuse('missingTitle', 'A new issue needs its title.'); }
    const wrong = checkProposal(input);
    if (wrong) { return wrong; }
    const products = ports.candidates.productsOf(input.quest);
    let product = input.product;
    if (product && !products.includes(product)) { return refuse('unknownProduct', `Quest ${input.quest} has no product "${product}" (${products.join(', ') || 'none'}).`); }
    if (!product && products.length === 1) { product = products[0]; }
    if (!product && products.length > 1) {
        if (!ports.ask) { return refuse('productNeeded', `Name the product of ${input.quest} the issue belongs to (${products.join(', ')}).`); }
        product = await ports.ask.pick(products.map((p) => ({ label: p, value: p })), 'The product the issue belongs to');
        if (!product) { return refuse('cancelled', 'No product was picked: nothing was created.'); }
    }
    const args = [':new', input.title.trim(), '--quest', input.quest, ...(product ? ['--product', product] : [])];
    for (const [flag, v] of [['--severity', input.severity], ['--symptom', input.text], ['--context', input.context], ['--expected', input.expected]] as const) {
        if (str(v)) { args.push(flag, v!.trim()); }
    }
    const run = await runIssuekit(ports, args);
    if (isRefusal(run)) { return run; }
    const issue = issueIdFromOutput(run.output);
    if (!issue) { return refuse('issuekit', `issuekit :new named no issue id: ${lastLine(run.output)}`); }
    if (!product) { return { ok: true, issue, note: `Quest ${input.quest} has no product: no candidate was filed.` }; }
    const filed = await fileIssueCandidate(ports, { quest: input.quest, product, issue, category: input.category, rootCause: input.rootCause, duplicateOf: input.duplicateOf });
    if (isRefusal(filed)) { return { ...filed, error: `${issue} was created, but its candidate was not filed: ${filed.error}` }; }
    return { ok: true, issue, product, candidate: filed.candidate, duplicate: filed.duplicate };
}

/** The candidate of an issue as `<quest>/<id>`, filed when it has none yet. */
async function candidateOf(ports: IssueActionPorts, quest: string, row: IssueRow, proposal: CandidateProposal): Promise<{ candidate: string } | Refusal> {
    if (row.candidate) { return { candidate: row.candidate }; }
    if (!row.product) { return refuse('noProduct', `${row.id} belongs to no product: an emergency release is a product's.`); }
    const filed = await fileIssueCandidate(ports, { quest, product: row.product, issue: row.id, ...proposal });
    return isRefusal(filed) ? filed : { candidate: filed.candidate };
}

/**
 * Start emergency release: accept the report when it is not yet an issue, then start an emergency release of the owning
 * product with the candidate in its change set. Yours alone: any other actor is refused.
 */
export async function startEmergencyRelease(
    ports: IssueActionPorts,
    input: { quest: string; by: 'user' | 'agent' | 'tool'; issue?: string; report?: string; product?: string } & CandidateProposal,
): Promise<{ ok: true; issue: string; candidate: string; release: string } | Refusal> {
    if (input.by !== 'user') { return refuse('userOnly', 'Only you start an emergency release: no agent, judge or deputy starts one.'); }
    if (!ports.startRelease) { return refuse('noReleaseStart', 'No release start is registered yet (tomAi.startRelease, vscode_extension 10_rcy12): the emergency cannot be started.'); }
    if (!input.issue && !input.report) { return refuse('missingIssue', 'Name the issue or the report.'); }
    const what = input.issue ?? `the report ${input.report}`;
    if (!ports.ask || !(await ports.ask.confirm(`Start an emergency release for ${what}?${input.issue ? '' : ' The report is accepted first.'} Its candidate goes straight into the emergency's change set.`, 'Start emergency release'))) {
        return refuse('declined', 'The emergency release was not started: nothing was changed.');
    }
    let issue = input.issue;
    if (!issue) {
        const accepted = await acceptReport(ports, { quest: input.quest, report: input.report!, product: input.product, category: input.category, rootCause: input.rootCause, duplicateOf: input.duplicateOf });
        if (isRefusal(accepted)) { return accepted; }
        issue = accepted.issue;
    }
    const row = issueOf(ports, input.quest, issue);
    if (isRefusal(row)) { return row; }
    const cand = await candidateOf(ports, input.quest, row, input);
    if (isRefusal(cand)) { return cand; }
    const started = await ports.startRelease({ quest: input.quest, product: row.product!, kind: 'emergency', candidate: cand.candidate, issue: row.id });
    if (isRefusal(started)) { return started; }
    // The candidate goes straight into the emergency's change set (when the release start did not put it there).
    const c = ports.candidates;
    const group = ensureChangeSetGroup(c, { release: started.release, kind: 'emergency' });
    if (isRefusal(group)) { return group; }
    const moved = moveToChangeSet(c, { release: started.release, todo: cand.candidate });
    if (isRefusal(moved) && moved.code !== 'inChangeSet') { return moved; }
    return { ok: true, issue: row.id, candidate: cand.candidate, release: started.release };
}

/** An emergency called off in its containment: the candidate back to the candidates group; the release run ends without a release. */
export function callOffEmergency(ports: IssueActionPorts, input: { release: string; candidate: string }): { ok: true; candidate: string; to: string } | Refusal {
    if (!parseRelease(input.release)) { return refuse('invalidRelease', `"${input.release}" is no release: write <product>@<major>.<minor>.<patch>.`); }
    const moved = moveBackToCandidates(ports.candidates, { release: input.release, todo: input.candidate });
    return isRefusal(moved) ? moved : { ok: true, candidate: moved.todo, to: moved.to };
}

/** Open in release planning: the issue's candidate (or the change item's todo) in RELEASE PLANNING. */
export async function openInReleasePlanning(ports: IssueActionPorts, input: { quest: string; issue: string }): Promise<{ ok: true; product: string; candidate?: string } | Refusal> {
    const row = issueOf(ports, input.quest, input.issue);
    if (isRefusal(row)) { return row; }
    if (!row.product) { return refuse('noProduct', `${row.id} belongs to no product: RELEASE PLANNING plans a product's releases.`); }
    if (!row.candidate && !row.changeItems.length) { return refuse('noCandidate', `${row.id} has no candidate or change item yet.`); }
    await ports.openReleasePlanning(`${row.product}@${input.quest}`, row.candidate);
    return { ok: true, product: `${row.product}@${input.quest}`, ...(row.candidate ? { candidate: row.candidate } : {}) };
}

// ---------------------------------------------------------------------------
// VERIFICATION
// ---------------------------------------------------------------------------

/** issuekit's answers that mean it cannot link the issue's tests (a language it does not scan, no project found). */
const UNLINKED = /has no full test|has no test entries|no project with the id/;

/**
 * Verify: `issuekit :verify` on the issue. When issuekit cannot link its tests it says so, and the user may confirm
 * from their own check (`:status <id> verifying --by user`). Answers the result line shown in ISSUE VERIFICATION.
 */
export async function verifyIssue(ports: IssueActionPorts, input: { quest: string; issue: string }): Promise<{ ok: true; issue: string; result: string; confirmedByUser?: boolean } | Refusal> {
    const row = issueOf(ports, input.quest, input.issue);
    if (isRefusal(row)) { return row; }
    const r = await ports.issuekit([':verify', row.id]);
    if (r.missing) { return refuse('issuekitMissing', 'issuekit was not found.'); }
    if (r.ok) { return { ok: true, issue: row.id, result: lastLine(r.output) }; }
    const said = lastLine(r.output);
    if (!UNLINKED.test(r.output)) { return refuse('notVerified', said); }
    if (!ports.ask || !(await ports.ask.confirm(`issuekit cannot link the tests of ${row.id}: ${said}\n\nConfirm that your own check shows the issue's tests passing?`, 'Confirm from my own check'))) {
        return refuse('unlinked', `issuekit cannot link the tests of ${row.id}: ${said}`);
    }
    const run = await runIssuekit(ports, [':status', row.id, 'verifying', '--by', 'user', '--note', `Verified by the user's own check: ${said}`]);
    return isRefusal(run) ? run : { ok: true, issue: row.id, result: `Confirmed from your own check (issuekit: ${said})`, confirmedByUser: true };
}

// ---------------------------------------------------------------------------
// The closing steps and the reporter's confirmation
// ---------------------------------------------------------------------------

/** One issue's closing steps. */
export interface ClosingStep {
    issue: string;
    changeItem: string;
    outcome: 'closed' | 'awaitingConfirmation' | 'verifyFailed' | 'notConfirmed' | 'failed' | 'notDelivered';
    detail?: string;
    confirmationTodo?: string;
}

/** The issues of `quest` taken by a change item of `release`, each with that change item. */
function issuesOfRelease(ports: IssueActionPorts, quest: string, release: string): Array<{ row: IssueRow; changeItem: string }> {
    return ports.issues(quest)
        .filter((r) => !r.archived)
        .flatMap((row) => row.changeItems.filter((ci) => ci.startsWith(`${release}#`)).map((changeItem) => ({ row, changeItem })));
}

const addDays = (day: string, n: number): string => {
    const d = new Date(`${day}T12:00:00Z`);
    d.setUTCDate(d.getUTCDate() + n);
    return d.toISOString().slice(0, 10);
};

/** The reporter's confirmation todo of `issue`, open or not. */
export function confirmationTodoOf(ports: IssueActionPorts, quest: string, issue: string): LocatedTodo | undefined {
    return ports.candidates.resolver().liveEntries(quest).find((t) =>
        Array.isArray(t.entry.tags) && (t.entry.tags as unknown[]).includes(CONFIRMATION_TAG) && t.entry.internal_correlation_id === issue);
}

/** File the reporter's confirmation todo: due in 14 days, the user's to record the reporter's answer. */
function fileConfirmationTodo(ports: IssueActionPorts, quest: string, row: IssueRow, changeItem: string): string | Refusal {
    const c = ports.candidates;
    const id = `isscnf_${c.dateCode()}-${row.id.toLowerCase().replace(/[^a-z0-9]+/g, '-')}`;
    const why = c.idRefusal?.(id) ?? (c.resolver().find(quest, id) ? `quest ${quest} has a todo ${id} already` : undefined);
    if (why) { return refuse('idRefused', why); }
    const origin = reportRef(row)!;
    c.create(quest, `todos.${quest}.todo.yaml`, {
        id,
        title: `The reporter's confirmation of ${row.id} (${origin})`,
        status: 'not-started',
        user_action: true,
        tags: [CONFIRMATION_TAG],
        ...(row.product ? { product: row.product } : {}),
        due: addDays(ports.today(), CONFIRMATION_DAYS),
        origin_correlation_id: origin,
        internal_correlation_id: row.id,
        references: [{ ...(row.report?.url ? { url: row.report.url } : {}), description: `the report ${origin}, fixed by the change item ${changeItem}` }],
        description: [
          `The fix of ${row.id} (${row.title}), delivered by the change item ${changeItem}, is commented on the report ${origin}, which waits under the label ${AWAITING_CONFIRMATION_LABEL} for the reporter's answer.`,
          '',
          `- **Confirmed:** record it with *Confirmed* in ACCEPTED ISSUES (or tomAi_issueConfirmation answer confirmed): the issue closes and the report with it.`,
          `- **Not fixed:** record it with *Not fixed*, quoting the reporter: the issue is reopened, the report set back, and a new candidate referencing ${changeItem} is filed (root cause F2, the test was wrong).`,
          `- **No answer by the due date:** the report is closed as fixed when the due date rings; it can be reopened.`,
          '',
          'DONE WHEN the reporter\'s answer is recorded, or the due date has closed the report as fixed.',
        ].join('\n'),
    });
    return id;
}

/** The closing steps of one issue and change item (see the module comment). */
async function closeOne(ports: IssueActionPorts, quest: string, row: IssueRow, changeItem: string): Promise<ClosingStep> {
    const step = (outcome: ClosingStep['outcome'], detail?: string, extra: Partial<ClosingStep> = {}): ClosingStep => ({ issue: row.id, changeItem, outcome, ...(detail ? { detail } : {}), ...extra });
    if (row.status !== 'verifying') {
        const v = await ports.issuekit([':verify', row.id]);
        if (v.missing) { return step('failed', 'issuekit was not found'); }
        if (!v.ok) { return step('verifyFailed', lastLine(v.output)); }
    }
    if (!ports.ask || !(await ports.ask.confirm(`The change item ${changeItem} is delivered and the tests of ${row.id} (${row.title}) pass. Do you confirm the fix?`, 'Confirm the fix'))) {
        return step('notConfirmed', 'your confirmation of the fix is still open');
    }
    const resolved = await runIssuekit(ports, [':resolve', row.id, '--fix', `Delivered by the change item ${changeItem}`, '--by', 'user']);
    if (isRefusal(resolved)) { return step('failed', resolved.error); }
    if (!row.report) {
        const closed = await runIssuekit(ports, [':close', row.id, '--by', 'user']);
        return isRefusal(closed) ? step('failed', closed.error) : step('closed');
    }
    if (!ports.reports) { return step('failed', 'no GitHub provider: the report cannot be asked'); }
    try {
        await ports.reports.comment(row.report.repo, row.report.number,
            `The fix of this report (Tom issue ${row.id}) is delivered by the change item ${changeItem}. Please confirm that it is fixed for you; without an answer within ${CONFIRMATION_DAYS} days the report is closed as fixed (it can be reopened).`);
        await ports.reports.setLabel(row.report.repo, row.report.number, AWAITING_CONFIRMATION_LABEL, true);
    } catch (e) {
        return step('failed', `the report could not be written: ${(e as Error).message}`);
    }
    const todo = fileConfirmationTodo(ports, quest, row, changeItem);
    if (isRefusal(todo)) { return step('failed', todo.error); }
    return step('awaitingConfirmation', undefined, { confirmationTodo: `${quest}/${todo}` });
}

/**
 * The closing steps of a release, per change item that came from an issue, once the delivery record says it is
 * delivered. An issue already resolved, closed or ended is passed; a change item not delivered is reported.
 */
export async function closingSteps(ports: IssueActionPorts, input: { quest: string; release: string }): Promise<{ ok: true; release: string; steps: ClosingStep[] } | Refusal> {
    if (!parseRelease(input.release)) { return refuse('invalidRelease', `"${input.release}" is no release: write <product>@<major>.<minor>.<patch>.`); }
    const delivered = ports.deliveredChangeItems?.(input.release);
    if (!delivered) { return refuse('noDeliveryRecord', `${input.release} has no delivery record yet: the closing steps run once it says a change item is delivered.`); }
    const deliveredNumbers = new Set(delivered.map(changeItemNumber).filter((n): n is string => !!n));
    const steps: ClosingStep[] = [];
    for (const { row, changeItem } of issuesOfRelease(ports, input.quest, input.release)) {
        if (['resolved', 'closed', 'duplicate', 'wontfix'].includes(row.status)) { continue; }
        const n = changeItemNumber(changeItem);
        if (!n || !deliveredNumbers.has(n)) {
            steps.push({ issue: row.id, changeItem, outcome: 'notDelivered', detail: 'the delivery record does not say it is delivered' });
            continue;
        }
        steps.push(await closeOne(ports, input.quest, row, changeItem));
    }
    return { ok: true, release: input.release, steps };
}

export type ConfirmationAnswer = 'confirmed' | 'notFixed' | 'silent';

/**
 * The reporter's answer to the confirmation (see the module comment). `silent` is taken only once the confirmation
 * todo's due date has passed.
 */
export async function recordConfirmation(
    ports: IssueActionPorts,
    input: { quest: string; issue: string; answer: ConfirmationAnswer; quote?: string },
): Promise<{ ok: true; issue: string; answer: ConfirmationAnswer; candidate?: string } | Refusal> {
    const row = issueOf(ports, input.quest, input.issue);
    if (isRefusal(row)) { return row; }
    if (!row.report) { return refuse('noReport', `${row.id} has no report from outside: there is no reporter to confirm.`); }
    const todo = confirmationTodoOf(ports, input.quest, row.id);
    if (!todo || todo.entry.status === 'completed' || todo.entry.status === 'cancelled') {
        return refuse('noConfirmation', `${row.id} waits for no reporter's confirmation.`);
    }
    if (input.answer === 'silent' && String(todo.entry.due ?? '9999-12-31') > ports.today()) {
        return refuse('notDue', `The reporter has until ${String(todo.entry.due)} to answer.`);
    }
    if (input.answer === 'notFixed' && !str(input.quote)) { return refuse('missingQuote', 'Quote the reporter: why it is not fixed.'); }
    const { repo, number } = row.report;
    const changeItem = row.changeItems[row.changeItems.length - 1];
    let candidate: string | undefined;
    if (input.answer === 'notFixed') {
        const reopened = await runIssuekit(ports, [':reopen', row.id, '--by', 'tool', '--note', `Not fixed, the reporter: ${input.quote!.trim()}`]);
        if (isRefusal(reopened)) { return reopened; }
        await ports.reports?.setLabel(repo, number, AWAITING_CONFIRMATION_LABEL, false);
        if (row.product && changeItem) {
            const filed = await fileIssueCandidate(ports, {
                quest: input.quest, product: row.product, issue: row.id, category: 'F', rootCause: 'F2',
                reference: { changeItem, why: `the reporter says it is not fixed: ${input.quote!.trim()}` },
            });
            if (isRefusal(filed)) { return { ...filed, error: `${row.id} was reopened, but its new candidate was not filed: ${filed.error}` }; }
            candidate = filed.candidate;
        }
    } else {
        const note = input.answer === 'confirmed' ? 'Confirmed by the reporter' : `No answer from the reporter within ${CONFIRMATION_DAYS} days: closed as fixed`;
        const closed = await runIssuekit(ports, [':close', row.id, '--by', input.answer === 'confirmed' ? 'user' : 'tool', '--note', note]);
        if (isRefusal(closed)) { return closed; }
        await ports.reports?.setLabel(repo, number, AWAITING_CONFIRMATION_LABEL, false);
        if (input.answer === 'silent') {
            await ports.reports?.comment(repo, number, `No answer within ${CONFIRMATION_DAYS} days: this report is closed as fixed. Reopen it if the problem is still there.`);
        }
    }
    const outcome = input.answer === 'confirmed' ? 'Confirmed by the reporter.' : input.answer === 'silent' ? 'No answer by the due date: the report was closed as fixed.' : `Not fixed: ${input.quote!.trim()}${candidate ? ` — new candidate ${candidate}` : ''}`;
    const notes = [str(todo.entry.notes), `[${ports.today()}] ${outcome}`].filter(Boolean).join('\n');
    ports.candidates.update(todo.quest, String(todo.entry.id), { status: 'completed', completed_date: ports.today(), notes });
    return { ok: true, issue: row.id, answer: input.answer, ...(candidate ? { candidate } : {}) };
}

/** The due date of a confirmation todo rang (the todo reminders): the silent reporter's report is closed as fixed. */
export async function onConfirmationDue(ports: IssueActionPorts, quest: string, todo: { id: string; tags?: unknown; status?: string; internal_correlation_id?: unknown }): Promise<{ ok: true; issue: string } | Refusal | undefined> {
    if (!Array.isArray(todo.tags) || !todo.tags.includes(CONFIRMATION_TAG)) { return undefined; }
    if (todo.status === 'completed' || todo.status === 'cancelled') { return undefined; }
    const issue = str(todo.internal_correlation_id);
    if (!issue) { return refuse('noIssue', `The confirmation todo ${quest}/${todo.id} names no issue (internal_correlation_id).`); }
    const r = await recordConfirmation(ports, { quest, issue, answer: 'silent' });
    return isRefusal(r) ? r : { ok: true, issue };
}

export interface ReviseCandidateInput {
    quest: string;
    issue: string;
    /** F, D or B. */
    category?: string;
    /** F1–F5, for F only; "" clears it. */
    rootCause?: string;
    /** The owning product: another product of the quest moves the issue item and its candidate there. */
    product?: string;
    /** Withdraw the issue's own candidate (the issue is a duplicate of another). */
    withdraw?: boolean;
}

export type ReviseCandidateResult =
    | {
        ok: true; issue: string; action: 'revised' | 'filed' | 'moved' | 'withdrawn' | 'unchanged'; candidate?: string; product?: string; withdrawn?: string;
        /** A product move whose old candidate could not be withdrawn: the item has moved, nothing was filed. */
        withdrawError?: string;
        /** A product move whose new candidate was refused: the item has moved (its old candidate withdrawn), it has no live candidate. */
        candidateError?: string;
    }
    | Refusal;

/**
 * The evaluation of an accepted issue item revises its candidate (the design issue_evaluation, IP-12):
 * - **revise** — `category` (F, D, B) and `rootCause` (F1–F5, for F) written into the candidate flow's data;
 * - **file** — an item without a candidate (an internal issue, a report accepted without one) gets one;
 * - **product** — another product of the quest: the item moves to that product's issue file (`issuekit :move-issue`),
 *   its candidate is withdrawn and a new one is filed in that product's candidates group;
 * - **withdraw** — the issue's own candidate withdrawn (the issue is a duplicate of another).
 * A new candidate is recorded on the item with `issuekit :link`. A candidate a release has taken (a change item) is
 * refused, nothing changed. Once a product move has run, it stands: a refused withdrawal (`withdrawError`, nothing
 * filed, so the item never has two live candidates) or a refused filing (`candidateError`) is answered with the move.
 */
export async function reviseIssueCandidate(ports: IssueActionPorts, input: ReviseCandidateInput): Promise<ReviseCandidateResult> {
    const row = issueOf(ports, input.quest, input.issue);
    if (isRefusal(row)) { return row; }
    if (row.archived) { return refuse('archived', `${row.id} is archived: reopen it before its candidate is revised.`); }
    const r = ports.candidates.resolver();
    const slash = row.candidate ? row.candidate.indexOf('/') : -1;
    const current = row.candidate && slash > 0 ? r.find(row.candidate.slice(0, slash), row.candidate.slice(slash + 1)) : undefined;
    if (row.changeItems.length || str(current?.entry.change_item)) {
        const taken = str(current?.entry.change_item) ?? row.changeItems[row.changeItems.length - 1];
        return refuse('taken', `The candidate of ${row.id} is the change item ${taken} already: a release took it, so release planning changes it now. Nothing was changed.`);
    }
    const flow = current ? entryOf(current.entry.processes as TodoProcessEntry[] | undefined, CANDIDATE_FLOW, row.product) : undefined;
    const live = !!current && current.sibling === 'live' && !!flow && flow.status !== 'withdrawn' && flow.status !== 'refused';
    if (input.withdraw) {
        if (!live) { return { ok: true, issue: row.id, action: 'unchanged' }; }
        const w = setCandidateFlow(ports.candidates, { product: `${row.product}@${input.quest}`, todo: row.candidate!, status: 'withdrawn', by: 'tool', note: `${row.id} is a duplicate: its own candidate is withdrawn.` });
        return isRefusal(w) ? w : { ok: true, issue: row.id, action: 'withdrawn', withdrawn: row.candidate };
    }
    const category = input.category ?? flow?.variables?.category ?? 'F';
    const rootCause = input.rootCause !== undefined ? input.rootCause : (category === 'F' ? flow?.variables?.rootCause : undefined);
    const wrong = checkProposal({ category, ...(rootCause ? { rootCause } : {}) });
    if (wrong) { return wrong; }
    const products = ports.candidates.productsOf(input.quest);
    if (input.product !== undefined && !products.includes(input.product)) {
        return refuse('unknownProduct', `Quest ${input.quest} has no product "${input.product}" (${products.join(', ') || 'none'}).`);
    }
    const product = input.product ?? row.product ?? (products.length === 1 ? products[0] : undefined);
    if (!product) { return refuse('productNeeded', `${row.id} belongs to no product: name the owning product (${products.join(', ') || 'the quest has none'}).`); }
    const proposal = { category, ...(rootCause ? { rootCause } : {}) };
    // Another product: the item moves, the old candidate is withdrawn, a new one is filed there.
    if (row.product && product !== row.product) {
        // Why: the row may be re-read after the move and name the new product; the old candidate is the old one's.
        const oldProduct = row.product;
        const moved = await runIssuekit(ports, [':move-issue', row.id, '--product', product]);
        if (isRefusal(moved)) { return moved; }
        // From here the move stands: what fails after it is answered with it, so the caller sees the state left behind.
        const movedResult = { ok: true as const, issue: row.id, action: 'moved' as const, product };
        let withdrawn: string | undefined;
        if (live) {
            const w = setCandidateFlow(ports.candidates, { product: `${oldProduct}@${input.quest}`, todo: row.candidate!, status: 'withdrawn', by: 'tool', note: `${row.id} moved to the product ${product}: its candidate there replaces this one.` });
            if (isRefusal(w)) {
                return { ...movedResult, candidate: row.candidate, withdrawError: `${row.id} moved to ${product}, but its candidate ${row.candidate} of ${oldProduct} was not withdrawn, so no new one was filed (${w.code}: ${w.error})` };
            }
            withdrawn = row.candidate;
        }
        // Its own title (and so its own id): the withdrawn candidate of the old product keeps the plain one.
        const filed = await fileIssueCandidate(ports, { quest: input.quest, product, issue: row.id, title: `${row.id} in ${product}: ${row.title}`, ...proposal });
        if (isRefusal(filed)) {
            const left = withdrawn ? `${row.id} moved to ${product} and its candidate ${withdrawn} was withdrawn` : `${row.id} moved to ${product}`;
            return { ...movedResult, ...(withdrawn ? { withdrawn } : {}), candidateError: `${left}, but no candidate was filed there: it has no live candidate (${filed.code}: ${filed.error})` };
        }
        return { ...movedResult, candidate: filed.candidate, ...(withdrawn ? { withdrawn } : {}) };
    }
    if (!live) {
        const filed = await fileIssueCandidate(ports, { quest: input.quest, product, issue: row.id, ...proposal });
        return isRefusal(filed) ? filed : { ok: true, issue: row.id, action: 'filed', product, candidate: filed.candidate };
    }
    const before = JSON.stringify(flow!.variables ?? {});
    setCandidateVariables(ports.candidates, current!, row.product!, { category, rootCause: rootCause || undefined });
    const after = ports.candidates.resolver().find(current!.quest, String(current!.entry.id));
    const changed = JSON.stringify(entryOf(after?.entry.processes as TodoProcessEntry[] | undefined, CANDIDATE_FLOW, row.product)?.variables ?? {}) !== before;
    return { ok: true, issue: row.id, action: changed ? 'revised' : 'unchanged', product, candidate: row.candidate };
}

/**
 * A regression: the issue was reopened after a change item had taken it. A new candidate is filed referencing that
 * change item.
 */
export async function fileRegressionCandidate(ports: IssueActionPorts, input: { quest: string; issue: string }): Promise<CandidateResult> {
    const row = issueOf(ports, input.quest, input.issue);
    if (isRefusal(row)) { return row; }
    const changeItem = row.changeItems[row.changeItems.length - 1];
    if (!changeItem) { return refuse('noChangeItem', `${row.id} was never taken by a change item: it is no regression.`); }
    if (!row.product) { return refuse('noProduct', `${row.id} belongs to no product.`); }
    return fileIssueCandidate(ports, { quest: input.quest, product: row.product, issue: row.id, category: 'F', reference: { changeItem, why: 'a regression: the issue came back after the change item had fixed it' } });
}

/** Whether `status` ends the issue flow. */
export function issueEnded(facet: FlowFacet | undefined, status: string): boolean {
    return facet ? isEndStatus(facet, status) : ['closed', 'duplicate', 'wontfix'].includes(status);
}
