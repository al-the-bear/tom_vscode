/**
 * The quest's default resources as tools (collab_execution 02_cex7): `tomAi_getDefaultResources` and
 * `tomAi_setDefaultResources` over `defaultResources` of `config/extension_config.<quest>.yaml`
 * (managers/extensionConfigStore.ts, utils/defaultResources.ts). The @TOM QUEST view DEFAULT RESOURCES edits the
 * same list (handlers/defaultResources-handler.ts).
 */

import * as path from 'path';
import type { SharedToolDefinition } from './shared-tool-registry';
import { localFolderOfResource, normalizeDefaultResources, type RefusedResource, type ResourceRepository } from '../utils/defaultResources';
import { projectByName, resourceOfProject } from '../services/projectLookups';
import type { WorkspaceProject } from '../services/workspaceProjects';

/** What the tools need of the window. */
export interface DefaultResourcesDeps {
    currentQuest(): string | undefined;
    questExists(quest: string): boolean;
    /** The quest's list as stored, normalised. */
    read(quest: string): string[];
    write(quest: string, resources: readonly string[]): { ok: true; resources: string[] } | { ok: false; refused: RefusedResource[] };
    /** The cloned repositories (repos.yaml): where a resource is on this machine. */
    repositories(): ResourceRepository[];
    /** The Tom root: folders are answered relative to it. */
    root(): string | undefined;
    /** The quest's project listing (for `addProjects`); undefined when there is none. */
    listProjects(quest: string): Promise<WorkspaceProject[] | undefined>;
}

/** One default resource as the tools and the view show it. */
export interface DefaultResourceInfo {
    resource: string;
    /** Its folder on this machine, relative to the Tom root; absent when it is not cloned here or no `git://` one. */
    folder?: string;
    absoluteFolder?: string;
}

/** The list with where each resource is on this machine. */
export function describeDefaultResources(deps: Pick<DefaultResourcesDeps, 'repositories' | 'root'>, resources: readonly string[]): DefaultResourceInfo[] {
    const repos = deps.repositories();
    const root = deps.root();
    return resources.map((resource) => {
        const abs = localFolderOfResource(resource, repos);
        if (!abs) { return { resource }; }
        const rel = root ? path.relative(root, abs).split(path.sep).join('/') || '.' : abs;
        return { resource, folder: rel, absoluteFolder: abs };
    });
}

function err(error: string, extra: Record<string, unknown> = {}): string { return JSON.stringify({ ok: false, error, ...extra }); }

/** The quest a call means: `quest`, else the window's; checked. */
function questOf(deps: DefaultResourcesDeps, quest: unknown): { quest: string } | { error: string } {
    const q = typeof quest === 'string' && quest.trim() ? quest.trim() : deps.currentQuest();
    if (!q || q === 'default') { return { error: 'No quest: name one with `quest` (this window has none).' }; }
    if (!deps.questExists(q)) { return { error: `Quest "${q}" does not exist (no folder under _ai/quests/).` }; }
    return { quest: q };
}

export interface GetDefaultResourcesInput { quest?: string }

export async function getDefaultResourcesImpl(deps: DefaultResourcesDeps, input: GetDefaultResourcesInput): Promise<string> {
    const q = questOf(deps, input?.quest);
    if ('error' in q) { return err(q.error); }
    return JSON.stringify({ ok: true, quest: q.quest, resources: describeDefaultResources(deps, deps.read(q.quest)) }, null, 2);
}

export interface SetDefaultResourcesInput {
    quest?: string;
    /** The whole list (replaces it). */
    resources?: string[];
    /** Added to the list. */
    add?: string[];
    /** Removed from the list (in any form the notation reads). */
    remove?: string[];
    /** Packages (full project names, as tomAi_listProjects answers them): their folders added. */
    addProjects?: string[];
}

export async function setDefaultResourcesImpl(deps: DefaultResourcesDeps, input: SetDefaultResourcesInput): Promise<string> {
    const q = questOf(deps, input?.quest);
    if ('error' in q) { return err(q.error); }
    const hasEdit = input.add !== undefined || input.remove !== undefined || input.addProjects !== undefined;
    if (input.resources !== undefined && hasEdit) { return err('Pass `resources` (the whole list) or `add` / `remove` / `addProjects`, not both.'); }
    if (input.resources === undefined && !hasEdit) { return err('Nothing to set: pass `resources`, or `add` / `remove` / `addProjects`.'); }
    let next: string[];
    if (input.resources !== undefined) {
        next = [...input.resources];
    } else {
        next = deps.read(q.quest);
        const removing = normalizeDefaultResources(input.remove ?? []);
        if (removing.refused.length) { return err('`remove` holds entries that are no resource.', { refused: removing.refused }); }
        next = next.filter((r) => !removing.resources.includes(r));
        next.push(...(input.add ?? []));
        if (input.addProjects?.length) {
            const listing = await deps.listProjects(q.quest);
            if (!listing) { return err('The project listing is not available: no package can be added.'); }
            const refused: RefusedResource[] = [];
            for (const name of input.addProjects) {
                const found = projectByName(listing, name);
                if (found.kind !== 'found') {
                    refused.push({ entry: name, reason: found.kind === 'ambiguous' ? `ambiguous: ${found.candidates.map((p) => p.path).join(', ')}` : 'no listed project has this name' });
                    continue;
                }
                const r = resourceOfProject(found.project, deps.repositories());
                if (r.ok) { next.push(r.resource); } else { refused.push({ entry: name, reason: r.reason }); }
            }
            if (refused.length) { return err('Some packages cannot be added.', { refused }); }
        }
    }
    const written = deps.write(q.quest, next);
    if (!written.ok) { return err('Not written: some entries are no resource.', { refused: written.refused }); }
    return JSON.stringify({ ok: true, quest: q.quest, resources: describeDefaultResources(deps, written.resources) }, null, 2);
}

export const GET_DEFAULT_RESOURCES_TOOL_DEF: SharedToolDefinition<GetDefaultResourcesInput> = {
    name: 'tomAi_getDefaultResources',
    displayName: 'Get Default Resources',
    description:
        'A quest\'s default resources (`defaultResources` of its `config/extension_config.<quest>.yaml`), in the resource notation ' +
        '(`git://<server>/<owner>/<repository>[@<branch>][#<path>]`, `git-release://…`, `named://<name>`): the last step of the ' +
        'resource lookup (an item whose todo names neither packages nor resources, nor its group or release, claims them), the ' +
        'projects the quest keeper\'s read-in documents, the quests a merge or tag reaches. Answers `{ok, quest, resources: ' +
        '[{resource, folder?, absoluteFolder?}]}` — `folder` where it is on this machine (relative to the Tom root), absent when ' +
        'not cloned here. `quest` default this window\'s. Read-only.',
    tags: ['quest', 'resources', 'tom-ai-chat'],
    readOnly: true,
    inputSchema: { type: 'object', properties: { quest: { type: 'string', description: 'The quest; default this window\'s.' } } },
    execute: async () => '{"ok":false,"error":"execute() is installed below"}',
};

export const SET_DEFAULT_RESOURCES_TOOL_DEF: SharedToolDefinition<SetDefaultResourcesInput> = {
    name: 'tomAi_setDefaultResources',
    displayName: 'Set Default Resources',
    description:
        'Set a quest\'s default resources (see tomAi_getDefaultResources): `resources` replaces the list; or edit it with `add` ' +
        '(resources), `remove` (resources, in any form the notation reads) and `addProjects` (full project names, as ' +
        'tomAi_listProjects answers them: each package\'s folder as `git://…#<path>/`). Entries are normalised (older forms ' +
        'mapped) and kept once. Refused, nothing written: an entry that is no resource, a package not listed, ambiguous or in ' +
        'no listed repository (`refused` names each with the reason). `[]` removes the list. Answers the list written.',
    tags: ['quest', 'resources', 'tom-ai-chat'],
    readOnly: false,
    inputSchema: {
        type: 'object',
        properties: {
            quest: { type: 'string', description: 'The quest; default this window\'s.' },
            resources: { type: 'array', items: { type: 'string' }, description: 'The whole list, replacing it.' },
            add: { type: 'array', items: { type: 'string' }, description: 'Resources to add.' },
            remove: { type: 'array', items: { type: 'string' }, description: 'Resources to remove.' },
            addProjects: { type: 'array', items: { type: 'string' }, description: 'Full project names whose folders to add.' },
        },
    },
    execute: async () => '{"ok":false,"error":"execute() is installed below"}',
};

/* eslint-disable @typescript-eslint/no-require-imports -- loaded on use: the tools load without the managers */
/** The tools' window: the quest configuration, repos.yaml, the project listing. */
export const liveDefaultResourcesDeps: DefaultResourcesDeps = {
    currentQuest: () => {
        const { WsPaths } = require('../utils/workspacePaths.js') as typeof import('../utils/workspacePaths');
        return WsPaths.getWorkspaceQuestId() || undefined;
    },
    questExists: (quest) => (require('../managers/questTodoManager.js') as typeof import('../managers/questTodoManager')).questExists(quest),
    read: (quest) => (require('../managers/extensionConfigStore.js') as typeof import('../managers/extensionConfigStore')).readDefaultResources(quest),
    write: (quest, resources) => (require('../managers/extensionConfigStore.js') as typeof import('../managers/extensionConfigStore')).writeDefaultResources(resources, quest),
    repositories: () => {
        const { readReposFile, liveRepositorySource } = require('./repository-tools.js') as typeof import('./repository-tools');
        const read = readReposFile(liveRepositorySource);
        if (!read.ok) { return []; }
        const repos = read.entries.filter((e) => e.cloned).map((e) => ({ absolutePath: path.join(read.root, ...e.path.split('/')), url: e.url }));
        return read.rootRepository.url ? [...repos, { absolutePath: read.root, url: read.rootRepository.url }] : repos;
    },
    root: () => {
        const { liveRepositorySource } = require('./repository-tools.js') as typeof import('./repository-tools');
        return liveRepositorySource.root();
    },
    listProjects: async (quest) => {
        const { listQuestProjects } = require('./repository-tools.js') as typeof import('./repository-tools');
        return (await listQuestProjects(quest).catch(() => undefined))?.projects;
    },
};
/* eslint-enable @typescript-eslint/no-require-imports */

export const GET_DEFAULT_RESOURCES_TOOL: SharedToolDefinition<GetDefaultResourcesInput> = { ...GET_DEFAULT_RESOURCES_TOOL_DEF, execute: (input) => getDefaultResourcesImpl(liveDefaultResourcesDeps, input ?? {}) };
export const SET_DEFAULT_RESOURCES_TOOL: SharedToolDefinition<SetDefaultResourcesInput> = { ...SET_DEFAULT_RESOURCES_TOOL_DEF, execute: (input) => setDefaultResourcesImpl(liveDefaultResourcesDeps, input ?? {}) };

/** The default-resources tools, as registered. */
export const DEFAULT_RESOURCES_TOOLS = [GET_DEFAULT_RESOURCES_TOOL, SET_DEFAULT_RESOURCES_TOOL];
