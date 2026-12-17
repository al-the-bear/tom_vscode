/**
 * The lease store (collab_execution 06_cex4, caf part leases; the table: utils/leaseTable.ts): each repository's
 * lease table in its remote, read and written with compare-and-swap.
 *
 * - **Where:** one ref per repository, `refs/tom-leases/table`, pointing at one parentless commit with the empty
 *   tree whose message is the table as JSON. No history: the machine's resource log is the history.
 * - **Reading:** `git fetch --no-tags --no-write-fetch-head origin +refs/tom-leases/table:refs/tom-leases-local/table`
 *   in the repository's main clone (no branch, working tree, index or `FETCH_HEAD` touched), then the commit's message.
 *   No ref yet: an empty table.
 * - **Writing (compare-and-swap):** a new commit, pushed with `--force-with-lease=refs/tom-leases/table:<sha read>`
 *   (empty when there was none). A push rejected because the ref moved reads again and applies the change again;
 *   after {@link CAS_ATTEMPTS} the write is reported as contended, never retried silently.
 * - **One writer per repository on this machine:** a lock in the global storage (a directory made atomically, taken
 *   over when older than {@link LOCK_STALE_MS}) plus an in-process queue.
 * - **Which repositories:** those of repos.yaml of kind code, fork, ai and binaries, by the normal form of their
 *   remote. Upstream, unlisted, without a remote, or refusing the lease ref (remembered per remote): *not
 *   coordinated*. A repository not cloned here goes through a lease-only bare clone in the global storage.
 * - **Named resources** (`named://<name>`, e.g. the release lease `named://release/<product>@<line>`) live in the
 *   table of the repository chosen for them ({@link LeaseStorePorts.namedRepository}).
 * - **Claims across repositories:** all or nothing, in the fixed order of the repository keys; on a conflict what
 *   this attempt took is given back, so a waiting claim holds nothing. Waiting and retrying are the caller's
 *   ({@link leaseRetryDelayMs}).
 * - **Renewal:** {@link LeaseStore.renew} writes `renewedAt` of this window's leases in one write per repository;
 *   {@link LeaseRenewer} runs it every 15 minutes while the window is open and reports leases found gone and
 *   repeated failures. The window's holdings are kept in the global storage, so a reload carries on renewing them.
 *
 * Git errors are answered with their text (`gitError`), never swallowed. vscode-free.
 */

import * as crypto from 'crypto';
import * as fs from 'fs';
import * as path from 'path';

import type { GitResult } from './branches';
import {
    LEASE_LOCAL_REF, LEASE_REF, LEASE_RENEW_MS, claimInTable, emptyLeaseTable, formatLeaseTable, freeInTable, groupByLeaseRepository,
    identicalHolder, leaseConflicts, newLeaseId, parseLeaseTable, releaseInTable, renewInTable,
    type Lease, type LeaseClaimOutcome, type LeaseConflict, type LeaseHolder, type LeasePurpose, type LeaseTable,
} from '../utils/leaseTable';
import { todoResourceFromRemote } from '../utils/todoResource';
import { logResource } from './resourceLog';

/** A holder as the resource log names it: `<quest>/<run>[/<todo or group>]`. */
const holderName = (h: LeaseHolder): string => `${h.quest}/${h.run}${h.todo ? `/${h.todo}` : h.group ? `/${h.group}` : ''}`;

/** The kinds of repository whose tables are used. */
export const LEASE_REPOSITORY_KINDS: readonly string[] = ['code', 'fork', 'ai', 'binaries'];

/** The tree every table commit has: git's empty tree. */
export const EMPTY_TREE = '4b825dc642cb6eb9a060e54bf8d69288fbee4904';

/** The identity of the table commits. */
export const LEASE_COMMIT_NAME = 'Tom AI leases';
export const LEASE_COMMIT_EMAIL = 'leases@tom-ai.invalid';

/** How often a write re-reads after its compare-and-swap lost. */
export const CAS_ATTEMPTS = 5;
/** A machine lock older than this was left by a writer that died. */
export const LOCK_STALE_MS = 60_000;

/** A repository of repos.yaml as the leases need it. */
export interface LeaseRepository {
    /** Root-relative path (`.` the root). */
    path: string;
    url: string;
    kind: string;
    cloned: boolean;
    /** The URL a lease-only clone fetches from and pushes to; default `url`. */
    fetchUrl?: string;
}

export interface LeaseStorePorts {
    root(): string;
    repositories(): LeaseRepository[];
    /** The key (`git://<server>/<owner>/<repository>`) of the repository holding the named resources. */
    namedRepository(): string | undefined;
    git(cwd: string, args: string[]): Promise<GitResult>;
    /** The machine's folder for locks, lease-only clones and what it remembers (`<globalStorage>/leases`). */
    stateDir(): string;
    now(): Date;
    machine(): string;
    random?(): number;
}

/** Why a repository's table could not be used. */
export type LeaseFailureCode = 'notCoordinated' | 'gitError' | 'unreadable' | 'contended';

export interface LeaseFailure {
    repository: string;
    code: LeaseFailureCode;
    error: string;
}

/** A repository's table as read. */
export type ReadTable = { ok: true; repository: string; table: LeaseTable; sha?: string } | ({ ok: false } & LeaseFailure);

export interface ClaimResult {
    ok: boolean;
    /** Per repository, what the holder holds there after the claim. */
    claimed: Array<{ repository: string; lease: Lease }>;
    conflicts: LeaseConflict[];
    failures: LeaseFailure[];
    /** Resources no table coordinates (with why). */
    notCoordinated: Array<{ resource: string; reason: string }>;
}

const errText = (r: GitResult): string => (r.stderr || r.stdout).trim() || `exit ${r.code}`;

/** The key of a remote URL: `git://<server>[:<port>]/<owner>/<repository>`; undefined for one that names no repository. */
export function leaseKeyOfRemote(url: string): string | undefined {
    try {
        const r = todoResourceFromRemote(url);
        return `git://${r.server}${r.port === undefined ? '' : `:${r.port}`}/${r.owner}/${r.repository}`;
    } catch { return undefined; }
}

/**
 * Whether a rejected push lost the compare-and-swap: the ref moved since it was read (`stale info`), or another
 * writer held the remote's ref lock at the same moment (`cannot lock ref`, `failed to update ref`, `incorrect old
 * value`) — re-read and write again. Any other rejection is the remote's refusal or an error.
 */
export function pushLostTheRace(output: string): boolean {
    return /stale info|fetch first|non-fast-forward|cannot lock ref|failed to update ref|failed to lock|incorrect old value|unable to update local ref|\[rejected\]/i.test(output);
}

export class LeaseStore {
    private readonly chains = new Map<string, Promise<unknown>>();

    constructor(private readonly ports: LeaseStorePorts) {}

    // -----------------------------------------------------------------------
    // Repositories
    // -----------------------------------------------------------------------

    /** The repository of `key`, or why it is not coordinated. */
    private coordinated(key: string): { repo: LeaseRepository } | { reason: string } {
        const repo = this.ports.repositories().find((r) => leaseKeyOfRemote(r.url) === key);
        if (!repo) { return { reason: `${key} is no repository of repos.yaml` }; }
        if (!LEASE_REPOSITORY_KINDS.includes(repo.kind)) { return { reason: `${repo.path} is a repository of kind ${repo.kind}` }; }
        if (this.refusing().includes(key)) { return { reason: `the remote of ${repo.path} refuses the lease ref` }; }
        return { repo };
    }

    /** Where git runs for a repository: its main clone, else its lease-only bare clone (made on first use). */
    private async workDir(key: string, repo: LeaseRepository): Promise<string> {
        if (repo.cloned) { return repo.path === '.' ? this.ports.root() : path.join(this.ports.root(), ...repo.path.split('/')); }
        const dir = path.join(this.ports.stateDir(), 'clones', `${key.replace(/^git:\/\//, '').replace(/[^A-Za-z0-9._-]+/g, '_')}.git`);
        if (!fs.existsSync(path.join(dir, 'HEAD'))) {
            fs.mkdirSync(dir, { recursive: true });
            const init = await this.ports.git(dir, ['init', '--bare', '--quiet']);
            if (init.code !== 0) { throw new Error(`a lease-only clone of ${repo.path} could not be made: ${errText(init)}`); }
            const add = await this.ports.git(dir, ['remote', 'add', 'origin', repo.fetchUrl ?? repo.url]);
            if (add.code !== 0) { throw new Error(`a lease-only clone of ${repo.path} could not be made: ${errText(add)}`); }
        }
        return dir;
    }

    private refusingFile(): string { return path.join(this.ports.stateDir(), 'refusing-remotes.json'); }

    /** The remotes that refused the lease ref, remembered on this machine. */
    refusing(): string[] {
        try { return JSON.parse(fs.readFileSync(this.refusingFile(), 'utf8')) as string[]; } catch { return []; }
    }

    private rememberRefusing(key: string): void {
        logResource({ kind: 'refusing-remote', machine: this.ports.machine(), repository: key, detail: `the remote refuses ${LEASE_REF}: its resources are not coordinated` });
        const list = [...new Set([...this.refusing(), key])].sort();
        fs.mkdirSync(path.dirname(this.refusingFile()), { recursive: true });
        fs.writeFileSync(this.refusingFile(), `${JSON.stringify(list, null, 2)}\n`);
    }

    // -----------------------------------------------------------------------
    // Read and write
    // -----------------------------------------------------------------------

    /** Read the table of repository `key`. */
    async read(key: string): Promise<ReadTable> {
        const c = this.coordinated(key);
        if ('reason' in c) { return { ok: false, repository: key, code: 'notCoordinated', error: c.reason }; }
        let dir: string;
        try { dir = await this.workDir(key, c.repo); } catch (e) { return { ok: false, repository: key, code: 'gitError', error: (e as Error).message }; }
        return this.readIn(key, dir);
    }

    private async readIn(key: string, dir: string): Promise<ReadTable> {
        // Into the private ref only: no tags, no FETCH_HEAD (a shared clone's own fetches use it).
        const fetch = await this.ports.git(dir, ['fetch', '--no-tags', '--no-write-fetch-head', '--quiet', 'origin', `+${LEASE_REF}:${LEASE_LOCAL_REF}`]);
        if (fetch.code !== 0) {
            if (/couldn't find remote ref|could not find remote ref/i.test(errText(fetch))) {
                await this.ports.git(dir, ['update-ref', '-d', LEASE_LOCAL_REF]);
                return { ok: true, repository: key, table: emptyLeaseTable() };
            }
            return { ok: false, repository: key, code: 'gitError', error: `reading the lease table: ${errText(fetch)}` };
        }
        const sha = await this.ports.git(dir, ['rev-parse', '--verify', `${LEASE_LOCAL_REF}^{commit}`]);
        if (sha.code !== 0) { return { ok: false, repository: key, code: 'gitError', error: `reading the lease table: ${errText(sha)}` }; }
        const msg = await this.ports.git(dir, ['log', '-1', '--format=%B', sha.stdout.trim()]);
        if (msg.code !== 0) { return { ok: false, repository: key, code: 'gitError', error: `reading the lease table: ${errText(msg)}` }; }
        const parsed = parseLeaseTable(msg.stdout);
        if (!parsed.ok) { return { ok: false, repository: key, code: 'unreadable', error: `the lease table is unreadable (${parsed.reason}): no claim writes over it; reset it to go on` }; }
        return { ok: true, repository: key, table: parsed.table, sha: sha.stdout.trim() };
    }

    /**
     * Change repository `key`'s table with `change` (given the table read; undefined: nothing to write) and write it
     * with compare-and-swap, under the machine's lock. Answers what `change` answered with the table written.
     */
    async update<T>(key: string, change: (table: LeaseTable) => { table?: LeaseTable; result: T }): Promise<{ ok: true; result: T; table: LeaseTable } | ({ ok: false } & LeaseFailure)> {
        const r = await this.updateIn(key, change);
        // Git errors (and a write contended past its attempts) go to the resource log; nothing is retried silently.
        if (!r.ok && (r.code === 'gitError' || r.code === 'contended' || r.code === 'unreadable')) {
            logResource({ kind: 'git-error', machine: this.ports.machine(), repository: key, detail: `${r.code}: ${r.error}` });
        }
        return r;
    }

    private async updateIn<T>(key: string, change: (table: LeaseTable) => { table?: LeaseTable; result: T }): Promise<{ ok: true; result: T; table: LeaseTable } | ({ ok: false } & LeaseFailure)> {
        const c = this.coordinated(key);
        if ('reason' in c) { return { ok: false, repository: key, code: 'notCoordinated', error: c.reason }; }
        return this.locked(key, async () => {
            let dir: string;
            try { dir = await this.workDir(key, c.repo); } catch (e) { return { ok: false as const, repository: key, code: 'gitError' as const, error: (e as Error).message }; }
            for (let attempt = 0; attempt < CAS_ATTEMPTS; attempt++) {
                const read = await this.readIn(key, dir);
                if (!read.ok) { return read; }
                const { table, result } = change(read.table);
                if (!table) { return { ok: true as const, result, table: read.table }; }
                // A fixed identity: a table commit never depends on the machine's git configuration.
                const commit = await this.ports.git(dir, ['-c', `user.name=${LEASE_COMMIT_NAME}`, '-c', `user.email=${LEASE_COMMIT_EMAIL}`, 'commit-tree', EMPTY_TREE, '-m', formatLeaseTable(table)]);
                if (commit.code !== 0) { return { ok: false as const, repository: key, code: 'gitError' as const, error: `writing the lease table: ${errText(commit)}` }; }
                const push = await this.ports.git(dir, ['push', '--porcelain', '--quiet', `--force-with-lease=${LEASE_REF}:${read.sha ?? ''}`, 'origin', `${commit.stdout.trim()}:${LEASE_REF}`]);
                if (push.code === 0) { return { ok: true as const, result, table }; }
                const text = `${push.stdout}\n${push.stderr}`;
                if (pushLostTheRace(text)) { continue; }
                if (/remote rejected|denied|declined|refus/i.test(text)) {
                    this.rememberRefusing(key);
                    return { ok: false as const, repository: key, code: 'notCoordinated' as const, error: `the remote of ${c.repo.path} refuses ${LEASE_REF}: ${errText(push)}` };
                }
                return { ok: false as const, repository: key, code: 'gitError' as const, error: `writing the lease table: ${errText(push)}` };
            }
            return { ok: false as const, repository: key, code: 'contended' as const, error: `the lease table of ${c.repo.path} changed under every one of ${CAS_ATTEMPTS} writes` };
        });
    }

    /** Run `fn` as the only writer of `key` on this machine: an in-process queue and a lock directory. */
    private async locked<T>(key: string, fn: () => Promise<T>): Promise<T> {
        const prev = this.chains.get(key) ?? Promise.resolve();
        const run = prev.catch(() => undefined).then(async () => {
            const lock = path.join(this.ports.stateDir(), 'locks', `${crypto.createHash('sha1').update(key).digest('hex')}.lock`);
            await this.acquire(lock);
            try { return await fn(); } finally { try { fs.rmdirSync(lock); } catch { /* gone already */ } }
        });
        this.chains.set(key, run);
        return run;
    }

    private async acquire(lock: string): Promise<void> {
        fs.mkdirSync(path.dirname(lock), { recursive: true });
        for (let i = 0; i < 600; i++) {
            try { fs.mkdirSync(lock); return; } catch {
                try {
                    if (Date.now() - fs.statSync(lock).mtimeMs > LOCK_STALE_MS) { fs.rmdirSync(lock); continue; }
                } catch { continue; }
                await new Promise((r) => setTimeout(r, 50));
            }
        }
        throw new Error(`the lease lock ${lock} stayed taken`);
    }

    // -----------------------------------------------------------------------
    // Claims
    // -----------------------------------------------------------------------

    /**
     * Claim `resources` for `holder`: all or nothing across their repositories, in the fixed order of the repository
     * keys. A conflict or a failure gives back what this attempt took and answers it; resources no table coordinates
     * are answered as such and claimed nowhere.
     */
    async claim(resources: readonly string[], holder: LeaseHolder, purpose: LeasePurpose = 'work'): Promise<ClaimResult> {
        const { groups, unplaced } = groupByLeaseRepository(resources, this.ports.namedRepository());
        const out: ClaimResult = { ok: false, claimed: [], conflicts: [], failures: [], notCoordinated: unplaced.map((resource) => ({ resource, reason: 'no repository is chosen for named resources' })) };
        const taken: Array<{ repository: string; before?: Lease; resources: string[] }> = [];
        for (const g of groups) {
            const c = this.coordinated(g.repository);
            if ('reason' in c) { for (const resource of g.resources) { out.notCoordinated.push({ resource, reason: c.reason }); } continue; }
            const now = this.ports.now();
            const id = newLeaseId(now, this.ports.machine(), this.ports.random);
            const r = await this.update<{ outcome: LeaseClaimOutcome; before?: Lease }>(g.repository, (table) => {
                const before = table.leases.find((l) => l.purpose === purpose && identicalHolder(l.holder, holder));
                const outcome = claimInTable(table, holder, g.resources, purpose, now, id);
                return outcome.ok ? { table: outcome.table, result: { outcome, before } } : { result: { outcome, before } };
            });
            if (!r.ok) {
                if (r.code === 'notCoordinated') { for (const resource of g.resources) { out.notCoordinated.push({ resource, reason: r.error }); } continue; }
                out.failures.push({ repository: r.repository, code: r.code, error: r.error });
                break;
            }
            if (!r.result.outcome.ok) {
                out.conflicts.push(...r.result.outcome.conflicts);
                for (const c of r.result.outcome.conflicts.filter((x) => x.stale)) {
                    logResource({ kind: 'stale-seen', machine: this.ports.machine(), repository: g.repository, resources: [c.held], holder: holderName(c.lease.holder), item: c.lease.holder.item ?? undefined, detail: `stale since ${c.lease.renewedAt}, on ${c.lease.holder.machine}; only the user frees it` });
                }
                break;
            }
            logResource({ kind: 'claim', machine: this.ports.machine(), repository: g.repository, resources: g.resources, holder: holderName(holder), item: holder.item ?? undefined, quest: holder.quest, run: holder.run, detail: purpose });
            taken.push({ repository: g.repository, ...(r.result.before ? { before: r.result.before } : {}), resources: g.resources });
            out.claimed.push({ repository: g.repository, lease: r.result.outcome.lease });
        }
        if (out.conflicts.length || out.failures.length) {
            // All or nothing: what this attempt took goes back (an entry the holder had before keeps its old resources).
            for (const t of taken.reverse()) {
                const added = t.before ? t.resources.filter((r) => !t.before!.resources.includes(r)) : t.resources;
                const back = await this.update(t.repository, (table) => (added.length ? { table: releaseInTable(table, holder, added).table, result: undefined } : { result: undefined }));
                if (back.ok && added.length) {
                    logResource({ kind: 'release', machine: this.ports.machine(), repository: t.repository, resources: added, holder: holderName(holder), item: holder.item ?? undefined, quest: holder.quest, run: holder.run, detail: 'given back: the claim met a conflict in another repository' });
                }
            }
            out.claimed = [];
            return out;
        }
        out.ok = true;
        return out;
    }

    /** Who holds `resources` against `holder`, without claiming (a quest with leases off checks). */
    async check(resources: readonly string[], holder: LeaseHolder): Promise<Pick<ClaimResult, 'conflicts' | 'failures' | 'notCoordinated'>> {
        const { groups, unplaced } = groupByLeaseRepository(resources, this.ports.namedRepository());
        const out: Pick<ClaimResult, 'conflicts' | 'failures' | 'notCoordinated'> = { conflicts: [], failures: [], notCoordinated: unplaced.map((resource) => ({ resource, reason: 'no repository is chosen for named resources' })) };
        for (const g of groups) {
            const read = await this.read(g.repository);
            if (!read.ok) {
                if (read.code === 'notCoordinated') { for (const resource of g.resources) { out.notCoordinated.push({ resource, reason: read.error }); } } else { out.failures.push(read); }
                continue;
            }
            out.conflicts.push(...leaseConflicts(read.table, holder, g.resources, this.ports.now()));
        }
        return out;
    }

    /** Release what `holder` holds in `repositories` (each key), or only `resources`. Answers what was released and the failures. */
    async release(holder: LeaseHolder, repositories: readonly string[], resources?: readonly string[]): Promise<{ released: string[]; failures: LeaseFailure[] }> {
        const out = { released: [] as string[], failures: [] as LeaseFailure[] };
        for (const key of [...new Set(repositories)].sort()) {
            const r = await this.update(key, (table) => {
                const res = releaseInTable(table, holder, resources);
                return res.released.length ? { table: res.table, result: res.released } : { result: [] as string[] };
            });
            if (r.ok) {
                out.released.push(...r.result);
                if (r.result.length) { logResource({ kind: 'release', machine: this.ports.machine(), repository: key, resources: r.result, holder: holderName(holder), item: holder.item ?? undefined, quest: holder.quest, run: holder.run }); }
            } else if (r.code !== 'notCoordinated') { out.failures.push(r); }
        }
        return out;
    }

    /** Renew `holders`' leases in repository `key` in one write. Answers the holders found gone (someone freed them). */
    async renew(key: string, holders: readonly LeaseHolder[]): Promise<{ ok: true; lost: LeaseHolder[] } | ({ ok: false } & LeaseFailure)> {
        const now = this.ports.now();
        const r = await this.update(key, (table) => {
            const res = renewInTable(table, holders, now);
            return res.renewed ? { table: res.table, result: res.lost } : { result: res.lost };
        });
        return r.ok ? { ok: true, lost: r.result } : r;
    }

    /** Free lease `id` of repository `key` (the user's act, stale or not). Answers the lease freed. */
    async free(key: string, id: string): Promise<{ ok: true; freed?: Lease } | ({ ok: false } & LeaseFailure)> {
        const r = await this.update(key, (table) => {
            const res = freeInTable(table, id);
            return res.freed ? { table: res.table, result: res.freed } : { result: undefined };
        });
        if (r.ok && r.result) {
            logResource({ kind: 'freed', machine: this.ports.machine(), repository: key, resources: r.result.resources, holder: holderName(r.result.holder), item: r.result.holder.item ?? undefined, quest: r.result.holder.quest, run: r.result.holder.run, detail: `lease ${id} of ${r.result.holder.machine} freed by the user` });
        }
        return r.ok ? { ok: true, ...(r.result ? { freed: r.result } : {}) } : r;
    }

    /**
     * Reset repository `key`'s unreadable table to an empty one (the user's act, after a confirmation): written with
     * compare-and-swap against the unreadable commit, so a table someone repaired meanwhile is not lost. A table that
     * reads is left as it is (`reset: false`).
     */
    async reset(key: string): Promise<{ ok: true; reset: boolean } | ({ ok: false } & LeaseFailure)> {
        const c = this.coordinated(key);
        if ('reason' in c) { return { ok: false, repository: key, code: 'notCoordinated', error: c.reason }; }
        return this.locked(key, async () => {
            let dir: string;
            try { dir = await this.workDir(key, c.repo); } catch (e) { return { ok: false as const, repository: key, code: 'gitError' as const, error: (e as Error).message }; }
            const read = await this.readIn(key, dir);
            if (read.ok) { return { ok: true as const, reset: false }; }
            if (read.code !== 'unreadable') { return read; }
            const sha = (await this.ports.git(dir, ['rev-parse', '--verify', `${LEASE_LOCAL_REF}^{commit}`])).stdout.trim();
            const commit = await this.ports.git(dir, ['-c', `user.name=${LEASE_COMMIT_NAME}`, '-c', `user.email=${LEASE_COMMIT_EMAIL}`, 'commit-tree', EMPTY_TREE, '-m', formatLeaseTable(emptyLeaseTable())]);
            if (commit.code !== 0) { return { ok: false as const, repository: key, code: 'gitError' as const, error: `resetting the lease table: ${errText(commit)}` }; }
            const push = await this.ports.git(dir, ['push', '--porcelain', '--quiet', `--force-with-lease=${LEASE_REF}:${sha}`, 'origin', `${commit.stdout.trim()}:${LEASE_REF}`]);
            if (push.code !== 0) {
                const why = pushLostTheRace(`${push.stdout}\n${push.stderr}`) ? 'the table changed meanwhile: read it again' : errText(push);
                return { ok: false as const, repository: key, code: 'gitError' as const, error: `resetting the lease table: ${why}` };
            }
            logResource({ kind: 'reset', machine: this.ports.machine(), repository: key, detail: `the unreadable lease table was reset by the user (${read.error})` });
            return { ok: true as const, reset: true };
        });
    }
}

// ---------------------------------------------------------------------------
// The window's holdings and their renewal
// ---------------------------------------------------------------------------

/** What a window holds: per holder, the repositories it has leases in. */
export interface WindowHoldings {
    window: string;
    holders: Array<{ holder: LeaseHolder; repositories: string[] }>;
}

/** The holdings of window `window`, kept in `<stateDir>/windows/<window>.json` so a reload carries on renewing them. */
export class HoldingsFile {
    constructor(private readonly stateDir: string, readonly window: string) {}

    private get file(): string { return path.join(this.stateDir, 'windows', `${this.window.replace(/[^A-Za-z0-9._-]+/g, '_')}.json`); }

    read(): WindowHoldings {
        try {
            const raw = JSON.parse(fs.readFileSync(this.file, 'utf8')) as WindowHoldings;
            return { window: this.window, holders: Array.isArray(raw.holders) ? raw.holders : [] };
        } catch { return { window: this.window, holders: [] }; }
    }

    /** Record that `holder` holds leases in `repositories` (added to what it held). */
    add(holder: LeaseHolder, repositories: readonly string[]): void {
        const h = this.read();
        const own = h.holders.find((x) => identicalHolder(x.holder, holder));
        if (own) { own.repositories = [...new Set([...own.repositories, ...repositories])].sort(); } else { h.holders.push({ holder, repositories: [...new Set(repositories)].sort() }); }
        this.write(h);
    }

    /** Forget `holder` (its leases released). */
    remove(holder: LeaseHolder): void {
        const h = this.read();
        this.write({ ...h, holders: h.holders.filter((x) => !identicalHolder(x.holder, holder)) });
    }

    /** Forget `holder`'s leases in `repository` (found gone there); the holder goes when it holds nothing else. */
    dropRepository(holder: LeaseHolder, repository: string): void {
        const h = this.read();
        const holders = h.holders
            .map((x) => (identicalHolder(x.holder, holder) ? { ...x, repositories: x.repositories.filter((r) => r !== repository) } : x))
            .filter((x) => x.repositories.length);
        this.write({ ...h, holders });
    }

    private write(h: WindowHoldings): void {
        fs.mkdirSync(path.dirname(this.file), { recursive: true });
        fs.writeFileSync(this.file, `${JSON.stringify(h, null, 2)}\n`);
    }
}

/** What the renewal reports. */
export interface RenewalEvents {
    /** A holder's leases in a repository are gone: someone freed them. */
    lost?(holder: LeaseHolder, repository: string): void;
    /** A repository's renewal failed this many times in a row (warned at two). */
    failed?(repository: string, failures: number, error: string): void;
}

/**
 * Renews a window's leases every {@link LEASE_RENEW_MS} (also while its queue is paused or waiting, and while an item
 * holding leases is in error): one write per repository; a holder found gone is reported and forgotten.
 */
export class LeaseRenewer {
    private timer: ReturnType<typeof setInterval> | undefined;
    private readonly failures = new Map<string, number>();

    constructor(private readonly store: LeaseStore, private readonly holdings: HoldingsFile, private readonly events: RenewalEvents = {}) {}

    /** Start renewing every `intervalMs`. */
    start(intervalMs = LEASE_RENEW_MS): void {
        this.stop();
        this.timer = setInterval(() => { void this.renewAll(); }, intervalMs);
        (this.timer as { unref?: () => void }).unref?.();
    }

    stop(): void {
        if (this.timer) { clearInterval(this.timer); this.timer = undefined; }
    }

    /** Renew every holding now; answers the repositories written, the lost holders and the failures. */
    async renewAll(): Promise<{ renewed: string[]; lost: Array<{ holder: LeaseHolder; repository: string }>; failed: LeaseFailure[] }> {
        const out = { renewed: [] as string[], lost: [] as Array<{ holder: LeaseHolder; repository: string }>, failed: [] as LeaseFailure[] };
        const byRepo = new Map<string, LeaseHolder[]>();
        for (const h of this.holdings.read().holders) {
            for (const repo of h.repositories) { byRepo.set(repo, [...(byRepo.get(repo) ?? []), h.holder]); }
        }
        for (const [repo, holders] of [...byRepo.entries()].sort(([a], [b]) => (a < b ? -1 : 1))) {
            const r = await this.store.renew(repo, holders);
            if (!r.ok) {
                const n = (this.failures.get(repo) ?? 0) + 1;
                this.failures.set(repo, n);
                out.failed.push(r);
                logResource({ kind: 'missed-renewal', repository: repo, detail: `failure ${n} in a row: ${r.error}` });
                if (n >= 2) { this.events.failed?.(repo, n, r.error); }
                continue;
            }
            this.failures.delete(repo);
            out.renewed.push(repo);
            for (const holder of r.lost) {
                out.lost.push({ holder, repository: repo });
                logResource({ kind: 'lost', repository: repo, holder: holderName(holder), item: holder.item ?? undefined, quest: holder.quest, run: holder.run, detail: 'the lease is gone from the table: someone freed it' });
                this.events.lost?.(holder, repo);
                this.holdings.dropRepository(holder, repo);
            }
        }
        return out;
    }
}
