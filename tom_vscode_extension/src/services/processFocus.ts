/**
 * The window's focus (release_cycles 02b_rcy3): the todo process the PROCESS view shows in detail and moves, the
 * status bar names, and the process chat variables answer for when no queue item is sent.
 *
 * - **Followed:** the view follows the window's lane: the process whose item is sending in that lane, else the one
 *   whose item is next (pending, then staged), else the one shown last in the lane, else the lane's last moved open
 *   one, else its last moved one ({@link followedFocus}).
 * - **Pinned:** *Open process* on a todo (todo panel, todo editor, a queue item), or a pick in the PROCESS view's todo
 *   picker, pins the focus to that todo process until it is unpinned (the pin button in the view's header, or a lane
 *   picked in the Runs list). A pinned process that ends — completed, or its entry gone — releases the pin, and the
 *   focus follows the lane again.
 *
 * The pin and the process shown last per lane are window state (`context.workspaceState`), kept across reloads.
 * vscode-free: the state comes in as a memento.
 */

import { itemRun } from '../utils/queueLanes';
import { normalizeRun } from '../utils/processRuns';
import { isItemOfTodoProcess, type LightQueueItem } from '../utils/processLight';

/** A todo process: its todo and its entry. */
export interface FocusKey {
    todoId: string;
    process: string;
    owner?: string;
}

/** A todo process the focus may fall on. */
export interface FocusCandidate extends FocusKey {
    /** Its lane. */
    run: string;
    /** Its position is `completed`. */
    completed: boolean;
}

/** The window state the focus is kept in (a `vscode.Memento`'s two methods). */
export interface FocusMemento {
    get<T>(key: string): T | undefined;
    update(key: string, value: unknown): Thenable<void> | Promise<void> | void;
}

/** The state key of the pin of `quest`. */
export function focusPinKey(quest: string): string { return `tomAi.processFocus.pin.${quest}`; }

/** The state key of the process shown last per lane of `quest`. */
export function focusLastShownKey(quest: string): string { return `tomAi.processFocus.lastShown.${quest}`; }

export function sameFocus(a: FocusKey | undefined, b: FocusKey | undefined): boolean {
    return !!a && !!b && a.todoId === b.todoId && a.process === b.process && (a.owner ?? '') === (b.owner ?? '');
}

function keyOf(c: FocusKey): FocusKey {
    return { todoId: c.todoId, process: c.process, ...(c.owner ? { owner: c.owner } : {}) };
}

/** Which todo process the lane's focus follows (see the module comment). */
export function followedFocus(o: {
    quest: string;
    lane: string;
    items: readonly LightQueueItem[];
    processes: readonly FocusCandidate[];
    lastShown?: FocusKey;
}): FocusKey | undefined {
    const lane = normalizeRun(o.lane);
    const inLane = o.processes.filter((p) => normalizeRun(p.run) === lane);
    if (!inLane.length) { return undefined; }
    const laneItems = o.items.filter((i) => itemRun(i) === lane);
    const ofItem = (statuses: readonly string[]): FocusCandidate | undefined => {
        for (const status of statuses) {
            for (const item of laneItems.filter((i) => i.status === status)) {
                const p = inLane.find((c) => isItemOfTodoProcess(item, { quest: o.quest, ...c }));
                if (p) { return p; }
            }
        }
        return undefined;
    };
    const picked = ofItem(['sending', 'waiting', 'retry'])
        ?? ofItem(['pending', 'staged'])
        ?? (o.lastShown ? inLane.find((c) => sameFocus(c, o.lastShown)) : undefined)
        ?? inLane.find((c) => !c.completed)
        ?? inLane[0];
    return keyOf(picked);
}

export interface ResolvedFocus {
    key?: FocusKey;
    /** The focus is the pinned one. */
    pinned: boolean;
    /** The pin was released now: its process ended. */
    released?: boolean;
}

/** The window's focus: the pin, and the process shown last per lane. */
export class ProcessFocus {
    constructor(private readonly state: FocusMemento) {}

    /** The pinned todo process of `quest`, if any. */
    pinned(quest: string): FocusKey | undefined {
        const v = this.state.get<FocusKey>(focusPinKey(quest));
        return v && typeof v.todoId === 'string' && typeof v.process === 'string' ? keyOf(v) : undefined;
    }

    pin(quest: string, key: FocusKey): void {
        void this.state.update(focusPinKey(quest), keyOf(key));
    }

    unpin(quest: string): void {
        if (this.pinned(quest)) { void this.state.update(focusPinKey(quest), undefined); }
    }

    /** The todo process shown last in `lane` of `quest`. */
    lastShown(quest: string, lane: string): FocusKey | undefined {
        const map = this.state.get<Record<string, FocusKey>>(focusLastShownKey(quest)) ?? {};
        const v = map[normalizeRun(lane)];
        return v && typeof v.todoId === 'string' ? keyOf(v) : undefined;
    }

    private remember(quest: string, lane: string, key: FocusKey): void {
        const map = { ...(this.state.get<Record<string, FocusKey>>(focusLastShownKey(quest)) ?? {}) };
        const name = normalizeRun(lane);
        if (sameFocus(map[name], key)) { return; }
        map[name] = keyOf(key);
        void this.state.update(focusLastShownKey(quest), map);
    }

    /**
     * The focus of `lane` of `quest`: the pin (when `honourPin` and it is open; one that ended is released), else the
     * followed one, which is remembered as the lane's shown last.
     */
    resolve(o: { quest: string; lane: string; items: readonly LightQueueItem[]; processes: readonly FocusCandidate[]; honourPin?: boolean }): ResolvedFocus {
        let released = false;
        const pin = this.pinned(o.quest);
        if (pin) {
            const record = o.processes.find((p) => sameFocus(p, pin));
            if (record && !record.completed) {
                if (o.honourPin !== false) { return { key: keyOf(record), pinned: true }; }
            } else {
                this.unpin(o.quest);
                released = true;
            }
        }
        const key = followedFocus({ quest: o.quest, lane: o.lane, items: o.items, processes: o.processes, lastShown: this.lastShown(o.quest, o.lane) });
        if (key) { this.remember(o.quest, o.lane, key); }
        return { ...(key ? { key } : {}), pinned: false, ...(released ? { released } : {}) };
    }
}
