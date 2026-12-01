/**
 * The asks open now in every VS Code window of this machine, for the Q&A
 * editor's Questions tab (vscimpb186): this window's own (its open questions,
 * pickers and MD Browser asks, and its QuickPicks on screen) and every other
 * window's, as that window publishes them (services/windowRequests.ts). An
 * ask is listed under the quest its window works on; a window that is gone
 * (no live heartbeat) is left out, so a crashed window's last file does not
 * leave asks open forever.
 *
 * vscode-free: the sources come in as {@link LiveAskSources}.
 */

import type { InteractionView } from './userInteractions';
import type { LivePicker } from './livePickers';
import type { QaLiveAsk } from '../utils/qaView';

/** The kinds the Q&A editor lists: every ask the retired user-input panel showed. */
const LISTED = new Set(['question', 'picker', 'mdBrowser', 'approval', 'plan']);

/** Where the open asks are read from. */
export interface LiveAskSources {
    /** This window's id and quest. */
    me: { windowId: string; quest: string };
    /** This window's open interactions (stand-ins included; they are left out here). */
    ownViews(): InteractionView[];
    /** This window's QuickPicks on screen. */
    ownPickers(): LivePicker[];
    /** Every other window's published asks. */
    otherWindows(): Array<{ windowId: string; interactions: InteractionView[] }>;
    /** The quest a live window works on; undefined for a window that is gone or unknown. */
    questOf(windowId: string): string | undefined;
}

function fromView(v: InteractionView, windowId: string, quest: string): QaLiveAsk | undefined {
    if (!LISTED.has(v.kind) || v.proxyOf) { return undefined; }
    return {
        windowId, id: v.id, kind: v.kind as QaLiveAsk['kind'], title: v.title, quest, run: v.run, createdAt: v.createdAt, data: v.data ?? {},
        ...(v.session ? { session: v.session } : {}), ...(v.queueItemId ? { queueItemId: v.queueItemId } : {}),
    };
}

/** The asks open now in the windows of this machine. */
export function collectLiveAsks(src: LiveAskSources): QaLiveAsk[] {
    const out: QaLiveAsk[] = [];
    for (const v of src.ownViews()) {
        const a = fromView(v, src.me.windowId, src.me.quest);
        if (a) { out.push(a); }
    }
    for (const p of src.ownPickers()) {
        out.push({
            windowId: src.me.windowId, id: p.id, kind: 'picker', title: p.title ?? p.prompt ?? 'Pick', quest: src.me.quest, run: p.run, createdAt: p.createdAt,
            data: { ...(p.title ? { title: p.title } : {}), ...(p.prompt ? { prompt: p.prompt } : {}), items: p.items, canPickMany: p.canPickMany },
            ...(p.queueItemId ? { queueItemId: p.queueItemId } : {}),
        });
    }
    for (const w of src.otherWindows()) {
        if (w.windowId === src.me.windowId) { continue; }
        const quest = src.questOf(w.windowId);
        if (!quest) { continue; }
        for (const v of w.interactions) {
            const a = fromView(v, w.windowId, quest);
            if (a) { out.push(a); }
        }
    }
    return out;
}
