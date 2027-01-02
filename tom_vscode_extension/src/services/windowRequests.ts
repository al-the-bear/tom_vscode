/**
 * Requests from one window on this machine to another, and the asks each
 * window has open — what USER NOTIFICATIONS needs to answer an ask of another
 * window, or continue another window's queue, from wherever the user is.
 *
 * Both live under one folder of the extension's global storage, shared by
 * every window:
 *
 * - `interactions/<windowId>.json` — the asks the window has open, as the
 *   Q&A editor renders them (InteractionView: id, kind, run, title, data),
 *   written by the window whenever they change. Another window reads it to show
 *   one of them in its own Q&A editor (a stand-in, `proxyOf`).
 * - `requests/<windowId>/<time>-<n>.json` — a request to the window: `answerAsk`
 *   (the response the stand-in's panel or a USER NOTIFICATIONS row produced,
 *   for the ask `id`) or `revealAsk` (bring the ask `id` forward: an MD
 *   Browser ask's panel) or
 *   `resumeRun` (switch the run's auto-send on) or `setAspectChoice` (one
 *   aspect section's choice in the window level, the all-windows change of the
 *   guideline selector; `option` absent: *Don't add*) or `renameAspectChoices`
 *   (a guideline section or option renamed: carry the choices the window holds
 *   in memory over to the new name) or `setNightMode` (night mode on or off in
 *   the window, services/nightMode.ts) or `controlRun` (a control item of
 *   another window starts, pauses, interrupts or resumes a run of this one —
 *   `run: '*'` every run; `by` names the item's quest/run, vscimpb187) or
 *   `silence` / `unsilence` (the workspace silenced for a reconcile, or the
 *   silence lifted: services/workspaceSilence.ts) or `setChatVariable` (a
 *   control item sets a chat variable of a run of this window) or `proceedRun`
 *   (a control item or a phone proceeds a run's process here; `expect`: refused when the run's position is no longer
 *   that one; a user's own step only with `confirmed`) or `resendItem` (a failed or parked item of a run resent, set
 *   back to pending or retried now — the run's first failed item when `itemId` is absent) or `continueCheckpoint`
 *   (the user passed a checkpoint item of this window from another window's
 *   USER NOTIFICATIONS, vscimpb188) or `timedRequest` (a timed-request tool
 *   run on this window's timer for another window's agent:
 *   tools/timedQuestRouting.ts, collab_execution 02_cex3) or `createLane` (a
 *   lane of this window's quest created for another window's agent,
 *   tomAi_createProcessRun, 05_cex2; left in the quest's folder when no window
 *   of it is open, it is the quest's inbox: its window creates the lane when
 *   it starts) or `remoteRevoke` (a remote-control device revoked in another
 *   window: the master closes its live channels, handlers/remotePairing-handler.ts) or `remoteTestPush` (a test push
 *   from another window's Status Page, sent by the master, handlers/remotePush-handler.ts) or `takeProcessDecision`
 *   (a decision's option taken in the run's window for a paired phone, as Decide… takes it) or `finishReviewRound`
 *   (Finish review round on a run waiting at a review, for a paired phone: a decision after it is left open and its
 *   choices come back in the reply's `data`; services/processActionService.ts) or `reloadRound` / `reloadRoundCancel`
 *   (another window started a reload round, or cancelled it: services/reloadRound.ts). The window takes each file,
 *   deletes it and carries it out.
 * - `requests/_quest/<quest>/<time>-<n>.json` — a request to whichever window
 *   of `<quest>` is open (vscimpb214): what a run of a quest is asked to do
 *   (the control items' requests, resuming a run, passing a checkpoint)
 *   outlives a reload of its window, whose id changes with the reload — the
 *   reloaded window takes what was left for its predecessor. One window takes
 *   each file (the unlink decides); a window never takes its own.
 * - `replies/<id>.json` — the taker's answer to a request sent with `reply`
 *   (`{ok, window, quest, detail?, error?, data?}`): a control item waits for it, so
 *   its answer says what the other window did, not that a file was written.
 *
 * Each window takes its requests by a sweep every few seconds
 * ({@link REQUEST_SWEEP_MS}); a file watcher only makes it sooner (in some
 * extension hosts `fs.watch` delivers nothing, so the sweep is the mechanism).
 * A request another window has not taken after {@link REQUEST_TAKE_LIMIT_MS}
 * is reported (the sender's notice, the RUNS view).
 *
 * vscode-free (fs).
 */

import * as fs from 'fs';
import * as path from 'path';

import { parseAspectRename, type AspectRename } from '../utils/aspectRename';
import type { InteractionView } from './userInteractions';
import type { WorkspaceSilence } from './workspaceSilence';
import type { ReloadRound } from './reloadRound';

/** How often a window looks for its requests and for changed asks (the sweep; the watcher only makes it sooner). */
export const REQUEST_SWEEP_MS = 3_000;

/** How long a request may wait to be taken before it counts as not taken (decision 1 of vscimpb214: 2 minutes). */
export const REQUEST_TAKE_LIMIT_MS = 120_000;

/** Where a request goes: one window, or whichever window of a quest is open (survives the window's reload). */
export type RequestTarget = string | { windowId?: string; quest?: string };

/** A request written, to wait for its reply or withdraw it. */
export interface RequestHandle {
    id: string;
    file: string;
    /** Who it went to: a window id, or `quest <id>`. */
    to: string;
    sentAt: number;
}

/** A taker's answer to a request sent with `reply`. */
export interface RequestReply {
    ok: boolean;
    /** The window that took it. */
    window: string;
    quest?: string;
    detail?: string;
    error?: string;
    /** What the sender reads beside the text (a decision left open: its run and choices). */
    data?: Record<string, unknown>;
    at: string;
}

/** What a handler answers: carried out (true), not (false), or with a detail / error; possibly later. */
export type RequestOutcome = boolean | { ok: boolean; detail?: string; error?: string; data?: Record<string, unknown> };

/** What a `resendItem` request does with a failed or parked item: send its last stage again, set it back to pending, or retry a parked one now. */
export type ResendItemMode = 'resend' | 'pending' | 'retryNow';

/** What a `controlRun` request does to the run (vscimpb187). */
export type RunControlAction = 'start' | 'pause' | 'interrupt' | 'resume';

/** A request to a window. */
export type WindowRequest =
    | { type: 'answerAsk'; id: string; response: Record<string, unknown>; from?: string }
    | { type: 'revealAsk'; id: string; from?: string }
    | { type: 'resumeRun'; run: string; from?: string }
    | { type: 'setAspectChoice'; section: string; option?: string | string[]; from?: string }
    | { type: 'renameAspectChoices'; rename: AspectRename; from?: string }
    | { type: 'setNightMode'; on: boolean; from?: string }
    | { type: 'controlRun'; action: RunControlAction; run: string; hard?: boolean; by: string; from?: string }
    | { type: 'silence'; silence: WorkspaceSilence; from?: string }
    | { type: 'unsilence'; from?: string }
    | { type: 'setChatVariable'; run: string; name: string; value: string; by: string; from?: string }
    | { type: 'proceedRun'; run: string; by: string; expect?: string; confirmed?: boolean; from?: string }
    | { type: 'resendItem'; run: string; itemId?: string; mode: ResendItemMode; by: string; from?: string }
    | { type: 'continueCheckpoint'; itemId: string; from?: string }
    | { type: 'openRun'; run: string; show: 'question' | 'queue'; from?: string }
    | { type: 'timedRequest'; tool: string; input: Record<string, unknown>; from?: string }
    | { type: 'createLane'; input: Record<string, unknown>; from?: string }
    | { type: 'remoteRevoke'; deviceId: string; from?: string }
    | { type: 'remoteTestPush'; subscriptionId: string; from?: string }
    | { type: 'takeProcessDecision'; run: string; label: string; from?: string }
    | { type: 'finishReviewRound'; run: string; from?: string }
    | { type: 'alignProfile'; profileId?: string; resetRuns: boolean; from?: string }
    | { type: 'reloadRound'; round: ReloadRound; from?: string }
    | { type: 'reloadRoundCancel'; roundId: string; from?: string };

/** What a window does with the requests it is sent. */
export interface WindowRequestHandlers {
    answerAsk(id: string, response: Record<string, unknown>): boolean;
    /**
     * A phone's click on an MD Browser ask of this window (`answerAsk` with an `mdButton` response naming the device in
     * `from`): answered once the click's consequences are known. Unset: `answerAsk` takes it.
     */
    answerMdButton?(id: string, response: Record<string, unknown>): Promise<RequestOutcome>;
    /** Bring ask `id` forward where it waits (an MD Browser ask: its panel). */
    revealAsk?(id: string): boolean;
    resumeRun(run: string): boolean;
    /** Set `section` to `option` in this window's guideline choices (undefined: *Don't add*). */
    setAspectChoice?(section: string, option: string | string[] | undefined): boolean;
    /** A guideline section or option renamed: carry this window's choices in memory over. */
    renameAspectChoices?(rename: AspectRename): boolean;
    /** Night mode on or off in this window (the all-windows switch of the Prompt Queue's night-mode button). */
    setNightMode?(on: boolean): boolean;
    /** Another window's control item acts on a run of this window (`'*'`: every run); `by` names it (`quest/run`). */
    controlRun?(action: RunControlAction, run: string, opts: { hard: boolean; by: string }): RequestOutcome | Promise<RequestOutcome>;
    /** The workspace is silenced (another window's silence item). */
    silence?(silence: WorkspaceSilence): boolean;
    /** The silence is lifted. */
    unsilence?(): boolean;
    /** Another window's control item sets chat variable `name` of run `run` ('' deletes it). */
    setChatVariable?(run: string, name: string, value: string, by: string): RequestOutcome | Promise<RequestOutcome>;
    /** Another window's control item proceeds run `run`'s process. */
    proceedRun?(run: string, by: string, opts?: { expect?: string; confirmed?: boolean }): RequestOutcome | Promise<RequestOutcome>;
    /** A failed or parked item of run `run` (`itemId`, else its first failed item) resent, set back to pending or retried now. */
    resendItem?(run: string, itemId: string | undefined, mode: ResendItemMode, by: string): RequestOutcome | Promise<RequestOutcome>;
    /** The user passed checkpoint item `itemId` of this window (from another window's USER NOTIFICATIONS). */
    continueCheckpoint?(itemId: string): boolean;
    /** The RUNS view's state chip in another window (vscimpb209): run `run` selected here, its question or its queue shown. */
    openRun?(run: string, show: 'question' | 'queue'): boolean;
    /** Another window's agent runs timed-request tool `tool` on this window's timer; the detail is the tool's JSON. */
    timedRequest?(tool: string, input: Record<string, unknown>): RequestOutcome | Promise<RequestOutcome>;
    /** Another window's agent creates a lane of this window's quest (tomAi_createProcessRun, 05_cex2); the detail is the tool's JSON. */
    createLane?(input: Record<string, unknown>): RequestOutcome | Promise<RequestOutcome>;
    /** Another window revoked a remote-control device: the master closes its live channels (handlers/remotePairing-handler.ts). */
    remoteRevoke?(deviceId: string): RequestOutcome;
    /** Another window's Status Page asks the master for a test push to subscription `subscriptionId` (handlers/remotePush-handler.ts). */
    remoteTestPush?(subscriptionId: string): RequestOutcome | Promise<RequestOutcome>;
    /** A paired phone takes the decision's option `label` of run `run` (services/processActionService.ts). */
    takeProcessDecision?(run: string, label: string): RequestOutcome | Promise<RequestOutcome>;
    /** A paired phone finishes the review round of run `run`: a decision after it is left open (`data.decision`). */
    finishReviewRound?(run: string): RequestOutcome | Promise<RequestOutcome>;
    /**
     * Another window aligns the profile defaults (profui1): this quest's default becomes `profileId` (undefined: the
     * workspace default), `resetRuns`: its runs use it; the reply's `data.runsReset` lists the runs reset.
     */
    alignProfile?(profileId: string | undefined, resetRuns: boolean): RequestOutcome | Promise<RequestOutcome>;
    /** Another window started a reload round (reloadready1, services/reloadRound.ts): this window takes part. */
    reloadRound?(round: ReloadRound): RequestOutcome;
    /** The starting window cancelled the reload round `roundId`: this window's part ends, its parked prompts go on. */
    reloadRoundCancel?(roundId: string): RequestOutcome;
}

let rootDir: string | undefined;
let ownWindow: string | undefined;
let ownQuest: string | undefined;
let counter = 0;

/** Requests this window sent and watches: told about once when not taken in time (the sender's notice). */
const watched = new Map<string, { handle: RequestHandle; type: string }>();
let notTakenListener: ((info: { to: string; type: string; waitedMs: number }) => void) | undefined;

/** Register the folder (global storage), this window's id and its quest (activation; the quest takes quest requests). */
export function configureWindowRequests(dir: string | undefined, windowId: string | undefined, quest?: string): void {
    rootDir = dir;
    ownWindow = windowId;
    ownQuest = quest && quest !== 'default' ? quest : undefined;
    watched.clear();
}

/** What the sender does when a request it sent was not taken in time (a warning; once per request). */
export function onRequestNotTaken(listener: ((info: { to: string; type: string; waitedMs: number }) => void) | undefined): void {
    notTakenListener = listener;
}

function interactionsFile(windowId: string): string | undefined {
    return rootDir ? path.join(rootDir, 'interactions', `${windowId}.json`) : undefined;
}

function requestsDir(windowId: string): string | undefined {
    return rootDir ? path.join(rootDir, 'requests', windowId) : undefined;
}

/** The folder of requests to whichever window of `quest` is open. */
function questRequestsDir(quest: string): string | undefined {
    return rootDir && quest ? path.join(rootDir, 'requests', '_quest', quest) : undefined;
}

function replyFile(id: string): string | undefined {
    return rootDir ? path.join(rootDir, 'replies', `${id}.json`) : undefined;
}

/** A quest-addressed target when it names a quest, else the window's folder. */
function targetDir(target: RequestTarget): { dir: string | undefined; to: string } {
    if (typeof target === 'string') { return { dir: requestsDir(target), to: target }; }
    if (target.quest) { return { dir: questRequestsDir(target.quest), to: `quest ${target.quest}` }; }
    return { dir: target.windowId ? requestsDir(target.windowId) : undefined, to: target.windowId ?? '' };
}

function writeAtomic(file: string, text: string): void {
    fs.mkdirSync(path.dirname(file), { recursive: true });
    const tmp = `${file}.${process.pid}.${counter++}.tmp`;
    fs.writeFileSync(tmp, text, 'utf8');
    fs.renameSync(tmp, file);
}

/** Write this window's open asks (its own; stand-ins are left out). */
export function publishInteractions(views: readonly InteractionView[]): void {
    const file = ownWindow ? interactionsFile(ownWindow) : undefined;
    if (!file) { return; }
    try {
        const own = views.filter((v) => !v.proxyOf);
        writeAtomic(file, `${JSON.stringify({ windowId: ownWindow, at: new Date().toISOString(), interactions: own })}\n`);
    } catch { /* best effort: another window then says the ask is not found */ }
}

/** The asks window `windowId` has open, as it last wrote them (none when unknown). */
export function readWindowInteractions(windowId: string): InteractionView[] {
    const file = interactionsFile(windowId);
    if (!file) { return []; }
    try {
        const raw = JSON.parse(fs.readFileSync(file, 'utf8')) as { interactions?: unknown };
        return Array.isArray(raw.interactions) ? raw.interactions as InteractionView[] : [];
    } catch { return []; }
}

/** The folder of every window's open asks (`interactions/`), undefined before activation. */
export function interactionsFolder(): string | undefined {
    return rootDir ? path.join(rootDir, 'interactions') : undefined;
}

/** Every other window's published asks (the Q&A editor lists them): one entry per window that wrote any. */
export function listWindowInteractions(): Array<{ windowId: string; interactions: InteractionView[] }> {
    if (!rootDir) { return []; }
    let names: string[] = [];
    try { names = fs.readdirSync(path.join(rootDir, 'interactions')).filter((n) => n.endsWith('.json')); } catch { return []; }
    return names
        .map((n) => n.slice(0, -'.json'.length))
        .filter((w) => w !== ownWindow)
        .map((windowId) => ({ windowId, interactions: readWindowInteractions(windowId) }))
        .filter((w) => w.interactions.length > 0);
}

/**
 * Write `request` for `target` (a window id, or `{quest}`: whichever window of
 * the quest is open). `reply`: the taker answers in a reply file
 * ({@link readRequestReply}). `watch` (default true): the sender is told once
 * when it is not taken in time ({@link onRequestNotTaken}). Answers the handle,
 * or undefined when it could not be written.
 */
export function postWindowRequest(target: RequestTarget, request: WindowRequest, opts: { reply?: boolean; watch?: boolean } = {}): RequestHandle | undefined {
    const { dir, to } = targetDir(target);
    if (!dir) { return undefined; }
    const id = `${Date.now().toString(36)}-${process.pid}-${counter++}`;
    const file = path.join(dir, `${id}.json`);
    try {
        // `requestId`, not `id`: an ask's request carries the ask's `id`.
        writeAtomic(file, `${JSON.stringify({ ...request, requestId: id, ...(ownWindow ? { from: ownWindow } : {}), ...(opts.reply ? { reply: true } : {}) })}\n`);
    } catch { return undefined; }
    const handle: RequestHandle = { id, file, to, sentAt: Date.now() };
    if (opts.watch !== false) { watched.set(id, { handle, type: request.type }); }
    return handle;
}

/** Send `request` to `target` (a window id, or `{quest}`); answers whether it was written. */
export function sendWindowRequest(target: RequestTarget, request: WindowRequest): boolean {
    return postWindowRequest(target, request) !== undefined;
}

/** Whether the request still waits to be taken. */
export function requestPending(handle: RequestHandle): boolean {
    return fs.existsSync(handle.file);
}

/** The taker's reply to `handle`, once written (read once: the file is removed). */
export function readRequestReply(handle: RequestHandle): RequestReply | undefined {
    const file = replyFile(handle.id);
    if (!file) { return undefined; }
    let reply: RequestReply | undefined;
    try { reply = JSON.parse(fs.readFileSync(file, 'utf8')) as RequestReply; } catch { return undefined; }
    try { fs.unlinkSync(file); } catch { /* read twice at worst */ }
    watched.delete(handle.id);
    return reply;
}

/** Withdraw a request not taken yet (its item stopped): answers whether it was still waiting. */
export function withdrawWindowRequest(handle: RequestHandle): boolean {
    watched.delete(handle.id);
    const reply = replyFile(handle.id);
    if (reply) { try { fs.unlinkSync(reply); } catch { /* none */ } }
    try { fs.unlinkSync(handle.file); return true; } catch { return false; }
}

/**
 * The requests addressed to quest `quest` that no window took yet (its window is not open, or has not taken them):
 * a lane created through the inbox is named here until its window starts (lanevis1).
 */
export function pendingQuestRequests(quest: string): WindowRequest[] {
    const dir = questRequestsDir(quest);
    if (!dir) { return []; }
    let names: string[] = [];
    try { names = fs.readdirSync(dir).filter((x) => x.endsWith('.json')); } catch { return []; }
    const out: WindowRequest[] = [];
    for (const name of names) {
        try { out.push(JSON.parse(fs.readFileSync(path.join(dir, name), 'utf8')) as WindowRequest); } catch { /* taken meanwhile */ }
    }
    return out;
}

/** The requests waiting for window `windowId` (and for its quest) longer than `limitMs`: the views show them. */
export function untakenRequestCount(windowId: string, quest: string | undefined, nowMs = Date.now(), limitMs = REQUEST_TAKE_LIMIT_MS): number {
    let n = 0;
    for (const dir of [requestsDir(windowId), quest && quest !== 'default' ? questRequestsDir(quest) : undefined]) {
        if (!dir) { continue; }
        let names: string[] = [];
        try { names = fs.readdirSync(dir).filter((x) => x.endsWith('.json')); } catch { continue; }
        for (const name of names) {
            try { if (nowMs - fs.statSync(path.join(dir, name)).mtimeMs > limitMs) { n++; } } catch { /* taken meanwhile */ }
        }
    }
    return n;
}

/** How long an unread reply is kept (its sender stopped waiting, or never waited: a hard interrupt's). */
export const REPLY_KEEP_MS = 3_600_000;

/** Remove the replies nobody read within {@link REPLY_KEEP_MS}. */
export function clearOldReplies(nowMs = Date.now()): number {
    const dir = rootDir ? path.join(rootDir, 'replies') : undefined;
    if (!dir) { return 0; }
    let removed = 0;
    let names: string[] = [];
    try { names = fs.readdirSync(dir); } catch { return 0; }
    for (const name of names) {
        const file = path.join(dir, name);
        try { if (nowMs - fs.statSync(file).mtimeMs > REPLY_KEEP_MS) { fs.unlinkSync(file); removed++; } } catch { /* gone */ }
    }
    return removed;
}

/** The sender's side of the sweep: a watched request not taken in time is reported once; a taken one is forgotten. */
export function checkSentRequests(nowMs = Date.now(), limitMs = REQUEST_TAKE_LIMIT_MS): number {
    let late = 0;
    for (const [id, w] of [...watched]) {
        if (!fs.existsSync(w.handle.file)) { watched.delete(id); continue; }
        if (nowMs - w.handle.sentAt < limitMs) { continue; }
        watched.delete(id);
        late++;
        try { notTakenListener?.({ to: w.handle.to, type: w.type, waitedMs: nowMs - w.handle.sentAt }); } catch { /* a notice only */ }
    }
    return late;
}

/** A `renameAspectChoices` request: carried out when the window handles it and the rename is one. */
function takeRename(handlers: WindowRequestHandlers, value: unknown): boolean {
    const rename = parseAspectRename(value);
    return rename !== undefined && handlers.renameAspectChoices !== undefined && handlers.renameAspectChoices(rename);
}

function isRunControlAction(value: unknown): value is RunControlAction {
    return value === 'start' || value === 'pause' || value === 'interrupt' || value === 'resume';
}

/** Carry out one request with the window's handlers: its outcome (a promise when the handler answers later). */
function carryOut(handlers: WindowRequestHandlers, request: WindowRequest): RequestOutcome | Promise<RequestOutcome> {
    switch (request.type) {
        case 'answerAsk': {
            const response = request.response ?? {};
            if (handlers.answerMdButton && response.type === 'mdButton' && typeof response.from === 'string' && response.from) {
                return handlers.answerMdButton(String(request.id), response);
            }
            return handlers.answerAsk(String(request.id), response);
        }
        case 'revealAsk': return handlers.revealAsk ? handlers.revealAsk(String(request.id)) : false;
        case 'resumeRun': return handlers.resumeRun(String(request.run));
        case 'setAspectChoice':
            return handlers.setAspectChoice
                ? handlers.setAspectChoice(String(request.section), (typeof request.option === 'string' && request.option) || (Array.isArray(request.option) && request.option.length) ? request.option : undefined)
                : false;
        case 'renameAspectChoices': return takeRename(handlers, request.rename);
        case 'setNightMode': return handlers.setNightMode ? handlers.setNightMode(request.on === true) : false;
        case 'controlRun':
            return handlers.controlRun && isRunControlAction(request.action)
                ? handlers.controlRun(request.action, String(request.run), { hard: request.hard === true, by: String(request.by ?? '') })
                : false;
        case 'silence': return handlers.silence && request.silence ? handlers.silence(request.silence) : false;
        case 'unsilence': return handlers.unsilence ? handlers.unsilence() : false;
        case 'setChatVariable':
            return handlers.setChatVariable && typeof request.name === 'string'
                ? handlers.setChatVariable(String(request.run), request.name, String(request.value ?? ''), String(request.by ?? ''))
                : false;
        case 'proceedRun':
            return handlers.proceedRun
                ? handlers.proceedRun(String(request.run), String(request.by ?? ''), {
                    ...(typeof request.expect === 'string' ? { expect: request.expect } : {}),
                    ...(request.confirmed === true ? { confirmed: true } : {}),
                })
                : false;
        case 'resendItem':
            return handlers.resendItem && typeof request.run === 'string' && (request.mode === 'resend' || request.mode === 'pending' || request.mode === 'retryNow')
                ? handlers.resendItem(request.run, typeof request.itemId === 'string' && request.itemId ? request.itemId : undefined, request.mode, String(request.by ?? ''))
                : false;
        case 'continueCheckpoint': return handlers.continueCheckpoint ? handlers.continueCheckpoint(String(request.itemId)) : false;
        case 'openRun':
            return handlers.openRun && typeof request.run === 'string' ? handlers.openRun(request.run, request.show === 'question' ? 'question' : 'queue') : false;
        case 'timedRequest':
            return handlers.timedRequest && typeof request.tool === 'string'
                ? handlers.timedRequest(request.tool, request.input && typeof request.input === 'object' ? request.input : {})
                : false;
        case 'createLane':
            return handlers.createLane ? handlers.createLane(request.input && typeof request.input === 'object' ? request.input : {}) : false;
        case 'remoteRevoke':
            return handlers.remoteRevoke && typeof request.deviceId === 'string' && request.deviceId ? handlers.remoteRevoke(request.deviceId) : false;
        case 'remoteTestPush':
            return handlers.remoteTestPush && typeof request.subscriptionId === 'string' && request.subscriptionId ? handlers.remoteTestPush(request.subscriptionId) : false;
        case 'takeProcessDecision':
            return handlers.takeProcessDecision && typeof request.run === 'string' && typeof request.label === 'string' && request.label
                ? handlers.takeProcessDecision(request.run, request.label) : false;
        case 'finishReviewRound':
            return handlers.finishReviewRound && typeof request.run === 'string' ? handlers.finishReviewRound(request.run) : false;
        case 'reloadRound': return handlers.reloadRound && request.round ? handlers.reloadRound(request.round) : false;
        case 'reloadRoundCancel': return handlers.reloadRoundCancel ? handlers.reloadRoundCancel(String(request.roundId)) : false;
        case 'alignProfile':
            return handlers.alignProfile
                ? handlers.alignProfile(typeof request.profileId === 'string' && request.profileId ? request.profileId : undefined, request.resetRuns === true)
                : false;
        default: return false;
    }
}

function outcomeOk(outcome: RequestOutcome): boolean {
    return typeof outcome === 'boolean' ? outcome : outcome.ok;
}

/** Write the reply to a request sent with `reply`. */
function writeReply(id: string, outcome: RequestOutcome): void {
    const file = replyFile(id);
    if (!file) { return; }
    const o = typeof outcome === 'boolean' ? { ok: outcome } : outcome;
    const reply: RequestReply = {
        ok: o.ok, window: ownWindow ?? '', ...(ownQuest ? { quest: ownQuest } : {}), at: new Date().toISOString(),
        ...(o.detail ? { detail: o.detail } : {}),
        ...('data' in o && o.data ? { data: o.data } : {}),
        ...(o.ok ? {} : { error: o.error ?? 'that window could not carry it out' }),
    };
    try { writeAtomic(file, `${JSON.stringify(reply)}\n`); } catch { /* the sender then waits on */ }
}

type SentRequest = WindowRequest & { requestId?: string; reply?: boolean; from?: string };

/**
 * Take and carry out the requests waiting for this window — its own folder and
 * its quest's (not its own requests there) — oldest first; a request sent with
 * `reply` is answered. Answers how many were carried out (an outcome a handler
 * answers later counts).
 */
export function takeWindowRequests(handlers: WindowRequestHandlers): number {
    const own = ownWindow ? requestsDir(ownWindow) : undefined;
    if (!own) { return 0; }
    const files: Array<{ file: string; name: string; quest: boolean }> = [];
    const dirs: Array<[string | undefined, boolean]> = [[own, false], [ownQuest ? questRequestsDir(ownQuest) : undefined, true]];
    for (const [dir, quest] of dirs) {
        if (!dir) { continue; }
        try { for (const name of fs.readdirSync(dir).filter((n) => n.endsWith('.json'))) { files.push({ file: path.join(dir, name), name, quest }); } } catch { /* none yet */ }
    }
    files.sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
    let done = 0;
    for (const { file, quest } of files) {
        let request: SentRequest | undefined;
        try { request = JSON.parse(fs.readFileSync(file, 'utf8')) as SentRequest; } catch { request = undefined; }
        // A window does not take what it sent to its own quest (another window of it is meant).
        if (quest && request?.from && request.from === ownWindow) { continue; }
        try { fs.unlinkSync(file); } catch { continue; } // another taker has it
        if (!request) { continue; }
        const replyId = request.reply && typeof request.requestId === 'string' ? request.requestId : undefined;
        let outcome: RequestOutcome | Promise<RequestOutcome>;
        try { outcome = carryOut(handlers, request); } catch (e) { outcome = { ok: false, error: e instanceof Error ? e.message : String(e) }; }
        if (outcome instanceof Promise) {
            done++;
            void outcome.then(
                (o) => { if (replyId) { writeReply(replyId, o); } },
                (e: unknown) => { if (replyId) { writeReply(replyId, { ok: false, error: e instanceof Error ? e.message : String(e) }); } },
            );
            continue;
        }
        if (outcomeOk(outcome)) { done++; }
        if (replyId) { writeReply(replyId, outcome); }
    }
    return done;
}

/** A signature of the asks folder: its files and their times (a change means some window's asks changed). */
function asksSignature(dir: string): string {
    try {
        return fs.readdirSync(dir).filter((n) => n.endsWith('.json')).sort()
            .map((n) => { try { return `${n}:${fs.statSync(path.join(dir, n)).mtimeMs}`; } catch { return n; } }).join('|');
    } catch { return ''; }
}

/**
 * Take this window's requests and follow every window's open asks: a sweep
 * every `sweepMs` (the mechanism — `fs.watch` delivers nothing in some
 * extension hosts) takes the requests waiting here and for this window's quest,
 * runs `onInteractions` when any window's asks changed, and reports the
 * requests this window sent that were not taken in time; watchers make it
 * sooner and are made again after an error. Runs once now. Answers the stop
 * function.
 */
export function startWindowRequests(handlers: WindowRequestHandlers, onInteractions?: () => void, opts: { sweepMs?: number } = {}): () => void {
    if (!rootDir || !ownWindow) { return () => undefined; }
    const reqDir = requestsDir(ownWindow)!;
    const questDir = ownQuest ? questRequestsDir(ownQuest) : undefined;
    const askDir = path.join(rootDir, 'interactions');
    for (const d of [reqDir, questDir, askDir]) { if (d) { try { fs.mkdirSync(d, { recursive: true }); } catch { /* the sweep tries again */ } } }
    let stopped = false;
    let lastAsks = asksSignature(askDir);
    const take = (): void => { if (!stopped) { try { takeWindowRequests(handlers); } catch { /* the next sweep */ } } };
    const asks = (): void => {
        if (stopped || !onInteractions) { return; }
        const sig = asksSignature(askDir);
        if (sig === lastAsks) { return; }
        lastAsks = sig;
        try { onInteractions(); } catch { /* display only */ }
    };
    const watchers = new Map<string, fs.FSWatcher>();
    let nextReplyClear = 0;
    const watch = (dir: string | undefined, on: () => void): void => {
        if (!dir || watchers.has(dir)) { return; }
        try {
            fs.mkdirSync(dir, { recursive: true });
            const w = fs.watch(dir, on);
            // A watcher that fails is made again by the next sweep.
            w.on('error', () => { try { w.close(); } catch { /* closed */ } watchers.delete(dir); });
            watchers.set(dir, w);
        } catch { /* the sweep is enough */ }
    };
    const sweep = (): void => {
        if (stopped) { return; }
        watch(reqDir, take);
        watch(questDir, take);
        if (onInteractions) { watch(askDir, asks); }
        take();
        asks();
        try { checkSentRequests(); } catch { /* a notice only */ }
        if (Date.now() >= nextReplyClear) { nextReplyClear = Date.now() + 600_000; clearOldReplies(); }
    };
    sweep();
    const timer = setInterval(sweep, Math.max(10, opts.sweepMs ?? REQUEST_SWEEP_MS));
    return () => {
        stopped = true;
        clearInterval(timer);
        for (const w of watchers.values()) { try { w.close(); } catch { /* closed */ } }
        watchers.clear();
    };
}

/** This window's id, as configured. */
export function windowRequestsOwnWindow(): string | undefined {
    return ownWindow;
}
