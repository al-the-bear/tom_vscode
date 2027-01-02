/**
 * The quest keeper's heartbeat (collab_execution 02_cex6, pe BP-22).
 *
 * - **The entries:** a system timer group `quest-keeper` per quest (owner `quest-keeper`), with two timed requests
 *   of kind `heartbeat` at {@link DEFAULT_HEARTBEAT_TIMES} (12:30 and 21:00; the times are edited per quest in the
 *   timed-requests editor), targeting run `quest-keeper`, session `default@quest-keeper`. A system group fires with
 *   the global timer switch off; a slot due while the `quest-keeper` run is paused, or missed while the window was
 *   closed, is skipped (utils/timerGroups.ts).
 * - **Nothing new:** before queuing anything the heartbeat compares the quest's trail and todo files with what they
 *   were after the last heartbeat; unchanged, it records *nothing new*, queues nothing and does not read the
 *   informed session in.
 * - **The prompt:** the heartbeat template (`questKeeperHeartbeat.prompt`, else {@link DEFAULT_HEARTBEAT_PROMPT}):
 *   the overview, the trail summary of the session live trails written since the last heartbeat
 *   (`${heartbeatSessions}`), the attention notes `quest_keeper.<quest>.md`; then the status check the extension
 *   computes — open decisions, blocked todos, todos cancelled since the last heartbeat, stuck queue items.
 * - **The nature check** (aog6, services/heartbeatNatureCheck.ts): every `questKeeperHeartbeat.natureCheckDays` days a
 *   heartbeat runs `buildkit :check --rule natures.declared` over the quest's repositories first, records the run in
 *   its state and adds the findings to the prompt (repair, or a decision todo); a run with findings is news.
 * - **After it:** the sessions' live trails are trimmed back to their base, and the state after it becomes the one
 *   the next heartbeat compares with (its own turn is no news).
 * - **Setup:** `@T: Create New Quest` writes the group; an existing quest's window writes it once at start when it
 *   is missing. A marker in the quest's machine configuration records that it was written, so a group you deleted
 *   is not written again.
 *
 * vscode-free: the window's parts come through {@link HeartbeatPort}; the group's setup works on any timed store
 * (the window's timer, or a new quest's store file).
 */

import type { KeeperNeed } from './questKeeper';
import { formatNatureCheck, natureCheckDue, natureCheckRecord, type NatureCheckRecord, type NatureCheckRun } from './heartbeatNatureCheck';
import type { TimedRequest, TimedRequestSpec } from '../utils/timedStore';
import type { TimerGroup, TimerOwner } from '../utils/timerGroups';

/** The quest keeper's timer group. */
export const HEARTBEAT_GROUP = 'quest-keeper';
/** Its default slots, local time. */
export const DEFAULT_HEARTBEAT_TIMES: readonly string[] = ['12:30', '21:00'];
/** The machine-configuration section that records the group was written (a deleted group is not written again). */
export const HEARTBEAT_MARKER_SECTION = 'questKeeperHeartbeatSetup';
/** The extra prompt blocks a session's live trail keeps while the heartbeat is on: those since the last one. */
export const HEARTBEAT_TRAIL_BLOCKS = 40;
/** Where the template wants the list of session live trails. */
export const HEARTBEAT_SESSIONS_PLACEHOLDER = '${heartbeatSessions}';

/** The built-in heartbeat template (`questKeeperHeartbeat.prompt` replaces it). */
export const DEFAULT_HEARTBEAT_PROMPT = [
    'This is the quest keeper\'s **heartbeat** for the quest `${quest}`: a maintenance pass over the quest\'s own bookkeeping, no feature work.',
    '',
    '1. Read the session live trails written since the last heartbeat (below) to recall what was worked on.',
    '',
    HEARTBEAT_SESSIONS_PLACEHOLDER,
    '',
    '2. Update `overview.${quest}.md` only where durable facts changed; progress goes to `progress.${quest}.md`.',
    '3. Keep `quest_keeper.${quest}.md` — the items that need the user\'s attention — current: add what came up, remove what is resolved.',
    '4. Go through the status check below and report what needs the user.',
].join('\n');

/** A file the nothing-new check compares. */
export interface WatchedFile {
    path: string;
    size: number;
    mtimeMs: number;
}

/** The state of the watched files as one string: equal strings, nothing new. */
export function heartbeatSignature(files: readonly WatchedFile[]): string {
    return [...files].sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0))
        .map((f) => `${f.path}:${f.size}:${Math.round(f.mtimeMs)}`).join('|');
}

/** A session's live trail. */
export interface SessionTrail {
    session: string;
    /** Workspace-relative path. */
    file: string;
    modified: Date;
}

/** The session live trails written since `since`, as Markdown, newest first. */
export function formatHeartbeatSessionTrails(trails: readonly SessionTrail[], since: Date | undefined): string {
    const scope = since
        ? `Session live trails written since the last heartbeat (${since.toISOString()}), newest first:`
        : 'Session live trails (no earlier heartbeat on this host), newest first:';
    if (trails.length === 0) { return `${scope}\n\n- none: no session's live trail changed since then.`; }
    return `${scope}\n\n${trails.map((t) => `- \`${t.session}\`: \`${t.file}\` (last written ${t.modified.toISOString()})`).join('\n')}`;
}

/** What the status check lists. */
export interface StatusCheck {
    openDecisions: Array<{ id: string; title: string }>;
    blocked: Array<{ id: string; title: string; why?: string }>;
    cancelledSince: Array<{ id: string; title: string }>;
    stuckItems: Array<{ id: string; run: string; status: string; why: string }>;
    /** The quest's open suggested todos (sugtodos1), waiting for the user's Add todo or Dismiss. */
    openSuggestions?: Array<{ id: string; title: string; from?: string }>;
}

/** The status check as Markdown. */
export function formatStatusCheck(c: StatusCheck, since: Date | undefined): string {
    const list = <T>(items: readonly T[], line: (t: T) => string): string => (items.length ? items.map((t) => `- ${line(t)}`).join('\n') : '- none');
    return [
        '**Status check:**',
        '',
        `Open decisions (${c.openDecisions.length}):`,
        list(c.openDecisions, (t) => `\`${t.id}\` — ${t.title}`),
        '',
        `Blocked todos (${c.blocked.length}):`,
        list(c.blocked, (t) => `\`${t.id}\` — ${t.title}${t.why ? ` (${t.why})` : ''}`),
        '',
        `Cancelled since the last heartbeat${since ? ` (${since.toISOString().slice(0, 10)})` : ''} (${c.cancelledSince.length}):`,
        list(c.cancelledSince, (t) => `\`${t.id}\` — ${t.title}`),
        '',
        `Stuck queue items (${c.stuckItems.length}):`,
        list(c.stuckItems, (i) => `${i.id} in run ${i.run}: ${i.status} — ${i.why}`),
        ...(c.openSuggestions ? [
            '',
            `Open suggested todos (${c.openSuggestions.length}; the user adds or dismisses them in the Q&A editor's Suggested todos tab):`,
            list(c.openSuggestions, (t) => `\`${t.id}\` — ${t.title}${t.from ? ` (from ${t.from})` : ''}`),
        ] : []),
    ].join('\n');
}

/** The heartbeat prompt: the template with its placeholders, then the status check and the nature check's section. */
export function heartbeatPrompt(quest: string, template: string | undefined, trails: string, status: string, natureCheck?: string): string {
    const text = (template?.trim() || DEFAULT_HEARTBEAT_PROMPT).split('${quest}').join(quest);
    const withTrails = text.includes(HEARTBEAT_SESSIONS_PLACEHOLDER) ? text.split(HEARTBEAT_SESSIONS_PLACEHOLDER).join(trails) : `${text}\n\n${trails}`;
    return `${withTrails}\n\n${status}${natureCheck ? `\n\n${natureCheck}` : ''}`;
}

/** The heartbeat's own state on this host. */
export interface HeartbeatState {
    /** The watched files after the last heartbeat. */
    lastSignature?: string;
    /** When the last heartbeat finished. */
    lastHeartbeatAt?: string;
    /** The heartbeat item queued and not finished yet. */
    openItem?: string;
    /** The last outcome and when. */
    lastOutcome?: { at: string; outcome: 'queued' | 'nothing new' | 'in flight' };
    /** The nature check's last run (aog6). */
    natureCheck?: NatureCheckRecord;
}

/** What the heartbeat needs of the window. */
export interface HeartbeatPort {
    quest(): string;
    readState(): HeartbeatState;
    writeState(state: HeartbeatState): void;
    /** The quest's trail and todo files now. */
    watchedFiles(): WatchedFile[];
    /** The status of queue item `id` (undefined: gone). */
    itemStatus(id: string): string | undefined;
    /** The informed session is needed (its read-in queued unless done). */
    ensureInformed(need: KeeperNeed): Promise<unknown>;
    /** The session live trails written since `since`, workspace-relative. */
    sessionTrailsSince(since: Date | undefined): SessionTrail[];
    statusCheck(since: Date | undefined): StatusCheck;
    /** The configured template, if any. */
    template(): string | undefined;
    /** Queue the heartbeat in the keeper's lane. */
    enqueue(text: string): Promise<{ id: string }>;
    /** Trim every session's live trail back to its base. */
    trimLiveTrails(): void;
    now(): Date;
    log(line: string): void;
    /** The weekly nature check (aog6); absent: the heartbeat runs none. */
    natureCheck?: {
        /** Days between two runs; 0 or less turns it off. */
        intervalDays(): number;
        /** Run `buildkit :check --rule natures.declared` over the quest's repositories. */
        run(): Promise<NatureCheckRun>;
    };
}

export type HeartbeatOutcome = 'queued' | 'nothing new' | 'in flight';

export class QuestKeeperHeartbeat {
    constructor(private readonly port: HeartbeatPort) {}

    /** One heartbeat: nothing new — nothing; one still open — dropped; else queued. `force` (Heartbeat now): no nothing-new skip. */
    async beat(opts: { force?: boolean } = {}): Promise<HeartbeatOutcome> {
        const state = this.port.readState();
        const now = this.port.now();
        const record = (outcome: HeartbeatOutcome, extra: Partial<HeartbeatState> = {}): HeartbeatOutcome => {
            this.port.writeState({ ...this.port.readState(), ...extra, lastOutcome: { at: now.toISOString(), outcome } });
            this.port.log(`Heartbeat (${this.port.quest()}): ${outcome}`);
            return outcome;
        };
        if (state.openItem) {
            const status = this.port.itemStatus(state.openItem);
            if (status && status !== 'sent' && status !== 'error') { return record('in flight'); }
        }
        const nature = await this.natureCheck(state, now);
        const natureNews = !!nature.run && (!nature.run.ok || nature.run.findings.length > 0);
        if (!opts.force && !natureNews && state.lastSignature !== undefined && heartbeatSignature(this.port.watchedFiles()) === state.lastSignature) {
            return record('nothing new');
        }
        await this.port.ensureInformed('heartbeat');
        const since = state.lastHeartbeatAt ? new Date(state.lastHeartbeatAt) : undefined;
        const text = heartbeatPrompt(
            this.port.quest(), this.port.template(),
            formatHeartbeatSessionTrails(this.port.sessionTrailsSince(since), since),
            formatStatusCheck(this.port.statusCheck(since), since),
            nature.section,
        );
        const item = await this.port.enqueue(text);
        return record('queued', { openItem: item.id });
    }

    /**
     * The nature check of this heartbeat: run when due (the run recorded in the state at once, so a failed queue does
     * not run it twice), and the prompt's section — this run, or the last one and when the next is due.
     */
    private async natureCheck(state: HeartbeatState, now: Date): Promise<{ run?: NatureCheckRun; section?: string }> {
        const check = this.port.natureCheck;
        if (!check) { return {}; }
        const intervalDays = check.intervalDays();
        if (!natureCheckDue(state.natureCheck, now, intervalDays)) {
            return { section: formatNatureCheck({ ...(state.natureCheck ? { last: state.natureCheck } : {}), intervalDays }) };
        }
        let run: NatureCheckRun;
        try { run = await check.run(); } catch (e) { run = { ok: false, error: (e as Error).message, checked: [], outside: [] }; }
        const last = natureCheckRecord(run, now);
        this.port.writeState({ ...this.port.readState(), natureCheck: last });
        this.port.log(`Heartbeat (${this.port.quest()}): nature check ${last.error ? `could not run: ${last.error}` : `${last.findings} finding(s), ${last.repairable} to repair`}`);
        return { run, section: formatNatureCheck({ run, last, intervalDays }) };
    }

    /** The heartbeat item `id` is finished: trim the live trails; what the files are now is the next comparison's base. */
    finished(id: string, outcome: 'done' | 'error'): void {
        const state = this.port.readState();
        if (state.openItem !== id) { return; }
        delete state.openItem;
        if (outcome === 'done') {
            this.port.trimLiveTrails();
            state.lastHeartbeatAt = this.port.now().toISOString();
            state.lastSignature = heartbeatSignature(this.port.watchedFiles());
        }
        this.port.writeState(state);
        this.port.log(`Heartbeat (${this.port.quest()}): ${id} ${outcome === 'done' ? 'done; live trails trimmed' : 'failed'}`);
    }
}

/** A timed store the group's setup writes into: the window's timer, or a store file's content. */
export interface HeartbeatStore {
    groups(): readonly TimerGroup[];
    setGroup(name: string, patch: { system?: boolean; enabled?: boolean; owner?: TimerOwner }): unknown;
    addEntry(spec: TimedRequestSpec): unknown;
    entries(): readonly Pick<TimedRequest, 'group'>[];
}

/** The two heartbeat entries' specs. */
export function heartbeatEntrySpecs(quest: string, times: readonly string[] = DEFAULT_HEARTBEAT_TIMES): TimedRequestSpec[] {
    return times.map((time) => ({
        kind: 'heartbeat' as const,
        run: 'quest-keeper',
        session: 'default@quest-keeper',
        group: HEARTBEAT_GROUP,
        owner: { kind: 'quest-keeper' as const, id: quest },
        enabled: true,
        template: '(None)',
        originalText: `The quest keeper's heartbeat (${time})`,
        scheduleMode: 'scheduled' as const,
        scheduledTimes: [{ time }],
    }));
}

/**
 * Write the quest keeper's group into `store` once: when the marker says it was written already, nothing (a group
 * you deleted stays deleted); else the group (system, owner quest-keeper) and its two entries, unless the group is
 * there, and the marker. Answers whether it wrote the group.
 */
export function ensureHeartbeatGroup(store: HeartbeatStore, quest: string, marker: { written(): boolean; write(): void }): boolean {
    if (marker.written()) { return false; }
    let wrote = false;
    if (!store.groups().some((g) => g.name === HEARTBEAT_GROUP)) {
        store.setGroup(HEARTBEAT_GROUP, { system: true, enabled: true, owner: { kind: 'quest-keeper', id: quest } });
        if (!store.entries().some((e) => e.group === HEARTBEAT_GROUP)) {
            for (const spec of heartbeatEntrySpecs(quest)) { store.addEntry(spec); }
        }
        wrote = true;
    }
    marker.write();
    return wrote;
}
