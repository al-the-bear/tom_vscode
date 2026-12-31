/**
 * A quest's issue items as the issue views read them (collab_execution 11_cex1; the design
 * `_ai/quests/build_tom/issues_in_quests.md` § 2–6): the issue files of the quest, their items as rows, the test entries
 * grouped for ISSUE VERIFICATION with the states issuekit reports, and the reports INCOMING ISSUES lists.
 *
 * - **Issue files:** `issues.<quest>.todo.yaml` (the quest's own issues) and `issues.<product>.<quest>.todo.yaml` (one per
 *   product), each with its `-archived` sibling on the first segment. They hold only issue items.
 * - **The lifecycle** is the state-only process `issue` in the item's `processes` entry: new → analyzed → assigned →
 *   testing → verifying → resolved → closed, beside blocked, duplicate and wontfix.
 * - **Test states** come from `issuekit :aggregate -n --output=json` (each issue-linked test with its results per testkit
 *   run): a test's state is its latest run's result; a test id of an entry no run names is `not run`.
 *
 * Pure: the files' parsed items and issuekit's output come in as arguments; a file's name is read by tom_aiom_ts_api
 * (`todoFileNameOf`, the todo file kinds).
 */

import { todoFileNameOf } from 'tom_aiom_ts_api';

/** The issue flow's statuses in lifecycle order, then the side statuses. */
export const ISSUE_LIFECYCLE = ['new', 'analyzed', 'assigned', 'testing', 'verifying', 'resolved', 'closed'] as const;
export const ISSUE_SIDE_STATUSES = ['blocked', 'duplicate', 'wontfix'] as const;
export const ISSUE_STATUSES: readonly string[] = [...ISSUE_LIFECYCLE, ...ISSUE_SIDE_STATUSES];

/** The label that forwards a report to a quest (`issuekit :forward`, 11_cex10): `tom-quest:<quest>`. */
export const TOM_QUEST_LABEL_PREFIX = 'tom-quest:';

/** The quest a report was forwarded to, from its labels; undefined when none. */
export function forwardedQuestOf(labels: readonly string[]): string | undefined {
    const l = labels.find((x) => x.startsWith(TOM_QUEST_LABEL_PREFIX));
    return l ? l.slice(TOM_QUEST_LABEL_PREFIX.length) : undefined;
}

/** The label a reporter's confirmation waits under (11_cex2); INCOMING shows it. */
export const AWAITING_CONFIRMATION_LABEL = 'awaiting-confirmation';

/** What an issue file's name says: its product (absent: the quest's own issues) and whether it is the archive. */
export interface IssueFileInfo {
    product?: string;
    archived: boolean;
}

/**
 * `issues[-archived][.<product>].<quest>.todo.yaml` of `quest`, as the API reads the name (an issue items file of that
 * quest; issue files have no `-deleted` sibling); undefined for any other file.
 */
export function issueFileInfo(name: string, quest: string): IssueFileInfo | undefined {
    const file = todoFileNameOf(name);
    if (file.kind !== 'issueItems' || file.quest !== quest || file.sibling === 'deleted') { return undefined; }
    return { archived: file.sibling === 'archived', ...(file.product ? { product: file.product } : {}) };
}

/** A test entry of an issue (`issue.tests[]`). */
export interface IssueTestEntry {
    project: string;
    module?: string;
    ids: string[];
}

/** An issue item as the views show it. */
export interface IssueRow {
    id: string;
    title: string;
    /** The issue's text (for a report from outside, the report quoted with its link). */
    description?: string;
    product?: string;
    /** The `issue` flow's status (`new` when the item carries none). */
    status: string;
    severity: string;
    archived: boolean;
    /** The file it is in (its name). */
    file: string;
    candidate?: string;
    changeItems: string[];
    /** The GitHub report it was accepted from. */
    report?: { repo: string; number: number; url?: string };
    reporter?: string;
    tests: IssueTestEntry[];
    updated?: string;
}

const str = (v: unknown): string | undefined => (typeof v === 'string' && v.trim() !== '' ? v : undefined);
const rec = (v: unknown): Record<string, unknown> | undefined => (v && typeof v === 'object' && !Array.isArray(v) ? v as Record<string, unknown> : undefined);

/** A date field as `YYYY-MM-DD…` text (the reader may give a Date). */
const dateOf = (v: unknown): string | undefined => (v instanceof Date ? v.toISOString().slice(0, 10) : str(v));

/** The `issue` flow's status of an item; `new` without one. */
export function flowStatusOf(item: Record<string, unknown>): string {
    for (const p of Array.isArray(item.processes) ? item.processes : []) {
        const e = rec(p);
        if (e?.process === 'issue' && str(e.status)) { return String(e.status); }
    }
    return 'new';
}

/** Whether an item is an issue item (`item_types` holds `issue`). */
export function isIssueItem(item: Record<string, unknown>): boolean {
    return Array.isArray(item.item_types) && item.item_types.includes('issue');
}

/** The rows of a quest's issue files (`files`: each file's name and parsed items), live ones first, each newest first. */
export function issueRows(files: ReadonlyArray<{ name: string; items: readonly unknown[] }>, quest: string): IssueRow[] {
    const out: IssueRow[] = [];
    for (const f of files) {
        const info = issueFileInfo(f.name, quest);
        if (!info) { continue; }
        for (const raw of f.items) {
            const item = rec(raw);
            if (!item || !str(item.id) || !isIssueItem(item)) { continue; }
            const issue = rec(item.issue) ?? {};
            const report = rec(issue.report);
            const reporter = rec(issue.reporter);
            out.push({
                id: String(item.id),
                title: str(item.title) ?? '',
                ...(str(item.description) ? { description: String(item.description) } : {}),
                ...(str(item.product) ?? info.product ? { product: str(item.product) ?? info.product } : {}),
                status: flowStatusOf(item),
                severity: str(issue.severity) ?? 'normal',
                archived: info.archived,
                file: f.name,
                ...(str(issue.candidate) ? { candidate: String(issue.candidate) } : {}),
                changeItems: Array.isArray(issue.change_items) ? issue.change_items.filter((x): x is string => typeof x === 'string') : [],
                ...(report && str(report.repo) && typeof report.number === 'number'
                    ? { report: { repo: String(report.repo), number: report.number, ...(str(report.url) ? { url: String(report.url) } : {}) } } : {}),
                ...(reporter ? { reporter: str(reporter.login) ?? str(reporter.name) ?? '' } : {}),
                tests: (Array.isArray(issue.tests) ? issue.tests : []).map(rec).filter((t): t is Record<string, unknown> => !!t && !!str(t.project)).map((t) => ({
                    project: String(t.project),
                    ...(str(t.module) ? { module: String(t.module) } : {}),
                    ids: Array.isArray(t.ids) ? t.ids.filter((x): x is string => typeof x === 'string') : [],
                })),
                ...(dateOf(item.updated) ? { updated: dateOf(item.updated) } : {}),
            });
        }
    }
    return out.sort((a, b) => Number(a.archived) - Number(b.archived) || String(b.updated ?? '').localeCompare(String(a.updated ?? '')) || a.id.localeCompare(b.id));
}

/** The first JSON array in issuekit's output (its `--output=json` table, followed by its summary lines); [] when none reads. */
export function firstJsonArray(text: string): unknown[] {
    const start = text.indexOf('[');
    if (start < 0) { return []; }
    let depth = 0;
    let inString = false;
    for (let i = start; i < text.length; i++) {
        const c = text[i];
        if (inString) {
            if (c === '\\') { i++; } else if (c === '"') { inString = false; }
            continue;
        }
        if (c === '"') { inString = true; } else if (c === '[') { depth++; } else if (c === ']') {
            depth--;
            if (depth === 0) {
                try { const v = JSON.parse(text.slice(start, i + 1)); return Array.isArray(v) ? v : []; } catch { return []; }
            }
        }
    }
    return [];
}

/** One row of `issuekit :aggregate --output=json`. */
export interface AggregateRow {
    project: string;
    testId: string;
    issue: string;
    /** Result per testkit run (the run's name sorts by time). */
    results: Record<string, string>;
}

export function aggregateRows(text: string): AggregateRow[] {
    return firstJsonArray(text).map(rec).filter((r): r is Record<string, unknown> => !!r && !!str(r.testId) && !!str(r.issue)).map((r) => ({
        project: str(r.project) ?? '',
        testId: String(r.testId),
        issue: String(r.issue),
        results: Object.fromEntries(Object.entries(rec(r.results) ?? {}).filter(([, v]) => typeof v === 'string')) as Record<string, string>,
    }));
}

/** A test of an issue with its state. */
export interface VerificationTest {
    testId: string;
    project: string;
    module?: string;
    /** The latest run's result as testkit wrote it (e.g. `OK`, `X`, `-`), or `not run`. */
    state: string;
    /** The latest run's name, when one names it. */
    run?: string;
}

export interface VerificationGroup {
    issue: string;
    title: string;
    status: string;
    archived: boolean;
    tests: VerificationTest[];
}

/** The test entries pointing to the issues of `rows`, grouped per issue, with their states from `aggregate`. */
export function verificationGroups(rows: readonly IssueRow[], aggregate: readonly AggregateRow[]): VerificationGroup[] {
    const byTest = new Map(aggregate.map((a) => [a.testId, a]));
    const out: VerificationGroup[] = [];
    for (const r of rows) {
        const tests: VerificationTest[] = [];
        const seen = new Set<string>();
        for (const e of r.tests) {
            for (const id of e.ids) {
                seen.add(id);
                const a = byTest.get(id);
                const runs = a ? Object.keys(a.results).sort() : [];
                const run = runs[runs.length - 1];
                tests.push({ testId: id, project: e.project, ...(e.module ? { module: e.module } : {}), state: run ? a!.results[run] : 'not run', ...(run ? { run } : {}) });
            }
        }
        // A test the scan found for the issue that its entries do not list yet (an `:scan --update` not run).
        for (const a of aggregate) {
            if (a.issue !== r.id || seen.has(a.testId)) { continue; }
            const runs = Object.keys(a.results).sort();
            const run = runs[runs.length - 1];
            tests.push({ testId: a.testId, project: a.project, state: run ? a.results[run] : 'not run', ...(run ? { run } : {}) });
        }
        if (!tests.length && !r.tests.length) { continue; }
        out.push({ issue: r.id, title: r.title, status: r.status, archived: r.archived, tests });
    }
    return out;
}

/** A report of an incoming repository as the provider gives it (`IssueItem` of services/issueProvider.ts, in part). */
export interface IncomingReportInput {
    number: number;
    title: string;
    state: string;
    labels: readonly string[];
    url?: string;
    author?: { name?: string };
    updatedAt?: string;
}

/** A report INCOMING ISSUES lists. */
export interface IncomingRow {
    repo: string;
    number: number;
    title: string;
    author: string;
    url?: string;
    /** The panel's status: the first configured status among its labels, else `open`. */
    status: string;
    awaitingConfirmation: boolean;
    /** Forwarded to this quest from another (`tom-quest:<quest>`). */
    forwarded?: boolean;
    labels: string[];
    updatedAt?: string;
}

/**
 * The reports of `repo` INCOMING lists — open, carrying neither a `tom-issue:<id>` nor the `tom-rejected` label (as
 * `issuekit :incoming`) — with the panel's status (`statuses`: the configured ones, `open` / `closed` aside). With
 * `quest`, a report forwarded to another quest (`tom-quest:<other>`) is left out and one forwarded to `quest` marked.
 */
export function incomingRows(repo: string, reports: readonly IncomingReportInput[], statuses: readonly string[], quest?: string): IncomingRow[] {
    const labelStatuses = statuses.filter((s) => s !== 'open' && s !== 'closed');
    return reports
        .filter((r) => r.state !== 'closed' && !r.labels.some((l) => l.startsWith('tom-issue:') || l === 'tom-rejected'))
        .filter((r) => { const to = forwardedQuestOf(r.labels); return !quest || !to || to === quest; })
        .map((r) => ({
            repo, number: r.number, title: r.title, author: r.author?.name ?? '', ...(r.url ? { url: r.url } : {}),
            status: labelStatuses.find((s) => r.labels.includes(s)) ?? 'open',
            awaitingConfirmation: r.labels.includes(AWAITING_CONFIRMATION_LABEL),
            ...(quest && forwardedQuestOf(r.labels) === quest ? { forwarded: true } : {}),
            labels: [...r.labels],
            ...(r.updatedAt ? { updatedAt: r.updatedAt } : {}),
        }));
}
