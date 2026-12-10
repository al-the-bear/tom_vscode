/**
 * The live lease store of this window (collab_execution 06_cex4; services/leaseStore.ts): the repositories of the Tom
 * root's repos.yaml, git through `execFile`, the machine's state in `<globalStorage>/leases`, and the renewal of the
 * window's leases every 15 minutes from activation on. The queue (06_cex5) and the lease tools (06_cex6) claim
 * through {@link liveLeaseStore} and record what they hold in {@link liveLeaseHoldings}.
 */

import * as path from 'path';

import { runGit, liveBranchRepositories } from './branch-tools';
import { liveRepositorySource } from './repository-tools';
import { HoldingsFile, LeaseRenewer, LeaseStore, leaseKeyOfRemote, type LeaseRepository, type RenewalEvents } from '../services/leaseStore';
import { hostSlugOf } from '../utils/hostSlug';

let stateDir: string | undefined;
let windowId: string | undefined;
let store: LeaseStore | undefined;

/** The repositories of repos.yaml as the leases see them (the root's repository among them). */
export function liveLeaseRepositories(): LeaseRepository[] {
    return liveBranchRepositories().map((r) => ({ path: r.path, url: r.url, kind: r.kind, cloned: r.cloned }));
}

/** This window's lease store; undefined before activation configured it or without a Tom root. */
export function liveLeaseStore(): LeaseStore | undefined {
    if (!stateDir || !liveRepositorySource.root()) { return undefined; }
    store ??= new LeaseStore({
        root: () => liveRepositorySource.root() ?? '',
        repositories: liveLeaseRepositories,
        // Named resources live in the root's repository's table.
        namedRepository: () => {
            const root = liveBranchRepositories().find((r) => r.path === '.');
            return root ? leaseKeyOfRemote(root.url) : undefined;
        },
        git: runGit,
        stateDir: () => stateDir!,
        now: () => new Date(),
        machine: () => hostSlugOf(),
    });
    return store;
}

/** What this window holds, kept across a reload. */
export function liveLeaseHoldings(): HoldingsFile | undefined {
    return stateDir && windowId ? new HoldingsFile(stateDir, windowId) : undefined;
}

/**
 * Activation: the machine's lease folder (`<globalStorage>/leases`), the window's id, and the renewal of what the
 * window holds every 15 minutes. Answers the stop function.
 */
export function startLeaseRenewal(globalStorage: string, window: string, events: RenewalEvents = {}): () => void {
    stateDir = path.join(globalStorage, 'leases');
    windowId = window;
    store = undefined;
    const s = liveLeaseStore();
    const holdings = liveLeaseHoldings();
    if (!s || !holdings) { return () => undefined; }
    const renewer = new LeaseRenewer(s, holdings, events);
    renewer.start();
    return () => renewer.stop();
}
