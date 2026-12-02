/**
 * The Issues and Tests panels' configuration (`issuePanels.issueKit` /
 * `issuePanels.testkit` and `issuePanels.common` of the configuration file):
 * provider, repositories, statuses, columns, labels. Read by the panel
 * (handlers/issuesPanel-handler.ts) and the issue / test tools.
 */

import * as fs from 'fs';
import { getConfigPathSimple } from '../utils/sendToChatConfig';

// ============================================================================
// Types & Configuration
// ============================================================================

export type PanelMode = 'issues' | 'tests';

interface ParsedStatus {
    name: string;
    color: string;
}

function parseStatusEntry(raw: string): ParsedStatus {
    const m = raw.match(/^(.+?)\[(.+?)\]$/);
    if (m) { return { name: m[1], color: m[2] }; }
    return { name: raw, color: 'grey' };
}

export interface ColumnDef {
    key: string;
    style: string;
    minWidth: number;
    maxWidth: number;
    required: boolean;
}

function parseColumnDef(raw: string): ColumnDef | null {
    const m = raw.match(/^(\w+)(?:\{(\w+)\})?\[(\d+),(\d+)\](\*)?$/);
    if (!m) { return null; }
    return { key: m[1], style: m[2] || 'grey', minWidth: parseInt(m[3], 10), maxWidth: parseInt(m[4], 10), required: !!m[5] };
}

export interface IssuePanelConfig {
    provider: string;
    scanWorkspace: boolean;
    allReposOption: boolean;
    excludeRepos: string[];
    additionalRepos: string[];
    statuses: string[];
    statusColors: Record<string, string>;
    defaultColumns: string[];
    availableColumns: ColumnDef[];
    labels: string[];
    configError: string | null;
    columnLabels: Record<string, string>;
    growthPriority: string[];
}

export function getPanelName(mode: PanelMode): string {
    return mode === 'issues' ? 'issueKit' : 'testkit';
}

const DEFAULT_COLUMN_LABELS: Record<string, string> = {
    statusDot: '', id: 'ID', title: 'Title', repository: 'Repository',
    repositoryOwner: 'Owner', status: 'Status', author: 'Author',
    commentCount: '# of Comments', repo: 'Repo', creationTimestamp: 'Created', updateTimestamp: 'Updated',
    labels: 'Labels',
};

const DEFAULT_GROWTH_PRIORITY: string[] = ['title', 'repo', 'author', 'repository', 'status', 'repositoryOwner'];

const DEFAULT_AVAILABLE_COLUMNS: ColumnDef[] = [
    { key: 'statusDot', style: 'dot', minWidth: 20, maxWidth: 20, required: true },
    { key: 'id', style: 'grey', minWidth: 32, maxWidth: 32, required: true },
    { key: 'title', style: 'normal', minWidth: 150, maxWidth: 400, required: true },
    { key: 'repository', style: 'grey', minWidth: 80, maxWidth: 150, required: false },
    { key: 'repositoryOwner', style: 'grey', minWidth: 80, maxWidth: 150, required: false },
    { key: 'status', style: 'grey', minWidth: 60, maxWidth: 120, required: false },
    { key: 'author', style: 'grey', minWidth: 60, maxWidth: 150, required: false },
    { key: 'commentCount', style: 'grey', minWidth: 20, maxWidth: 20, required: false },
    // Where the issue is from, as `<repo-name>/<owner>`: the name, which tells repositories apart, first.
    { key: 'repo', style: 'grey', minWidth: 90, maxWidth: 220, required: false },
    { key: 'creationTimestamp', style: 'grey', minWidth: 80, maxWidth: 80, required: false },
    { key: 'updateTimestamp', style: 'grey', minWidth: 80, maxWidth: 80, required: false },
];

export function loadPanelConfig(mode: PanelMode): IssuePanelConfig {
    const panelName = getPanelName(mode);
    const defaultStatuses = ['open[green]', 'in_triage[yellow]', 'assigned[red]', 'closed[grey]'];
    const defaults: IssuePanelConfig = {
        provider: 'github',
        scanWorkspace: mode === 'issues',
        allReposOption: mode === 'issues',
        excludeRepos: [],
        additionalRepos: [],
        statuses: defaultStatuses.map(s => parseStatusEntry(s).name),
        statusColors: Object.fromEntries(defaultStatuses.map(s => { const p = parseStatusEntry(s); return [p.name, p.color]; })),
        defaultColumns: ['author', 'commentCount', 'repo', 'creationTimestamp', 'updateTimestamp'],
        availableColumns: [...DEFAULT_AVAILABLE_COLUMNS],
        labels: ['quicklabel=Flaky', 'quicklabel=Regression', 'quicklabel=Blocked'],
        configError: null,
        columnLabels: { ...DEFAULT_COLUMN_LABELS },
        growthPriority: [...DEFAULT_GROWTH_PRIORITY],
    };
    try {
        const configPath = getConfigPathSimple();
        if (!configPath || !fs.existsSync(configPath)) { return defaults; }
        const raw = JSON.parse(fs.readFileSync(configPath, 'utf-8'));
        const panels = raw['issuePanels'];
        if (!panels || typeof panels !== 'object') { return defaults; }
        const cfg = panels[panelName];
        if (!cfg) { return defaults; }

        // Parse common section
        const common = panels['common'];
        let columnLabels = { ...DEFAULT_COLUMN_LABELS };
        let growthPriority = [...DEFAULT_GROWTH_PRIORITY];
        if (common && typeof common === 'object') {
            if (common.columnLabels && typeof common.columnLabels === 'object') {
                columnLabels = { ...columnLabels, ...common.columnLabels };
            }
            if (Array.isArray(common.growthPriority) && common.growthPriority.length > 0) {
                growthPriority = common.growthPriority;
            }
        }

        // Parse statuses
        const rawStatuses: string[] = Array.isArray(cfg.statuses) && cfg.statuses.length > 0 ? cfg.statuses : defaultStatuses;
        const statuses = rawStatuses.map((s: string) => parseStatusEntry(s).name);
        const statusColors: Record<string, string> = {};
        for (const s of rawStatuses) { const p = parseStatusEntry(s); statusColors[p.name] = p.color; }

        // Parse availableColumns
        let availableColumns: ColumnDef[] = [...DEFAULT_AVAILABLE_COLUMNS];
        let configError: string | null = null;
        if (Array.isArray(cfg.availableColumns) && cfg.availableColumns.length > 0) {
            const parsed: ColumnDef[] = [];
            for (let i = 0; i < cfg.availableColumns.length; i++) {
                const col = parseColumnDef(cfg.availableColumns[i]);
                if (!col) {
                    configError = `Invalid column definition at index ${i}: "${cfg.availableColumns[i]}". ` +
                        `Expected format: "columnName{style}[minWidth,maxWidth]" or "columnName{style}[minWidth,maxWidth]*" for required columns. ` +
                        `Section: issuePanels.${panelName}.availableColumns`;
                    break;
                }
                parsed.push(col);
            }
            if (!configError) { availableColumns = parsed; }
        }

        // Parse defaultColumns
        let defaultCols: string[] = defaults.defaultColumns;
        if (typeof cfg.defaultColumns === 'string' && cfg.defaultColumns.trim().length > 0) {
            defaultCols = cfg.defaultColumns.split(',').map((s: string) => s.trim()).filter((s: string) => s.length > 0);
            // Validate that each default column exists in available and is not required
            const availableKeys = new Set(availableColumns.map(c => c.key));
            for (const dc of defaultCols) {
                if (!availableKeys.has(dc)) {
                    configError = `defaultColumns references unknown column "${dc}". ` +
                        `Available columns: ${availableColumns.map(c => c.key).join(', ')}. ` +
                        `Section: issuePanels.${panelName}.defaultColumns`;
                    break;
                }
            }
        }

        return {
            provider: typeof cfg.provider === 'string' ? cfg.provider : defaults.provider,
            scanWorkspace: typeof cfg.scanWorkspace === 'boolean' ? cfg.scanWorkspace : defaults.scanWorkspace,
            allReposOption: typeof cfg.allReposOption === 'boolean' ? cfg.allReposOption : defaults.allReposOption,
            excludeRepos: Array.isArray(cfg.excludeRepos) ? cfg.excludeRepos : [],
            additionalRepos: Array.isArray(cfg.additionalRepos) ? cfg.additionalRepos : [],
            statuses,
            statusColors,
            defaultColumns: defaultCols,
            availableColumns,
            labels: Array.isArray(cfg.labels) ? cfg.labels : defaults.labels,
            configError,
            columnLabels,
            growthPriority,
        };
    } catch (e: any) {
        return { ...defaults, configError: `Failed to parse config: ${e.message}` };
    }
}
