/* eslint-disable @typescript-eslint/no-require-imports -- the live ports load the window's modules on use */
/* eslint-disable @typescript-eslint/naming-convention -- the required modules keep their exported names (WsPaths, ProcessRepository, PromptQueueManager) */
/**
 * The live ports of the issue buttons (services/issueActions.ts): the issuekit the build-tool lookup finds, the
 * candidates write path's live ports, the quest's issue files, the GitHub issue provider for the report's side, VS Code's
 * pickers and confirmations, the issue-evaluation processes of `_ai/processes/`, the prompt queue, the release start
 * (`tomAi.startRelease`, when registered), RELEASE PLANNING and a release's delivery record (its `PRM`).
 *
 * `interactive: false` (an agent's tool call) leaves the pickers out, so an action that needs a pick is refused with
 * what to name; the human-only confirmations stay a modal question to the user.
 */

import * as vscode from 'vscode';

import type { IssueActionPorts } from '../services/issueActions';
import { liveIssueViewsPorts } from './issueViewsLive';

/** The issue flow's facet (`_ai/processes/issue/issue.flow.yaml`), when it is valid. */
export function liveIssueFacet(): import('../utils/processFlowFacet').FlowFacet | undefined {
    const { WsPaths } = require('../utils/workspacePaths') as typeof import('../utils/workspacePaths');
    const { ProcessRepository } = require('../utils/processRepository') as typeof import('../utils/processRepository');
    const dir = WsPaths.ai('processes');
    return dir ? new ProcessRepository(dir, WsPaths.ai('quests') ?? '').list().find((e) => e.id === 'issue')?.facet : undefined;
}

/** The live ports (see the module comment). */
export function liveIssueActionPorts(o: { interactive?: boolean } = {}): IssueActionPorts {
    const views = liveIssueViewsPorts();
    const interactive = o.interactive !== false;
    const issueViews = () => require('../services/issueViews') as typeof import('../services/issueViews');
    const provider = () => {
        const { getIssueProvider } = require('../services/issueProvider') as typeof import('../services/issueProvider');
        const p = getIssueProvider('github');
        if (!p) { throw new Error('no GitHub issue provider'); }
        return p;
    };
    return {
        issuekit: (args) => views.issuekit(args),
        candidates: (require('./releaseCandidatesLive') as typeof import('./releaseCandidatesLive')).liveCandidatePorts(),
        issues: (quest) => issueViews().acceptedState(views, quest, true).rows,
        productsForRepo: (quest, repo) => issueViews().productsForRepository(views, quest, repo),
        reports: {
            comment: async (repo, number, body) => { await provider().addComment(repo, number, body); },
            setLabel: async (repo, number, label, on) => {
                const p = provider();
                const has = (await p.getIssue(repo, number)).labels.includes(label);
                if (has !== on) { await p.toggleLabel(repo, number, label); }
            },
        },
        ask: {
            pick: async (items, placeholder) => {
                if (!interactive) { return undefined; }
                return (await vscode.window.showQuickPick(items.map((i) => ({ label: i.label, description: i.description, value: i.value })), { placeHolder: placeholder, ignoreFocusOut: true }))?.value;
            },
            confirm: async (message, yes) => (await vscode.window.showWarningMessage(message, { modal: true }, yes)) === yes,
        },
        evaluationProcesses: () => {
            const { liveProcessDefinitions } = require('../services/queuedProcessLive') as typeof import('../services/queuedProcessLive');
            const { inputKindOf } = require('../utils/processDefinition') as typeof import('../utils/processDefinition');
            return [...liveProcessDefinitions().values()]
                .filter((d) => (d.categories ?? []).includes('issue-acceptance') && inputKindOf(d) === 'issue')
                .map((d) => ({ id: d.id, name: d.name || d.id }));
        },
        queueProcess: async (process, run) => {
            const { PromptQueueManager } = require('../managers/promptQueueManager') as typeof import('../managers/promptQueueManager');
            const item = await PromptQueueManager.instance.enqueue({ originalText: '', process, run, runIsExplicit: true, initialStatus: 'pending' });
            return { id: item.id };
        },
        startRelease: async (input) => {
            if (!(await vscode.commands.getCommands(true)).includes('tomAi.startRelease')) {
                return { ok: false, code: 'noReleaseStart', error: 'No release start is registered yet (tomAi.startRelease, vscode_extension 10_rcy12): the emergency cannot be started.' };
            }
            const answer = await vscode.commands.executeCommand<unknown>('tomAi.startRelease', { product: `${input.product}@${input.quest}`, kind: input.kind, candidate: input.candidate, issue: input.issue, fromView: true });
            const a = answer && typeof answer === 'object' ? answer as { ok?: boolean; release?: string; code?: string; error?: string } : {};
            if (a.ok && typeof a.release === 'string') { return { ok: true, release: a.release }; }
            return { ok: false, code: a.code ?? 'notStarted', error: a.error ?? 'The release start answered no release.' };
        },
        openReleasePlanning: async (product, candidate) => {
            await vscode.commands.executeCommand('tomAi.showReleasePlanning', { product, ...(candidate ? { candidate } : {}) });
        },
        deliveredChangeItems: (release) => {
            const { buildReleaseView } = require('../utils/releaseView') as typeof import('../utils/releaseView');
            const { liveReleaseViewSources } = require('./releaseViewLive') as typeof import('./releaseViewLive');
            const sources = liveReleaseViewSources();
            if (!sources) { return undefined; }
            const version = release.slice(release.indexOf('@') + 1);
            const view = buildReleaseView(sources, { release, releasedLimit: 'all' });
            const model = view.products.flatMap((p) => [...p.inWork, ...p.released]).find((m) => m.version === version);
            const record = model?.prm?.deliveryRecord as { present?: boolean; items?: Array<{ changeItem?: string | null; delivered?: boolean | null }> } | undefined;
            if (!record || record.present === false) { return undefined; }
            return (record.items ?? []).filter((i) => i.delivered === true && typeof i.changeItem === 'string').map((i) => i.changeItem as string);
        },
        today: () => (require('../utils/todoDue') as typeof import('../utils/todoDue')).localDate(new Date()),
    };
}
