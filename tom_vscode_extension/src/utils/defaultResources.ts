/**
 * A quest's default resources (collab_execution 02_cex7, caf_03f / caf_03h): `defaultResources` in the quest's
 * `config/extension_config.<quest>.yaml` (managers/extensionConfigStore.ts reads and writes it), a list in the
 * resource notation (utils/todoResource.ts): `git://<server>/<owner>/<repository>[@<branch>][#<path>]`,
 * `git-release://…`, `named://<name>`.
 *
 * - **The last step of the resource lookup:** an item whose todo names neither packages nor resources, and whose
 *   group and release name none, falls back to them ({@link withQuestDefaultResources}).
 * - **The read-in's project documents:** the quest keeper's read-in names the documentation of the folders they
 *   resolve to (services/questKeeperLive.ts).
 * - **Which quests a merge or a tag reaches:** those whose default resources lie in the repository
 *   (handlers/whatChangedLive.ts).
 *
 * Pure.
 */

import { normaliseTodoResource, todoResourceFromRemote, tryParseTodoResource, type TodoResource } from './todoResource';

/** The section of the quest's extension configuration. */
export const DEFAULT_RESOURCES_SECTION = 'defaultResources';

/** An entry that is no resource, and why. */
export interface RefusedResource {
    entry: string;
    reason: string;
}

/**
 * The list in its normal form: each entry normalised (an older form mapped), the same resource once, in the order
 * given; an entry that is no resource is refused with the reason.
 */
export function normalizeDefaultResources(raw: unknown): { resources: string[]; refused: RefusedResource[] } {
    const resources: string[] = [];
    const refused: RefusedResource[] = [];
    for (const entry of Array.isArray(raw) ? raw : []) {
        if (typeof entry !== 'string' || !entry.trim()) {
            refused.push({ entry: String(entry), reason: 'not a resource: a text in the resource notation is expected' });
            continue;
        }
        try {
            const normal = normaliseTodoResource(entry.trim());
            if (!resources.includes(normal)) { resources.push(normal); }
        } catch (e) {
            refused.push({ entry, reason: (e as Error).message });
        }
    }
    return { resources, refused };
}

/** The resources an item claims: what the earlier steps found, else (none found: `undefined`) the quest's defaults. `[]` is a choice and stays. */
export function withQuestDefaultResources(found: readonly string[] | undefined, defaults: readonly string[]): string[] {
    return found !== undefined ? [...found] : [...defaults];
}

/** A cloned repository: its folder (absolute) and its remote. */
export interface ResourceRepository {
    absolutePath: string;
    url: string;
}

/** The repository part of a git resource, as compared: server, owner, repository (any case for the server). */
function repositoryKey(r: TodoResource): string | undefined {
    if (r.type !== 'git' || !r.server || !r.owner || !r.repository) { return undefined; }
    return `${r.server.toLowerCase()}/${r.owner}/${r.repository}`;
}

/** The repository key of a remote url (`git@github.com:o/r.git`, `https://github.com/o/r`), or undefined. */
export function remoteRepositoryKey(url: string): string | undefined {
    try { return repositoryKey(todoResourceFromRemote(url)); } catch { return undefined; }
}

/**
 * The local folder a resource names on this machine: the clone of its repository (matched by its remote) and the
 * path in it; undefined for a resource that is no `git://` one or whose repository is not cloned here.
 */
export function localFolderOfResource(resource: string, repositories: readonly ResourceRepository[]): string | undefined {
    const parsed = tryParseTodoResource(resource);
    const key = parsed ? repositoryKey(parsed) : undefined;
    if (!parsed || !key) { return undefined; }
    const repo = repositories.find((r) => remoteRepositoryKey(r.url) === key);
    if (!repo) { return undefined; }
    const rel = (parsed.path ?? '').replace(/\/+$/, '');
    return rel ? `${repo.absolutePath.replace(/[\\/]+$/, '')}/${rel}` : repo.absolutePath;
}

/** Whether a default resource lies in the repository whose remote is `url` (a merge or a tag there reaches its quest). */
export function resourceInRepository(resource: string, url: string): boolean {
    const parsed = tryParseTodoResource(resource);
    const key = parsed ? repositoryKey(parsed) : undefined;
    return !!key && key === remoteRepositoryKey(url);
}
