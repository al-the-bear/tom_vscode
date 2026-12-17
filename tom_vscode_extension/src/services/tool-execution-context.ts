/**
 * Ambient context for tool execution.
 *
 * Tools are invoked via a plain `(input) => Promise<string>` signature, so
 * they cannot accept context parameters directly. This module exposes a
 * module-level request/source context that the invoking handler sets
 * around each tool call, letting tools (e.g. `tomAi_writeChatVariable`) log
 * entries with the correct `source` and `requestId`.
 *
 * Usage (from a handler):
 *
 *   runWithToolContext({ source: 'anthropic', requestId }, async () => {
 *       const result = await executeToolCall(tools, call);
 *       // ...
 *   });
 *
 * Tools read the current context via `getCurrentToolContext()`. It is an
 * `AsyncLocalStorage` context, not a window-wide stack (qr5): several
 * sessions of a window run tool calls at the same time, and each reads its
 * own call's context.
 */

import { AsyncLocalStorage } from 'async_hooks';

import type { ChangeSource } from '../managers/chatVariablesStore';

export interface ToolExecutionContext {
    /** Who initiated the tool call — threaded through to change-log entries. */
    source: ChangeSource;
    /** Optional request/exchange identifier for audit trails. */
    requestId?: string;
}

const contextStore = new AsyncLocalStorage<ToolExecutionContext>();

/** Run `fn` with `ctx` as its tool context (the innermost wins when nested). */
export async function runWithToolContext<T>(ctx: ToolExecutionContext, fn: () => Promise<T>): Promise<T> {
    return contextStore.run(ctx, fn);
}

/** Return the innermost active context, or `undefined` if none is set. */
export function getCurrentToolContext(): ToolExecutionContext | undefined {
    return contextStore.getStore();
}

/**
 * Whether the running call is the user's own action (a page's button run under `runWithToolContext({source: 'user'})`,
 * release_cycles 10_rcy4): a writing release tool then writes without its ask, as inside the release run's own step.
 */
export function isUserAction(): boolean {
    return contextStore.getStore()?.source === 'user';
}
