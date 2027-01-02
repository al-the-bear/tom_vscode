/**
 * The host's compact trail of a quest, `_ai/quests/<quest>/history/trail.<host>.md`, read and written through
 * `tom_aiom_ts_api`'s journals module: one block per prompt/answer turn of every session of this host whose setting
 * `contributesToTrailAndMemory` is on (src/utils/agentSdkSessions.ts), oldest first. A turn is the prompt as the user
 * (or the queue) sent it and the turn's final answer — no inner steps, no tool calls. It is the source of the quest's
 * history and memory; each host writes only its own file.
 *
 * The block format, its escaping, the read that keeps the readable blocks (a damaged block is left out, the turns
 * around it are read) and the limit — `trail.compact.maxEntries` counts the file's turns; over it only the oldest turns
 * the history watermark (`history/history.watermark.json`) covers go — are the API's. This module answers the turns
 * in the form the extension works with, addressed by the quest folder, and keeps what is the extension's own: a
 * session's view of the trail ({@link sessionView}), the newest turns and a turn by its id, and the turns in flight
 * (the prompt noted when it is sent, the turn written with its answer). vscode-free.
 */

import * as path from 'path';

import * as api from 'tom_aiom_ts_api';
import { type HostTrailEntry } from 'tom_aiom_ts';

import { pomContextForQuestFolder } from '../utils/pomContext';
import { hostSlugOf } from '../utils/hostSlug';
import { canonicalSessionName } from '../utils/runSessions';

/** One prompt/answer turn of the host trail. */
export interface HostTrailTurn {
    /** The request id the prompt was sent with (unique per turn). */
    id: string;
    /** ISO time the prompt was sent. */
    time: string;
    host: string;
    session: string;
    profile: string;
    model: string;
    prompt: string;
    answer: string;
}

/** The context and quest of the quest folder [questFolder] (`<_ai>/quests/<quest>`), writing as [host]. */
const addressOf = (questFolder: string, host = hostSlugOf()): { context: api.PomContext; quest: string } => pomContextForQuestFolder(questFolder, host);

/** The address of [questFolder] for a read; undefined for a folder outside `<_ai>/quests/` (it holds no trail). */
function readAddressOf(questFolder: string): { context: api.PomContext; quest: string } | undefined {
    try { return addressOf(questFolder); } catch { return undefined; }
}

/** [apiPath], a file of the quest as the API names it (links resolved), under [questFolder] as the caller names it. */
function underQuestFolder(questFolder: string, context: api.PomContext, quest: string, apiPath: string): string {
    return path.join(questFolder, path.relative(path.join(context.aiFolder, 'quests', quest), apiPath));
}

const text = (v: unknown): string => (typeof v === 'string' ? v : '');

/** An entry as a turn. */
function turnOf(entry: HostTrailEntry): HostTrailTurn {
    const e = entry.toJson() as Record<string, unknown>;
    return {
        id: text(e.id), time: text(e.time), host: text(e.host), session: text(e.session),
        profile: text(e.profile), model: text(e.model), prompt: text(e.prompt), answer: text(e.answer),
    };
}

/** The file name of `host`'s trail. */
export function hostTrailFileName(host: string): string {
    return path.basename(hostTrailFile(path.join(path.sep, '_ai', 'quests', 'q'), host));
}

/** `host`'s trail of the quest in `questFolder` (`<questFolder>/history/trail.<host>.md`). */
export function hostTrailFile(questFolder: string, host: string): string {
    const { context, quest } = addressOf(questFolder);
    return underQuestFolder(questFolder, context, quest, api.hostTrailFile(context, quest, host));
}

/** The quest's history watermark file (written by the history build). */
export function historyWatermarkFile(questFolder: string): string {
    const { context, quest } = addressOf(questFolder);
    return underQuestFolder(questFolder, context, quest, api.historyWatermarkFile(context, quest));
}

/** One turn as its block, ending in a newline, with a blank line after it. */
export function formatHostTrailTurn(turn: HostTrailTurn): string {
    return api.formatHostTrailEntry({ ...turn });
}

/** The turns of a host trail text, in file order (oldest first); a damaged block is left out. */
export function parseHostTrail(trail: string): HostTrailTurn[] {
    return trail ? api.parseHostTrailText(trail, []).map(turnOf) : [];
}

/** `host`'s turns of the quest in `questFolder`; [] when its trail is missing. */
export function readHostTrail(questFolder: string, host: string): HostTrailTurn[] {
    const at = readAddressOf(questFolder);
    return at ? api.readHostTrail(at.context, at.quest, host).entries.map(turnOf) : [];
}

/** Every host's trail of the quest in `questFolder`, by host (each in file order). */
export function readHostTrails(questFolder: string): Map<string, HostTrailTurn[]> {
    const out = new Map<string, HostTrailTurn[]>();
    const at = readAddressOf(questFolder);
    if (!at) { return out; }
    for (const [host, read] of api.readHostTrails(at.context, at.quest)) { out.set(host, read.entries.map(turnOf)); }
    return out;
}

/** The turns of `session` (a bare `default` is `default@default`), in the order given. */
export function sessionView(turns: readonly HostTrailTurn[], session: string): HostTrailTurn[] {
    const wanted = canonicalSessionName(session);
    return turns.filter((t) => canonicalSessionName(t.session) === wanted);
}

/**
 * A session's view of the host trail as one Markdown text (newest turn first): a heading per turn with its time,
 * profile and model, then the prompt and the answer.
 */
export function formatSessionTrailView(session: string, turns: readonly HostTrailTurn[]): string {
    const out = [`# Trail of session ${session}`, '', `${turns.length} turn${turns.length === 1 ? '' : 's'}, newest first.`, ''];
    for (const t of [...turns].reverse()) {
        out.push(`## ${t.time}${t.profile ? ` · ${t.profile}` : ''}${t.model ? ` · ${t.model}` : ''}`, '', '**Prompt**', '', t.prompt, '', '**Answer**', '', t.answer, '');
    }
    return out.join('\n');
}

/**
 * `host`'s turns of the quest, newest first: those sent after `since` (an ISO time; all without it), at most `limit`
 * (all without it). `total` counts every turn after `since`, before the limit.
 */
export function newestHostTrailTurns(questFolder: string, host: string, opts: { limit?: number; since?: string } = {}): { turns: HostTrailTurn[]; total: number } {
    const after = opts.since !== undefined ? Date.parse(opts.since) : undefined;
    const matching = readHostTrail(questFolder, host)
        .filter((t) => after === undefined || Date.parse(t.time) > after)
        .reverse();
    return { turns: opts.limit !== undefined ? matching.slice(0, Math.max(0, opts.limit)) : matching, total: matching.length };
}

/**
 * The turn with the request id `id` in the quest's host trails — `ownHost`'s trail first, then the others (a turn's id
 * is unique) — with the file it is in; undefined when no trail holds it.
 */
export function findHostTrailTurn(questFolder: string, id: string, ownHost?: string): { turn: HostTrailTurn; file: string } | undefined {
    const trails = readHostTrails(questFolder);
    const hosts = [...trails.keys()];
    const order = ownHost && hosts.includes(ownHost) ? [ownHost, ...hosts.filter((h) => h !== ownHost)] : hosts;
    for (const host of order) {
        const turn = trails.get(host)?.find((t) => t.id === id);
        if (turn) { return { turn, file: hostTrailFile(questFolder, host) }; }
    }
    return undefined;
}

/** The history watermark's time of each host; undefined when there is no (readable) watermark. */
export function readWatermarkHosts(questFolder: string): Record<string, string> | undefined {
    const at = readAddressOf(questFolder);
    return at ? api.readWatermarkHosts(at.context, at.quest) : undefined;
}

/** Whether the watermark covers `turn`: its time is at or before its host's watermark time. */
export function coveredByWatermark(turn: Pick<HostTrailTurn, 'host' | 'time'>, hosts: Record<string, string> | undefined): boolean {
    const at = hosts?.[turn.host];
    if (!at) { return false; }
    const mark = Date.parse(at);
    const time = Date.parse(turn.time);
    return Number.isFinite(mark) && Number.isFinite(time) && time <= mark;
}

/**
 * Append one turn to its host's trail of the quest in `questFolder`, then trim the file to `maxEntries` turns (only
 * covered turns go). The turn is written as its own host, the one that made it.
 */
export function appendHostTrailTurn(questFolder: string, turn: HostTrailTurn, maxEntries: number): void {
    const { context, quest } = addressOf(questFolder, turn.host);
    const written = api.appendHostTrailEntry(context, quest, { ...turn }, { maxEntries });
    if (!written.ok) { throw new Error(`The host trail turn ${turn.id} was not written: ${written.error ?? written.code}`); }
}

// ---------------------------------------------------------------------------
// Turns in flight: the prompt is known when it is sent, the answer when the turn ends
// ---------------------------------------------------------------------------

/** A turn whose prompt was sent and whose answer is still to come. */
export interface PendingHostTrailTurn {
    id: string;
    time: string;
    host: string;
    session: string;
    profile: string;
    model: string;
    prompt: string;
    /** The quest folder whose trail the turn goes to. */
    questFolder: string;
}

const pending = new Map<string, PendingHostTrailTurn>();

/** Note a turn's prompt as it is sent; {@link completeHostTrailTurn} writes the turn with its answer. */
export function beginHostTrailTurn(turn: PendingHostTrailTurn): void {
    pending.set(turn.id, turn);
}

/** What the completion needs to know besides the answer. */
export interface CompleteHostTrailOptions {
    maxEntries: number;
    /** Whether the session's turns go into the trail (its setting `contributesToTrailAndMemory`). */
    contributes(questFolder: string, session: string): boolean;
}

/**
 * Write turn `id` with its final answer to its host's trail — when its prompt was noted and its session contributes. A
 * turn is written once: a second completion of the same id (an answer after an error answer) does nothing. Answers
 * whether the turn was written.
 */
export function completeHostTrailTurn(id: string, answer: string, opts: CompleteHostTrailOptions): boolean {
    const turn = pending.get(id);
    if (!turn) { return false; }
    pending.delete(id);
    if (!opts.contributes(turn.questFolder, turn.session)) { return false; }
    const { questFolder, ...head } = turn;
    appendHostTrailTurn(questFolder, { ...head, answer }, opts.maxEntries);
    return true;
}
