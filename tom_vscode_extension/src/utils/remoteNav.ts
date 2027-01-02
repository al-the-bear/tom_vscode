/**
 * The remote control's navigation (the idea remote_control, part-start, Navigation): the header bar every remote page
 * carries, as a model.
 *
 * - {@link windowTabs}: a window's tabs — Q&A (`qaPanel`), Asks (`markdownBrowser`), Queue (`queueEditor`), Todos
 *   (`questTodoPanel`) — with their URLs `GET /w/<windowId>/<panelId>`; a window without a quest has no Todos tab.
 * - {@link machineUrl}: a machine-wide page, `GET /w/all/<panelId>` (Notifications, every quest's todos, the Q&A of the
 *   workspace's quests the start page links beside Notifications).
 * - {@link runStateUrl}: the tab a run's state chip opens (a run waiting for you: the Q&A tab on its question; else the
 *   Queue tab on that run).
 * - {@link resolveRemoteWindow}: a window id from a link — the window itself while it is open, else the one live window
 *   of its quest (the window was reloaded), else gone.
 * - {@link remoteNavModel}: the `nav` part of the `opened` frame's `init` that `media/remote/nav.js` draws.
 *
 * Pure and vscode-free. Tested in `__tests__/remoteNav.test.ts`.
 */

/** The window id of the machine-wide pages. */
export const REMOTE_ALL_WINDOWS = 'all';

/** A window as the navigation sees it. */
export interface RemoteWindowInfo {
    windowId: string;
    /** Its quest; undefined (or `default`) for a window without one. */
    quest?: string;
    workspace?: string;
    alive: boolean;
}

/** One tab of the header bar. */
export interface RemoteTab {
    id: 'qa' | 'asks' | 'queue' | 'todos';
    label: string;
    panelId: string;
    url: string;
}

/** The header bar's model. */
export interface RemoteNavModel {
    home: string;
    /** The window's quest (else its workspace), or "All windows" on a machine-wide page. */
    title: string;
    quest?: string;
    workspace?: string;
    tabs: Array<RemoteTab & { active: boolean; badge?: number }>;
    /** Asks waiting in the other windows. */
    waitingElsewhere: number;
    /** The notifications page (beside Home) and its open count (part-notifications). */
    notifications: { url: string; open: number };
    /**
     * A machine-wide page's Q&A link beside Notifications (rmcfollow16): the Q&A page of the master window on the
     * workspace's quests. A window's page has its Q&A tab instead.
     */
    qa?: { url: string };
    /** A note shown under the bar ("the window was reloaded"). */
    note?: string;
}

const TABS: ReadonlyArray<Omit<RemoteTab, 'url'>> = [
    { id: 'qa', label: 'Q&A', panelId: 'qaPanel' },
    { id: 'asks', label: 'Asks', panelId: 'markdownBrowser' },
    { id: 'queue', label: 'Queue', panelId: 'queueEditor' },
    { id: 'todos', label: 'Todos', panelId: 'questTodoPanel' },
];

/** A query string of `params` (sorted; empty values left out), with its `?`; '' when none. */
function query(params: Record<string, string | undefined>): string {
    const entries = Object.entries(params).filter(([, v]) => v !== undefined && v !== '').sort(([a], [b]) => a.localeCompare(b));
    return entries.length ? `?${entries.map(([k, v]) => `${encodeURIComponent(k)}=${encodeURIComponent(v!)}`).join('&')}` : '';
}

/** A window's page URL. */
export function tabUrl(windowId: string, panelId: string, params: Record<string, string | undefined> = {}): string {
    return `/w/${encodeURIComponent(windowId)}/${encodeURIComponent(panelId)}${query(params)}`;
}

/** A machine-wide page's URL. */
export function machineUrl(panelId: string, params: Record<string, string | undefined> = {}): string {
    return tabUrl(REMOTE_ALL_WINDOWS, panelId, params);
}

const hasQuest = (w: Pick<RemoteWindowInfo, 'quest'>): boolean => !!w.quest && w.quest !== 'default';

/** A window's tabs (see the module comment). */
export function windowTabs(window: Pick<RemoteWindowInfo, 'windowId' | 'quest'>): RemoteTab[] {
    return TABS.filter((t) => t.id !== 'todos' || hasQuest(window)).map((t) => ({ ...t, url: tabUrl(window.windowId, t.panelId) }));
}

/** The URL a run's state chip opens: its question when it waits for you, else the Queue tab on the run. */
export function runStateUrl(windowId: string, run: string, state: string | undefined, askId?: string): string {
    if (state === 'waiting for user') { return tabUrl(windowId, 'qaPanel', askId ? { ask: askId } : { run }); }
    return tabUrl(windowId, 'queueEditor', { run });
}

/** A window id resolved (see the module comment). */
export type RemoteWindowResolution =
    | { kind: 'all' }
    | { kind: 'live'; window: RemoteWindowInfo }
    | { kind: 'successor'; window: RemoteWindowInfo; from: string }
    | { kind: 'gone'; quest?: string };

/**
 * `windowId` from a link against the windows open now. `questOf` is the window's quest as the link knows it (a window
 * reloaded since is no longer among them); a quest with more than one live window has no single successor.
 */
export function resolveRemoteWindow(windowId: string, windows: readonly RemoteWindowInfo[], questOf?: string): RemoteWindowResolution {
    if (windowId === REMOTE_ALL_WINDOWS) { return { kind: 'all' }; }
    const own = windows.find((w) => w.windowId === windowId);
    if (own?.alive) { return { kind: 'live', window: own }; }
    const quest = own?.quest ?? questOf;
    if (!quest || quest === 'default') { return { kind: 'gone' }; }
    const live = windows.filter((w) => w.alive && w.quest === quest && w.windowId !== windowId);
    return live.length === 1 ? { kind: 'successor', window: live[0], from: windowId } : { kind: 'gone', quest };
}

/** The header bar's model for a page of `window` (undefined: a machine-wide page) showing `panelId`. */
export function remoteNavModel(opts: {
    window?: Pick<RemoteWindowInfo, 'windowId' | 'quest' | 'workspace'>;
    panelId: string;
    waitingElsewhere?: number;
    /** The open asks and decisions of USER NOTIFICATIONS (the Notifications link's count). */
    notificationsOpen?: number;
    badges?: Partial<Record<RemoteTab['id'], number>>;
    note?: string;
}): RemoteNavModel {
    const w = opts.window;
    const tabs = w ? windowTabs(w).map((t) => ({ ...t, active: t.panelId === opts.panelId, ...(opts.badges?.[t.id] ? { badge: opts.badges[t.id] } : {}) })) : [];
    return {
        home: '/',
        title: w ? (hasQuest(w) ? w.quest! : (w.workspace || w.windowId)) : 'All windows',
        ...(w && hasQuest(w) ? { quest: w.quest } : {}),
        ...(w?.workspace ? { workspace: w.workspace } : {}),
        tabs,
        waitingElsewhere: Math.max(0, opts.waitingElsewhere ?? 0),
        notifications: { url: machineUrl('userNotifications'), open: Math.max(0, opts.notificationsOpen ?? 0) },
        ...(w ? {} : { qa: { url: machineUrl('qaPanel', { scope: 'workspace' }) } }),
        ...(opts.note ? { note: opts.note } : {}),
    };
}
