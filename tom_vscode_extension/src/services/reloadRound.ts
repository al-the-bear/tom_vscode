/**
 * The reload round (reloadready1): every open window of this machine is made ready for a window reload, and every
 * prompt that was running goes on where it left off after it.
 *
 * - **The round** (`reload-round.json`, beside the window requests): its id, the window and quest that started it,
 *   when. The Prompt Queue's *Prepare all windows for reload* (or *@T: Prepare all windows for reload*) writes it and
 *   sends it to every other open window (window request `reloadRound`); a window opened while it is on has no part in
 *   it. It ends when every window that took part has reloaded (the last one removes it) or when it is cancelled.
 * - **A window's part** (`reload-round/<quest>.json`, keyed by the window's quest: a reload changes the window's id,
 *   not its quest): the window's running prompts — queue items sending and chat sends — each `working` (it was told
 *   to park), `parked` (it called `tomAi_readyForReload`, with its note), `asking` (it waits in an ask tool) or
 *   `waiting` (in `tomAi_waitFor`); the runs whose auto-send the round switched off (so a run the user had paused
 *   stays paused afterwards); `ready` once no prompt is `working` any more ({@link windowRoundReady}).
 * - **Parking** ({@link ReadyForReloadRegistry}): the tool's call blocks until the round ends. It is recorded as an
 *   open ask on its item (services/openAskRecord.ts), so the reload keeps the item `sending`; the window that starts
 *   after the reload answers it with {@link reloadContinueText} and the item goes on in its session. A cancel answers
 *   it with {@link RELOAD_CANCELLED_TEXT}.
 * - **The overview** ({@link reloadRoundOverview}): the starting window lists every window of the round — preparing
 *   (n of m parked), ready, reloaded, or *no answer* when an open window wrote nothing within
 *   {@link NO_ANSWER_MS}.
 * - **Still working** ({@link reloadBannerModel}): a prompt told to park longer than the configured bound
 *   (`reloadRound.stillWorkingMinutes`, default {@link DEFAULT_STILL_WORKING_MINUTES}) is marked *still working*:
 *   the user waits or reloads anyway (then it is resumable from its item, as after any reload).
 *
 * vscode-free (fs); the clock is passed in.
 */

import * as fs from 'fs';
import * as path from 'path';

/** The bound after which a prompt that has not parked is marked *still working*, in minutes. */
export const DEFAULT_STILL_WORKING_MINUTES = 10;

/** An open window that wrote no part within this time after the round started has not answered. */
export const NO_ANSWER_MS = 30_000;

/** What every running prompt is told when the round reaches its window. */
export const RELOAD_ROUND_MESSAGE =
    '[The window is being prepared for a reload (the user pressed *Prepare all windows for reload*). Finish the tool call '
    + 'in hand, then call `tomAi_readyForReload` with a note of what you were doing and what you will do next, instead '
    + 'of asking the user or starting anything long. The call waits until the window has been reloaded; then you go on '
    + 'where you left off.]';

/** The answer a parked wait gets when the round is cancelled. */
export const RELOAD_CANCELLED_TEXT = 'No reload: the user cancelled the preparation. Go on where you left off.';

/** The answer a parked wait gets after the reload. */
export function reloadContinueText(note: string | undefined): string {
    const n = (note ?? '').trim();
    return `The window was reloaded; continue where you left off.${n ? `\n\nYour note before the reload: ${n}` : ''}`;
}

/** `reloadRound.stillWorkingMinutes`: a number above 0, else the default. */
export function stillWorkingMinutesOf(configured: unknown): number {
    return typeof configured === 'number' && Number.isFinite(configured) && configured > 0 ? configured : DEFAULT_STILL_WORKING_MINUTES;
}

/** A reload round. */
export interface ReloadRound {
    id: string;
    /** The window that started it (its window-status id) and its quest. */
    windowId: string;
    quest: string;
    /** ISO time. */
    at: string;
    /** The windows (their quest keys) that reloaded already: cleared from the overview. */
    reloaded?: string[];
    /** The windows (their quest keys) that left the round with *Cancel here*: cleared from the overview. */
    left?: string[];
}

/** Where a running prompt of a window stands in the round. */
export type RoundPromptStatus = 'working' | 'parked' | 'asking' | 'waiting';

/** A running prompt of a window in the round. */
export interface RoundPrompt {
    /** The queue item (or chat send) id. */
    id: string;
    run: string;
    session: string;
    kind: 'item' | 'chat';
    /** What it works on: its prompt's first line. */
    title: string;
    status: RoundPromptStatus;
    /** Its note (parked). */
    note?: string;
    /** When it was told to park (ISO). */
    since: string;
    /** When it parked (ISO). */
    parkedAt?: string;
}

/** A window's part in the round. */
export interface WindowRoundState {
    roundId: string;
    windowId: string;
    quest: string;
    prompts: RoundPrompt[];
    /** The runs whose auto-send the round switched off (put back after the reload or a cancel). */
    restoreRuns: string[];
    /** When the round reached the window (ISO). */
    startedAt: string;
    /** ISO time of the last write. */
    updatedAt: string;
    /** Every prompt parked or waiting: the window may reload. */
    ready: boolean;
}

let rootDir: string | undefined;

/** The folder (the window requests' folder of the global storage); set at activation. */
export function configureReloadRound(dir: string | undefined): void {
    rootDir = dir;
}

function roundFile(): string | undefined {
    return rootDir ? path.join(rootDir, 'reload-round.json') : undefined;
}

function statesDir(): string | undefined {
    return rootDir ? path.join(rootDir, 'reload-round') : undefined;
}

/** The key of a window's part: its quest (`default` without one), safe as a file name. */
export function windowRoundKey(quest: string | undefined): string {
    return (quest || 'default').replace(/[^A-Za-z0-9_.-]/g, '_');
}

function stateFile(quest: string | undefined): string | undefined {
    const dir = statesDir();
    return dir ? path.join(dir, `${windowRoundKey(quest)}.json`) : undefined;
}

function writeAtomic(file: string, text: string): void {
    fs.mkdirSync(path.dirname(file), { recursive: true });
    const tmp = `${file}.${process.pid}.${Date.now().toString(36)}.tmp`;
    fs.writeFileSync(tmp, text, 'utf8');
    fs.renameSync(tmp, file);
}

function str(r: Record<string, unknown>, k: string): string {
    return typeof r[k] === 'string' ? r[k] as string : '';
}

/** A round read back; undefined when it is none. */
export function parseReloadRound(raw: unknown): ReloadRound | undefined {
    if (!raw || typeof raw !== 'object') { return undefined; }
    const r = raw as Record<string, unknown>;
    if (!str(r, 'id') || !str(r, 'at')) { return undefined; }
    const keys = (v: unknown): string[] => (Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : []);
    const reloaded = keys(r.reloaded);
    const left = keys(r.left);
    return {
        id: str(r, 'id'), windowId: str(r, 'windowId'), quest: str(r, 'quest') || 'default', at: str(r, 'at'),
        ...(reloaded.length ? { reloaded } : {}), ...(left.length ? { left } : {}),
    };
}

const STATUSES: readonly RoundPromptStatus[] = ['working', 'parked', 'asking', 'waiting'];

/** A window's part read back; undefined when it is none. */
export function parseWindowRoundState(raw: unknown): WindowRoundState | undefined {
    if (!raw || typeof raw !== 'object') { return undefined; }
    const r = raw as Record<string, unknown>;
    if (!str(r, 'roundId')) { return undefined; }
    const prompts: RoundPrompt[] = [];
    for (const p of Array.isArray(r.prompts) ? r.prompts : []) {
        if (!p || typeof p !== 'object') { continue; }
        const q = p as Record<string, unknown>;
        const status = STATUSES.includes(q.status as RoundPromptStatus) ? q.status as RoundPromptStatus : 'working';
        if (!str(q, 'id')) { continue; }
        prompts.push({
            id: str(q, 'id'), run: str(q, 'run') || 'default', session: str(q, 'session'), kind: q.kind === 'chat' ? 'chat' : 'item',
            title: str(q, 'title'), status, since: str(q, 'since'),
            ...(str(q, 'note') ? { note: str(q, 'note') } : {}), ...(str(q, 'parkedAt') ? { parkedAt: str(q, 'parkedAt') } : {}),
        });
    }
    return {
        roundId: str(r, 'roundId'), windowId: str(r, 'windowId'), quest: str(r, 'quest') || 'default', prompts,
        restoreRuns: Array.isArray(r.restoreRuns) ? r.restoreRuns.filter((x): x is string => typeof x === 'string') : [],
        startedAt: str(r, 'startedAt'), updatedAt: str(r, 'updatedAt'), ready: windowRoundReady(prompts),
    };
}

/** The round that is on, if any. */
export function readReloadRound(): ReloadRound | undefined {
    const file = roundFile();
    if (!file) { return undefined; }
    try { return parseReloadRound(JSON.parse(fs.readFileSync(file, 'utf8'))); } catch { return undefined; }
}

/** Record the round (`undefined`: ended, the file removed). */
export function writeReloadRound(round: ReloadRound | undefined): boolean {
    const file = roundFile();
    if (!file) { return false; }
    try {
        if (round) { writeAtomic(file, `${JSON.stringify(round, null, 2)}\n`); } else { fs.rmSync(file, { force: true }); }
        return true;
    } catch { return false; }
}

/** Quest `quest`'s part in the round, if it takes part. */
export function readWindowRoundState(quest: string | undefined): WindowRoundState | undefined {
    const file = stateFile(quest);
    if (!file) { return undefined; }
    try { return parseWindowRoundState(JSON.parse(fs.readFileSync(file, 'utf8'))); } catch { return undefined; }
}

/** Write a window's part (`ready` derived); `undefined`: the part removed. */
export function writeWindowRoundState(quest: string | undefined, state: WindowRoundState | undefined): void {
    const file = stateFile(quest);
    if (!file) { return; }
    try {
        if (!state) { fs.rmSync(file, { force: true }); return; }
        writeAtomic(file, `${JSON.stringify({ ...state, ready: windowRoundReady(state.prompts) }, null, 2)}\n`);
    } catch { /* best effort: the window keeps its part in memory */ }
}

/** Every window's part of round `roundId` (all rounds' when undefined). */
export function readAllWindowRoundStates(roundId?: string): WindowRoundState[] {
    const dir = statesDir();
    if (!dir) { return []; }
    let names: string[] = [];
    try { names = fs.readdirSync(dir).filter((n) => n.endsWith('.json')); } catch { return []; }
    const out: WindowRoundState[] = [];
    for (const name of names) {
        try {
            const s = parseWindowRoundState(JSON.parse(fs.readFileSync(path.join(dir, name), 'utf8')));
            if (s && (roundId === undefined || s.roundId === roundId)) { out.push(s); }
        } catch { /* written meanwhile */ }
    }
    return out.sort((a, b) => a.quest.localeCompare(b.quest));
}

/** Remove every window's part (the round ended); answers how many were removed. */
export function clearWindowRoundStates(): number {
    const dir = statesDir();
    if (!dir) { return 0; }
    let n = 0;
    try {
        for (const name of fs.readdirSync(dir)) { fs.rmSync(path.join(dir, name), { force: true }); n++; }
    } catch { /* none */ }
    return n;
}

/** Whether a window is ready: no prompt of it is still working (none running: ready at once). */
export function windowRoundReady(prompts: readonly Pick<RoundPrompt, 'status'>[]): boolean {
    return prompts.every((p) => p.status !== 'working');
}

/** The prompts parked (or waiting in an ask or a wait) of a window. */
export function parkedCount(prompts: readonly Pick<RoundPrompt, 'status'>[]): number {
    return prompts.filter((p) => p.status !== 'working').length;
}

/** An open window as the overview sees it. */
export interface RoundWindow {
    windowId: string;
    quest: string;
}

/** One window of the overview. */
export interface RoundOverviewRow {
    quest: string;
    windowId: string;
    state: 'preparing' | 'ready' | 'noAnswer';
    parked: number;
    total: number;
    /** The starting window. */
    starter?: boolean;
}

/**
 * The windows of the round: those that wrote their part, and the open windows that did not (no answer after
 * {@link NO_ANSWER_MS}); a window that reloaded already (`round.reloaded`) or left it with *Cancel here*
 * (`round.left`) is cleared from it.
 */
export function reloadRoundOverview(round: ReloadRound, states: readonly WindowRoundState[], openWindows: readonly RoundWindow[], nowMs: number): { rows: RoundOverviewRow[]; allReady: boolean } {
    const rows: RoundOverviewRow[] = [];
    const seen = new Set<string>();
    for (const s of states) {
        if (s.roundId !== round.id) { continue; }
        seen.add(windowRoundKey(s.quest));
        rows.push({
            quest: s.quest, windowId: s.windowId, state: windowRoundReady(s.prompts) ? 'ready' : 'preparing', parked: parkedCount(s.prompts), total: s.prompts.length,
            ...(windowRoundKey(s.quest) === windowRoundKey(round.quest) ? { starter: true } : {}),
        });
    }
    const started = Date.parse(round.at);
    const late = Number.isFinite(started) ? nowMs - started >= NO_ANSWER_MS : true;
    const cleared = new Set([...(round.reloaded ?? []), ...(round.left ?? [])]);
    for (const w of openWindows) {
        const key = windowRoundKey(w.quest);
        if (seen.has(key) || cleared.has(key)) { continue; }
        seen.add(key);
        rows.push({ quest: w.quest || 'default', windowId: w.windowId, state: late ? 'noAnswer' : 'preparing', parked: 0, total: 0 });
    }
    rows.sort((a, b) => (a.starter === b.starter ? a.quest.localeCompare(b.quest) : a.starter ? -1 : 1));
    return { rows, allReady: rows.length > 0 && rows.every((r) => r.state === 'ready') };
}

/** One prompt of the banner. */
export interface ReloadBannerPrompt {
    id: string;
    run: string;
    session: string;
    kind: 'item' | 'chat';
    title: string;
    /** parked (✓ with its note), asking, waiting, working, or stillWorking (past the bound). */
    mark: 'parked' | 'asking' | 'waiting' | 'working' | 'stillWorking';
    note?: string;
}

/** What every Tom panel shows while a round is on (the same model in each). */
export interface ReloadBannerModel {
    state: 'preparing' | 'ready';
    title: string;
    text: string;
    prompts: ReloadBannerPrompt[];
    /** The starting window: the windows of the round. */
    windows?: RoundOverviewRow[];
    /** The starting window: every window is ready. */
    allReady?: boolean;
    /** This window started the round (Cancel ends it everywhere). */
    starter: boolean;
    roundId: string;
}

/**
 * The banner of a window taking part in `round` (undefined: it takes no part). A prompt told to park longer than
 * `stillWorkingMs` ago and not parked yet is marked `stillWorking`.
 */
export function reloadBannerModel(o: {
    round: ReloadRound;
    own: WindowRoundState | undefined;
    starter: boolean;
    overview?: { rows: RoundOverviewRow[]; allReady: boolean };
    nowMs: number;
    stillWorkingMs: number;
}): ReloadBannerModel | undefined {
    if (!o.own || o.own.roundId !== o.round.id) { return undefined; }
    const ready = windowRoundReady(o.own.prompts);
    const prompts: ReloadBannerPrompt[] = o.own.prompts.map((p) => {
        const since = Date.parse(p.since);
        const overdue = p.status === 'working' && Number.isFinite(since) && o.nowMs - since >= o.stillWorkingMs;
        return {
            id: p.id, run: p.run, session: p.session, kind: p.kind, title: p.title,
            mark: overdue ? 'stillWorking' : p.status,
            ...(p.note ? { note: p.note } : {}),
        };
    });
    const parked = parkedCount(o.own.prompts);
    const text = !o.own.prompts.length
        ? 'Nothing runs in this window: it is ready for the reload.'
        : ready
            ? `All ${o.own.prompts.length} running prompt(s) of this window are parked: reload now, they go on where they left off.`
            : `${parked} of ${o.own.prompts.length} running prompt(s) parked. No new item starts; the others finish their tool call in hand and park.`;
    return {
        state: ready ? 'ready' : 'preparing',
        title: ready ? 'Ready for reload' : 'Preparing for reload',
        text,
        prompts,
        ...(o.starter && o.overview ? { windows: o.overview.rows, allReady: o.overview.allReady } : {}),
        starter: o.starter,
        roundId: o.round.id,
    };
}

/**
 * The open waits of `tomAi_readyForReload`, by queue item: each call blocks until the round ends here — the reload
 * (the window that starts afterwards answers the restored call), or a cancel ({@link answerAll}).
 */
export class ReadyForReloadRegistry {
    private static _instance: ReadyForReloadRegistry | undefined;
    static get instance(): ReadyForReloadRegistry {
        if (!this._instance) { this._instance = new ReadyForReloadRegistry(); }
        return this._instance;
    }

    private readonly waits = new Map<string, Array<(text: string) => void>>();

    /** Park item `itemId`: answers the text the wait is answered with. */
    park(itemId: string): Promise<string> {
        return new Promise<string>((resolve) => {
            this.waits.set(itemId, [...(this.waits.get(itemId) ?? []), resolve]);
        });
    }

    /** Whether item `itemId` is parked here. */
    isParked(itemId: string): boolean {
        return (this.waits.get(itemId)?.length ?? 0) > 0;
    }

    /** The items parked here. */
    parked(): string[] {
        return [...this.waits.keys()];
    }

    /** Answer item `itemId`'s wait; answers whether it was parked. */
    answer(itemId: string, text: string): boolean {
        const w = this.waits.get(itemId);
        if (!w) { return false; }
        this.waits.delete(itemId);
        for (const resolve of w) { resolve(text); }
        return true;
    }

    /** Answer every wait; answers the items. */
    answerAll(text: string): string[] {
        const ids = [...this.waits.keys()];
        for (const id of ids) { this.answer(id, text); }
        return ids;
    }
}
