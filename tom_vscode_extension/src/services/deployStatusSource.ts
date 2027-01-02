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
    deployFilterOptions, filterDeployStatus, parseDeployPlan, parseDeployStatus, validDeployFilters,
    type DeployFilterOptions, type DeployPlan, type DeployFilters, type DeployProductView, type DeployStatus,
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
    /** Read with `--probe`: the health of the deployed units was checked (*Check health*). */
    probed?: boolean;
}

/** The arguments of the status call. */
export function deployStatusArgs(quest: string, opts: { probe?: boolean } = {}): string[] {
    // --probe: the live checks (hosts, the deployed units' readiness), the view's *Check health* (model.md § 11.1).
    return [':status', '--json', '--quest', quest, ...(opts.probe ? ['--probe'] : [])];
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
export async function readDeployStatus(o: { quest: string; tool: ToolLookup; runner: DeploykitRunner; cwd: string; probe?: boolean }): Promise<DeployStatusRead> {
    if (o.tool.source === 'missing' || !o.tool.path) {
        return fixture(o.quest, `deploykit was not found (looked at: ${o.tool.searched.join('; ') || 'nowhere'})`);
    }
    const binary = o.tool.path;
    let run: { exitCode: number; stdout: string; stderr: string };
    try {
        run = await o.runner(binary, deployStatusArgs(o.quest, { probe: o.probe }), o.cwd);
    } catch (e) {
        return { source: 'deploykit', binary, problems: [], error: `deploykit :status did not run: ${(e as Error).message}` };
    }
    const parsed = parseDeployStatus(run.stdout.trim());
    if (parsed.error) {
        return { source: 'deploykit', binary, problems: parsed.problems, error: `${parsed.error.code}: ${parsed.error.message}` };
    }
    if (parsed.status) {
        return { source: 'deploykit', binary, status: parsed.status, problems: parsed.problems, ...(o.probe ? { probed: true } : {}) };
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

/** What a plan call asks (model.md § 11.1). */
export interface DeployPlanRequest { quest: string; product: string; target: string; action: string; environment?: string; release?: string }

/** The arguments of the plan call. */
export function deployPlanArgs(r: DeployPlanRequest): string[] {
    return [
        // A product's action (release-pipeline) names no target: --target is left out (tom_deploy dpfound14 defines it).
        ':plan', '--json', '--quest', r.quest, '--product', r.product, ...(r.target ? ['--target', r.target] : []), '--action', r.action,
        ...(r.environment ? ['--environment', r.environment] : []), ...(r.release ? ['--release', r.release] : []),
    ];
}

/**
 * The plan of an action (`deploykit :plan --json`, model.md § 11.4): the plan, or why there is none — no deploykit,
 * deploykit's own error, an answer this view cannot read. No fixture here: a start is never confirmed on an
 * example.
 */
export async function readDeployPlan(o: { request: DeployPlanRequest; tool: ToolLookup; runner: DeploykitRunner; cwd: string }): Promise<{ plan?: DeployPlan; error?: string }> {
    if (o.tool.source === 'missing' || !o.tool.path) { return { error: 'deploykit was not found: the plan of this action cannot be shown, so it is not started' }; }
    let run: { exitCode: number; stdout: string; stderr: string };
    try {
        run = await o.runner(o.tool.path, deployPlanArgs(o.request), o.cwd);
    } catch (e) {
        return { error: `deploykit :plan did not run: ${(e as Error).message}` };
    }
    const parsed = parseDeployPlan(run.stdout.trim());
    if (parsed.error) { return { error: `${parsed.error.code}: ${parsed.error.message}` }; }
    if (!parsed.plan) { return { error: `deploykit :plan answered no plan (exit ${run.exitCode}: ${firstLine(run.stderr) || firstLine(run.stdout) || parsed.problems[0] || 'nothing'})` }; }
    if (parsed.problems.length) { return { error: `deploykit :plan answered what this view cannot read: ${parsed.problems.join('; ')}` }; }
    return { plan: parsed.plan };
}

/** The arguments of the prepare call (model.md § 11.5). */
export function deployPrepareArgs(quest: string, product: string): string[] {
    return [':setup', '--prepare', '--json', '--quest', quest, '--product', product];
}

/**
 * Prepare a product (`deploykit :setup --prepare --json`, model.md § 11.5): the start of its project setup, or why
 * there is none.
 */
export async function readDeployPrepare(o: { quest: string; product: string; tool: ToolLookup; runner: DeploykitRunner; cwd: string }): Promise<{ start?: { quest: string; todo: string; process: string; run: string }; error?: string }> {
    if (o.tool.source === 'missing' || !o.tool.path) { return { error: 'deploykit was not found' }; }
    let run: { exitCode: number; stdout: string; stderr: string };
    try {
        run = await o.runner(o.tool.path, deployPrepareArgs(o.quest, o.product), o.cwd);
    } catch (e) {
        return { error: `deploykit :setup --prepare did not run: ${(e as Error).message}` };
    }
    let answer: { error?: { code?: string; message?: string }; start?: { quest?: unknown; todo?: unknown; process?: unknown; run?: unknown } };
    try { answer = JSON.parse(run.stdout.trim()); } catch { return { error: `deploykit :setup --prepare answered no JSON (exit ${run.exitCode}: ${firstLine(run.stderr) || firstLine(run.stdout) || 'nothing'})` }; }
    if (answer.error) { return { error: `${answer.error.code ?? 'failed'}: ${answer.error.message ?? ''}` }; }
    const st = answer.start;
    const text = (v: unknown): v is string => typeof v === 'string' && v !== '';
    if (!st || !text(st.quest) || !text(st.todo) || !text(st.process) || !text(st.run)) { return { error: 'deploykit :setup --prepare answered no start (quest, todo, process, run)' }; }
    return { start: { quest: st.quest, todo: st.todo, process: st.process, run: st.run } };
}

/** An open or failed process item of a run todo: what the view shows as a target's or setup's progress. */
export interface DeployProgressRow { itemId: string; todo: string; process: string; run: string; status: string; prompts: number; hold?: string }

/** The queue items the progress reads (PromptQueueManager's items). */
export interface DeployQueueItem {
    id: string;
    status: string;
    run?: string;
    process?: { id: string; todo: string };
    processProgress?: { status?: string; prompts?: number };
    processHold?: { kind: string; text: string };
}

/** The run todos a status answer starts actions on (`start.todo` of every action). */
export function statusTodos(status: DeployStatus | undefined): Set<string> {
    const out = new Set<string>();
    for (const p of status?.products ?? []) {
        for (const a of [...p.actions, ...p.setup.project.actions, ...p.setup.common.actions, ...p.targets.flatMap((t) => t.actions)]) {
            if (a.start?.todo) { out.add(a.start.todo); }
        }
    }
    return out;
}

/** A todo reference without its quest (`<quest>/<id>` or `<id>`). */
const bareTodo = (todo: string): string => todo.slice(todo.lastIndexOf('/') + 1);

/**
 * The process items on the answer's run todos that are still open (not sent, not finished or aborted) or failed
 * (`error`), in queue order: the view shows them as the progress of the target or setup whose actions start on that
 * todo.
 */
export function deployProgressRows(items: readonly DeployQueueItem[], todos: ReadonlySet<string>): DeployProgressRow[] {
    return items.filter((i) => i.process && todos.has(bareTodo(i.process.todo)) && i.status !== 'sent'
        && i.processProgress?.status !== 'finished' && i.processProgress?.status !== 'aborted')
        .map((i) => ({
            itemId: i.id, todo: bareTodo(i.process!.todo), process: i.process!.id, run: i.run ?? 'default', status: i.status,
            prompts: i.processProgress?.prompts ?? 0, ...(i.processHold ? { hold: `${i.processHold.kind}: ${i.processHold.text}` } : {}),
        }));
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
    /** The open or failed process items of the answer's run todos. */
    progress: DeployProgressRow[];
    /** The answer shown was read with `--probe`: its health values were checked, not `unknown` by default. */
    healthChecked?: boolean;
    /** The last action's line, or why it did not start. */
    message?: string;
    actionError?: string;
}

/** The page's state from a status read and the stored filters (a filter naming nothing of the answer is dropped). */
export function deployPublishState(quest: string | undefined, read: DeployStatusRead | undefined, filters: DeployFilters, progress: readonly DeployProgressRow[] = []): DeployPublishState {
    const empty: DeployFilterOptions = { products: [], environments: [], kinds: [] };
    if (!quest) { return { problems: [], filters: {}, options: empty, products: [], productCount: 0, progress: [], error: 'This window has no quest: DEPLOY AND PUBLISH shows the products of the window\'s quest.' }; }
    if (!read) { return { quest, problems: [], filters: {}, options: empty, products: [], productCount: 0, progress: [] }; }
    const base = {
        quest, source: read.source, problems: read.problems,
        ...(read.note ? { note: read.note } : {}), ...(read.binary ? { binary: read.binary } : {}), ...(read.error ? { error: read.error } : {}),
    };
    if (!read.status) { return { ...base, filters: {}, options: empty, products: [], productCount: 0, progress: [] }; }
    const options = deployFilterOptions(read.status);
    const valid = validDeployFilters(filters, options);
    return {
        ...base, ...(read.status.generated ? { generated: read.status.generated } : {}), ...(read.probed ? { healthChecked: true } : {}),
        filters: valid, options, products: filterDeployStatus(read.status, valid), productCount: read.status.products.length,
        progress: [...progress],
    };
}
