/**
 * The quest keeper's informed session `default@quest-keeper` (collab_execution 02_cex4, caf BP-20).
 *
 * - **Reserved:** the session is the `quest-keeper` run's default session (`continue`; created with the standard
 *   lanes, services/standardRunLanes.ts; its prompts run with the quest's queue default profile). SESSIONS shows
 *   it with its state and **Inform now**.
 * - **Informed on first need:** the first time it is needed — an item based on it is due (a planning item, the
 *   quest master's, a release run's, a review, the judge), the first heartbeat with something to report, or
 *   **Inform now** — the **read-in prompt** is queued at the front of the hidden `quest-keeper` lane: the compact
 *   trail, the open todos, the todos archived in the last 30 days, overview, notes and progress, and the
 *   documentation of the projects the quest's default resources name. Its answer ends with a summary, kept and
 *   shown in SESSIONS. It is queued once; **Inform now** queues it again.
 * - **What waits for it:** an item whose session is based on it (directly or through another) waits for the
 *   read-in, for the what-changed prompts still to run in the keeper's lane and for a running compaction; the
 *   item says which (the queue's send gate, PromptQueueManager.setSendGate).
 * - **Compaction:** after each what-changed prompt and each heartbeat the keeper writes a summary of the quest's
 *   state; then its conversation is started again (the session's id forgotten) from the read-in summary and the
 *   last {@link KEPT_SUMMARIES} summaries — the re-seed prompt, at the front of the lane.
 * - **Per machine:** the state is this host's (`history/<host>/quest-keeper.state.json`), like its sessions; on
 *   another machine the session is read in again.
 *
 * vscode-free: the window's parts come through {@link KeeperPort}.
 */

import type { KeeperItemKind } from '../utils/keeperItems';

/** The `quest-keeper` run (the keeper's lane). */
export const KEEPER_RUN = 'quest-keeper';
/** The informed session. */
export const KEEPER_SESSION = 'default@quest-keeper';
/** The role the keeper's items run as. */
export const KEEPER_ROLE = 'quest_keeper';
/** The compaction summaries kept besides the read-in summary. */
export const KEPT_SUMMARIES = 3;
/** The todos archived this many days back are part of the read-in. */
export const READ_IN_ARCHIVED_DAYS = 30;
/** The heading the read-in and the compaction answers end with; the text under it is kept. */
export const SUMMARY_HEADING = '## Summary';

/** Why the informed session is needed now (logged and kept with the read-in). */
export type KeeperNeed = 'based item' | 'planning' | 'release' | 'review' | 'judge' | 'heartbeat' | 'inform now' | 'fresh start' | 'profile kind change';

/** One kept summary. */
export interface KeeperSummary {
    at: string;
    /** What it summarised: the read-in, or the compaction after a what-changed prompt or a heartbeat. */
    kind: 'read-in' | 'compaction';
    text: string;
}

/** The keeper's state on this host. */
export interface KeeperState {
    /** The last read-in: queued (its item open), done, or failed (its item in error: retried like any item). */
    readIn?: { itemId: string; status: 'queued' | 'done' | 'failed'; need: KeeperNeed; queuedAt: string; doneAt?: string; error?: string; kind?: 'sdk' | 'history' };
    /** The read-in's summary. */
    readInSummary?: KeeperSummary;
    /** The last compaction summaries, oldest first, at most {@link KEPT_SUMMARIES}. */
    summaries: KeeperSummary[];
    /** A compaction running: its summary item, then its re-seed item. */
    compaction?: { itemId: string; stage: 'summarise' | 'reseed'; after: string };
}

/** What the keeper reads of a queue item. */
export interface KeeperQueueItem {
    id: string;
    status: string;
    run?: string;
    keeperKind?: KeeperItemKind;
    answerText?: string;
}

/** What the read-in names. */
export interface ReadInSources {
    quest: string;
    /** Workspace-relative paths. */
    compactTrail: string;
    overview?: string;
    progress?: string;
    notes: string[];
    openTodos: Array<{ id: string; title: string; status: string }>;
    archivedTodos: Array<{ id: string; title: string; archived: string }>;
    /** The documentation of the projects the quest's default resources name. */
    resourceDocs: string[];
}

/** The window's parts the keeper needs. */
export interface KeeperPort {
    /** The window's quest. */
    quest(): string;
    readState(): KeeperState;
    writeState(state: KeeperState): void;
    /** A session's base, if the session exists (undefined: no such session). */
    sessionBase(name: string): { basedOn?: string } | undefined;
    /** Make sure the informed session exists (the standard lanes create it; created here when missing). */
    ensureKeeperSession(): void;
    /** Forget the informed session's conversation (a compaction). */
    clearKeeperConversation(): void;
    /**
     * The informed session's kinds (profkind1): `profile`, the kind of the profile its prompts run with now (an Agent
     * SDK conversation, or our own history); `conversation`, the slot its last turn used. Undefined when not known.
     */
    keeperKinds?(): { profile?: 'sdk' | 'history'; conversation?: 'sdk' | 'history' };
    items(): KeeperQueueItem[];
    /** Queue `text` at the front of the keeper's lane, in the informed session, as the keeper role. */
    enqueueKeeperItem(text: string, kind: KeeperItemKind): Promise<{ id: string }>;
    readInSources(now: Date): ReadInSources;
    /** Let the queue try to send again (a wait ended). */
    kick(): void;
    now(): Date;
    log(line: string): void;
}

/** An empty state. */
export function emptyKeeperState(): KeeperState {
    return { summaries: [] };
}

/** A state read from a file, made whole. */
export function normalizeKeeperState(raw: unknown): KeeperState {
    const r = (raw && typeof raw === 'object' ? raw : {}) as Partial<KeeperState>;
    return {
        ...(r.readIn && typeof r.readIn.itemId === 'string' ? { readIn: r.readIn } : {}),
        ...(r.readInSummary && typeof r.readInSummary.text === 'string' ? { readInSummary: r.readInSummary } : {}),
        summaries: Array.isArray(r.summaries) ? r.summaries.filter((s) => s && typeof s.text === 'string').slice(-KEPT_SUMMARIES) : [],
        ...(r.compaction && typeof r.compaction.itemId === 'string' ? { compaction: r.compaction } : {}),
    };
}

/** The text under the last {@link SUMMARY_HEADING} of an answer, else the whole answer; trimmed. */
export function extractSummary(answer: string | undefined): string {
    const text = (answer ?? '').trim();
    const at = text.lastIndexOf(SUMMARY_HEADING);
    return (at >= 0 ? text.slice(at + SUMMARY_HEADING.length) : text).trim();
}

/** Whether session `session` is based on the informed session, directly or through others (not the session itself). */
export function basedOnKeeper(session: string | undefined, sessionBase: KeeperPort['sessionBase']): boolean {
    if (!session || session === KEEPER_SESSION) { return false; }
    const seen = new Set<string>([session]);
    let base = sessionBase(session)?.basedOn;
    while (base) {
        if (base === KEEPER_SESSION) { return true; }
        if (seen.has(base)) { return false; }
        seen.add(base);
        base = sessionBase(base)?.basedOn;
    }
    return false;
}

const OPEN = (status: string): boolean => status !== 'sent' && status !== 'error';

/** The read-in prompt. */
export function readInPrompt(s: ReadInSources): string {
    const list = (items: string[], none: string): string => (items.length ? items.map((x) => `- ${x}`).join('\n') : `- ${none}`);
    return [
        `You are the quest keeper of the quest \`${s.quest}\`. This is your read-in: learn the quest's state so that the sessions based on yours start informed. Read; change nothing.`,
        '',
        '**Read:**',
        '',
        list([
            `the compact trail \`${s.compactTrail}\``,
            ...(s.overview ? [`the overview \`${s.overview}\``] : []),
            ...(s.progress ? [`the progress \`${s.progress}\``] : []),
            ...s.notes.map((n) => `the notes \`${n}\``),
        ], 'nothing beyond the todos below'),
        '',
        `**The open todos** (${s.openTodos.length}):`,
        '',
        list(s.openTodos.map((t) => `\`${t.id}\` (${t.status}) — ${t.title}`), 'none'),
        '',
        `**The todos archived in the last ${READ_IN_ARCHIVED_DAYS} days** (${s.archivedTodos.length}):`,
        '',
        list(s.archivedTodos.map((t) => `\`${t.id}\` (archived ${t.archived}) — ${t.title}`), 'none'),
        '',
        '**The documentation of the projects the quest\'s default resources name:**',
        '',
        list(s.resourceDocs.map((d) => `\`${d}\``), 'none named'),
        '',
        `End your answer with a section \`${SUMMARY_HEADING}\`: the quest's state in at most 30 lines — what is done lately, what is open and in which order, the open decisions, what is blocked. It is kept and shown in the SESSIONS view.`,
    ].join('\n');
}

/** The compaction prompt: the summary written before the conversation starts again. */
export function compactionPrompt(after: string): string {
    return [
        `Compaction of the informed session (after ${after}): your conversation is started again from the summaries.`,
        '',
        `Write the quest's state now, as you know it, under a section \`${SUMMARY_HEADING}\`: at most 30 lines — what changed since your last summary, what is open and in which order, the open decisions, what is blocked. Change nothing.`,
    ].join('\n');
}

/** The re-seed prompt: the new conversation's start, from the kept summaries. */
export function reseedPrompt(quest: string, state: KeeperState): string {
    const block = (s: KeeperSummary): string => `### ${s.kind === 'read-in' ? 'Read-in' : 'Compaction'} summary (${s.at})\n\n${s.text}`;
    const parts = [state.readInSummary, ...state.summaries].filter((s): s is KeeperSummary => !!s).map(block);
    return [
        `You are the quest keeper of the quest \`${quest}\`. Your conversation was compacted; this is what you knew, oldest first:`,
        '',
        ...(parts.length ? parts.flatMap((p) => [p, '']) : ['(no summaries kept)', '']),
        'Answer with one line: that you have taken it in.',
    ].join('\n');
}

/** What SESSIONS shows of the informed session. */
export interface KeeperView {
    state: 'not read in' | 'reading in' | 'informed' | 'read-in failed' | 'compacting';
    /** The read-in's summary, when there is one, and when it was written. */
    summary?: string;
    summaryAt?: string;
    /** The compaction summaries kept. */
    summaries: number;
    /** An open read-in: **Inform now** queues none. */
    readInOpen: boolean;
}

/** The informed session as SESSIONS shows it. */
export function keeperView(state: KeeperState, items: readonly KeeperQueueItem[]): KeeperView {
    const readInOpen = items.some((i) => i.keeperKind === 'read-in' && OPEN(i.status));
    const st: KeeperView['state'] = !state.readIn ? 'not read in'
        : state.readIn.status === 'failed' ? 'read-in failed'
            : state.readIn.status === 'queued' ? 'reading in'
                : state.compaction ? 'compacting' : 'informed';
    return {
        state: st,
        ...(state.readInSummary ? { summary: state.readInSummary.text, summaryAt: state.readInSummary.at } : {}),
        summaries: state.summaries.length,
        readInOpen,
    };
}

/** The quest keeper of one window. */
export class QuestKeeper {
    private queuing = false;
    /** Compaction items whose unrecorded finish is being carried on (reconciledCompaction), so it runs once. */
    private readonly carrying = new Set<string>();

    constructor(private readonly port: KeeperPort) {}

    /** The state on this host. */
    state(): KeeperState {
        return this.port.readState();
    }

    /** The open items of `kind` in the keeper's lane. */
    private open(kind: KeeperItemKind): KeeperQueueItem[] {
        return this.port.items().filter((i) => i.keeperKind === kind && OPEN(i.status));
    }

    /** Whether the read-in is done (its answer came). */
    isInformed(): boolean {
        return this.reconciledState().readIn?.status === 'done';
    }

    /**
     * The state, its read-in and its compaction checked against the queue first; written back when it changed.
     *
     * - **The read-in:** one recorded `queued` whose item was sent is done: its finish was not recorded (the window
     *   reloaded while it ran, the keeper's listener was not up yet, the item was sent by another window of the
     *   quest), so items based on the informed session would wait for it forever. One whose item is in error is
     *   failed; one whose item is gone from the queue (removed before it was sent, or cleared) is forgotten, so the
     *   next need queues a new read-in.
     * - **The compaction** (keepercompact1), likewise: its item still open, or in error (the retry hint stays), leaves
     *   it; its item sent without its finish recorded carries it on as {@link itemFinished} would (a summary item:
     *   its summary added, the conversation cleared, the re-seed queued; a re-seed: the compaction ends); its item
     *   gone from the queue drops it, so the next what-changed prompt or heartbeat starts a new one.
     */
    private reconciledState(): KeeperState {
        const state = this.port.readState();
        const readInChanged = this.reconcileReadIn(state);
        const compactionChanged = this.reconcileCompaction(state);
        const kindChanged = this.reconcileKind(state);
        if (readInChanged || compactionChanged || kindChanged) { this.port.writeState(state); }
        if (kindChanged) {
            void this.ensureInformed('profile kind change').catch((err) => this.port.log(`Quest keeper: the read-in could not be queued: ${String(err)}`));
        }
        return state;
    }

    /**
     * The read-in against the profile the informed session runs with now (profkind1): a read-in done in the other kind
     * of conversation (its recorded kind, else the slot the last turn used) is not this slot's — the slot of the new
     * kind starts empty or out of date. The read-in is dropped, so the keeper reads itself in again; answers whether it
     * was.
     */
    private reconcileKind(state: KeeperState): boolean {
        const readIn = state.readIn;
        if (!readIn || readIn.status !== 'done') { return false; }
        const kinds = this.port.keeperKinds?.();
        const informed = readIn.kind ?? kinds?.conversation;
        if (!kinds?.profile || !informed || informed === kinds.profile) { return false; }
        delete state.readIn;
        this.port.log(`Quest keeper: the profile's kind changed (${informed} → ${kinds.profile}): read in again in the new slot`);
        return true;
    }

    /** The read-in of `state` against the queue (reconciledState); answers whether it changed. */
    private reconcileReadIn(state: KeeperState): boolean {
        const readIn = state.readIn;
        if (!readIn || readIn.status !== 'queued') { return false; }
        const item = this.port.items().find((i) => i.id === readIn.itemId);
        if (item && OPEN(item.status)) { return false; }
        const now = this.port.now().toISOString();
        if (item?.status === 'sent') {
            state.readIn = { ...readIn, status: 'done', doneAt: now };
            if (item.answerText) { state.readInSummary = { at: now, kind: 'read-in', text: extractSummary(item.answerText) }; }
            state.summaries = [];
            this.port.log(`Quest keeper: read-in ${readIn.itemId} was sent; its finish had not been recorded — now done`);
        } else if (item?.status === 'error') {
            state.readIn = { ...readIn, status: 'failed', error: 'the read-in item is in error' };
            this.port.log(`Quest keeper: read-in ${readIn.itemId} is in error — recorded as failed`);
        } else {
            delete state.readIn;
            this.port.log(`Quest keeper: read-in ${readIn.itemId} is no longer in the queue — forgotten; the next need queues a new one`);
        }
        return true;
    }

    /**
     * The compaction of `state` against the queue (reconciledState); answers whether `state` changed. A summary item
     * sent unrecorded is carried on by {@link itemFinished} (it queues the re-seed), once; until then it still waits.
     */
    private reconcileCompaction(state: KeeperState): boolean {
        const compaction = state.compaction;
        if (!compaction) { return false; }
        const item = this.port.items().find((i) => i.id === compaction.itemId);
        if (item && (OPEN(item.status) || item.status === 'error')) { return false; }
        const step = compaction.stage === 'reseed' ? 're-seed' : 'summary';
        if (!item) {
            delete state.compaction;
            this.port.log(`Quest keeper: compaction ${step} item ${compaction.itemId} is no longer in the queue — dropped; the next what-changed prompt or heartbeat starts a new one`);
            return true;
        }
        if (item.status !== 'sent') { return false; }
        if (compaction.stage === 'reseed') {
            delete state.compaction;
            this.port.log(`Quest keeper: compaction re-seed ${item.id} was sent; its finish had not been recorded — the compaction ended`);
            return true;
        }
        if (!this.carrying.has(item.id)) {
            this.carrying.add(item.id);
            this.port.log(`Quest keeper: compaction ${item.id} was sent; its finish had not been recorded — carried on`);
            void this.itemFinished({ ...item, keeperKind: 'compaction' }, { kind: 'done' })
                .catch((err) => this.port.log(`Quest keeper: the compaction ${item.id} could not be carried on: ${String(err)}`))
                .finally(() => this.carrying.delete(item.id));
        }
        return false;
    }

    /**
     * The informed session is needed: queue its read-in unless one is queued or done. Answers whether it queued
     * one (`readInId`).
     */
    async ensureInformed(need: KeeperNeed): Promise<{ queued: boolean; readInId?: string }> {
        const state = this.reconciledState();
        if (state.readIn && state.readIn.status !== 'failed') { return { queued: false }; }
        // A failed read-in is retried like any item while it is in the queue; gone, a new one is queued.
        if (state.readIn?.status === 'failed' && this.port.items().some((i) => i.id === state.readIn!.itemId && i.status !== 'sent')) { return { queued: false }; }
        return this.queueReadIn(need);
    }

    /** **Inform now**: a read-in, unless one is open already. */
    async informNow(): Promise<{ queued: boolean; readInId?: string; reason?: string }> {
        const open = this.open('read-in');
        if (open.length) { return { queued: false, reason: `the read-in ${open[0].id} is queued already` }; }
        return this.queueReadIn('inform now');
    }

    /**
     * **Start the quest keeper fresh** (keepersize1): the informed session's conversation is forgotten, a running
     * compaction and the read-in record are dropped, and a new read-in is queued (unless one is queued already).
     */
    async startFresh(): Promise<{ queued: boolean; readInId?: string; reason?: string }> {
        this.port.clearKeeperConversation();
        const state = this.port.readState();
        delete state.readIn;
        delete state.compaction;
        this.port.writeState(state);
        this.port.log('Quest keeper: started fresh (conversation forgotten)');
        const open = this.open('read-in');
        if (open.length) { return { queued: false, reason: `the read-in ${open[0].id} is queued already` }; }
        return this.queueReadIn('fresh start');
    }

    private async queueReadIn(need: KeeperNeed): Promise<{ queued: boolean; readInId?: string }> {
        if (this.queuing) { return { queued: false }; }
        this.queuing = true;
        try {
            this.port.ensureKeeperSession();
            const now = this.port.now();
            const item = await this.port.enqueueKeeperItem(readInPrompt(this.port.readInSources(now)), 'read-in');
            const state = this.port.readState();
            const kind = this.port.keeperKinds?.().profile;
            state.readIn = { itemId: item.id, status: 'queued', need, queuedAt: now.toISOString(), ...(kind ? { kind } : {}) };
            this.port.writeState(state);
            this.port.log(`Quest keeper: read-in ${item.id} queued (${need})`);
            return { queued: true, readInId: item.id };
        } finally {
            this.queuing = false;
        }
    }

    /**
     * Why an item in `session` waits, or undefined: a session based on the informed session waits for its read-in
     * (queued here when none is), for the what-changed prompts still to run and for a running compaction.
     */
    waitReason(session: string | undefined): string | undefined {
        if (!basedOnKeeper(session, (n) => this.port.sessionBase(n))) { return undefined; }
        const state = this.reconciledState();
        if (!state.readIn) {
            void this.ensureInformed('based item').catch((err) => this.port.log(`Quest keeper: the read-in could not be queued: ${String(err)}`));
            return `waits for the read-in of ${KEEPER_SESSION} (queued now)`;
        }
        if (state.readIn.status === 'queued') { return `waits for the read-in of ${KEEPER_SESSION}`; }
        if (state.readIn.status === 'failed') {
            return `waits for the read-in of ${KEEPER_SESSION}: it failed (${state.readIn.error ?? 'error'}); retry it in the quest-keeper lane`;
        }
        const whatChanged = this.open('what-changed').length;
        if (whatChanged) { return `waits for ${whatChanged} what-changed prompt${whatChanged === 1 ? '' : 's'} of ${KEEPER_SESSION}`; }
        if (state.compaction) {
            const step = this.port.items().find((i) => i.id === state.compaction!.itemId);
            return step?.status === 'error'
                ? `waits for the compaction of ${KEEPER_SESSION}: its ${state.compaction.stage === 'reseed' ? 're-seed' : 'summary'} item ${step.id} failed; retry it in the quest-keeper lane`
                : `waits for the compaction of ${KEEPER_SESSION}`;
        }
        return undefined;
    }

    /** A keeper item is finished: record the read-in, start or continue a compaction. */
    async itemFinished(item: KeeperQueueItem, outcome: { kind: 'done' } | { kind: 'error'; message: string }): Promise<void> {
        if (!item.keeperKind) { return; }
        const state = this.port.readState();
        const now = this.port.now().toISOString();
        switch (item.keeperKind) {
            case 'read-in': {
                if (state.readIn?.itemId !== item.id) { return; }
                if (outcome.kind === 'error') {
                    state.readIn = { ...state.readIn, status: 'failed', error: outcome.message };
                } else {
                    state.readIn = { ...state.readIn, status: 'done', doneAt: now };
                    delete state.readIn.error;
                    state.readInSummary = { at: now, kind: 'read-in', text: extractSummary(item.answerText) };
                    // A new read-in starts the kept summaries afresh.
                    state.summaries = [];
                }
                this.port.writeState(state);
                this.port.log(`Quest keeper: read-in ${item.id} ${outcome.kind === 'done' ? 'done' : `failed: ${outcome.message}`}`);
                break;
            }
            case 'what-changed':
            case 'heartbeat': {
                // A recorded compaction whose item is gone no longer stops a new one (reconciledState drops it).
                if (outcome.kind !== 'done' || this.reconciledState().compaction) { break; }
                const summarise = await this.port.enqueueKeeperItem(compactionPrompt(`a ${item.keeperKind === 'heartbeat' ? 'heartbeat' : 'what-changed prompt'}`), 'compaction');
                const fresh = this.port.readState();
                fresh.compaction = { itemId: summarise.id, stage: 'summarise', after: item.id };
                this.port.writeState(fresh);
                this.port.log(`Quest keeper: compaction ${summarise.id} queued after ${item.id}`);
                break;
            }
            case 'compaction': {
                if (state.compaction?.itemId !== item.id || outcome.kind !== 'done') { break; }
                const summary = extractSummary(item.answerText);
                if (summary) { state.summaries = [...state.summaries, { at: now, kind: 'compaction' as const, text: summary }].slice(-KEPT_SUMMARIES); }
                this.port.clearKeeperConversation();
                const reseed = await this.port.enqueueKeeperItem(reseedPrompt(this.port.quest(), state), 'reseed');
                state.compaction = { ...state.compaction, itemId: reseed.id, stage: 'reseed' };
                this.port.writeState(state);
                this.port.log(`Quest keeper: compaction ${item.id} summarised; re-seed ${reseed.id} queued`);
                break;
            }
            case 'reseed': {
                if (state.compaction?.itemId !== item.id || outcome.kind !== 'done') { break; }
                delete state.compaction;
                this.port.writeState(state);
                this.port.log(`Quest keeper: compaction ended with re-seed ${item.id}`);
                break;
            }
        }
        this.port.kick();
    }

}
