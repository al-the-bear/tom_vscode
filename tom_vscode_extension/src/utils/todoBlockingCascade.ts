/**
 * Blocked todos follow their blockers (vscimpb121): when a todo's status
 * crosses between done (completed / cancelled) and not done, the live todos in
 * every quest that name it in `blocked_by` follow:
 *
 *   - the blocker is done now: a dependent that is `blocked` and whose every
 *     condition is met becomes `not-started` (`decision-needed` while it has
 *     open decisions);
 *   - the blocker is not done any more: a dependent that is `not-started` or
 *     `decision-needed` goes back to `blocked`. In-progress, completed,
 *     cancelled and waiting-for-repeat dependents are left alone.
 *
 * "Met" is what `_bin/check_todo_blocks.py` reads: a `blocked_by` entry names
 * a todo that exists — live or archived / deleted, in its quest — and is
 * completed or cancelled (an unknown id, or a bare quest name, is not met); a
 * `blocked_until` condition `<package> >= <x.y.z>` (or `>`) is met when
 * pub.dev's latest version satisfies it (not reachable: not met). Each change
 * adds a dated line to the dependent's notes.
 *
 * **A blocker that is done leaves the `blocked_by` lists.** When a todo goes to
 * completed (or cancelled), every live todo of every quest that names it in
 * `blocked_by` loses that entry, whatever its own status ({@link
 * blockerRemovals}); the notes line names what was removed. So `blocked_by`
 * holds only what still blocks, and a todo reopened later blocks only the
 * dependents that still name it.
 *
 * Only a crossing triggers it, so the dependents' own changes (blocked ↔
 * not-started) start no further cascade. The hook runs after every write of a
 * live quest todo file (the after-write hook of utils/todoFileWrites.ts): the todo panel,
 * the todo editor, the todo tools, archiving and the queue alike.
 *
 * The rule ({@link cascadeDecisions}) is pure; the rest reads and writes files.
 */

import * as fs from 'fs';
import * as https from 'https';
import * as path from 'path';
import { relativeInside } from './pathCompare';
import { isMap, isSeq, parse, type YAMLMap } from 'yaml';
import { isArchivedOrDeletedTodoFile, isSuggestedTodoFile } from './todoArchiveNames';
import { liveQuestTodoFiles, type PomContext } from 'tom_aiom_ts_api';
import { pomContextForAi } from './pomContext';
import { setAfterTodoWriteHook, writeTodoFileText } from './todoFileWrites';
import { loadTodoYaml, todoYamlText } from './todoYamlDocument';
import { emitNotifications } from '../services/notificationLog';
import { groupDecisions, partOfRefs, type GroupRecord } from './todoGroups';
import { TodoResolver, type TodoSource } from './todoResolver';

export const DONE_STATUSES: ReadonlySet<string> = new Set(['completed', 'cancelled']);

/** Statuses a re-block applies to; the others are left alone (user decision a1). */
const REBLOCKABLE: ReadonlySet<string> = new Set(['not-started', 'decision-needed']);

export function isDone(status: string | undefined): boolean {
    return !!status && DONE_STATUSES.has(status.trim().toLowerCase());
}

/** A live todo that may depend on others. */
export interface DependentTodo {
    quest: string;
    id: string;
    status: string;
    blockedBy: string[];
    blockedUntil: string[];
    /** Has decisions without an answer. */
    openDecisions: boolean;
}

/** A todo whose status crossed between done and not done. */
export interface StatusCrossing {
    quest: string;
    id: string;
    /** Its status now. */
    status: string;
}

/** The status of a todo of a quest, live or archived / deleted; undefined when it exists nowhere. */
export type StatusLookup = (quest: string, id: string) => string | undefined;
/** pub.dev's latest version of a package; undefined when it is not known (not reachable, not fetched yet). */
export type VersionLookup = (pkg: string) => string | undefined;

export type Verdict = 'met' | 'open' | 'unknown';

/** Where a `blocked_by` entry written in `ownQuest` points: `{quest, id}`, or undefined for prose (a bare quest name). */
export function blockerOf(entry: string, ownQuest: string, quests: ReadonlySet<string>): { quest: string; id: string } | undefined {
    const value = entry.trim();
    const slash = value.indexOf('/');
    if (slash > 0) { return { quest: value.slice(0, slash), id: value.slice(slash + 1) }; }
    if (quests.has(value)) { return undefined; }
    return value ? { quest: ownQuest, id: value } : undefined;
}

/** Is a `blocked_by` entry met (check_todo_blocks' rule)? */
export function blockedByVerdict(entry: string, ownQuest: string, statusOf: StatusLookup, quests: ReadonlySet<string>): Verdict {
    const target = blockerOf(entry, ownQuest, quests);
    if (!target) { return 'open'; }
    const status = statusOf(target.quest, target.id);
    if (status === undefined) { return 'open'; }
    return isDone(status) ? 'met' : 'open';
}

const CONDITION = /^\s*([a-z0-9_]+)\s*(>=|>)\s*(\d+\.\d+\.\d+)\s*$/;

/** A version's numeric key: the first three numbers, build and pre-release dropped. */
export function versionKey(v: string): number[] {
    return (v.split('+')[0].split('-')[0].match(/\d+/g) ?? []).slice(0, 3).map(Number);
}

function compareKeys(a: number[], b: number[]): number {
    for (let i = 0; i < Math.max(a.length, b.length); i++) {
        const d = (a[i] ?? 0) - (b[i] ?? 0);
        if (d) { return d; }
    }
    return 0;
}

/** The package a `blocked_until` condition reads, or undefined when it is not one. */
export function conditionPackage(condition: string): string | undefined {
    return CONDITION.exec(condition)?.[1];
}

/** Is a `blocked_until` condition met by pub.dev's latest version? */
export function blockedUntilVerdict(condition: string, versionOf: VersionLookup): Verdict {
    const m = CONDITION.exec(condition);
    if (!m) { return 'open'; }
    const latest = versionOf(m[1]);
    if (latest === undefined) { return 'unknown'; }
    const c = compareKeys(versionKey(latest), versionKey(m[3]));
    return (m[2] === '>=' ? c >= 0 : c > 0) ? 'met' : 'open';
}

/** Are all of a dependent's conditions met? `unknown` when a version is not known (yet). */
export function allConditionsMet(todo: DependentTodo, statusOf: StatusLookup, versionOf: VersionLookup, quests: ReadonlySet<string>): Verdict {
    let unknown = false;
    for (const b of todo.blockedBy) {
        if (blockedByVerdict(b, todo.quest, statusOf, quests) !== 'met') { return 'open'; }
    }
    for (const c of todo.blockedUntil) {
        const v = blockedUntilVerdict(c, versionOf);
        if (v === 'open') { return 'open'; }
        if (v === 'unknown') { unknown = true; }
    }
    return unknown ? 'unknown' : 'met';
}

/** One status change the cascade makes. */
export interface BlockDecision {
    quest: string;
    id: string;
    from: string;
    to: string;
    /** The notes line (without the date). */
    note: string;
}

/**
 * The status changes that follow `crossings` (pure). A dependent waiting only
 * for an unknown version is reported in `pendingVersions` (packages to fetch),
 * not changed.
 */
export function cascadeDecisions(
    crossings: readonly StatusCrossing[],
    dependents: readonly DependentTodo[],
    statusOf: StatusLookup,
    versionOf: VersionLookup,
    quests: ReadonlySet<string>,
): { decisions: BlockDecision[]; pendingVersions: string[] } {
    const decisions: BlockDecision[] = [];
    const pending = new Set<string>();
    const seen = new Set<string>();
    for (const dep of dependents) {
        const key = `${dep.quest}/${dep.id}`;
        if (seen.has(key)) { continue; }
        const status = dep.status.trim().toLowerCase();
        const naming = crossings.filter((c) => dep.blockedBy.some((b) => {
            const t = blockerOf(b, dep.quest, quests);
            return !!t && t.quest === c.quest && t.id === c.id;
        }));
        if (!naming.length) { continue; }
        const ref = (c: StatusCrossing) => (c.quest === dep.quest ? c.id : `${c.quest}/${c.id}`);
        const reopened = naming.find((c) => !isDone(c.status));
        if (reopened) {
            if (REBLOCKABLE.has(status)) {
                seen.add(key);
                decisions.push({ quest: dep.quest, id: dep.id, from: status, to: 'blocked', note: `blocked again: ${ref(reopened)} is ${reopened.status}` });
            }
            continue;
        }
        if (status !== 'blocked') { continue; }
        const verdict = allConditionsMet(dep, statusOf, versionOf, quests);
        if (verdict === 'unknown') {
            for (const c of dep.blockedUntil) { const p = conditionPackage(c); if (p && versionOf(p) === undefined) { pending.add(p); } }
            continue;
        }
        if (verdict !== 'met') { continue; }
        seen.add(key);
        decisions.push({
            quest: dep.quest, id: dep.id, from: status, to: dep.openDecisions ? 'decision-needed' : 'not-started',
            note: `unblocked by ${naming.map(ref).join(', ')}`,
        });
    }
    return { decisions, pendingVersions: [...pending].sort() };
}

/** The `blocked_by` entries a done blocker leaves. */
export interface BlockerRemoval {
    quest: string;
    id: string;
    /** The entries to remove, as written. */
    entries: string[];
}

/**
 * The `blocked_by` entries to remove after `crossings` (pure): for every
 * crossing into done (completed or cancelled), the entry naming it in each
 * dependent, whatever the dependent's status.
 */
export function blockerRemovals(crossings: readonly StatusCrossing[], dependents: readonly DependentTodo[], quests: ReadonlySet<string>): BlockerRemoval[] {
    const done = crossings.filter((c) => isDone(c.status));
    if (!done.length) { return []; }
    const out: BlockerRemoval[] = [];
    for (const dep of dependents) {
        const entries = dep.blockedBy.filter((b) => {
            const t = blockerOf(b, dep.quest, quests);
            return !!t && done.some((c) => c.quest === t.quest && c.id === t.id);
        });
        if (entries.length) { out.push({ quest: dep.quest, id: dep.id, entries }); }
    }
    return out;
}

/** A change the version check makes to one todo: its met `blocked_until` conditions removed, maybe released. */
export interface VersionRelease {
    quest: string;
    id: string;
    from: string;
    /** The new status: `from` when the todo is only cleaned (it still waits for something else, or is not blocked). */
    to: string;
    /** The conditions met, as written: they leave `blocked_until`. */
    met: string[];
    /** The notes line (without the date): `unblocked: tom_build_kit 1.122.0 ≥ 1.121.0`. */
    note: string;
}

/** `tom_build_kit 1.122.0 ≥ 1.121.0`: a met condition with the version that meets it. */
function metLabel(condition: string, versionOf: VersionLookup): string {
    const m = CONDITION.exec(condition);
    return m ? `${m[1]} ${versionOf(m[1])} ${m[2] === '>' ? '>' : '≥'} ${m[3]}` : condition.trim();
}

/**
 * What the version check changes (pure; the rule `todos.blocks` reads the same): every live todo that is not done
 * and names a `blocked_until` condition met now loses it, whatever its status — as a done blocker leaves
 * `blocked_by`. A `blocked` todo whose every condition is met then (its `blocked_by` entries included,
 * {@link allConditionsMet}) becomes `not-started`, or `decision-needed` with open decisions. A condition whose
 * version is not known (pub.dev not reached, a package not on pub.dev) is never met: it changes nothing.
 */
export function versionReleases(
    todos: readonly DependentTodo[],
    statusOf: StatusLookup,
    versionOf: VersionLookup,
    quests: ReadonlySet<string>,
): VersionRelease[] {
    const out: VersionRelease[] = [];
    for (const t of todos) {
        const status = t.status.trim().toLowerCase();
        if (isDone(status)) { continue; }
        const met = t.blockedUntil.filter((c) => blockedUntilVerdict(c, versionOf) === 'met');
        if (!met.length) { continue; }
        const left: DependentTodo = { ...t, blockedUntil: t.blockedUntil.filter((c) => !met.includes(c)) };
        const labels = met.map((c) => metLabel(c, versionOf)).join(', ');
        if (status === 'blocked' && allConditionsMet(left, statusOf, versionOf, quests) === 'met') {
            out.push({ quest: t.quest, id: t.id, from: status, to: t.openDecisions ? 'decision-needed' : 'not-started', met, note: `unblocked: ${labels}` });
        } else {
            out.push({ quest: t.quest, id: t.id, from: status, to: status, met, note: `blocked_until met: ${labels}` });
        }
    }
    return out;
}

/** The todos whose status crossed between done and not done in one file write (pure). */
export function crossingsOfWrite(quest: string, beforeText: string | undefined, afterText: string | undefined): StatusCrossing[] {
    const statuses = (text: string | undefined): Map<string, string> => {
        const out = new Map<string, string>();
        if (!text) { return out; }
        let data: unknown;
        try { data = parse(text); } catch { return out; }
        const todos = (data as { todos?: unknown } | null)?.todos;
        if (!Array.isArray(todos)) { return out; }
        for (const t of todos) {
            const r = t as Record<string, unknown> | null;
            if (r && typeof r.id === 'string' && r.id) { out.set(r.id, typeof r.status === 'string' ? r.status : ''); }
        }
        return out;
    };
    const before = statuses(beforeText);
    const after = statuses(afterText);
    const out: StatusCrossing[] = [];
    for (const [id, status] of after) {
        const was = before.get(id);
        if (was === undefined) { continue; }
        if (isDone(was) !== isDone(status)) { out.push({ quest, id, status }); }
    }
    return out;
}

// ============================================================================
// Files
// ============================================================================

interface LoadedTodo { file: string; dependent: DependentTodo }

function strings(value: unknown): string[] {
    return Array.isArray(value) ? value.filter((v): v is string => typeof v === 'string' && v.trim() !== '').map((v) => v.trim()) : [];
}

export function hasOpenDecisions(value: unknown): boolean {
    return Array.isArray(value) && value.some((d) => {
        const dec = (d as { decision?: unknown } | null)?.decision;
        return !(typeof dec === 'string' && dec.trim());
    });
}

/** Parsed todo files by path, kept while the file's mtime and size are unchanged (archives are large and rarely change). */
const parsedTodoFiles = new Map<string, { mtimeNs: bigint; size: bigint; todos: Array<Record<string, unknown>> }>();

function readTodos(file: string): Array<Record<string, unknown>> {
    try {
        // Nanosecond mtime and size: a same-size rewrite within one millisecond still reads fresh.
        const st = fs.statSync(file, { bigint: true });
        const hit = parsedTodoFiles.get(file);
        if (hit && hit.mtimeNs === st.mtimeNs && hit.size === st.size) { return hit.todos; }
        const data = parse(fs.readFileSync(file, 'utf8')) as { todos?: unknown } | null;
        const todos = Array.isArray(data?.todos) ? (data!.todos as Array<Record<string, unknown>>).filter((t) => t && typeof t.id === 'string') : [];
        parsedTodoFiles.set(file, { mtimeNs: st.mtimeNs, size: st.size, todos });
        return todos;
    } catch { return []; }
}

/** Every quest's todo statuses, live first, then archived and deleted (a live status wins). */
export function questStatusIndex(questsRoot: string): { statusOf: StatusLookup; quests: Set<string> } {
    const byQuest = new Map<string, Map<string, string>>();
    let dirs: fs.Dirent[] = [];
    try { dirs = fs.readdirSync(questsRoot, { withFileTypes: true }); } catch { /* none */ }
    for (const d of dirs) {
        if (!d.isDirectory()) { continue; }
        const map = new Map<string, string>();
        let names: string[] = [];
        try { names = fs.readdirSync(path.join(questsRoot, d.name)).filter((n) => n.endsWith('.todo.yaml') && !isSuggestedTodoFile(n)); } catch { /* none */ }
        const ordered = [...names.filter((n) => !isArchivedOrDeletedTodoFile(n)), ...names.filter((n) => isArchivedOrDeletedTodoFile(n))];
        for (const n of ordered) {
            for (const t of readTodos(path.join(questsRoot, d.name, n))) {
                if (!map.has(t.id as string)) { map.set(t.id as string, typeof t.status === 'string' ? t.status : ''); }
            }
        }
        byQuest.set(d.name, map);
    }
    return { statusOf: (quest, id) => byQuest.get(quest)?.get(id), quests: new Set(byQuest.keys()) };
}

function liveDependents(questsRoot: string): LoadedTodo[] {
    const out: LoadedTodo[] = [];
    for (const file of liveQuestTodoFiles(pomContextForAi(path.dirname(questsRoot)))) {
        const quest = path.basename(path.dirname(file));
        for (const t of readTodos(file)) {
            const blockedBy = strings(t.blocked_by);
            if (!blockedBy.length) { continue; }
            out.push({ file, dependent: {
                quest, id: t.id as string, status: typeof t.status === 'string' ? t.status : '',
                blockedBy, blockedUntil: strings(t.blocked_until), openDecisions: hasOpenDecisions(t.decisions),
            } });
        }
    }
    return out;
}

// pub.dev versions, cached for ten minutes (the rule `todos.blocks` reads the same source).
const VERSION_TTL_MS = 10 * 60_000;

/** What is known of a package's latest version on pub.dev. */
export interface VersionAnswer {
    /** pub.dev's latest version; undefined when it is not known. */
    version?: string;
    /** Why it is not known: `not on pub.dev` (no such package there), `pub.dev not reachable`. */
    reason?: string;
    /** When it was checked (ms since the epoch). */
    checkedAt: number;
}

/** What a fetcher answers: the version, nothing (not known), or the version or the reason it is not known. */
export type VersionFetchResult = string | undefined | { version?: string; reason?: string };

const versionCache = new Map<string, VersionAnswer>();
let versionFetcher: (pkg: string) => Promise<VersionFetchResult> = fetchLatestOnPub;

function cachedVersion(pkg: string): string | undefined {
    const hit = versionCache.get(pkg);
    return hit && Date.now() - hit.checkedAt < VERSION_TTL_MS ? hit.version : undefined;
}

/** The last answer for `pkg`, whatever its age (what the views show next to a version blocker); undefined before any check. */
export function versionInfo(pkg: string): VersionAnswer | undefined {
    return versionCache.get(pkg);
}

/** The latest version known for `pkg`, whatever its age: a version does not go back, so a met condition stays met. */
export function knownVersion(pkg: string): string | undefined {
    return versionCache.get(pkg)?.version;
}

function fetchLatestOnPub(pkg: string): Promise<VersionFetchResult> {
    return new Promise((resolve) => {
        const req = https.get(`https://pub.dev/api/packages/${encodeURIComponent(pkg)}`, { timeout: 15_000 }, (res) => {
            let body = '';
            res.on('data', (c) => { body += c; });
            res.on('end', () => {
                // Why: a package pub.dev does not have (npm, local only) is never met; saying so is not "not reachable".
                if (res.statusCode === 404) { resolve({ reason: 'not on pub.dev' }); return; }
                try {
                    const version = (JSON.parse(body) as { latest?: { version?: string } }).latest?.version;
                    resolve(version ? { version } : { reason: `pub.dev answered ${res.statusCode ?? '?'} without a version` });
                } catch { resolve({ reason: `pub.dev answered ${res.statusCode ?? '?'}` }); }
            });
        });
        req.on('error', () => resolve({ reason: 'pub.dev not reachable' }));
        req.on('timeout', () => { req.destroy(); resolve({ reason: 'pub.dev not reachable' }); });
    });
}

async function fetchOne(pkg: string): Promise<VersionAnswer> {
    let result: VersionFetchResult;
    try { result = await versionFetcher(pkg); } catch { result = { reason: 'pub.dev not reachable' }; }
    const answer: VersionAnswer = typeof result === 'string' ? { version: result, checkedAt: Date.now() }
        : result ? { ...(result.version ? { version: result.version } : {}), ...(result.reason ? { reason: result.reason } : {}), checkedAt: Date.now() }
            : { reason: 'pub.dev not reachable', checkedAt: Date.now() };
    if (!answer.version && !answer.reason) { answer.reason = 'pub.dev not reachable'; }
    // A failed check keeps the version known before (it does not go back), with the reason of this check.
    const before = versionCache.get(pkg);
    if (!answer.version && before?.version) { answer.version = before.version; }
    versionCache.set(pkg, answer);
    return answer;
}

/**
 * Fetch the latest versions of `pkgs`, once each: `fresh` fetches every one (Check now), else only those not
 * checked in the last ten minutes. Answers every package's answer.
 */
export async function fetchVersions(pkgs: readonly string[], opts: { fresh?: boolean } = {}): Promise<Map<string, VersionAnswer>> {
    const out = new Map<string, VersionAnswer>();
    for (const p of [...new Set(pkgs)]) {
        const hit = versionCache.get(p);
        out.set(p, !opts.fresh && hit && Date.now() - hit.checkedAt < VERSION_TTL_MS ? hit : await fetchOne(p));
    }
    return out;
}

/** One `blocked_until` condition as the views show it. */
export interface VersionBlockStatus {
    condition: string;
    verdict: Verdict;
    /** The package it reads; undefined for a condition outside the `<package> >= <x.y.z>` form. */
    package?: string;
    /** The version it asks for, and its operator. */
    min?: string;
    op?: string;
    /** The latest version known, the reason it is not known, when it was checked (ISO). */
    version?: string;
    reason?: string;
    checkedAt?: string;
}

/** The status of each condition from what is known now (no fetch). */
export function versionBlockStatuses(conditions: readonly string[]): VersionBlockStatus[] {
    return conditions.map((condition) => {
        const m = CONDITION.exec(condition);
        if (!m) { return { condition, verdict: 'open' as Verdict, reason: 'not a `<package> >= <x.y.z>` condition' }; }
        const info = versionCache.get(m[1]);
        return {
            condition, package: m[1], op: m[2], min: m[3],
            verdict: blockedUntilVerdict(condition, knownVersion),
            ...(info?.version ? { version: info.version } : {}),
            ...(info?.reason ? { reason: info.reason } : {}),
            ...(info ? { checkedAt: new Date(info.checkedAt).toISOString() } : {}),
        };
    });
}

/** `blocked until tom_build_kit ≥ 1.121.0 — now 1.122.0 ✓ (checked 12:40)`: one condition as a line of text. */
export function versionBlockText(s: VersionBlockStatus, now: Date = new Date()): string {
    const cond = s.package ? `${s.package} ${s.op === '>' ? '>' : '≥'} ${s.min}` : s.condition.trim();
    const state = s.version
        ? `now ${s.version} ${s.verdict === 'met' ? '✓' : '✗'}${s.reason ? ` (last check: ${s.reason})` : ''}`
        : s.reason ?? 'not checked yet';
    return `blocked until ${cond} — ${state}${s.checkedAt ? ` (checked ${checkTimeLabel(s.checkedAt, now)})` : ''}`;
}

/**
 * A condition as the block state reads it (utils/todoBlockState.ts `UntilStatus`): its verdict from the versions known
 * now and its line of text; a condition whose version is not known yet asks the version check for a round.
 */
export function untilStatusNow(condition: string): { verdict: Verdict; text: string } {
    const [st] = versionBlockStatuses([condition]);
    if (st.verdict === 'unknown' && !st.reason) { requestVersionCheck(); }
    return { verdict: st.verdict, text: versionBlockText(st) };
}

/** A check time as `HH:MM`, with the date when it is not today. */
export function checkTimeLabel(iso: string, now: Date = new Date()): string {
    const d = new Date(iso);
    const pad = (n: number) => String(n).padStart(2, '0');
    const time = `${pad(d.getHours())}:${pad(d.getMinutes())}`;
    return d.toDateString() === now.toDateString() ? time : `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${time}`;
}

/**
 * The verdict of each `blocked_until` condition (the todo panel's ✓ / ✗): pub.dev's latest versions, fetched (at most
 * once per package in ten minutes, `fresh`: now) and cached; `unknown` when pub.dev cannot be reached.
 */
export async function blockedUntilVerdicts(conditions: readonly string[], opts: { fresh?: boolean } = {}): Promise<Record<string, Verdict>> {
    await fetchVersions(conditions.map(conditionPackage).filter((p): p is string => !!p), opts);
    return Object.fromEntries(conditions.map((c) => [c, blockedUntilVerdict(c, knownVersion)]));
}

/** For tests: replace how a package's latest version is fetched (undefined restores pub.dev), and empty the cache. */
export function setVersionFetcherForTest(fetcher: ((pkg: string) => Promise<VersionFetchResult>) | undefined): void {
    versionFetcher = fetcher ?? fetchLatestOnPub;
    versionCache.clear();
}

let applying = false;
let lastRun: Promise<void> = Promise.resolve();

/** Resolves once the version fetches started by earlier writes have been applied (for tests). */
export function blockingCascadeSettled(): Promise<void> { return lastRun; }

/** A status change the cascade writes into a live todo file; `removeBlockedBy`: entries taken out of its `blocked_by` (alone when `to` is `from`). */
interface StatusWrite { quest: string; id: string; from: string; to: string; note: string; removeBlockedBy?: string[]; removeBlockedUntil?: string[]; completedBy?: string }

/** The live todos naming another in `comprised_of` (any status), with their files. */
function liveGroups(questsRoot: string): Array<{ file: string; group: GroupRecord }> {
    const out: Array<{ file: string; group: GroupRecord }> = [];
    for (const file of liveQuestTodoFiles(pomContextForAi(path.dirname(questsRoot)))) {
        const quest = path.basename(path.dirname(file));
        for (const t of readTodos(file)) {
            const comprisedOf = strings(t.comprised_of);
            if (!comprisedOf.length) { continue; }
            out.push({ file, group: { scopeKey: `quest:${quest}`, quest, id: t.id as string, status: typeof t.status === 'string' ? t.status : '', comprisedOf } });
        }
    }
    return out;
}

/** A member of a group as the todo panel lists it (vscimpb126). */
export interface GroupMemberInfo {
    /** As written in `comprised_of`. */
    ref: string;
    quest: string;
    id: string;
    title?: string;
    status?: string;
    /** The member exists (live, else archived / deleted). */
    found: boolean;
}

/**
 * What the todo panel shows of todo groups (vscimpb126), read once per list:
 * each todo's `part_of`, and each group's members with their title and status
 * (live first, else archived / deleted), in `comprised_of` order.
 */
export function groupListInfo(questsRoot: string): {
    partOf(quest: string, id: string): string[];
    members(quest: string, comprisedOf: readonly string[]): GroupMemberInfo[];
} {
    const groups = liveGroups(questsRoot).map((g) => g.group);
    const byQuest = new Map<string, Map<string, { title?: string; status?: string; ref?: string }>>();
    // A member that is a reference entry is shown as its record (tom_todo_model 7), read through the resolver.
    let resolver: TodoResolver | undefined;
    const source: TodoSource = {
        quests: () => { try { return fs.readdirSync(questsRoot).filter((q) => !q.startsWith('.')); } catch { return []; } },
        todoFileNames: (quest) => { try { return fs.readdirSync(path.join(questsRoot, quest)).filter((n) => n.endsWith('.todo.yaml') && !isSuggestedTodoFile(n)); } catch { return []; } },
        readTodoFile: (quest, name) => { try { return fs.readFileSync(path.join(questsRoot, quest, name), 'utf8'); } catch { return undefined; } },
    };
    const questTodos = (quest: string): Map<string, { title?: string; status?: string; ref?: string }> => {
        let map = byQuest.get(quest);
        if (map) { return map; }
        map = new Map();
        let names: string[] = [];
        try { names = fs.readdirSync(path.join(questsRoot, quest)).filter((n) => n.endsWith('.todo.yaml') && !isSuggestedTodoFile(n)); } catch { /* no such quest */ }
        const ordered = [...names.filter((n) => !isArchivedOrDeletedTodoFile(n)), ...names.filter((n) => isArchivedOrDeletedTodoFile(n))];
        for (const n of ordered) {
            for (const t of readTodos(path.join(questsRoot, quest, n))) {
                if (map.has(t.id as string)) { continue; }
                const title = typeof t.title === 'string' && t.title ? t.title
                    : typeof t.description === 'string' ? t.description.replace(/\s+/g, ' ').trim().slice(0, 60) : undefined;
                map.set(t.id as string, { ...(title ? { title } : {}), ...(typeof t.status === 'string' ? { status: t.status } : {}), ...(typeof t.ref === 'string' ? { ref: t.ref } : {}) });
            }
        }
        byQuest.set(quest, map);
        return map;
    };
    return {
        partOf: (quest, id) => partOfRefs({ scopeKey: `quest:${quest}`, id }, groups),
        members: (quest, comprisedOf) => comprisedOf.map((ref) => {
            const slash = ref.indexOf('/');
            const mq = slash > 0 ? ref.slice(0, slash) : quest;
            const mid = slash > 0 ? ref.slice(slash + 1) : ref;
            let t = questTodos(mq).get(mid);
            if (t?.ref) {
                resolver ??= new TodoResolver(source);
                const record = resolver.resolve(mq, mid).record;
                const entry = record?.entry;
                t = entry ? {
                    ...(typeof entry.title === 'string' && entry.title ? { title: entry.title } : {}),
                    ...(typeof entry.status === 'string' ? { status: entry.status } : {}),
                } : undefined;
            }
            return { ref, quest: mq, id: mid, ...(t?.title ? { title: t.title } : {}), ...(t?.status ? { status: t.status } : {}), found: !!t };
        }),
    };
}

/**
 * The `part_of` of todo `id` of `quest` (vscimpb125): the live group todos
 * whose `comprised_of` names it, as their id in the same quest or
 * `<quest>/<id>` from another. Derived on read, never stored.
 */
export function todoPartOf(questsRoot: string, quest: string, id: string): string[] {
    return partOfRefs({ scopeKey: `quest:${quest}`, id }, liveGroups(questsRoot).map((g) => g.group));
}

/** Write `changes` (status, a notes line, `updated`; a completion's `completed_date`) into their live files. */
function writeStatusChanges(changes: readonly StatusWrite[], fileOf: ReadonlyMap<string, string>, today: string, context: PomContext): void {
    const byFile = new Map<string, StatusWrite[]>();
    for (const d of changes) {
        const f = fileOf.get(`${d.quest}/${d.id}`);
        if (f) { byFile.set(f, [...(byFile.get(f) ?? []), d]); }
    }
    applying = true;
    try {
        for (const [file, list] of byFile) {
            const doc = loadTodoYaml(file);
            const todos = doc.get('todos', true);
            if (!isSeq(todos)) { continue; }
            for (const node of todos.items) {
                if (!isMap(node)) { continue; }
                const map = node as YAMLMap;
                const d = list.find((x) => x.id === map.get('id'));
                if (!d) { continue; }
                if (d.removeBlockedBy?.length) {
                    const kept = strings((map.toJSON() as Record<string, unknown>).blocked_by).filter((e) => !d.removeBlockedBy!.includes(e));
                    if (kept.length) { map.set('blocked_by', doc.createNode(kept)); } else { map.delete('blocked_by'); }
                }
                if (d.removeBlockedUntil?.length) {
                    const kept = strings((map.toJSON() as Record<string, unknown>).blocked_until).filter((e) => !d.removeBlockedUntil!.includes(e));
                    if (kept.length) { map.set('blocked_until', doc.createNode(kept)); } else { map.delete('blocked_until'); }
                }
                if (d.to !== d.from) { map.set('status', d.to); }
                if (d.to === 'completed') { map.set('completed_date', today); if (d.completedBy) { map.set('completed_by', d.completedBy); } }
                if (d.from === 'completed' && d.to !== 'completed') { map.delete('completed_date'); map.delete('completed_by'); }
                const notes = map.get('notes');
                const line = `${today}: ${d.note}.`;
                map.set('notes', typeof notes === 'string' && notes.trim() ? `${notes.replace(/\s+$/, '')}\n\n${line}` : line);
                map.set('updated', today);
            }
            writeTodoFileText(file, todoYamlText(doc), context);
        }
    } finally {
        applying = false;
    }
}

let groupCompletedHook: ((quest: string, id: string) => void) | undefined;

/** Register what follows a group the members completed: its `on_done` (questTodoManager). */
export function setGroupCompletedHook(hook: ((quest: string, id: string) => void) | undefined): void {
    groupCompletedHook = hook;
}

/** How many levels of groups of groups one write follows. */
const GROUP_ROUNDS = 8;

/**
 * Apply the status changes that follow `crossings`: first the groups naming
 * a crossed todo (vscimpb125; a group's own change is a crossing too, so
 * groups of groups follow, up to {@link GROUP_ROUNDS} levels), then the todos
 * blocked by any of them (vscimpb121). Answers the blocking rule's changes.
 */
export function applyBlockingCascade(crossings: readonly StatusCrossing[], questsRoot: string, today = new Date().toISOString().slice(0, 10)): BlockDecision[] {
    if (!crossings.length || applying) { return []; }

    // 1. Groups follow their members.
    const all: StatusCrossing[] = [...crossings];
    let round: StatusCrossing[] = [...crossings];
    for (let i = 0; i < GROUP_ROUNDS && round.length; i++) {
        const { statusOf } = questStatusIndex(questsRoot);
        const groups = liveGroups(questsRoot);
        const changes = groupDecisions(round, groups.map((g) => g.group), statusOf);
        if (!changes.length) { break; }
        writeStatusChanges(changes, new Map(groups.map((g) => [`${g.group.quest}/${g.group.id}`, g.file])), today, pomContextForAi(path.dirname(questsRoot)));
        emitNotifications(changes.map((d) => ({
            type: 'todoChanged' as const,
            todo: { id: d.id, quest: d.quest, fields: [{ field: 'status', old: d.from, new: d.to }] },
            who: { kind: 'extension' as const, label: 'todo groups follow their members' },
        })));
        for (const d of changes) {
            if (d.to === 'completed') { try { groupCompletedHook?.(d.quest, d.id); } catch { /* never fails the write */ } }
        }
        round = changes.map((d) => ({ quest: d.quest, id: d.id, status: d.to })).filter((c) => isDone(c.status) !== isDone(changes.find((d) => d.id === c.id && d.quest === c.quest)!.from));
        all.push(...round);
    }

    // 2. Blocked todos follow their blockers, the groups' changes included.
    const { statusOf, quests } = questStatusIndex(questsRoot);
    const loaded = liveDependents(questsRoot);
    const { decisions, pendingVersions } = cascadeDecisions(all, loaded.map((l) => l.dependent), statusOf, cachedVersion, quests);
    if (pendingVersions.length) {
        // Fetch the versions, then judge again (only these crossings, only blocked dependents change).
        lastRun = lastRun.then(async () => {
            const answers = await fetchVersions(pendingVersions);
            // Why: judged again only when a version became known — a package pub.dev cannot answer would else be
            // fetched again without end. What stays unknown is left to the version check's rounds.
            if ([...answers.values()].some((a) => a.version !== undefined)) { applyBlockingCascade(all, questsRoot, today); }
        }).catch(() => undefined);
    }
    // 3. A blocker that is done leaves the `blocked_by` lists (with the status change of the same todo, in one write).
    // A blocked dependent whose release still waits for a version keeps its entries until that is known: the
    // run after the fetch judges it by them (and removes them then).
    const settled = loaded.map((l) => l.dependent).filter((d) =>
        !(d.status.trim().toLowerCase() === 'blocked' && allConditionsMet(d, statusOf, cachedVersion, quests) === 'unknown'));
    const removals = blockerRemovals(all, settled, quests);
    const writes: StatusWrite[] = decisions.map((d) => ({ ...d }));
    for (const r of removals) {
        const status = loaded.find((l) => l.dependent.quest === r.quest && l.dependent.id === r.id)!.dependent.status;
        const same = writes.find((w) => w.quest === r.quest && w.id === r.id);
        if (same) {
            same.removeBlockedBy = r.entries;
        } else {
            writes.push({ quest: r.quest, id: r.id, from: status, to: status, note: `no longer blocked by ${r.entries.join(', ')} (done)`, removeBlockedBy: r.entries });
        }
    }
    if (!writes.length) { return []; }
    writeStatusChanges(writes, new Map(loaded.map((l) => [`${l.dependent.quest}/${l.dependent.id}`, l.file])), today, pomContextForAi(path.dirname(questsRoot)));
    // @TOM INFO › NOTIFICATIONS (vscimpb124): the dependents' status changes, done by the extension; then the entries removed.
    if (decisions.length) {
        emitNotifications(decisions.map((d) => ({
            type: 'todoChanged' as const,
            todo: { id: d.id, quest: d.quest, fields: [{ field: 'status', old: d.from, new: d.to }] },
            who: { kind: 'extension' as const, label: 'blocked todos follow their blockers' },
        })));
    }
    if (removals.length) {
        emitNotifications(removals.map((r) => ({
            type: 'todoUpdated' as const,
            todo: { id: r.id, quest: r.quest, fields: [{ field: 'blocked_by', old: r.entries.join(', '), new: '(removed: done)' }] },
            who: { kind: 'extension' as const, label: 'a done blocker leaves blocked_by' },
        })));
    }
    return decisions;
}

// The hook: after a write of a live quest todo file, the dependents of the todos that crossed follow.
setAfterTodoWriteHook((filePath, beforeText, afterText, questsRoot) => {
    if (isArchivedOrDeletedTodoFile(path.basename(filePath))) { return; }
    const rel = relativeInside(filePath, questsRoot);
    if (!rel || rel.length !== 2) { return; }
    const crossings = crossingsOfWrite(rel[0], beforeText, afterText);
    if (crossings.length) { applyBlockingCascade(crossings, questsRoot); }
});

// ============================================================================
// The version check (verblock1): `blocked_until` conditions looked at again
// ============================================================================

/** What one round of the version check did. */
export interface VersionCheckResult {
    /** The quests looked at. */
    quests: string[];
    /** Every package a condition names, with what is known of it now. */
    packages: Record<string, VersionAnswer>;
    /** The todos released (blocked → not-started / decision-needed). */
    released: VersionRelease[];
    /** The todos whose met conditions were only removed. */
    cleaned: VersionRelease[];
}

/** The live todos of `quests` (every quest when undefined) that name a `blocked_until` condition, with their files. */
function liveVersionBlocked(questsRoot: string, quests: ReadonlySet<string> | undefined): LoadedTodo[] {
    const out: LoadedTodo[] = [];
    for (const file of liveQuestTodoFiles(pomContextForAi(path.dirname(questsRoot)))) {
        const quest = path.basename(path.dirname(file));
        if (quests && !quests.has(quest)) { continue; }
        for (const t of readTodos(file)) {
            const blockedUntil = strings(t.blocked_until);
            if (!blockedUntil.length) { continue; }
            out.push({ file, dependent: {
                quest, id: t.id as string, status: typeof t.status === 'string' ? t.status : '',
                blockedBy: strings(t.blocked_by), blockedUntil, openDecisions: hasOpenDecisions(t.decisions),
            } });
        }
    }
    return out;
}

let versionCheckChain: Promise<unknown> = Promise.resolve();

let versionCheckRequest: (() => void) | undefined;

/** Register what runs when a reader meets a condition whose version is not known yet (the window's version check). */
export function setVersionCheckRequestHook(hook: (() => void) | undefined): void { versionCheckRequest = hook; }

/** A reader (the walk's release) met a condition whose version is not known: ask the version check for a round. */
export function requestVersionCheck(): void {
    try { versionCheckRequest?.(); } catch { /* a request never fails its reader */ }
}

/**
 * One round of the version check over the live todos of `quests` (every quest when undefined): the packages their
 * `blocked_until` conditions name, fetched once each (`fresh`: every one now, Check now; else what was not checked
 * in the last ten minutes), then {@link versionReleases} written — met conditions removed, a todo met throughout
 * released, a dated notes line each. Rounds run one after the other.
 */
export function runVersionCheck(questsRoot: string, quests?: readonly string[], opts: { fresh?: boolean; today?: string } = {}): Promise<VersionCheckResult> {
    const run = versionCheckChain.then(async (): Promise<VersionCheckResult> => {
        const only = quests ? new Set(quests) : undefined;
        const loaded = liveVersionBlocked(questsRoot, only);
        const pkgs = [...new Set(loaded.flatMap((l) => l.dependent.blockedUntil.map(conditionPackage).filter((p): p is string => !!p)))].sort();
        const answers = await fetchVersions(pkgs, { fresh: opts.fresh });
        // The todo files may have changed while the versions were fetched: judge what they hold now.
        const now = liveVersionBlocked(questsRoot, only);
        const { statusOf, quests: all } = questStatusIndex(questsRoot);
        const changes = versionReleases(now.map((l) => l.dependent), statusOf, knownVersion, all);
        const result: VersionCheckResult = {
            quests: quests ? [...quests] : [...new Set(now.map((l) => l.dependent.quest))],
            packages: Object.fromEntries(answers),
            released: changes.filter((c) => c.to !== c.from),
            cleaned: changes.filter((c) => c.to === c.from),
        };
        if (!changes.length) { return result; }
        const today = opts.today ?? new Date().toISOString().slice(0, 10);
        writeStatusChanges(changes.map((c) => ({ quest: c.quest, id: c.id, from: c.from, to: c.to, note: c.note, removeBlockedUntil: c.met })),
            new Map(now.map((l) => [`${l.dependent.quest}/${l.dependent.id}`, l.file])), today, pomContextForAi(path.dirname(questsRoot)));
        if (result.released.length) {
            emitNotifications(result.released.map((d) => ({
                type: 'todoChanged' as const,
                todo: { id: d.id, quest: d.quest, fields: [{ field: 'status', old: d.from, new: d.to }] },
                who: { kind: 'extension' as const, label: 'the version check: blocked_until met' },
            })));
        }
        emitNotifications(changes.map((d) => ({
            type: 'todoUpdated' as const,
            todo: { id: d.id, quest: d.quest, fields: [{ field: 'blocked_until', old: d.met.join(', '), new: '(removed: met)' }] },
            who: { kind: 'extension' as const, label: 'a met blocked_until condition leaves the list' },
        })));
        return result;
    });
    versionCheckChain = run.catch(() => undefined);
    return run;
}
