/**
 * Every editor, page and viewer of the extension, in groups, each with a
 * one-line purpose and how to open it (vscimpb73). One list, rendered by the
 * Status Page's overview at its top and by the chat panels' Extension Tools
 * overlay (vscimpb76), so the two never drift. A test
 * (extensionToolsCatalog.test.ts) holds it to package.json: every
 * `tomAi.editor.*` / `tomAi.panel.*` command and every page command is here or
 * in {@link CATALOG_EXCLUDED_COMMANDS} with the reason.
 *
 * vscode-free.
 */

export type ToolGroupId = 'prompts' | 'queue' | 'quest' | 'trails';

export interface ToolGroup {
    id: ToolGroupId;
    label: string;
    icon: string;
}

/** The four groups, in the order shown. */
export const TOOL_GROUPS: readonly ToolGroup[] = [
    { id: 'prompts', label: 'Prompts & templates', icon: '📋' },
    { id: 'queue', label: 'Queue & automation', icon: '📤' },
    { id: 'quest', label: 'Quest & process', icon: '🧭' },
    { id: 'trails', label: 'Trails, logs & setup', icon: '📜' },
];

export interface ToolEntry {
    id: string;
    label: string;
    group: ToolGroupId;
    /** One line: what it is for. */
    purpose: string;
    /** The command its Open button runs (without arguments). */
    command?: string;
    /** Instead of a command: a section of the Status Page (`tomAi.statusPage` with this section). */
    statusSection?: string;
    /** Instead of a command: a section of the Configuration editor (`tomAi.configurationEditor` with this section). */
    editorSection?: string;
    /** A codicon name. */
    icon: string;
    /** When it can be used, if not always (shown beside it). */
    whenAvailable?: string;
}

export const EXTENSION_TOOLS: readonly ToolEntry[] = [
    // (1) Prompts & templates
    { id: 'promptTemplates', label: 'Prompt Template Editor', group: 'prompts', icon: 'symbol-snippet', command: 'tomAi.editor.promptTemplates',
        purpose: 'Every template in one editor: the message templates, profiles, configurations, user-message templates, assist prompts.' },
    { id: 'reusablePrompts', label: 'Reusable Prompt Editor', group: 'prompts', icon: 'note', command: 'tomAi.editor.reusablePrompts',
        purpose: 'The active quest\'s saved prompts: the `.prompt.md` files of `_ai/quests/<quest>/prompt/`.' },
    { id: 'groupPrompts', label: 'Group Prompt Editor', group: 'prompts', icon: 'group-by-ref-type', command: 'tomAi.editor.groupPrompts',
        purpose: 'The prompts a todo group walk (`<prefix>*`) sends for each todo: the global ones and the quest\'s own.' },
    { id: 'processTemplates', label: 'Process Template Editor', group: 'prompts', icon: 'file-code', command: 'tomAi.editor.processTemplates',
        purpose: 'The Proceed template: how a process position becomes the prompt it queues.' },
    { id: 'assistPrompts', label: 'Assist prompts', group: 'prompts', icon: 'lightbulb', editorSection: 'assistPrompts',
        purpose: 'Grill me, Explain in detail, Finish review round and the other assist prompts: the template each runs (a section of the Configuration editor).' },
    { id: 'aspectSections', label: 'Aspect Guidelines Editor', group: 'prompts', icon: 'book', command: 'tomAi.editor.aspectSections',
        purpose: 'The guideline aspects of `_ai/aspect_guidelines/` the guideline buttons choose from: name, label, placement, default and each choice\'s text.' },

    // (2) Queue & automation
    { id: 'promptQueue', label: 'Prompt Queue Editor', group: 'queue', icon: 'list-flat', command: 'tomAi.editor.promptQueue',
        purpose: 'The queue of every process run: items, their stages and answers, the run tabs and their settings.' },
    { id: 'recentPrompts', label: 'Recent Prompts', group: 'queue', icon: 'history', command: 'tomAi.editor.recentPrompts',
        purpose: 'The last 100 prompts sent from the prompt queue, grouped by item, with the start of each answer.' },
    { id: 'timedRequests', label: 'Timed Requests Editor', group: 'queue', icon: 'watch', command: 'tomAi.editor.timedRequests',
        purpose: 'Prompts sent on a schedule (interval or set times), and the todo check of repeated todos and reminders with Check now.' },
    { id: 'providerSdks', label: 'Provider SDKs', group: 'queue', icon: 'package', command: 'tomAi.providerSdks',
        purpose: 'Install, update and remove the Anthropic SDK and the Agent SDK with its Claude CLI.' },
    { id: 'telegram', label: 'Telegram', group: 'queue', icon: 'comment-discussion', editorSection: 'quest-telegram',
        purpose: 'Remote control and notifications through the quest\'s Telegram bot: its settings per layer, Start, Stop and Test (a section of the Configuration editor).' },
    { id: 'mcpServer', label: 'MCP server', group: 'queue', icon: 'server', statusSection: 'mcpConfig',
        purpose: 'The standalone MCP server: start / stop, its port, key and tool selection (a Status Page section).' },

    // (3) Quest & process
    { id: 'process', label: 'Process Editor', group: 'quest', icon: 'type-hierarchy', command: 'tomAi.editor.process',
        purpose: 'Processes: phases, steps, gates, sessions, subprocesses and branches.' },
    { id: 'processStatus', label: 'Process Status', group: 'quest', icon: 'dashboard', command: 'tomAi.processStatus',
        purpose: 'The window\'s process run: where it is, where its files are, and for a TomSpecs run the spec root\'s status matrix, regenerated as the run moves.' },
    { id: 'processBranching', label: 'Process branching editor', group: 'quest', icon: 'git-merge', command: 'tomAi.process.startNested',
        purpose: 'Start (or see suggested) subprocesses and branches of the running step.',
        whenAvailable: 'when the running step lists subprocesses or branches' },
    { id: 'roles', label: 'Role Editor', group: 'quest', icon: 'person', command: 'tomAi.editor.roles',
        purpose: 'Roles and role types on one page (two tabs), opened on Roles: each role\'s role.md, its role type and its guideline choices.' },
    { id: 'roleTypes', label: 'Role Editor › Role Types', group: 'quest', icon: 'tools', command: 'tomAi.editor.roleTypes',
        purpose: 'The Role Editor on its Role Types tab: the tools a prompt run as a role of the type gets (the profile\'s, or a selection) and the type\'s guideline choices.' },
    { id: 'chatVariables', label: 'Chat Variables Editor', group: 'quest', icon: 'symbol-variable', command: 'tomAi.editor.chatVariables',
        purpose: 'The chat variables of the window and of each process run (quest, role, custom keys).' },
    { id: 'memory', label: 'Memory Panel', group: 'quest', icon: 'database', command: 'tomAi.panel.memory',
        purpose: 'The quest\'s memory files (_ai/quests/<quest>/memory/): the curated facts and the hosts\' candidates.' },
    { id: 'questNotesPanel', label: 'Quest notes (@TOM WS)', group: 'quest', icon: 'book', command: 'tomAi.tomWsSidebar.focus',
        purpose: 'The active quest\'s notes in @TOM WS, below WORKSPACE TODOS: Edit, and View as the MD Browser renders it.',
        whenAvailable: 'a quest is open' },
    { id: 'runs', label: 'Runs of every window (@TOM)', group: 'quest', icon: 'run-all', command: 'tomAi.tomSidebar.focus',
        purpose: 'RUNS in @TOM, below SESSION TODOS: every process run of every window on this machine with its state, what it waits for and its subject; a reload line when this window runs an older build than the one installed.' },
    { id: 'notifications', label: 'Notifications (@TOM INFO)', group: 'quest', icon: 'bell', command: 'tomAi.tomInfoSidebar.focus',
        purpose: 'USER NOTIFICATIONS (what is directed at you) and NOTIFICATIONS (the queue and todo events of every window).' },
    { id: 'tomTodo', label: 'Todos across quests (@TOM TODO)', group: 'quest', icon: 'checklist', command: 'tomAi.tomTodoSidebar.focus',
        purpose: 'The todo panel on its own in a side bar: the workspace\'s quests (or the open windows\', one quest, or all quests you tick), live, archived and deleted todos, by quest or combined, each id with its quest.' },
    { id: 'questManagement', label: 'Quest Management (@TOM MANAGEMENT)', group: 'quest', icon: 'repo', command: 'tomAi.showQuestManagement',
        purpose: 'The quests of this _ai (the folder quests are the folders; a single-quest or multi-quest repo quest has a descriptor in `_ai/quest_repos/`) with their state here, the ones this workspace picks (`_ai/workspaces/<workspace>.yaml`; the quest lists and tomAi_listQuests offer them first), and Check and fix of quest folders, descriptors (untracked repo quests flagged), picks and ignore block.' },
    { id: 'answers', label: 'Questions and Answers', group: 'quest', icon: 'comment', command: 'tomAi.showQuestionsAndAnswers',
        purpose: 'The Q&A editor over the current quest, the workspace\'s quests, all quests or quests you select, with a search. Questions: the asks open now in any window of this machine first (answered right here, also another window\'s; an MD Browser ask brought to the front), then the answered ones and the process decisions, with run and todo. Answers: the answers agents gave with tomAi_answerUser, unread first, with their decisions as buttons, Send prompt and Give me more details (queued into the answer\'s quest and run), suggested todos and prompts. Decisions: the todos\' decisions, answered in place. Each tab counts its new entries.' },
    { id: 'createQuest', label: 'Create New Quest', group: 'quest', icon: 'new-folder', command: 'tomAi.createQuest',
        purpose: 'A new quest\'s files and the todo that defines it with you.' },
    { id: 'setupWorkspaceFolder', label: 'Setup New Workspace Folder', group: 'quest', icon: 'root-folder', command: 'tomAi.setupWorkspaceFolder',
        purpose: 'Unpack the workspace template (configuration, guidelines, _ai roles / processes and the starting quest) into a folder.' },
    { id: 'updateWorkspaceGuidelines', label: 'Update Workspace Guidelines', group: 'quest', icon: 'sync', command: 'tomAi.updateWorkspaceGuidelines',
        purpose: 'Update this workspace\'s guidelines (the root\'s and the workspace folder\'s) from the template the extension carries: an analysis first, then keep your changes, overwrite all, or reset.' },

    // (4) Trails, logs & setup
    { id: 'rawTrailViewer', label: 'Raw Trail Files Viewer', group: 'trails', icon: 'history', command: 'tomAi.editor.rawTrailViewer',
        purpose: 'Every prompt, answer and tool call of a session, file by file.' },
    { id: 'summaryTrailViewer', label: 'Trail Summary Viewer', group: 'trails', icon: 'book', command: 'tomAi.editor.summaryTrailViewer',
        purpose: 'The summary trail (`.prompts.md` / `.answers.md`) as a list of exchanges.' },
    { id: 'mdBrowser', label: 'MD Browser', group: 'trails', icon: 'markdown', command: 'tomAi.openInMdBrowser',
        purpose: 'Markdown documents rendered, with review questions, answers and links that open files.' },
    { id: 'usage', label: 'Usage and cost', group: 'trails', icon: 'graph', statusSection: 'usage',
        purpose: 'Tokens and cost per profile and model (a Status Page section).' },
    { id: 'configurationEditor', label: 'Configuration Editor', group: 'trails', icon: 'settings', command: 'tomAi.configurationEditor',
        purpose: 'Every configuration key with its value per layer (user-global, root, workspace, quest, this host), the winner, and writes into the layer you pick.' },
    { id: 'openConfig', label: 'Open Config', group: 'trails', icon: 'json', command: 'tomAi.openConfig',
        purpose: 'The workspace configuration file `.tom/tom_vscode_extension.json`.' },
    { id: 'openSettings', label: 'Extension Settings', group: 'trails', icon: 'gear', command: 'tomAi.openSettings',
        purpose: 'The extension\'s VS Code settings.' },
    { id: 'quickReference', label: 'Quick Reference', group: 'trails', icon: 'references', command: 'tomAi.showQuickReference',
        purpose: 'The extension\'s quick reference (doc/quick_reference.md).' },
    { id: 'help', label: 'Extension Help', group: 'trails', icon: 'question', command: 'tomAi.showHelp',
        purpose: 'The user guide.' },
    { id: 'dartBinariesHelp', label: 'Missing Dart Binaries', group: 'trails', icon: 'warning', command: 'tomAi.showDartBinariesHelp',
        purpose: 'Why DartScript or CodeSpecs validation is unavailable on this platform, and how to get the binaries.' },
    { id: 'agentSdkHelp', label: 'Missing Agent SDK', group: 'trails', icon: 'warning', command: 'tomAi.showAgentSdkCliHelp',
        purpose: 'What to do when the provider SDK or the Claude CLI is not installed.' },
    { id: 'statusPage', label: 'Status Page', group: 'trails', icon: 'dashboard', command: 'tomAi.statusPage',
        purpose: 'This page: the extension\'s state and settings, section by section.' },
    { id: 'remoteControl', label: 'Remote Control', group: 'trails', icon: 'device-mobile', statusSection: 'remoteControl',
        purpose: 'The remote control\'s card: its state, the master, the URLs with QR codes, the paired devices, the certificate authority and the settings.' },
];

/**
 * package.json commands that look like an editor or page but are left out,
 * with why (the test reads this list).
 */
export const CATALOG_EXCLUDED_COMMANDS: Readonly<Record<string, string>> = {
    // eslint-disable-next-line @typescript-eslint/naming-convention -- command ids
    'tomAi.openInMdViewer': 'opens the current file in the external MarkText viewer: an action on a file, not a page',
    // eslint-disable-next-line @typescript-eslint/naming-convention -- command ids
    'tomAi.process.abortNested': 'an action on the running subprocess, not a page',
};

/** The entries of a group, in catalogue order. */
export function toolsOfGroup(group: ToolGroupId): ToolEntry[] {
    return EXTENSION_TOOLS.filter((t) => t.group === group);
}

/** The entry with `id`, or undefined. */
export function toolById(id: string): ToolEntry | undefined {
    return EXTENSION_TOOLS.find((t) => t.id === id);
}

/** An entry as a webview gets it: no command (the webview opens by id; the host looks the command up). */
export interface WebviewToolEntry {
    id: string;
    label: string;
    group: ToolGroupId;
    purpose: string;
    icon: string;
    whenAvailable?: string;
    /** It opens a section of the Status Page. */
    statusPageSection?: boolean;
}

/**
 * The catalogue for a webview (the chat panels' Extension Tools overlay):
 * the groups in order and every entry, without the commands.
 */
export function extensionToolsForWebview(): { groups: ToolGroup[]; tools: WebviewToolEntry[] } {
    return {
        groups: TOOL_GROUPS.map((g) => ({ ...g })),
        tools: EXTENSION_TOOLS.map((t) => ({
            id: t.id, label: t.label, group: t.group, purpose: t.purpose, icon: t.icon,
            ...(t.whenAvailable ? { whenAvailable: t.whenAvailable } : {}),
            ...(t.statusSection ? { statusPageSection: true } : {}),
        })),
    };
}

/**
 * Open a catalogue entry by id: its command, the Configuration editor at its
 * section, or the Status Page at its section. `run` executes a command (vscode.commands.executeCommand in the
 * extension). Answers whether the id was known.
 */
export async function openExtensionTool(id: string, run: (command: string, ...args: unknown[]) => Thenable<unknown> | Promise<unknown>): Promise<boolean> {
    const tool = toolById(id);
    if (!tool) { return false; }
    if (tool.command) { await run(tool.command); } else if (tool.editorSection) { await run('tomAi.configurationEditor', tool.editorSection); } else if (tool.statusSection) { await run('tomAi.statusPage', tool.statusSection); }
    return true;
}

function escapeHtml(s: string): string {
    return s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

/**
 * The Status Page's overview section: the groups, each entry with its purpose
 * and an Open button. A command entry runs through the page's action
 * `openExtensionTool` (by id: the host looks the command up, the webview never
 * names one); a section entry jumps to that section of the page.
 */
export function extensionToolsOverviewHtml(): string {
    const groups = TOOL_GROUPS.map((g) => {
        const rows = toolsOfGroup(g.id).map((t) => {
            const button = t.statusSection
                ? `<button class="sp-btn small" data-sp-jump="${escapeHtml(t.statusSection)}" title="Go to the ${escapeHtml(t.label)} section">Go to</button>`
                : `<button class="sp-btn small" data-status-action="openExtensionTool" data-tool-id="${escapeHtml(t.id)}" title="${escapeHtml(t.command ?? '')}">Open</button>`;
            return `<div class="sp-tools-row" data-tool="${escapeHtml(t.id)}">`
                + `<span class="codicon codicon-${escapeHtml(t.icon)}"></span>`
                + `<span class="sp-tools-label">${escapeHtml(t.label)}</span>`
                + `<span class="sp-tools-purpose">${escapeHtml(t.purpose)}${t.whenAvailable ? ` <em>(${escapeHtml(t.whenAvailable)})</em>` : ''}</span>`
                + button
                + '</div>';
        }).join('');
        return `<div class="sp-tools-group" data-group="${g.id}"><div class="sp-tools-group-title">${g.icon} ${escapeHtml(g.label)}</div>${rows}</div>`;
    }).join('');
    return `<div class="sp-section" data-section="toolsOverview">
        <div class="sp-section-header sp-collapsible" data-collapse="toolsOverview">
            <span class="sp-section-title"><span class="sp-collapse-icon">▼</span> 🗺️ Editors and pages</span>
        </div>
        <div class="sp-collapse-content" id="sp-toolsOverview-content">${groups}</div>
    </div>`;
}
