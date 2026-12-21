/**
 * The RELEASE LINES page's data (release_cycles 10_rcy9): one product's releases on their lines, from the release view
 * (utils/releaseView.ts `buildReleaseView`), the Blueprint's stage plan and the product's last consolidation. It
 * answers the page (handlers/releaseLines-handler.ts) and the RELEASE EXPLORER's line strip (`lineStripOf`).
 *
 * - **Lanes:** the product's lines (a release's `PRM` line, else `<major>.x`): the production line (the newest
 *   released release's; without one, the lowest release's), the next major's line (the lowest line of a higher major),
 *   then every other line a `PRM` names.
 * - **Points:** a released release at its release date (`actualRelease`, else `plannedRelease`) with its tag; a release
 *   in work as a bar from its start (`actualStart`, else `plannedStart`) to now; a planned one hollow at its planned
 *   date. A point without a date is placed after the dated ones of its lane.
 * - **Arrows:** every take-in and replay the `PRM`s record (`takenIn`, `replays`) and every replay owed (`owedReplays`),
 *   from the giving release to the receiving one.
 * - **Stages:** the Blueprint's stages (`STAGE-*` with their `includedFeatures`), each placed on the release that
 *   delivered it — the consolidation's `deliveredBy`, else the first released `PRM` whose delivery record lists it —
 *   else on the first release whose change items plan it; the features the Blueprint defers come at the end.
 *
 * `readStagePlan` reads the Blueprint of the product's newest release folder with the vendored TypeScript runtime;
 * `readConsolidation` the result `:spec-consolidate` writes beside its report (`consolidation/major-<n>.md.yaml`).
 * Pure but for those two readers (vscode-free). Tested in `__tests__/releaseLines.test.ts`.
 */

import * as fs from 'fs';
import * as path from 'path';
import { parse as parseYaml } from 'yaml';
import { SpecDocument, specItemIdOf } from 'tom_som_typescript_runtime';

import type { ProductView, ReleaseLight, ReleaseModel, ReleaseViewAnswer, ReleaseViewSpec } from './releaseView';
import { compareVersions } from './productFolder';

export type LaneKind = 'production' | 'nextMajor' | 'other';
export type LinesArrowKind = 'takeIn' | 'replay' | 'owed';
export type StageState = 'delivered' | 'planned' | 'unplanned';

export interface LinesPoint {
    ref: string;
    version: string;
    line: string;
    status: ReleaseModel['status'];
    kind?: string;
    light: ReleaseLight;
    /** A released release's date, a planned one's date. */
    date?: string;
    /** A release in work: its start (the bar runs to `now`). */
    start?: string;
    tag?: string;
    base?: string;
}

export interface LinesLane {
    line: string;
    kind: LaneKind;
    points: LinesPoint[];
}

export interface LinesArrow {
    id: string;
    kind: LinesArrowKind;
    /** The giving release. */
    from: string;
    /** The receiving release. */
    to: string;
    /** The entry's id in the receiving release's `PRM`. */
    entry: string;
    date?: string;
}

export interface LinesStage {
    id: string;
    name: string;
    features: string[];
    state: StageState;
    /** The release it stands on: the delivering one, else the first planning it. */
    on?: string;
    deliveredBy?: string;
    /** Where the delivery is read from. */
    deliveredFrom?: 'consolidation' | 'deliveryRecord';
    /** The releases whose change items plan it. */
    plannedIn: string[];
}

/** The Blueprint's stage plan as `readStagePlan` reads it. */
export interface StagePlan {
    /** The Blueprint read (absolute). */
    blueprint: string;
    /** The release whose folder holds it. */
    release: string;
    stages: Array<{ id: string; name: string; features: string[] }>;
    deferredFeatures: Array<{ id: string; name: string }>;
}

/** The last consolidation result as `readConsolidation` reads it. */
export interface ConsolidationRead {
    file: string;
    /** When it was written (the file's time, ISO). */
    at: string;
    major: number | null;
    stages: Array<{ id: string; deliveredBy: string | null; planned: boolean }>;
}

export interface ReleaseLinesExtras {
    stagePlan?: StagePlan;
    consolidation?: ConsolidationRead;
    /** Now (ISO); default the clock. */
    now?: string;
}

export interface ReleaseLines {
    /** `<product>@<quest>`. */
    ref: string;
    product: string;
    quest: string;
    name: string;
    /** Today, `YYYY-MM-DD`: where the bars of releases in work end. */
    now: string;
    lanes: LinesLane[];
    arrows: LinesArrow[];
    stages: LinesStage[];
    deferredFeatures: Array<{ id: string; name: string }>;
    /** The Blueprint the stages come from; absent when none was read. */
    stagePlan?: { blueprint: string; release: string };
    /** The consolidation the delivered stages come from; absent when the product keeps none. */
    consolidation?: { file: string; at: string; major: number | null };
    /** The first and last date on the page. */
    range: { from: string; to: string };
}

const str = (v: unknown): string => (typeof v === 'string' ? v : v === null || v === undefined ? '' : String(v));
const day = (v: unknown): string => str(v).slice(0, 10);
const majorOf = (version: string): number => Number(version.split('.')[0]) || 0;
const lineMajor = (line: string): number => Number(/^(\d+)/.exec(line)?.[1] ?? 0);

/** A release's line: its `PRM`'s, else `<major>.x`. */
export function lineOf(r: ReleaseModel): string {
    return str(r.prm?.release.line) || `${majorOf(r.version)}.x`;
}

function pointOf(r: ReleaseModel, line: string): LinesPoint {
    const rel = r.prm?.release ?? {};
    const out: LinesPoint = { ref: r.ref, version: r.version, line, status: r.status, light: r.light };
    if (str(rel.kind)) { out.kind = str(rel.kind); }
    if (str(rel.base)) { out.base = str(rel.base); }
    if (str(rel.tag)) { out.tag = str(rel.tag); }
    const date = r.status === 'released' ? day(rel.actualRelease) || day(rel.plannedRelease)
        : r.status === 'planned' ? day(rel.plannedRelease) || day(rel.plannedStart) : '';
    if (date) { out.date = date; }
    if (r.status === 'inWork') {
        const start = day(rel.actualStart) || day(rel.plannedStart);
        if (start) { out.start = start; }
    }
    return out;
}

/** The lanes of `releases`, production line first (see the module comment). */
function lanesOf(releases: ReleaseModel[]): LinesLane[] {
    const byLine = new Map<string, ReleaseModel[]>();
    for (const r of releases) {
        const line = lineOf(r);
        byLine.set(line, [...(byLine.get(line) ?? []), r]);
    }
    const released = releases.filter((r) => r.status === 'released').sort((a, b) => compareVersions(a.version, b.version));
    const lowest = [...releases].sort((a, b) => compareVersions(a.version, b.version))[0];
    const production = released.length ? lineOf(released[released.length - 1]) : lowest ? lineOf(lowest) : undefined;
    const lines = [...byLine.keys()].sort((a, b) => lineMajor(a) - lineMajor(b) || a.localeCompare(b));
    const next = production === undefined ? undefined : lines.find((l) => lineMajor(l) > lineMajor(production));
    const rank = (l: string): number => (l === production ? 0 : l === next ? 1 : 2);
    return lines.sort((a, b) => rank(a) - rank(b)).map((line) => ({
        line,
        kind: line === production ? 'production' : line === next ? 'nextMajor' : 'other',
        points: byLine.get(line)!.sort((a, b) => compareVersions(a.version, b.version)).map((r) => pointOf(r, line)),
    }));
}

function arrowsOf(product: string, releases: ReleaseModel[]): LinesArrow[] {
    const out: LinesArrow[] = [];
    const add = (r: ReleaseModel, kind: LinesArrowKind, entries: Array<Record<string, unknown>>): void => {
        for (const e of entries) {
            const id = str(e.id);
            const version = str(e.version);
            if (!version) { continue; }
            const date = day(e.date);
            out.push({ id: `${r.ref}#${kind}:${id}`, kind, from: `${product}@${version}`, to: r.ref, entry: id, ...(date ? { date } : {}) });
        }
    };
    for (const r of [...releases].sort((a, b) => compareVersions(a.version, b.version))) {
        if (!r.prm) { continue; }
        add(r, 'takeIn', r.prm.takenIn);
        add(r, 'replay', r.prm.replays);
        add(r, 'owed', r.prm.owedReplays);
    }
    return out;
}

const listOf = (v: unknown): string[] => (Array.isArray(v) ? v.map(str) : str(v).split(/[\s,]+/)).map((x) => x.trim()).filter(Boolean);

function stagesOf(product: string, releases: ReleaseModel[], plan: StagePlan | undefined, consolidation: ConsolidationRead | undefined): LinesStage[] {
    if (!plan) { return []; }
    const byVersion = [...releases].sort((a, b) => compareVersions(a.version, b.version));
    const consolidated = new Map((consolidation?.stages ?? []).map((s) => [s.id, s]));
    return plan.stages.map((s) => {
        const plannedIn = byVersion.filter((r) => (r.prm?.changeItems ?? []).some((i) => listOf(i.stages).includes(s.id))).map((r) => r.ref);
        const fromConsolidation = consolidated.get(s.id)?.deliveredBy;
        const fromRecord = byVersion.find((r) => r.status === 'released' && listOf(r.prm?.deliveryRecord.stagesDelivered).includes(s.id));
        const deliveredBy = fromConsolidation ? `${product}@${fromConsolidation}` : fromRecord?.ref;
        const on = deliveredBy ?? plannedIn[0];
        return {
            id: s.id, name: s.name, features: s.features, plannedIn,
            state: deliveredBy ? 'delivered' : plannedIn.length ? 'planned' : 'unplanned',
            ...(on ? { on } : {}),
            ...(deliveredBy ? { deliveredBy, deliveredFrom: fromConsolidation ? 'consolidation' : 'deliveryRecord' } : {}),
        } as LinesStage;
    });
}

/** The release lines of `product` (`<product>@<quest>`) in `view`; undefined when the view does not hold it. */
export function buildReleaseLines(view: ReleaseViewAnswer, product: string, extras: ReleaseLinesExtras = {}): ReleaseLines | undefined {
    const p: ProductView | undefined = view.products.find((x) => x.ref === product);
    if (!p) { return undefined; }
    const releases = [...p.inWork, ...p.planned, ...p.released];
    const now = day(extras.now ?? new Date().toISOString());
    const lanes = lanesOf(releases);
    const dates = lanes.flatMap((l) => l.points.flatMap((pt) => [pt.date, pt.start].filter((d): d is string => !!d)));
    if (releases.some((r) => r.status === 'inWork')) { dates.push(now); }
    dates.sort();
    return {
        ref: p.ref, product: p.product, quest: p.quest, name: p.name || p.product, now,
        lanes,
        arrows: arrowsOf(p.product, releases),
        stages: stagesOf(p.product, releases, extras.stagePlan, extras.consolidation),
        deferredFeatures: extras.stagePlan?.deferredFeatures ?? [],
        ...(extras.stagePlan ? { stagePlan: { blueprint: extras.stagePlan.blueprint, release: extras.stagePlan.release } } : {}),
        ...(extras.consolidation ? { consolidation: { file: extras.consolidation.file, at: extras.consolidation.at, major: extras.consolidation.major } } : {}),
        range: { from: dates[0] ?? now, to: dates[dates.length - 1] ?? now },
    };
}

// ---------------------------------------------------------------------------
// The RELEASE EXPLORER's line strip
// ---------------------------------------------------------------------------

export interface LineStrip {
    /** The product, `<product>@<quest>` (the link to its RELEASE LINES page). */
    product: string;
    release: string;
    line: string;
    /** The release's lane, reduced to the release and its neighbours on it. */
    points: LinesPoint[];
    /** The arrows the release gives or receives, with the releases at their other ends. */
    arrows: LinesArrow[];
    others: LinesPoint[];
    now: string;
}

/** The release `ref`'s line in `lines`, reduced to its neighbours (see LineStrip); undefined when it is not there. */
export function lineStripOf(lines: ReleaseLines, ref: string): LineStrip | undefined {
    const lane = lines.lanes.find((l) => l.points.some((p) => p.ref === ref));
    if (!lane) { return undefined; }
    const at = lane.points.findIndex((p) => p.ref === ref);
    const points = lane.points.slice(Math.max(0, at - 1), at + 2);
    const arrows = lines.arrows.filter((a) => a.from === ref || a.to === ref);
    const shown = new Set(points.map((p) => p.ref));
    const all = lines.lanes.flatMap((l) => l.points);
    const others = arrows.map((a) => (a.from === ref ? a.to : a.from)).filter((r, i, list) => !shown.has(r) && list.indexOf(r) === i)
        .map((r) => all.find((p) => p.ref === r)).filter((p): p is LinesPoint => !!p);
    return { product: lines.ref, release: ref, line: lane.line, points, arrows, others, now: lines.now };
}

// ---------------------------------------------------------------------------
// Reading the Blueprint and the consolidation
// ---------------------------------------------------------------------------

/** The Blueprint (`SBP` root) in `<folder>/documents/`, when there is one. */
function blueprintIn(folder: string): string | undefined {
    const docs = path.join(folder, 'documents');
    let names: string[] = [];
    try { names = fs.readdirSync(docs).filter((n) => n.endsWith('.tomspecs.yaml')).sort(); } catch { return undefined; }
    const named = names.find((n) => n.endsWith('.sbp.tomspecs.yaml'));
    if (named) { return path.join(docs, named); }
    for (const n of names) {
        try { if (/^\s+SBP\s/m.test(fs.readFileSync(path.join(docs, n), 'utf8').slice(0, 2000))) { return path.join(docs, n); } } catch { /* unreadable: the next */ }
    }
    return undefined;
}

/** The forms at or below `item` (its own content form and its sections' forms). */
const formsUnder = (doc: SpecDocument, item: string): string[] => [...doc.formPaths].filter((f) => f === item || f.startsWith(`${item}/`));

/**
 * The stage plan of the Blueprint in the newest release folder of `product` that holds one; undefined when none
 * does or it does not read.
 */
export function readStagePlan(spec: ReleaseViewSpec, product: ProductView): StagePlan | undefined {
    const folders = [...product.inWork, ...product.planned, ...product.released].filter((r) => r.folder)
        .sort((a, b) => compareVersions(b.version, a.version));
    for (const r of folders) {
        const file = blueprintIn(r.folder!);
        if (!file) { continue; }
        let doc: SpecDocument;
        try { doc = SpecDocument.fromYaml(fs.readFileSync(file, 'utf8'), spec.metaTree('SBP')); } catch { return undefined; }
        return { blueprint: file, release: r.ref, ...stagePlanOf(doc) };
    }
    return undefined;
}

/** The stages and deferred features of a Blueprint document. */
export function stagePlanOf(doc: SpecDocument): Pick<StagePlan, 'stages' | 'deferredFeatures'> {
    const stages: StagePlan['stages'] = [];
    const deferredFeatures: StagePlan['deferredFeatures'] = [];
    const field = (item: string, name: string): string => formsUnder(doc, item).map((f) => str(doc.formField(f, name)).trim()).find(Boolean) ?? '';
    for (const list of [...doc.listPaths].sort()) {
        for (const item of doc.listItems(list)) {
            const id = specItemIdOf(doc, item);
            if (!id) { continue; }
            const name = str(doc.headline(item)).trim() || field(item, 'stageCodename') || id;
            if (id.startsWith('STAGE-')) {
                stages.push({ id, name, features: listOf(field(item, 'includedFeatures')) });
            } else if (id.startsWith('FPE-') && field(item, 'prioritizationStatus') === 'Deferred') {
                deferredFeatures.push({ id, name });
            }
        }
    }
    return { stages, deferredFeatures };
}

/** The newest consolidation result in `<productFolder>/consolidation/` (`major-<n>.md.yaml`); undefined when none reads. */
export function readConsolidation(productFolder: string): ConsolidationRead | undefined {
    const dir = path.join(productFolder, 'consolidation');
    let files: Array<{ file: string; mtime: number }> = [];
    try {
        files = fs.readdirSync(dir).filter((n) => /^major-\d+\.md\.yaml$/.test(n))
            .map((n) => ({ file: path.join(dir, n), mtime: fs.statSync(path.join(dir, n)).mtimeMs }))
            .sort((a, b) => b.mtime - a.mtime);
    } catch { return undefined; }
    for (const f of files) {
        try {
            const raw = parseYaml(fs.readFileSync(f.file, 'utf8')) as Record<string, unknown> | null;
            if (!raw || typeof raw !== 'object') { continue; }
            const stages = Array.isArray(raw.stages) ? raw.stages as Array<Record<string, unknown>> : [];
            return {
                file: f.file, at: new Date(f.mtime).toISOString(), major: typeof raw.major === 'number' ? raw.major : null,
                stages: stages.map((s) => ({ id: str(s.id), deliveredBy: str(s.deliveredBy) || null, planned: s.planned !== false })),
            };
        } catch { /* unreadable: the next older */ }
    }
    return undefined;
}
