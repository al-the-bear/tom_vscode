/**
 * Where the DEPLOY AND PUBLISH view gets its status: `deploykit :status --json --quest <quest>` (tom_deploy
 * `tom_deploy/doc/model.md` § 11.1), found like the other tools of the binaries layer (services/buildTools.ts
 * resolveTool). Until a deploykit with `:status` is found, the view shows model.md's example answer as a fixture
 * (utils/deployStatusFixture.ts), saying why.
 *
 * - **deploykit found, a status answer:** shown, with the problems where it does not follow the contract.
 * - **deploykit's own error** (exit 1, `{error: {code, message}}`): shown as the error — never replaced by the fixture.
 * - **no deploykit, or no status answer at all** (a deploykit without `:status` prints its usage): the fixture, with
 *   the reason (where it was looked for, or what it answered).
 *
 * vscode-free.
 */

import {
    deployFilterOptions, filterDeployStatus, parseDeployStatus, validDeployFilters,
    type DeployFilterOptions, type DeployFilters, type DeployProductView, type DeployStatus,
} from '../utils/deployStatus';
import { deployStatusFixture } from '../utils/deployStatusFixture';
import type { ToolLookup } from './buildTools';

/** How long a status call may take (model.md § 11.1: up to a few seconds, no host checks without `--probe`). */
export const DEPLOY_STATUS_TIMEOUT_MS = 60_000;

/** Runs deploykit: its exit code and streams; a spawn failure or timeout rejects. */
export type DeploykitRunner = (binary: string, args: string[], cwd: string) => Promise<{ exitCode: number; stdout: string; stderr: string }>;

/** The status the view shows, and where it came from. */
export interface DeployStatusRead {
    source: 'deploykit' | 'fixture';
    status?: DeployStatus;
    /** deploykit's own error, or why it could not be run. */
    error?: string;
    /** Where the answer does not follow the contract. */
    problems: string[];
    /** Why the fixture is shown; the deploykit file when it ran. */
    note?: string;
    binary?: string;
}

/** The arguments of the status call. */
export function deployStatusArgs(quest: string): string[] {
    return [':status', '--json', '--quest', quest];
}

/** The first non-empty line of a text, shortened. */
function firstLine(text: string): string {
    const line = text.split(/\r?\n/).map((l) => l.trim()).find((l) => l) ?? '';
    return line.length > 200 ? `${line.slice(0, 197)}…` : line;
}

/** Whether `stdout` is an answer of deploykit's: a JSON object with a numeric `formatVersion`. */
function isAnswer(stdout: string): boolean {
    try {
        const v = JSON.parse(stdout.trim()) as unknown;
        return typeof v === 'object' && v !== null && typeof (v as { formatVersion?: unknown }).formatVersion === 'number';
    } catch {
        return false;
    }
}

/** The fixture, with the reason it is shown. */
function fixture(quest: string, note: string): DeployStatusRead {
    const parsed = parseDeployStatus(deployStatusFixture(quest));
    return { source: 'fixture', ...(parsed.status ? { status: parsed.status } : {}), problems: parsed.problems, note };
}

/** Read the status of `quest`: deploykit's answer, its error, or the fixture (see the file's head). */
export async function readDeployStatus(o: { quest: string; tool: ToolLookup; runner: DeploykitRunner; cwd: string }): Promise<DeployStatusRead> {
    if (o.tool.source === 'missing' || !o.tool.path) {
        return fixture(o.quest, `deploykit was not found (looked at: ${o.tool.searched.join('; ') || 'nowhere'})`);
    }
    const binary = o.tool.path;
    let run: { exitCode: number; stdout: string; stderr: string };
    try {
        run = await o.runner(binary, deployStatusArgs(o.quest), o.cwd);
    } catch (e) {
        return { source: 'deploykit', binary, problems: [], error: `deploykit :status did not run: ${(e as Error).message}` };
    }
    const parsed = parseDeployStatus(run.stdout.trim());
    if (parsed.error) {
        return { source: 'deploykit', binary, problems: parsed.problems, error: `${parsed.error.code}: ${parsed.error.message}` };
    }
    if (parsed.status) {
        return { source: 'deploykit', binary, status: parsed.status, problems: parsed.problems };
    }
    // An answer of deploykit's own (a JSON object with a formatVersion) that cannot be read — a newer format, no
    // products — is an error to show, not a reason for the fixture.
    if (isAnswer(run.stdout)) {
        return { source: 'deploykit', binary, problems: parsed.problems, error: `deploykit :status answered what this view cannot read: ${parsed.problems.join('; ')}` };
    }
    // No status answer at all: a deploykit that has no `:status` yet (it prints its usage and exits non-zero).
    const said = firstLine(run.stderr) || firstLine(run.stdout) || parsed.problems[0] || 'nothing';
    return fixture(o.quest, `${binary} answered no status (exit ${run.exitCode}: ${said})`);
}

/** What the DEPLOY AND PUBLISH page shows. */
export interface DeployPublishState {
    quest?: string;
    source?: DeployStatusRead['source'];
    note?: string;
    binary?: string;
    generated?: string;
    error?: string;
    problems: string[];
    filters: DeployFilters;
    options: DeployFilterOptions;
    products: DeployProductView[];
    /** Products the answer has before the product filter (the page says when there are none at all). */
    productCount: number;
}

/** The page's state from a status read and the stored filters (a filter naming nothing of the answer is dropped). */
export function deployPublishState(quest: string | undefined, read: DeployStatusRead | undefined, filters: DeployFilters): DeployPublishState {
    const empty: DeployFilterOptions = { products: [], environments: [], kinds: [] };
    if (!quest) { return { problems: [], filters: {}, options: empty, products: [], productCount: 0, error: 'This window has no quest: DEPLOY AND PUBLISH shows the products of the window\'s quest.' }; }
    if (!read) { return { quest, problems: [], filters: {}, options: empty, products: [], productCount: 0 }; }
    const base = {
        quest, source: read.source, problems: read.problems,
        ...(read.note ? { note: read.note } : {}), ...(read.binary ? { binary: read.binary } : {}), ...(read.error ? { error: read.error } : {}),
    };
    if (!read.status) { return { ...base, filters: {}, options: empty, products: [], productCount: 0 }; }
    const options = deployFilterOptions(read.status);
    const valid = validDeployFilters(filters, options);
    return {
        ...base, ...(read.status.generated ? { generated: read.status.generated } : {}),
        filters: valid, options, products: filterDeployStatus(read.status, valid), productCount: read.status.products.length,
    };
}
