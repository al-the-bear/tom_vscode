/**
 * The direct API and Local LLM transports' background wait: when a queue
 * turn ends while `tomAi_runCommandStream` handles it started still run, the
 * turn waits for them by the rules of utils/backgroundWait.ts — alive while
 * their process group exists, at most the limit. When they have ended, the
 * transport gives the model {@link commandsFinishedMessage} and the turn goes
 * on, as the Agent SDK's CLI runs a follow-up turn on a task's completion; at
 * the limit the turn ends with the still-running hint.
 *
 * Pure: the process list, the clock and the sleep are passed in.
 */

import type { BackgroundWaitControl, BackgroundWaitState, BackgroundWorkItem } from '../utils/backgroundWait';
import { takeReminderFor } from '../utils/backgroundWorkReminder';

/** A command stream as the background wait sees it. */
export interface OwnedCommand {
    handle: string;
    command: string;
    startedAt: number;
    /** Alive: the shell has not exited, or its process group still has a process. */
    running: boolean;
    exitCode: number | null;
    signal: NodeJS.Signals | null;
}

export type CommandWaitOutcome =
    /** Nothing of the send's was running. */
    | { kind: 'none' }
    /** Everything waited for has ended (their final state). */
    | { kind: 'finished'; commands: OwnedCommand[] }
    /** The limit was reached, the user stopped waiting, or waiting is off (limit 0), with these still running. */
    | { kind: 'limit'; running: BackgroundWorkItem[]; reason: 'limit' | 'stopped' | 'off' }
    /** The user wrote to the waiting turn (vscimpb173): the turn goes on with the message, then waits again. */
    | { kind: 'message'; text: string; running: BackgroundWorkItem[] }
    /** The send was cancelled while waiting. */
    | { kind: 'cancelled' };

export interface CommandWaitDeps {
    /** The send's command streams, as now. */
    list(): OwnedCommand[];
    now(): number;
    sleep(ms: number): Promise<void>;
    isCancelled(): boolean;
    /** The waiting state while waiting, `undefined` once the wait is over. */
    onState?(state: BackgroundWaitState | undefined): void;
    /** The user's controls of the wait while it runs, `undefined` once it is over. */
    onControl?(control: BackgroundWaitControl | undefined): void;
    /** Poll interval. Default 2 s. */
    pollMs?: number;
}

function workItem(c: OwnedCommand): BackgroundWorkItem {
    return { id: c.handle, kind: 'command', description: c.command, command: c.command };
}

/**
 * The background-work reminder for a turn that ended while its command streams still run (vscimpb143): the
 * text `build` makes for the wait that would start now, once per wait — undefined when nothing runs, waiting is
 * off (limit 0), the template is empty, or this work was reminded about already (`reminded`, per send).
 */
export function reminderForRunningCommands(
    commands: readonly OwnedCommand[],
    limitMinutes: number,
    now: number,
    reminded: Set<string>,
    build: (state: BackgroundWaitState) => string | undefined,
): string | undefined {
    const running = commands.filter((c) => c.running);
    if (!running.length || limitMinutes <= 0) { return undefined; }
    const items = running.map(workItem);
    const text = build({ since: new Date(now).toISOString(), limitMinutes, items });
    if (!text || !takeReminderFor(items, reminded)) { return undefined; }
    return text;
}

/** Wait for the send's running command streams; see {@link CommandWaitOutcome}. */
export async function waitForOwnedCommands(limitMinutes: number, deps: CommandWaitDeps): Promise<CommandWaitOutcome> {
    const first = deps.list().filter((c) => c.running);
    if (first.length === 0) { return { kind: 'none' }; }
    if (limitMinutes <= 0) { return { kind: 'limit', running: first.map(workItem), reason: 'off' }; }
    const handles = new Set(first.map((c) => c.handle));
    const since = deps.now();
    const limitMs = limitMinutes * 60_000;
    // The user's choices: no limit, the limit again from now, stop now.
    let limitFrom = since;
    let unlimited = false;
    let stopRequested = false;
    let message: string | undefined;
    let wake: (() => void) | undefined;
    let running = first;
    const stateOf = (now: OwnedCommand[]): BackgroundWaitState => ({
        since: new Date(since).toISOString(),
        limitMinutes,
        ...(limitFrom !== since ? { limitFrom: new Date(limitFrom).toISOString() } : {}),
        ...(unlimited ? { unlimited: true as const } : {}),
        items: now.map(workItem),
    });
    let shown = '';
    const show = (): void => {
        const key = JSON.stringify(stateOf(running));
        if (key === shown) { return; }
        shown = key;
        deps.onState?.(stateOf(running));
    };
    deps.onControl?.({
        waitWithoutLimit: () => { unlimited = true; show(); },
        keepWaiting: () => { unlimited = false; limitFrom = deps.now(); show(); },
        stop: () => { stopRequested = true; },
        // Taken at once: the sleep is cut short, the loop answers with it.
        message: (text) => { message = text; wake?.(); return {}; },
    });
    show();
    try {
        for (;;) {
            await Promise.race([deps.sleep(deps.pollMs ?? 2_000), new Promise<void>((resolve) => { wake = resolve; })]);
            wake = undefined;
            if (deps.isCancelled()) { return { kind: 'cancelled' }; }
            if (message !== undefined) {
                return { kind: 'message', text: message, running: deps.list().filter((c) => handles.has(c.handle) && c.running).map(workItem) };
            }
            const mine = deps.list().filter((c) => handles.has(c.handle));
            running = mine.filter((c) => c.running);
            if (running.length === 0) { return { kind: 'finished', commands: mine }; }
            if (stopRequested) { return { kind: 'limit', running: running.map(workItem), reason: 'stopped' }; }
            if (!unlimited && deps.now() - limitFrom >= limitMs) { return { kind: 'limit', running: running.map(workItem), reason: 'limit' }; }
            show();
        }
    } finally {
        deps.onControl?.(undefined);
        deps.onState?.(undefined);
    }
}

/** The user message the turn goes on with once the commands it waited for have ended. */
export function commandsFinishedMessage(commands: readonly OwnedCommand[]): string {
    const lines = commands.map((c) => {
        const end = c.signal ? `ended by ${c.signal}` : `exit code ${c.exitCode ?? 'unknown'}`;
        return `- \`${c.command}\` [${c.handle}]: ${end}`;
    });
    return [
        `The background command${commands.length === 1 ? '' : 's'} you started ${commands.length === 1 ? 'has' : 'have'} finished:`,
        ...lines,
        'Read the output with tomAi_readCommandOutput (since: "all") and finish the work you were waiting for.',
    ].join('\n');
}
