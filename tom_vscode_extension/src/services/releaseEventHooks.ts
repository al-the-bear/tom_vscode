/**
 * The two places the prompt queue hands release events to the delivery (relevt1), registered by the live agent
 * messages at activation (tools/agentMessagesLive.ts) so the queue does not import the delivery:
 *
 * - **The stage digest** ({@link withStageDigest}): a stage the queue sends in a lane — a prompt of the lane's process,
 *   a quiet check or a release-master item — carries the lane's digest once (*Release events since the last step*).
 * - **The inbox intake** ({@link intakeInboxEvent}): an event another quest's window wrote into this quest's inbox is
 *   placed by the event rules (a turn, the front of the lane for an urgent kind, the lane's digest, a burst item)
 *   instead of being queued as it is.
 */

import type { AgentMessageMeta } from '../utils/agentMessages';

/** What the digest hook reads of a stage's item. */
export interface DigestStageItem {
    run?: string;
    /** A prompt of the lane's process (a Proceed's position, a process item). */
    ofProcess: boolean;
    agentMessage?: AgentMessageMeta;
}

type StageDigest = (item: DigestStageItem, text: string) => string;
type InboxIntake = (run: string, body: string, meta: AgentMessageMeta) => Promise<boolean>;

let stageDigest: StageDigest | undefined;
let inboxIntake: InboxIntake | undefined;

/** Register (or clear) the hooks. */
export function setReleaseEventHooks(hooks: { stageDigest?: StageDigest; inboxIntake?: InboxIntake }): void {
    stageDigest = hooks.stageDigest;
    inboxIntake = hooks.inboxIntake;
}

/** The message kinds whose items take the digest besides the process's prompts: the release master's. */
const DIGEST_TAKING_MESSAGES = new Set(['event', 'check']);

/** Whether a stage of `item` takes its lane's digest. */
export function takesDigest(item: DigestStageItem): boolean {
    return item.ofProcess || DIGEST_TAKING_MESSAGES.has(item.agentMessage?.kind ?? '');
}

/** `text` with the lane's digest in front when the stage takes it (see the module comment); else unchanged. */
export function withStageDigest(item: DigestStageItem | undefined, text: string): string {
    if (!item || !stageDigest || !takesDigest(item)) { return text; }
    try { return stageDigest(item, text); } catch { return text; }
}

/** Place an inbox event by the event rules; false when no delivery is registered (the queue takes it as it is). */
export async function intakeInboxEvent(run: string, body: string, meta: AgentMessageMeta): Promise<boolean> {
    if (!inboxIntake || meta.kind !== 'event') { return false; }
    return inboxIntake(run, body, meta);
}
