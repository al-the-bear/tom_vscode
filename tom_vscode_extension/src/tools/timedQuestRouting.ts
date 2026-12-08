/**
 * The timed-request tools on another quest (collab_execution 02_cex3, pe BP-18): an agent in one window sets up and
 * takes down the timed requests of every quest, e.g. a release's heartbeats.
 *
 * A call naming `quest` goes
 *
 * - **to that quest's window** when one is open on this machine: a window request (`timedRequest`,
 *   services/windowRequests.ts) its window carries out with its own timer ({@link takeTimedRequest}), answering the
 *   tool's JSON in the reply — so its timer, not a file under it, holds the change;
 * - **into its store file** when none is open: `<host>_<quest>.timed.yaml` in the panel storage folder, read,
 *   changed through {@link timedStoreAccess} and written back; the window reads it when it opens.
 *
 * The answer is the tool's own, with `quest` and `via` (`window` | `store file`) added. vscode-free.
 */

import {
    addTimedRequestImpl, listTimedRequestsImpl, removeTimedRequestImpl, setTimerEngineStateImpl, updateTimedRequestImpl,
    type TimedEntrySnapshot, type TimedQuestRouter, type TimedToolName, type TimerEngineAccess,
} from './timed-request-tools';
import {
    applyTimedPatch, createTimedEntry, normalizeTimedStore, putTimerGroup, removeTimerGroup,
    type TimedRequest, type TimedRequestPatch, type TimedRequestSpec, type TimedStoreData,
} from '../utils/timedStore';

const TOOL_NAMES: readonly TimedToolName[] = ['add', 'list', 'update', 'remove', 'setState'];

/** Whether `value` names a timed-request tool. */
export function isTimedToolName(value: unknown): value is TimedToolName {
    return typeof value === 'string' && (TOOL_NAMES as readonly string[]).includes(value);
}

/** A timer entry as the tools show it. */
export function projectTimedEntry(e: TimedRequest): TimedEntrySnapshot {
    return {
        id: e.id, status: e.status, enabled: !!e.enabled,
        ...(e.kind ? { kind: e.kind } : {}),
        run: e.run,
        ...(e.session ? { session: e.session } : {}),
        ...(e.process ? { process: e.process } : {}),
        ...(e.group ? { group: e.group } : {}),
        ...(e.owner ? { owner: e.owner } : {}),
        template: e.template,
        originalText: e.originalText ?? '',
        scheduleMode: e.scheduleMode,
        intervalMinutes: e.intervalMinutes, scheduledTimes: e.scheduledTimes,
        repeatCount: e.repeatCount, repeatPrefix: e.repeatPrefix, repeatSuffix: e.repeatSuffix,
        sendMaximum: e.sendMaximum,
        lastSentAt: e.lastSentAt,
        ...(e.lastSkippedAt ? { lastSkippedAt: e.lastSkippedAt, lastSkipReason: e.lastSkipReason } : {}),
    };
}

/** Run `tool` with `input` against `access`. */
export function runTimedTool(access: TimerEngineAccess, tool: TimedToolName, input: Record<string, unknown>): Promise<string> {
    switch (tool) {
        case 'add': return addTimedRequestImpl(access, input as never);
        case 'list': return listTimedRequestsImpl(access, input as never);
        case 'update': return updateTimedRequestImpl(access, input as never);
        case 'remove': return removeTimedRequestImpl(access, input as never);
        case 'setState': return setTimerEngineStateImpl(access, input as never);
    }
}

/** The tools' access over a store file's content (a closed window's); `changed()` says whether to write it back. */
export function timedStoreAccess(data: TimedStoreData, newId: () => string): TimerEngineAccess & { changed(): boolean } {
    let changed = false;
    const find = (id: string): TimedRequest | undefined => data.entries.find((e) => e.id === id);
    return {
        changed: () => changed,
        entries: () => data.entries.map(projectTimedEntry),
        isTimerActivated: () => data.timerActivated,
        setTimerActivated: (v) => { if (data.timerActivated !== v) { data.timerActivated = v; changed = true; } },
        getEntry: (id) => { const e = find(id); return e ? projectTimedEntry(e) : undefined; },
        addEntry: (spec) => {
            const entry = createTimedEntry(spec as unknown as TimedRequestSpec, newId());
            if (entry.group) { putTimerGroup(data.groups, entry.group); }
            data.entries.push(entry);
            changed = true;
            return projectTimedEntry(entry);
        },
        updateEntry: (id, patch) => {
            const e = find(id);
            if (!e) { return undefined; }
            if (applyTimedPatch(e, patch as TimedRequestPatch).applied) {
                if (e.group) { putTimerGroup(data.groups, e.group); }
                changed = true;
            }
            return projectTimedEntry(e);
        },
        removeEntry: (id) => {
            const existed = !!find(id);
            if (existed) { data.entries = data.entries.filter((e) => e.id !== id); changed = true; }
            return existed;
        },
        groups: () => data.groups.map((g) => ({ ...g })),
        setGroup: (name, patch) => { changed = true; return { ...putTimerGroup(data.groups, name, patch) }; },
        removeGroup: (name) => {
            const result = removeTimerGroup(data, name);
            if (result.existed) { changed = true; }
            return result;
        },
    };
}

/** What the router needs from the window. */
export interface TimedRouterPort {
    /** This window's quest. */
    currentQuest(): string | undefined;
    questExists(quest: string): boolean;
    /** Whether a window of `quest` is open on this machine. */
    windowOpen(quest: string): boolean;
    /** Ask that window to run `tool`; answers the tool's JSON, or an error when it did not answer. */
    askWindow(quest: string, tool: TimedToolName, input: Record<string, unknown>): Promise<{ json: string } | { error: string }>;
    /** The quest's store file content as parsed (undefined: none yet). */
    readStore(quest: string): unknown;
    /** Write the quest's store file. */
    writeStore(quest: string, data: TimedStoreData): void;
    newId(): string;
}

/** The tool's JSON with `quest` and `via` added. */
function annotate(json: string, quest: string, via: 'window' | 'store file'): string {
    try {
        const parsed = JSON.parse(json) as Record<string, unknown>;
        return JSON.stringify({ ...parsed, quest, via }, null, 2);
    } catch {
        return json;
    }
}

/** The router the live tools use (chat-enhancement-tools.ts) and the tests build over their own port. */
export function createTimedQuestRouter(port: TimedRouterPort): TimedQuestRouter {
    return {
        currentQuest: () => port.currentQuest(),
        async run(quest, tool, input) {
            if (!port.questExists(quest)) {
                return JSON.stringify({ ok: false, code: 'unknownQuest', error: `Quest "${quest}" does not exist (no folder under _ai/quests/).` });
            }
            if (port.windowOpen(quest)) {
                const answer = await port.askWindow(quest, tool, input);
                if ('error' in answer) {
                    return JSON.stringify({ ok: false, code: 'windowNoAnswer', quest, error: `The window of quest "${quest}" did not carry it out: ${answer.error}` });
                }
                return annotate(answer.json, quest, 'window');
            }
            const data = normalizeTimedStore(port.readStore(quest), port.newId);
            const access = timedStoreAccess(data, port.newId);
            const json = await runTimedTool(access, tool, input);
            if (access.changed()) { port.writeStore(quest, data); }
            return annotate(json, quest, 'store file');
        },
    };
}

/** A window carrying out another window's `timedRequest` with its own timer: the outcome its reply carries. */
export async function takeTimedRequest(access: TimerEngineAccess, tool: unknown, input: unknown): Promise<{ ok: boolean; detail?: string; error?: string }> {
    if (!isTimedToolName(tool)) { return { ok: false, error: `unknown timed-request tool "${String(tool)}"` }; }
    const args = input && typeof input === 'object' ? { ...(input as Record<string, unknown>) } : {};
    // Never routed on: the request is for this window's own quest.
    delete args.quest;
    const json = await runTimedTool(access, tool, args);
    return { ok: true, detail: json };
}
