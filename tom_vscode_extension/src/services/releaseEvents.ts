/**
 * The release-tagged event (release_cycles 08a_rcy6): a write through the extension's document store that sets a
 * `PRM`'s release status to `released` (R4 of a release, E4 of an emergency; services/som-document-store.ts
 * `setPrmWriteHook`) raises {@link raiseReleaseTagged}: every other release of the product in work on another line
 * whose base is older than the tagged version
 *
 * - **up to the end of its Phase 3** gets an event item for its release master, routed as every release event is
 *   (utils/releaseEventRouting.ts: its release run, else the quest master, else the quest's inbox when its window is
 *   closed), offering the take-in: the release master suggests the subprocess `tom_specs_take_in` at the next step
 *   boundary, and you start it or not;
 * - **past Phase 3** gets the owed replay recorded in its `PRM` (`tomAi_replay` with `owe`) and its release master is
 *   told; R4 of that release starts the owed replays.
 *
 * A version that release already took in, replayed or owes raises nothing for it; two tags in a row raise two events.
 * vscode-free: everything goes through {@link ReleaseEventPorts}. Tested in `__tests__/releaseEvents.test.ts`.
 */

/** A release of the product as the event needs it. */
export interface ProductRelease {
    /** `<product>@<version>`. */
    release: string;
    version: string;
    status: string;
    line?: string;
    base?: string;
    /** The quest whose record holds the product. */
    quest: string;
    /** The versions it took in, replayed or owes a replay of. */
    handled: string[];
}

export interface ReleaseEventPorts {
    releases(product: string): ProductRelease[];
    /** The phase id the release's release todo is at. */
    phaseOf(quest: string, release: string): string | undefined;
    /** An event item for the release master of `release` (routed); answers where it went. */
    notify(quest: string, release: string, text: string, data: Record<string, unknown>): Promise<string>;
    /** Record in `onto` (in work) that it owes a replay of `items`. */
    owe(items: string, onto: string): Promise<{ ok: boolean; error?: string }>;
}

export interface TaggedOutcome {
    release: string;
    action: 'takeIn' | 'owe';
    delivered?: string;
    error?: string;
}

/** The phase number of a tom_specs phase id: `phase3-2` → 3; the release and emergency phases after Phase 7; the short path 2; none 0. */
export function phaseNumber(phaseId: string | undefined): number {
    if (!phaseId) { return 0; }
    const m = /^phase(\d+)/.exec(phaseId);
    if (m) { return Number(m[1]); }
    if (phaseId === 'phases') { return 2; }
    return 9;
}

/** Semantic order of `x.y.z` versions (a pre-release part ignored). */
export function compareVersions(a: string, b: string): number {
    const pa = a.split(/[.+-]/).slice(0, 3).map(Number);
    const pb = b.split(/[.+-]/).slice(0, 3).map(Number);
    for (let i = 0; i < 3; i++) { if ((pa[i] || 0) !== (pb[i] || 0)) { return (pa[i] || 0) - (pb[i] || 0); } }
    return 0;
}

const lineOf = (r: Pick<ProductRelease, 'line' | 'version'>): string => r.line ?? `${r.version.split('.')[0]}.x`;

/** Whether a write set the release status to `released` (it was not before). */
export function releasedByWrite(before: string | undefined, after: string | undefined): boolean {
    return after === 'released' && before !== 'released';
}

/** The release-tagged event of `<product>@<version>` (see the module comment). */
export async function raiseReleaseTagged(ports: ReleaseEventPorts, product: string, version: string): Promise<TaggedOutcome[]> {
    const releases = ports.releases(product);
    const tagged = releases.find((r) => r.version === version);
    if (!tagged) { return []; }
    const taggedRef = `${product}@${version}`;
    const out: TaggedOutcome[] = [];
    for (const r of releases) {
        if (r.version === version || r.status !== 'inWork' || lineOf(r) === lineOf(tagged)) { continue; }
        if (!r.base || compareVersions(r.base, version) >= 0) { continue; }
        if (r.handled.includes(version)) { continue; }
        const phaseId = ports.phaseOf(r.quest, r.release);
        if (phaseNumber(phaseId) <= 3) {
            const text = `${taggedRef} was released on line ${lineOf(tagged)}. ${r.release} (line ${lineOf(r)}, ${phaseId ?? 'not started'}) can take it in: suggest the subprocess tom_specs_take_in (tomAi_suggestSubprocess) at the next step boundary; the user starts it or not. The take-in itself is tomAi_takeIn {release: "${r.release}", from: "${taggedRef}"}.`;
            const delivered = await ports.notify(r.quest, r.release, text, { kind: 'releaseTagged', offer: 'takeIn', tagged: taggedRef, release: r.release });
            out.push({ release: r.release, action: 'takeIn', delivered });
        } else {
            const owed = await ports.owe(taggedRef, r.release);
            const text = owed.ok
                ? `${taggedRef} was released on line ${lineOf(tagged)}. ${r.release} is past Phase 3 (${phaseId}): it owes a replay of ${taggedRef}, recorded in its PRM; R4 starts the replay (tomAi_replay).`
                : `${taggedRef} was released on line ${lineOf(tagged)}. ${r.release} is past Phase 3 (${phaseId}), and recording the owed replay failed (${owed.error}): record it with tomAi_replay {items: "${taggedRef}", onto: "${r.release}", owe: true}.`;
            const delivered = await ports.notify(r.quest, r.release, text, { kind: 'releaseTagged', offer: 'replayOwed', tagged: taggedRef, release: r.release, owed: owed.ok });
            out.push({ release: r.release, action: 'owe', delivered, ...(owed.ok ? {} : { error: owed.error }) });
        }
    }
    return out;
}
