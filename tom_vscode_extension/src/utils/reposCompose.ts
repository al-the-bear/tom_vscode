/**
 * The composed view of a Tom root's repository list (repos.yaml version 2, schema
 * `.tom/json-schema/repos/repos.schema.json`; the fleet skills' `.claude/skills/_lib/repos.py` and tom_build_base's
 * `ReposManifest.read` compose it the same way).
 *
 * An entry of `kind: workspace` is a workspace folder with its own `repos.yaml`: `workspace:` (its description)
 * instead of `root:`, version 2, and its `repos`, `links` and `unmanaged` with paths relative to its folder; it may
 * list workspaces in turn. The view is the root's file plus the file of every workspace cloned on this machine, each
 * path prefixed with its workspace's. Presence decides: a workspace that is not cloned is only its own entry
 * (`present: false`), and nothing below its folder is in the view, whichever file lists it. An entry listed in two
 * files, a workspace's file with `root:` or below version 2, and a workspace entry with `hosts:` are problems; the
 * readers name them and go on with the rest.
 *
 * No vscode here: the files are read through {@link ComposeSource}, so tests run it on a temporary tree.
 */

import * as path from 'path';
import { parse as parseYaml } from 'yaml';

/** The repository list's file name, at the root and in each workspace. */
export const REPOS_LIST_FILE = 'repos.yaml';

/** What the composition reads. */
export interface ComposeSource {
    /** A file's text; undefined when it cannot be read. */
    readText(file: string): string | undefined;
    /** Whether a folder is a git checkout (holds `.git`). */
    isCheckout(dir: string): boolean;
}

/** One row of a file, its path made root-relative. */
export interface ComposedRow {
    /** Root-relative, `/`-separated. */
    path: string;
    /** The row as written (its own `path` relative to its file's folder). */
    record: Record<string, unknown>;
    /** The workspace whose file lists it (root-relative path); '' for the root's file. */
    workspace: string;
    /** Where it is written: `repos[<i>]` in the root's file, `<file>: repos[<i>]` in a workspace's. */
    where: string;
}

/** A `repos:` row: also whether it is in the view on this machine (false only for a workspace not cloned here). */
export interface ComposedEntry extends ComposedRow {
    present: boolean;
}

export interface ComposedRepos {
    /** The root file's `root:` record; undefined when it has none. */
    root?: Record<string, unknown>;
    entries: ComposedEntry[];
    links: ComposedRow[];
    unmanaged: ComposedRow[];
    /** What the readers name and pass over, one line each (`<file>: <what>`). */
    problems: string[];
}

const toPosix = (p: string): string => p.split('\\').join('/').replace(/^\.\//, '').replace(/\/+$/, '');
const asRecord = (v: unknown): Record<string, unknown> | undefined =>
    (v && typeof v === 'object' && !Array.isArray(v) ? v as Record<string, unknown> : undefined);
const rowsOf = (v: unknown): Record<string, unknown>[] =>
    (Array.isArray(v) ? v.map(asRecord).filter((r): r is Record<string, unknown> => r !== undefined) : []);

/**
 * Compose the view of the root `root` (absolute). Throws when the root's `repos.yaml` is missing (`missing: true` on
 * the error), does not parse, or is no mapping with a `repos:` list.
 */
export function composeRepos(root: string, src: ComposeSource): ComposedRepos {
    const rootFile = path.join(root, REPOS_LIST_FILE);
    const text = src.readText(rootFile);
    if (text === undefined) {
        throw Object.assign(new Error(`no repos.yaml at the Tom root: ${rootFile}`), { missing: true });
    }
    const top = asRecord(parseYaml(text));
    if (!top) { throw new Error('repos.yaml is not a mapping'); }
    if (!Array.isArray(top.repos)) { throw new Error('repos.yaml has no `repos:` list'); }

    const out: ComposedRepos = { ...(asRecord(top.root) ? { root: asRecord(top.root) } : {}), entries: [], links: [], unmanaged: [], problems: [] };
    const listedIn = new Map<string, string>();
    const claim = (p: string, file: string): boolean => {
        const before = listedIn.get(p);
        if (before !== undefined && before !== file) {
            out.problems.push(`${p}: listed in two files (${before} and ${file})`);
            return false;
        }
        listedIn.set(p, file);
        return true;
    };

    const add = (doc: Record<string, unknown>, prefix: string, file: string): void => {
        const full = (p: string): string => (prefix ? `${prefix}/${p}` : p);
        const at = prefix ? `${file}: ` : '';
        for (const [i, record] of rowsOf(doc.repos).entries()) {
            const own = typeof record.path === 'string' ? toPosix(record.path) : '';
            if (!own) { out.problems.push(`${at}repos[${i}]: needs path, url and kind`); continue; }
            const p = full(own);
            if (!claim(p, file)) { continue; }
            const isWorkspace = record.kind === 'workspace';
            if (isWorkspace && record.hosts !== undefined) {
                out.problems.push(`${file}: ${own}: a workspace has no hosts (presence decides)`);
            }
            const folder = path.join(root, ...p.split('/'));
            const present = !isWorkspace || src.isCheckout(folder);
            out.entries.push({ path: p, record, workspace: prefix, where: `${at}repos[${i}]`, present });
            if (!isWorkspace || !present) { continue; }
            const nestedFile = `${p}/${REPOS_LIST_FILE}`;
            const nestedText = src.readText(path.join(folder, REPOS_LIST_FILE));
            if (nestedText === undefined) { continue; } // a workspace without its own list yet
            let nested: Record<string, unknown> | undefined;
            try { nested = asRecord(parseYaml(nestedText)); } catch (e) {
                out.problems.push(`${nestedFile}: does not parse: ${(e as Error).message}`);
                continue;
            }
            const problem = !nested ? 'is not a mapping'
                : nested.root !== undefined ? 'root: a workspace\'s file has `workspace:` instead'
                    : !asRecord(nested.workspace) ? 'workspace: missing (its description)'
                        : typeof nested.version !== 'number' || nested.version < 2 ? 'version: a workspace\'s file is version 2'
                            : undefined;
            if (problem) { out.problems.push(`${nestedFile}: ${problem}`); continue; }
            add(nested!, p, nestedFile);
        }
        for (const [name, list] of [['links', out.links], ['unmanaged', out.unmanaged]] as const) {
            for (const [i, record] of rowsOf(doc[name]).entries()) {
                const own = typeof record.path === 'string' ? toPosix(record.path) : '';
                if (own && claim(full(own), file)) { list.push({ path: full(own), record, workspace: prefix, where: `${at}${name}[${i}]` }); }
            }
        }
    };
    add(top, '', REPOS_LIST_FILE);

    const absent = out.entries.filter((e) => !e.present).map((e) => e.path);
    const below = (p: string): boolean => absent.some((a) => p.startsWith(`${a}/`));
    return {
        ...out,
        entries: out.entries.filter((e) => !below(e.path)),
        links: out.links.filter((l) => !below(l.path)),
        unmanaged: out.unmanaged.filter((u) => !below(u.path)),
    };
}

/** A quest's recorded repository that lies in a workspace not cloned on this machine. */
export interface RepositoryInAbsentWorkspace {
    /** The repository as the quest records it (root-relative). */
    repository: string;
    /** The absent workspace (root-relative), the deepest that holds it. */
    workspace: string;
}

/**
 * The repositories of `repositories` (root-relative paths, as a quest's `quest.yaml` records them) that lie in one of
 * the `absentWorkspaces` (root-relative paths of `kind: workspace` entries not cloned here), each with the deepest
 * such workspace: the workspace itself or a path below it.
 */
export function repositoriesInAbsentWorkspaces(repositories: readonly string[], absentWorkspaces: readonly string[]): RepositoryInAbsentWorkspace[] {
    const out: RepositoryInAbsentWorkspace[] = [];
    for (const raw of repositories) {
        const repository = toPosix(raw);
        const holders = absentWorkspaces.map(toPosix).filter((w) => repository === w || repository.startsWith(`${w}/`));
        if (!holders.length) { continue; }
        out.push({ repository: raw, workspace: holders.reduce((a, b) => (b.length > a.length ? b : a)) });
    }
    return out;
}
