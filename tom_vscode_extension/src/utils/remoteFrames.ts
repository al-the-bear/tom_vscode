/**
 * The live channel's frames (the idea remote_control, part-bridge, The live channel's frames): JSON text frames,
 * version 1, over the one WebSocket per open remote page.
 *
 * - page → master: `open` (once, with an optional `resume`), `msg` (every message the page posts, numbered by `seq`),
 *   `reply` (the answer to an `ask`).
 * - master → page: `opened`, `post` (every message the page session posts, numbered by `seq`), `notify` (a toast),
 *   `ask` (a confirmation, a pick or a text input drawn in the page), `cancel` (an ask that ended unanswered: five
 *   minutes, or the session closed), `result` (an action carried to another window: sent, done, refused, not taken),
 *   `navigate` (a message that opens another remote page), `gone` (the page's window is closed).
 *
 * - {@link parsePageFrame}: a page frame read and checked (size, JSON, version, known `t`, its fields).
 * - {@link ReplayBuffer}: the `seq` numbering of a session's posts and the last {@link REPLAY_KEEP} of them, so a page
 *   that reconnects with `resume` gets what it missed; a gap larger than the buffer answers undefined (the page then
 *   gets a fresh session and reloads its whole state).
 * - {@link encodeFrame}: a master frame as text, with the size check of {@link MAX_POST_BYTES}.
 *
 * Pure and vscode-free. Tested in `__tests__/remoteFrames.test.ts`.
 */

/** The frame version. */
export const REMOTE_FRAME_VERSION = 1;
/** A page frame above this is refused (bytes). */
export const MAX_PAGE_FRAME_BYTES = 1024 * 1024;
/** A master frame above this is not sent: the page is told "too large for the remote" (bytes). */
export const MAX_POST_BYTES = 8 * 1024 * 1024;
/** How many posted messages a session keeps for a resume. */
export const REPLAY_KEEP = 200;
/** How long a detached session is kept for a resume (ms). */
export const REPLAY_KEEP_MS = 10 * 60_000;

/** The page a connection opens. */
export interface RemotePageRef {
    windowId: string;
    panelId: string;
    params: Record<string, string>;
}

/** Frames from the page. */
export type PageFrame =
    | { v?: 1; t: 'open'; page: RemotePageRef; resume?: { sessionId: string; lastSeq: number } }
    | { v?: 1; t: 'msg'; seq: number; message: Record<string, unknown> & { type: string } }
    | { v?: 1; t: 'reply'; askId: string; value: unknown }
    /** The page came to the front or left it (`visibilitychange`): a device with a page in front gets no push. */
    | { v?: 1; t: 'visible'; visible: boolean }
    /** What went wrong on the page (rmcfollow2): a script error, a rejected promise, a tap while disconnected — logged at the desk. */
    | { v?: 1; t: 'log'; level: 'error' | 'info'; text: string };

/** The most characters of a page's `log` frame kept. */
export const MAX_PAGE_LOG_CHARS = 2000;

/** The kind of an ask. */
export type RemoteAskKind = 'confirm' | 'pick' | 'input';

/** The state of an action carried to another window. */
export type RemoteResultState = 'sent' | 'done' | 'refused' | 'notTaken' | 'refusedHere';

/** Frames to the page. */
export type MasterFrame =
    | { v: 1; t: 'opened'; sessionId: string; init: Record<string, unknown>; fresh: boolean; lastSeq: number }
    | { v: 1; t: 'post'; seq: number; message: unknown }
    | { v: 1; t: 'notify'; level: 'status' | 'info' | 'warning' | 'error'; text: string }
    | { v: 1; t: 'ask'; askId: string; kind: RemoteAskKind; request: Record<string, unknown> }
    | { v: 1; t: 'cancel'; askId: string }
    | { v: 1; t: 'result'; ref: number; ok: boolean; state: RemoteResultState; text: string }
    | { v: 1; t: 'navigate'; url: string }
    | { v: 1; t: 'gone'; reason: string; next?: string };

/** A frame to the page without its version (the encoder adds it). */
export type MasterFrameBody = MasterFrame extends infer F ? F extends { v: 1 } ? Omit<F, 'v'> : never : never;

/** A parsed page frame, or why it is refused. */
export type ParsedPageFrame = { ok: true; frame: PageFrame } | { ok: false; error: string };

const ID = /^[A-Za-z0-9][A-Za-z0-9_-]*$/;

function isPlain(v: unknown): v is Record<string, unknown> {
    return !!v && typeof v === 'object' && !Array.isArray(v);
}

/** Read and check a frame from the page (see the module comment). */
export function parsePageFrame(text: string): ParsedPageFrame {
    if (Buffer.byteLength(text, 'utf8') > MAX_PAGE_FRAME_BYTES) { return { ok: false, error: `a frame above ${MAX_PAGE_FRAME_BYTES / 1024 / 1024} MB` }; }
    let raw: unknown;
    try { raw = JSON.parse(text); } catch { return { ok: false, error: 'not JSON' }; }
    if (!isPlain(raw)) { return { ok: false, error: 'not an object' }; }
    if (raw.v !== undefined && raw.v !== REMOTE_FRAME_VERSION) { return { ok: false, error: `frame version ${String(raw.v)}, this master reads version ${REMOTE_FRAME_VERSION}` }; }
    switch (raw.t) {
        case 'open': {
            const page = raw.page;
            if (!isPlain(page) || typeof page.windowId !== 'string' || !ID.test(page.windowId) || typeof page.panelId !== 'string' || !ID.test(page.panelId)) {
                return { ok: false, error: 'open: a page {windowId, panelId} is needed' };
            }
            const params: Record<string, string> = {};
            if (isPlain(page.params)) {
                for (const [k, v] of Object.entries(page.params)) { if (typeof v === 'string') { params[k] = v; } }
            }
            const frame: PageFrame = { t: 'open', page: { windowId: page.windowId, panelId: page.panelId, params } };
            if (raw.resume !== undefined) {
                const r = raw.resume;
                if (!isPlain(r) || typeof r.sessionId !== 'string' || !Number.isInteger(r.lastSeq) || (r.lastSeq as number) < 0) {
                    return { ok: false, error: 'open: resume needs {sessionId, lastSeq}' };
                }
                frame.resume = { sessionId: r.sessionId, lastSeq: r.lastSeq as number };
            }
            return { ok: true, frame };
        }
        case 'msg': {
            if (!Number.isInteger(raw.seq) || (raw.seq as number) < 1) { return { ok: false, error: 'msg: seq must be a number from 1' }; }
            if (!isPlain(raw.message) || typeof raw.message.type !== 'string' || !raw.message.type) { return { ok: false, error: 'msg: a message with a type is needed' }; }
            return { ok: true, frame: { t: 'msg', seq: raw.seq as number, message: raw.message as Record<string, unknown> & { type: string } } };
        }
        case 'reply':
            if (typeof raw.askId !== 'string' || !raw.askId) { return { ok: false, error: 'reply: askId is needed' }; }
            return { ok: true, frame: { t: 'reply', askId: raw.askId, value: raw.value } };
        case 'visible':
            if (typeof raw.visible !== 'boolean') { return { ok: false, error: 'visible: true or false is needed' }; }
            return { ok: true, frame: { t: 'visible', visible: raw.visible } };
        case 'log': {
            if (typeof raw.text !== 'string' || !raw.text.trim()) { return { ok: false, error: 'log: a text is needed' }; }
            const text = raw.text.replace(/\s+/g, ' ').trim().slice(0, MAX_PAGE_LOG_CHARS);
            return { ok: true, frame: { t: 'log', level: raw.level === 'error' ? 'error' : 'info', text } };
        }
        default:
            return { ok: false, error: `unknown frame "${String(raw.t)}"` };
    }
}

/** A master frame as text; undefined when it is larger than {@link MAX_POST_BYTES}. */
export function encodeFrame(frame: MasterFrameBody): string | undefined {
    const text = JSON.stringify({ v: REMOTE_FRAME_VERSION, ...frame });
    return Buffer.byteLength(text, 'utf8') > MAX_POST_BYTES ? undefined : text;
}

/** The numbered posts of a session, the last {@link REPLAY_KEEP} kept. */
export class ReplayBuffer {
    private seq = 0;
    private readonly kept: Array<{ seq: number; message: unknown }> = [];

    constructor(private readonly keep: number = REPLAY_KEEP) {}

    /** The last number given. */
    get lastSeq(): number {
        return this.seq;
    }

    /** Number a post and keep it; answers its `seq`. */
    push(message: unknown): number {
        this.seq += 1;
        this.kept.push({ seq: this.seq, message });
        if (this.kept.length > this.keep) { this.kept.splice(0, this.kept.length - this.keep); }
        return this.seq;
    }

    /**
     * The posts after `lastSeq` (what a reconnecting page missed); undefined when some of them are no longer kept (a
     * gap: the page reloads its whole state) or `lastSeq` is ahead of the buffer.
     */
    since(lastSeq: number): Array<{ seq: number; message: unknown }> | undefined {
        if (lastSeq > this.seq || lastSeq < 0) { return undefined; }
        if (lastSeq === this.seq) { return []; }
        const first = this.kept[0]?.seq ?? this.seq + 1;
        if (lastSeq + 1 < first) { return undefined; }
        return this.kept.filter((p) => p.seq > lastSeq);
    }
}
