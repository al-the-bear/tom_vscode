/**
 * The version check of blocked todos (verblock1): a todo blocked by a `blocked_until` condition
 * (`<package> >= <x.y.z>`) has no blocker whose status changes, so the blocking cascade never looks at it again.
 * This check does, on a timer inside the running extension (as the quest keeper's heartbeat; no system scheduler):
 *
 * - **When:** at window start, every `todoBlocking.versionCheckMinutes` minutes (default 15; 0 switches the
 *   automatic check off), and shortly after a todo file changed or a reader met a version not known yet
 *   ({@link VersionBlockCheck.requestRound}). **Check now** ({@link VersionBlockCheck.checkNow}) fetches every package
 *   fresh, bypassing the cache, and runs whatever the interval says.
 * - **What:** the live todos of the window's quest and of the quests its queue walks (utils/todoBlockingCascade.ts
 *   `runVersionCheck`): one pub.dev fetch per package per round, a met condition removed from `blocked_until`, a
 *   todo met throughout released.
 * - **Who:** one window per quest ({@link ownsVersionCheck}), so several windows do not write the same todo; Check now
 *   is the user's and runs in the window it is asked in.
 *
 * vscode-free: the live wiring (extension.ts) supplies the interval, the quests, the windows and the round.
 */

import type { VersionCheckResult } from '../utils/todoBlockingCascade';

/** The automatic check's default interval, in minutes. */
export const DEFAULT_VERSION_CHECK_MINUTES = 15;
/** How long a requested round waits for more requests (a burst of todo file writes makes one round). */
export const VERSION_ROUND_DEBOUNCE_MS = 5_000;

/** A window as the ownership reads it (its window-state file). */
export interface VersionCheckWindow {
    windowId?: string;
    activeQuest?: string;
    alive: boolean;
}

/**
 * Whether this window (`ownWindowId`) checks `quest`: the lowest window id among the alive windows of that quest
 * does. A quest without an alive window of its own (another quest a walk of this window reaches) is checked by every
 * window that walks it; a second round finds nothing left to write.
 */
export function ownsVersionCheck(quest: string, ownWindowId: string, ownQuest: string | undefined, windows: readonly VersionCheckWindow[]): boolean {
    const ids = new Set(windows.filter((w) => w.alive && w.activeQuest === quest && w.windowId).map((w) => w.windowId as string));
    if (ownQuest === quest) { ids.add(ownWindowId); }
    if (!ids.size) { return true; }
    return [...ids].sort()[0] === ownWindowId;
}

/** The interval a configured value means, in minutes: a negative or unreadable one the default; 0 off. */
export function versionCheckMinutes(configured: unknown): number {
    return typeof configured === 'number' && Number.isFinite(configured) && configured >= 0 ? configured : DEFAULT_VERSION_CHECK_MINUTES;
}

export interface VersionBlockCheckDeps {
    /** The configured interval (`todoBlocking.versionCheckMinutes`), read each time the timer is set. */
    minutes(): number;
    /** The quests to look at: the window's and those its queue walks. */
    quests(): string[];
    /** Whether this window checks `quest` ({@link ownsVersionCheck}). */
    owns(quest: string): boolean;
    /** One round over `quests` (utils/todoBlockingCascade.ts `runVersionCheck`). */
    round(quests: string[], fresh: boolean): Promise<VersionCheckResult>;
    log(message: string): void;
    setTimer(fn: () => void, ms: number): unknown;
    clearTimer(handle: unknown): void;
}

export class VersionBlockCheck {
    private timer: unknown;
    private requested: unknown;
    private disposed = false;

    constructor(private readonly deps: VersionBlockCheckDeps) {}

    /** The first round (window start) and the timer. */
    start(): void {
        if (this.deps.minutes() > 0) { void this.ownedRound('window start'); }
        this.schedule();
    }

    /** Set the timer again (the interval changed). */
    schedule(): void {
        if (this.timer !== undefined) { this.deps.clearTimer(this.timer); this.timer = undefined; }
        const minutes = this.deps.minutes();
        if (this.disposed || minutes <= 0) { return; }
        this.timer = this.deps.setTimer(() => {
            this.timer = undefined;
            void this.ownedRound('timer').finally(() => this.schedule());
        }, minutes * 60_000);
    }

    /** A todo file changed or a reader met an unknown version: one round soon, for many requests at once. */
    requestRound(): void {
        if (this.disposed || this.requested !== undefined || this.deps.minutes() <= 0) { return; }
        this.requested = this.deps.setTimer(() => {
            this.requested = undefined;
            void this.ownedRound('a todo file changed');
        }, VERSION_ROUND_DEBOUNCE_MS);
    }

    /** Check now: every quest of the window, every package fetched fresh. */
    async checkNow(): Promise<VersionCheckResult | undefined> {
        const quests = this.deps.quests();
        if (!quests.length) { return undefined; }
        return this.run(quests, true, 'Check now');
    }

    dispose(): void {
        this.disposed = true;
        if (this.timer !== undefined) { this.deps.clearTimer(this.timer); }
        if (this.requested !== undefined) { this.deps.clearTimer(this.requested); }
        this.timer = undefined;
        this.requested = undefined;
    }

    /** A round over the quests this window checks (none: nothing runs). */
    private async ownedRound(why: string): Promise<VersionCheckResult | undefined> {
        if (this.disposed) { return undefined; }
        const quests = this.deps.quests().filter((q) => this.deps.owns(q));
        if (!quests.length) { return undefined; }
        return this.run(quests, false, why);
    }

    private async run(quests: string[], fresh: boolean, why: string): Promise<VersionCheckResult | undefined> {
        try {
            const result = await this.deps.round(quests, fresh);
            if (result.released.length || result.cleaned.length) {
                this.deps.log(`Version check (${why}): ${[
                    ...result.released.map((r) => `${r.quest}/${r.id} ${r.to} (${r.note})`),
                    ...result.cleaned.map((r) => `${r.quest}/${r.id} ${r.note}`),
                ].join('; ')}`);
            }
            return result;
        } catch (err) {
            this.deps.log(`Version check (${why}) failed: ${String(err)}`);
            return undefined;
        }
    }
}
