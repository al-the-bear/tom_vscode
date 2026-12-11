/**
 * The queue inbox: how a prompt reaches the queue of another quest's window
 * on this machine (tomAi_sendItemToQuest).
 *
 * The sender writes `<host>_<workspace>_<yymmdd_hhmmss>-<token>.inbox.queue.yaml`
 * into the shared queue folder, atomically (a dot-named temporary file renamed
 * into place), holding only what the sender says: the text and the optional
 * template, profile, done-notification prompt (and the quest and run it is
 * posted to), pause-after flag, session and process run. A queue item's done
 * notification for another quest travels the same way.
 * The target window takes it up on its folder watcher, in the health check and
 * at start:
 *
 *   1. it CLAIMS the file by renaming it to `<file>.claimed-<claimant>`, so a
 *      second window on the same quest finds it gone and leaves it alone
 *      (a rename is atomic; the loser gets ENOENT);
 *   2. turns it into a normal queue item with its own queue defaults
 *      ({@link planInboxConversion}) and deletes the claimed file.
 *
 * A claim left behind by a window that stopped between the two steps is
 * claimed again once it is older than {@link STALE_CLAIM_MS}.
 *
 * vscode-free (fs and yaml only), so every rule here is tested directly.
 */

import { PROCESS_CHOICES, type ProcessChoice } from './queueProcessChoice';
import { parseQueuedProcess, type QueuedProcess } from './processItem';
import { isKeeperItemKind, type KeeperItemKind } from './keeperItems';
import { agentMessageMetaToYaml, parseAgentMessageMeta, type AgentMessageMeta } from './agentMessages';
import { validateQueueControl, type QueueControl } from './queueControlItems';
import * as fs from 'fs';
import { queuedByFrom, queuedByToYaml, type QueuedBy } from './queuedBy';
import * as path from 'path';

import { isValidSessionName, normalizeSessionMode, type SessionMode, type SessionRecord } from './agentSdkSessions';
import { sanitizeFilePart, sanitizeHostnameForFile } from './queueStep5Utils';
import { fillPlaceholder } from './placeholderEscape';
import { normalizeAspectChoices } from './aspectChoices';

export const INBOX_SUFFIX = '.inbox.queue.yaml';
const CLAIM_MARK = '.claimed-';
const REJECTED_SUFFIX = '.rejected';
/** A claim older than this was left by a window that stopped mid-way; it is taken again. */
export const STALE_CLAIM_MS = 2 * 60_000;
/** The placeholder a sent prompt (and its done-notification prompt) can name its sender's quest with. */
export const SENDER_QUEST_PLACEHOLDER = '${senderQuest}';
/** ... and its sender's process run. */
export const SENDER_RUN_PLACEHOLDER = '${senderRun}';

/** Who sent an inbox item. */
export interface InboxSender {
    quest: string;
    /** The sender's process run; unset: `default`. */
    run?: string;
    windowId: string;
    host: string;
    sentAt: string;
}

/** A new session in the target quest, based on one it has. */
export interface InboxNewSession {
    /** The session it starts from; unset: a fresh session (the todo panel's "New session…", vscimpb139). */
    basedOn?: string;
    /** Unset: a temporary session, deleted once the item and its notification are done. */
    name?: string;
    lifetime?: SessionMode;
    /** Anthropic profile id the session is created with. */
    profile?: string;
    /** Whether its turns go into the host trail and memory; unset: the base's setting, without a base true. */
    contributesToTrailAndMemory?: boolean;
}

/** What the sender says about the item; everything else is the target queue's default. */
export interface InboxItem {
    text: string;
    template?: string;
    anthropicProfileId?: string;
    doneNotificationPrompt?: string;
    /** The quest the item's done notification is posted to; unset: the target quest itself. */
    doneNotificationQuest?: string;
    /** The process run the done notification is queued in. */
    doneNotificationRun?: string;
    pauseAfter?: boolean;
    /** An existing session of the target quest. */
    session?: string;
    newSession?: InboxNewSession;
    /** The role the item runs as there (a folder of `_ai/roles/`; gsel3). */
    role?: string;
    /** The item's guideline choices there: aspect → choice or `remove` (gsel4). */
    guidelines?: Record<string, string | string[]>;
    /** The target quest's process run the item is queued in; unset: `default`. */
    run?: string;
    /** An item of the target's informed session (utils/keeperItems.ts): queued at the front of its lane there. */
    keeperKind?: KeeperItemKind;
    /** A message item (07_cex2, utils/agentMessages.ts): queued at the front of its lane there, `text` its body. */
    agentMessage?: AgentMessageMeta;
    /** The item's repeat count in the target queue: a number, a chat variable, or `<prefix>*` (a todo walk there). */
    repeatCount?: number | string;
    /** The target quest's todos the item runs (QueuedPrompt.todoIdPattern). */
    todoIdPattern?: string;
    /** How the process of a queued todo, group or walk was chosen, and its pin (QueuedPrompt.processChoice, workType; 02b_rcy4). */
    processChoice?: ProcessChoice;
    workType?: string;
    /** The item is a done notification of an item in the sender's quest (its id there). */
    notificationOf?: string;
    /**
     * `next`: queued to be sent next, between a running loop's iterations (enqueueNext); `top`: at the front of its
     * run's queue, behind the item running (enqueueTop, vscimpb181); unset: at the end (vscimpb139).
     */
    position?: 'next' | 'top';
    /** The transport the item runs on; unset: the target queue's default. */
    transport?: 'anthropic';
    /** Who queued it (utils/queuedBy.ts): where a todo it completes sends its done notification. */
    queuedBy?: QueuedBy;
    /** A control item (vscimpb187; utils/queueControlItems.ts) instead of a prompt: `text` is its queue text. */
    control?: QueueControl;
    /** A process item (04_cex4, utils/processItem.ts): the process and the target quest's todo it runs on. */
    process?: QueuedProcess;
    from: InboxSender;
}

// ---------------------------------------------------------------------------
// File names
// ---------------------------------------------------------------------------

/** The file-name prefix of every inbox file for the windows of `workspace` on `host`. */
export function inboxFilePrefix(host: string, workspace: string): string {
    return `${sanitizeHostnameForFile(host)}_${sanitizeFilePart(workspace || 'default')}_`;
}

function stamp(now: Date): string {
    const p = (n: number): string => String(n).padStart(2, '0');
    return `${String(now.getFullYear()).slice(2)}${p(now.getMonth() + 1)}${p(now.getDate())}_${p(now.getHours())}${p(now.getMinutes())}${p(now.getSeconds())}`;
}

/** `<host>_<workspace>_<yymmdd_hhmmss>-<token>.inbox.queue.yaml`. */
export function inboxFileName(host: string, workspace: string, now: Date, token: string): string {
    return `${inboxFilePrefix(host, workspace)}${stamp(now)}-${sanitizeFilePart(token)}${INBOX_SUFFIX}`;
}

/** Whether `name` is a temporary session's (deleted once its item and notification are done). */
export function isTemporarySessionName(name: string): boolean {
    return /^tmp-\d{6}-\d{6}-[a-z0-9_-]+$/.test(name);
}

/** The name of a temporary session: `tmp-<yymmdd-hhmmss>-<token>`. */
export function temporarySessionName(now: Date, token: string): string {
    return `tmp-${stamp(now).replace('_', '-')}-${sanitizeFilePart(token)}`;
}

// ---------------------------------------------------------------------------
// The file's content
// ---------------------------------------------------------------------------

function yaml(): typeof import('yaml') {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    return require('yaml');
}

/** The file's YAML: kebab-case keys like the queue entry files; unset fields left out. */
export function serializeInboxItem(item: InboxItem): string {
    const doc: Record<string, unknown> = {
        inbox: 1,
        from: {
            quest: item.from.quest, ...(item.from.run ? { run: item.from.run } : {}),
            'window-id': item.from.windowId, host: item.from.host, 'sent-at': item.from.sentAt,
        },
        text: item.text,
    };
    if (item.run) { doc.run = item.run; }
    if (item.repeatCount !== undefined) { doc['repeat-count'] = item.repeatCount; }
    if (item.todoIdPattern) { doc['todo-id-pattern'] = item.todoIdPattern; }
    if (item.processChoice) { doc['process-choice'] = item.processChoice; }
    if (item.workType) { doc['work-type'] = item.workType; }
    if (item.notificationOf) { doc['notification-of'] = item.notificationOf; }
    if (item.doneNotificationQuest) { doc['done-notification-quest'] = item.doneNotificationQuest; }
    if (item.doneNotificationRun) { doc['done-notification-run'] = item.doneNotificationRun; }
    if (item.template) { doc.template = item.template; }
    if (item.anthropicProfileId) { doc['anthropic-profile-id'] = item.anthropicProfileId; }
    if (item.doneNotificationPrompt) { doc['done-notification-prompt'] = item.doneNotificationPrompt; }
    if (item.pauseAfter) { doc['pause-after'] = true; }
    if (item.position === 'next' || item.position === 'top') { doc.position = item.position; }
    if (item.transport) { doc.transport = item.transport; }
    if (item.keeperKind) { doc['keeper-kind'] = item.keeperKind; }
    if (item.agentMessage) { doc['agent-message'] = agentMessageMetaToYaml(item.agentMessage); }
    if (item.queuedBy) { doc['queued-by'] = queuedByToYaml(item.queuedBy); }
    if (item.control) { doc.control = { ...item.control }; }
    if (item.process) { doc.process = { ...item.process }; }
    if (item.session) { doc.session = item.session; }
    if (item.role) { doc.role = item.role; }
    if (item.guidelines && Object.keys(item.guidelines).length) { doc.guidelines = { ...item.guidelines }; }
    if (item.newSession) {
        const n = item.newSession;
        doc['new-session'] = {
            ...(n.basedOn ? { 'based-on': n.basedOn } : {}),
            ...(n.name ? { name: n.name } : {}),
            ...(n.lifetime ? { lifetime: n.lifetime } : {}),
            ...(n.profile ? { profile: n.profile } : {}),
            ...(n.contributesToTrailAndMemory !== undefined ? { 'contributes-to-trail-and-memory': n.contributesToTrailAndMemory } : {}),
        };
    }
    return yaml().stringify(doc, { lineWidth: 120 });
}

export type ParsedInboxItem = { ok: true; item: InboxItem } | { ok: false; error: string };

const str = (v: unknown): string | undefined => (typeof v === 'string' && v.trim() !== '' ? v : undefined);

/** Read an inbox file's content; refuses one without text or sender, or with a malformed session. */
export function parseInboxItem(content: string): ParsedInboxItem {
    let raw: unknown;
    try { raw = yaml().parse(content); } catch (e) { return { ok: false, error: `not YAML: ${(e as Error).message}` }; }
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) { return { ok: false, error: 'not an inbox item' }; }
    const r = raw as Record<string, unknown>;
    const text = str(r.text);
    if (!text) { return { ok: false, error: 'the item has no text' }; }
    const f = (r.from && typeof r.from === 'object' ? r.from : {}) as Record<string, unknown>;
    const quest = str(f.quest);
    if (!quest) { return { ok: false, error: 'the item names no sender quest' }; }
    const item: InboxItem = {
        text,
        from: { quest, ...(str(f.run) ? { run: str(f.run) } : {}), windowId: str(f['window-id']) ?? '', host: str(f.host) ?? '', sentAt: str(f['sent-at']) ?? '' },
    };
    if (str(r.run)) { item.run = str(r.run); }
    const repeatCount = r['repeat-count'];
    if (typeof repeatCount === 'number' && Number.isInteger(repeatCount) && repeatCount > 0) { item.repeatCount = repeatCount; } else if (str(repeatCount)) { item.repeatCount = str(repeatCount); }
    if (str(r['todo-id-pattern'])) { item.todoIdPattern = str(r['todo-id-pattern']); }
    if (PROCESS_CHOICES.includes(str(r['process-choice']) as ProcessChoice)) { item.processChoice = str(r['process-choice']) as ProcessChoice; }
    if (str(r['work-type'])) { item.workType = str(r['work-type']); }
    if (str(r['notification-of'])) { item.notificationOf = str(r['notification-of']); }
    if (str(r['done-notification-quest'])) { item.doneNotificationQuest = str(r['done-notification-quest']); }
    if (str(r['done-notification-run'])) { item.doneNotificationRun = str(r['done-notification-run']); }
    if (str(r.template)) { item.template = str(r.template); }
    if (str(r['anthropic-profile-id'])) { item.anthropicProfileId = str(r['anthropic-profile-id']); }
    if (str(r['done-notification-prompt'])) { item.doneNotificationPrompt = str(r['done-notification-prompt']); }
    if (r['pause-after'] === true) { item.pauseAfter = true; }
    if (r.position === 'next' || r.position === 'top') { item.position = r.position; }
    if (r.transport === 'anthropic') { item.transport = 'anthropic'; }
    if (isKeeperItemKind(r['keeper-kind'])) { item.keeperKind = r['keeper-kind']; }
    const agentMessage = parseAgentMessageMeta(r['agent-message']);
    if (agentMessage) { item.agentMessage = agentMessage; }
    const queuedBy = queuedByFrom(r['queued-by']);
    if (queuedBy) { item.queuedBy = queuedBy; }
    if (r.control !== undefined) {
        const checked = validateQueueControl(r.control);
        if (!checked.ok) { return { ok: false, error: `its control item: ${checked.error}` }; }
        item.control = checked.control;
    }
    if (r.process !== undefined) {
        const process = parseQueuedProcess(r.process);
        if (!process) { return { ok: false, error: 'its process is not `{id, todo, input?}`' }; }
        item.process = process;
    }
    if (r.role !== undefined) {
        const role = str(r.role);
        if (!role || !/^[A-Za-z0-9][A-Za-z0-9_-]*$/.test(role)) { return { ok: false, error: `"${String(r.role)}" is not a role name` }; }
        item.role = role;
    }
    if (r.guidelines !== undefined) {
        const guidelines = normalizeAspectChoices(r.guidelines);
        if (guidelines) { item.guidelines = guidelines; }
    }
    if (r.session !== undefined) {
        const session = str(r.session);
        if (!session || !isValidSessionName(session)) { return { ok: false, error: `"${String(r.session)}" is not a session name` }; }
        item.session = session;
    }
    if (r['new-session'] !== undefined) {
        if (item.session) { return { ok: false, error: 'the item names both a session and a new session' }; }
        const n = (r['new-session'] && typeof r['new-session'] === 'object' ? r['new-session'] : {}) as Record<string, unknown>;
        const basedOn = str(n['based-on']);
        // Without a base: a fresh session (it needs a name then: a temporary one is always based on one).
        if (!basedOn && !str(n.name)) { return { ok: false, error: 'a new session needs the session it is based on, or a name' }; }
        const lifetime = n.lifetime === undefined ? undefined : normalizeSessionMode(n.lifetime);
        if (n.lifetime !== undefined && !lifetime) { return { ok: false, error: `"${String(n.lifetime)}" is not a session lifetime` }; }
        item.newSession = {
            ...(basedOn ? { basedOn } : {}),
            ...(str(n.name) ? { name: str(n.name) } : {}),
            ...(lifetime ? { lifetime } : {}),
            ...(str(n.profile) ? { profile: str(n.profile) } : {}),
            ...(typeof n['contributes-to-trail-and-memory'] === 'boolean' ? { contributesToTrailAndMemory: n['contributes-to-trail-and-memory'] as boolean } : {}),
        };
    }
    return { ok: true, item };
}

// ---------------------------------------------------------------------------
// Writing, listing, claiming
// ---------------------------------------------------------------------------

/** Write the item atomically: a dot-named temporary file (no watcher pattern matches it), renamed into place. */
export function writeInboxFile(folder: string, fileName: string, item: InboxItem): string {
    fs.mkdirSync(folder, { recursive: true });
    const target = path.join(folder, fileName);
    const temp = path.join(folder, `.${fileName}.tmp`);
    fs.writeFileSync(temp, serializeInboxItem(item), 'utf-8');
    fs.renameSync(temp, target);
    return target;
}

/** The unclaimed inbox files of `workspace` on `host`, oldest first. */
export function listInboxFiles(folder: string, host: string, workspace: string): string[] {
    const prefix = inboxFilePrefix(host, workspace);
    try {
        return fs.readdirSync(folder).filter((f) => f.startsWith(prefix) && f.endsWith(INBOX_SUFFIX)).sort();
    } catch { return []; }
}

/** Claims of `workspace` on `host` older than `staleMs`: left by a window that stopped before finishing. */
export function listStaleClaims(folder: string, host: string, workspace: string, nowMs: number, staleMs = STALE_CLAIM_MS): string[] {
    const prefix = inboxFilePrefix(host, workspace);
    let names: string[];
    try { names = fs.readdirSync(folder); } catch { return []; }
    return names.filter((f) => {
        if (!f.startsWith(prefix) || !f.includes(INBOX_SUFFIX + CLAIM_MARK)) { return false; }
        try { return nowMs - fs.statSync(path.join(folder, f)).mtimeMs > staleMs; } catch { return false; }
    }).sort();
}

/** The inbox file name a (possibly claimed) file name started as. */
export function unclaimedName(fileName: string): string {
    const at = fileName.indexOf(INBOX_SUFFIX + CLAIM_MARK);
    return at < 0 ? fileName : fileName.slice(0, at + INBOX_SUFFIX.length);
}

/**
 * Claim `fileName` for `claimant` by renaming it; the claimed path, or
 * undefined when another window took it first (the file is gone).
 */
export function claimInboxFile(folder: string, fileName: string, claimant: string): string | undefined {
    const claimed = path.join(folder, `${unclaimedName(fileName)}${CLAIM_MARK}${sanitizeFilePart(claimant)}`);
    try {
        fs.renameSync(path.join(folder, fileName), claimed);
        // A re-claimed stale file keeps its old time; touch it so it is not stale at once.
        const now = new Date();
        fs.utimesSync(claimed, now, now);
        return claimed;
    } catch {
        return undefined;
    }
}

/** Set a claimed file that cannot be read aside, so it is not taken again: `<inbox file>.rejected`. */
export function rejectClaimedFile(claimedPath: string): string {
    const target = path.join(path.dirname(claimedPath), unclaimedName(path.basename(claimedPath)) + REJECTED_SUFFIX);
    fs.renameSync(claimedPath, target);
    return target;
}

// ---------------------------------------------------------------------------
// Conversion into a queue item
// ---------------------------------------------------------------------------

/** What the target window needs to know to convert an item. */
export interface InboxConversionContext {
    profileExists(id: string): boolean;
    readSession(name: string): SessionRecord | undefined;
    now: Date;
    /** Makes a temporary session's name unique. */
    token: string;
    /** Whether this quest has the process run (`default` always); unset: every run is taken as there. */
    runExists?(run: string): boolean;
}

/** How the target window creates the item's new session before queuing it. */
export interface InboxSessionToCreate {
    name: string;
    /** Unset: a fresh session. */
    basedOn?: string;
    mode: SessionMode;
    /** Unset: the base's (createSession inherits it). */
    profile?: string;
    temporary: boolean;
    /** Unset: the base's setting, without a base true (createSession). */
    contributesToTrailAndMemory?: boolean;
}

/** The queue item an inbox item becomes; `error` set when it is queued as failed. */
export interface InboxConversion {
    enqueue: {
        originalText: string;
        template?: string;
        transport?: 'anthropic';
        anthropicProfileId?: string;
        session?: string;
        /** The role the item runs as. */
        role?: string;
        /** The item's guideline choices. */
        guidelines?: Record<string, string | string[]>;
        pauseAfter?: boolean;
        doneNotificationPrompt?: string;
        doneNotificationQuest?: string;
        doneNotificationRun?: string;
        /** The process run the item is queued in. */
        run?: string;
        /** A todo walk (`<prefix>*`) or a plain repeat count. */
        repeatCount?: number | string;
        todoIdPattern?: string;
        processChoice?: ProcessChoice;
        workType?: string;
        notificationOf?: string;
        queuedBy?: QueuedBy;
        process?: QueuedProcess;
        from: InboxSender;
        temporarySession?: boolean;
        /** Queued at the front of its run's queue (the item's `position: next`). */
        queueNext?: true;
        /** Queued at the top of its run's queue (the item's `position: top`). */
        queueTop?: true;
        /** An item of the informed session: its kind. */
        keeperKind?: KeeperItemKind;
        /** At the front of its lane (the queue-position rule's message). */
        message?: true;
        /** A message item's payload (07_cex2). */
        agentMessage?: AgentMessageMeta;
    };
    createSession?: InboxSessionToCreate;
    /** Why the item cannot run: it is queued as an error, so its done-notification still tells the sender. */
    error?: string;
}

/** The sender filled in; an escaped `$${senderQuest}` (inside a done notification's answer) stays as it is. */
function fillSender(text: string | undefined, from: InboxSender): string | undefined {
    return text === undefined ? undefined
        : fillPlaceholder(fillPlaceholder(text, SENDER_QUEST_PLACEHOLDER, from.quest), SENDER_RUN_PLACEHOLDER, from.run || 'default');
}

/**
 * The queue item an inbox item becomes in the target window. What the sender
 * did not say is left unset, so the target's queue defaults apply exactly as
 * for an item added there. `${senderQuest}` / `${senderRun}` in the text and
 * the done-notification prompt become the sender's quest and run. The item
 * goes into its `run` (a run this quest does not have makes it an error). A profile or session
 * the target does not have makes the item an error (queued, so its
 * done-notification still reaches the sender).
 */
export function planInboxConversion(item: InboxItem, ctx: InboxConversionContext): InboxConversion {
    const enqueue: InboxConversion['enqueue'] = {
        originalText: fillSender(item.text, item.from) ?? '',
        ...(item.template ? { template: item.template } : {}),
        ...(item.anthropicProfileId ? { transport: 'anthropic' as const, anthropicProfileId: item.anthropicProfileId } : {}),
        ...(item.pauseAfter ? { pauseAfter: true } : {}),
        ...(item.doneNotificationPrompt ? { doneNotificationPrompt: fillSender(item.doneNotificationPrompt, item.from) } : {}),
        ...(item.doneNotificationQuest ? { doneNotificationQuest: item.doneNotificationQuest } : {}),
        ...(item.doneNotificationRun ? { doneNotificationRun: item.doneNotificationRun } : {}),
        ...(item.run ? { run: item.run } : {}),
        ...(item.repeatCount !== undefined ? { repeatCount: item.repeatCount } : {}),
        ...(item.todoIdPattern ? { todoIdPattern: item.todoIdPattern } : {}),
        ...(item.processChoice ? { processChoice: item.processChoice } : {}),
        ...(item.workType ? { workType: item.workType } : {}),
        ...(item.notificationOf ? { notificationOf: item.notificationOf } : {}),
        ...(item.position === 'next' ? { queueNext: true as const } : {}),
        ...(item.position === 'top' ? { queueTop: true as const } : {}),
        ...(item.transport ? { transport: item.transport } : {}),
        ...(item.queuedBy ? { queuedBy: item.queuedBy } : {}),
        ...(item.process ? { process: { ...item.process } } : {}),
        ...(item.role ? { role: item.role } : {}),
        ...(item.guidelines ? { guidelines: item.guidelines } : {}),
        // The informed session's item: its kind, at the front of its lane (the queue-position rule's message).
        ...(item.keeperKind ? { keeperKind: item.keeperKind, message: true } : {}),
        ...(item.agentMessage ? { agentMessage: item.agentMessage, message: true } : {}),
        from: item.from,
    };
    if (item.run && ctx.runExists && !ctx.runExists(item.run)) {
        // Queued in `default` as an error, so the sender still hears of it.
        const { run: _run, ...inDefault } = enqueue;
        return { enqueue: inDefault, error: `This quest has no process run "${item.run}".` };
    }
    if (item.anthropicProfileId && !ctx.profileExists(item.anthropicProfileId)) {
        return { enqueue, error: `There is no Anthropic profile "${item.anthropicProfileId}" in this workspace.` };
    }
    if (item.session) {
        if (!ctx.readSession(item.session)) {
            return { enqueue, error: `This quest has no session "${item.session}".` };
        }
        return { enqueue: { ...enqueue, session: item.session } };
    }
    const n = item.newSession;
    if (!n) { return { enqueue }; }
    const base = n.basedOn ? ctx.readSession(n.basedOn) : undefined;
    if (n.basedOn && !base) { return { enqueue, error: `This quest has no session "${n.basedOn}" to base the new session on.` }; }
    if (!n.basedOn && !n.name) { return { enqueue, error: 'A new session without a base needs a name.' }; }
    if (n.profile && !ctx.profileExists(n.profile)) {
        return { enqueue, error: `There is no Anthropic profile "${n.profile}" in this workspace.` };
    }
    const temporary = !n.name;
    const name = n.name ?? temporarySessionName(ctx.now, ctx.token);
    if (!isValidSessionName(name)) { return { enqueue, error: `"${name}" is not a session name.` }; }
    if (ctx.readSession(name)) { return { enqueue, error: `The session "${name}" already exists.` }; }
    // The profile: the one given, else the base's (inherited), else the item's own.
    const profile = n.profile ?? (base?.profileId ? undefined : item.anthropicProfileId);
    return {
        enqueue: { ...enqueue, session: name, ...(temporary ? { temporarySession: true } : {}) },
        createSession: {
            name, ...(n.basedOn ? { basedOn: n.basedOn } : {}), mode: n.lifetime ?? 'continue', ...(profile ? { profile } : {}), temporary,
            ...(n.contributesToTrailAndMemory !== undefined ? { contributesToTrailAndMemory: n.contributesToTrailAndMemory } : {}),
        },
    };
}
