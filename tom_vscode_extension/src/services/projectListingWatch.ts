/**
 * What the project-listing watcher (handlers/projectListingWatcher-handler.ts) does with a file event, without
 * vscode: which events can change the listing, and the debounce that turns a burst of them (a clone, a branch
 * switch) into one invalidation of the shared listing cache (services/workspaceProjects.ts).
 *
 * vscode-free.
 */

import * as path from 'path';
import { CONTENT_MARKER_FILES, PROJECT_MARKER_FILES, isWorktreeFolderName } from './projectListingJs';

/** A file event as the watcher reports it. */
export type MarkerEventKind = 'create' | 'change' | 'delete';

/** How long events are collected before they invalidate, once. */
export const LISTING_WATCH_DEBOUNCE_MS = 2_000;

/** Folders whose files never change the listing (the walk does not enter them, or they are generated). */
export const LISTING_WATCH_EXCLUDED_FOLDERS: ReadonlySet<string> = new Set(['node_modules', '.dart_tool', 'build', '.git', 'ztmp']);

/** The watcher's glob, relative to a listing root: every marker file, at any depth. */
export function markerFilesGlob(): string {
    return `**/{${PROJECT_MARKER_FILES.join(',')}}`;
}

/**
 * Whether an event on [file] can change the listing: a marker file (PROJECT_MARKER_FILES) created or deleted, or
 * one whose content counts (CONTENT_MARKER_FILES) changed — outside the excluded folders and outside worktree folders
 * (`<clone>@<branch>`, never listed).
 */
export function markerEventInvalidates(file: string, kind: MarkerEventKind): boolean {
    const segments = file.split(/[\\/]+/).filter((s) => s);
    const name = segments.pop();
    if (!name || !PROJECT_MARKER_FILES.includes(name)) { return false; }
    if (segments.some((s) => LISTING_WATCH_EXCLUDED_FOLDERS.has(s) || isWorktreeFolderName(s))) { return false; }
    return kind !== 'change' || CONTENT_MARKER_FILES.includes(name);
}

/**
 * The roots to watch: the window's workspace folder only. Why not the Tom root: a recursive watch outside the
 * workspace folder ignores `files.watcherExclude`, so every build under the root floods every window with events.
 * Projects of the other workspace folders are kept current by their own windows and by @T: Refresh Project Listing.
 */
export function listingWatchRoots(workspaceFolder: string | undefined): string[] {
    return workspaceFolder ? [path.resolve(workspaceFolder)] : [];
}

/** The timer the debounce uses; a seam for tests. */
export interface DebounceTimer {
    set(fn: () => void, ms: number): unknown;
    clear(handle: unknown): void;
}

const realTimer: DebounceTimer = {
    set: (fn, ms) => setTimeout(fn, ms),
    clear: (handle) => clearTimeout(handle as ReturnType<typeof setTimeout>),
};

/**
 * Collects the folders of the events that count and hands them to [flush] once, [delayMs] after the last one: a
 * hundred events in a burst are one invalidation.
 */
export class ListingInvalidationDebouncer {
    private readonly pending = new Set<string>();
    private handle: unknown;

    constructor(
        private readonly flush: (folders: string[]) => void,
        private readonly delayMs: number = LISTING_WATCH_DEBOUNCE_MS,
        private readonly timer: DebounceTimer = realTimer,
    ) {}

    /** An event: kept when it can change the listing. Answers whether it was kept. */
    event(file: string, kind: MarkerEventKind): boolean {
        if (!markerEventInvalidates(file, kind)) { return false; }
        this.pending.add(path.dirname(file));
        if (this.handle !== undefined) { this.timer.clear(this.handle); }
        this.handle = this.timer.set(() => this.fire(), this.delayMs);
        return true;
    }

    /** Hand over what is collected now (and stop waiting). */
    fire(): void {
        if (this.handle !== undefined) { this.timer.clear(this.handle); }
        this.handle = undefined;
        if (this.pending.size === 0) { return; }
        const folders = [...this.pending];
        this.pending.clear();
        this.flush(folders);
    }

    /** Drop what is collected without handing it over. */
    dispose(): void {
        if (this.handle !== undefined) { this.timer.clear(this.handle); }
        this.handle = undefined;
        this.pending.clear();
    }
}
