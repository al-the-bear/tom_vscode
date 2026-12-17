/**
 * BRANCHES' and BRANCH LOG's models (@TOM COLLAB; the registry and log: services/branchStore.ts, the listing:
 * services/branches.ts `listBranches`).
 *
 * **BRANCHES:** the release branches first — release → repository → `release/<version>` with its worktree beside the
 * main clone — then every other branch the branch service registers, by kind. Per branch: worktree, state, ahead /
 * behind its line's branch, dirty, the last commit, the review state, the lease on it, *behind* (the main clone left
 * behind after its merge, with why) and why its last merge was refused; *removable* once merged.
 *
 * **BRANCH LOG:** newest first, filtered by release, repository and kind; a merge without review shows *review off*
 * with its level (the merge entry's detail, services/branches.ts).
 *
 * Pure: the listing, the log and the lease lookup come in as values.
 */

/** A branch as `listBranches` answers it (services/branches.ts `ListedBranch`). */
export interface ListedBranchLike {
    repository: string;
    branch: string;
    kind: string;
    release?: string;
    worktree: string;
    into: string;
    state: string;
    ahead?: number;
    behind?: number;
    dirty?: boolean;
    lastCommit?: string;
    review: { passed: boolean; checked: boolean; reason?: string };
    updated?: string;
}

/** A BRANCH LOG entry (services/branchStore.ts `BranchLogEntry`). */
export interface BranchLogEntryLike {
    at: string;
    action: string;
    repository: string;
    branch?: string;
    release?: string;
    run: string;
    who: string;
    sha?: string;
    detail?: string;
}

export interface BranchRow {
    repository: string;
    branch: string;
    kind: string;
    release?: string;
    worktree: string;
    into: string;
    state: string;
    ahead?: number;
    behind?: number;
    dirty: boolean;
    lastCommit?: string;
    /** `passed`, `not checked`, `review off (…)`, or `not passed: <why>`. */
    review: string;
    reviewPassed: boolean;
    lease?: string;
    /** The main clone stayed behind after the branch's merge: why. */
    behindAfterMerge?: string;
    /** Why its last merge was refused (no later step of it since). */
    refused?: string;
    removable: boolean;
}

export interface BranchesModel {
    releases: Array<{ release: string; repositories: Array<{ repository: string; branches: BranchRow[] }> }>;
    other: Array<{ kind: string; branches: BranchRow[] }>;
}

export interface BranchesInput {
    branches: readonly ListedBranchLike[];
    log: readonly BranchLogEntryLike[];
    /** Who holds a lease on the branch, as text; undefined when nobody does (or the table is not read). */
    leaseOf?(b: ListedBranchLike): string | undefined;
}

function reviewText(r: ListedBranchLike['review']): string {
    if (!r.checked) { return 'not checked'; }
    if (r.passed) { return r.reason ?? 'passed'; }
    return `not passed${r.reason ? `: ${r.reason}` : ''}`;
}

/** The latest log entry matching `pred`, by time. */
function latest(log: readonly BranchLogEntryLike[], pred: (e: BranchLogEntryLike) => boolean): BranchLogEntryLike | undefined {
    let found: BranchLogEntryLike | undefined;
    for (const e of log) { if (pred(e) && (!found || e.at >= found.at)) { found = e; } }
    return found;
}

function rowOf(input: BranchesInput, b: ListedBranchLike): BranchRow {
    const own = (e: BranchLogEntryLike): boolean => e.repository === b.repository && e.branch === b.branch;
    // Refused: the last entry of the branch is a refusal.
    const last = latest(input.log, own);
    const refused = last?.action === 'refuse' ? last.detail ?? 'refused' : undefined;
    // Behind: after the branch's merge, the main clone's fast-forward of its line's branch failed, and none followed.
    const merged = latest(input.log, (e) => own(e) && e.action === 'merge' && (e.detail ?? '').startsWith('merged into'));
    const ff = merged ? latest(input.log, (e) => e.repository === b.repository && e.branch === b.into && (e.action === 'fast-forward' || e.action === 'fast-forward-failed') && e.at >= merged.at) : undefined;
    const lease = input.leaseOf?.(b);
    return {
        repository: b.repository, branch: b.branch, kind: b.kind, ...(b.release ? { release: b.release } : {}), worktree: b.worktree, into: b.into, state: b.state,
        ...(b.ahead !== undefined ? { ahead: b.ahead } : {}), ...(b.behind !== undefined ? { behind: b.behind } : {}), dirty: !!b.dirty,
        ...(b.lastCommit ? { lastCommit: b.lastCommit } : {}),
        review: reviewText(b.review), reviewPassed: b.review.passed,
        ...(lease ? { lease } : {}),
        ...(ff?.action === 'fast-forward-failed' ? { behindAfterMerge: ff.detail ?? 'the main clone was not fast-forwarded' } : {}),
        ...(refused ? { refused } : {}),
        removable: b.state === 'merged',
    };
}

/** BRANCHES' model: release branches first (by release, repository), then the other kinds. */
export function buildBranchesView(input: BranchesInput): BranchesModel {
    const releases = new Map<string, Map<string, BranchRow[]>>();
    const other = new Map<string, BranchRow[]>();
    const sorted = [...input.branches].sort((a, b) => `${a.repository}\u0000${a.branch}`.localeCompare(`${b.repository}\u0000${b.branch}`));
    for (const b of sorted) {
        const row = rowOf(input, b);
        if (b.kind === 'release' && b.release) {
            const repos = releases.get(b.release) ?? new Map<string, BranchRow[]>();
            repos.set(b.repository, [...(repos.get(b.repository) ?? []), row]);
            releases.set(b.release, repos);
        } else {
            other.set(b.kind, [...(other.get(b.kind) ?? []), row]);
        }
    }
    return {
        releases: [...releases.entries()].sort((a, b) => a[0].localeCompare(b[0]))
            .map(([release, repos]) => ({ release, repositories: [...repos.entries()].map(([repository, branches]) => ({ repository, branches })) })),
        other: [...other.entries()].sort((a, b) => a[0].localeCompare(b[0])).map(([kind, branches]) => ({ kind, branches })),
    };
}

export interface BranchLogFilter {
    release?: string;
    repository?: string;
    kind?: string;
}

export interface BranchLogRow extends BranchLogEntryLike {
    kind: string;
    /** `review off (…)` of a merge without review. */
    reviewOff?: string;
}

export interface BranchLogModel {
    entries: BranchLogRow[];
    filters: { releases: string[]; repositories: string[]; kinds: string[]; selected: BranchLogFilter };
}

/** A log entry's kind: its branch's in the registry, else `release` for a `release/…` branch, else `other`. */
function kindOf(e: BranchLogEntryLike, branches: readonly ListedBranchLike[]): string {
    const rec = branches.find((b) => b.repository === e.repository && b.branch === e.branch);
    if (rec) { return rec.kind; }
    return e.release || e.branch?.startsWith('release/') ? 'release' : 'other';
}

/** BRANCH LOG's model: newest first, filtered; at most `limit` entries (default 200). */
export function buildBranchLogView(log: readonly BranchLogEntryLike[], branches: readonly ListedBranchLike[], filter: BranchLogFilter = {}, limit = 200): BranchLogModel {
    const rows: BranchLogRow[] = log.map((e) => {
        const off = e.action === 'merge' ? /review off \(.*\)$/.exec(e.detail ?? '')?.[0] : undefined;
        return { ...e, kind: kindOf(e, branches), ...(off ? { reviewOff: off } : {}) };
    });
    const uniq = (xs: Array<string | undefined>): string[] => [...new Set(xs.filter((x): x is string => !!x))].sort();
    const entries = rows
        .filter((e) => (!filter.release || e.release === filter.release) && (!filter.repository || e.repository === filter.repository) && (!filter.kind || e.kind === filter.kind))
        .sort((a, b) => b.at.localeCompare(a.at)).slice(0, limit);
    return { entries, filters: { releases: uniq(rows.map((e) => e.release)), repositories: uniq(rows.map((e) => e.repository)), kinds: uniq(rows.map((e) => e.kind)), selected: { ...filter } } };
}
