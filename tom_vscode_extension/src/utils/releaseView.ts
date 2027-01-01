/**
 * The release state every release view and release read tool shows (release_cycles 10_rcy2): {@link buildReleaseView}
 * reads the products of the workspace's quests, their release folders and release documents (`PRM`), the todo files
 * of every quest, the windows' lane states, the queue entries, the check results and the notification log, and answers
 * per product the releases in work, planned and released, each with a light. It reads and never writes.
 *
 * **Inputs** ({@link ReleaseViewSources}, every one read from files by the caller's ports):
 *
 *   - the quests of the window's workspace and the products their `quest.yaml` records (`<product>@<quest>`);
 *   - the release folders `<product folder>/releases/<version>/` and their `PRM`, parsed in-process with the vendored
 *     TypeScript runtime (`specReleaseOfPrm`) and validated (`validateDocument`); a cache keyed by path and revision
 *     (size and modification time, then a content hash) parses only changed files;
 *   - the planned releases: planned `PRM`s, and the change-set groups (`group_kind: change_set`) of the candidates files;
 *   - the release todos (`group_kind: release`) with their `tom_specs` entry (position, variables, lane), their release
 *     phase todos in the order of `phases` and their members (a member of another quest marked with it);
 *   - the windows' lane states (utils/questWindowStatus.ts `WindowStateInput.runs`), the queue entries, the last
 *     results of the checks (`<release>/results/*.json`, `<release>/evidence/<item>/red_green.yaml`) with their time,
 *     and the notification log's open asks.
 *
 * **The light** of a release, the first that holds: `error` (a `PRM` that cannot be read or does not validate, a queue
 * item in error, a failed todo), `needsYou` (an open ask of its lane, its lane waiting for the user, a gate or decision
 * at its position, a todo of the release `decision-needed` or the user's), `running` (an item of its lane or of a
 * member todo sending, its lane running), `waiting` (a phase hold on another quest, a dependency not agreed, a blocked
 * todo, its lane waiting for an event or a task), else `idle`. `atRisk` beside it: a dependency whose provider is
 * available only after our needed-by date, or an open synchronization point while the process is at a gate.
 *
 * **Marked states**, never guesses: `windowClosed` (no live window of the quest), `notOnThisMachine` (the product
 * folder's repository is not cloned; the release from the todo files only, its `PRM` unavailable), `notMigrated` (a
 * `documents/` folder and no `releases/`), `noReleaseTodo`, `noProcess`, `productUnknown` (a release todo whose
 * product no record lists).
 *
 * vscode-free; the watcher is services/releaseViewWatcher.ts. Tested in `__tests__/releaseView.test.ts`.
 */

import { createHash } from 'crypto';
import * as fs from 'fs';
import * as path from 'path';
import { SpecDocument, specReleaseOfPrm, validateDocument, type SomMetaTree, type SpecModel } from 'tom_som_typescript_runtime';

import type { WindowStateInput } from './questWindowStatus';
import type { NotificationEvent } from './notificationEvents';
import { readQuestProducts, type QuestProduct } from './questProducts';
import { TodoResolver, parseTodoFileEntries, qualifyMember, type LocatedTodo, type TodoSource } from './todoResolver';
import { parseProcessEntry } from './processStateYaml';
import { entryStack } from './processItem';
import { releaseRunName } from './processRuns';
import { isWindowAlive } from './windowHeartbeat';
import { compareVersions } from './productFolder';
import { dependencyRisk, releasePhaseNumber } from './releaseWatch';

// ---------------------------------------------------------------------------
// Inputs
// ---------------------------------------------------------------------------

/** A queue entry as the view reads it. */
export interface ReleaseQueueItem {
    quest?: string;
    run: string;
    status: string;
    /** The todos it runs (its process todo, its walk's todos, its TODO item). */
    todos: string[];
}

/** The model the `PRM`s are read with (SomModelService). */
export interface ReleaseViewSpec {
    readonly model: SpecModel;
    metaTree(root: string): SomMetaTree;
}

export interface ReleaseViewSources {
    /** The Tom root: product folders are relative to it. */
    root: string;
    /** `_ai/quests`. */
    questsRoot: string;
    /** The quests of the window's workspace. */
    quests(): string[];
    spec: ReleaseViewSpec;
    /** The todo files (default: the files under `questsRoot`). */
    todoSource?: TodoSource;
    /** The repository of repos.yaml holding `abs` and whether it is cloned here. */
    repositoryOf?(abs: string): { path: string; cloned: boolean } | undefined;
    /** The phases and steps of a process (to check a position); undefined when unknown. */
    processPhases?(process: string): Array<{ id: string; steps: string[] }> | undefined;
    windows?(): WindowStateInput[];
    queueItems?(): ReleaseQueueItem[];
    notifications?(): NotificationEvent[];
    nowMs?(): number;
}

export interface ReleaseViewOptions {
    /** Only this product, `<product>@<quest>`. */
    product?: string;
    /** Only this release, `<product>@<version>` (with `product`'s quest when both are given). */
    release?: string;
    /** Released releases per product: 3 by default, `all` for every one. */
    releasedLimit?: number | 'all';
    /** The `stamp` of an earlier answer: `nothingNew` when no input changed since. */
    since?: string;
}

// ---------------------------------------------------------------------------
// The answer
// ---------------------------------------------------------------------------

export type ReleaseLight = 'needsYou' | 'waiting' | 'running' | 'idle' | 'error';
export type ReleaseMark = 'windowClosed' | 'notOnThisMachine' | 'noReleaseTodo' | 'noProcess' | 'prmUnavailable';
export type ProductMark = 'windowClosed' | 'notOnThisMachine' | 'notMigrated';

/** The `PRM` parts the views show. */
export interface ReleasePrmView {
    release: Record<string, unknown>;
    changeItems: Array<Record<string, unknown>>;
    providers: Array<Record<string, unknown>>;
    dependencyChanges: Array<Record<string, unknown>>;
    syncPoints: Array<Record<string, unknown>>;
    takenIn: Array<Record<string, unknown>>;
    owedReplays: Array<Record<string, unknown>>;
    replays: Array<Record<string, unknown>>;
    deliveryRecord: Record<string, unknown>;
    /** The category F items with their evidence. */
    defects: Array<{
        item: string; title: string | null; rootCause: string | null; escapeNote: string | null;
        clarifications: string[]; regressionTests: string[]; evidence: Array<Record<string, unknown>>;
    }>;
}

export interface ReleaseProcessView {
    process: string;
    run: string;
    phase: string;
    phaseIteration: number;
    step: string;
    stepIteration: number;
    substep?: string;
    completed: boolean;
    decision: boolean;
    gatesPassed: string[];
    variables: Record<string, string>;
}

export interface ReleasePhaseTodoView {
    id: string;
    title: string;
    releasePhase?: string;
    status: string;
    members: Array<{ ref: string; quest: string; id: string; title: string; status: string; otherQuest: boolean }>;
}

export interface ReleaseCheckResult {
    check: string;
    file: string;
    /** When it ran: the result's own time, else the file's. */
    at: string;
    result: unknown;
}

export interface ReleaseModel {
    /** `<product>@<version>`. */
    ref: string;
    product: string;
    quest: string;
    version: string;
    status: 'inWork' | 'planned' | 'released';
    /** The `PRM`'s status as written (released, withdrawn, inWork, …), when read. */
    prmStatus?: string;
    folder?: string;
    light: ReleaseLight;
    /** Why the light is what it is, one line each. */
    reasons: string[];
    atRisk: boolean;
    atRiskReasons: string[];
    marks: ReleaseMark[];
    /** The `PRM` parts; absent when not read (`prmUnavailable`) or not readable (`prmError`). */
    prm?: ReleasePrmView;
    prmError?: { message: string; findings: Array<{ code: string; path?: string; message: string }> };
    releaseTodo?: { id: string; title: string; status: string; process?: ReleaseProcessView; processProblem?: string };
    phaseTodos: ReleasePhaseTodoView[];
    /** The change-set group of a planned release. */
    changeSetGroup?: { id: string; members: string[] };
    results: ReleaseCheckResult[];
    /** The lane's state in its quest's live window, when there is one. */
    laneState?: string;
}

export interface ProductView {
    ref: string;
    product: string;
    quest: string;
    name: string;
    folder?: string;
    projects: string[];
    marks: ProductMark[];
    repository?: string;
    inWork: ReleaseModel[];
    planned: ReleaseModel[];
    released: ReleaseModel[];
    /** How many released releases there are (the list may show fewer). */
    releasedTotal: number;
}

export interface ReleaseViewAnswer {
    /** Changes whenever an input changes: pass it as `since`. */
    stamp: string;
    nothingNew?: true;
    products: ProductView[];
    /** Quests with a release todo whose product no record lists (`productUnknown`). */
    unknownProducts: Array<{ quest: string; releaseTodos: Array<{ id: string; release: string }>; mark: 'productUnknown' }>;
}

// ---------------------------------------------------------------------------
// The PRM cache
// ---------------------------------------------------------------------------

type PrmRead = { ok: true; view: ReleasePrmView } | { ok: false; message: string; findings: Array<{ code: string; path?: string; message: string }> };

const prmCache = new Map<string, { stat: string; hash: string; read: PrmRead }>();
let prmParses = 0;

/** How many `PRM`s were parsed, and how many are cached (tests). */
export function releaseViewCacheStats(): { parses: number; cached: number } {
    return { parses: prmParses, cached: prmCache.size };
}

/** Forget the cache (tests). */
export function clearReleaseViewCache(): void {
    prmCache.clear();
    prmParses = 0;
}

const statKey = (st: fs.Stats): string => `${st.size}:${st.mtimeMs}`;
const json = (x: { toJson(): Record<string, unknown> }): Record<string, unknown> => x.toJson();

/** The `PRM` at `file`, parsed once per content. */
function readPrm(spec: ReleaseViewSpec, file: string): PrmRead {
    let st: fs.Stats;
    try { st = fs.statSync(file); } catch (e) { prmCache.delete(file); return { ok: false, message: `cannot be read: ${(e as Error).message}`, findings: [] }; }
    const hit = prmCache.get(file);
    if (hit && hit.stat === statKey(st)) { return hit.read; }
    const text = fs.readFileSync(file, 'utf8');
    const hash = createHash('sha256').update(text).digest('hex');
    if (hit && hit.hash === hash) { hit.stat = statKey(st); return hit.read; }
    prmParses++;
    const read = parsePrm(spec, text);
    prmCache.set(file, { stat: statKey(st), hash, read });
    return read;
}

function parsePrm(spec: ReleaseViewSpec, text: string): PrmRead {
    let doc: SpecDocument;
    try { doc = SpecDocument.fromYaml(text, spec.metaTree('PRM')); } catch (e) {
        return { ok: false, message: `does not read as a release document: ${(e as Error).message}`, findings: [] };
    }
    const errors = validateDocument(spec.model, doc).filter((e) => !e.isWarning);
    if (errors.length) {
        return { ok: false, message: `does not validate (${errors.length} finding${errors.length === 1 ? '' : 's'})`, findings: errors.map((e) => ({ code: String(e.code), ...(e.path ? { path: String(e.path) } : {}), message: e.message })) };
    }
    const r = specReleaseOfPrm(spec.model, doc);
    if (!r) { return { ok: false, message: 'holds no release (PRM)', findings: [] }; }
    const part = r.release;
    return {
        ok: true,
        view: {
            release: json(part),
            changeItems: r.changeItems.map(json),
            providers: r.providers.map(json),
            dependencyChanges: r.dependencyChanges.map(json),
            syncPoints: r.syncPoints.map(json),
            takenIn: part.takenIn.map(json),
            owedReplays: part.owedReplays.map(json),
            replays: part.replays.map(json),
            deliveryRecord: json(r.deliveryRecord),
            defects: r.changeItems.filter((i) => i.defect || /^f|F$/.test(i.category ?? '')).map((i) => ({
                item: i.id, title: i.title, rootCause: i.defect?.rootCause ?? null, escapeNote: i.defect?.escapeNote ?? null,
                clarifications: [...(i.defect?.clarifications ?? [])], regressionTests: [...(i.defect?.regressionTests ?? [])], evidence: (i.defect?.evidence ?? []).map(json),
            })),
        },
    };
}

// ---------------------------------------------------------------------------
// Reading the files
// ---------------------------------------------------------------------------

/** The todo files under `questsRoot` as a {@link TodoSource}. */
export function fileTodoSource(questsRoot: string): TodoSource {
    const list = (dir: string, dirs: boolean): string[] => {
        try {
            return fs.readdirSync(dir, { withFileTypes: true })
                .filter((e) => (dirs ? e.isDirectory() && !e.name.startsWith('.') : e.isFile() && e.name.endsWith('.todo.yaml')))
                .map((e) => e.name).sort();
        } catch { return []; }
    };
    return {
        quests: () => list(questsRoot, true),
        todoFileNames: (quest) => list(path.join(questsRoot, quest), false),
        readTodoFile: (quest, name) => { try { return fs.readFileSync(path.join(questsRoot, quest, name), 'utf8'); } catch { return undefined; } },
        todoEntries: (quest, name) => { try { return parseTodoFileEntries(fs.readFileSync(path.join(questsRoot, quest, name), 'utf8')); } catch { return undefined; } },
    };
}

const statOf = (abs: string): string => { try { return statKey(fs.statSync(abs)); } catch { return '-'; } };
const listDir = (abs: string): string[] => { try { return fs.readdirSync(abs).sort(); } catch { return []; } };
const str = (v: unknown): string => (typeof v === 'string' ? v : '');

/** The check results a release folder keeps: `results/*.json` and the red-green evidence. */
function checkResults(folder: string): ReleaseCheckResult[] {
    const out: ReleaseCheckResult[] = [];
    const time = (abs: string): string => { try { return fs.statSync(abs).mtime.toISOString(); } catch { return ''; } };
    for (const name of listDir(path.join(folder, 'results')).filter((n) => n.endsWith('.json'))) {
        const abs = path.join(folder, 'results', name);
        let result: unknown;
        try { result = JSON.parse(fs.readFileSync(abs, 'utf8')); } catch { result = { unreadable: true }; }
        const r = result as { time?: unknown; at?: unknown; ranAt?: unknown };
        const at = [r?.time, r?.at, r?.ranAt].find((v) => typeof v === 'string') as string | undefined;
        out.push({ check: name.replace(/\.json$/, ''), file: abs, at: at ?? time(abs), result });
    }
    for (const item of listDir(path.join(folder, 'evidence'))) {
        const abs = path.join(folder, 'evidence', item, 'red_green.yaml');
        if (fs.existsSync(abs)) { out.push({ check: `red-green.${item}`, file: abs, at: time(abs), result: fs.readFileSync(abs, 'utf8') }); }
    }
    return out;
}

// ---------------------------------------------------------------------------
// The release todos
// ---------------------------------------------------------------------------

interface ReleaseTodoFacts {
    todo: LocatedTodo;
    process?: ReleaseProcessView;
    processProblem?: string;
    phaseTodos: ReleasePhaseTodoView[];
    /** The todos of the release (the release todo, its phase todos and their members), as `<quest>/<id>`. */
    todoRefs: string[];
    /** Their resolved records. */
    records: LocatedTodo[];
}

function processOf(sources: ReleaseViewSources, todo: LocatedTodo): { process?: ReleaseProcessView; problem?: string } {
    const raw = (Array.isArray(todo.entry.processes) ? todo.entry.processes : []) as unknown[];
    const entry = raw.map(parseProcessEntry).find((e) => e?.process === 'tom_specs');
    if (!entry) { return { problem: `${String(todo.entry.id)} carries no tom_specs process` }; }
    const stack = entryStack(entry);
    const level = stack?.levels[0];
    if (!level || !level.phase) { return { problem: `the tom_specs entry of ${String(todo.entry.id)} has no position` }; }
    const phases = sources.processPhases?.('tom_specs');
    if (phases) {
        const phase = phases.find((p) => p.id === level.phase);
        if (!phase || (level.step && !phase.steps.includes(level.step))) {
            return { problem: `the tom_specs entry of ${String(todo.entry.id)} is at ${level.phase}/${level.step}, a position the process does not have` };
        }
    }
    const gates = new Set<string>();
    for (const h of entry.history ?? []) {
        const p = h.position === undefined ? undefined : entryStack({ ...entry, position: h.position })?.levels[0];
        if (p && /gate/i.test(p.step) && !(p.phase === level.phase && p.step === level.step)) { gates.add(`${p.phase}/${p.step}`); }
    }
    return {
        process: {
            process: 'tom_specs', run: entry.run ?? 'default', phase: level.phase, phaseIteration: level.phaseIteration, step: level.step,
            stepIteration: level.stepIteration, ...(level.substep ? { substep: level.substep } : {}), completed: level.completed === true,
            decision: level.decision === true, gatesPassed: [...gates], variables: { ...(entry.variables ?? {}) },
        },
    };
}

function releaseTodoFacts(sources: ReleaseViewSources, resolver: TodoResolver, todo: LocatedTodo): ReleaseTodoFacts {
    const { process, problem } = processOf(sources, todo);
    const quest = todo.quest;
    const membersOf = (t: LocatedTodo): string[] => (Array.isArray(t.entry.comprised_of) ? (t.entry.comprised_of as unknown[]).map(String) : []);
    const order = Array.isArray(todo.entry.phases) ? (todo.entry.phases as unknown[]).flatMap((p) => (Array.isArray(p) ? p.map(String) : [])) : [];
    const phaseIds = [...new Set([...order, ...membersOf(todo)])];
    const records: LocatedTodo[] = [todo];
    const refs = [`${quest}/${String(todo.entry.id)}`];
    const phaseTodos: ReleasePhaseTodoView[] = [];
    for (const member of phaseIds) {
        const [pq, pid] = qualifyMember(member, quest);
        const res = resolver.resolve(pq, pid);
        const phase = res.record;
        if (!phase || phase.entry.group_kind !== 'release_phase') { continue; }
        records.push(phase);
        refs.push(`${pq}/${pid}`);
        const members = membersOf(phase).map((m) => {
            const [mq, mid] = qualifyMember(m, phase.quest);
            const rec = resolver.resolve(mq, mid).record;
            if (rec) { records.push(rec); refs.push(`${mq}/${mid}`); }
            return { ref: `${mq}/${mid}`, quest: rec?.quest ?? mq, id: mid, title: str(rec?.entry.title) || mid, status: str(rec?.entry.status) || 'missing', otherQuest: (rec?.quest ?? mq) !== quest };
        });
        phaseTodos.push({ id: pid, title: str(phase.entry.title) || pid, ...(str(phase.entry.release_phase) ? { releasePhase: str(phase.entry.release_phase) } : {}), status: str(phase.entry.status), members });
    }
    return { todo, ...(process ? { process } : {}), ...(problem ? { processProblem: problem } : {}), phaseTodos, todoRefs: refs, records };
}

// ---------------------------------------------------------------------------
// The light
// ---------------------------------------------------------------------------

const OPEN = (status: string): boolean => status !== 'completed' && status !== 'cancelled';

interface LightInput {
    prmError?: string;
    prm?: ReleasePrmView;
    facts?: ReleaseTodoFacts;
    lane?: string;
    laneState?: string;
    items: ReleaseQueueItem[];
    openAsks: number;
}

function lightOf(i: LightInput): { light: ReleaseLight; reasons: string[] } {
    const why: Record<ReleaseLight, string[]> = { error: [], needsYou: [], running: [], waiting: [], idle: [] };
    if (i.prmError) { why.error.push(`its PRM ${i.prmError}`); }
    for (const it of i.items) {
        if (it.status === 'error') { why.error.push(`a queue item of ${it.run} is in error`); }
        if (it.status === 'sending') { why.running.push(`a queue item of ${it.run} is sending`); }
        if (it.status === 'decision-needed') { why.needsYou.push(`a queue item of ${it.run} waits for a decision`); }
    }
    for (const t of i.facts?.records ?? []) {
        const s = str(t.entry.status);
        const id = `${t.quest}/${String(t.entry.id)}`;
        if (s === 'failed') { why.error.push(`${id} failed`); }
        if (s === 'decision-needed') { why.needsYou.push(`${id} needs your decision`); }
        if (t.entry.user_action === true && OPEN(s)) { why.needsYou.push(`${id} is yours to do`); }
        if (s === 'blocked') { why.waiting.push(`${id} is blocked`); }
    }
    if (i.openAsks) { why.needsYou.push(`${i.openAsks} open ask${i.openAsks === 1 ? '' : 's'} of ${i.lane}`); }
    const p = i.facts?.process;
    if (p && !p.completed && (p.decision || /gate|review/i.test(p.step))) { why.needsYou.push(`the process is at ${p.phase}/${p.step}${p.decision ? ' (a decision)' : ''}`); }
    if (i.laneState === 'waiting for user') { why.needsYou.push(`${i.lane} waits for you`); }
    if (i.laneState === 'running') { why.running.push(`${i.lane} is running`); }
    if (i.laneState === 'waiting for event' || i.laneState === 'waiting on task' || i.laneState === 'interrupted') { why.waiting.push(`${i.lane} is ${i.laneState}`); }
    // A phase hold: the first open phase todo has open members in another quest.
    const current = i.facts?.phaseTodos.find((ph) => OPEN(ph.status));
    for (const m of current?.members ?? []) {
        if (m.otherQuest && OPEN(m.status)) { why.waiting.push(`phase hold: ${m.ref} in quest ${m.quest}`); }
    }
    for (const d of i.prm?.dependencyChanges ?? []) {
        const state = str(d.state);
        if (OPEN(str(d.status)) && state !== 'agreed' && state !== 'available') { why.waiting.push(`dependency ${str(d.id)} is not agreed`); }
    }
    for (const light of ['error', 'needsYou', 'running', 'waiting'] as const) {
        if (why[light].length) { return { light, reasons: [...new Set(why[light])] }; }
    }
    return { light: 'idle', reasons: ['nothing queued'] };
}

/** A dependency available only after our needed-by date; an open synchronization point at a gate. */
function riskOf(prm: ReleasePrmView | undefined, process: ReleaseProcessView | undefined, providerDate: (dep: Record<string, unknown>) => string | undefined): string[] {
    if (!prm) { return []; }
    const out: string[] = [];
    const ours = str(prm.release.plannedRelease);
    for (const d of prm.dependencyChanges) {
        if (!OPEN(str(d.status))) { continue; }
        const needed = str(d.due) || ours;
        const available = str(d.plannedAvailability) || providerDate(d);
        if (needed && available && available > needed) { out.push(`dependency ${str(d.id)}: available ${available}, needed by ${needed}`); }
    }
    if (process && /gate/i.test(process.step)) {
        // The open deadlines at risk, at the gate that decides on them (wait, move the change items, ask the provider):
        // the rule of the release watch's deadline-at-risk event, for the phase deadlines (a date is the line above).
        const phase = releasePhaseNumber(process.phase);
        for (const d of prm.dependencyChanges) {
            const neededBy = (d.neededBy ?? {}) as Record<string, unknown>;
            const risk = dependencyRisk({
                id: str(d.id), state: str(d.state) || undefined, status: str(d.status) || undefined,
                ...(/^phase/.test(str(neededBy.byContract)) ? { byContract: str(neededBy.byContract) } : {}),
                ...(/^phase/.test(str(neededBy.byImplementation)) ? { byImplementation: str(neededBy.byImplementation) } : {}),
            }, phase, '');
            if (!risk) { continue; }
            const iface = str(d.interface);
            out.push(`dependency ${str(d.id)}: needed by ${risk.field} ${risk.deadline}${iface ? ` (${iface})` : ''}, ${str(d.state) || 'not available'}, at ${process.phase}/${process.step}`);
        }
        for (const s of prm.syncPoints) {
            const state = str(s.state);
            if (state !== 'agreed' && state !== 'decided') { out.push(`synchronization point ${str(s.id)} is ${state || 'open'} at ${process.phase}/${process.step}`); }
        }
    }
    return out;
}

// ---------------------------------------------------------------------------
// buildReleaseView
// ---------------------------------------------------------------------------

/** Build the release view (see the module comment). */
export function buildReleaseView(sources: ReleaseViewSources, opts: ReleaseViewOptions = {}): ReleaseViewAnswer {
    const todoSource = sources.todoSource ?? fileTodoSource(sources.questsRoot);
    const resolver = new TodoResolver(todoSource);
    const nowMs = sources.nowMs?.() ?? Date.now();
    const windows = sources.windows?.() ?? [];
    const items = sources.queueItems?.() ?? [];
    const events = sources.notifications?.() ?? [];
    const wantProduct = opts.product?.trim();
    const wantRelease = opts.release?.trim();
    const limit = opts.releasedLimit ?? 3;
    const stampParts: string[] = [];

    const allQuests = new Set(sources.quests());
    const questsAll = todoSource.quests();
    // The release todos of every quest, and the change-set groups, by release.
    const releaseTodos = new Map<string, LocatedTodo[]>();
    const changeSets = new Map<string, LocatedTodo>();
    for (const q of questsAll) {
        for (const f of todoSource.todoFileNames(q)) { stampParts.push(`${q}/${f}:${statOf(path.join(sources.questsRoot, q, f))}`); }
        for (const t of resolver.liveEntries(q)) {
            const rel = str(t.entry.release);
            if (!rel) { continue; }
            if (t.entry.group_kind === 'release') { releaseTodos.set(rel, [...(releaseTodos.get(rel) ?? []), t]); }
            if (t.entry.group_kind === 'change_set') { changeSets.set(rel, t); }
        }
    }
    const providerDate = (product: string, version: string): string | undefined => {
        for (const q of questsAll) {
            const p = readQuestProducts(sources.questsRoot, q).find((x) => x.id === product && x.folder);
            if (!p) { continue; }
            const prm = path.join(sources.root, p.folder!, 'releases', version, `${product}.prm.tomspecs.yaml`);
            if (!fs.existsSync(prm)) { return undefined; }
            const read = readPrm(sources.spec, prm);
            return read.ok ? (str(read.view.release.plannedRelease) || str(read.view.release.actualRelease) || undefined) : undefined;
        }
        return undefined;
    };

    const products: ProductView[] = [];
    const listed = new Set<string>();
    for (const quest of [...allQuests].sort()) {
        stampParts.push(`${quest}/quest.yaml:${statOf(path.join(sources.questsRoot, quest, 'quest.yaml'))}`);
        const alive = windows.some((w) => w.activeQuest === quest && isWindowAlive(w, nowMs));
        const laneStates = new Map<string, string>();
        for (const w of windows.filter((x) => x.activeQuest === quest && isWindowAlive(x, nowMs))) {
            for (const r of w.runs ?? []) { laneStates.set(r.run, r.state); }
        }
        for (const p of readQuestProducts(sources.questsRoot, quest)) {
            const ref = `${p.id}@${quest}`;
            listed.add(p.id);
            if (wantProduct && wantProduct !== ref) { continue; }
            if (wantRelease && !wantRelease.startsWith(`${p.id}@`)) { continue; }
            products.push(productView(sources, p, quest, { alive, laneStates, items, events, releaseTodos, changeSets, resolver, providerDate, limit, wantRelease, stampParts }));
        }
    }
    const unknownProducts: ReleaseViewAnswer['unknownProducts'] = [];
    if (!wantProduct && !wantRelease) {
        const byQuest = new Map<string, Array<{ id: string; release: string }>>();
        for (const [rel, todos] of releaseTodos) {
            const product = rel.split('@')[0];
            if (listed.has(product)) { continue; }
            for (const t of todos) {
                if (!allQuests.has(t.quest)) { continue; }
                byQuest.set(t.quest, [...(byQuest.get(t.quest) ?? []), { id: String(t.entry.id), release: rel }]);
            }
        }
        for (const [quest, list] of [...byQuest].sort()) { unknownProducts.push({ quest, releaseTodos: list, mark: 'productUnknown' }); }
    }
    stampParts.push(JSON.stringify(windows.filter((w) => isWindowAlive(w, nowMs)).map((w) => [w.activeQuest, (w.runs ?? []).map((r) => [r.run, r.state])])));
    stampParts.push(JSON.stringify(items));
    stampParts.push(events.length ? `${events.length}:${events[events.length - 1].id}` : '0');
    const stamp = createHash('sha256').update(stampParts.join('\n') + JSON.stringify({ ...opts, since: undefined })).digest('hex').slice(0, 16);
    if (opts.since && opts.since === stamp) { return { stamp, nothingNew: true, products: [], unknownProducts: [] }; }
    return { stamp, products, unknownProducts };
}

interface ProductContext {
    alive: boolean;
    laneStates: Map<string, string>;
    items: ReleaseQueueItem[];
    events: NotificationEvent[];
    releaseTodos: Map<string, LocatedTodo[]>;
    changeSets: Map<string, LocatedTodo>;
    resolver: TodoResolver;
    providerDate(product: string, version: string): string | undefined;
    limit: number | 'all';
    wantRelease?: string;
    stampParts: string[];
}

function productView(sources: ReleaseViewSources, p: QuestProduct, quest: string, ctx: ProductContext): ProductView {
    const marks: ProductMark[] = ctx.alive ? [] : ['windowClosed'];
    const folder = p.folder ? path.join(sources.root, p.folder) : undefined;
    let repository: string | undefined;
    let here = !!folder && fs.existsSync(folder);
    if (folder && !here) {
        const repo = sources.repositoryOf?.(folder);
        if (repo && !repo.cloned) { marks.push('notOnThisMachine'); repository = repo.path; }
    }
    if (folder && here && fs.existsSync(path.join(folder, 'documents')) && !fs.existsSync(path.join(folder, 'releases'))) { marks.push('notMigrated'); here = false; }
    const versions = new Set<string>();
    const releasesDir = folder ? path.join(folder, 'releases') : undefined;
    if (here && releasesDir) { for (const v of listDir(releasesDir)) { if (/^\d+\.\d+\.\d+/.test(v)) { versions.add(v); } } }
    for (const rel of [...ctx.releaseTodos.keys(), ...ctx.changeSets.keys()]) {
        if (rel.startsWith(`${p.id}@`)) { versions.add(rel.slice(p.id.length + 1)); }
    }
    const models: ReleaseModel[] = [];
    for (const version of [...versions].sort(compareVersions).reverse()) {
        const ref = `${p.id}@${version}`;
        if (ctx.wantRelease && ctx.wantRelease !== ref) { continue; }
        models.push(releaseModel(sources, p, quest, version, here && releasesDir ? path.join(releasesDir, version) : undefined, marks, ctx));
    }
    const released = models.filter((m) => m.status === 'released');
    return {
        ref: `${p.id}@${quest}`, product: p.id, quest, name: p.name, ...(p.folder ? { folder: p.folder } : {}), projects: p.projects ?? [], marks,
        ...(repository ? { repository } : {}),
        inWork: models.filter((m) => m.status === 'inWork'),
        planned: models.filter((m) => m.status === 'planned'),
        released: ctx.limit === 'all' ? released : released.slice(0, ctx.limit),
        releasedTotal: released.length,
    };
}

function releaseModel(sources: ReleaseViewSources, p: QuestProduct, quest: string, version: string, folder: string | undefined, productMarks: ProductMark[], ctx: ProductContext): ReleaseModel {
    const ref = `${p.id}@${version}`;
    const marks: ReleaseMark[] = [];
    if (productMarks.includes('windowClosed')) { marks.push('windowClosed'); }
    if (productMarks.includes('notOnThisMachine')) { marks.push('notOnThisMachine'); }
    let prm: ReleasePrmView | undefined;
    let prmError: ReleaseModel['prmError'];
    const prmFile = folder ? path.join(folder, `${p.id}.prm.tomspecs.yaml`) : undefined;
    const folderHere = !!folder && fs.existsSync(folder);
    if (prmFile && folderHere) {
        ctx.stampParts.push(`${prmFile}:${statOf(prmFile)}`);
        const read = readPrm(sources.spec, prmFile);
        if (read.ok) { prm = read.view; } else { prmError = { message: read.message, findings: read.findings }; }
    } else {
        marks.push('prmUnavailable');
    }
    const todo = (ctx.releaseTodos.get(ref) ?? []).find((t) => t.quest === quest) ?? (ctx.releaseTodos.get(ref) ?? [])[0];
    const facts = todo ? releaseTodoFacts(sources, ctx.resolver, todo) : undefined;
    const prmStatus = str(prm?.release.status) || undefined;
    const changeSet = ctx.changeSets.get(ref);
    const status: ReleaseModel['status'] = prmStatus === 'released' || prmStatus === 'withdrawn' ? 'released'
        : prmStatus === 'planned' || (!prmStatus && !todo && !!changeSet) ? 'planned' : 'inWork';
    if (status === 'inWork' && !todo) { marks.push('noReleaseTodo'); }
    if (facts?.processProblem) { marks.push('noProcess'); }
    const lane = facts?.process?.run && facts.process.run !== 'default' ? facts.process.run : safeLane(p.id, version);
    const refs = new Set(facts?.todoRefs ?? []);
    const items = ctx.items.filter((it) => (it.quest === undefined || it.quest === quest) && (it.run === lane || it.todos.some((t) => refs.has(t.includes('/') ? t : `${quest}/${t}`))));
    const openAsks = openAsksOf(ctx.events, quest, lane);
    const laneState = ctx.laneStates.get(lane);
    const results = folderHere ? checkResults(folder!) : [];
    for (const r of results) { ctx.stampParts.push(`${r.file}:${statOf(r.file)}`); }
    const { light, reasons } = status === 'released'
        ? (prmError ? { light: 'error' as const, reasons: [`its PRM ${prmError.message}`] } : { light: 'idle' as const, reasons: [`${prmStatus}`] })
        : lightOf({ ...(prmError ? { prmError: prmError.message } : {}), prm, facts, lane, laneState, items, openAsks });
    const atRiskReasons = status === 'released' ? [] : riskOf(prm, facts?.process, (d) => {
        const pr = str(d.providerRelease);
        const at = pr.indexOf('@');
        return at > 0 ? ctx.providerDate(pr.slice(0, at), pr.slice(at + 1)) : undefined;
    });
    return {
        ref, product: p.id, quest, version, status, ...(prmStatus ? { prmStatus } : {}), ...(folderHere ? { folder: folder! } : {}),
        light, reasons, atRisk: atRiskReasons.length > 0, atRiskReasons, marks,
        ...(prm ? { prm } : {}), ...(prmError ? { prmError } : {}),
        ...(todo ? {
            releaseTodo: {
                id: String(todo.entry.id), title: str(todo.entry.title), status: str(todo.entry.status),
                ...(facts?.process ? { process: facts.process } : {}), ...(facts?.processProblem ? { processProblem: facts.processProblem } : {}),
            },
        } : {}),
        phaseTodos: facts?.phaseTodos ?? [],
        ...(changeSet ? { changeSetGroup: { id: String(changeSet.entry.id), members: Array.isArray(changeSet.entry.comprised_of) ? (changeSet.entry.comprised_of as unknown[]).map(String) : [] } } : {}),
        results,
        ...(laneState ? { laneState } : {}),
    };
}

/** The release lane's name, or `rel-…` unknown when the product or version does not fit one. */
function safeLane(product: string, version: string): string {
    try { return releaseRunName(product, version); } catch { return `rel-${product}-${version}`; }
}

/** The asks of `quest`'s lane `run` opened and not closed (the notification log). */
function openAsksOf(events: NotificationEvent[], quest: string, run: string): number {
    const open = new Set<string>();
    for (const e of events) {
        if (e.quest !== quest || e.run !== run) { continue; }
        const key = e.user?.key ?? e.id;
        if (e.type === 'askOpened') { open.add(key); }
        if (e.type === 'askClosed') { open.delete(key); }
    }
    return open.size;
}
