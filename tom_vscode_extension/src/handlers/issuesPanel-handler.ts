/**
 * Issues Panel Module
 *
 * Provides HTML, CSS, JS fragments and a message handler for issue management
 * panels.  Designed to be embedded inside the T3 panel as tabs.
 *
 * Two instances are created – one for ISSUES, one for TESTS – each scoped by a
 * prefix so their DOM element IDs do not collide.
 */

import { layoutWorkspaceFolder } from '../utils/workspaceLayout';
import * as vscode from 'vscode';
import * as path from 'path';
import * as fs from 'fs';
import { BatchedLoader } from '../utils/issueViewEngine';
import {
    IssueItem,
    IssueProvider,
    IssueProviderRepo,
    getIssueProvider,
    registerIssueProvider,
} from '../services/issueProvider';
import { GitHubIssueProvider } from './githubIssueProvider';
import { getConfigPath } from './handler_shared';
import { WsPaths } from '../utils/workspacePaths';
import { readMediaText } from '../utils/webviewLoader';
import { getPanelName, loadPanelConfig, type PanelMode } from '../services/issuePanelConfig';


// ============================================================================
// Provider initialisation
// ============================================================================

/** Per panel and state, the batched loader of its repositories' issues (kept 2 minutes; Refresh clears it). */
const panelLoaders = new Map<string, BatchedLoader<IssueItem[]>>();

function panelLoader(mode: PanelMode, state: string, provider: () => IssueProvider): BatchedLoader<IssueItem[]> {
    const key = `${mode}|${state}`;
    let loader = panelLoaders.get(key);
    if (!loader) {
        loader = new BatchedLoader<IssueItem[]>({ load: (repoId) => provider().listIssues(repoId, state), batchSize: 4, ttlMs: 120_000 });
        panelLoaders.set(key, loader);
    }
    return loader;
}

export function initIssueProviders(): void {
    registerIssueProvider(new GitHubIssueProvider());
}

// ============================================================================
// HTML fragment  (prefix is "issues" or "tests")
// ============================================================================

export function getIssuesHtmlFragment(prefix: string): string {
    // Body lives in media/issuesPanel/fragment.html with a {{prefix}} token
    // (the panel is instantiated twice, "issues" and "tests", scoping all
    // element IDs). readMediaText does no rewriting, so we substitute here.
    return readMediaText('issuesPanel', 'fragment.html').replace(/\{\{prefix\}\}/g, prefix);
}

// ============================================================================
// CSS  (component-level – no body / global reset)
// ============================================================================

export function getIssuesCss(): string {
    // Body lives in media/issuesPanel/style.css (verbatim, no rewriting).
    return readMediaText('issuesPanel', 'style.css');
}

// ============================================================================
// Script  (prefix-scoped IIFE – uses global `vscode` from T3 panel)
// ============================================================================

export function getIssuesScript(prefix: string, mode: PanelMode): string {
    // The IIFE body lives in media/issuesPanel/main.js (verbatim). The two
    // instance-scoped values (prefix + mode) are prepended as globals that the
    // static script reads. Two instances ("issues"/"tests") are concatenated
    // into one <script> by the host; because each IIFE runs synchronously
    // before the next prepend reassigns these vars, the values stay correct.
    return `var _issuesPrefix = ${JSON.stringify(prefix)};\n`
        + `var _issuesMode = ${JSON.stringify(mode)};\n`
        + readMediaText('issuesPanel', 'main.js');
}

// ============================================================================
// Extension-side message handler
// ============================================================================

export async function handleIssuesPanelMessage(msg: any, webview: vscode.Webview): Promise<void> {
    const mode: PanelMode = msg.panelMode;
    if (!mode) { return; }

    const config = loadPanelConfig(mode);

    function getProvider(): IssueProvider {
        const provider = getIssueProvider(config.provider);
        if (!provider) { throw new Error(`Issue provider "${config.provider}" is not registered`); }
        return provider;
    }

    switch (msg.type) {
        case 'issuesReady': {
            const configFilePath = getConfigPath() || '';
            const panelName = getPanelName(mode);
            // If config has errors, send them to client
            if (config.configError) {
                webview.postMessage({
                    type: 'issuesInit', repos: [], statuses: config.statuses, statusColors: config.statusColors,
                    labels: config.labels, panelMode: mode,
                    columnDefs: config.availableColumns, defaultColumns: config.defaultColumns,
                    allReposOption: config.allReposOption,
                    columnLabels: config.columnLabels, growthPriority: config.growthPriority,
                    configError: config.configError, configSection: `issuePanels.${panelName}`, configFilePath,
                });
                break;
            }
            const provider = getProvider();
            let repos: IssueProviderRepo[];
            const excludeSet = new Set(config.excludeRepos);
            // Parse additionalRepos: "Prefix:owner/repo" or just "owner/repo"
            const additional: IssueProviderRepo[] = config.additionalRepos.map(r => {
                const colonIdx = r.indexOf(':');
                if (colonIdx > 0) {
                    const prefix = r.substring(0, colonIdx);
                    const repoId = r.substring(colonIdx + 1);
                    return { id: repoId, displayName: `${prefix}: ${repoId}` };
                }
                return { id: r, displayName: r };
            });
            const additionalIds = new Set(additional.map(a => a.id));
            if (config.scanWorkspace) {
                const wsRepos = provider.discoverRepos();
                wsRepos.sort((a, b) => a.displayName.localeCompare(b.displayName));
                const filtered = wsRepos.filter(r => !additionalIds.has(r.id) && !excludeSet.has(r.id));
                repos = [...additional, ...filtered];
            } else {
                repos = [...additional];
            }
            webview.postMessage({
                type: 'issuesInit', repos, statuses: config.statuses, statusColors: config.statusColors,
                labels: config.labels, panelMode: mode,
                columnDefs: config.availableColumns, defaultColumns: config.defaultColumns,
                allReposOption: config.allReposOption,
                columnLabels: config.columnLabels, growthPriority: config.growthPriority,
                configError: null, configSection: `issuePanels.${panelName}`, configFilePath,
            });
            // "My Repos (<account>)": the account's own repos (no forks) among these, when the
            // provider knows the signed-in account. Sent after the list: it may ask GitHub.
            if (provider.accountRepos && repos.length > 0) {
                try {
                    const mine = await provider.accountRepos(repos.map((r) => r.id));
                    if (mine) {
                        webview.postMessage({ type: 'accountRepos', account: mine.account, repoIds: mine.repoIds, panelMode: mode });
                    }
                } catch {
                    // Optional: without an answer the panel simply offers no "My Repos".
                }
            }
            break;
        }

        case 'loadIssues': {
            // Several repositories (All Repos, My Repos): the issue panel engine's batched loading with its cache
            // (utils/issueViewEngine.ts, 11_cex1) — 4 at a time, each batch posted as it arrives; a repository that
            // cannot be read is greyed (`reposGreyed`) and the others go on. Refresh clears the cache.
            if (Array.isArray(msg.repoIds)) {
                const loader = panelLoader(mode, msg.state || 'all', () => getProvider());
                if (msg.refresh) { loader.clear(); }
                const result = await loader.loadAll(msg.repoIds.map(String), (part) => {
                    for (const v of part.values) { webview.postMessage({ type: 'issues', issues: v.value, repoId: v.key, panelMode: mode }); }
                });
                webview.postMessage({ type: 'reposGreyed', repos: result.greyed.map((g) => ({ repoId: g.key, error: g.error })), panelMode: mode });
                break;
            }
            try {
                const provider = getProvider();
                const issues = await provider.listIssues(msg.repoId, msg.state || 'all');
                webview.postMessage({ type: 'issues', issues, repoId: msg.repoId, panelMode: mode });
            } catch (e: any) {
                webview.postMessage({ type: 'issuesError', message: e.message, panelMode: mode });
            }
            break;
        }

        case 'loadComments': {
            try {
                const provider = getProvider();
                const comments = await provider.listComments(msg.repoId, msg.issueNumber);
                webview.postMessage({ type: 'comments', comments, issueNumber: msg.issueNumber, panelMode: mode });
            } catch (e: any) {
                webview.postMessage({ type: 'issuesError', message: e.message, panelMode: mode });
            }
            break;
        }

        case 'createIssue': {
            try {
                const provider = getProvider();
                const issue = await provider.createIssue(msg.repoId, msg.title, msg.body || '');
                webview.postMessage({ type: 'issueCreated', issue, panelMode: mode });
                vscode.window.showInformationMessage(`Issue #${issue.number} created`);
            } catch (e: any) {
                webview.postMessage({ type: 'issuesError', message: e.message, panelMode: mode });
            }
            break;
        }

        case 'addComment': {
            try {
                const provider = getProvider();
                const comment = await provider.addComment(msg.repoId, msg.issueNumber, msg.body);
                webview.postMessage({ type: 'commentAdded', comment, issueNumber: msg.issueNumber, panelMode: mode });
            } catch (e: any) {
                webview.postMessage({ type: 'issuesError', message: e.message, panelMode: mode });
            }
            break;
        }

        case 'changeStatus': {
            try {
                const provider = getProvider();
                const issue = await provider.changeStatus(msg.repoId, msg.issueNumber, msg.status, config.statuses);
                webview.postMessage({ type: 'issueUpdated', issue, panelMode: mode });
                vscode.window.showInformationMessage(`Issue #${msg.issueNumber} → ${msg.status}`);
            } catch (e: any) {
                webview.postMessage({ type: 'issuesError', message: e.message, panelMode: mode });
            }
            break;
        }

        case 'toggleLabel': {
            try {
                const provider = getProvider();
                const issue = await provider.toggleLabel(msg.repoId, msg.issueNumber, msg.label);
                const eqIdx = msg.label.indexOf('=');
                const displayLabel = eqIdx > 0 ? msg.label.substring(eqIdx + 1) : msg.label;
                webview.postMessage({ type: 'issueUpdated', issue, panelMode: mode });
                vscode.window.showInformationMessage(`Issue #${msg.issueNumber}: toggled label "${displayLabel}"`);
            } catch (e: any) {
                webview.postMessage({ type: 'issuesError', message: e.message, panelMode: mode });
            }
            break;
        }

        case 'openExternal': {
            if (msg.url) { vscode.env.openExternal(vscode.Uri.parse(msg.url)); }
            break;
        }

        case 'openConfigFile': {
            const filePath = getConfigPath();
            if (filePath) {
                const uri = vscode.Uri.file(filePath);
                vscode.window.showTextDocument(uri);
            }
            break;
        }

        case 'pickAttachment': {
            const files = await vscode.window.showOpenDialog({ canSelectMany: true, openLabel: 'Attach' });
            if (files && files.length > 0) {
                const attachments = files.map(f => ({ name: path.basename(f.fsPath), path: f.fsPath }));
                webview.postMessage({ type: 'attachmentsPicked', attachments, panelMode: mode });
            }
            break;
        }

        case 'uploadAttachment': {
            try {
                const provider = getProvider();
                if (!provider.supportsAttachments || !provider.uploadAttachment) {
                    // Local fallback: store in quest attachments folder
                    const wsRoot = layoutWorkspaceFolder();
                    if (wsRoot && msg.filePath && msg.fileName) {
                        const attachDir = WsPaths.ai('attachments', `issue-${msg.issueNumber}`) || path.join(wsRoot, '_ai', 'attachments', `issue-${msg.issueNumber}`);
                        fs.mkdirSync(attachDir, { recursive: true });
                        const destPath = path.join(attachDir, msg.fileName);
                        fs.copyFileSync(msg.filePath, destPath);
                        const stat = fs.statSync(destPath);
                        webview.postMessage({
                            type: 'attachmentUploaded',
                            attachment: { id: msg.fileName, name: msg.fileName, size: stat.size, url: destPath },
                            panelMode: mode,
                        });
                    }
                    break;
                }
                const attachment = await provider.uploadAttachment(msg.repoId, msg.issueNumber, msg.filePath, msg.fileName);
                webview.postMessage({ type: 'attachmentUploaded', attachment, panelMode: mode });
            } catch (e: any) {
                webview.postMessage({ type: 'issuesError', message: `Upload failed: ${e.message}`, panelMode: mode });
            }
            break;
        }

        case 'listAttachments': {
            try {
                const provider = getProvider();
                let attachments: Array<{ id: string; name: string; size: number; url: string }> = [];
                if (provider.supportsAttachments && provider.listAttachments) {
                    attachments = await provider.listAttachments(msg.repoId, msg.issueNumber);
                } else {
                    // Local fallback: list files from local attachment directory
                    const wsRoot = layoutWorkspaceFolder();
                    if (wsRoot) {
                        const attachDir = WsPaths.ai('attachments', `issue-${msg.issueNumber}`) || path.join(wsRoot, '_ai', 'attachments', `issue-${msg.issueNumber}`);
                        if (fs.existsSync(attachDir)) {
                            const files = fs.readdirSync(attachDir);
                            attachments = files.map(f => {
                                const stat = fs.statSync(path.join(attachDir, f));
                                return { id: f, name: f, size: stat.size, url: path.join(attachDir, f) };
                            });
                        }
                    }
                }
                webview.postMessage({ type: 'attachmentsList', attachments, issueNumber: msg.issueNumber, panelMode: mode });
            } catch (e: any) {
                webview.postMessage({ type: 'issuesError', message: `List attachments failed: ${e.message}`, panelMode: mode });
            }
            break;
        }

        case 'deleteAttachment': {
            try {
                const provider = getProvider();
                if (provider.supportsAttachments && provider.deleteAttachment) {
                    await provider.deleteAttachment(msg.repoId, msg.issueNumber, msg.attachmentId);
                } else {
                    // Local fallback: delete from local attachment directory
                    const wsRoot = layoutWorkspaceFolder();
                    if (wsRoot) {
                        const filePath = WsPaths.ai('attachments', `issue-${msg.issueNumber}`, msg.attachmentId) || path.join(wsRoot, '_ai', 'attachments', `issue-${msg.issueNumber}`, msg.attachmentId);
                        if (fs.existsSync(filePath)) { fs.unlinkSync(filePath); }
                    }
                }
                webview.postMessage({ type: 'attachmentDeleted', attachmentId: msg.attachmentId, panelMode: mode });
            } catch (e: any) {
                webview.postMessage({ type: 'issuesError', message: `Delete attachment failed: ${e.message}`, panelMode: mode });
            }
            break;
        }
    }
}
