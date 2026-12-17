/**
 * Host ports: what the services need from handlers/ and tools/, as functions
 * the handlers register at activation (handlers/hostPortsLive.ts,
 * registerLiveHostPorts) — services import neither layer (architecture.md
 * § Layering; the check MC-2 keeps it so).
 *
 * A port that is not registered (a test, a process without the handlers)
 * throws {@link PortMissingError} when called; the services that call
 * a port best effort catch it as they caught a missing handler before.
 */

import type * as vscode from 'vscode';
import { createPortRegistry, type PortMissingError } from '../utils/portRegistry';
import type { AnthropicConfiguration } from '../types/anthropicConfig';
import type { InternalCallRunners } from '../utils/compactionTarget';
import type { CompactionLocalConfig } from './history-compaction';
import type { SnoozeOffer } from './todoDueReminders';

/** What a chat send through the ANTHROPIC panel answers. */
export interface ChatSendOutcome {
    ok: boolean;
    error?: string;
    rejected?: boolean;
    chatItemId?: string;
}

export interface HostPorts {
    /** A prompt sent as the ANTHROPIC panel sends it (handlers/sendToChatRouter.ts runAnthropicSend). */
    chatSend(
        context: vscode.ExtensionContext,
        prompt: string,
        opts: { session: string; source: string; onChatItem?(chatItemId: string): void },
    ): Promise<ChatSendOutcome>;
    /** Cancel the chat send that shows chat item `chatItemId`; answers whether one was running. */
    cancelChatSend(chatItemId: string): boolean;
    /** Clear the Anthropic handler's in-memory conversation of session `name`. */
    clearChatSession(name: string): void;
    /** The single tool-less model calls compaction and memory extraction make, one per transport. */
    compactionRunners(onProgress?: (text: string) => void): InternalCallRunners<AnthropicConfiguration, CompactionLocalConfig>;
    /** Set an aspect section's choice in every window (handlers/aspectChoiceCommands.ts); answers the windows asked. */
    setSectionChoiceForAllWindows(section: string, option: string | string[] | undefined): string[];
    /** Open a Markdown file in the MD Browser, a panel on it reused. */
    openInMdBrowser(absPath: string): Promise<unknown>;
    /** A todo reminder to the user (VS Code or Telegram), with a Snooze action when `snooze` is given. */
    notifyTodoReminder(message: string, title: string, snooze?: SnoozeOffer): Promise<unknown>;
    /**
     * A todo's due date rang (services/todoDueReminders.ts): a reporter's confirmation todo closes its report as fixed
     * (services/issueActions.ts onConfirmationDue); any other todo is passed.
     */
    todoDueRang(questId: string, todo: Record<string, unknown> & { id: string }): Promise<unknown>;
}

const registry = createPortRegistry<HostPorts>('host');

/** Register (or replace) host ports; the handlers call it at activation, a test with its fakes. */
export function registerHostPorts(ports: Partial<HostPorts>): void { registry.register(ports); }

/** Forget every registered port (tests). */
export function clearHostPorts(): void { registry.clear(); }

/** Whether port `name` is registered. */
export function hasHostPort(name: keyof HostPorts): boolean { return registry.has(name); }

/** Port `name`; throws {@link PortMissingError} while it is not registered. */
export function hostPort<K extends keyof HostPorts>(name: K): HostPorts[K] { return registry.get(name); }
