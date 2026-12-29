/**
 * The Dart bridge's output channel (`Tom Dartbridge Log`), once the bridge client has created it
 * (vscode-bridge.ts, `DartBridgeClient.outputChannel`). Kept in a module of its own so that code logging to it
 * (handlers/handler_shared.ts `bridgeLog`) need not load the bridge client, which pulls in the chat router, the
 * Anthropic handler and the whole tool registry.
 */

import type * as vscode from 'vscode';

let channel: vscode.OutputChannel | undefined;

/** The bridge's output channel, or undefined before the bridge client made it. */
export function bridgeOutputChannel(): vscode.OutputChannel | undefined {
    return channel;
}

/** Set by the bridge client when it creates its channel. */
export function setBridgeOutputChannel(c: vscode.OutputChannel | undefined): void {
    channel = c;
}
