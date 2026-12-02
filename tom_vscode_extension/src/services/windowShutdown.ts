/**
 * The window is going away (a VS Code restart or a window reload: the
 * extension's `deactivate`), pefix14. What is still waiting on the extension
 * host — a tom-ai tool call of a running turn, a permission request the
 * Agent SDK asked — is answered at once with {@link WINDOW_RESTART_NOTE}, so
 * the agent reads that the window is restarting instead of Claude Code's own
 * text for a cut-off call ("The user doesn't want to take this action right
 * now"), which says the user declined. Best effort: the agent's process ends
 * with the window. After the reload the queue resends the turn that was cut
 * short (managers/promptQueueManager.ts, crash recovery), with its own note.
 *
 * vscode-free.
 */

/** What a tool call or permission request still waiting when the window goes away answers. */
export const WINDOW_RESTART_NOTE =
    'The VS Code window is restarting (a restart or window reload), so this tool call did not run. ' +
    'This is not a refusal by the user. Stop here: when the window is back, the prompt queue resends this prompt and you go on.';

let resolveShutdown: (() => void) | undefined;
let shuttingDown = false;
const shutdown = new Promise<void>((resolve) => { resolveShutdown = resolve; });

/** The window is going away (deactivate): everything waiting on {@link whenWindowShutsDown} goes on. */
export function signalWindowShutdown(): void {
    shuttingDown = true;
    resolveShutdown?.();
}

/** Whether the window is going away. */
export function isWindowShuttingDown(): boolean {
    return shuttingDown;
}

/** Resolves when the window goes away. */
export function whenWindowShutsDown(): Promise<void> {
    return shutdown;
}

/**
 * `work`'s result, or — when the window goes away first — `onShutdown()`'s.
 * The work is not cancelled (it ends with the extension host).
 */
export function raceWindowShutdown<T>(work: Promise<T>, onShutdown: () => T): Promise<T> {
    if (shuttingDown) { return Promise.resolve(onShutdown()); }
    return Promise.race([work, shutdown.then(onShutdown)]);
}
