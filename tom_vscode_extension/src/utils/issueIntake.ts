/**
 * The incoming repositories of the quests (collab_execution 11_cex1; the design `_ai/quests/build_tom/issues_in_quests.md`
 * § 7.1, as issuekit's `:incoming` and `:validate` read them): the GitHub repositories whose reports a quest takes in.
 *
 * - **By default** the GitHub repositories (the remote of the composed repos.yaml entries) that hold the projects of the
 *   quest's products (`products[].projects` of its `quest.yaml`).
 * - **Plus and minus** the quest record's `issue_intake: {add: [<owner>/<repo>], exclude: [<owner>/<repo>]}`.
 * - **Owned by at most one quest:** a repository two quests take in is refused — it is no quest's incoming repository
 *   until one of them gives it up — and named in `claimedTwice`. A repository with open reports that no quest takes in is
 *   *unowned* ({@link unownedRepositories}).
 *
 * Repositories are compared as `<owner>/<repo>`, lower case. Pure.
 */

/** A quest as the intake reads it. */
export interface IntakeQuest {
    quest: string;
    /** The buildkit project ids of its products. */
    projects: readonly string[];
    /** `issue_intake.add` / `issue_intake.exclude` of its `quest.yaml`. */
    add?: readonly string[];
    exclude?: readonly string[];
}

/** A repository of the composed repos.yaml: its remote and the buildkit projects inside it. */
export interface IntakeRepository {
    path: string;
    url?: string;
    projects?: readonly string[];
}

export interface IntakeResult {
    /** Each quest's incoming repositories (`<owner>/<repo>`), sorted; refused ones left out. */
    byQuest: Record<string, string[]>;
    /** The quest that takes each repository in. */
    owner: Record<string, string>;
    /** Repositories two or more quests take in: refused. */
    claimedTwice: Array<{ repo: string; quests: string[] }>;
}

/** `<owner>/<repo>` of a GitHub remote (`git@github.com:o/r.git`, `https://github.com/o/r`, `o/r`), lower case; else undefined. */
export function githubRepoOf(url: string | undefined): string | undefined {
    if (!url) { return undefined; }
    const s = url.trim();
    const m = /^(?:git@github\.com:|ssh:\/\/git@github\.com\/|https?:\/\/(?:www\.)?github\.com\/)?([A-Za-z0-9_.-]+)\/([A-Za-z0-9_.-]+?)(?:\.git)?\/?$/.exec(s);
    if (!m) { return undefined; }
    // A bare `o/r` is taken; any other host is no GitHub repository.
    if (!/github\.com/.test(s) && /[:@]|\/\//.test(s)) { return undefined; }
    return `${m[1]}/${m[2]}`.toLowerCase();
}

/** The incoming repositories of `quests`, refusing a repository two quests take in. */
export function incomingRepositories(quests: readonly IntakeQuest[], repositories: readonly IntakeRepository[]): IntakeResult {
    const reposOfProject = new Map<string, Set<string>>();
    for (const r of repositories) {
        const gh = githubRepoOf(r.url);
        if (!gh) { continue; }
        for (const p of r.projects ?? []) {
            if (!reposOfProject.has(p)) { reposOfProject.set(p, new Set()); }
            reposOfProject.get(p)!.add(gh);
        }
    }
    const claims = new Map<string, string[]>();
    const wanted: Record<string, Set<string>> = {};
    for (const q of quests) {
        const set = new Set<string>();
        for (const p of q.projects) { for (const r of reposOfProject.get(p) ?? []) { set.add(r); } }
        for (const r of q.add ?? []) { const gh = githubRepoOf(r); if (gh) { set.add(gh); } }
        for (const r of q.exclude ?? []) { const gh = githubRepoOf(r); if (gh) { set.delete(gh); } }
        wanted[q.quest] = set;
        for (const r of set) { claims.set(r, [...(claims.get(r) ?? []), q.quest]); }
    }
    const claimedTwice = [...claims.entries()].filter(([, qs]) => qs.length > 1).map(([repo, qs]) => ({ repo, quests: [...qs].sort() }))
        .sort((a, b) => a.repo.localeCompare(b.repo));
    const refused = new Set(claimedTwice.map((c) => c.repo));
    const byQuest: Record<string, string[]> = {};
    const owner: Record<string, string> = {};
    for (const q of quests) {
        byQuest[q.quest] = [...wanted[q.quest]].filter((r) => !refused.has(r)).sort();
        for (const r of byQuest[q.quest]) { owner[r] = q.quest; }
    }
    return { byQuest, owner, claimedTwice };
}

/** The repositories among `withOpenReports` that no quest takes in (a refused one included), sorted. */
export function unownedRepositories(withOpenReports: readonly string[], intake: IntakeResult): string[] {
    const out = new Set<string>();
    for (const r of withOpenReports) {
        const gh = githubRepoOf(r);
        if (gh && !intake.owner[gh]) { out.add(gh); }
    }
    return [...out].sort();
}

/** The `issue_intake` mapping of a parsed `quest.yaml` (`add`, `exclude` as lists of strings). */
export function issueIntakeOf(record: unknown): { add: string[]; exclude: string[] } {
    const r = record && typeof record === 'object' ? (record as Record<string, unknown>).issue_intake : undefined;
    const list = (v: unknown): string[] => (Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string' && x.trim() !== '') : []);
    if (!r || typeof r !== 'object') { return { add: [], exclude: [] }; }
    const m = r as Record<string, unknown>;
    return { add: list(m.add), exclude: list(m.exclude) };
}
