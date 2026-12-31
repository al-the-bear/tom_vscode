/**
 * The state of the issue views (collab_execution 11_cex1) and of the Status Page's *Issue flow* section, on ports:
 *
 * - **Intake** ({@link intakeState}): every workspace quest's incoming repositories (utils/issueIntake.ts) from its
 *   `quest.yaml` (`products[].projects`, `issue_intake`) and the composed repos.yaml with each repository's projects
 *   (tomAi_listRepositories `includeProjects`); the repositories two quests claim; the global test repository
 *   (`issuekit: issue_tracking:` / `tests_clone:` of `buildkit_master.yaml`).
 * - **INCOMING ISSUES** ({@link incomingState}): the open reports of this quest's incoming repositories not taken in, read
 *   through the issue provider in batches with a cache (utils/issueViewEngine.ts); a repository whose read fails is greyed.
 * - **ACCEPTED ISSUES** ({@link acceptedState}): the quest's issue items from its issue files, the archive on request.
 * - **ISSUE VERIFICATION** ({@link verificationState}): the items' test entries with their states from issuekit
 *   (`:aggregate -n --output=json`, which writes nothing).
 * - **Unowned repositories** ({@link unownedState}): the repositories of repos.yaml with open reports that no quest takes
 *   in, read on request (they reach GitHub).
 *
 * The live ports: tools/issueViewsLive.ts.
 */

import * as fs from 'fs';
import * as path from 'path';
import { parse as parseYaml } from 'yaml';

import { incomingRepositories, issueIntakeOf, githubRepoOf, unownedRepositories, type IntakeRepository, type IntakeResult } from '../utils/issueIntake';
import { aggregateRows, incomingRows, issueFileInfo, issueRows, verificationGroups, type IncomingReportInput, type IncomingRow, type IssueRow, type VerificationGroup } from '../utils/issueItems';
import { BatchedLoader } from '../utils/issueViewEngine';
import { pomContextForAi } from '../utils/pomContext';
import { readIssueItems, TodoText, type TodoFileRead } from 'tom_aiom_ts_api';

/** What the states read. */
export interface IssueViewsPorts {
    /** The workspace's quests. */
    quests(): string[];
    /** A quest's folder (`_ai/quests/<quest>`), undefined when there is none. */
    questFolder(quest: string): string | undefined;
    /** The composed repos.yaml entries with their remotes and projects. */
    repositories(): Promise<IntakeRepository[]>;
    /** The open reports of a GitHub repository (the issue provider). Throws when it cannot be read. */
    openReports(repo: string): Promise<IncomingReportInput[]>;
    /**
     * The open reports forwarded to `quest` (label `tom-quest:<quest>`) in the repositories of the GitHub accounts
     * `owners` (a GitHub search); absent: none are looked for. Throws when the search cannot run.
     */
    forwardedReports?(quest: string, owners: readonly string[]): Promise<Array<{ repo: string; report: IncomingReportInput }>>;
    /** The issue panel's configured statuses. */
    statuses(): string[];
    /** Run issuekit with `args` in the workspace root; `missing` when the build-tool lookup finds none. */
    issuekit(args: string[]): Promise<{ ok: boolean; output: string; missing?: boolean }>;
    /** `buildkit_master.yaml`'s `issuekit:` section (parsed), and its path. */
    issuekitSettings(): { file?: string; settings: Record<string, unknown> };
}

const readYaml = (file: string): unknown => { try { return parseYaml(fs.readFileSync(file, 'utf8')); } catch { return undefined; } };

/** The parsed `quest.yaml` of `quest`. */
function questRecord(ports: IssueViewsPorts, quest: string): Record<string, unknown> | undefined {
    const folder = ports.questFolder(quest);
    const r = folder ? readYaml(path.join(folder, 'quest.yaml')) : undefined;
    return r && typeof r === 'object' ? r as Record<string, unknown> : undefined;
}

/** The buildkit project ids of a quest's products. */
function productProjects(record: Record<string, unknown> | undefined): string[] {
    const out: string[] = [];
    for (const p of Array.isArray(record?.products) ? record!.products : []) {
        const projects = p && typeof p === 'object' ? (p as Record<string, unknown>).projects : undefined;
        for (const x of Array.isArray(projects) ? projects : []) { if (typeof x === 'string') { out.push(x); } }
    }
    return out;
}

/** The products of `quest` whose projects are in the GitHub repository `repo` (Accept's owning product). */
export async function productsForRepository(ports: IssueViewsPorts, quest: string, repo: string): Promise<string[]> {
    const record = questRecord(ports, quest);
    const inRepo = new Set((await ports.repositories()).filter((r) => githubRepoOf(r.url) === repo).flatMap((r) => r.projects ?? []));
    const out: string[] = [];
    for (const p of Array.isArray(record?.products) ? record!.products : []) {
        const e = p && typeof p === 'object' ? p as Record<string, unknown> : {};
        const projects = Array.isArray(e.projects) ? e.projects.filter((x): x is string => typeof x === 'string') : [];
        if (typeof e.id === 'string' && projects.some((x) => inRepo.has(x))) { out.push(e.id); }
    }
    return out;
}

/** The Status Page's *Issue flow*: every quest's incoming repositories, the refused claims, the global test repository. */
export interface IntakeState {
    intake: IntakeResult;
    /** The test repository and its clone as `buildkit_master.yaml` names them. */
    testRepository?: string;
    testsClone?: string;
    settingsFile?: string;
}

export async function intakeState(ports: IssueViewsPorts): Promise<IntakeState> {
    const quests = ports.quests().map((quest) => {
        const record = questRecord(ports, quest);
        return { quest, projects: productProjects(record), ...issueIntakeOf(record) };
    });
    const intake = incomingRepositories(quests, await ports.repositories());
    const { file, settings } = ports.issuekitSettings();
    const tracking = settings.issue_tracking && typeof settings.issue_tracking === 'object' ? settings.issue_tracking as Record<string, unknown> : {};
    const testRepository = typeof tracking.tests_repo === 'string' ? tracking.tests_repo : undefined;
    const testsClone = typeof settings.tests_clone === 'string' ? settings.tests_clone : undefined;
    return { intake, ...(testRepository ? { testRepository } : {}), ...(testsClone ? { testsClone } : {}), ...(file ? { settingsFile: file } : {}) };
}

/** INCOMING ISSUES of a quest. */
export interface IncomingState {
    quest: string;
    repos: string[];
    rows: IncomingRow[];
    greyed: Array<{ key: string; error: string }>;
    /** Repositories the quest takes in that another quest takes in too: refused, not read. */
    refused: string[];
    statuses: string[];
}

/** The open reports of `quest`'s incoming repositories, read through `loader` (its batches heard in `onPart`). */
export async function incomingState(ports: IssueViewsPorts, quest: string, loader: BatchedLoader<IncomingReportInput[]>, onPart?: (rows: IncomingRow[], greyed: Array<{ key: string; error: string }>) => void): Promise<IncomingState> {
    const { intake } = await intakeState(ports);
    const repos = intake.byQuest[quest] ?? [];
    const statuses = ports.statuses();
    const refused = intake.claimedTwice.filter((c) => c.quests.includes(quest)).map((c) => c.repo);
    const toRows = (values: Array<{ key: string; value: IncomingReportInput[] }>): IncomingRow[] => values.flatMap((v) => incomingRows(v.key, v.value, statuses, quest));
    const result = await loader.loadAll(repos, onPart ? (part) => onPart(toRows(part.values), part.greyed) : undefined);
    const rows = toRows(result.values);
    const greyed = [...result.greyed];
    // Forwarded here (`issuekit :forward`) from repositories this quest does not take in.
    if (ports.forwardedReports) {
        const known = new Set((await ports.repositories()).map((r) => githubRepoOf(r.url)).filter((r): r is string => !!r));
        const owners = [...new Set([...known].map((r) => r.split('/')[0]))].sort();
        try {
            const found = owners.length ? await ports.forwardedReports(quest, owners) : [];
            const seen = new Set(rows.map((r) => `${r.repo}#${r.number}`));
            for (const f of found) {
                if (repos.includes(f.repo) || !known.has(f.repo) || seen.has(`${f.repo}#${f.report.number}`)) { continue; }
                rows.push(...incomingRows(f.repo, [f.report], statuses, quest));
                seen.add(`${f.repo}#${f.report.number}`);
            }
        } catch (e) {
            greyed.push({ key: 'forwarded reports', error: (e as Error).message });
        }
    }
    return { quest, repos, rows, greyed, refused, statuses };
}

/**
 * The product scope of INCOMING ISSUES and ACCEPTED ISSUES in @TOM PRODUCT (release_cycles 10_rcy7): the selected
 * product's issues (an item's `product`, a report's repository holding a project of the product), every issue of the quest
 * with *Whole quest*. A quest without products, or no product selected, shows the whole quest and says so.
 */
export interface IssueProductScope {
    /** The quest's product ids. */
    products: readonly string[];
    /** The selected product (of this quest). */
    selected?: string;
    wholeQuest: boolean;
}

export interface ScopedIssueRows<T> {
    rows: T[];
    scope: { kind: 'product' | 'wholeQuest' | 'noProducts' | 'noSelection'; product?: string; wholeQuest: boolean; others: number };
}

export function scopeIssueRows<T>(rows: readonly T[], productsOf: (row: T) => readonly string[], scope: IssueProductScope): ScopedIssueRows<T> {
    const all = (kind: ScopedIssueRows<T>['scope']['kind']): ScopedIssueRows<T> => ({ rows: [...rows], scope: { kind, ...(scope.selected ? { product: scope.selected } : {}), wholeQuest: scope.wholeQuest, others: 0 } });
    if (!scope.products.length) { return all('noProducts'); }
    if (!scope.selected || !scope.products.includes(scope.selected)) { return all('noSelection'); }
    if (scope.wholeQuest) { return all('wholeQuest'); }
    const kept = rows.filter((r) => productsOf(r).includes(scope.selected!));
    return { rows: kept, scope: { kind: 'product', product: scope.selected, wholeQuest: false, others: rows.length - kept.length } };
}

/** ACCEPTED ISSUES of a quest. */
export interface AcceptedState {
    quest: string;
    rows: IssueRow[];
    archived: boolean;
    /** The issue files read. */
    files: string[];
}

/**
 * The quest's issue files as tom_aiom_ts_api's todos module reads them (`readIssueItems` over the quest folder the ports
 * name, `<_ai>/quests/<folder>`), the archive with `archived`; only the files whose name names the quest, sorted.
 */
function readIssueFiles(ports: IssueViewsPorts, quest: string, archived: boolean): TodoFileRead[] {
    const folder = ports.questFolder(quest);
    if (!folder || !fs.existsSync(folder)) { return []; }
    const context = pomContextForAi(path.dirname(path.dirname(folder)));
    return readIssueItems(context, path.basename(folder), archived ? ['live', 'archived'] : ['live'])
        .files.filter((f) => !!issueFileInfo(path.basename(f.path), quest))
        .sort((a, b) => path.basename(a.path).localeCompare(path.basename(b.path)));
}

/** The quest's issue files (their names), the archive with `archived`. */
export function issueFilesOf(ports: IssueViewsPorts, quest: string, archived: boolean): string[] {
    return readIssueFiles(ports, quest, archived).map((f) => path.basename(f.path));
}

export function acceptedState(ports: IssueViewsPorts, quest: string, archived: boolean): AcceptedState {
    const read = readIssueFiles(ports, quest, archived);
    // Each item as written (the API's text model of the file), so an item the record definition would refuse still shows.
    const parsed = read.map((f) => {
        let items: unknown[] = [];
        try { items = TodoText.parse(f.text).entries.map((e) => e.raw); } catch { items = []; }
        return { name: path.basename(f.path), items };
    });
    return { quest, rows: issueRows(parsed, quest), archived, files: parsed.map((p) => p.name) };
}

/** ISSUE VERIFICATION of a quest. */
export interface VerificationState {
    quest: string;
    groups: VerificationGroup[];
    /** `ok`, `missing` (no issuekit found), or why issuekit gave no states. */
    issuekit: string;
}

export async function verificationState(ports: IssueViewsPorts, quest: string): Promise<VerificationState> {
    const accepted = acceptedState(ports, quest, true);
    const r = await ports.issuekit([':aggregate', '-n', '--output=json']);
    const issuekit = r.missing ? 'missing' : r.ok ? 'ok' : (r.output.split('\n').map((l) => l.trim()).filter(Boolean).pop() ?? 'issuekit failed');
    return { quest, groups: verificationGroups(accepted.rows, r.ok ? aggregateRows(r.output) : []), issuekit };
}

/** The repositories of repos.yaml with open reports that no quest takes in (each read through `loader`). */
export async function unownedState(ports: IssueViewsPorts, loader: BatchedLoader<IncomingReportInput[]>): Promise<{ unowned: string[]; greyed: Array<{ key: string; error: string }> }> {
    const { intake } = await intakeState(ports);
    const candidates = [...new Set((await ports.repositories()).map((r) => githubRepoOf(r.url)).filter((r): r is string => !!r && !intake.owner[r]))].sort();
    const result = await loader.loadAll(candidates);
    const withOpen = result.values.filter((v) => v.value.some((r) => r.state !== 'closed')).map((v) => v.key);
    return { unowned: unownedRepositories(withOpen, intake), greyed: result.greyed };
}

/** The repositories' reports, shared by INCOMING ISSUES and the Status Page's unowned check: 4 at a time, kept 2 minutes. */
let reportsLoader: BatchedLoader<IncomingReportInput[]> | undefined;

export function issueReportsLoader(ports: IssueViewsPorts): BatchedLoader<IncomingReportInput[]> {
    reportsLoader ??= new BatchedLoader({ load: (repo) => ports.openReports(repo), batchSize: 4, ttlMs: 120_000 });
    return reportsLoader;
}
