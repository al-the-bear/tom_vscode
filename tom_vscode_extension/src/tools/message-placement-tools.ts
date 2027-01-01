/**
 * tomAi_placeMessage (relevt1): a coordinator — the quest master above all — places a message or an event in a lane of
 * its quest where it judges it best: into the running or waiting turn, into the next prompt of the lane's process (its
 * digest), before the next prompt (the front of the lane) or at the end, or by the event rules the extension applies
 * to release events (services/agentMessageDelivery.ts `placeMessage`). Another quest's lane takes it through that
 * quest's inbox, placed there by the event rules.
 */

import type { SharedToolDefinition } from './shared-tool-registry';
import { PLACE_MODES, type AgentMessageDelivery, type PlaceMode } from '../services/agentMessageDelivery';
import type { AgentMessageMeta } from '../utils/agentMessages';

export interface PlaceMessageInput {
    /** The quest whose lane gets it; default this window's. */
    quest?: string;
    run: string;
    text: string;
    mode?: PlaceMode;
    /** Any JSON the addressee gets as `message-data`; `data.kind` classifies it (an urgent kind: the front of the lane under `auto`). */
    data?: unknown;
    /** The release it is about, `<product>@<version>`. */
    release?: string;
}

export interface PlaceMessageDeps {
    windowQuest(): string;
    delivery: Pick<AgentMessageDelivery, 'placeMessage' | 'sendEvent'>;
    /** Whether `run` is a lane of this window's quest. */
    runExists(run: string): boolean;
    /** Who places it (`<quest>/<run>` of the calling turn), for the message's sender. */
    caller(): string | undefined;
}

const refuse = (code: string, error: string): string => JSON.stringify({ ok: false, code, error });

export async function placeMessageImpl(deps: PlaceMessageDeps, input: PlaceMessageInput): Promise<string> {
    const run = String(input?.run ?? '').trim();
    const text = String(input?.text ?? '').trim();
    const mode = (input?.mode ?? 'auto') as PlaceMode;
    if (!run) { return refuse('usageError', '`run` is required: the lane the message goes to.'); }
    if (!text) { return refuse('usageError', '`text` is required.'); }
    if (!PLACE_MODES.includes(mode)) { return refuse('usageError', `\`mode\` is one of ${PLACE_MODES.join(', ')}.`); }
    if (input.release !== undefined && !/^[a-z][a-z0-9_]*@\d+\.\d+\.\d+$/.test(String(input.release))) {
        return refuse('usageError', '`release` is `<product>@<version>`.');
    }
    const here = deps.windowQuest();
    const quest = String(input.quest ?? '').trim() || here;
    const meta: AgentMessageMeta = {
        kind: 'event', from: deps.caller() ?? 'agent',
        ...(input.data !== undefined ? { data: input.data } : {}), ...(input.release ? { release: String(input.release) } : {}),
    };
    if (quest !== here) {
        if (mode !== 'auto') { return refuse('otherQuest', `Run ${run} is in quest ${quest}: another quest's lane takes a message through its inbox, placed there by the event rules (mode auto); to place it yourself ask that quest's quest master.`); }
        const r = await deps.delivery.sendEvent({ quest, run }, text, { ...(input.data !== undefined ? { data: input.data } : {}), ...(input.release ? { release: String(input.release) } : {}) });
        return JSON.stringify({ ok: r.delivered !== 'dropped', quest, run, mode, delivered: r.delivered });
    }
    if (!deps.runExists(run)) { return refuse('unknownRun', `Quest ${quest} has no run ${run}.`); }
    const r = await deps.delivery.placeMessage(run, text, meta, mode);
    if ('refused' in r) { return refuse(r.refused, r.error); }
    return JSON.stringify({ ok: true, quest, run, mode, delivered: r.delivered, ...(r.item ? { item: r.item } : {}) });
}

/** The live deps: this window's delivery and lanes. */
function liveDeps(): PlaceMessageDeps | undefined {
    /* eslint-disable @typescript-eslint/no-require-imports, @typescript-eslint/naming-convention -- the live modules load on use; WsPaths is a class */
    const messages = (require('./agentMessagesLive') as typeof import('./agentMessagesLive')).liveAgentMessages();
    if (!messages) { return undefined; }
    const { WsPaths } = require('../utils/workspacePaths') as typeof import('../utils/workspacePaths');
    const { questRunExists } = require('../managers/promptQueueManager') as typeof import('../managers/promptQueueManager');
    /* eslint-enable @typescript-eslint/no-require-imports, @typescript-eslint/naming-convention */
    const windowQuest = (): string => WsPaths.getWorkspaceQuestId() || 'default';
    return {
        windowQuest,
        delivery: messages.delivery,
        runExists: (run) => questRunExists(windowQuest(), run),
        caller: () => {
            try {
                // eslint-disable-next-line @typescript-eslint/no-require-imports -- the queue's role context of the calling turn
                const role = (require('../services/queueRoleContext') as typeof import('../services/queueRoleContext')).currentQueueRole();
                return role?.run ? `${windowQuest()}/${role.run}` : undefined;
            } catch { return undefined; }
        },
    };
}

export const PLACE_MESSAGE_TOOL: SharedToolDefinition<PlaceMessageInput> = {
    name: 'tomAi_placeMessage', displayName: 'Place Message',
    description: 'Place a message or an event in a lane (`run`) of your quest where it fits best, as a coordinator (the quest master above all) decides: '
        + '`mode` `turn` into the lane\'s turn waiting in tomAi_waitFor or running and taking messages (`noTurn` when none); `nextPrompt` into the lane\'s digest, which the next prompt of its process carries once as *Release events since the last step* (`noProcess` when none is in progress there); '
        + '`front` an item at the front of the lane (behind a sending item); `end` an item at its end; `auto` (default) the rules the extension applies to release events: a turn, else the front for an urgent kind, else the digest, else an item. '
        + '`data` reaches the addressee (`data.kind` classifies it), `release` `<product>@<version>`. Another quest\'s lane (`quest`) takes it through its inbox, placed there by the rules (only `auto`; `otherQuest`). '
        + 'Refused also: `unknownRun`, `usageError`, `notAvailable`. Answers `{ok, quest, run, mode, delivered, item?}`, `delivered` waiting | running | queued | buffered | digest | inbox.',
    tags: ['collaboration', 'queue', 'tom-ai-chat'], readOnly: false,
    inputSchema: {
        type: 'object', required: ['run', 'text'],
        properties: {
            quest: { type: 'string', description: 'The quest; default this window\'s (another quest: only `auto`, through its inbox).' },
            run: { type: 'string', description: 'The lane, e.g. `rel-tom_uam-1_0_0`.' },
            text: { type: 'string', description: 'The message, as the addressee reads it.' },
            mode: { type: 'string', enum: [...PLACE_MODES], description: 'Where it goes; default `auto`.' },
            data: { description: 'Any JSON the addressee gets as `message-data`.' },
            release: { type: 'string', description: 'The release it is about, `<product>@<version>`.' },
        },
    },
    execute: async (input) => {
        const deps = liveDeps();
        return deps ? placeMessageImpl(deps, input) : refuse('notAvailable', 'Agent messages are not running in this window.');
    },
};

export const MESSAGE_PLACEMENT_TOOLS = [PLACE_MESSAGE_TOOL];
