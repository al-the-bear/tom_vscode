/**
 * The typed resource notation of a todo's `resources` and of the leases: `<type>://<server>[:<port>]/<part>`.
 *
 * - `git://<server>/<owner>/<repository>[@<branch>][#<path>]`: a whole repository, or a folder (a path ending
 *   in `/`) or file in it; plain paths, no globs;
 * - `git-release://<server>/<owner>/<repository>/releases/<tag>[/<asset>]`;
 * - `named://<name>`, e.g. `named://release/tom_uam@1.1`.
 *
 * The normal form: the server in lower case, no default port, the repository without `.git`. Older forms are read
 * and mapped never narrower (`<owner>/<repository>[#<glob>]`, `github/…`, `ai:…`, `infra:…`); short forms are
 * refused. The twin of `TomTodoResource` in tom_todo_model (`lib/src/todo_resource.dart`); both pass the example
 * list `tom_todo_model/test/fixtures/resource_examples.yaml` (`__tests__/todoResource.test.ts`). Pure.
 */

export type TodoResourceType = 'git' | 'git-release' | 'named';

/** Why a resource is refused. */
export type TodoResourceErrorCode = 'syntax' | 'short' | 'glob' | 'path' | 'type';

export class TodoResourceError extends Error {
    constructor(readonly code: TodoResourceErrorCode, message: string, readonly source: string) {
        super(message);
        this.name = 'TodoResourceError';
    }
}

/** One resource, in its parts. */
export interface TodoResource {
    type: TodoResourceType;
    server?: string;
    port?: number;
    owner?: string;
    repository?: string;
    branch?: string;
    /** A folder ends in `/`; absent for the whole repository. */
    path?: string;
    tag?: string;
    asset?: string;
    name?: string;
    /** The older form it was read from; absent for the notation itself. */
    legacy?: string;
}

/** What the older forms map to. */
export interface TodoResourceLegacy {
    server: string;
    aiOwner: string;
    aiRepository: string;
    infraPrefix: string;
}

export const DEFAULT_RESOURCE_LEGACY: TodoResourceLegacy = {
    server: 'github.com', aiOwner: 'al-the-bear', aiRepository: 'tom_agent_state', infraPrefix: 'infra',
};

/** The ports left out of the normal form. */
export const DEFAULT_RESOURCE_PORTS: ReadonlySet<number> = new Set([22, 80, 443, 9418]);

const TYPED = /^([A-Za-z][A-Za-z0-9+.-]*):\/\/(.*)$/;
const SERVER = /^([A-Za-z0-9.-]+)(?::(\d+))?$/;
const SEGMENT = /^[A-Za-z0-9._~+@%-]+$/;
const BRANCH = /^[A-Za-z0-9._/+-]+$/;
const GLOB_CHARS = /[*?[\]{}]/;
const LEGACY_REPO = /^([^/:#\s]+)\/([^/:#@\s]+)(?:#(.*))?$/;

function refuse(code: TodoResourceErrorCode, why: string, text: string): TodoResourceError {
    return new TodoResourceError(code, `Resource "${text}": ${why}`, text);
}

function stripGit(repository: string): string {
    return repository.endsWith('.git') ? repository.slice(0, -4) : repository;
}

function formatGit(server: string, port: number | undefined, owner: string, repository: string, branch?: string, path?: string): string {
    return `git://${server}${port === undefined ? '' : `:${port}`}/${owner}/${stripGit(repository)}`
        + `${branch === undefined ? '' : `@${branch}`}${path === undefined ? '' : `#${path}`}`;
}

/** The path a glob stands within, never narrower; undefined (the whole repository) from the first segment on. */
function globPrefix(glob: string): string | undefined {
    if (!glob) { return undefined; }
    const first = glob.search(GLOB_CHARS);
    if (first < 0) { return glob; }
    const slash = glob.lastIndexOf('/', first);
    return slash < 0 ? undefined : glob.slice(0, slash + 1);
}

function serverAndSegments(rest: string, text: string): { server: string; port?: number; segments: string[] } {
    const slash = rest.indexOf('/');
    if (slash < 0) { throw refuse('short', 'names a server only: add /<owner>/<repository>', text); }
    const m = SERVER.exec(rest.slice(0, slash));
    if (!m) { throw refuse('syntax', 'not a server', text); }
    const port = m[2] === undefined ? undefined : Number(m[2]);
    return {
        server: m[1].toLowerCase(),
        port: port === undefined || DEFAULT_RESOURCE_PORTS.has(port) ? undefined : port,
        segments: rest.slice(slash + 1).split('/'),
    };
}

function checkPath(path: string | undefined, text: string): void {
    if (path === undefined) { return; }
    if (GLOB_CHARS.test(path)) { throw refuse('glob', 'a path is plain: no globs (a folder ends in "/")', text); }
    const segments = (path.endsWith('/') ? path.slice(0, -1) : path).split('/');
    if (!path || path.startsWith('/') || segments.some((s) => !s || s === '.' || s === '..')) {
        throw refuse('path', 'a path is relative to the repository, without empty, "." or ".." segments', text);
    }
}

function parseGit(rest: string, text: string): TodoResource {
    const hash = rest.indexOf('#');
    const head = hash < 0 ? rest : rest.slice(0, hash);
    const path = hash < 0 ? undefined : rest.slice(hash + 1);
    const at = head.indexOf('@');
    const branch = at < 0 ? undefined : head.slice(at + 1);
    const { server, port, segments } = serverAndSegments(at < 0 ? head : head.slice(0, at), text);
    if (segments.filter((s) => s).length < 2) { throw refuse('short', 'names no <owner>/<repository>', text); }
    if (segments.length !== 2 || !segments.every((s) => SEGMENT.test(s))) {
        throw refuse('syntax', 'a git resource names exactly <owner>/<repository>; a path follows "#"', text);
    }
    if (branch !== undefined && (!BRANCH.test(branch) || branch.includes('..') || branch.startsWith('/') || branch.endsWith('/'))) {
        throw refuse('syntax', `not a branch: "${branch}"`, text);
    }
    checkPath(path, text);
    return clean({ type: 'git', server, port, owner: segments[0], repository: stripGit(segments[1]), branch, path });
}

function parseRelease(rest: string, text: string): TodoResource {
    const { server, port, segments } = serverAndSegments(rest, text);
    if (segments.filter((s) => s).length < 3) { throw refuse('short', 'names no <owner>/<repository>/releases/<tag>', text); }
    if (segments.length < 4 || segments.length > 5 || segments[2] !== 'releases' || !segments.every((s) => SEGMENT.test(s))) {
        throw refuse('syntax', 'a release resource reads <owner>/<repository>/releases/<tag>[/<asset>]', text);
    }
    return clean({ type: 'git-release', server, port, owner: segments[0], repository: stripGit(segments[1]), tag: segments[3], asset: segments[4] });
}

function parseNamed(rest: string, text: string): TodoResource {
    if (!rest) { throw refuse('short', 'names nothing', text); }
    if (!rest.split('/').every((s) => SEGMENT.test(s))) {
        throw refuse('syntax', 'a name is segments of letters, digits and ._~+@%- joined by "/"', text);
    }
    return { type: 'named', name: rest };
}

function mapped(text: string, legacy: string): TodoResource {
    return { ...parseTodoResource(text), legacy };
}

function parseLegacy(source: string, legacy: TodoResourceLegacy): TodoResource {
    if (source.startsWith('ai:')) {
        return mapped(formatGit(legacy.server, undefined, legacy.aiOwner, legacy.aiRepository, undefined, globPrefix(source.slice(3))), source);
    }
    if (source.startsWith('infra:')) {
        const name = source.slice(6);
        if (!name) { throw refuse('short', 'infra: names nothing', source); }
        return mapped(`named://${legacy.infraPrefix}/${name}`, source);
    }
    const m = LEGACY_REPO.exec(source.startsWith('github/') ? source.slice(7) : source);
    if (!m) {
        throw refuse('short', 'a short form: write git://<server>/<owner>/<repository>, git-release://… or named://…', source);
    }
    return mapped(formatGit(legacy.server, undefined, m[1], m[2], undefined, m[3] === undefined ? undefined : globPrefix(m[3])), source);
}

/** Drops the parts that are undefined, so two resources compare equal by their keys. */
function clean(r: TodoResource): TodoResource {
    return Object.fromEntries(Object.entries(r).filter(([, v]) => v !== undefined)) as unknown as TodoResource;
}

/** Reads `text`: the notation, or an older form mapped never narrower. Throws {@link TodoResourceError}. */
export function parseTodoResource(text: string, legacy: TodoResourceLegacy = DEFAULT_RESOURCE_LEGACY): TodoResource {
    const source = text.trim();
    if (!source) { throw refuse('short', 'empty', text); }
    if (/\s/.test(source)) { throw refuse('syntax', 'a resource has no spaces', text); }
    const typed = TYPED.exec(source);
    if (!typed) { return parseLegacy(source, legacy); }
    switch (typed[1]) {
        case 'git': return parseGit(typed[2], text);
        case 'git-release': return parseRelease(typed[2], text);
        case 'named': return parseNamed(typed[2], text);
        default: throw refuse('type', `unknown type "${typed[1]}": git, git-release or named`, text);
    }
}

/** {@link parseTodoResource}, or undefined when refused. */
export function tryParseTodoResource(text: string, legacy: TodoResourceLegacy = DEFAULT_RESOURCE_LEGACY): TodoResource | undefined {
    try { return parseTodoResource(text, legacy); } catch (e) {
        if (e instanceof TodoResourceError) { return undefined; }
        throw e;
    }
}

/** The normal form. */
export function formatTodoResource(r: TodoResource): string {
    const host = `${r.server}${r.port === undefined ? '' : `:${r.port}`}`;
    switch (r.type) {
        case 'git': return formatGit(r.server!, r.port, r.owner!, r.repository!, r.branch, r.path);
        case 'git-release': return `git-release://${host}/${r.owner}/${r.repository}/releases/${r.tag}${r.asset === undefined ? '' : `/${r.asset}`}`;
        case 'named': return `named://${r.name}`;
    }
}

/** `text` in the normal form (an older form mapped). Throws {@link TodoResourceError}. */
export function normaliseTodoResource(text: string, legacy: TodoResourceLegacy = DEFAULT_RESOURCE_LEGACY): string {
    return formatTodoResource(parseTodoResource(text, legacy));
}

/** The `git://` resource of a clone's remote (SSH, scp-like or HTTPS), with an optional branch and path. */
export function todoResourceFromRemote(remote: string, branch?: string, path?: string): TodoResource {
    const text = remote.trim();
    let host: string;
    let port: number | undefined;
    let rest: string;
    const scp = /^(?:[^@/\s]+@)?([^:/\s]+):(?!\/\/)(.+)$/.exec(text);
    if (/^[a-z+]+:\/\//.test(text)) {
        const url = new URL(text);
        host = url.hostname;
        port = url.port ? Number(url.port) : undefined;
        rest = url.pathname;
    } else if (scp) {
        host = scp[1];
        rest = scp[2];
    } else {
        throw refuse('syntax', 'not a remote URL (SSH or HTTPS)', remote);
    }
    const segments = rest.split('/').filter((s) => s);
    if (!host || segments.length !== 2) { throw refuse('syntax', 'a remote names <owner>/<repository> on a server', remote); }
    return parseTodoResource(formatGit(host.toLowerCase(), port, segments[0], segments[1], branch, path));
}

function sameRepository(a: TodoResource, b: TodoResource): boolean {
    return a.server === b.server && a.port === b.port && a.owner === b.owner && a.repository === b.repository;
}

function pathSegments(path: string | undefined): string[] {
    return path === undefined ? [] : (path.endsWith('/') ? path.slice(0, -1) : path).split('/');
}

function prefixes(a: string[], b: string[]): boolean {
    const n = Math.min(a.length, b.length);
    for (let i = 0; i < n; i++) { if (a[i] !== b[i]) { return false; } }
    return true;
}

/**
 * Whether two resources conflict: different types never; `git` the same repository, a resource with a branch only
 * with the same branch or a whole-repository claim without one, then one path a prefix of the other by whole
 * segments (no path: the whole repository); `git-release` the same repository, then tag and asset by that rule;
 * `named` the names by that rule.
 */
export function todoResourcesOverlap(a: TodoResource, b: TodoResource): boolean {
    if (a.type !== b.type) { return false; }
    switch (a.type) {
        case 'named': return prefixes(a.name!.split('/'), b.name!.split('/'));
        case 'git-release':
            return sameRepository(a, b) && prefixes([a.tag!, ...(a.asset ? [a.asset] : [])], [b.tag!, ...(b.asset ? [b.asset] : [])]);
        case 'git': {
            if (!sameRepository(a, b)) { return false; }
            if (a.branch !== b.branch) {
                const plain = a.branch === undefined ? a : b;
                return plain.path === undefined && (a.branch === undefined || b.branch === undefined);
            }
            return prefixes(pathSegments(a.path), pathSegments(b.path));
        }
    }
}

/** One warning per resource in an older form (with the form it maps to) and per refused one (with the reason). */
export function todoResourceWarnings(resources: readonly string[], legacy: TodoResourceLegacy = DEFAULT_RESOURCE_LEGACY): string[] {
    const out: string[] = [];
    for (const text of resources) {
        try {
            const r = parseTodoResource(text, legacy);
            if (r.legacy !== undefined) { out.push(`Resource "${text}" is an older form: write "${formatTodoResource(r)}"`); }
        } catch (e) {
            if (!(e instanceof TodoResourceError)) { throw e; }
            out.push(e.message);
        }
    }
    return out;
}
