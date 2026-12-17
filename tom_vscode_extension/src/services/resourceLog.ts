/**
 * The resource log of this machine (collab_execution 06_cex6, caf part leases): the history of the leases, which the
 * lease tables themselves do not keep (each table commit stands alone). One JSON entry per line in
 * `<globalStorage>/leases/resource-log.jsonl`, the last {@link RESOURCE_LOG_CAP} kept.
 *
 * Entries: claims and releases, waits (start and end), Proceed anyway with the leases it overrode, missed renewals,
 * stale leases seen, leases freed by the user, a table reset by the user, a lease found gone, git errors, remotes refusing the lease ref, a
 * process switching the lease switch of its run. Another machine's claims show in the tables; its log stays there.
 *
 * Never fails its caller: an entry that cannot be written is dropped. vscode-free.
 */

import * as fs from 'fs';
import * as path from 'path';

export const RESOURCE_LOG_CAP = 5000;

export type ResourceLogKind =
    | 'claim' | 'release' | 'wait-start' | 'wait-end' | 'proceed-anyway' | 'missed-renewal' | 'stale-seen' | 'freed'
    | 'lost' | 'git-error' | 'refusing-remote' | 'process-switch' | 'reset';

export interface ResourceLogEntry {
    at: string;
    kind: ResourceLogKind;
    machine?: string;
    /** The repository's table (`git://<server>/<owner>/<repository>`). */
    repository?: string;
    resources?: string[];
    /** Whose: `<quest>/<run>[/<todo>]` and the item, as the waiting display names a holder. */
    holder?: string;
    item?: string;
    quest?: string;
    run?: string;
    detail?: string;
}

/** The log in a file, capped. */
export class ResourceLog {
    constructor(readonly file: string, private readonly cap = RESOURCE_LOG_CAP, private readonly slack = 200) {}

    log(entry: ResourceLogEntry): void {
        try {
            fs.mkdirSync(path.dirname(this.file), { recursive: true });
            fs.appendFileSync(this.file, `${JSON.stringify(entry)}\n`);
            const lines = fs.readFileSync(this.file, 'utf8').split('\n').filter(Boolean);
            if (lines.length > this.cap + this.slack) {
                const tmp = `${this.file}.${process.pid}.tmp`;
                fs.writeFileSync(tmp, `${lines.slice(-this.cap).join('\n')}\n`);
                fs.renameSync(tmp, this.file);
            }
        } catch (err) {
            console.warn(`[resourceLog] entry dropped: ${(err as Error).message}`);
        }
    }

    /** The entries, oldest first; `filter` narrows them. */
    entries(filter: { repository?: string; quest?: string; kind?: ResourceLogKind } = {}): ResourceLogEntry[] {
        let text = '';
        try { text = fs.readFileSync(this.file, 'utf8'); } catch { return []; }
        return text.split('\n').filter(Boolean)
            .flatMap((l) => { try { return [JSON.parse(l) as ResourceLogEntry]; } catch { return []; } })
            .filter((e) => (!filter.repository || e.repository === filter.repository) && (!filter.quest || e.quest === filter.quest) && (!filter.kind || e.kind === filter.kind));
    }
}

let machineLog: ResourceLog | undefined;

/** Activation: the machine's log in `file`; undefined switches it off (a test's own log, or none). */
export function configureResourceLog(file: string | undefined): void {
    machineLog = file ? new ResourceLog(file) : undefined;
}

/** The machine's log; undefined before activation configured it. */
export function resourceLog(): ResourceLog | undefined {
    return machineLog;
}

/** Write an entry to the machine's log (time and machine filled in when missing); nothing without a log. */
export function logResource(entry: Omit<ResourceLogEntry, 'at'> & { at?: string }): void {
    machineLog?.log({ at: new Date().toISOString(), ...entry });
}
