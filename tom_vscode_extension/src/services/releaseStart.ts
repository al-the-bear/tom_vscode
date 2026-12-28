/**
 * The release start (release_cycles 10_rcy12): what tomAi_startRelease and the command `tomAi.startRelease` do, in
 * this order and all or nothing — a failing step undoes the steps before it:
 *
 *   1. **The folder** — `tomspecs :spec-release-create` from the base release's folder; a planned release's folder that
 *      holds only its `PRM` is completed (the planned `PRM` kept over the new one), not refused.
 *   2. **The release todo** — `group_kind: release`, `release`, `product`, the title `<product name> <version> (<kind>)`.
 *   3. **The lane** `rel-<product>-<x>_<y>_<z>` (the release start's own flag; its work type locked for the release),
 *      and the release's agent group `<product>@<version>`, supervised by the lane as `release_master` (part of the
 *      start, confirmed with it: never asked per group; taken down when the release ends or is withdrawn).
 *   4. **The process** — `tom_specs` on the release todo in that lane, at its first position, with `release-version`
 *      (the version `x.y.z`, never the reference `<product>@<version>`),
 *      `release-folder`, `release-kind`, `release-line` and `process-subject`; the `PRM`'s status set `inWork` and its
 *      actual start dated. Nothing is queued.
 *   5. **The lease** `named://release/<product>@<line>` (an emergency claims none).
 *   6. **The change set** — the planned change-set group (`changeSet`, default the one planned for that version) handed
 *      to the release (`materialiseChangeSet`).
 *   7. **The selection** — a start from a view selects the new release for the window.
 *
 * Without `version` the next version is proposed from the product's last released one ({@link proposeVersion});
 * without `base`, the newest released release of the line. An agent's call is an ask you confirm before anything is
 * written: outside the `planning` lane always, in it for an emergency or a major. The refusals are checked before the
 * first write ({@link startRelease}).
 *
 * vscode-free: everything goes through {@link ReleaseStartPorts}. Tested in `tools/__tests__/release-tools.test.ts`.
 */

import { compareVersions } from '../utils/productFolder';
import { releaseRunName } from '../utils/processRuns';

export const START_KINDS = ['initial', 'emergency', 'patch', 'minor', 'major'] as const;
export type StartKind = typeof START_KINDS[number];

/** The lane whose process may start a release without asking (the planning process). */
export const PLANNING_LANE = 'planning';

/** A release of the product as the start reads it. */
export interface StartRelease {
    version: string;
    /** The `PRM`'s status: planned, inWork, released, withdrawn. */
    status: string;
    kind?: string;
    line?: string;
    base?: string;
    /** The folder holds its `PRM` and nothing else (a planned release). */
    onlyPrm: boolean;
}

export interface StartProduct {
    quest: string;
    product: string;
    name: string;
    /** The product folder (absolute); undefined when the record names none. */
    folder?: string;
}

export type StartRefusal = { ok: false; code: string; error: string; [k: string]: unknown };
type Step<T = unknown> = ({ ok: true } & T) | StartRefusal;

export interface ReleaseStartPorts {
    /** The product `ref` (`<product>@<quest>` or an id of the window's quest). */
    product(ref: string): Step<{ product: StartProduct }>;
    /** Whether `abs` exists on this machine. */
    exists(abs: string): boolean;
    /** The product's releases (its release folders read). */
    releases(p: StartProduct): StartRelease[];
    /** The release todo of `release` in `quest`, when there is one. */
    releaseTodoOf(quest: string, release: string): string | undefined;
    laneExists(quest: string, run: string): boolean;
    /** Who holds the lease of `product`'s `line`, when it is held. */
    leaseHolder(product: string, line: string): Promise<{ quest: string; lane?: string } | undefined>;
    /** The change-set group to hand over: `id`, else the one planned for `release`; `started` when its release runs already. */
    changeSet(quest: string, release: string, id?: string): { id: string; release: string; started: boolean } | undefined;
    /** Ask you; answers whether you confirmed. */
    ask(question: string): Promise<boolean>;
    createFolder(p: StartProduct, input: { version: string; kind: string; line: string; base?: string }): Promise<Step>;
    /** Keep a planned folder's `PRM` aside and empty the folder; answers how to put it back over the new `PRM`. */
    holdPlannedPrm(p: StartProduct, version: string): { restore(): void; abandon(): void };
    removeFolder(p: StartProduct, version: string): void;
    createReleaseTodo(release: string, title: string): Step<{ id: string }>;
    deleteReleaseTodo(quest: string, id: string): void;
    createLane(quest: string, run: string): Promise<Step>;
    deleteLane(quest: string, run: string): void;
    /** The release's agent group, supervised by the lane (tools/agent-collab-tools.ts setUpReleaseGroup). */
    setUpAgentGroup?(release: string, quest: string, lane: string): void;
    /** Take the release's agent groups down (the start undone). */
    takeDownAgentGroups?(release: string): void;
    startProcess(quest: string, todoId: string, run: string, variables: Record<string, string>): Step;
    /** The `PRM`'s release part: status `inWork`, actual start today. */
    markInWork(p: StartProduct, version: string): Promise<Step>;
    claimLease(product: string, version: string, kind: string, owner: { quest: string; releaseTodoId: string; lane: string }): Promise<Step<{ resource?: string }>>;
    releaseLease(product: string, line: string, owner: { quest: string; releaseTodoId: string; lane: string }): Promise<void>;
    /** Make `groupId` the change set of `release` (a set planned for another version). */
    retargetChangeSet(quest: string, groupId: string, release: string): void;
    materialise(release: string): Promise<Step<{ items: number }>>;
    select(productRef: string, release: string): Promise<void>;
}

export interface StartReleaseInput {
    product: string;
    kind?: string;
    version?: string;
    line?: string;
    base?: string;
    changeSet?: string;
    /** A start from a view (the user's, its window selects the release). */
    fromView?: boolean;
}

export interface StartCaller {
    actor: 'user' | 'agent';
    /** The lane the calling queue item runs in. */
    run?: string;
}

export type StartReleaseResult =
    | { ok: true; release: string; quest: string; folder: string; releaseTodo: string; lane: string; line: string; kind: string; base?: string; lease?: string; changeSet?: { group: string; items: number }; selected: boolean }
    | StartRefusal;

const VERSION = /^(\d+)\.(\d+)\.(\d+)$/;
const fail = (code: string, error: string, extra: Record<string, unknown> = {}): StartRefusal => ({ ok: false, code, error, ...extra });
/** `<major>.x` of a version. */
export const lineOf = (version: string): string => `${VERSION.exec(version)?.[1] ?? '?'}.x`;

/**
 * The version a start of `kind` proposes from the product's released versions: the initial development `1.0.0`; a
 * patch `+0.0.1`, a minor `+0.1.0`, a major `+1.0.0` of the newest released; an emergency a patch on the production
 * line (the newest released release's line). Undefined when nothing is released (and the kind is not initial).
 */
export function proposeVersion(kind: string, released: readonly string[]): string | undefined {
    if (kind === 'initial') { return '1.0.0'; }
    const last = [...released].filter((v) => VERSION.test(v)).sort(compareVersions).at(-1);
    if (!last) { return undefined; }
    const [x, y, z] = VERSION.exec(last)!.slice(1).map(Number);
    switch (kind) {
        case 'patch': case 'emergency': return `${x}.${y}.${z + 1}`;
        case 'minor': return `${x}.${y + 1}.0`;
        case 'major': return `${x + 1}.0.0`;
        default: return undefined;
    }
}

/** The base a start proposes: the newest released release of `line`, else the newest released one below `version`. */
export function proposeBase(releases: readonly StartRelease[], version: string, line: string): string | undefined {
    const released = releases.filter((r) => r.status === 'released' && compareVersions(r.version, version) < 0).sort((a, b) => compareVersions(a.version, b.version));
    return (released.filter((r) => (r.line ?? lineOf(r.version)) === line).at(-1) ?? released.at(-1))?.version;
}

/** Start a release (see the module comment). */
export async function startRelease(ports: ReleaseStartPorts, input: StartReleaseInput, caller: StartCaller): Promise<StartReleaseResult> {
    const found = ports.product(String(input.product ?? '').trim());
    if (!found.ok) { return found; }
    const p = found.product;
    const releases = ports.releases(p);
    const given = input.version?.trim();
    const planned = given ? releases.find((r) => r.version === given) : undefined;
    const kind = input.kind?.trim() || planned?.kind || '';
    if (!(START_KINDS as readonly string[]).includes(kind)) {
        return fail('usageError', `A release start needs its kind: ${START_KINDS.join(', ')}${kind ? ` ("${kind}" is none)` : ''}.`);
    }
    const version = given || proposeVersion(kind, releases.filter((r) => r.status === 'released').map((r) => r.version));
    if (!version) { return fail('nothingReleased', `${p.product} has no released release: a ${kind} is proposed from the last released one; give \`version\` and \`base\`, or start the initial development.`); }
    if (!VERSION.test(version)) { return fail('usageError', `"${version}" is no version (x.y.z).`); }
    const release = `${p.product}@${version}`;
    const line = input.line?.trim() || planned?.line || (kind === 'emergency'
        ? (releases.filter((r) => r.status === 'released').sort((a, b) => compareVersions(a.version, b.version)).at(-1)?.line ?? lineOf(version))
        : lineOf(version));
    const base = kind === 'initial' ? undefined : (input.base?.trim() || planned?.base || proposeBase(releases, version, line));

    // The refusals, before anything is written.
    if (!p.folder) { return fail('productWithoutFolder', `Product ${p.product} of quest ${p.quest} has no folder: set it first (tomAi_updateProduct).`); }
    if (!ports.exists(p.folder)) { return fail('repositoryNotCloned', `The folder of ${p.product} (${p.folder}) is not on this machine: clone its repository first.`); }
    const todo = ports.releaseTodoOf(p.quest, release);
    if (todo) { return fail('releaseTodoExists', `${release} has a release todo already (${p.quest}/${todo}): it is started.`, { releaseTodo: todo }); }
    const existing = releases.find((r) => r.version === version);
    if (existing && !existing.onlyPrm) { return fail('releaseExists', `${release} has a folder with documents already: it is started.`); }
    if (existing && existing.status !== 'planned') { return fail('releaseExists', `${release} is ${existing.status}: only a planned release is started.`); }
    const lane = releaseRunName(p.product, version);
    if (ports.laneExists(p.quest, lane)) { return fail('laneExists', `The lane ${lane} exists already in quest ${p.quest}.`, { lane }); }
    if (kind !== 'initial') {
        if (!base) { return fail('noBase', `${release} needs a released base release on line ${line}: give \`base\`.`); }
        const b = releases.find((r) => r.version === base);
        if (!b) { return fail('unknownRelease', `${p.product} has no release ${base} to start from.`); }
        if (b.status !== 'released') { return fail('baseNotReleased', `The base ${p.product}@${base} is ${b.status}: a release starts from a released one.`); }
    }
    if (kind !== 'emergency') {
        const holder = await ports.leaseHolder(p.product, lineOf(version));
        if (holder) { return fail('held', `The release lease named://release/${p.product}@${lineOf(version)} is held (${holder.quest}${holder.lane ? `, lane ${holder.lane}` : ''}): one release of a line in work at a time.`, { holder }); }
    }
    const cs = ports.changeSet(p.quest, release, input.changeSet?.trim() || undefined);
    if (input.changeSet?.trim() && !cs) { return fail('unknownChangeSet', `Quest ${p.quest} has no change-set group ${input.changeSet}.`); }
    if (cs?.started) { return fail('changeSetStarted', `The change-set group ${cs.id} belongs to ${cs.release}, which is started already.`); }

    // The ask: an agent's start outside the planning lane, and an agent's emergency or major anywhere.
    const agent = caller.actor === 'agent';
    if (agent && (caller.run !== PLANNING_LANE || kind === 'emergency' || kind === 'major')) {
        const yes = await ports.ask(`Start the ${kind} release ${release}${base ? ` from ${p.product}@${base}` : ''} on line ${line}? It creates its folder, its release todo, the lane ${lane} (the supervisor of the agent group ${release}), starts tom_specs on it${kind === 'emergency' ? '' : ' and claims the line\'s release lease'}.`);
        if (!yes) { return fail('declined', `Not started: you declined the start of ${release}.`); }
    }

    const undo: Array<() => void | Promise<void>> = [];
    const rollback = async (refusal: StartRefusal): Promise<StartRefusal> => {
        for (const u of undo.reverse()) { try { await u(); } catch { /* best effort: the rest is undone all the same */ } }
        return { ...refusal, undone: true };
    };

    // 1. The folder (a planned one completed).
    const held = existing?.onlyPrm ? ports.holdPlannedPrm(p, version) : undefined;
    const created = await ports.createFolder(p, { version, kind, line, ...(base ? { base } : {}) });
    if (!created.ok) { held?.abandon(); return rollback(created); }
    held?.restore();
    // Undone in reverse: the new folder removed, then a planned folder put back with its PRM.
    if (held) { undo.push(() => held.abandon()); }
    undo.push(() => ports.removeFolder(p, version));
    // 2. The release todo.
    const rt = ports.createReleaseTodo(release, `${p.name || p.product} ${version} (${kind})`);
    if (!rt.ok) { return rollback(rt); }
    undo.push(() => ports.deleteReleaseTodo(p.quest, rt.id));
    // 3. The lane.
    const ln = await ports.createLane(p.quest, lane);
    if (!ln.ok) { return rollback(ln); }
    undo.push(() => ports.deleteLane(p.quest, lane));
    if (ports.setUpAgentGroup) {
        ports.setUpAgentGroup(release, p.quest, lane);
        undo.push(() => ports.takeDownAgentGroups?.(release));
    }
    // 4. The process, and the PRM in work.
    const folder = `${p.folder}/releases/${version}`;
    // eslint-disable-next-line @typescript-eslint/naming-convention -- the process's chat variable names
    const variables = { 'release-version': version, 'release-folder': folder, 'release-kind': kind, 'release-line': line, 'process-subject': `${p.product} ${version} (${kind})` };
    const pr = ports.startProcess(p.quest, rt.id, lane, variables);
    if (!pr.ok) { return rollback(pr); }
    const marked = await ports.markInWork(p, version);
    if (!marked.ok) { return rollback(marked); }
    // 5. The lease.
    const owner = { quest: p.quest, releaseTodoId: rt.id, lane };
    const lease = await ports.claimLease(p.product, version, kind, owner);
    if (!lease.ok) { return rollback(lease); }
    if (kind !== 'emergency') { undo.push(() => ports.releaseLease(p.product, lineOf(version), owner)); }
    // 6. The change set.
    let changeSet: { group: string; items: number } | undefined;
    if (cs) {
        if (cs.release !== release) { ports.retargetChangeSet(p.quest, cs.id, release); }
        const m = await ports.materialise(release);
        if (!m.ok) { return rollback(m); }
        changeSet = { group: cs.id, items: m.items };
    }
    // 7. The selection.
    if (input.fromView) { await ports.select(`${p.product}@${p.quest}`, release); }
    return {
        ok: true, release, quest: p.quest, folder, releaseTodo: rt.id, lane, line, kind, ...(base ? { base } : {}),
        ...(lease.resource ? { lease: lease.resource } : {}), ...(changeSet ? { changeSet } : {}), selected: input.fromView === true,
    };
}
