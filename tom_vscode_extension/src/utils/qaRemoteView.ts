/**
 * The Q&A editor on the remote (the idea remote_control, part-qa): what the remote page of `qaPanel` may send, where
 * the types that open something in VS Code lead, how its URL opens the page, and what the remote adds to the state.
 *
 * - **The allow-list** ({@link QA_REMOTE_MESSAGES}): the messages handled as in the editor, the answers of the ask
 *   cards, approvals and plans, Add todo and File into group (their pickers in the page through the page host's picker
 *   port), the deletes that are confirmed first ({@link QA_CONFIRMED_MESSAGES}: Delete todo, Delete all).
 * - **Kept in the page** ({@link QA_PAGE_ONLY_MESSAGES}): Copy of a suggested prompt, of a todo record and the `copy`
 *   entry actions; the page copies within the tap from the copy texts the state carries.
 * - **Mapped** ({@link qaNavigateUrl}): an MD Browser ask (`showAsk`, a card's `reveal`) to its window's Asks tab, a
 *   todo link (`revealTodo`) to the Todos page, a Markdown file link (`openFileLink`) to the remote MD Browser; any
 *   other file and `bringToFront` answer "only at the desk".
 * - **Run actions** ({@link QA_RUN_ACTION_KIND}): a Needs attention `run` action is confirmed in the page (the command,
 *   its folder and shell) and runs in the master window, its output posted as `attentionRun`, `attentionStop` ending it;
 *   a `run` action of any other entry answers "only at the desk".
 * - **The URL** ({@link qaPageStart}): `?tab`, `?ask`, `?answer`, `?todo`, `?attention`, `?quest`, `?scope` into the tab, the
 *   filter and the selection; a window's page starts on its quest, a machine-wide page on every quest.
 * - **The inbox note** ({@link inboxNote}): what a queue into a quest without an open window says.
 *
 * Pure and vscode-free. Tested in `__tests__/qaRemoteView.test.ts`.
 */

import { machineUrl, REMOTE_ALL_WINDOWS, tabUrl } from './remoteNav';
import type { QaFilter, QaTab } from './qaView';

/** The messages the remote page of the Q&A editor may send (part-qa, the allow-list). */
export const QA_REMOTE_MESSAGES: readonly string[] = [
    // Handled as in the editor.
    'ready', 'tab', 'search', 'filter', 'select', 'answerAsk',
    'submit', 'answers', 'choice', 'moreDetails', 'picker',
    'writeDecision', 'releaseDecisions', 'skipDecisions', 'answerPrompt', 'sendSuggestedPrompt', 'dismissSuggested',
    'entryAction', 'attentionAction', 'attentionDismiss', 'markUnread', 'delete', 'deleteRead',
    // Stop of a Needs attention run started from a remote page.
    'attentionStop',
    // The archives (relevt2): the reminder picked in the page.
    'archiveAttention', 'archiveSuggested', 'changeReminder', 'restoreArchived',
    // Confirmed first.
    'deleteTodo', 'deleteAll',
    // Approvals and plans with every button the desk has; Add todo and File into group with their pickers in the page.
    'approval', 'plan', 'addSuggested', 'addTodo',
];

/** The allowed messages the session confirms on the remote before acting. */
export const QA_CONFIRMED_MESSAGES: readonly string[] = ['deleteTodo', 'deleteAll'];

/** The messages the page's host script keeps in the page (copied within the tap). */
export const QA_PAGE_ONLY_MESSAGES: readonly string[] = ['copyPrompt', 'copyRecord'];

/** The message types that open something in VS Code: mapped to a remote page, or refused. */
export const QA_NAVIGATE_TYPES: readonly string[] = ['showAsk', 'reveal', 'revealTodo', 'openFileLink', 'bringToFront'];

/** The entry action kind confirmed in the page and run in the master window when it is a Needs attention item's. */
export const QA_RUN_ACTION_KIND = 'run';

/** Entry action kinds the page runs itself (the clipboard of the phone). */
export const QA_PAGE_ACTION_KINDS: readonly string[] = ['copy'];

/** What {@link qaNavigateUrl} needs to know of the live state. */
export interface QaNavigateDeps {
    /** The window an open ask waits in, by its entry key (`showAsk`) or its interaction id (`reveal`). */
    askWindow(ref: { key?: string; id?: string }): { windowId: string; askId: string } | undefined;
    /** A file link's target, workspace-relative; undefined when it names no file. */
    fileOf(href: string): string | undefined;
}

/** The remote page a navigating message leads to; undefined: "only at the desk". */
export function qaNavigateUrl(message: Record<string, unknown>, deps: QaNavigateDeps): string | undefined {
    const str = (v: unknown): string => (typeof v === 'string' ? v : '');
    switch (message.type) {
        case 'showAsk':
        case 'reveal': {
            const ask = deps.askWindow(message.type === 'showAsk' ? { key: str(message.key) } : { id: str(message.id) });
            return ask ? tabUrl(ask.windowId, 'markdownBrowser', { ask: ask.askId }) : undefined;
        }
        case 'revealTodo': {
            const id = str(message.id).trim();
            return id ? machineUrl('questTodoPanel', { quest: str(message.quest) || undefined, todo: id }) : undefined;
        }
        case 'openFileLink': {
            const file = deps.fileOf(str(message.href));
            return file && /\.md$/i.test(file) ? machineUrl('markdownBrowser', { file }) : undefined;
        }
        default:
            return undefined;
    }
}

/** How a remote page of the Q&A editor starts, from its URL. */
export interface QaPageStart {
    tab: QaTab;
    filter: QaFilter;
    /** An open ask to select (its interaction id). */
    askId?: string;
    /** An entry to select: a stored answer's id, or a decision todo's key `<quest>|<id>`. */
    selectedKey?: string;
}

/**
 * The tab, filter and selection of a remote page: `windowId` (`all` on a machine-wide page) with `windowQuest` (the
 * page window's quest) and the URL parameters. `?quest` wins over the window's quest; a page without either shows
 * every quest, or with `?scope=workspace` the workspace's quests (the start page's Q&A link). `?ask` opens the Questions tab on that ask, `?answer` the Answers tab on that answer, `?todo` the
 * Decisions tab on that todo (`<quest>/<id>`, or of `?quest`, else the window's quest), `?attention` the Needs attention tab; `?tab` names
 * a tab outright.
 */
export function qaPageStart(windowId: string, windowQuest: string | undefined, params: Readonly<Record<string, string>>): QaPageStart {
    // `?todo=<quest>/<id>` (a push's URL) names its quest too.
    const slash = params.todo ? params.todo.indexOf('/') : -1;
    if (slash > 0 && !params.quest) { return qaPageStart(windowId, windowQuest, { ...params, quest: params.todo.slice(0, slash), todo: params.todo.slice(slash + 1) }); }
    const quest = params.quest || (windowId !== REMOTE_ALL_WINDOWS && windowQuest && windowQuest !== 'default' ? windowQuest : '');
    // `?scope=workspace` (the start page's Q&A link) or `?scope=all`, when no quest is named.
    const scope = params.scope === 'workspace' ? 'workspace' : 'all';
    const filter: QaFilter = quest ? { scope: 'selected', selected: [quest] } : { scope, selected: [] };
    const start: QaPageStart = { tab: 'questions', filter };
    if (params.ask) { return { ...start, tab: 'questions', askId: params.ask }; }
    if (params.answer) { return { ...start, tab: 'answers', selectedKey: params.answer }; }
    if (params.todo) { return { ...start, tab: 'decisions', ...(quest ? { selectedKey: `${quest}|${params.todo}` } : {}) }; }
    if (params.attention !== undefined) { return { ...start, tab: 'attention' }; }
    const tab = params.tab;
    if (tab === 'answers' || tab === 'decisions' || tab === 'suggested' || tab === 'attention') { return { ...start, tab }; }
    return start;
}

/** The copy texts of a stored answer in the state: its suggested prompts' texts and its suggested todos' records. */
export interface QaCopyTexts {
    prompts: string[];
    records: string[];
}

/** The remote additions to the page's state: `remote`, the copy texts the page copies within the tap, the remote runs kept. */
export function remoteStateAdditions(remote: boolean, selected: Record<string, unknown> | null, runs: ReadonlyArray<{ id: string }> = []): Record<string, unknown> {
    if (!remote) { return { remote: false }; }
    const prompts = Array.isArray(selected?.prompts) ? (selected!.prompts as Array<{ text?: unknown }>).map((p) => String(p.text ?? '')) : [];
    const records = Array.isArray(selected?.todos) ? (selected!.todos as Array<{ record?: unknown }>).map((t) => String(t.record ?? '')) : [];
    const copy: QaCopyTexts = { prompts, records };
    // The Needs attention runs started from remote pages, by item id: a page coming back shows them again.
    const attentionRuns = Object.fromEntries(runs.map((r) => [r.id, r]));
    return { remote: true, copy, attentionRuns };
}

/** What a queue into quest `quest` without an open window says. */
export function inboxNote(quest: string): string {
    return `queued in the inbox of ${quest}; it runs when a window of ${quest} is opened — no window is open now`;
}
