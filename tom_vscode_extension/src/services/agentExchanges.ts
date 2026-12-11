/**
 * The agent groups and exchanges of this machine (collab_execution 07_cex1; the rules: utils/agentGroups.ts): two files
 * under the extension's global storage, shared by every window.
 *
 * - **`collab/groups.json`**: the group records, rewritten whole (a temporary file renamed over it) by
 *   {@link AgentExchangeStore.updateGroups}, which reads, changes and writes under the file's lock.
 * - **`collab/exchanges.jsonl`**: one exchange event per line, appended under its lock (the lock scheme of the
 *   notification log, `withFileLock`). An exchange is one id from question to answer, `x-<yymmdd>-<n>` (`n` counting
 *   up per day). Its events: `ask`, `tell` or `wait` (it is opened: from, to, group, text), `delivered` (how), `answer`
 *   (closes an `ask` / `wait`; a second answer is refused), `close` (the reason: a `tell` handled, no supervisor any
 *   more, run gone, removed by the user, ...). {@link foldExchanges} folds them to each exchange's state.
 * - **The cap:** once the file holds more than `cap + slack` exchanges, it keeps the events of the last `cap` (default
 *   1000) and of every exchange still open, never cutting an open one.
 * - **The watcher** ({@link watchAgentExchanges}): every window follows both files — `fs.watch` on the folder, and a
 *   sweep comparing their size and time, since some extension hosts deliver no watch events.
 *
 * vscode-free.
 */

import * as fs from 'fs';
import * as path from 'path';

import { withFileLock } from './notificationLog';
import { emptyAgentGroups, parseAgentGroups, runText, type AgentGroupsFile, type AgentRunRef } from '../utils/agentGroups';

export const AGENT_EXCHANGE_CAP = 1000;
const DEFAULT_SLACK = 100;
const SWEEP_MS = 2_000;

export type ExchangeKind = 'ask' | 'tell' | 'wait';
export type DeliveryHow = 'waiting' | 'urgent' | 'queued' | 'inbox';

interface EventBase {
    /** The exchange's id. */
    id: string;
    at: string;
}

export type ExchangeEvent =
    | (EventBase & { type: ExchangeKind; from: AgentRunRef; to: AgentRunRef; group: string; groupQuest: string; text: string; data?: unknown; urgent?: boolean })
    | (EventBase & { type: 'delivered'; how: DeliveryHow })
    | (EventBase & { type: 'answer'; by: AgentRunRef; text: string; data?: unknown })
    | (EventBase & { type: 'close'; reason: string });

export type ExchangeState = 'open' | 'answered' | 'closed';

/** An exchange as its events leave it. */
export interface Exchange {
    id: string;
    kind: ExchangeKind;
    from: AgentRunRef;
    to: AgentRunRef;
    group: string;
    groupQuest: string;
    text: string;
    data?: unknown;
    urgent: boolean;
    createdAt: string;
    state: ExchangeState;
    delivered?: { how: DeliveryHow; at: string };
    answer?: { by: AgentRunRef; text: string; data?: unknown; at: string };
    closed?: { reason: string; at: string };
}

/**
 * Fold events to exchanges, in the order they were opened. Events of an exchange whose opening is gone (cut) are
 * left out; an event after its exchange closed, and a second answer, change nothing.
 */
export function foldExchanges(events: readonly ExchangeEvent[]): Exchange[] {
    const byId = new Map<string, Exchange>();
    for (const e of events) {
        if (e.type === 'ask' || e.type === 'tell' || e.type === 'wait') {
            if (byId.has(e.id)) { continue; }
            byId.set(e.id, {
                id: e.id, kind: e.type, from: e.from, to: e.to, group: e.group, groupQuest: e.groupQuest, text: e.text,
                ...(e.data !== undefined ? { data: e.data } : {}), urgent: e.urgent === true, createdAt: e.at, state: 'open',
            });
            continue;
        }
        const x = byId.get(e.id);
        if (!x || x.state === 'closed') { continue; }
        if (e.type === 'delivered') { x.delivered ??= { how: e.how, at: e.at }; continue; }
        if (e.type === 'answer') {
            if (x.state !== 'open' || x.kind === 'tell') { continue; }
            x.answer = { by: e.by, text: e.text, ...(e.data !== undefined ? { data: e.data } : {}), at: e.at };
            x.state = 'answered';
            continue;
        }
        if (e.type === 'close') {
            x.closed = { reason: e.reason, at: e.at };
            x.state = 'closed';
        }
    }
    return [...byId.values()];
}

/** The exchanges still waiting for something: open ones (an answered one is done). */
export const isOpenExchange = (x: Exchange): boolean => x.state === 'open';

/**
 * The events kept by the cap: those of the last `cap` exchanges (by opening order) and of every exchange still open.
 * Answers `events` itself when nothing is cut.
 */
export function capExchangeEvents(events: readonly ExchangeEvent[], cap: number): readonly ExchangeEvent[] {
    const folded = foldExchanges(events);
    if (folded.length <= cap) { return events; }
    const keep = new Set(folded.slice(-cap).map((x) => x.id));
    for (const x of folded) { if (isOpenExchange(x)) { keep.add(x.id); } }
    return events.filter((e) => keep.has(e.id));
}

/** `x-<yymmdd>-` of a date (local time). */
export function exchangeIdPrefix(now: Date): string {
    const p = (n: number): string => String(n).padStart(2, '0');
    return `x-${p(now.getFullYear() % 100)}${p(now.getMonth() + 1)}${p(now.getDate())}-`;
}

/** The next id of the day after those in `events`. */
export function nextExchangeId(events: readonly ExchangeEvent[], now: Date): string {
    const prefix = exchangeIdPrefix(now);
    let max = 0;
    for (const e of events) {
        if (!e.id.startsWith(prefix)) { continue; }
        const n = Number(e.id.slice(prefix.length));
        if (Number.isInteger(n) && n > max) { max = n; }
    }
    return `${prefix}${max + 1}`;
}

function parseEvents(text: string): ExchangeEvent[] {
    const out: ExchangeEvent[] = [];
    for (const line of text.split('\n')) {
        if (!line.trim()) { continue; }
        try {
            const e = JSON.parse(line) as ExchangeEvent;
            if (e && typeof e.id === 'string' && typeof e.type === 'string' && typeof e.at === 'string') { out.push(e); }
        } catch { /* a line cut by a crash */ }
    }
    return out;
}

/** What opens an exchange. */
export interface ExchangeDraft {
    kind: ExchangeKind;
    from: AgentRunRef;
    to: AgentRunRef;
    group: string;
    groupQuest: string;
    text: string;
    data?: unknown;
    urgent?: boolean;
}

export type ExchangeRefusal = { ok: false; code: 'unknownExchange' | 'notOpen' | 'tellHasNoAnswer' | 'notTheAddressee'; error: string; state?: ExchangeState };

/** The machine's agent groups and exchanges in `<globalStorage>/collab/`. */
export class AgentExchangeStore {
    readonly groupsFile: string;
    readonly exchangesFile: string;

    constructor(readonly dir: string, private readonly opts: { now?: () => Date; cap?: number; slack?: number } = {}) {
        this.groupsFile = path.join(dir, 'groups.json');
        this.exchangesFile = path.join(dir, 'exchanges.jsonl');
    }

    private now(): Date { return this.opts.now?.() ?? new Date(); }

    // -- groups ---------------------------------------------------------------

    groups(): AgentGroupsFile {
        try { return parseAgentGroups(fs.readFileSync(this.groupsFile, 'utf-8')); } catch { return emptyAgentGroups(); }
    }

    /**
     * Change the groups under the lock: `change` gets the current file and answers the new one, or a refusal, which
     * writes nothing and is answered as it is.
     */
    updateGroups<R extends { ok: false }>(change: (file: AgentGroupsFile) => { ok: true; file: AgentGroupsFile } | R): { ok: true; file: AgentGroupsFile } | R {
        fs.mkdirSync(this.dir, { recursive: true });
        return withFileLock(this.groupsFile, () => {
            const r = change(this.groups());
            if (!r.ok) { return r; }
            const tmp = `${this.groupsFile}.${process.pid}.tmp`;
            fs.writeFileSync(tmp, `${JSON.stringify(r.file, null, 2)}\n`, 'utf-8');
            fs.renameSync(tmp, this.groupsFile);
            return r;
        });
    }

    // -- exchanges -------------------------------------------------------------

    events(): ExchangeEvent[] {
        try { return parseEvents(fs.readFileSync(this.exchangesFile, 'utf-8')); } catch { return []; }
    }

    exchanges(): Exchange[] { return foldExchanges(this.events()); }

    exchange(id: string): Exchange | undefined { return this.exchanges().find((x) => x.id === id); }

    /** The open exchanges addressed to `run`, oldest first. */
    openTo(run: AgentRunRef): Exchange[] {
        return this.exchanges().filter((x) => isOpenExchange(x) && runText(x.to) === runText(run));
    }

    /** Open an exchange; answers it with its new id. */
    open(draft: ExchangeDraft): Exchange {
        const id = this.append((events) => {
            const at = this.now().toISOString();
            const nid = nextExchangeId(events, this.now());
            const { kind, ...rest } = draft;
            return { events: [{ id: nid, at, type: kind, ...rest } as ExchangeEvent], result: nid };
        });
        return this.exchange(id)!;
    }

    /** Record how an exchange was delivered (its first delivery counts). */
    delivered(id: string, how: DeliveryHow): { ok: true; exchange: Exchange } | ExchangeRefusal {
        return this.change(id, (x) => (x.state === 'closed' ? this.notOpen(x) : { type: 'delivered', how }));
    }

    /** Answer an `ask` or `wait` (only its addressee): the exchange is answered; a second answer is refused. */
    answer(id: string, by: AgentRunRef, text: string, data?: unknown): { ok: true; exchange: Exchange } | ExchangeRefusal {
        return this.change(id, (x) => {
            if (x.kind === 'tell') { return { ok: false, code: 'tellHasNoAnswer', error: `${id} is a tell: it needs no answer.`, state: x.state }; }
            if (x.state !== 'open') { return this.notOpen(x); }
            if (runText(x.to) !== runText(by)) { return { ok: false, code: 'notTheAddressee', error: `${id} is addressed to ${runText(x.to)}, not ${runText(by)}.`, state: x.state }; }
            return { type: 'answer', by, text, ...(data !== undefined ? { data } : {}) };
        });
    }

    /** End an exchange with `reason`; an exchange already closed is refused. */
    close(id: string, reason: string): { ok: true; exchange: Exchange } | ExchangeRefusal {
        return this.change(id, (x) => (x.state === 'closed' ? this.notOpen(x) : { type: 'close', reason }));
    }

    private notOpen(x: Exchange): ExchangeRefusal {
        return { ok: false, code: 'notOpen', error: `${x.id} is ${x.state}${x.closed ? ` (${x.closed.reason})` : ''}.`, state: x.state };
    }

    /** Append one event about exchange `id`, decided on its state read under the lock. */
    private change(id: string, decide: (x: Exchange) => ExchangeRefusal | Omit<ExchangeEvent, 'id' | 'at'>): { ok: true; exchange: Exchange } | ExchangeRefusal {
        const r = this.append<ExchangeRefusal | undefined>((events) => {
            const x = foldExchanges(events).find((e) => e.id === id);
            if (!x) { return { events: [], result: { ok: false, code: 'unknownExchange', error: `There is no exchange ${id}.` } }; }
            const d = decide(x);
            if ('ok' in d) { return { events: [], result: d }; }
            return { events: [{ ...d, id, at: this.now().toISOString() } as ExchangeEvent], result: undefined };
        });
        return r ?? { ok: true, exchange: this.exchange(id)! };
    }

    /** Under the lock: read the events, let `make` add some, append them, apply the cap. */
    private append<T>(make: (events: readonly ExchangeEvent[]) => { events: ExchangeEvent[]; result: T }): T {
        fs.mkdirSync(this.dir, { recursive: true });
        return withFileLock(this.exchangesFile, () => {
            const events = this.events();
            const r = make(events);
            if (!r.events.length) { return r.result; }
            const all = [...events, ...r.events];
            const cap = this.opts.cap ?? AGENT_EXCHANGE_CAP;
            const slack = this.opts.slack ?? DEFAULT_SLACK;
            if (foldExchanges(all).length > cap + slack) {
                const kept = capExchangeEvents(all, cap);
                const tmp = `${this.exchangesFile}.${process.pid}.tmp`;
                fs.writeFileSync(tmp, kept.map((e) => `${JSON.stringify(e)}\n`).join(''), 'utf-8');
                fs.renameSync(tmp, this.exchangesFile);
            } else {
                fs.appendFileSync(this.exchangesFile, r.events.map((e) => `${JSON.stringify(e)}\n`).join(''), 'utf-8');
            }
            return r.result;
        });
    }
}

/** What changed in the folder. */
export interface AgentExchangeChange {
    groups: boolean;
    exchanges: boolean;
}

function signature(file: string): string {
    try { const s = fs.statSync(file); return `${s.size}:${s.mtimeMs}`; } catch { return ''; }
}

/**
 * Follow the store's two files: `onChange` runs when either changed (written by this window or another), from
 * `fs.watch` on the folder or the sweep every `sweepMs`. Answers the stop function.
 */
export function watchAgentExchanges(store: AgentExchangeStore, onChange: (what: AgentExchangeChange) => void, opts: { sweepMs?: number } = {}): () => void {
    let last = { groups: signature(store.groupsFile), exchanges: signature(store.exchangesFile) };
    let stopped = false;
    let watcher: fs.FSWatcher | undefined;
    const check = (): void => {
        if (stopped) { return; }
        const now = { groups: signature(store.groupsFile), exchanges: signature(store.exchangesFile) };
        const what = { groups: now.groups !== last.groups, exchanges: now.exchanges !== last.exchanges };
        last = now;
        if (what.groups || what.exchanges) { try { onChange(what); } catch { /* the listener's own concern */ } }
    };
    const watch = (): void => {
        if (watcher || stopped) { return; }
        try {
            fs.mkdirSync(store.dir, { recursive: true });
            const w = fs.watch(store.dir, check);
            w.on('error', () => { try { w.close(); } catch { /* closed */ } watcher = undefined; });
            watcher = w;
        } catch { /* the sweep is enough */ }
    };
    watch();
    const timer = setInterval(() => { watch(); check(); }, Math.max(10, opts.sweepMs ?? SWEEP_MS));
    return () => { stopped = true; clearInterval(timer); try { watcher?.close(); } catch { /* closed */ } };
}
