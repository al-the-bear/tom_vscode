/**
 * The status answer of `deploykit :status --json` (tom_deploy `tom_deploy/doc/model.md` § 11.2 – 11.3) as the
 * DEPLOY AND PUBLISH view reads it: the types, a checking parser, and the view's filters (by product, environment and
 * target kind). deploykit decides everything — states, reasons, actions; the view only presents the answer (tom_deploy
 * PL-2), so nothing here computes a state.
 *
 * vscode-free.
 */

/** The format version this reader understands; a higher one is refused (model.md § 12). */
export const DEPLOY_STATUS_FORMAT_VERSION = 1;

export const DEPLOY_SETUP_STATES = ['not-started', 'in-progress', 'done', 'needs-rerun'] as const;
export type DeploySetupState = typeof DEPLOY_SETUP_STATES[number];

export const DEPLOY_TARGET_STATES = ['running', 'not-set-up', 'invalid', 'ready'] as const;
export type DeployTargetState = typeof DEPLOY_TARGET_STATES[number];

/** The areas, in the order the view groups targets. */
export const DEPLOY_AREAS = ['packaging', 'deployment', 'publishing'] as const;
export type DeployArea = typeof DEPLOY_AREAS[number];

export interface DeployReason { code: string; message: string; field?: string }

/** What an action starts: a process item on a run todo in a hidden lane (model.md § 11.3). */
export interface DeployStart { quest: string; todo: string; process: string; run: string; variables?: Record<string, string> }

export interface DeployAction {
    id: string;
    label: string;
    start?: DeployStart;
    open?: { file: string };
    environments?: string[];
    releases?: string[];
    confirmPlan?: boolean;
    variables?: Record<string, string>;
}

export interface DeploySetupEntry { state: DeploySetupState; completed?: string; reasons: DeployReason[]; actions: DeployAction[] }

export interface DeployLastRun { run: string; action: string; outcome: string; ended?: string; environment?: string; version?: string }

export interface DeployTarget {
    target: string;
    kind: string;
    title: string;
    area: DeployArea;
    units: string[];
    state: DeployTargetState;
    stale: boolean;
    reasons: DeployReason[];
    dependsOn: string[];
    last: DeployLastRun | null;
    actions: DeployAction[];
}

export interface DeployedUnit { unit: string; version?: string; release?: string; at?: string; by?: string; health: string; drift: string[] }

export interface DeployEnvironment { environment: string; profile: string; target?: string; units: DeployedUnit[] }

/**
 * A release revision: where it went, and its manifest (`manifest`, workspace-relative, when the answer names it — the
 * view opens only a manifest the answer names).
 */
export interface DeployRelease { version: string; created?: string; tag?: string; manifest?: string; deployedTo: string[]; publishedTo: string[] }

export interface DeployProduct {
    product: string;
    title: string;
    configuration: { location: string; path?: string; available: boolean };
    setup: { project: DeploySetupEntry; common: DeploySetupEntry };
    targets: DeployTarget[];
    environments: DeployEnvironment[];
    releases: DeployRelease[];
    actions: DeployAction[];
}

export interface DeployStatus { formatVersion: number; quest: string; generated?: string; products: DeployProduct[] }

/** What {@link parseDeployStatus} answers: the status (when it could be read), deploykit's own error, and the problems found. */
export interface DeployStatusParse {
    status?: DeployStatus;
    /** The command itself failed (exit 1, model.md § 11.1): `{error: {code, message}}`. */
    error?: { code: string; message: string };
    /** Where the answer does not follow the contract, each with its place (`products[0].targets[1].state: …`). */
    problems: string[];
}

type Obj = Record<string, unknown>;
const isObj = (v: unknown): v is Obj => typeof v === 'object' && v !== null && !Array.isArray(v);

/** A reader that records a problem for every value that does not fit and answers a usable default. */
class Reader {
    readonly problems: string[] = [];

    problem(at: string, message: string): void { this.problems.push(`${at}: ${message}`); }

    text(o: Obj, key: string, at: string, opts: { optional?: boolean } = {}): string | undefined {
        const v = o[key];
        if (v === undefined || v === null) {
            if (!opts.optional) { this.problem(`${at}.${key}`, 'required'); }
            return undefined;
        }
        if (typeof v !== 'string') { this.problem(`${at}.${key}`, 'a text'); return undefined; }
        return v;
    }

    bool(o: Obj, key: string, at: string): boolean {
        const v = o[key];
        if (v === undefined) { return false; }
        if (typeof v !== 'boolean') { this.problem(`${at}.${key}`, 'true or false'); return false; }
        return v;
    }

    texts(o: Obj, key: string, at: string): string[] {
        const v = o[key];
        if (v === undefined || v === null) { return []; }
        if (!Array.isArray(v)) { this.problem(`${at}.${key}`, 'a list'); return []; }
        return v.filter((x, i) => (typeof x === 'string' ? true : (this.problem(`${at}.${key}[${i}]`, 'a text'), false))) as string[];
    }

    list(o: Obj, key: string, at: string): Obj[] {
        const v = o[key];
        if (v === undefined || v === null) { return []; }
        if (!Array.isArray(v)) { this.problem(`${at}.${key}`, 'a list'); return []; }
        return v.filter((x, i) => (isObj(x) ? true : (this.problem(`${at}.${key}[${i}]`, 'an object'), false))) as Obj[];
    }

    oneOf<T extends string>(o: Obj, key: string, at: string, values: readonly T[], fallback: T): T {
        const v = this.text(o, key, at);
        if (v === undefined) { return fallback; }
        if (!(values as readonly string[]).includes(v)) { this.problem(`${at}.${key}`, `"${v}" is none of ${values.join(', ')}`); return fallback; }
        return v as T;
    }

    variables(o: Obj, key: string, at: string): Record<string, string> | undefined {
        const v = o[key];
        if (v === undefined) { return undefined; }
        if (!isObj(v)) { this.problem(`${at}.${key}`, 'an object of texts'); return undefined; }
        const out: Record<string, string> = {};
        for (const [k, x] of Object.entries(v)) {
            if (typeof x === 'string') { out[k] = x; } else { this.problem(`${at}.${key}.${k}`, 'a text'); }
        }
        return out;
    }
}

function readReasons(r: Reader, o: Obj, at: string): DeployReason[] {
    return r.list(o, 'reasons', at).map((x, i) => {
        const here = `${at}.reasons[${i}]`;
        const field = r.text(x, 'field', here, { optional: true });
        return { code: r.text(x, 'code', here) ?? '', message: r.text(x, 'message', here) ?? '', ...(field ? { field } : {}) };
    });
}

function readAction(r: Reader, x: Obj, at: string): DeployAction {
    const action: DeployAction = { id: r.text(x, 'id', at) ?? '', label: r.text(x, 'label', at) ?? '' };
    if (isObj(x.start)) {
        const s = x.start;
        const here = `${at}.start`;
        const variables = r.variables(s, 'variables', here);
        action.start = {
            quest: r.text(s, 'quest', here) ?? '', todo: r.text(s, 'todo', here) ?? '', process: r.text(s, 'process', here) ?? '', run: r.text(s, 'run', here) ?? '',
            ...(variables ? { variables } : {}),
        };
    } else if (x.start !== undefined) {
        r.problem(`${at}.start`, 'an object');
    }
    if (isObj(x.open)) {
        const file = r.text(x.open, 'file', `${at}.open`);
        if (file) { action.open = { file }; }
    } else if (x.open !== undefined) {
        r.problem(`${at}.open`, 'an object');
    }
    if (!action.start && !action.open) { r.problem(at, 'an action starts a process (start) or opens a file (open)'); }
    if (x.environments !== undefined) { action.environments = r.texts(x, 'environments', at); }
    if (x.releases !== undefined) { action.releases = r.texts(x, 'releases', at); }
    if (x.confirmPlan !== undefined) { action.confirmPlan = r.bool(x, 'confirmPlan', at); }
    const variables = r.variables(x, 'variables', at);
    if (variables) { action.variables = variables; }
    return action;
}

const readActions = (r: Reader, o: Obj, at: string): DeployAction[] => r.list(o, 'actions', at).map((x, i) => readAction(r, x, `${at}.actions[${i}]`));

function readSetup(r: Reader, o: Obj, key: 'project' | 'common', at: string): DeploySetupEntry {
    const here = `${at}.${key}`;
    const x = o[key];
    if (!isObj(x)) { r.problem(here, 'required'); return { state: 'not-started', reasons: [], actions: [] }; }
    const completed = r.text(x, 'completed', here, { optional: true });
    return { state: r.oneOf(x, 'state', here, DEPLOY_SETUP_STATES, 'not-started'), ...(completed ? { completed } : {}), reasons: readReasons(r, x, here), actions: readActions(r, x, here) };
}

function readLast(r: Reader, x: unknown, at: string): DeployLastRun | null {
    if (x === null || x === undefined) { return null; }
    if (!isObj(x)) { r.problem(at, 'an object or null'); return null; }
    const last: DeployLastRun = { run: r.text(x, 'run', at) ?? '', action: r.text(x, 'action', at) ?? '', outcome: r.text(x, 'outcome', at) ?? '' };
    for (const key of ['ended', 'environment', 'version'] as const) {
        const v = r.text(x, key, at, { optional: true });
        if (v) { last[key] = v; }
    }
    return last;
}

function readTarget(r: Reader, x: Obj, at: string): DeployTarget {
    return {
        target: r.text(x, 'target', at) ?? '', kind: r.text(x, 'kind', at) ?? '', title: r.text(x, 'title', at) ?? '',
        area: r.oneOf(x, 'area', at, DEPLOY_AREAS, 'deployment'), units: r.texts(x, 'units', at),
        state: r.oneOf(x, 'state', at, DEPLOY_TARGET_STATES, 'invalid'), stale: r.bool(x, 'stale', at),
        reasons: readReasons(r, x, at), dependsOn: r.texts(x, 'dependsOn', at), last: readLast(r, x.last, `${at}.last`), actions: readActions(r, x, at),
    };
}

function readEnvironment(r: Reader, x: Obj, at: string): DeployEnvironment {
    const target = r.text(x, 'target', at, { optional: true });
    return {
        environment: r.text(x, 'environment', at) ?? '', profile: r.text(x, 'profile', at) ?? '', ...(target ? { target } : {}),
        units: r.list(x, 'units', at).map((u, i) => {
            const here = `${at}.units[${i}]`;
            const unit: DeployedUnit = { unit: r.text(u, 'unit', here) ?? '', health: r.text(u, 'health', here, { optional: true }) ?? 'unknown', drift: r.texts(u, 'drift', here) };
            for (const key of ['version', 'release', 'at', 'by'] as const) {
                const v = r.text(u, key, here, { optional: true });
                if (v) { unit[key] = v; }
            }
            return unit;
        }),
    };
}

function readProduct(r: Reader, x: Obj, at: string): DeployProduct {
    const c = isObj(x.configuration) ? x.configuration : (r.problem(`${at}.configuration`, 'required'), {});
    const path = r.text(c, 'path', `${at}.configuration`, { optional: true });
    const setup = isObj(x.setup) ? x.setup : (r.problem(`${at}.setup`, 'required'), {});
    return {
        product: r.text(x, 'product', at) ?? '', title: r.text(x, 'title', at, { optional: true }) ?? r.text(x, 'product', at, { optional: true }) ?? '',
        configuration: { location: r.text(c, 'location', `${at}.configuration`) ?? '', ...(path ? { path } : {}), available: c.available !== false },
        setup: { project: readSetup(r, setup, 'project', `${at}.setup`), common: readSetup(r, setup, 'common', `${at}.setup`) },
        targets: r.list(x, 'targets', at).map((t, i) => readTarget(r, t, `${at}.targets[${i}]`)),
        environments: r.list(x, 'environments', at).map((e, i) => readEnvironment(r, e, `${at}.environments[${i}]`)),
        releases: r.list(x, 'releases', at).map((v, i) => {
            const here = `${at}.releases[${i}]`;
            const created = r.text(v, 'created', here, { optional: true });
            const tag = r.text(v, 'tag', here, { optional: true });
            const manifest = r.text(v, 'manifest', here, { optional: true });
            return { version: r.text(v, 'version', here) ?? '', ...(created ? { created } : {}), ...(tag ? { tag } : {}), ...(manifest ? { manifest } : {}), deployedTo: r.texts(v, 'deployedTo', here), publishedTo: r.texts(v, 'publishedTo', here) };
        }),
        actions: readActions(r, x, at),
    };
}

/**
 * Read a status answer (the parsed JSON, or its text). It answers what it could read, with a problem for every value
 * that does not follow the contract; a higher `formatVersion` or an answer that is no status is not read at all.
 */
export function parseDeployStatus(input: unknown): DeployStatusParse {
    let json = input;
    if (typeof input === 'string') {
        try { json = JSON.parse(input); } catch (e) { return { problems: [`the answer is no JSON: ${(e as Error).message}`] }; }
    }
    if (!isObj(json)) { return { problems: ['the answer is no JSON object'] }; }
    const r = new Reader();
    const version = json.formatVersion;
    if (typeof version !== 'number') { return { problems: ['formatVersion: required'] }; }
    if (version > DEPLOY_STATUS_FORMAT_VERSION) {
        return { problems: [`formatVersion ${version} is newer than this view reads (${DEPLOY_STATUS_FORMAT_VERSION}): update the Tom AI extension`] };
    }
    if (isObj(json.error)) {
        return { error: { code: r.text(json.error, 'code', 'error') ?? 'failed', message: r.text(json.error, 'message', 'error') ?? '' }, problems: r.problems };
    }
    if (!Array.isArray(json.products)) { return { problems: ['products: required (a list)'] }; }
    const generated = r.text(json, 'generated', '', { optional: true });
    const status: DeployStatus = {
        formatVersion: version, quest: r.text(json, 'quest', '') ?? '', ...(generated ? { generated } : {}),
        products: r.list(json, 'products', '').map((p, i) => readProduct(r, p, `products[${i}]`)),
    };
    return { status, problems: r.problems.map((p) => p.replace(/^\./, '')) };
}

// ---- the view's filters ---------------------------------------------------------------------------------------------

/** The filters; an unset one keeps everything. */
export interface DeployFilters { product?: string; environment?: string; kind?: string }

/** What the filters can choose from: every product, environment and target kind of the answer. */
export interface DeployFilterOptions { products: Array<{ id: string; title: string }>; environments: string[]; kinds: string[] }

/** The environments a target is about: those its actions may go into, and the one of its last run. */
export function targetEnvironments(t: DeployTarget): string[] {
    const out = new Set<string>();
    for (const a of t.actions) { for (const e of a.environments ?? []) { out.add(e); } }
    if (t.last?.environment) { out.add(t.last.environment); }
    return [...out];
}

export function deployFilterOptions(status: DeployStatus): DeployFilterOptions {
    const environments = new Set<string>();
    const kinds = new Set<string>();
    for (const p of status.products) {
        for (const e of p.environments) { environments.add(e.environment); }
        for (const t of p.targets) {
            kinds.add(t.kind);
            for (const e of targetEnvironments(t)) { environments.add(e); }
        }
    }
    return {
        products: status.products.map((p) => ({ id: p.product, title: p.title || p.product })),
        environments: [...environments].sort(), kinds: [...kinds].sort(),
    };
}

/** The filters that still name something of `options` (a product, environment or kind no longer there is dropped). */
export function validDeployFilters(filters: DeployFilters, options: DeployFilterOptions): DeployFilters {
    const out: DeployFilters = {};
    if (filters.product && options.products.some((p) => p.id === filters.product)) { out.product = filters.product; }
    if (filters.environment && options.environments.includes(filters.environment)) { out.environment = filters.environment; }
    if (filters.kind && options.kinds.includes(filters.kind)) { out.kind = filters.kind; }
    return out;
}

/** A product as the view shows it: its targets grouped by area, in the areas' order, after the filters. */
export interface DeployProductView extends Omit<DeployProduct, 'targets'> {
    groups: Array<{ area: DeployArea; targets: DeployTarget[] }>;
    /** How many targets the filters left out. */
    hiddenTargets: number;
}

/**
 * The products after the filters: the product filter keeps one product; the kind filter keeps the targets of that
 * kind; the environment filter keeps the targets about that environment ({@link targetEnvironments}) and that
 * environment's deployments. A product's setup is always shown.
 */
export function filterDeployStatus(status: DeployStatus, filters: DeployFilters): DeployProductView[] {
    return status.products.filter((p) => !filters.product || p.product === filters.product).map((p) => {
        const targets = p.targets.filter((t) => (!filters.kind || t.kind === filters.kind)
            && (!filters.environment || targetEnvironments(t).includes(filters.environment)));
        const { targets: _all, ...rest } = p;
        return {
            ...rest,
            environments: filters.environment ? p.environments.filter((e) => e.environment === filters.environment) : p.environments,
            groups: DEPLOY_AREAS.map((area) => ({ area, targets: targets.filter((t) => t.area === area) })).filter((g) => g.targets.length > 0),
            hiddenTargets: p.targets.length - targets.length,
        };
    });
}

// ---- actions ----------------------------------------------------------------------------------------------------------

/** Where an action is listed: on a product, its project or common setup, or a target. */
export type DeployActionScope = 'product' | 'project' | 'common' | 'target';

/** An action the page asks for, by where it is listed and its id; the host looks it up in the answer it holds. */
export interface DeployActionRef { product: string; scope: DeployActionScope; target?: string; action: string }

/**
 * The action `ref` names, as the answer lists it — undefined when the answer lists no such action there. The view
 * starts only what this finds: an action deploykit does not list is never offered, and a page message naming one is
 * refused.
 */
export function findDeployAction(status: DeployStatus | undefined, ref: DeployActionRef): DeployAction | undefined {
    const p = status?.products.find((x) => x.product === ref.product);
    if (!p) { return undefined; }
    const list = ref.scope === 'product' ? p.actions
        : ref.scope === 'project' ? p.setup.project.actions
            : ref.scope === 'common' ? p.setup.common.actions
                : p.targets.find((t) => t.target === ref.target)?.actions;
    return list?.find((a) => a.id === ref.action);
}

/**
 * The chat variables an action's process item gets (model.md § 11.3): the start's own, the action's, then
 * `deploy-action` and, when picked, `deploy-environment` and `deploy-release`.
 */
export function deployActionVariables(action: DeployAction, picked: { environment?: string; release?: string }): Record<string, string> {
    /* eslint-disable @typescript-eslint/naming-convention -- the chat variables' names */
    return {
        ...(action.start?.variables ?? {}), ...(action.variables ?? {}),
        'deploy-action': action.id,
        ...(picked.environment ? { 'deploy-environment': picked.environment } : {}),
        ...(picked.release ? { 'deploy-release': picked.release } : {}),
    };
    /* eslint-enable @typescript-eslint/naming-convention */
}

/** The run todos of a target or setup: the todos its actions start on (what its open process items run on). */
export function actionTodos(actions: readonly DeployAction[]): string[] {
    return [...new Set(actions.map((a) => a.start?.todo).filter((t): t is string => !!t))];
}

// ---- the plan answer (model.md § 11.4) ------------------------------------------------------------------------------

export interface DeployPlanStep { target: string; action: string; why: string; detail: string }

export interface DeployPlan {
    product: string;
    /** '' for a product's plan (`target: null` in the answer). */
    target: string;
    action: string;
    environment?: string;
    release?: string;
    allowed: boolean;
    reasons: DeployReason[];
    steps: DeployPlanStep[];
    confirmations: Array<{ id: string; text: string }>;
}

/** Read a plan answer like {@link parseDeployStatus}: the plan, deploykit's own error, the problems. */
export function parseDeployPlan(input: unknown): { plan?: DeployPlan; error?: { code: string; message: string }; problems: string[] } {
    let json = input;
    if (typeof input === 'string') {
        try { json = JSON.parse(input); } catch (e) { return { problems: [`the answer is no JSON: ${(e as Error).message}`] }; }
    }
    if (!isObj(json)) { return { problems: ['the answer is no JSON object'] }; }
    const version = json.formatVersion;
    if (typeof version !== 'number') { return { problems: ['formatVersion: required'] }; }
    if (version > DEPLOY_STATUS_FORMAT_VERSION) {
        return { problems: [`formatVersion ${version} is newer than this view reads (${DEPLOY_STATUS_FORMAT_VERSION}): update the Tom AI extension`] };
    }
    const r = new Reader();
    if (isObj(json.error)) {
        return { error: { code: r.text(json.error, 'code', 'error') ?? 'failed', message: r.text(json.error, 'message', 'error') ?? '' }, problems: r.problems };
    }
    if (typeof json.allowed !== 'boolean') { return { problems: ['allowed: required (true or false)'] }; }
    const environment = r.text(json, 'environment', '', { optional: true });
    const release = r.text(json, 'release', '', { optional: true });
    const plan: DeployPlan = {
        // A product's plan (release-pipeline) has `target: null` (model.md § 11.4): read as '' — no target.
        product: r.text(json, 'product', '') ?? '', target: r.text(json, 'target', '', { optional: true }) ?? '', action: r.text(json, 'action', '') ?? '',
        ...(environment ? { environment } : {}), ...(release ? { release } : {}),
        allowed: json.allowed, reasons: readReasons(r, json, ''),
        steps: r.list(json, 'steps', '').map((s, i) => {
            const at = `steps[${i}]`;
            return { target: r.text(s, 'target', at) ?? '', action: r.text(s, 'action', at) ?? '', why: r.text(s, 'why', at) ?? '', detail: r.text(s, 'detail', at, { optional: true }) ?? '' };
        }),
        confirmations: r.list(json, 'confirmations', '').map((c, i) => ({ id: r.text(c, 'id', `confirmations[${i}]`) ?? '', text: r.text(c, 'text', `confirmations[${i}]`) ?? '' })),
    };
    return { plan, problems: r.problems.map((p) => p.replace(/^\./, '')) };
}

/** The plan as the confirmation shows it: the steps in order, then what starting confirms. */
export function deployPlanText(plan: DeployPlan): string {
    const lines = plan.steps.map((s, i) => `${i + 1}. ${s.target} — ${s.action}${s.why === 'stale' ? ' (stale)' : ''}${s.detail ? `: ${s.detail}` : ''}`);
    if (plan.confirmations.length) { lines.push('', ...plan.confirmations.map((c) => `• ${c.text}`)); }
    return lines.join('\n');
}
