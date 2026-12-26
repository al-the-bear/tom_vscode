/**
 * The Start Page's model (the idea remote_control, part-start): the RUNS view's windows with what waits for the user in
 * each, the quests without a window, and the machine's summary — the same model for RUNS in VS Code and the remote
 * Start Page (Decisions DP-part-start-1).
 *
 * - **Asks** count for the window whose `interactions/<windowId>.json` holds them, and only for an alive window of this
 *   VS Code variant (a gone window's file is stale; another variant's is in its own storage).
 * - **Decision-needed todos and open suggested todos** belong to a quest: with two windows of one quest open they are
 *   counted once, on the first alive window of that quest; the other tile says "also open in another window".
 * - **The new part** (Decisions DP-part-start-2): the asks new since read (at most the asks, from the Q&A editor's read
 *   markers, `qaNewCounts`), the new decision-needed todos and the open suggested todos (each waits for the user).
 * - **Reachability**: a gone window and a window of the other VS Code variant ("other VS Code variant — not reachable")
 *   are not reachable.
 * - **The ordering**: in VS Code as RUNS orders them (this window first); on the remote the tiles with something
 *   waiting first, then the alive ones by quest, then the gone ones.
 * - **The quests without a window** (Decisions DP-part-start-3): each quest of the workspace no alive window has open,
 *   with its counts, those with something waiting first.
 * - **The machine summary**: everything waiting, the Needs attention items (machine-wide: counted once here, not per
 *   window) and the unread notifications.
 *
 * Pure and vscode-free. Tested in `__tests__/startPageModel.test.ts`.
 */

import type { RunsOverviewWindow } from './runActivity';

/** What waits for the user in a window or a quest. */
export interface StartPageWaiting {
    asks: number;
    decisions: number;
    suggested: number;
    total: number;
    /** The part new since read. */
    new: number;
}

/** A window of the Start Page. */
export type StartPageWindow = RunsOverviewWindow & {
    waiting: StartPageWaiting;
    reachable: boolean;
    unreachable?: string;
    /** Its quest's decisions and suggestions are counted on another window of the quest. */
    alsoOpenElsewhere?: boolean;
};

/** A quest without an open window. */
export interface StartPageQuest {
    quest: string;
    decisions: number;
    suggested: number;
    total: number;
    new: number;
}

/** The machine's summary line. */
export interface StartPageMachine {
    waiting: number;
    waitingNew: number;
    attention: number;
    attentionNew: number;
    notificationsUnread?: number;
}

/** The Start Page's model. */
export interface StartPageModel {
    windows: StartPageWindow[];
    quests: StartPageQuest[];
    machine: StartPageMachine;
}

/** What the model is built from. */
export interface StartPageInput {
    /** The RUNS windows (utils/runActivity.ts `runsOverviewWindows`). */
    windows: readonly RunsOverviewWindow[];
    /** The open asks of each window (`listWindowInteractions`). */
    asks: ReadonlyArray<{ windowId: string; count: number }>;
    /** Per quest: the decision-needed todos, the open suggested todos, the new questions and decisions. */
    perQuest: Readonly<Record<string, { decisions: number; suggested: number; newQuestions?: number; newDecisions?: number }>>;
    /** Every quest of the workspace. */
    quests: readonly string[];
    attention: { total: number; new: number };
    notificationsUnread?: number;
    /** This window's VS Code variant (another variant's windows are not reachable). */
    ownVariant?: string;
    /** The remote ordering. */
    remote?: boolean;
}

const hasQuest = (quest: string | undefined): quest is string => !!quest && quest !== 'default';

/** Build the Start Page's model (see the module comment). */
export function buildStartPageModel(input: StartPageInput): StartPageModel {
    const asksOf = new Map<string, number>();
    for (const a of input.asks) { asksOf.set(a.windowId, (asksOf.get(a.windowId) ?? 0) + a.count); }
    const countedQuests = new Set<string>();
    const windows: StartPageWindow[] = input.windows.map((w) => {
        const otherVariant = !!input.ownVariant && !!w.variant && w.variant !== input.ownVariant;
        const reachable = w.alive && !otherVariant;
        const q = hasQuest(w.quest) ? input.perQuest[w.quest] : undefined;
        let decisions = 0;
        let suggested = 0;
        let newQuestQuantity = 0;
        let alsoOpenElsewhere = false;
        if (q && w.alive) {
            if (countedQuests.has(w.quest)) {
                alsoOpenElsewhere = true;
            } else {
                countedQuests.add(w.quest);
                decisions = q.decisions;
                suggested = q.suggested;
                newQuestQuantity = (q.newDecisions ?? 0) + q.suggested;
            }
        }
        const asks = reachable ? asksOf.get(w.windowId) ?? 0 : 0;
        const newAsks = Math.min(asks, q?.newQuestions ?? 0);
        const total = asks + decisions + suggested;
        return {
            ...w,
            waiting: { asks, decisions, suggested, total, new: Math.min(total, newAsks + newQuestQuantity) },
            reachable,
            ...(reachable ? {} : { unreachable: otherVariant ? 'other VS Code variant — not reachable' : 'gone' }),
            ...(alsoOpenElsewhere ? { alsoOpenElsewhere: true } : {}),
        };
    });
    if (input.remote) {
        windows.sort((a, b) => (Number(b.waiting.total > 0) - Number(a.waiting.total > 0))
            || (Number(b.alive) - Number(a.alive))
            || a.quest.localeCompare(b.quest)
            || a.workspace.localeCompare(b.workspace)
            || a.windowId.localeCompare(b.windowId));
    }
    const openQuests = new Set(input.windows.filter((w) => w.alive && hasQuest(w.quest)).map((w) => w.quest));
    const quests: StartPageQuest[] = input.quests.filter((q) => hasQuest(q) && !openQuests.has(q)).map((quest) => {
        const q = input.perQuest[quest] ?? { decisions: 0, suggested: 0 };
        const total = q.decisions + q.suggested;
        return { quest, decisions: q.decisions, suggested: q.suggested, total, new: Math.min(total, (q.newDecisions ?? 0) + q.suggested) };
    }).sort((a, b) => (Number(b.total > 0) - Number(a.total > 0)) || a.quest.localeCompare(b.quest));
    const waiting = windows.reduce((n, w) => n + w.waiting.total, 0) + quests.reduce((n, q) => n + q.total, 0);
    const waitingNew = windows.reduce((n, w) => n + w.waiting.new, 0) + quests.reduce((n, q) => n + q.new, 0);
    return {
        windows,
        quests,
        machine: {
            waiting,
            waitingNew,
            attention: input.attention.total,
            attentionNew: input.attention.new,
            ...(input.notificationsUnread !== undefined ? { notificationsUnread: input.notificationsUnread } : {}),
        },
    };
}

/** A count as the page shows it: "5, 2 new", "5", or "" for none. */
export function waitingLabel(total: number, fresh: number): string {
    if (!total) { return ''; }
    return fresh ? `${total}, ${fresh} new` : String(total);
}
