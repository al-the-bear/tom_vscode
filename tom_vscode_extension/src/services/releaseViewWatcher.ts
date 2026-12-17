/* eslint-disable @typescript-eslint/no-require-imports -- the live parts load the window's modules on use */
/**
 * The watcher of the release view (release_cycles 10_rcy2): watches the files utils/releaseView.ts reads — the todo
 * files and quest records under `_ai/quests/`, the release documents, check results and red-green evidence under the
 * product folders' `releases/`, the window-state files, the queue entries and the notification log — and fires one
 * change event, debounced about half a second (utils/debounce.ts), the views subscribe to. On each change a window
 * selection naming a product or release that is gone is cleared (services/windowSelection.ts `clearGone`).
 *
 * No timer of its own, no polling, no scheduled check: only file events. The watching is a port, so the module is
 * tested without vscode; {@link liveReleaseViewWatcher} watches with `vscode.workspace.createFileSystemWatcher`.
 *
 * The live inputs of `buildReleaseView` are tools/releaseViewLive.ts.
 */

import * as fs from 'fs';
import * as path from 'path';

import { debounce, type DebounceScheduler, type Debounced } from '../utils/debounce';

/** A folder and a glob below it. */
export interface WatchTarget {
    base: string;
    glob: string;
}

export interface ReleaseViewWatcherDeps {
    /** Watch `target`; `onChange` on every create, change and delete. */
    watch(target: WatchTarget, onChange: () => void): { dispose(): void };
    /** The targets to watch. */
    targets(): WatchTarget[];
    /** Called once per debounced change, before the listeners (the selection's clean-up). */
    onSettled?(): void | Promise<void>;
    delayMs?: number;
    scheduler?: DebounceScheduler;
}

/** The debounce of a burst of file events. */
export const RELEASE_VIEW_DEBOUNCE_MS = 500;

/** The globs of the release view's inputs. */
export function releaseViewTargets(o: { root?: string; questsRoot?: string; windowStates?: string; queue?: string; notificationLog?: string }): WatchTarget[] {
    const out: WatchTarget[] = [];
    if (o.questsRoot) { out.push({ base: o.questsRoot, glob: '*/*.todo.yaml' }, { base: o.questsRoot, glob: '*/quest.yaml' }); }
    if (o.root) {
        out.push(
            { base: o.root, glob: '**/releases/*/*.prm.tomspecs.yaml' },
            { base: o.root, glob: '**/releases/*/results/*.json' },
            { base: o.root, glob: '**/releases/*/evidence/*/red_green.yaml' },
        );
    }
    if (o.windowStates) { out.push({ base: o.windowStates, glob: '*.window-state.json' }); }
    if (o.queue) { out.push({ base: o.queue, glob: '*.entry.queue.yaml' }); }
    if (o.notificationLog) { out.push({ base: path.dirname(o.notificationLog), glob: path.basename(o.notificationLog) }); }
    return out;
}

export class ReleaseViewWatcher {
    private readonly listeners = new Set<() => void>();
    private readonly watches: Array<{ dispose(): void }> = [];
    private readonly fire: Debounced<[]>;

    constructor(private readonly deps: ReleaseViewWatcherDeps) {
        this.fire = debounce(() => { void this.settle(); }, deps.delayMs ?? RELEASE_VIEW_DEBOUNCE_MS, deps.scheduler);
        for (const t of deps.targets()) { this.watches.push(deps.watch(t, () => this.fire())); }
    }

    /** Called once after each burst of changes; answers a disposable. */
    onDidChange(listener: () => void): { dispose(): void } {
        this.listeners.add(listener);
        return { dispose: () => { this.listeners.delete(listener); } };
    }

    dispose(): void {
        this.fire.cancel();
        for (const w of this.watches.splice(0)) { w.dispose(); }
        this.listeners.clear();
    }

    private async settle(): Promise<void> {
        try { await this.deps.onSettled?.(); } catch { /* the clean-up's failure does not stop the views */ }
        for (const l of [...this.listeners]) {
            try { l(); } catch { /* a listener's failure is its own */ }
        }
    }
}

// ---------------------------------------------------------------------------
// Live
// ---------------------------------------------------------------------------

let instance: ReleaseViewWatcher | undefined;

/** The window's release view watcher, once {@link startReleaseViewWatcher} ran. */
export function releaseViewWatcher(): ReleaseViewWatcher | undefined {
    return instance;
}

/** Whether `<product>@<version>` of `quest` still exists: its release folder, or a todo naming the release. */
function releaseExists(quest: string, product: string, version: string): boolean {
    // eslint-disable-next-line @typescript-eslint/naming-convention -- the module's export
    const { WsPaths } = require('../utils/workspacePaths') as typeof import('../utils/workspacePaths');
    const { readQuestProducts } = require('../utils/questProducts') as typeof import('../utils/questProducts');
    const questsRoot = WsPaths.ai('quests');
    const root = WsPaths.tomRoot;
    if (!questsRoot || !root) { return true; }
    const folder = readQuestProducts(questsRoot, quest).find((p) => p.id === product)?.folder;
    if (folder) {
        const releases = path.join(root, folder, 'releases');
        // A folder not on this machine says nothing about the release: keep the selection.
        if (!fs.existsSync(releases)) { return true; }
        if (fs.existsSync(path.join(releases, version))) { return true; }
    }
    const { liveTodoResolver } = require('./todoResolverLive') as typeof import('./todoResolverLive');
    return liveTodoResolver().liveEntries(quest).some((t) => t.entry.release === `${product}@${version}`);
}

/** Start the window's watcher (activation): watched with vscode file system watchers, the selection cleaned on each change. */
export function startReleaseViewWatcher(context: { subscriptions: Array<{ dispose(): unknown }> }): ReleaseViewWatcher {
    const vscode = require('vscode') as typeof import('vscode');
    // eslint-disable-next-line @typescript-eslint/naming-convention -- the module's export
    const { WsPaths } = require('../utils/workspacePaths') as typeof import('../utils/workspacePaths');
    instance?.dispose();
    instance = new ReleaseViewWatcher({
        targets: () => releaseViewTargets({
            root: WsPaths.tomRoot, questsRoot: WsPaths.ai('quests'),
            windowStates: (require('./windowState') as typeof import('./windowState')).getLocalFolder(),
            queue: (require('../storage/queueFileStorage') as typeof import('../storage/queueFileStorage')).getQueueFolder(),
            notificationLog: (require('./notificationLog') as typeof import('./notificationLog')).notificationLogFile(),
        }),
        watch: (t, onChange) => {
            const w = vscode.workspace.createFileSystemWatcher(new vscode.RelativePattern(vscode.Uri.file(t.base), t.glob));
            w.onDidCreate(onChange); w.onDidChange(onChange); w.onDidDelete(onChange);
            return w;
        },
        onSettled: async () => {
            const { windowSelection } = require('./windowSelection') as typeof import('./windowSelection');
            await windowSelection()?.clearGone(releaseExists);
        },
    });
    context.subscriptions.push(instance);
    return instance;
}
