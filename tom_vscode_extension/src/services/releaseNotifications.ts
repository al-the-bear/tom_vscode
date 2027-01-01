/**
 * The release events of the notification log (release_cycles 10_rcy10): the drafts the places that raise the
 * underlying events emit (services/notificationLog.ts `emitNotifications`), each carrying its release
 * (`<product>@<version>`), shown in USER NOTIFICATIONS with the release named and its RELEASE EXPLORER one click away.
 *
 * - `releaseDependencyGate` — the release watch's *dependency deadline at risk* (a dependency change not agreed):
 *   the question for the user, open until an ask of the release's run is answered after it (utils/userNotifications.ts);
 * - `releaseProviderChanged` — a provider changed a todo the dependency update filed (its status, a flow status, a
 *   member added to its group; utils/todoEvents.ts `releaseFollowEvents` kind `dependency-changed`);
 * - `releaseFlowChanged` — a flow status changed on a todo a release follows (kind `flow-status`);
 * - `releaseTakeInOwed` — another line's release was tagged and this release must take it in, or owes its replay
 *   (services/releaseEvents.ts `raiseReleaseTagged`);
 * - `releaseRequestReceived` — a request waiting in INCOMING REQUESTS (`tomAi_proposeChangeItem`, flow `proposed`);
 * - `releaseDone` — a release run reached its end (its release todo no longer active: the release watch's reconcile);
 * - `releaseDependencySynced` — a dependency update the extension ran by itself (relevt3, services/dependencyAutoSync.ts):
 *   what it applied, and whether the release master got it.
 *
 * An ask or a process decision of a release run (`rel-<product>-<x>_<y>_<z>`) gets the release too
 * ({@link withRunRelease}, applied to every emitted event). vscode-free and pure.
 */

import type { NotificationDraft } from './notificationLog';
import type { NotificationType } from '../utils/notificationEvents';
import { parseReleaseRunName } from '../utils/processRuns';

/** The release a run is the lane of (`rel-tom_uam-1_2_0` → `tom_uam@1.2.0`); undefined for any other run. */
export function releaseOfRunName(run: string | undefined): string | undefined {
    const r = run ? parseReleaseRunName(run) : undefined;
    return r ? `${r.product}@${r.version}` : undefined;
}

/** The types an ask, gate or review waiting in a release run arrives as. */
const RUN_RELEASE_TYPES = new Set<NotificationType>(['askOpened', 'decisionWaiting']);

/** `draft` with the release of its run, when it is an ask or decision of a release run and names none yet. */
export function withRunRelease<T extends { type: NotificationType; release?: string }>(draft: T, run: string): T {
    if (draft.release || !RUN_RELEASE_TYPES.has(draft.type)) { return draft; }
    const release = releaseOfRunName(run);
    return release ? { ...draft, release } : draft;
}

/** A release event: its type, release, title and details. */
function releaseDraft(type: NotificationType, release: string, title: string, o: { details?: string[]; kind?: string; key?: string; run?: string; releaseQuest?: string; todo?: NotificationDraft['todo'] } = {}): NotificationDraft {
    return {
        type, release,
        ...(o.releaseQuest ? { releaseQuest: o.releaseQuest } : {}),
        ...(o.run ? { run: o.run } : {}),
        ...(o.todo ? { todo: o.todo } : {}),
        user: { title, ...(o.kind ? { kind: o.kind } : {}), ...(o.key ? { key: o.key } : {}), ...(o.details?.length ? { details: o.details } : {}) },
    };
}

/** The question about a dependency not agreed (the release watch's `deadline-at-risk`), in the release's run. */
export function dependencyGateDraft(release: string, quest: string, lane: string, key: string, text: string, entries?: readonly string[]): NotificationDraft {
    // One list per release and phase: the draft names its entries; a key of one entry stays as it was.
    const subject = entries?.length ? `the dependency change${entries.length === 1 ? '' : 's'} ${entries.join(', ')} ${entries.length === 1 ? 'is' : 'are'} at risk` : `the dependency change ${key} is not agreed`;
    return releaseDraft('releaseDependencyGate', release, `${release}: ${subject} — your decision`, {
        kind: 'dependency', key: `${release}#${key}`, run: lane, releaseQuest: quest, details: [text.replace(/\*\*/g, '')],
    });
}

/** The routed release events of one todo write (`releaseFollowEvents`), once per event and release. */
export function followEventDrafts(quest: string, todo: { id: string; title?: string }, events: ReadonlyArray<{ kind: string; trigger: string }>, targets: ReadonlyArray<{ release?: string; quest: string }>): NotificationDraft[] {
    const out: NotificationDraft[] = [];
    const seen = new Set<string>();
    for (const e of events) {
        for (const t of targets) {
            if (!t.release || seen.has(`${e.kind}|${t.release}`)) { continue; }
            seen.add(`${e.kind}|${t.release}`);
            const provider = e.kind === 'dependency-changed';
            out.push(releaseDraft(provider ? 'releaseProviderChanged' : 'releaseFlowChanged', t.release,
                provider ? `${t.release}: the provider changed ${quest}/${todo.id} (${e.trigger})` : `${t.release}: ${quest}/${todo.id} — ${e.trigger}`, {
                    kind: e.kind, releaseQuest: t.quest,
                    todo: { id: todo.id, quest, ...(todo.title ? { title: todo.title } : {}), fields: [] },
                    details: [`Todo: ${quest}/${todo.id}${todo.title ? ` — ${todo.title}` : ''}`, `Change: ${e.trigger}`],
                }));
        }
    }
    return out;
}

/** The releases a tagged release reaches (`raiseReleaseTagged`'s outcomes): a take-in offered, or a replay owed. */
export function takeInOwedDrafts(tagged: string, outcomes: ReadonlyArray<{ release: string; action: 'takeIn' | 'owe'; error?: string }>): NotificationDraft[] {
    return outcomes.map((o) => releaseDraft('releaseTakeInOwed', o.release, o.action === 'takeIn'
        ? `${o.release}: ${tagged} was released on another line — take it in`
        : `${o.release}: owes a replay of ${tagged}${o.error ? ' (not recorded)' : ''}`, {
        kind: o.action, details: [`Tagged: ${tagged}`, ...(o.error ? [`Recording the owed replay failed: ${o.error}`] : [])],
    }));
}

/** A request waiting in INCOMING REQUESTS (a candidate `proposed`); the release it names is the requesting one. */
export function requestReceivedDraft(r: { product: string; quest: string; candidate: string; flow: string }, input: { title?: string; todo?: string; neededBy?: { release?: string } }, fromQuest: string): NotificationDraft | undefined {
    if (r.flow !== 'proposed') { return undefined; }
    const release = input.neededBy?.release?.trim();
    const what = input.title?.trim() || input.todo || r.candidate;
    const draft = releaseDraft('releaseRequestReceived', release ?? '', `${r.product}: request ${r.candidate} waits in INCOMING REQUESTS — ${what}`, {
        kind: 'request', details: [`From: quest ${fromQuest}${release ? `, for ${release}` : ''}`, `Candidate: ${r.quest}/${r.candidate}`],
    });
    if (!release) { delete draft.release; }
    return draft;
}

/** A release run at its end. */
/** A dependency update the extension ran by itself (relevt3): one line naming what changed, in the release's run. */
export function dependencySyncedDraft(release: string, quest: string, run: string, line: string): NotificationDraft {
    return releaseDraft('releaseDependencySynced', release, line, { kind: 'dependency-sync', run, releaseQuest: quest });
}

export function releaseDoneDraft(release: string, quest: string): NotificationDraft {
    return releaseDraft('releaseDone', release, `${release}: the release run reached its end`, { kind: 'done', releaseQuest: quest });
}
