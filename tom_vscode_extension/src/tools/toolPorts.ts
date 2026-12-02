/**
 * Tool ports: what the tools need from handlers/ (the panels, the MD Browser,
 * the ask panel), registered by the handlers — tools import no handler
 * (architecture.md § Layering; the check MC-2 keeps it so). The handlers that
 * own a port register it when they load (askUser-handler.ts,
 * markdownBrowser-handler.ts); the others are registered at activation
 * (handlers/hostPortsLive.ts, registerLiveHostPorts).
 *
 * A port that is not registered throws {@link PortMissingError} when asked for.
 */

import { createPortRegistry, type PortMissingError } from '../utils/portRegistry';
import type { WindowStateInput } from '../utils/questWindowStatus';
import type { AskInMdBrowserDeps } from './ask-in-md-browser-tool';
import type { AskUserDeps } from './ask-user-tool';
import type { MdBrowserController } from './md-browser-tools';

export interface ToolPorts {
    /** The MD Browser's panels (handlers/markdownBrowser-handler.ts). */
    mdBrowserController: MdBrowserController;
    /** What tomAi_askInMdBrowser needs of the MD Browser. */
    mdBrowserAskDeps: AskInMdBrowserDeps;
    /** What tomAi_askUser needs: the ask panel, Telegram, the journal (handlers/askUser-handler.ts). */
    askUserDeps: AskUserDeps;
    /** Where a notification of the current quest goes on Telegram; null when Telegram is off or not set up. */
    telegramNotifyTarget(): { token: string; chatId: number } | null;
    /** Show the session todos again after a tool changed them. */
    refreshSessionTodoPanel(): void;
    /** Delete a session todo of the shown session (to its -deleted / -archived sibling); answers whether it was there. */
    deleteSessionTodo(todoId: string): boolean;
    /** Every window's state file of this machine's `_ai/local/`. */
    windowStates(): WindowStateInput[];
}

const registry = createPortRegistry<ToolPorts>('tool');

/** Register (or replace) tool ports. */
export function registerToolPorts(ports: Partial<ToolPorts>): void { registry.register(ports); }

/** Forget every registered port (tests). */
export function clearToolPorts(): void { registry.clear(); }

/** Whether port `name` is registered. */
export function hasToolPort(name: keyof ToolPorts): boolean { return registry.has(name); }

/** Port `name`; throws {@link PortMissingError} while it is not registered. */
export function toolPort<K extends keyof ToolPorts>(name: K): ToolPorts[K] { return registry.get(name); }
