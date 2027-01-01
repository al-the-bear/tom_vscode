/**
 * The dependency update run by the extension itself (relevt3): a *dependency update* event (services/dependencyEvents.ts)
 * no longer wakes the release master for a mechanical step. The window that owns the release — where the event is placed,
 * its own or taken in from its inbox (services/agentMessageDelivery.ts `placeEvent`) — takes it here instead
 * ({@link DependencyAutoSync.take}) and runs the update of the release, the same code as `tomAi_syncDependencies`
 * without `askProposals` (tools/release-dependency-tools.ts): file what is unfiled, take the todos' state into the
 * `PRM`, check, apply the plan.
 *
 * - **Debounced per release** ({@link SYNC_DEBOUNCE_MS}): the updates of one release arriving within the window — a
 *   burst — are one run; the todos that changed are collected for the record and for an event.
 * - **A step that writes the `PRM`** — a process prompt of the release sending in its lane — defers the run: it is
 *   looked at again every {@link DEFER_RETRY_MS}; after {@link MAX_DEFER_MS} the release master gets today's event
 *   (the fallback) instead.
 * - **The outcome** ({@link classifySync}):
 *   - nothing needs judgement: applied, one record line, no event;
 *   - proposals, failed entries or check findings: one event for the release master carrying the result (what was
 *     applied, the proposals, the findings, the failures), so it acts on facts instead of running the update again;
 *   - a write refused (a revision conflict, a dirty editor, a refusal of tomspecs, a run that failed): one event
 *     naming the refusal;
 *   - the update cannot run here ({@link FALLBACK_CODES}: no tomspecs binary, the release closed or unknown, a write
 *     the extension cannot attribute): today's event (services/dependencyEvents.ts `dependencyUpdateBody`), with the
 *     reason.
 *
 *   Every event goes through the event rules (the lane's turn, the digest, an urgent item, a burst): it is placed
 *   with `data.synced` set, so it is not taken here again.
 * - **The record**: each automatic run writes one USER NOTIFICATIONS entry (info) and one log line naming what
 *   changed, so nothing happens unseen.
 *
 * vscode-free: everything goes through {@link DependencyAutoSyncPorts}. Tested in `__tests__/dependencyEvents.test.ts`.
 */

import { dependencyUpdateBody, isDependencyUpdateData, type DependencyEventTodo, type DependencyUpdateData } from './dependencyEvents';
import type { AgentMessageMeta } from '../utils/agentMessages';
import { routedEventText } from '../utils/releaseEventRouting';

/** A burst of updates of one release within this is one run. */
export const SYNC_DEBOUNCE_MS = 30_000;
/** A run deferred by a step that writes the `PRM` is looked at again after this. */
export const DEFER_RETRY_MS = 60_000;
/** After this the deferred run gives up and the release master gets today's event. */
export const MAX_DEFER_MS = 60 * 60_000;

/** The refusals that mean the update cannot run here: today's event, with the reason. */
export const FALLBACK_CODES: readonly string[] = [
    'binaryMissing', 'binaryOutdated', 'releaseClosed', 'unknownRelease', 'productAmbiguous', 'repositoryNotCloned', 'noActiveChangeItem',
];

/** `tomAi_syncDependencies`'s answer, as far as the automatic run reads it. */
export interface DependencySyncAnswer {
    ok?: boolean;
    code?: string;
    error?: string;
    entries?: Array<{ entry?: string; ok?: boolean }>;
    created?: unknown[];
    failed?: Array<{ entry?: string; error?: string; rolledBack?: boolean }>;
    prmWrites?: unknown[];
    findings?: Array<Record<string, unknown>>;
    proposals?: Array<Record<string, unknown>>;
    refusal?: unknown;
}

export type SyncVerdict =
    | { kind: 'applied' }
    | { kind: 'judgement'; proposals: number; findings: number; failed: number }
    | { kind: 'refused'; code: string; error: string }
    | { kind: 'fallback'; reason: string };

/** What the run's answer means (see the module comment). */
export function classifySync(a: DependencySyncAnswer): SyncVerdict {
    if (a.ok === false && a.code && !a.failed?.length) {
        if (FALLBACK_CODES.includes(a.code)) { return { kind: 'fallback', reason: `${a.code}: ${a.error ?? 'the update cannot run here'}` }; }
        return { kind: 'refused', code: a.code, error: a.error ?? '' };
    }
    const proposals = a.proposals?.length ?? 0;
    const findings = a.findings?.length ?? 0;
    const failed = a.failed?.length ?? 0;
    return proposals || findings || failed ? { kind: 'judgement', proposals, findings, failed } : { kind: 'applied' };
}

/** What was applied, in words: `2 entries, 1 todo created, 3 PRM writes`. */
export function appliedSummary(a: DependencySyncAnswer): string {
    const n = (x: unknown[] | undefined): number => x?.length ?? 0;
    const part = (count: number, one: string, many: string): string => `${count} ${count === 1 ? one : many}`;
    return [part(n(a.entries), 'entry', 'entries'), part(n(a.created), 'todo created', 'todos created'), part(n(a.prmWrites), 'PRM write', 'PRM writes')].join(', ');
}

/** The todos that changed, in words. */
function changedLines(todos: readonly DependencyEventTodo[]): string[] {
    return todos.map((t) => `- \`${t.todo}\`${t.title ? ` — ${t.title}` : ''} (${t.entry}): ${t.change}`);
}

/** One line of a proposal or a finding. */
function itemLine(x: Record<string, unknown>): string {
    const head = [x.kind, x.code, x.entry].filter((v) => typeof v === 'string' && v).join(' ');
    const text = [x.detail, x.message, x.text].find((v) => typeof v === 'string' && v) as string | undefined;
    return `- ${head || 'finding'}${text ? `: ${text}` : ''}${!head && !text ? ` ${JSON.stringify(x)}` : ''}`;
}

/** The event's body for a run that needs the release master (judgement or a refused write). */
export function dependencySyncBody(data: DependencyUpdateData, a: DependencySyncAnswer, verdict: SyncVerdict): string {
    const call = `\`tomAi_syncDependencies {release: "${data.release}", askProposals: true}\``;
    const lines = [
        `**Dependency update of ${data.release}** (\`${data.prm}\`), run by the extension: ${data.todos.length === 1 ? 'a todo' : `${data.todos.length} todos`} filed for its dependency changes changed.`,
        '',
        ...changedLines(data.todos),
        '',
    ];
    if (verdict.kind === 'refused') {
        lines.push(`**The update was refused** (\`${verdict.code}\`): ${verdict.error || 'no reason given'}. Nothing of it was applied. Resolve it (a file dirty in an editor, a PRM changed meanwhile), then run ${call}.`);
        return lines.join('\n');
    }
    lines.push(`**Applied:** ${appliedSummary(a)}.`);
    if (a.failed?.length) {
        lines.push('', '**Failed entries** (each rolled back; the others applied):', ...a.failed.map((f) => `- ${f.entry ?? '?'}: ${f.error ?? 'no reason given'}${f.rolledBack === false ? ' (not rolled back)' : ''}`));
    }
    if (a.proposals?.length) {
        lines.push('', '**Proposals** — what only a person decides:', ...a.proposals.map(itemLine), '', `Put them to the user with ${call}: the mechanical part is applied already, so it asks only the proposals.`);
    }
    if (a.findings?.length) {
        lines.push('', '**Check findings:**', ...a.findings.map(itemLine));
    }
    lines.push('', 'Act on these facts; the update itself does not need to be run again.');
    return lines.join('\n');
}

/** The event's body when the update cannot run here: today's text, with the reason. */
export function dependencyFallbackBody(data: DependencyUpdateData, reason: string): string {
    return `${dependencyUpdateBody(data.release, data.prm, data.todos)}\n\n*The extension did not run it itself:* ${reason}.`;
}

export interface DependencyAutoSyncPorts {
    /** Run the update of `release` (`tomAi_syncDependencies` without `askProposals`): its answer. */
    sync(release: string): Promise<DependencySyncAnswer>;
    /** Whether a step of the release that writes its `PRM` runs now (a process prompt sending in `run`). */
    stepWritesPrm(release: string, run: string): boolean;
    /** Place an event in lane `run` by the event rules (its `data.synced` set: not taken here again). */
    place(run: string, body: string, meta: AgentMessageMeta): Promise<unknown>;
    /** One USER NOTIFICATIONS entry (info) for `release`, and the log. */
    record(release: string, quest: string, run: string, line: string): void;
    log(line: string): void;
    setTimer(ms: number, fn: () => void): { cancel(): void };
    now(): Date;
}

interface Pending {
    run: string;
    meta: AgentMessageMeta;
    data: DependencyUpdateData;
    timer?: { cancel(): void };
    /** When the run was first deferred by a step that writes the PRM. */
    deferredSince?: number;
}

/** The automatic dependency update of this window (see the module comment). */
export class DependencyAutoSync {
    private readonly pending = new Map<string, Pending>();
    private readonly running = new Set<string>();

    constructor(private readonly p: DependencyAutoSyncPorts) {}

    /**
     * Take the event `meta` placed in lane `run` when it is a dependency update not run yet: answers true (it is not
     * placed), the run scheduled. Anything else is left to the event rules (false).
     */
    take(run: string, meta: AgentMessageMeta): boolean {
        const data = meta.data;
        if (!isDependencyUpdateData(data) || (data as { synced?: unknown }).synced) { return false; }
        const held = this.pending.get(data.release);
        if (held) {
            held.data = { ...held.data, todos: [...held.data.todos.filter((t) => !data.todos.some((n) => n.todo === t.todo)), ...data.todos] };
            held.timer?.cancel();
        } else {
            this.pending.set(data.release, { run, meta, data: { ...data, todos: [...data.todos] } });
        }
        this.arm(data.release, SYNC_DEBOUNCE_MS);
        return true;
    }

    /** The releases waiting for their run (tests, the log). */
    waiting(): string[] { return [...this.pending.keys()]; }

    private arm(release: string, ms: number): void {
        const p = this.pending.get(release);
        if (!p) { return; }
        p.timer = this.p.setTimer(ms, () => { void this.fire(release); });
    }

    /** Run the update of `release` now (the timer's end). */
    async fire(release: string): Promise<SyncVerdict | undefined> {
        const p = this.pending.get(release);
        if (!p) { return undefined; }
        if (this.running.has(release)) { this.arm(release, DEFER_RETRY_MS); return undefined; }
        const now = this.p.now().getTime();
        if (this.p.stepWritesPrm(release, p.run)) {
            p.deferredSince ??= now;
            if (now - p.deferredSince < MAX_DEFER_MS) {
                this.p.log(`[deps] ${release}: a step writing its PRM runs; the automatic dependency update waits`);
                this.arm(release, DEFER_RETRY_MS);
                return undefined;
            }
            this.pending.delete(release);
            const reason = `a step of the release kept writing its PRM for ${Math.round(MAX_DEFER_MS / 60_000)} minutes`;
            await this.emit(p, dependencyFallbackBody(p.data, reason), { synced: 'fallback', reason });
            this.p.record(release, p.data.quest, p.run, `Dependency update of ${release} not run by the extension: ${reason}; the release master got it`);
            return { kind: 'fallback', reason };
        }
        this.pending.delete(release);
        this.running.add(release);
        let answer: DependencySyncAnswer;
        try {
            answer = await this.p.sync(release);
        } catch (e) {
            answer = { ok: false, code: 'failed', error: (e as Error).message };
        } finally {
            this.running.delete(release);
        }
        const verdict = classifySync(answer);
        const changed = p.data.todos.map((t) => `${t.entry} ${t.change}`).join('; ');
        switch (verdict.kind) {
            case 'applied':
                this.p.record(release, p.data.quest, p.run, `Dependency update of ${release} applied by the extension (${changed}): ${appliedSummary(answer)}; nothing needs a decision`);
                break;
            case 'judgement':
                await this.emit(p, dependencySyncBody(p.data, answer, verdict), { synced: 'judgement', result: answer });
                this.p.record(release, p.data.quest, p.run, `Dependency update of ${release} applied by the extension (${changed}): ${appliedSummary(answer)}; `
                    + `the release master decides ${[verdict.proposals && `${verdict.proposals} proposal(s)`, verdict.findings && `${verdict.findings} finding(s)`, verdict.failed && `${verdict.failed} failed entr${verdict.failed === 1 ? 'y' : 'ies'}`].filter(Boolean).join(', ')}`);
                break;
            case 'refused':
                await this.emit(p, dependencySyncBody(p.data, answer, verdict), { synced: 'refused', result: answer });
                this.p.record(release, p.data.quest, p.run, `Dependency update of ${release} refused (${verdict.code}): the release master got it`);
                break;
            case 'fallback':
                await this.emit(p, dependencyFallbackBody(p.data, verdict.reason), { synced: 'fallback', reason: verdict.reason });
                this.p.record(release, p.data.quest, p.run, `Dependency update of ${release} not run by the extension (${verdict.reason}): the release master got it`);
                break;
        }
        return verdict;
    }

    private async emit(p: Pending, body: string, extra: Record<string, unknown>): Promise<void> {
        const text = routedEventText({ quest: p.data.quest, run: p.data.run, role: p.data.role, category: p.data.category, release: p.data.release }, body);
        await this.p.place(p.run, text, { ...p.meta, data: { ...p.data, ...extra } });
    }

    /**
     * Stop the timers (the window closes). What waits is dropped: the update is idempotent, so the next one — or the
     * release master's own — takes the todos' state in.
     */
    dispose(): void {
        for (const p of this.pending.values()) { p.timer?.cancel(); }
        this.pending.clear();
    }
}
