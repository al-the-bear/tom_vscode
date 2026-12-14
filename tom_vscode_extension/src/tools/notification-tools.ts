/* eslint-disable @typescript-eslint/no-require-imports -- the live parts load the window's modules on use */
/**
 * The notification tools (collab_execution 08_cex8; the store: services/notificationStore.ts): `tomAi_notify` writes
 * names to the machine's notification store, as a Notify item does; `tomAi_listNotifications` reads them. Also the
 * live clean-up ({@link pruneNotificationsLive}): a release's names go once its release todo ended or its release run
 * was removed; other names after 30 days.
 */

import type { SharedToolDefinition } from './shared-tool-registry';
import { notificationStore, type NotificationStore } from '../services/notificationStore';
import { notificationNamesRefusal } from '../utils/notificationNames';

export interface NotifyToolInput {
    names?: string[];
    data?: unknown;
    release?: string;
}

export interface ListNotificationsInput {
    release?: string;
    names?: string[];
}

const RELEASE = /^[a-z][a-z0-9_]*@\d+\.\d+\.\d+$/;

/** `tomAi_notify` against `store`, written by `by`. */
export function notifyImpl(store: NotificationStore | undefined, input: NotifyToolInput, by: string): string {
    if (!store) { return JSON.stringify({ ok: false, code: 'noStore', error: 'The notification store is not set up in this window.' }); }
    const refused = notificationNamesRefusal(input.names);
    if (refused) { return JSON.stringify({ ok: false, code: 'invalidNames', error: refused }); }
    if (input.release !== undefined && !RELEASE.test(input.release)) { return JSON.stringify({ ok: false, code: 'invalidRelease', error: `"${input.release}" is no release: <product>@<major>.<minor>.<patch>.` }); }
    const written = store.notify(input.names!, by, { ...(input.release ? { release: input.release } : {}), ...(input.data !== undefined ? { data: input.data } : {}) });
    return JSON.stringify({ ok: true, written });
}

/** `tomAi_listNotifications` against `store`. */
export function listNotificationsImpl(store: NotificationStore | undefined, input: ListNotificationsInput): string {
    if (!store) { return JSON.stringify({ ok: false, code: 'noStore', error: 'The notification store is not set up in this window.' }); }
    const notifications = store.list({ ...(input.release ? { release: input.release } : {}), ...(input.names?.length ? { names: input.names } : {}) });
    return JSON.stringify({ ok: true, count: notifications.length, notifications });
}

/** Who writes from a tool: `<quest>/<run>` of the calling item, else the window's quest. */
function callerTag(): string {
    const paths = (require('../utils/workspacePaths') as typeof import('../utils/workspacePaths')).WsPaths;
    let run = 'default';
    try { run = (require('../services/queueRoleContext') as typeof import('../services/queueRoleContext')).currentQueueRole()?.run ?? run; } catch { /* outside the queue */ }
    return `${paths.getWorkspaceQuestId() || 'default'}/${run}`;
}

/** Whether `release` is over: no live release todo of it, or one completed or cancelled. */
function releaseOverLive(release: string): boolean {
    const { livePlanLookup } = require('./release-todo-tools') as typeof import('./release-todo-tools');
    const { findReleaseTodo } = require('../services/releaseTodoWriter') as typeof import('../services/releaseTodoWriter');
    const rel = findReleaseTodo(livePlanLookup(), release);
    return !rel || rel.entry.status === 'completed' || rel.entry.status === 'cancelled';
}

/** Remove what the store no longer keeps (activation, and before a listing); never fatal. Answers how many went. */
export function pruneNotificationsLive(): number {
    try { return notificationStore()?.prune(releaseOverLive) ?? 0; } catch { return 0; }
}

export const NOTIFY_TOOL: SharedToolDefinition<NotifyToolInput> = {
    name: 'tomAi_notify',
    displayName: 'Notify',
    description:
        'Write notification `names` (letters, digits, `_`, `.`, `-`) to the machine\'s notification store, as a Notify control item does: a Wait '
        + 'for notifications of any window waiting for them goes on. `release` (`<product>@<version>`) scopes them to a release (removed when its '
        + 'release todo ends or its release lane is deleted); other names are kept 30 days. `data` is written with each. Answers the entries written.',
    tags: ['queue', 'release', 'tom-ai-chat'],
    readOnly: false,
    requiresApproval: false,
    inputSchema: {
        type: 'object',
        required: ['names'],
        properties: {
            names: { type: 'array', items: { type: 'string' } },
            release: { type: 'string' },
            data: { description: 'Any JSON written with each name.' },
        },
    },
    execute: async (input) => notifyImpl(notificationStore(), input ?? {}, callerTag()),
};

export const LIST_NOTIFICATIONS_TOOL: SharedToolDefinition<ListNotificationsInput> = {
    name: 'tomAi_listNotifications',
    displayName: 'List Notifications',
    description:
        'The notifications in the machine\'s store (`{name, at, by, release?, data?}`), oldest first: all, a release\'s (`release`), or those named '
        + '(`names`). What the store no longer keeps is removed first (a release that ended; other names after 30 days). Read-only otherwise.',
    tags: ['queue', 'release', 'tom-ai-chat'],
    readOnly: true,
    inputSchema: {
        type: 'object',
        properties: {
            release: { type: 'string' },
            names: { type: 'array', items: { type: 'string' } },
        },
    },
    execute: async (input) => { pruneNotificationsLive(); return listNotificationsImpl(notificationStore(), input ?? {}); },
};

export const NOTIFICATION_TOOLS = [NOTIFY_TOOL, LIST_NOTIFICATIONS_TOOL];
