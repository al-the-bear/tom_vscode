/**
 * The lookups every reader of the project listing shares (services/workspaceProjects.ts): a project by its name, the
 * projects under a folder, a project's folder as a `git://` resource, and the project a path lies in — a path inside
 * a worktree (`<main clone>@<branch>`) resolved to the main clone's project.
 *
 * Pure: the listing and the repositories are passed in. vscode-free.
 */

import type { WorkspaceProject } from './workspaceProjects';
import { formatTodoResource, todoResourceFromRemote } from '../utils/todoResource';

/** A path with `/` separators, no trailing `/`, lower case on Windows: what two paths are compared by. */
export function projectPathKey(p: string, platform: string = process.platform): string {
    const normalized = p.replace(/\\/g, '/').replace(/\/+$/, '');
    return platform === 'win32' ? normalized.toLowerCase() : normalized;
}

/** Whether [inner] is [outer] or lies below it (whole segments). */
function isAtOrBelow(inner: string, outer: string): boolean {
    return inner === outer || inner.startsWith(`${outer}/`);
}

/**
 * [p] with every worktree segment (`<main clone folder>@<branch>`) replaced by the main clone's folder: a path inside
 * a worktree as the same path in the main clone. A segment starting with `@` (a scoped npm folder) is left alone.
 */
export function mainClonePath(p: string): string {
    return p.replace(/([^/\\@]+)@[^/\\]*/g, '$1');
}

/** The innermost listed project holding [dir] (the folder itself or one above it); a worktree path counts as its main clone's. */
export function nearestListedProject(projects: readonly WorkspaceProject[], dir: string): WorkspaceProject | undefined {
    const target = projectPathKey(mainClonePath(dir));
    let best: WorkspaceProject | undefined;
    let bestLength = -1;
    for (const p of projects) {
        const root = projectPathKey(p.absolutePath);
        if (isAtOrBelow(target, root) && root.length > bestLength) {
            best = p;
            bestLength = root.length;
        }
    }
    return best;
}

/** What {@link projectByName} answers. */
export type ProjectByName =
    | { kind: 'found'; project: WorkspaceProject }
    | { kind: 'ambiguous'; candidates: WorkspaceProject[] }
    | { kind: 'unknown' };

/**
 * The project with the full name [name] (buildkit's `name`, exactly). Names are not unique everywhere yet: several
 * projects of that name answer `ambiguous` with all of them, in listing order.
 */
export function projectByName(projects: readonly WorkspaceProject[], name: string): ProjectByName {
    const candidates = projects.filter((p) => p.name === name);
    if (candidates.length === 0) { return { kind: 'unknown' }; }
    return candidates.length === 1 ? { kind: 'found', project: candidates[0] } : { kind: 'ambiguous', candidates };
}

/**
 * The projects at or below [folder], in listing order: an absolute folder is compared with each project's
 * `absolutePath`, a relative one (`./` and a trailing `/` ignored; `.` or empty: all) with its listing-relative `path`.
 */
export function projectsUnder(projects: readonly WorkspaceProject[], folder: string): WorkspaceProject[] {
    const isAbsolute = /^([A-Za-z]:)?[\\/]/.test(folder);
    if (isAbsolute) {
        const key = projectPathKey(folder);
        return projects.filter((p) => isAtOrBelow(projectPathKey(p.absolutePath), key));
    }
    const rel = folder.replace(/\\/g, '/').replace(/^\.\/+/, '').replace(/\/+$/, '');
    if (rel === '' || rel === '.') { return [...projects]; }
    return projects.filter((p) => isAtOrBelow(p.path, rel));
}

/** A cloned repository: its folder (absolute) and its remote. */
export interface ListedRepository {
    absolutePath: string;
    url: string;
}

/** What {@link resourceOfProject} answers. */
export type ProjectResource =
    | { ok: true; resource: string; repository: ListedRepository }
    | { ok: false; reason: string };

/**
 * The project's folder in the resource notation, `git://<server>/<owner>/<repository>#<path in the repository>/`,
 * from the innermost repository whose folder holds it (nested repositories: the inner one); a project at a
 * repository's own folder is the whole repository. A project in no repository, or one whose remote is no
 * `<owner>/<repository>` on a server, answers the reason.
 */
export function resourceOfProject(project: WorkspaceProject, repositories: readonly ListedRepository[]): ProjectResource {
    const target = projectPathKey(mainClonePath(project.absolutePath));
    let repo: ListedRepository | undefined;
    let repoKey = '';
    for (const r of repositories) {
        const key = projectPathKey(r.absolutePath);
        if (isAtOrBelow(target, key) && key.length > repoKey.length) {
            repo = r;
            repoKey = key;
        }
    }
    if (!repo) { return { ok: false, reason: `the project ${project.name} (${project.path}) lies in no listed repository` }; }
    const inRepo = target.slice(repoKey.length).replace(/^\/+/, '');
    try {
        const resource = todoResourceFromRemote(repo.url, undefined, inRepo ? `${inRepo}/` : undefined);
        return { ok: true, resource: formatTodoResource(resource), repository: repo };
    } catch (e) {
        return { ok: false, reason: `the repository at ${repo.absolutePath} has no usable remote: ${(e as Error).message}` };
    }
}
