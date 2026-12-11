/**
 * The branch registry and the BRANCH LOG (collab_execution 06_cex2; services/branches.ts): per machine, in the
 * extension's global storage beside the notification log (`<globalStorage>/branches/`).
 *
 * - **The registry** `registry.json`: one record per branch of a repository — its worktree, kind, release, run, state
 *   and commits. Written whole (temporary file, then renamed over it).
 * - **The BRANCH LOG** `log.jsonl`: one JSON entry per line — every creation, reuse, push, merge, fast-forward,
 *   publish, removal and refusal; cut to the last {@link BRANCH_LOG_CAP} entries.
 *
 * vscode-free; {@link configureBranchStore} names the folder at activation, a test passes its own store.
 */

import * as fs from 'fs';
import * as path from 'path';

/** The kinds of branch (06_cex2: release branches; `group-todo` and `todo` may follow with their modes). */
export const BRANCH_KINDS = ['release'] as const;
export type BranchKind = (typeof BRANCH_KINDS)[number];

/** Where a branch stands. */
export type BranchState = 'active' | 'merged' | 'worktree-missing' | 'removed';

/** One branch of one repository. */
export interface BranchRecord {
    /** The repository: its repos.yaml path, root-relative with `/` (`.` the root). */
    repository: string;
    branch: string;
    /** `release`, or a registered kind (services/branches.ts `registerBranchKind`). */
    kind: BranchKind | string;
    /** The release it belongs to, `<product>@<version>`. */
    release?: string;
    /** The worktree folder, root-relative with `/`. */
    worktree: string;
    /** The branch it is merged into (its line's branch; default the branch the repository follows). */
    into: string;
    /** What it was cut from: a tag (`refs/tags/<tag>`) or `origin/<followed>`. */
    base: string;
    baseSha: string;
    /** The nested repositories linked into the worktree (root-relative). */
    nested?: string[];
    run: string;
    state: BranchState;
    created: string;
    updated: string;
    /** The commit last pushed into `into`. */
    mergedSha?: string;
}

/** What happened to a branch. */
export type BranchLogAction = 'create' | 'reuse' | 'push' | 'merge' | 'conflicts' | 'fast-forward' | 'fast-forward-failed' | 'publish' | 'remove' | 'refuse' | 'review';

export interface BranchLogEntry {
    at: string;
    action: BranchLogAction;
    repository: string;
    branch?: string;
    release?: string;
    run: string;
    /** Who did it: an agent's tool call, the queue, the user. */
    who: string;
    sha?: string;
    detail?: string;
}

/** What the branch service reads and writes. */
export interface BranchStore {
    records(): BranchRecord[];
    /** Write a record (replacing the one of the same repository and branch). */
    put(record: BranchRecord): void;
    log(entry: BranchLogEntry): void;
    entries(): BranchLogEntry[];
}

export const BRANCH_LOG_CAP = 2000;

const keyOf = (r: Pick<BranchRecord, 'repository' | 'branch'>): string => `${r.repository}\u0000${r.branch}`;

/** The store in a folder: `registry.json` and `log.jsonl`. */
export class FileBranchStore implements BranchStore {
    constructor(readonly dir: string, private readonly cap = BRANCH_LOG_CAP) {}

    private get registryFile(): string { return path.join(this.dir, 'registry.json'); }
    private get logFile(): string { return path.join(this.dir, 'log.jsonl'); }

    records(): BranchRecord[] {
        try {
            const data = JSON.parse(fs.readFileSync(this.registryFile, 'utf8')) as { branches?: BranchRecord[] };
            return Array.isArray(data.branches) ? data.branches : [];
        } catch { return []; }
    }

    put(record: BranchRecord): void {
        const all = this.records().filter((r) => keyOf(r) !== keyOf(record));
        all.push(record);
        all.sort((a, b) => keyOf(a).localeCompare(keyOf(b)));
        fs.mkdirSync(this.dir, { recursive: true });
        const tmp = `${this.registryFile}.${process.pid}.tmp`;
        fs.writeFileSync(tmp, `${JSON.stringify({ branches: all }, null, 2)}\n`);
        fs.renameSync(tmp, this.registryFile);
    }

    log(entry: BranchLogEntry): void {
        fs.mkdirSync(this.dir, { recursive: true });
        fs.appendFileSync(this.logFile, `${JSON.stringify(entry)}\n`);
        const lines = fs.readFileSync(this.logFile, 'utf8').split('\n').filter(Boolean);
        if (lines.length > this.cap + 100) {
            const tmp = `${this.logFile}.${process.pid}.tmp`;
            fs.writeFileSync(tmp, `${lines.slice(-this.cap).join('\n')}\n`);
            fs.renameSync(tmp, this.logFile);
        }
    }

    entries(): BranchLogEntry[] {
        let text = '';
        try { text = fs.readFileSync(this.logFile, 'utf8'); } catch { return []; }
        return text.split('\n').filter(Boolean).flatMap((l) => { try { return [JSON.parse(l) as BranchLogEntry]; } catch { return []; } });
    }
}

let configured: BranchStore | undefined;

/** Activation: the machine's store in `dir` (`<globalStorage>/branches`). */
export function configureBranchStore(dir: string): void {
    configured = new FileBranchStore(dir);
}

/** The machine's store; undefined before activation configured it. */
export function machineBranchStore(): BranchStore | undefined {
    return configured;
}
