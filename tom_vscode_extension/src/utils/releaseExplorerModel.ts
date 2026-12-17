/**
 * The RELEASE EXPLORER page's model (release_cycles 10_rcy4): one release of the release view
 * (utils/releaseView.ts) laid out in the page's sections — header with the path as a step bar, change set with each
 * item's trace strip and level mark, dependencies per provider, synchronization points, the release todos board
 * (quests × phases), defects, take-ins and replays owed, change reports, the line strip placeholder.
 *
 * A release whose `PRM` cannot be read has the header only (the error light, the findings); a release not on this
 * machine has the sections built from the todo files and the run state, and names the missing repository.
 *
 * Pure: the handler (handlers/releaseExplorer-handler.ts) gathers the input, media/releaseExplorer/ draws it.
 */

import { releasePhaseNumber } from './releaseWatch';
import type { ProductView, ReleaseCheckResult, ReleaseLight, ReleaseModel } from './releaseView';
import { RELEASE_LIGHT_ICON } from './releasesTreeModel';

export interface ExplorerInput {
    release: ReleaseModel;
    product: ProductView;
    /** The tom_specs process's phases and steps (the step bar); undefined when unknown. */
    phases?: Array<{ id: string; steps: string[] }>;
    /** A gate's report (`<phase>/<step>` → file), when one is written. */
    gateReports?: Record<string, string>;
    /** The round change reports of the release folder, and its release change report(s). */
    roundReports: Array<{ round: string; file: string }>;
    releaseReports: string[];
    /** The queue items of the release held at a phase hold (Proceed anyway). */
    holds: Array<{ id: string; text: string }>;
    /** The quest of this window: buttons of another quest need its window. */
    windowQuest: string;
}

export type TraceMark = 'yes' | 'no' | 'notAvailable' | 'notApplicable' | 'unknown';
export const TRACE_COLUMNS = ['specified', 'codeSpecs', 'test', 'implemented', 'verified'] as const;

export interface ExplorerPage {
    ref: string;
    quest: string;
    /** The release's quest is not this window's: buttons offer to open its window first. */
    otherQuest: boolean;
    header: {
        product: string;
        productName: string;
        version: string;
        kind?: string;
        line?: string;
        base?: string;
        status: string;
        light: ReleaseLight;
        lightLabel: string;
        reasons: string[];
        atRiskReasons: string[];
        marks: string[];
        error?: { message: string; findings: Array<{ code: string; path?: string; message: string }> };
        notOnThisMachine?: string;
        steps: Array<{ phase: string; step: string; state: 'passed' | 'current' | 'pending'; gate: boolean; report?: string }>;
        position?: string;
        buttons: { openRun: boolean; openPrm: boolean; openFolder: boolean };
    };
    /** Absent when the PRM is not read (an error, not on this machine). */
    changeSet?: Array<{ id: string; title: string; category: string; source: string; status: string; trace: Record<(typeof TRACE_COLUMNS)[number], TraceMark>; traceAt?: string; level: string[] }>;
    dependencies?: {
        providers: Array<{ id: string; name: string; kind: string; changes: Array<{ id: string; title: string; form: string; status: string; state: string; byContract: string; byImplementation: string; providerRelease: string; available: string; due: string; atRisk: boolean }> }>;
        findings: Array<{ check: string; at: string; findings: unknown[] }>;
    };
    syncPoints?: Array<{ id: string; partnerProduct: string; partnerRelease: string; state: string; sections: Array<{ section: string; verdict: string }>; checkedAt?: string }>;
    board: { phases: Array<{ id: string; title: string; releasePhase?: string; status: string }>; quests: string[]; cells: Array<{ phase: string; quest: string; members: Array<{ ref: string; title: string; status: string; otherQuest: boolean }> }>; holds: Array<{ id: string; text: string }> };
    defects?: Array<{ item: string; title: string; rootCause: string; clarifications: string[]; escapeNote: string; red: string; green: string }>;
    owed?: Array<{ id: string; from: string; date: string; takeIn: boolean }>;
    reports: { rounds: Array<{ round: string; file: string }>; release: string[] };
    line: string;
}

const s = (v: unknown): string => (typeof v === 'string' ? v : v === null || v === undefined ? '' : String(v));

/** The trace strip of an item from a `results/trace.<item>.json` (`:spec-trace --item`'s answer). */
function traceOf(results: ReleaseCheckResult[], item: string): { trace: Record<(typeof TRACE_COLUMNS)[number], TraceMark>; at?: string } {
    const empty = Object.fromEntries(TRACE_COLUMNS.map((c) => [c, 'unknown'])) as Record<(typeof TRACE_COLUMNS)[number], TraceMark>;
    const r = results.find((x) => x.check === `trace.${item}`);
    if (!r) { return { trace: empty }; }
    // The strip: the best value per column over the item's sections (yes over no over notApplicable / notAvailable).
    const rank: Record<string, number> = { yes: 4, no: 3, notApplicable: 2, notAvailable: 1 };
    const trace = { ...empty };
    const visit = (o: unknown): void => {
        if (Array.isArray(o)) { o.forEach(visit); return; }
        if (!o || typeof o !== 'object') { return; }
        const rec = o as Record<string, unknown>;
        for (const c of TRACE_COLUMNS) {
            const v = rec[c];
            const mark = typeof v === 'boolean' ? (v ? 'yes' : 'no') : typeof v === 'string' && v in rank ? v : undefined;
            if (mark && (trace[c] === 'unknown' || rank[mark] > rank[trace[c]])) { trace[c] = mark as TraceMark; }
        }
        Object.values(rec).forEach(visit);
    };
    visit(r.result);
    return { trace, at: r.at };
}

/** The `ci*` level findings (the double check) naming `item`, over every check result. */
function levelOf(results: ReleaseCheckResult[], item: string): string[] {
    const out = new Set<string>();
    const visit = (o: unknown): void => {
        if (Array.isArray(o)) { o.forEach(visit); return; }
        if (!o || typeof o !== 'object') { return; }
        const rec = o as Record<string, unknown>;
        const code = s(rec.code);
        if (/^ci[A-Z]/.test(code) && [rec.item, rec.changeItem, rec.id].some((v) => s(v) === item || s(v).endsWith(`#${item}`))) { out.add(code); }
        Object.values(rec).forEach(visit);
    };
    for (const r of results) { visit(r.result); }
    return [...out];
}

/** The step bar: every step of the path, passed / current / pending, the gates marked and linked. */
function stepsOf(input: ExplorerInput): ExplorerPage['header']['steps'] {
    const p = input.release.releaseTodo?.process;
    const phases = input.phases ?? [];
    if (!p || !phases.length) { return []; }
    const out: ExplorerPage['header']['steps'] = [];
    let before = true;
    for (const ph of phases) {
        for (const step of ph.steps) {
            const here = ph.id === p.phase && step === p.step;
            const key = `${ph.id}/${step}`;
            const gate = /gate/i.test(step);
            const state = p.completed ? 'passed' : here ? 'current' : before ? 'passed' : 'pending';
            if (here) { before = false; }
            out.push({ phase: ph.id, step, state, gate, ...(input.gateReports?.[key] ? { report: input.gateReports[key] } : {}) });
        }
    }
    // A gate the history passed counts as passed whatever the order (a back move).
    for (const g of p.gatesPassed) {
        const step = out.find((x) => `${x.phase}/${x.step}` === g);
        if (step && step.state === 'pending') { step.state = 'passed'; }
    }
    return out;
}

/** The page of `input.release`. */
export function buildExplorerPage(input: ExplorerInput): ExplorerPage {
    const r = input.release;
    const prm = r.prm;
    const rel = prm?.release ?? {};
    const p = r.releaseTodo?.process;
    const notHere = r.marks.includes('notOnThisMachine');
    const header: ExplorerPage['header'] = {
        product: r.product, productName: input.product.name, version: r.version,
        ...(s(rel.kind) ? { kind: s(rel.kind) } : {}), ...(s(rel.line) ? { line: s(rel.line) } : {}), ...(s(rel.base) ? { base: s(rel.base) } : {}),
        status: r.prmStatus ?? r.status, light: r.light, lightLabel: RELEASE_LIGHT_ICON[r.light].label, reasons: r.reasons, atRiskReasons: r.atRiskReasons,
        marks: r.marks,
        ...(r.prmError ? { error: r.prmError } : {}),
        ...(notHere ? { notOnThisMachine: input.product.repository ?? 'its repository' } : {}),
        steps: stepsOf(input),
        ...(p ? { position: p.completed ? 'completed' : `${p.phase} › ${p.step}` } : {}),
        buttons: { openRun: !!r.releaseTodo, openPrm: !!prm && !!r.folder, openFolder: !!r.folder },
    };
    // The board: the release phase todos as columns, the quests of their members as rows.
    const quests = [...new Set(r.phaseTodos.flatMap((ph) => ph.members.map((m) => m.quest)))].sort((a, b) => (a === r.quest ? -1 : b === r.quest ? 1 : a.localeCompare(b)));
    const board: ExplorerPage['board'] = {
        phases: r.phaseTodos.map((ph) => ({ id: ph.id, title: ph.title, ...(ph.releasePhase ? { releasePhase: ph.releasePhase } : {}), status: ph.status })),
        quests,
        cells: r.phaseTodos.flatMap((ph) => quests.map((q) => ({
            phase: ph.id, quest: q, members: ph.members.filter((m) => m.quest === q).map((m) => ({ ref: m.ref, title: m.title, status: m.status, otherQuest: m.otherQuest })),
        }))).filter((c) => c.members.length > 0),
        holds: input.holds,
    };
    const page: ExplorerPage = {
        ref: r.ref, quest: r.quest, otherQuest: r.quest !== input.windowQuest, header, board,
        reports: { rounds: input.roundReports, release: input.releaseReports }, line: s(rel.line) || '—',
    };
    if (!prm) { return page; }

    page.changeSet = prm.changeItems.map((i) => {
        const t = traceOf(r.results, s(i.id));
        return {
            id: s(i.id), title: s(i.title), category: s(i.category), source: s(i.source) || 'own', status: s(i.status),
            trace: t.trace, ...(t.at ? { traceAt: t.at } : {}), level: levelOf(r.results, s(i.id)),
        };
    });
    const risky = new Set(r.atRiskReasons.map((x) => /^dependency (\S+):/.exec(x)?.[1]).filter((x): x is string => !!x));
    const providers = prm.providers.map((pv) => ({ id: s(pv.id), name: s(pv.name) || s(pv.id), kind: s(pv.kind) }));
    const changes = prm.dependencyChanges.map((d) => ({
        provider: s(d.provider),
        change: {
            id: s(d.id), title: s(d.title), form: s(d.form), status: s(d.status), state: s(d.state),
            byContract: s((d.neededBy as Record<string, unknown> | undefined)?.byContract ?? d.byContract), byImplementation: s((d.neededBy as Record<string, unknown> | undefined)?.byImplementation ?? d.byImplementation),
            providerRelease: s(d.providerRelease), available: s(d.plannedAvailability), due: s(d.due), atRisk: risky.has(s(d.id)),
        },
    }));
    const known = new Set(providers.map((x) => x.id));
    for (const c of changes) { if (!known.has(c.provider)) { known.add(c.provider); providers.push({ id: c.provider, name: c.provider || '(no provider)', kind: '' }); } }
    page.dependencies = {
        providers: providers.map((pv) => ({ ...pv, changes: changes.filter((c) => c.provider === pv.id).map((c) => c.change) })).filter((pv) => pv.changes.length || prm.providers.length),
        findings: r.results.filter((x) => /^dep/i.test(x.check)).map((x) => ({ check: x.check, at: x.at, findings: ((x.result as { findings?: unknown[] } | undefined)?.findings) ?? [] })),
    };
    page.syncPoints = prm.syncPoints.map((sp) => {
        const sections = ((sp.sharedSections as unknown[] | undefined) ?? []).map(String);
        const result = r.results.find((x) => x.check === `sync-check.${s(sp.partnerProduct)}`);
        const verdicts = ((result?.result as { sections?: Array<{ section?: unknown; verdict?: unknown }> } | undefined)?.sections ?? []);
        return {
            id: s(sp.id), partnerProduct: s(sp.partnerProduct), partnerRelease: s(sp.partnerRelease), state: s(sp.state) || 'open',
            sections: sections.map((sec) => ({ section: sec, verdict: s(verdicts.find((v) => s(v.section) === sec)?.verdict) || '—' })),
            ...(result ? { checkedAt: result.at } : {}),
        };
    });
    page.defects = prm.defects.map((d) => {
        const side = (which: string): string => {
            const run = d.evidence.filter((e) => s(e.side) === which).pop();
            return run ? `${s(run.result) || '?'}${run.commit ? ` @ ${s(run.commit).slice(0, 8)}` : ''}${run.date ? ` (${s(run.date)})` : ''}` : '—';
        };
        return { item: d.item, title: s(d.title), rootCause: s(d.rootCause), clarifications: d.clarifications, escapeNote: s(d.escapeNote), red: side('base'), green: side('release') };
    });
    const phaseNo = p ? releasePhaseNumber(p.phase) : 0;
    page.owed = prm.owedReplays.map((o) => ({ id: s(o.id), from: `${r.product}@${s(o.version)}`, date: s(o.date), takeIn: phaseNo <= 3 }));
    return page;
}
