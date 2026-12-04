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
 *   (a control item proceeds a run's process here) or `continueCheckpoint`
 *   (the user passed a checkpoint item of this window from another window's
 *   USER NOTIFICATIONS, vscimpb188). The window takes each file, deletes it
 *   and carries it out.
 *
 * vscode-free (fs).
 */

import * as fs from 'fs';
import * as path from 'path';

import { parseAspectRename, type AspectRename } from '../utils/aspectRename';
import type { InteractionView } from './userInteractions';
import type { WorkspaceSilence } from './workspaceSilence';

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
    | { type: 'proceedRun'; run: string; by: string; from?: string }
    | { type: 'continueCheckpoint'; itemId: string; from?: string }
    | { type: 'openRun'; run: string; show: 'question' | 'queue'; from?: string };

/** What a window does with the requests it is sent. */
export interface WindowRequestHandlers {
    answerAsk(id: string, response: Record<string, unknown>): boolean;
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
    controlRun?(action: RunControlAction, run: string, opts: { hard: boolean; by: string }): boolean;
    /** The workspace is silenced (another window's silence item). */
    silence?(silence: WorkspaceSilence): boolean;
    /** The silence is lifted. */
    unsilence?(): boolean;
    /** Another window's control item sets chat variable `name` of run `run` ('' deletes it). */
    setChatVariable?(run: string, name: string, value: string, by: string): boolean;
    /** Another window's control item proceeds run `run`'s process. */
    proceedRun?(run: string, by: string): boolean;
    /** The user passed checkpoint item `itemId` of this window (from another window's USER NOTIFICATIONS). */
    continueCheckpoint?(itemId: string): boolean;
    /** The RUNS view's state chip in another window (vscimpb209): run `run` selected here, its question or its queue shown. */
    openRun?(run: string, show: 'question' | 'queue'): boolean;
}

let rootDir: string | undefined;
let ownWindow: string | undefined;
let counter = 0;

/** Register the folder (global storage) and this window's id (activation). */
export function configureWindowRequests(dir: string | undefined, windowId: string | undefined): void {
    rootDir = dir;
    ownWindow = windowId;
}

function interactionsFile(windowId: string): string | undefined {
    return rootDir ? path.join(rootDir, 'interactions', `${windowId}.json`) : undefined;
}

function requestsDir(windowId: string): string | undefined {
    return rootDir ? path.join(rootDir, 'requests', windowId) : undefined;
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

/** Send `request` to window `windowId`; answers whether it was written. */
export function sendWindowRequest(windowId: string, request: WindowRequest): boolean {
    const dir = requestsDir(windowId);
    if (!dir) { return false; }
    try {
        writeAtomic(path.join(dir, `${Date.now().toString(36)}-${process.pid}-${counter++}.json`), `${JSON.stringify({ ...request, ...(ownWindow ? { from: ownWindow } : {}) })}\n`);
        return true;
    } catch { return false; }
}

/** A `renameAspectChoices` request: carried out when the window handles it and the rename is one. */
function takeRename(handlers: WindowRequestHandlers, value: unknown): boolean {
    const rename = parseAspectRename(value);
    return rename !== undefined && handlers.renameAspectChoices !== undefined && handlers.renameAspectChoices(rename);
}

function isRunControlAction(value: unknown): value is RunControlAction {
    return value === 'start' || value === 'pause' || value === 'interrupt' || value === 'resume';
}

/** Take and carry out the requests waiting for this window, oldest first; answers how many were carried out. */
export function takeWindowRequests(handlers: WindowRequestHandlers): number {
    const dir = ownWindow ? requestsDir(ownWindow) : undefined;
    if (!dir) { return 0; }
    let names: string[] = [];
    try { names = fs.readdirSync(dir).filter((n) => n.endsWith('.json')).sort(); } catch { return 0; }
    let done = 0;
    for (const name of names) {
        const file = path.join(dir, name);
        let request: WindowRequest | undefined;
        try { request = JSON.parse(fs.readFileSync(file, 'utf8')) as WindowRequest; } catch { request = undefined; }
        try { fs.unlinkSync(file); } catch { continue; } // another taker (a second listener) has it
        if (!request) { continue; }
        try {
            const ok = request.type === 'answerAsk'
                ? handlers.answerAsk(String(request.id), request.response ?? {})
                : request.type === 'revealAsk' && handlers.revealAsk ? handlers.revealAsk(String(request.id))
                : request.type === 'resumeRun' ? handlers.resumeRun(String(request.run))
                    : request.type === 'setAspectChoice' && handlers.setAspectChoice
                        ? handlers.setAspectChoice(String(request.section), (typeof request.option === 'string' && request.option) || (Array.isArray(request.option) && request.option.length) ? request.option : undefined)
                        : request.type === 'renameAspectChoices' ? takeRename(handlers, request.rename)
                            : request.type === 'setNightMode' && handlers.setNightMode ? handlers.setNightMode(request.on === true)
                                : request.type === 'controlRun' && handlers.controlRun && isRunControlAction(request.action)
                                    ? handlers.controlRun(request.action, String(request.run), { hard: request.hard === true, by: String(request.by ?? '') })
                                    : request.type === 'silence' && handlers.silence && request.silence ? handlers.silence(request.silence)
                                        : request.type === 'unsilence' && handlers.unsilence ? handlers.unsilence()
                                            : request.type === 'setChatVariable' && handlers.setChatVariable && typeof request.name === 'string'
                                                ? handlers.setChatVariable(String(request.run), request.name, String(request.value ?? ''), String(request.by ?? ''))
                                                : request.type === 'proceedRun' && handlers.proceedRun ? handlers.proceedRun(String(request.run), String(request.by ?? ''))
                                                    : request.type === 'continueCheckpoint' && handlers.continueCheckpoint ? handlers.continueCheckpoint(String(request.itemId))
                                                        : request.type === 'openRun' && handlers.openRun && typeof request.run === 'string'
                                                            ? handlers.openRun(request.run, request.show === 'question' ? 'question' : 'queue')
                                                            : false;
            if (ok) { done++; }
        } catch { /* a failing handler must not stop the others */ }
    }
    return done;
}

/**
 * Watch this window's requests and every window's open asks: requests are
 * carried out as they arrive (and once now); `onInteractions` runs when any
 * window's asks change (stand-ins whose ask was settled leave). Answers the
 * stop function.
 */
export function startWindowRequests(handlers: WindowRequestHandlers, onInteractions?: () => void): () => void {
    if (!rootDir || !ownWindow) { return () => undefined; }
    const watchers: fs.FSWatcher[] = [];
    const reqDir = requestsDir(ownWindow)!;
    const askDir = path.join(rootDir, 'interactions');
    try {
        fs.mkdirSync(reqDir, { recursive: true });
        fs.mkdirSync(askDir, { recursive: true });
        takeWindowRequests(handlers);
        const w1 = fs.watch(reqDir, () => { takeWindowRequests(handlers); });
        w1.on('error', () => w1.close());
        watchers.push(w1);
        if (onInteractions) {
            const w2 = fs.watch(askDir, () => { try { onInteractions(); } catch { /* display only */ } });
            w2.on('error', () => w2.close());
            watchers.push(w2);
        }
    } catch { /* no watching: requests wait for the next start */ }
    return () => { for (const w of watchers) { try { w.close(); } catch { /* closed */ } } };
}

/** This window's id, as configured. */
export function windowRequestsOwnWindow(): string | undefined {
    return ownWindow;
}
