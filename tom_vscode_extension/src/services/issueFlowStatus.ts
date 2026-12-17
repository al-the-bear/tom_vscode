/**
 * The data of the Status Page's *Issue flow* section (utils/issueFlowSection.ts), kept between renders: reading the
 * quests' incoming repositories lists the workspace's projects (buildkit), and finding the unowned repositories reads
 * every unclaimed repository's open reports on GitHub — neither runs on every refresh of the page. The first render
 * starts the read in the background and refreshes the page when it is done; *Read again* and *Find unowned
 * repositories* run on the user's click.
 */

import type { IssueFlowSectionData } from '../utils/issueFlowSection';
import { intakeState, issueReportsLoader, unownedState, type IssueViewsPorts } from './issueViews';

let snapshot: IssueFlowSectionData | undefined;
let running: Promise<void> | undefined;

/** The section's data as it is now; the first call starts the read (`onReady` hears when it is done). */
export function issueFlowSnapshot(ports: IssueViewsPorts, onReady?: () => void): IssueFlowSectionData {
    if (!snapshot && !running) { void readIssueFlow(ports).then(() => onReady?.()); }
    return snapshot ?? { reading: true };
}

/** Read the quests' incoming repositories again (the unowned list found before is kept). */
export function readIssueFlow(ports: IssueViewsPorts): Promise<void> {
    running ??= (async () => {
        try {
            const s = await intakeState(ports);
            snapshot = {
                intake: s.intake,
                ...(s.testRepository ? { testRepository: s.testRepository } : {}),
                ...(s.testsClone ? { testsClone: s.testsClone } : {}),
                ...(s.settingsFile ? { settingsFile: s.settingsFile } : {}),
                ...(snapshot?.unowned ? { unowned: snapshot.unowned, unreadable: snapshot.unreadable } : {}),
                at: new Date().toISOString(),
            };
        } catch (e) {
            snapshot = { ...(snapshot ?? {}), reading: false, error: e instanceof Error ? e.message : String(e) };
        } finally {
            running = undefined;
        }
    })();
    return running;
}

/** Find the repositories with open reports no quest takes in (reads GitHub). */
export async function findUnownedRepositories(ports: IssueViewsPorts): Promise<void> {
    const r = await unownedState(ports, issueReportsLoader(ports));
    snapshot = { ...(snapshot ?? {}), reading: false, unowned: r.unowned, unreadable: r.greyed.map((g) => g.key) };
}

/** Forget the data (tests). */
export function resetIssueFlowStatus(): void {
    snapshot = undefined;
    running = undefined;
}
