/**
 * The window links of a Q&A editor entry (qawinlink1): the window a Needs attention item, a suggested todo or a
 * decision todo **comes from** and the one it **concerns**, each a link that brings that window to the front (the
 * Questions tab's `other window` link is the same kind, vscimpb208). Built here for every tab, drawn by the page's
 * `windowLinkHtml` (media/qaPanel/main.js).
 *
 * A quest's window is the window that wrote the entry when it is still open, else the live window of the quest (this
 * window first when it is one of them; utils/windowHeartbeat.ts `entryFrontWindow`). A quest with no open window
 * gets a link without a window: a click opens the quest's workspace in a new window (handlers/windowFront.ts
 * `openQuestWindow`). No link for this window; when both name the same window, one link (`both`).
 *
 * Pure: the window states are passed in.
 */

import { entryFrontWindow, isWindowAlive, type HeartbeatState } from './windowHeartbeat';

/** One link: whose window, which one (none: the quest has no open window), and what the entry has to do with it. */
export interface EntryWindowLink {
    role: 'from' | 'concerns' | 'both';
    quest: string;
    /** The window to bring to the front; unset: no window of the quest is open (the click opens one). */
    windowId?: string;
}

/** What an entry names: the quest (and window) it comes from, the quest it concerns. */
export interface EntryWindowSpec {
    fromQuest?: string;
    fromWindowId?: string;
    concernsQuest?: string;
}

/** What the links are resolved against: this machine's window states, this window and its quest, the time. */
export interface WindowLinkContext {
    states: readonly HeartbeatState[];
    ownWindowId: string;
    ownQuest?: string;
    now: number;
}

/** The window of `quest` (or window `windowId`, when it is still open) to bring to the front; undefined: none open. */
export function questFrontWindow(ctx: WindowLinkContext, quest: string, windowId?: string): string | undefined {
    const alive = (id: string): boolean => ctx.states.some((s) => s.windowId === id && isWindowAlive(s, ctx.now));
    if (windowId) {
        const resolved = entryFrontWindow(ctx.states, windowId, quest, ctx.ownWindowId, ctx.now);
        return alive(resolved) || resolved === ctx.ownWindowId ? resolved : undefined;
    }
    if (quest === ctx.ownQuest) { return ctx.ownWindowId; }
    return ctx.states.find((s) => !!s.windowId && (s.activeQuest || s.workspace) === quest && isWindowAlive(s, ctx.now))?.windowId;
}

const usable = (q: string | undefined): q is string => !!q && q !== 'default';

/** The links of an entry (see the module comment), `from` first. */
export function entryWindowLinks(spec: EntryWindowSpec, ctx: WindowLinkContext): EntryWindowLink[] {
    const link = (role: 'from' | 'concerns', quest: string | undefined, windowId?: string): EntryWindowLink | undefined => {
        if (!usable(quest)) { return undefined; }
        const front = questFrontWindow(ctx, quest, windowId);
        if (front === ctx.ownWindowId) { return undefined; }
        return { role, quest, ...(front ? { windowId: front } : {}) };
    };
    const from = link('from', spec.fromQuest, spec.fromWindowId);
    const concerns = link('concerns', spec.concernsQuest);
    const sameWindow = !!from && !!concerns && (from.windowId ? from.windowId === concerns.windowId : (!concerns.windowId && from.quest === concerns.quest));
    if (sameWindow) { return [{ ...from!, role: 'both' }]; }
    return [from, concerns].filter((l): l is EntryWindowLink => !!l);
}

/** The quest a Needs attention item's actions point at: the first `queueTodo` todo's or action `quest` that differs from `from`. */
export function attentionConcernsQuest(actions: ReadonlyArray<{ kind?: string; quest?: string; todo?: string }>, from: string | undefined): string | undefined {
    for (const a of actions) {
        const q = a.kind === 'queueTodo' && a.todo?.includes('/') ? a.todo.split('/')[0] : a.quest;
        if (usable(q) && q !== from) { return q; }
    }
    return undefined;
}
