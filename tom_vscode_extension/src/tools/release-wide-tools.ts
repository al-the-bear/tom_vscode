/* eslint-disable @typescript-eslint/no-require-imports -- the live deps load the window's modules on use */
/**
 * The tools of the release-wide commands (release_cycles 10_rcy1): each wraps one bundled `tomspecs` command with
 * `--json`, on the release resolver of tools/spec-release-tools.ts.
 *
 *   - tomAi_checkSyncPoints  — `:spec-sync-check` per partner, the candidate plan filed, `:spec-sync-agree`, the decide flow
 *   - tomAi_consolidate      — `:spec-consolidate` over a major's release folders
 *   - tomAi_majorBaseline    — `:spec-major-baseline`: the history reset, the clarification worklist and its check
 *   - tomAi_specTrace        — `:spec-trace` of a change item or a section
 *   - tomAi_releaseNotes     — `:spec-release-notes`, written to a scratch folder and opened
 *   - tomAi_releaseView      — `:spec-release-view`, written to a scratch folder and opened
 *   - tomAi_defectCheck      — `:spec-derivation-check` / `:spec-suite-check` / `:spec-regression`
 *   - tomAi_defectRedGreen   — `:spec-red-green` of a category F item
 *   - tomAi_migrateSpecRoot  — `:spec-root-migrate --version 1.0.0 --progress` (services/specRootMigration.ts): two-hour limit, progress, undo
 *
 * **Common rules.** A release is `<product>@<version>`, a product its id or `<product>@<quest>`; the folders follow by
 * convention and an agent never passes a path. A product folder whose repository is not cloned here is refused
 * (`repositoryNotCloned`), and so is a missing binary (`binaryMissing`, with dartBinariesHelp). Each check writes its
 * last result into the release folder (`results/<check>.json`, `--result`). The writing commands stage their writes
 * (`--stage-folder`, a scratch folder removed afterwards). A tool that needs the release's process reads its release
 * todo (`group_kind: release`) and the todo's `tom_specs` entry — never a run state file.
 *
 * **Rights.** Inside a process step (a queue item running a todo's process, or a release lane) a writing call writes;
 * elsewhere it is an ask you confirm (`declined`).
 */

import * as fs from 'fs';
import * as path from 'path';
import { stringify as stringifyYaml } from 'yaml';

import type { SharedToolDefinition } from './shared-tool-registry';
import {
    ReleaseInputError, answerOf, liveReleaseDeps, parseReleaseRef, readReleaseFacts, refuseClosed, releaseCurrentStepFolder, releasePrmOf,
    resolveRelease, resolveReleaseProduct, runJson, thrownFailure, workspacePaths, IMPACT_FILES, RELEASE_EXTRACTS,
    type ResolvedRelease, type SpecReleaseDeps,
} from './spec-release-tools';
import { FIRST_LOOK, json, toWorkspacePath } from './spec-tool-common';
import { withScratch } from './spec-staging';
import { addRequestText, type CandidatePorts } from '../services/releaseCandidates';
import { migrateSpecRoot, type RootMigrationPorts } from '../services/specRootMigration';
import { compareVersions, RELEASES_FOLDER } from '../utils/productFolder';
import { readQuestProducts, resolveProductRef } from '../utils/questProducts';
import { releasePhaseNumber } from '../utils/releaseWatch';

// ---------------------------------------------------------------------------
// Dependencies
// ---------------------------------------------------------------------------

/** A partner product of the release's synchronization points (its `PRM`'s `SYNPOI` entries). */
export interface SyncPartner {
    product: string;
    /** The partner's release the points name; null when none. */
    release: string | null;
    /** The points with the shared sections each covers. */
    points: Array<{ id: string; sections: string[] }>;
}

/** The release todo of a release: its id and its tom_specs phase. */
export interface ReleaseTodoInfo {
    id: string;
    phase?: string;
}

export interface ReleaseWideDeps extends SpecReleaseDeps {
    /** Every quest (for products of other quests). */
    quests(): string[];
    /** The repository holding `abs` and whether it is cloned here; undefined when none is known. */
    repositoryOf?(abs: string): { path: string; cloned: boolean } | undefined;
    /** The release's synchronization partners, from its `PRM`. */
    syncPartners(r: ResolvedRelease): SyncPartner[];
    /** The candidates write path (the sync plan's candidates). */
    candidates?: CandidatePorts;
    /** The release todo of `release` in `quest`. */
    releaseTodo?(quest: string, release: string): ReleaseTodoInfo | undefined;
    /** The folders of buildkit projects (absolute), by id. */
    projectFolders?(ids: string[]): Promise<string[]>;
    /** The git repository (top folder) of `abs`. */
    gitTop?(abs: string): string | undefined;
    /** The scratch root (`ztmp/`). */
    scratchRoot(): string;
    openMd?(abs: string): Promise<void>;
    /** Ask in the MD Browser; answers the button's id, null without an answer. */
    askMd?(abs: string, buttons: Array<{ id: string; label: string }>, title: string): Promise<string | null>;
    /** Whether the call runs inside a process step. */
    inProcessStep?(): boolean;
    confirmWrite?(summary: string): Promise<boolean>;
    now?(): Date;
    /** The migration's ports (tomAi_migrateSpecRoot). */
    migration?(): RootMigrationPorts | undefined;
}

/** Where each check's last result goes in the release folder. */
export const RELEASE_RESULTS = 'results';
const resultFile = (r: ResolvedRelease, name: string): string => path.join(r.folder, RELEASE_RESULTS, `${name}.json`);

const FRAGMENT_TYPE = 'application/vnd.tom.tomspecs.fragment+yaml';

/** A product's folder must be on this machine: its repository cloned. */
function refuseNotCloned(deps: ReleaseWideDeps, specRoot: string, label: string): void {
    if (fs.existsSync(specRoot)) { return; }
    const repo = deps.repositoryOf?.(specRoot);
    if (repo && !repo.cloned) {
        throw new ReleaseInputError('repositoryNotCloned', `The repository ${repo.path} holding ${label} is not cloned on this machine: clone it first (tom_clone).`, { repository: repo.path });
    }
}

/** `resolveRelease`, with the product folder's repository checked first. */
function releaseHere(deps: ReleaseWideDeps, ref: string): ResolvedRelease {
    const parsed = parseReleaseRef(String(ref ?? ''));
    if (parsed) {
        const product = resolveReleaseProduct(deps.release, parsed.product);
        refuseNotCloned(deps, product.specRoot, `${product.product}'s folder`);
    }
    return resolveRelease(deps, String(ref ?? ''));
}

/** A product as its id or `<product>@<quest>`, with its folder on this machine. */
function productHere(deps: ReleaseWideDeps, ref: string): { quest: string; product: string; specRoot: string; releasesDir: string; projects: string[] } {
    const r = resolveProductRef(String(ref ?? '').trim(), { questsRoot: deps.release.questsRoot, windowQuest: deps.release.windowQuest, root: deps.release.root });
    if (!r.ok) { throw new ReleaseInputError(r.code, r.error); }
    if (!r.absoluteFolder) { throw new ReleaseInputError('productWithoutFolder', `Product ${r.product} of quest ${r.quest} has no folder: set it first (tomAi_updateProduct).`); }
    refuseNotCloned(deps, r.absoluteFolder, `${r.product}'s folder`);
    return { quest: r.quest, product: r.product, specRoot: r.absoluteFolder, releasesDir: path.join(r.absoluteFolder, RELEASES_FOLDER), projects: r.projects };
}

/** The release folders of a product with their release part, by version. */
function releasesOf(deps: ReleaseWideDeps, product: string, releasesDir: string): Array<{ version: string; folder: string; status: string | null; tag: string | null }> {
    let names: string[] = [];
    try { names = fs.readdirSync(releasesDir).filter((n) => /^\d+\.\d+\.\d+$/.test(n)); } catch { return []; }
    return names.sort(compareVersions).flatMap((version) => {
        const folder = path.join(releasesDir, version);
        const prm = releasePrmOf(folder, product);
        if (!prm) { return []; }
        try {
            const f = readReleaseFacts(deps, prm);
            return [{ version, folder, status: f.status, tag: f.tag }];
        } catch { return []; }
    });
}

const majorOf = (version: string): number => Number(version.split('.')[0]);

/** A writing call: in a process step it writes, elsewhere it asks. */
async function asked(deps: ReleaseWideDeps, summary: string): Promise<string | undefined> {
    if (deps.inProcessStep?.() || !deps.confirmWrite) { return undefined; }
    return (await deps.confirmWrite(summary)) ? undefined : json({ ok: false, code: 'declined', error: `Not written: you declined (${summary}).` });
}

/** The scratch folder `<quest>_<yymmdd>_<release todo id>_<what>` under `ztmp/`, created. */
export function releaseScratch(deps: ReleaseWideDeps, r: ResolvedRelease, what: string): string {
    const now = deps.now?.() ?? new Date();
    const yymmdd = `${String(now.getFullYear()).slice(2)}${String(now.getMonth() + 1).padStart(2, '0')}${String(now.getDate()).padStart(2, '0')}`;
    const todo = deps.releaseTodo?.(r.quest, `${r.product}@${r.version}`)?.id ?? `${r.product}-${r.version}`;
    const dir = path.join(deps.scratchRoot(), `${r.quest}_${yymmdd}_${todo}_${what}`);
    fs.mkdirSync(dir, { recursive: true });
    return dir;
}

const named = (r: ResolvedRelease): string => `${r.product}@${r.version}`;

/** The run's answer as an object (the tools combine several runs). */
const parsed = (text: string): Record<string, unknown> => JSON.parse(text) as Record<string, unknown>;

// ---------------------------------------------------------------------------
// tomAi_checkSyncPoints
// ---------------------------------------------------------------------------

export interface CheckSyncPointsInput {
    release: string;
    partner?: string;
    point?: string;
    fileCandidates?: boolean;
    agree?: boolean;
    decide?: boolean;
}

/**
 * The partner's release folder on this machine, or why it is unavailable: the release the points name when its folder
 * is here, else the partner's release in work (the newest), else its newest released one.
 */
function partnerFolder(deps: ReleaseWideDeps, partner: SyncPartner): { folder: string; quest: string; release: string } | { unavailable: string } {
    const quests = deps.quests().filter((q) => readQuestProducts(deps.release.questsRoot, q).some((p) => p.id === partner.product && p.folder));
    if (!quests.length) { return { unavailable: `no quest record lists ${partner.product} with a folder` }; }
    const product = readQuestProducts(deps.release.questsRoot, quests[0]).find((p) => p.id === partner.product)!;
    const releasesDir = path.join(deps.release.root, product.folder!, RELEASES_FOLDER);
    if (!fs.existsSync(releasesDir)) {
        const repo = deps.repositoryOf?.(releasesDir);
        return { unavailable: repo && !repo.cloned ? `its repository ${repo.path} is not cloned on this machine` : `${partner.product} has no release folders here` };
    }
    const pointed = partner.release && fs.existsSync(path.join(releasesDir, partner.release)) ? partner.release : undefined;
    const all = releasesOf(deps, partner.product, releasesDir);
    const chosen = pointed ?? all.filter((x) => x.status === 'inWork').pop()?.version ?? all.filter((x) => x.status === 'released').pop()?.version;
    if (!chosen) { return { unavailable: `${partner.product} has no release in work or released here` }; }
    return { folder: path.join(releasesDir, chosen), quest: quests[0], release: chosen };
}

interface SyncSection { section: string; verdict: string; entries?: Array<{ path?: string; old?: unknown; new?: unknown; newValue?: unknown }>; ourChangeItems?: string[]; partnerChangeItems?: string[] }
interface PlanEntry { quest: string; product: string; title: string; body?: unknown; spec: string; section: string; verdict: string; source?: string[]; otherChange?: string[] }

const sectionsOf = (result: unknown): SyncSection[] => ((result as { sections?: SyncSection[] } | undefined)?.sections ?? []);
const planEntries = (plan: unknown): PlanEntry[] => (Array.isArray(plan) ? plan : ((plan as { create?: PlanEntry[] } | undefined)?.create ?? [])) as PlanEntry[];

/** The sync candidates filed already in both products' groups (`spec.interface`, `spec.section`). */
function filedSyncCandidates(ports: CandidatePorts, quests: string[]): Array<{ spec: string; section: string; product: string; quest: string; id: string }> {
    const r = ports.resolver();
    return quests.flatMap((quest) => r.liveEntries(quest).flatMap((t) => {
        const spec = t.entry.spec as { interface?: unknown; section?: unknown } | undefined;
        return typeof spec?.interface === 'string' && typeof spec.section === 'string' && typeof t.entry.product === 'string'
            ? [{ spec: spec.interface, section: spec.section, product: t.entry.product, quest, id: String(t.entry.id) }] : [];
    }));
}

/** File one plan entry through the candidates write path. */
function fileEntry(ports: CandidatePorts, e: PlanEntry, requester: { quest: string; release: string }): Record<string, unknown> {
    const text = [
        `The shared section ${e.section} (${e.spec}) is \`${e.verdict}\` in the synchronization check of ${requester.release}.`,
        e.source?.length ? `Its change items: ${e.source.join(', ')}.` : '',
        e.otherChange?.length ? `The other side's change items: ${e.otherChange.join(', ')}.` : '',
        'DONE WHEN: both products\' copies of the section agree and the synchronization point is agreed.',
    ].filter(Boolean).join('\n\n');
    const own = e.quest === requester.quest;
    const r = addRequestText(ports, {
        product: `${e.product}@${e.quest}`, title: e.title, text, category: 'A', reason: `synchronization: ${e.verdict}`,
        // eslint-disable-next-line @typescript-eslint/naming-convention -- the todo schema's key
        ...(e.body !== undefined ? { body: e.body, body_type: FRAGMENT_TYPE } : {}),
        ...(own ? {} : { requester: { quest: requester.quest, release: requester.release } }),
    } as Parameters<typeof addRequestText>[1]);
    if (!r.ok) { return { section: e.section, product: e.product, code: r.code, error: r.error }; }
    ports.update(r.quest, r.candidate, { spec: { form: 'candidate', provider: e.product, interface: e.spec, section: e.section, verdict: e.verdict } });
    return { section: e.section, product: e.product, candidate: r.record };
}

/** The side-by-side document of one section of a point that differs. */
function sideBySide(r: ResolvedRelease, partner: string, point: string, s: SyncSection, mergedFile: string): string {
    const cell = (v: unknown): string => (v === undefined || v === null ? '—' : String(typeof v === 'string' ? v : JSON.stringify(v)).replace(/\|/g, '\\|').replace(/\n/g, '<br>'));
    const rows = (s.entries ?? []).map((e) => `| \`${e.path ?? ''}\` | ${cell(e.old)} | ${cell(e.new ?? e.newValue)} |`);
    return [
        `# ${s.section}: ${named(r)} and ${partner}`, '',
        `The shared section **${s.section}** of the synchronization point **${point}** differs (\`${s.verdict}\`). Decide which text becomes the agreed version.`, '',
        `- **Ours** — ${named(r)}'s copy${s.ourChangeItems?.length ? ` (change items ${s.ourChangeItems.join(', ')})` : ''}.`,
        `- **Theirs** — ${partner}'s copy${s.partnerChangeItems?.length ? ` (change items ${s.partnerChangeItems.join(', ')})` : ''}.`,
        `- **Merged text** — the extract in \`${path.basename(mergedFile)}\` beside this document: edit it first, then click.`,
        '- **Wait** — decide later; nothing is written.', '',
        '| Place | Ours | Theirs |', '| --- | --- | --- |', ...(rows.length ? rows : ['| — | — | — |']), '',
    ].join('\n');
}

export async function checkSyncPointsImpl(deps: ReleaseWideDeps, input: CheckSyncPointsInput): Promise<string> {
    try {
        const r = releaseHere(deps, input.release);
        let partners = deps.syncPartners(r);
        if (input.partner?.trim()) {
            partners = partners.filter((p) => p.product === input.partner!.trim());
            if (!partners.length) { throw new ReleaseInputError('unknownPartner', `${named(r)}'s synchronization points name no partner ${input.partner}.`); }
        }
        if (input.point?.trim()) {
            partners = partners.filter((p) => p.points.some((x) => x.id === input.point!.trim()));
            if (!partners.length) { throw new ReleaseInputError('unknownPoint', `${named(r)} has no synchronization point ${input.point}.`); }
        }
        if (!partners.length) { return json({ ok: true, release: named(r), partners: [], note: 'The release document names no synchronization points.' }); }
        const writes = input.fileCandidates || input.agree || input.decide;
        if (writes) {
            if (input.decide && !input.point?.trim()) { throw new ReleaseInputError('usageError', 'The decide form takes one synchronization point: give `point`.'); }
            if (input.fileCandidates && !deps.candidates) { throw new ReleaseInputError('noCandidates', 'The candidates write path is not available here.'); }
            refuseClosed(r);
            const no = await asked(deps, `${[input.fileCandidates && 'file the candidates', input.agree && 'agree the passing points', input.decide && `decide ${input.point}`].filter(Boolean).join(', ')} of ${named(r)}`);
            if (no) { return no; }
        }
        const out: Array<Record<string, unknown>> = [];
        for (const partner of partners) {
            const where = partnerFolder(deps, partner);
            if ('unavailable' in where) { out.push({ partner: partner.product, verdict: 'partnerUnavailable', reason: where.unavailable }); continue; }
            out.push(await withScratch(deps, async (scratch) => {
                const agreed = path.join(r.folder, 'sync', partner.product);
                const plan = path.join(scratch, 'plan.json');
                const filed = path.join(scratch, 'filed.json');
                if (deps.candidates) {
                    fs.writeFileSync(filed, JSON.stringify(filedSyncCandidates(deps.candidates, [r.quest, where.quest]).map(({ spec, section, product }) => ({ spec, section, product }))));
                }
                fs.mkdirSync(path.join(r.folder, RELEASE_RESULTS), { recursive: true });
                const args = ['--release', r.folder, '--partner', where.folder, '--partner-product', partner.product, '--agreed', agreed,
                    '--result', resultFile(r, `sync-check.${partner.product}`), '--plan-out', plan, '--quest', r.quest, '--partner-quest', where.quest,
                    ...(fs.existsSync(filed) ? ['--filed', filed] : []), ...(input.point?.trim() ? ['--point', input.point.trim()] : [])];
                const run = await runJson(deps, 'sync-check', args, r.specRoot);
                const answer = parsed(answerOf(deps, run, { partner: partner.product, partnerRelease: where.release }));
                if (!answer.ok) { return answer; }
                const sections = sectionsOf(run.json);
                const extra: Record<string, unknown> = {};
                if (input.fileCandidates && fs.existsSync(plan)) {
                    const entries = planEntries(JSON.parse(fs.readFileSync(plan, 'utf8')));
                    extra.filed = entries.map((e) => fileEntry(deps.candidates!, e, { quest: e.quest === r.quest ? where.quest : r.quest, release: e.quest === r.quest ? `${partner.product}@${where.release}` : named(r) }));
                }
                const points = partner.points.filter((p) => !input.point?.trim() || p.id === input.point.trim());
                if (input.agree) {
                    extra.agreed = [];
                    for (const p of points) {
                        const of = sections.filter((s) => p.sections.includes(s.section));
                        if (!of.length || of.some((s) => s.verdict !== 'equal' && s.verdict !== 'notComparable')) {
                            (extra.agreed as unknown[]).push({ point: p.id, agreed: false, reason: of.length ? 'a section differs' : 'no section of it was checked' });
                            continue;
                        }
                        const a = await runJson(deps, 'sync-agree', ['--release', r.folder, '--partner', where.folder, '--partner-product', partner.product, '--point', p.id, '--stage-folder', path.join(scratch, `stage-${p.id}`)], r.specRoot);
                        (extra.agreed as unknown[]).push({ point: p.id, ...parsed(answerOf(deps, a, {})) });
                    }
                }
                if (input.decide) {
                    extra.decision = await decidePoint(deps, r, { ...partner, release: where.release }, where.folder, points[0], sections, scratch);
                }
                return { ...answer, ...extra };
            }, 'tom-sync-check-'));
        }
        return json({ ok: out.every((o) => o.ok !== false), release: named(r), partners: workspacePaths(deps, out) });
    } catch (e) {
        return thrownFailure(e);
    }
}

/** The decide form: per differing section a side-by-side document, the ask, then `:spec-sync-agree --decision`. */
async function decidePoint(deps: ReleaseWideDeps, r: ResolvedRelease, partner: SyncPartner, partnerFolderAbs: string, point: { id: string; sections: string[] } | undefined, sections: SyncSection[], scratch: string): Promise<Record<string, unknown>> {
    if (!point) { return { ok: false, code: 'unknownPoint', error: 'The point is not among the partner\'s.' }; }
    if (!deps.askMd) { return { ok: false, code: 'noAsk', error: 'The MD Browser ask is not available here.' }; }
    const differing = sections.filter((s) => point.sections.includes(s.section) && ['changedHere', 'changedThere', 'conflict'].includes(s.verdict));
    if (!differing.length) { return { ok: true, point: point.id, decided: false, note: 'No section of the point differs: agree it instead (`agree`).' }; }
    const stepFolder = releaseCurrentStepFolder(r.folder) ?? path.join(r.folder, 'sync', partner.product);
    fs.mkdirSync(stepFolder, { recursive: true });
    const decisions: Record<string, unknown> = {};
    const documents: string[] = [];
    for (const s of differing) {
        const merged = path.join(stepFolder, `${s.section}.merged.agreed.tomspecs.yaml`);
        const agreed = path.join(r.folder, 'sync', partner.product, `${s.section}.agreed.tomspecs.yaml`);
        if (!fs.existsSync(merged) && fs.existsSync(agreed)) { fs.copyFileSync(agreed, merged); }
        const doc = path.join(stepFolder, `sync-${partner.product}-${point.id}-${s.section}.md`);
        fs.writeFileSync(doc, sideBySide(r, `${partner.product}@${partner.release}`, point.id, s, merged));
        documents.push(doc);
        const button = await deps.askMd(doc, [{ id: 'ours', label: 'Ours' }, { id: 'theirs', label: 'Theirs' }, { id: 'merged', label: 'Merged text' }, { id: 'wait', label: 'Wait' }], `${s.section}: which text is agreed?`);
        if (button === 'ours' || button === 'theirs') { decisions[s.section] = button; continue; }
        if (button === 'merged') {
            if (!fs.existsSync(merged)) { return { ok: false, code: 'mergedMissing', error: `Merged text was chosen, but ${path.basename(merged)} does not exist beside the document.`, documents }; }
            decisions[s.section] = { merged };
            continue;
        }
        return { ok: true, point: point.id, decided: false, waiting: s.section, documents };
    }
    const decisionFile = path.join(scratch, 'decision.yaml');
    fs.writeFileSync(decisionFile, stringifyYaml({ sections: decisions, by: 'user', note: `Decided in the side-by-side documents of ${point.id}.` }));
    const run = await runJson(deps, 'sync-agree', ['--release', r.folder, '--partner', partnerFolderAbs, '--partner-product', partner.product, '--point', point.id, '--decision', decisionFile, '--stage-folder', path.join(scratch, 'stage-decide')], r.specRoot);
    const answer = parsed(answerOf(deps, run, { point: point.id, decisions, documents }));
    if (answer.ok && deps.candidates) {
        // Both candidates point at the version each side must now aim at.
        const aim = (run.json as { aim?: unknown } | undefined)?.aim ?? null;
        const ids = new Set(differing.map((s) => s.section));
        const touched: string[] = [];
        for (const c of filedSyncCandidates(deps.candidates, deps.quests())) {
            if (!ids.has(c.section) || (c.product !== r.product && c.product !== partner.product)) { continue; }
            const entry = deps.candidates.resolver().find(c.quest, c.id)?.entry;
            const notes = `${typeof entry?.notes === 'string' ? `${entry.notes}\n` : ''}[${new Date().toISOString().slice(0, 10)}] ${point.id} decided: ${JSON.stringify(decisions[c.section])}; aim ${JSON.stringify(aim)}.`;
            deps.candidates.update(c.quest, c.id, { notes, spec: { ...(entry?.spec as Record<string, unknown> | undefined), decision: decisions[c.section], aim } });
            touched.push(`${c.quest}/${c.id}`);
        }
        answer.candidatesUpdated = touched;
    }
    return answer;
}

// ---------------------------------------------------------------------------
// tomAi_consolidate
// ---------------------------------------------------------------------------

export interface ConsolidateInput { product: string; major?: number; open?: boolean }

export async function consolidateImpl(deps: ReleaseWideDeps, input: ConsolidateInput): Promise<string> {
    try {
        const p = productHere(deps, input.product);
        const all = releasesOf(deps, p.product, p.releasesDir);
        const released = all.filter((x) => x.status === 'released');
        const major = input.major ?? (released.length ? majorOf(released[released.length - 1].version) : undefined);
        if (major === undefined) { throw new ReleaseInputError('nothingReleased', `${p.product} has no released release: there is no major to consolidate.`); }
        const folders = released.filter((x) => majorOf(x.version) === major);
        if (!folders.length) { throw new ReleaseInputError('unknownMajor', `${p.product} has no released release of major ${major}.`); }
        const out = path.join(p.specRoot, 'consolidation', `major-${major}.md`);
        fs.mkdirSync(path.dirname(out), { recursive: true });
        const run = await runJson(deps, 'consolidate', [...folders.flatMap((x) => ['--releases', x.folder]), '--major', String(major), '--out', out], p.specRoot);
        const answer = answerOf(deps, run, { product: `${p.product}@${p.quest}`, major, report: toWorkspacePath(deps, out) });
        if (input.open && fs.existsSync(out)) { await deps.openMd?.(out); }
        return answer;
    } catch (e) {
        return thrownFailure(e);
    }
}

// ---------------------------------------------------------------------------
// tomAi_majorBaseline
// ---------------------------------------------------------------------------

export interface MajorBaselineInput { release: string; clarifications?: boolean; checkClarifications?: boolean; dryRun?: boolean }

const backlinksArgs = (r: ResolvedRelease): string[] => [
    ...(fs.existsSync(path.join(r.folder, IMPACT_FILES.backlinks)) ? ['--backlinks', path.join(r.folder, IMPACT_FILES.backlinks)] : []),
    ...(fs.existsSync(path.join(r.folder, IMPACT_FILES.testsMap)) ? ['--tests-map', path.join(r.folder, IMPACT_FILES.testsMap)] : []),
];

export async function majorBaselineImpl(deps: ReleaseWideDeps, input: MajorBaselineInput): Promise<string> {
    try {
        const r = releaseHere(deps, input.release);
        refuseClosed(r);
        if (input.clarifications && input.checkClarifications) { throw new ReleaseInputError('usageError', 'Give `clarifications` (the worklist) or `checkClarifications` (its check), not both.'); }
        if (input.clarifications || input.checkClarifications) {
            const step = releaseCurrentStepFolder(r.folder);
            if (!step) { throw new ReleaseInputError('noStepFolder', `${named(r)} has no step folder for the clarification worklist.`); }
            const worklist = path.join(step, 'clarifications.md');
            if (input.checkClarifications && !fs.existsSync(worklist)) { throw new ReleaseInputError('noWorklist', `${toWorkspacePath(deps, worklist)} does not exist: write the worklist first (\`clarifications: true\`).`); }
            const flag = input.clarifications ? '--clarifications' : '--check-clarifications';
            const run = await runJson(deps, 'major-baseline', ['--release', r.folder, flag, worklist, ...backlinksArgs(r)], r.specRoot);
            const answer = answerOf(deps, run, { release: named(r), worklist: toWorkspacePath(deps, worklist) });
            if (fs.existsSync(worklist)) { await deps.openMd?.(worklist); }
            return answer;
        }
        const major = majorOf(r.version);
        const previous = releasesOf(deps, r.product, r.releasesDir).filter((x) => x.status === 'released' && majorOf(x.version) === major - 1).pop();
        if (!previous) { throw new ReleaseInputError('noPreviousMajor', `${r.product} has no released release of major ${major - 1}: the baseline starts from one.`); }
        if (!input.dryRun) {
            const no = await asked(deps, `write the major baseline of ${named(r)}`);
            if (no) { return no; }
        }
        const consolidation = path.join(r.specRoot, 'consolidation', `major-${major - 1}.md`);
        return await withScratch(deps, async (stage) => {
            const args = ['--release', r.folder, '--previous', previous.folder, '--repo', r.specRoot,
                ...(fs.existsSync(consolidation) ? ['--consolidation', consolidation] : []), '--stage-folder', stage, ...(input.dryRun ? ['--dry-run'] : [])];
            const run = await runJson(deps, 'major-baseline', args, r.specRoot);
            return answerOf(deps, run, { release: named(r), previous: `${r.product}@${previous.version}`, ...(fs.existsSync(consolidation) ? { consolidation: toWorkspacePath(deps, consolidation) } : {}), dryRun: input.dryRun === true });
        }, 'tom-major-baseline-');
    } catch (e) {
        return thrownFailure(e);
    }
}

// ---------------------------------------------------------------------------
// tomAi_specTrace, tomAi_releaseNotes, tomAi_releaseView
// ---------------------------------------------------------------------------

export interface SpecTraceInput { release: string; item?: string; section?: string }

export async function specTraceImpl(deps: ReleaseWideDeps, input: SpecTraceInput): Promise<string> {
    try {
        const r = releaseHere(deps, input.release);
        if (!!input.item?.trim() === !!input.section?.trim()) { throw new ReleaseInputError('usageError', 'Give `item` (a change item) or `section` (a document path), one of them.'); }
        const extracts = path.join(r.folder, RELEASE_EXTRACTS);
        const evidence = path.join(r.folder, 'evidence');
        const phase = deps.releaseTodo?.(r.quest, named(r))?.phase;
        const args = ['--release', r.folder, ...(input.item?.trim() ? ['--item', input.item.trim()] : ['--section', input.section!.trim()]),
            ...(fs.existsSync(extracts) ? ['--extracts', extracts] : []), ...backlinksArgs(r), ...(fs.existsSync(evidence) ? ['--evidence', evidence] : []),
            ...(phase ? ['--phase', String(releasePhaseNumber(phase))] : [])];
        const run = await runJson(deps, 'trace', args, r.specRoot);
        // The trace of an item is kept as its last result (`results/trace.<item>.json`): the release explorer's strip.
        if (input.item?.trim() && run.json && (run.outcome === 'clean' || run.outcome === 'findings')) {
            fs.mkdirSync(path.join(r.folder, RELEASE_RESULTS), { recursive: true });
            fs.writeFileSync(resultFile(r, `trace.${input.item.trim().replace(/[^A-Za-z0-9_.:-]/g, '_')}`), `${JSON.stringify({ time: (deps.now?.() ?? new Date()).toISOString(), result: run.json }, null, 2)}\n`);
        }
        return answerOf(deps, run, { release: named(r), ...(phase ? { phase } : {}) });
    } catch (e) {
        return thrownFailure(e);
    }
}

export interface ReleaseNotesInput { release: string }

export async function releaseNotesImpl(deps: ReleaseWideDeps, input: ReleaseNotesInput): Promise<string> {
    try {
        const r = releaseHere(deps, input.release);
        const out = path.join(releaseScratch(deps, r, 'release-notes'), `release-notes-${r.version}.md`);
        const base = r.facts.kind !== 'initial' && r.facts.base ? resolveRelease(deps, `${r.product}@${r.facts.base}`) : undefined;
        const run = await runJson(deps, 'release-notes', ['--release', r.folder, ...(base ? ['--base', base.folder] : []), '--out', out], r.specRoot);
        const answer = answerOf(deps, run, { release: named(r), file: toWorkspacePath(deps, out) });
        if (fs.existsSync(out)) { await deps.openMd?.(out); }
        return answer;
    } catch (e) {
        return thrownFailure(e);
    }
}

export interface ReleaseViewInput { release: string; later?: 'marked' | 'omitted' }

export async function releaseViewImpl(deps: ReleaseWideDeps, input: ReleaseViewInput): Promise<string> {
    try {
        const r = releaseHere(deps, input.release);
        if (input.later && input.later !== 'marked' && input.later !== 'omitted') { throw new ReleaseInputError('usageError', `Unknown later "${input.later}": marked or omitted.`); }
        const out = path.join(releaseScratch(deps, r, 'release-view'), `release-view-${r.version}.md`);
        const run = await runJson(deps, 'release-view', ['--release', r.folder, ...(input.later ? ['--later', input.later] : []), '--out', out], r.specRoot);
        const answer = answerOf(deps, run, { release: named(r), file: toWorkspacePath(deps, out) });
        if (fs.existsSync(out)) { await deps.openMd?.(out); }
        return answer;
    } catch (e) {
        return thrownFailure(e);
    }
}

// ---------------------------------------------------------------------------
// tomAi_defectCheck, tomAi_defectRedGreen
// ---------------------------------------------------------------------------

/** The folders of the product's projects; refused when it names none. */
async function codeFolders(deps: ReleaseWideDeps, r: ResolvedRelease): Promise<string[]> {
    const product = readQuestProducts(deps.release.questsRoot, r.quest).find((p) => p.id === r.product);
    const ids = product?.projects ?? [];
    const folders = ids.length && deps.projectFolders ? await deps.projectFolders(ids) : [];
    if (!folders.length) { throw new ReleaseInputError('noProjects', `${r.product}'s record names no projects found here: its code repository is the repository of its projects (tomAi_updateProduct \`projects\`).`); }
    for (const f of folders) { refuseNotCloned(deps, f, `${r.product}'s project ${path.basename(f)}`); }
    return folders;
}

export interface DefectCheckInput {
    release: string;
    check: 'derivation' | 'suite' | 'regression';
    /** regression: a test still marked expected to fail is a finding (R1, gate GR, GS-REG-1). */
    final?: boolean;
    /** regression: write the run as the release's frozen baseline (`quality/baseline/`) when there is no finding. */
    freeze?: boolean;
}

/** The folder of a release's frozen baseline (`:spec-regression --freeze` writes it; the next release compares with it). */
export const RELEASE_BASELINE = path.join('quality', 'baseline');

export async function defectCheckImpl(deps: ReleaseWideDeps, input: DefectCheckInput): Promise<string> {
    try {
        const r = releaseHere(deps, input.release);
        if (input.check === 'regression') { return await regressionCheck(deps, r, input); }
        if (input.check !== 'derivation' && input.check !== 'suite') { throw new ReleaseInputError('usageError', `Unknown check "${input.check}": derivation, suite or regression.`); }
        const backlinks = path.join(r.folder, IMPACT_FILES.backlinks);
        if (!fs.existsSync(backlinks)) { throw new ReleaseInputError('backlinksMissing', `${named(r)} has no ${IMPACT_FILES.backlinks}: write the back-link index first (:codespecs-validate --backlinks).`); }
        fs.mkdirSync(path.join(r.folder, RELEASE_RESULTS), { recursive: true });
        const command = input.check === 'derivation' ? 'derivation-check' : 'suite-check';
        const suite = input.check === 'suite' ? (await codeFolders(deps, r)).flatMap((f) => ['--suite', f]) : [];
        const run = await runJson(deps, command, ['--release', r.folder, ...backlinksArgs(r), ...suite, '--result', resultFile(r, command)], r.specRoot);
        return answerOf(deps, run, { release: named(r), check: input.check, resultFile: toWorkspacePath(deps, resultFile(r, command)) });
    } catch (e) {
        return thrownFailure(e);
    }
}

/**
 * The regression (`:spec-regression`): today's runs of the product's projects (each project's newest
 * `testlog/baseline_*.csv`) against the base release's frozen baseline — the PRM's base, by convention its release
 * folder's `quality/baseline/`; an initial development has none, and every test of the run must pass. The planned
 * inversions come from the release's `quality/inverted.yaml`. `freeze` writes the run as the release's own frozen
 * baseline when there is no finding (a write: a process step writes, elsewhere it asks). The last result is kept in
 * `results/regression.json`.
 */
async function regressionCheck(deps: ReleaseWideDeps, r: ResolvedRelease, input: DefectCheckInput): Promise<string> {
    let baseline: string | undefined;
    let base: string | null = null;
    if (r.facts.base && r.facts.kind !== 'initial') {
        const b = resolveRelease(deps, `${r.product}@${r.facts.base}`);
        base = named(b);
        if (!fs.existsSync(path.join(b.folder, RELEASE_BASELINE))) {
            throw new ReleaseInputError('baselineMissing', `The base ${base} has no frozen baseline (${RELEASE_BASELINE}/ of its release folder): it is written by the base's regression with \`freeze\` (R1, gate GR).`, { base });
        }
        baseline = b.folder;
    }
    const runs = (await codeFolders(deps, r)).flatMap((f) => ['--run', f]);
    if (input.freeze) {
        refuseClosed(r);
        const no = await asked(deps, `freeze the test run as ${named(r)}'s baseline (${RELEASE_BASELINE}/)`);
        if (no) { return no; }
    }
    fs.mkdirSync(path.join(r.folder, RELEASE_RESULTS), { recursive: true });
    const args = ['--release', r.folder, ...(baseline ? ['--baseline', baseline] : []), ...runs,
        ...(input.final ? ['--final'] : []), ...(input.freeze ? ['--freeze', r.folder] : []), '--result', resultFile(r, 'regression')];
    const run = await runJson(deps, 'regression', args, r.specRoot);
    return answerOf(deps, run, {
        release: named(r), check: 'regression', base, final: input.final === true, freeze: input.freeze === true,
        resultFile: toWorkspacePath(deps, resultFile(r, 'regression')),
    });
}

export interface DefectRedGreenInput { release: string; item: string; repeat?: number; dryRun?: boolean }

export async function defectRedGreenImpl(deps: ReleaseWideDeps, input: DefectRedGreenInput): Promise<string> {
    try {
        const r = releaseHere(deps, input.release);
        refuseClosed(r);
        const item = String(input.item ?? '').trim();
        if (!/^CHI-ITEM-\d+$/.test(item)) { throw new ReleaseInputError('usageError', `"${input.item}" is no change item: CHI-ITEM-<n>.`); }
        if (!r.facts.base) { throw new ReleaseInputError('noBase', `${named(r)} has no base release: red-green runs against the base's tag.`); }
        const base = resolveRelease(deps, `${r.product}@${r.facts.base}`);
        if (!base.facts.tag) { throw new ReleaseInputError('baseWithoutTag', `The base ${named(base)} has no tag in its release document.`); }
        const folders = await codeFolders(deps, r);
        const repo = deps.gitTop?.(folders[0]) ?? folders[0];
        const pkg = path.relative(repo, folders[0]);
        if (!input.dryRun) {
            const no = await asked(deps, `run red-green for ${item} of ${named(r)} and record its evidence`);
            if (no) { return no; }
        }
        return await withScratch(deps, async (stage) => {
            const args = ['--release', r.folder, '--item', item, '--repo', repo, '--base-ref', base.facts.tag!, ...(pkg && !pkg.startsWith('..') ? ['--package', pkg] : []),
                ...(input.repeat ? ['--repeat', String(input.repeat)] : []), ...backlinksArgs(r), '--stage-folder', stage, ...(input.dryRun ? ['--dry-run'] : [])];
            const run = await runJson(deps, 'red-green', args, r.specRoot);
            return answerOf(deps, run, { release: named(r), item, repository: toWorkspacePath(deps, repo), baseRef: base.facts.tag, dryRun: input.dryRun === true });
        }, 'tom-red-green-');
    } catch (e) {
        return thrownFailure(e);
    }
}

// ---------------------------------------------------------------------------
// tomAi_migrateSpecRoot
// ---------------------------------------------------------------------------

export interface MigrateSpecRootInput { product: string; dryRun?: boolean }

export async function migrateSpecRootImpl(deps: Pick<ReleaseWideDeps, 'migration'>, input: MigrateSpecRootInput): Promise<string> {
    try {
        const ports = deps.migration?.();
        if (!ports) { return json({ ok: false, code: 'notAvailable', error: 'The migration is not available in this window (no layout or no quest).' }); }
        try { return json(await migrateSpecRoot(ports, input ?? ({} as MigrateSpecRootInput))); } finally { ports.cleanup?.(); }
    } catch (e) {
        return thrownFailure(e);
    }
}

// ---------------------------------------------------------------------------
// Live deps
// ---------------------------------------------------------------------------

/** The live deps (tools/releaseWideLive.ts). */
function live(): ReleaseWideDeps {
    return (require('./releaseWideLive') as typeof import('./releaseWideLive')).liveReleaseWideDeps(liveReleaseDeps());
}

// ---------------------------------------------------------------------------
// The tool definitions
// ---------------------------------------------------------------------------

const TAGS = ['release', 'tomspecs', 'tom-ai-chat'];
const RELEASE = { type: 'string', description: 'The release, `<product>@<version>` (a version alone: the quest\'s only product). Never a folder.' };
const PRODUCT = { type: 'string', description: 'The product: its id, or `<product>@<quest>`.' };
const COMMON = ' Folders by convention, never a path; refused: `repositoryNotCloned`, `binaryMissing` (doc/llm_tools.md § 4.23c).';
const ASKS = ' In a process step it writes; elsewhere it asks you (`declined`).';

export const CHECK_SYNC_POINTS_TOOL: SharedToolDefinition<CheckSyncPointsInput> = {
    name: 'tomAi_checkSyncPoints',
    displayName: 'Check Sync Points',
    description: 'The release\'s shared sections against each partner (tomspecs :spec-sync-check, the agreed versions `sync/<partner>/`): one verdict per section (equal, changedHere, changedThere, conflict, oneSided, notComparable; a partner not on this machine `partnerUnavailable`), the last result in `results/sync-check.<partner>.json`. `fileCandidates` files the candidate plan through the candidates write path; `agree` runs :spec-sync-agree for each point whose sections are all equal; `decide` (with `point`) writes a side-by-side document per differing section into the step folder, asks Ours / Theirs / Merged text / Wait, runs :spec-sync-agree --decision and updates both candidates.' + COMMON + ASKS,
    tags: TAGS,
    readOnly: false,
    requiresApproval: false,
    inputSchema: {
        type: 'object',
        required: ['release'],
        properties: {
            release: RELEASE,
            partner: { type: 'string', description: 'Only this partner product.' },
            point: { type: 'string', description: 'Only this synchronization point (`SYNPOI-SYNC-<n>`).' },
            fileCandidates: { type: 'boolean', description: 'File the candidates the differences call for.' },
            agree: { type: 'boolean', description: 'Agree every point whose sections are all equal.' },
            decide: { type: 'boolean', description: 'Decide the differing sections of `point` with you.' },
        },
    },
    execute: async (input) => checkSyncPointsImpl(live(), input ?? ({} as CheckSyncPointsInput)),
};

export const CONSOLIDATE_TOOL: SharedToolDefinition<ConsolidateInput> = {
    name: 'tomAi_consolidate',
    displayName: 'Consolidate Major',
    description: 'Consolidate a major of a product (tomspecs :spec-consolidate over its release folders of that major): what each release delivered and what not, the open dependency changes, the findings; written to `<product folder>/consolidation/major-<n>.md` with the result beside it. its released folders of that major (read by their PRM status); `major` defaults to the newest released release\'s; `open` shows the report in the MD Browser. Refused: `nothingReleased`, `unknownMajor`.' + COMMON,
    tags: TAGS,
    readOnly: false,
    requiresApproval: false,
    inputSchema: {
        type: 'object',
        required: ['product'],
        properties: {
            product: PRODUCT,
            major: { type: 'number', description: 'The major; default the newest released release\'s.' },
            open: { type: 'boolean', description: 'Open the report in the MD Browser.' },
        },
    },
    execute: async (input) => consolidateImpl(live(), input ?? ({} as ConsolidateInput)),
};

export const MAJOR_BASELINE_TOOL: SharedToolDefinition<MajorBaselineInput> = {
    name: 'tomAi_majorBaseline',
    displayName: 'Major Baseline',
    description: 'The history reset of a new major (tomspecs :spec-major-baseline): the baseline entry in every document\'s revision history and the dropped entries, from the newest released release of the previous major (`--previous`) and its consolidation report when one exists; staged. `clarifications` writes the clarification worklist into the step folder and opens it; `checkClarifications` checks the merge against it. `dryRun` writes nothing. Refused: `releaseClosed`, `noPreviousMajor`, `noStepFolder`, `noWorklist`.' + COMMON + ASKS,
    tags: TAGS,
    readOnly: false,
    requiresApproval: false,
    inputSchema: {
        type: 'object',
        required: ['release'],
        properties: {
            release: RELEASE,
            clarifications: { type: 'boolean', description: 'Write the clarification worklist (step folder `clarifications.md`).' },
            checkClarifications: { type: 'boolean', description: 'Check the clarification merge against the worklist.' },
            dryRun: { type: 'boolean' },
        },
    },
    execute: async (input) => majorBaselineImpl(live(), input ?? ({} as MajorBaselineInput)),
};

export const SPEC_TRACE_TOOL: SharedToolDefinition<SpecTraceInput> = {
    name: 'tomAi_specTrace',
    displayName: 'Spec Trace',
    description: 'Trace a change item to its sections and on to codeSpecs, tests, implementation and verification (tomspecs :spec-trace), or a section (`section`, a document path) back to its items. An item\'s trace is kept in `results/trace.<item>.json`. The release\'s extracts (`generated-doc/codespecs_extracts/`), back-links (`impact/backlinks.json`), tests map (`quality/tests_map.yaml`) and evidence are passed when they exist, the phase from its release todo; a column without its input is `notAvailable`. Reads the documents only.' + COMMON + FIRST_LOOK,
    tags: TAGS,
    readOnly: true,
    inputSchema: {
        type: 'object',
        required: ['release'],
        properties: {
            release: RELEASE,
            item: { type: 'string', description: 'The change item: `CHI-ITEM-<n>`, or `<version>:CHI-ITEM-<n>` taken in.' },
            section: { type: 'string', description: 'Instead: a document path traced back to its items.' },
        },
    },
    execute: async (input) => specTraceImpl(live(), input ?? ({} as SpecTraceInput)),
};

export const RELEASE_NOTES_TOOL: SharedToolDefinition<ReleaseNotesInput> = {
    name: 'tomAi_releaseNotes',
    displayName: 'Release Notes',
    description: 'A release\'s notes (tomspecs :spec-release-notes, DocSpecs release-notes/1.0): the change set, what was delivered, the base-to-release diff summary (the base from the PRM; none for an initial development); written to the scratch folder `ztmp/<quest>_<yymmdd>_<release todo>_release-notes/` and opened in the MD Browser. Read-only for the release.' + COMMON,
    tags: TAGS,
    readOnly: true,
    inputSchema: { type: 'object', required: ['release'], properties: { release: RELEASE } },
    execute: async (input) => releaseNotesImpl(live(), input ?? ({} as ReleaseNotesInput)),
};

export const RELEASE_VIEW_TOOL: SharedToolDefinition<ReleaseViewInput> = {
    name: 'tomAi_releaseView',
    displayName: 'Release View',
    description: 'What the documents say for a release (tomspecs :spec-release-view): stripped of review annotations, items of features it does not deliver marked after their headline (`later: marked`, default) or left out (`omitted`); written to the scratch folder `ztmp/<quest>_<yymmdd>_<release todo>_release-view/` and opened in the MD Browser, never over a document of record.' + COMMON,
    tags: TAGS,
    readOnly: true,
    inputSchema: {
        type: 'object',
        required: ['release'],
        properties: { release: RELEASE, later: { type: 'string', enum: ['marked', 'omitted'], description: 'Items of features delivered later. Default marked.' } },
    },
    execute: async (input) => releaseViewImpl(live(), input ?? ({} as ReleaseViewInput)),
};

export const DEFECT_CHECK_TOOL: SharedToolDefinition<DefectCheckInput> = {
    name: 'tomAi_defectCheck',
    displayName: 'Defect Check',
    description: 'A defect check of a release: `derivation` (tomspecs :spec-derivation-check — every criterion and example has a mapped test, every clarification its regression test), `suite` (:spec-suite-check — every test mapped to a clarification is in the suite of the product\'s projects and passes; both read `impact/backlinks.json` and `quality/tests_map.yaml`) or `regression` (:spec-regression — today\'s runs of the product\'s projects, their newest `testlog/baseline_*.csv`, against the base release\'s frozen baseline `quality/baseline/`, the PRM\'s base; none for an initial development, every test must pass; the planned inversions of `quality/inverted.yaml`; `final`: a test still expected to fail is a finding; `freeze`: write the run as the release\'s own frozen baseline when there is no finding — in a process step it writes, elsewhere it asks you). Writes the last result to `results/<check>.json` (`results/regression.json`). Refused: `backlinksMissing`, `noProjects`, `baselineMissing` (the base was never frozen), `releaseClosed` (freeze).' + COMMON,
    tags: TAGS,
    readOnly: false,
    requiresApproval: false,
    inputSchema: {
        type: 'object',
        required: ['release', 'check'],
        properties: {
            release: RELEASE,
            check: { type: 'string', enum: ['derivation', 'suite', 'regression'] },
            final: { type: 'boolean', description: 'regression: a test still marked expected to fail is a finding (R1, gate GR, GS-REG-1). Default false.' },
            freeze: { type: 'boolean', description: 'regression: write the run as the release\'s frozen baseline (`quality/baseline/`) when there is no finding. Default false.' },
        },
    },
    execute: async (input) => defectCheckImpl(live(), input ?? ({} as DefectCheckInput)),
};

export const DEFECT_RED_GREEN_TOOL: SharedToolDefinition<DefectRedGreenInput> = {
    name: 'tomAi_defectRedGreen',
    displayName: 'Defect Red-Green',
    description: 'The red-green evidence of a category F item (tomspecs :spec-red-green): its regression tests fail on the base release\'s tag (from the PRM) and pass on the release, `repeat` runs per side (default 3), in the code repository of the product\'s projects (the base in a worktree beside it); the evidence goes to `evidence/<item>/` and the PRM. `dryRun` shows the commands. Refused: `releaseClosed`, `noBase`, `baseWithoutTag`, `noProjects`.' + COMMON + ASKS,
    tags: TAGS,
    readOnly: false,
    requiresApproval: false,
    inputSchema: {
        type: 'object',
        required: ['release', 'item'],
        properties: {
            release: RELEASE,
            item: { type: 'string', description: 'The change item, `CHI-ITEM-<n>`.' },
            repeat: { type: 'number', description: 'Runs per side; default 3.' },
            dryRun: { type: 'boolean' },
        },
    },
    execute: async (input) => defectRedGreenImpl(live(), input ?? ({} as DefectRedGreenInput)),
};

export const MIGRATE_SPEC_ROOT_TOOL: SharedToolDefinition<MigrateSpecRootInput> = {
    name: 'tomAi_migrateSpecRoot',
    displayName: 'Migrate Spec Root',
    description: 'Move a product\'s spec root into the release layout (tomspecs :spec-root-migrate --version 1.0.0, `--refs` the quest folder, the providers from the quest\'s open `target:` todos) and make the quest\'s tom_specs process todo the release todo of `<product>@1.0.0`: its fields, variables, position and id (`<product>_r1-0-0_<date code>-specification`, renamed last), the run `rel-<product>-1_0_0` (the lane renamed; a shared lane keeps its name, only the todo\'s items move), the lease `named://release/<product>@1.x`, MD Browser panels reopened, one commit in the product repository and one in `_ai`. Needs a step boundary and clean trees (the product repository, the quest\'s folder). A dry run first shows its `estimate`. The command runs up to two hours in a cancellable progress notification; `stages` times each stage. A timeout (`timedOut`), a cancel (`cancelled`), a crash or a failed check (`migrationFailed`) or a failed later step undoes everything in both repositories (folders, paths, `releases/`, todo files, lane, lease); `undone` says what. Refused: `productWithoutFolder`, `noProcessTodo`, `stateFileRemains`, `positionUnknown`, `notAtStepBoundary`, `dirtyTree`, `held`.' + ASKS,
    tags: TAGS,
    readOnly: false,
    requiresApproval: false,
    inputSchema: {
        type: 'object',
        required: ['product'],
        properties: { product: PRODUCT, dryRun: { type: 'boolean', description: 'Run the before-checks and list what would move; write nothing.' } },
    },
    execute: async (input) => migrateSpecRootImpl(live(), input ?? ({} as MigrateSpecRootInput)),
};

// eslint-disable-next-line @typescript-eslint/no-explicit-any
export const RELEASE_WIDE_TOOLS: SharedToolDefinition<any>[] = [
    CHECK_SYNC_POINTS_TOOL, CONSOLIDATE_TOOL, MAJOR_BASELINE_TOOL, SPEC_TRACE_TOOL, RELEASE_NOTES_TOOL, RELEASE_VIEW_TOOL,
    DEFECT_CHECK_TOOL, DEFECT_RED_GREEN_TOOL, MIGRATE_SPEC_ROOT_TOOL,
];
