/**
 * The shared project listing's vscode side (services/workspaceProjects.ts): where its files are kept, the file
 * watcher that marks it stale when a project file appears, goes or (for `buildkit.yaml` and the walk's markers)
 * changes, the worktree notice, and **@T: Refresh Project Listing**.
 *
 * The watcher is a `RelativePattern` on the Tom root and on the window's workspace folder (when it lies outside the
 * root), so folders outside the opened workspace folders count; VS Code leaves out `files.watcherExclude`, the event
 * filter and the debounce are services/projectListingWatch.ts.
 */

import * as path from 'path';
import * as vscode from 'vscode';
import { ListingInvalidationDebouncer, listingWatchRoots, markerFilesGlob, type MarkerEventKind } from '../services/projectListingWatch';
import {
    configureProjectListingStore,
    invalidateAllProjectListings,
    invalidateProjectListingsContaining,
    setWorktreeListingNotifier,
} from '../services/workspaceProjects';
import { getLayout, layoutWorkspaceFolder, onDidChangeLayout } from '../utils/workspaceLayout';

/** The command that marks the listing stale for every window. */
export const REFRESH_PROJECT_LISTING_COMMAND = 'tomAi.refreshProjectListing';

/** Set the listing's store, its watcher, its notice and the refresh command up; disposed with the extension. */
export function initProjectListing(context: vscode.ExtensionContext): void {
    configureProjectListingStore(path.join(context.globalStorageUri.fsPath, 'projects'));
    context.subscriptions.push({ dispose: () => configureProjectListingStore(undefined) });

    setWorktreeListingNotifier((dropped, binary) => {
        void vscode.window.showWarningMessage(
            `Tom AI: buildkit${binary ? ` (${binary})` : ''} lists worktree folders (${dropped.length} project(s), e.g. ${dropped[0]}): `
            + 'rebuild the tom tools. They are left out of the project list.',
        );
    });
    context.subscriptions.push({ dispose: () => setWorktreeListingNotifier(undefined) });

    const debouncer = new ListingInvalidationDebouncer((folders) => {
        invalidateProjectListingsContaining(folders, 'project files changed');
    });
    let watchers: vscode.FileSystemWatcher[] = [];
    const watch = (): void => {
        watchers.forEach((w) => w.dispose());
        watchers = listingWatchRoots(getLayout()?.root, layoutWorkspaceFolder()).map((root) => {
            const w = vscode.workspace.createFileSystemWatcher(new vscode.RelativePattern(vscode.Uri.file(root), markerFilesGlob()));
            const on = (kind: MarkerEventKind) => (uri: vscode.Uri): void => { debouncer.event(uri.fsPath, kind); };
            w.onDidCreate(on('create'));
            w.onDidChange(on('change'));
            w.onDidDelete(on('delete'));
            return w;
        });
    };
    watch();
    context.subscriptions.push(onDidChangeLayout(() => watch()));
    context.subscriptions.push({ dispose: () => { debouncer.dispose(); watchers.forEach((w) => w.dispose()); } });

    context.subscriptions.push(vscode.commands.registerCommand(REFRESH_PROJECT_LISTING_COMMAND, () => {
        const marked = invalidateAllProjectListings('refresh command');
        void vscode.window.showInformationMessage(
            `Tom AI: the project listing is listed again on its next use, in every window (${marked.length} listing root(s) marked).`,
        );
    }));
}
