/**
 * The remote page host (the idea remote_control, part-bridge, The page host): utils/pageHost.ts's interface on the live
 * channel of one remote page session. A handler serving a remote page posts, tells, confirms, picks and asks for a text
 * through it exactly as it does through the webview page host inside VS Code (handlers/webviewPageHost.ts).
 *
 * - `post` → a numbered `post` frame (the session numbers and keeps it for a resume);
 * - `notify` → a `notify` frame: a toast in the page;
 * - `confirm`, `pick`, `input` → an `ask` frame drawn as a dialog in the page, answered by a `reply` frame. A pick's
 *   rows go without their values (the reply names the row by its index) and without VS Code's icon markers (`$(mute) `
 *   is text on the phone); a text input's check runs here — a refused
 *   value asks again with the reason beside the field, a button replaces the text and asks again. No answer in
 *   {@link REMOTE_ASK_TIMEOUT_MS}, or the session closing, answers "cancelled" (false / undefined) and sends `cancel`:
 *   the action is not done.
 *
 * Vscode-free (the page host types and the frames). Tested in `__tests__/remoteBridge.test.ts`.
 */

import * as crypto from 'crypto';

import type { MasterFrameBody, RemoteAskKind } from '../utils/remoteFrames';
import type {
    PageConfirmRequest, PageHost, PageNotifyLevel, PageOrigin, PagePickRequest, PagePickResult, PageTextRequest,
} from '../utils/pageHost';

/** An ask without an answer ends after this long (ms). */
export const REMOTE_ASK_TIMEOUT_MS = 5 * 60_000;

/** What the page host sends through. */
export interface RemotePageHostDeps {
    origin: Extract<PageOrigin, { kind: 'remote' }>;
    /** Send a frame to the page (not numbered). */
    send(frame: MasterFrameBody): void;
    /** Post a message to the page (numbered and kept by the session); false when it could not go. */
    post(message: unknown): boolean;
    timeoutMs?: number;
}

/** The remote page host of one session. */
export interface RemotePageHost extends PageHost {
    /** A `reply` frame from the page: true when it answered an open ask. */
    receiveReply(askId: string, value: unknown): boolean;
    /** The open asks. */
    readonly pendingAsks: number;
    /** Cancel every open ask (the session ends). */
    dispose(): void;
}

interface OpenAsk {
    resolve(value: unknown): void;
    timer: NodeJS.Timeout;
}

/** A text check's verdict: a refusal's text, or undefined when the value may be taken. */
function refusal(check: ReturnType<NonNullable<PageTextRequest['validate']>>): string | undefined {
    if (check === undefined) { return undefined; }
    if (typeof check === 'string') { return check || undefined; }
    return check.severity === 'error' ? check.message : undefined;
}

/** Make the remote page host of a session. */
/** A label without VS Code's `$(icon)` markers, which only a QuickPick draws: `$(mute) Silence` → `Silence`. */
export function withoutIconMarkers(label: string): string {
    return label.replace(/\$\([\w~-]+\)\s*/g, '').trim();
}

export function createRemotePageHost(deps: RemotePageHostDeps): RemotePageHost {
    const asks = new Map<string, OpenAsk>();
    const timeoutMs = deps.timeoutMs ?? REMOTE_ASK_TIMEOUT_MS;
    let disposed = false;

    /** Ask the page; resolves with the reply's value, or undefined (cancelled, timed out, the session ended). */
    const ask = (kind: RemoteAskKind, request: Record<string, unknown>): Promise<unknown> => {
        if (disposed) { return Promise.resolve(undefined); }
        const askId = crypto.randomUUID();
        return new Promise((resolve) => {
            const timer = setTimeout(() => {
                if (asks.delete(askId)) {
                    deps.send({ t: 'cancel', askId });
                    resolve(undefined);
                }
            }, timeoutMs);
            asks.set(askId, { resolve, timer });
            deps.send({ t: 'ask', askId, kind, request });
        });
    };

    const host: RemotePageHost = {
        origin: deps.origin,
        post: (message) => deps.post(message),
        notify: (level: PageNotifyLevel, text: string) => { deps.send({ t: 'notify', level, text }); },
        async confirm(request: PageConfirmRequest): Promise<boolean> {
            const answer = await ask('confirm', { title: request.title, text: request.text, confirmLabel: request.confirmLabel });
            return answer === true;
        },
        async pick<T>(request: PagePickRequest<T>): Promise<PagePickResult<T> | undefined> {
            const rows = request.items.map((item) => ({
                label: withoutIconMarkers(item.label),
                ...(item.description ? { description: item.description } : {}),
                ...(item.detail ? { detail: item.detail } : {}),
                ...(item.separator ? { separator: true } : {}),
                ...(item.active ? { active: true } : {}),
                ...(item.buttons?.length ? { buttons: item.buttons.map((b) => ({ id: b.id, tooltip: b.tooltip })) } : {}),
            }));
            const answer = await ask('pick', { title: request.title, ...(request.placeholder ? { placeholder: request.placeholder } : {}), items: rows });
            const a = answer as { index?: unknown; button?: unknown } | undefined;
            if (!a || typeof a.index !== 'number') { return undefined; }
            const item = request.items[a.index];
            if (!item || item.separator) { return undefined; }
            const button = typeof a.button === 'string' && item.buttons?.some((b) => b.id === a.button) ? a.button : undefined;
            return { ...item, ...(button ? { button } : {}) };
        },
        async input(request: PageTextRequest): Promise<string | undefined> {
            let value = request.value ?? '';
            let error: string | undefined;
            for (;;) {
                const answer = await ask('input', {
                    title: request.title,
                    ...(request.prompt ? { prompt: request.prompt } : {}),
                    ...(request.placeholder ? { placeholder: request.placeholder } : {}),
                    value,
                    ...(request.multiline ? { multiline: true } : {}),
                    ...(request.buttons?.length ? { buttons: request.buttons.map((b) => ({ id: b.id, tooltip: b.tooltip })) } : {}),
                    ...(error ? { error } : {}),
                });
                const a = answer as { value?: unknown; button?: unknown } | undefined;
                if (!a || typeof a.value !== 'string') { return undefined; }
                if (typeof a.button === 'string' && request.onButton) {
                    value = request.onButton(a.button, a.value);
                    error = undefined;
                    continue;
                }
                error = refusal(request.validate?.(a.value));
                if (!error) { return a.value; }
                value = a.value;
            }
        },
        receiveReply(askId: string, value: unknown): boolean {
            const open = asks.get(askId);
            if (!open) { return false; }
            asks.delete(askId);
            clearTimeout(open.timer);
            open.resolve(value === null ? undefined : value);
            return true;
        },
        get pendingAsks() { return asks.size; },
        dispose(): void {
            disposed = true;
            for (const [askId, open] of asks) {
                clearTimeout(open.timer);
                deps.send({ t: 'cancel', askId });
                open.resolve(undefined);
            }
            asks.clear();
        },
    };
    return host;
}
