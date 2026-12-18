/* eslint-disable @typescript-eslint/no-require-imports -- the live ports load the window's modules on use */
/**
 * The live ports of the issue views and the Status Page's *Issue flow* (services/issueViews.ts): the workspace's quests,
 * the composed repos.yaml with each repository's projects (tomAi_listRepositories), the GitHub issue provider, the
 * issuekit the build-tool lookup finds (run without blocking the window), and `buildkit_master.yaml`'s `issuekit:`.
 */

import * as fs from 'fs';
import * as path from 'path';
import { parse as parseYaml } from 'yaml';

import type { IssueViewsPorts } from '../services/issueViews';

const readYaml = (file: string): unknown => { try { return parseYaml(fs.readFileSync(file, 'utf8')); } catch { return undefined; } };

/** The live ports: the workspace's quests, the composed repos.yaml, the GitHub provider, the bundled issuekit. */
export function liveIssueViewsPorts(): IssueViewsPorts {
    const paths = require('../utils/workspacePaths') as typeof import('../utils/workspacePaths');
    return {
        quests: () => {
            const todos = require('../managers/questTodoManager') as typeof import('../managers/questTodoManager');
            return todos.listQuestIds();
        },
        questFolder: (quest) => paths.WsPaths.ai('quests', quest) || undefined,
        repositories: async () => {
            const tools = require('./repository-tools') as typeof import('./repository-tools');
            const answer = JSON.parse(await tools.listRepositoriesImpl(tools.liveRepositorySource, { includeProjects: true })) as { ok?: boolean; repositories?: Array<{ path: string; url?: string; projects?: string[] }> };
            return (answer.repositories ?? []).map((r) => ({ path: r.path, ...(r.url ? { url: r.url } : {}), ...(r.projects ? { projects: r.projects } : {}) }));
        },
        openReports: async (repo) => {
            const { getIssueProvider } = require('../services/issueProvider') as typeof import('../services/issueProvider');
            const provider = getIssueProvider('github');
            if (!provider) { throw new Error('no GitHub issue provider'); }
            return (await provider.listIssues(repo, 'open')).map((i) => ({
                number: i.number, title: i.title, state: i.state, labels: i.labels, url: i.url, author: { name: i.author?.name }, updatedAt: i.updatedAt,
            }));
        },
        forwardedReports: async (quest, owners) => {
            const { getIssueProvider } = require('../services/issueProvider') as typeof import('../services/issueProvider');
            const provider = getIssueProvider('github');
            if (!provider?.searchIssues) { throw new Error('no GitHub issue search'); }
            const query = `is:issue is:open label:"tom-quest:${quest}" ${owners.map((o) => `user:${o}`).join(' ')}`;
            return (await provider.searchIssues(query)).map(({ repoId, issue: i }) => ({
                repo: repoId,
                report: { number: i.number, title: i.title, state: i.state, labels: i.labels, url: i.url, author: { name: i.author?.name }, updatedAt: i.updatedAt },
            }));
        },
        statuses: () => {
            const cfg = require('../services/issuePanelConfig') as typeof import('../services/issuePanelConfig');
            return cfg.loadPanelConfig('issues').statuses;
        },
        issuekit: async (args) => {
            const runner = require('../services/issuekitRunner') as typeof import('../services/issuekitRunner');
            const root = paths.WsPaths.wsRoot ?? process.cwd();
            return runner.runIssuekitAsync(root, args);
        },
        issuekitSettings: () => {
            const root = paths.WsPaths.wsRoot;
            const file = root ? path.join(root, 'buildkit_master.yaml') : undefined;
            const doc = file && fs.existsSync(file) ? readYaml(file) : undefined;
            const section = doc && typeof doc === 'object' ? (doc as Record<string, unknown>).issuekit : undefined;
            return { ...(file && fs.existsSync(file) ? { file } : {}), settings: section && typeof section === 'object' ? section as Record<string, unknown> : {} };
        },
    };
}
