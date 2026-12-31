/* eslint-disable @typescript-eslint/no-require-imports -- the live ports load the window's modules on use */
/**
 * The partner member tools (release_cycles 02b_rcy7; services/partnerMembers.ts): `tomAi_placePartnerMember` (the
 * owner places a member of a release todo in a todo-based partner quest, or ends the placement) and
 * `tomAi_acceptPartnerMember` (the partner's quest master queues or holds it), with their live ports, and the listener
 * that notices a partner deleting its pointer ({@link installPartnerPointerListener}).
 */

import * as fs from 'fs';
import * as path from 'path';
import type { SharedToolDefinition } from './shared-tool-registry';
import { acceptPartnerMember, partnerPointerRemoved, placePartnerMember, type PartnerMemberPorts } from '../services/partnerMembers';
import { QUEST_MASTER_RUN } from '../utils/releaseEventRouting';

/** The live ports: the todo files through the resolver and the todo manager, the queue, the agent messages. */
export function livePartnerMemberPorts(): PartnerMemberPorts {
    const paths = (require('../utils/workspacePaths') as typeof import('../utils/workspacePaths')).WsPaths;
    const placements = () => require('../services/partnerPlacementsLive') as typeof import('../services/partnerPlacementsLive');
    const questsRoot = (): string => {
        const root = paths.ai('quests');
        if (!root) { throw new Error('There is no _ai folder in this workspace.'); }
        return root;
    };
    const resolver = () => (require('../services/todoResolverLive') as typeof import('../services/todoResolverLive')).liveTodoResolver();
    const todos = () => require('../managers/questTodoManager') as typeof import('../managers/questTodoManager');
    const delivery = () => {
        const messages = (require('./agentMessagesLive') as typeof import('./agentMessagesLive')).liveAgentMessages();
        if (!messages) { throw new Error('the agent messages are not running in this window'); }
        return messages.delivery;
    };
    return {
        entry: (quest, id) => {
            const e = resolver().find(quest, id);
            return e && e.sibling === 'live' ? e.entry : undefined;
        },
        record: (quest, id) => {
            const r = resolver().resolve(quest, id).record;
            return r ? { quest: r.quest, id: String(r.entry.id), entry: r.entry, ...(r.sibling === 'deleted' ? { deleted: true } : {}) } : undefined;
        },
        questExists: (quest) => fs.existsSync(path.join(questsRoot(), quest)),
        tomSpecsProduct: (quest) => {
            const { readQuestProducts } = require('../utils/questProducts') as typeof import('../utils/questProducts');
            const { normalizeProductFolder, productReleases } = require('../utils/productFolder') as typeof import('../utils/productFolder');
            const root = (require('../utils/workspaceLayout') as typeof import('../utils/workspaceLayout')).getLayout()?.root;
            for (const p of readQuestProducts(questsRoot(), quest)) {
                if (!p.folder || !root || !productReleases(path.join(root, normalizeProductFolder(p.folder))).length) { continue; }
                const group = resolver().liveEntries(quest).find((t) => t.entry.group_kind === 'candidates' && t.entry.product === p.id);
                return { product: p.id, ...(group ? { candidates: String(group.entry.id) } : {}) };
            }
            return undefined;
        },
        // A pointer entry is `{id, ref}` alone, no complete record: the file-form writer writes it.
        createPointer: (quest, id, ref) => { todos().createTodo(quest, { id, ref } as never); },
        deletePointer: (quest, id) => {
            const t = todos().findTodoRecordById(quest, id);
            if (!t?.sourceFile) { return { ok: false, error: `${quest}/${id} was not found` }; }
            const result = todos().deleteTodos(path.join(questsRoot(), quest, t.sourceFile), [id]);
            if (result.error) { return { ok: false, error: result.error }; }
            return result.moved.includes(id) ? { ok: true } : { ok: false, error: result.skipped.find((x) => x.id === id)?.reason ?? 'not deleted' };
        },
        readPlacements: (quest) => placements().readPartnerPlacements(quest),
        writePlacements: (quest, list) => placements().writePartnerPlacements(quest, list),
        sendRequest: async (partner, text, data, release) => (await delivery().sendEvent({ quest: partner, run: QUEST_MASTER_RUN }, text, { data, release })).delivered,
        sendOwnerEvent: (owner, member, text, data) => {
            const targets = (require('../services/todoResolverLive') as typeof import('../services/todoResolverLive')).liveRouteEvent(owner, member);
            for (const t of targets) {
                void delivery().sendEvent({ quest: t.quest, run: t.run }, text, { data: { ...data, category: t.category }, ...(t.release ? { release: t.release } : {}) });
            }
        },
        appendNote: (quest, id, line) => {
            const t = todos().findTodoRecordById(quest, id);
            const old = (t?.notes ?? '').replace(/\s+$/, '');
            todos().updateTodoRecord(quest, id, { notes: old ? `${old}\n${line}` : line });
        },
        queueItem: async (_quest, run, id, kind, position) => {
            const { addQueueItemImpl } = require('./prompt-queue-tools') as typeof import('./prompt-queue-tools');
            const { livePromptQueueAccess } = require('./chat-enhancement-tools') as typeof import('./chat-enhancement-tools');
            const answer = JSON.parse(await addQueueItemImpl(livePromptQueueAccess, {
                [kind]: id, run, deferSend: false, ...(typeof position === 'number' ? { position } : {}),
            } as never)) as { ok?: boolean; id?: string; item?: { id?: string }; error?: string };
            const itemId = answer.id ?? answer.item?.id;
            return answer.ok === false || !itemId ? { ok: false, error: answer.error ?? 'the queue refused it' } : { ok: true, itemId };
        },
        notifyUser: (title, text) => {
            void (require('./chat-enhancement-tools') as typeof import('./chat-enhancement-tools')).notifyUserLive({ title, message: text, channel: 'vscode' } as never);
        },
        partnerGroup: (op, release, owner, partner) => {
            const live = require('./agentCollabLive') as typeof import('./agentCollabLive');
            if (op === 'set') { live.setUpPartnerGroupHere(release, owner, partner); } else {
                const { PLACEMENT_ENDED_REASON } = require('./agent-collab-tools') as typeof import('./agent-collab-tools');
                live.takeDownReleaseGroupsHere(release, PLACEMENT_ENDED_REASON, partner);
            }
        },
        now: () => new Date(),
    };
}

/** The window's quest, refused without one. */
function windowQuest(): string | undefined {
    const q = (require('../utils/workspacePaths') as typeof import('../utils/workspacePaths')).WsPaths.getWorkspaceQuestId();
    return q && q !== 'default' ? q : undefined;
}

export interface PlacePartnerMemberInput {
    releaseTodo?: string;
    member?: string;
    partnerQuest?: string;
    note?: string;
    remove?: boolean;
}

/** `tomAi_placePartnerMember` against `ports`, for the owning quest `owner`. */
export async function placePartnerMemberImpl(ports: PartnerMemberPorts, input: PlacePartnerMemberInput, owner: string | undefined): Promise<string> {
    if (!owner) { return JSON.stringify({ ok: false, code: 'noQuest', error: 'This window works on no quest.' }); }
    const missing = (['releaseTodo', 'member', 'partnerQuest'] as const).filter((k) => !input[k]?.trim());
    if (missing.length) { return JSON.stringify({ ok: false, code: 'missingInput', error: `Give ${missing.join(', ')}.` }); }
    const result = await placePartnerMember(ports, {
        owner, releaseTodo: input.releaseTodo!.trim(), member: input.member!.trim(), partnerQuest: input.partnerQuest!.trim(),
        ...(input.note ? { note: input.note } : {}), ...(input.remove ? { remove: true } : {}),
    });
    return JSON.stringify(result);
}

export interface AcceptPartnerMemberInput {
    pointer?: string;
    action?: string;
    run?: string;
    position?: number;
    note?: string;
}

/** `tomAi_acceptPartnerMember` against `ports`, for the partner quest `partner`. */
export async function acceptPartnerMemberImpl(ports: PartnerMemberPorts, input: AcceptPartnerMemberInput, partner: string | undefined): Promise<string> {
    if (!partner) { return JSON.stringify({ ok: false, code: 'noQuest', error: 'This window works on no quest.' }); }
    if (!input.pointer?.trim()) { return JSON.stringify({ ok: false, code: 'missingInput', error: 'Give the pointer.' }); }
    if (input.action !== 'queue' && input.action !== 'hold') { return JSON.stringify({ ok: false, code: 'invalidAction', error: '`action` is queue or hold.' }); }
    const result = await acceptPartnerMember(ports, {
        partner, pointer: input.pointer.trim(), action: input.action,
        ...(input.run ? { run: input.run } : {}), ...(typeof input.position === 'number' ? { position: input.position } : {}), ...(input.note ? { note: input.note } : {}),
    });
    return JSON.stringify(result);
}

export const PLACE_PARTNER_MEMBER_TOOL: SharedToolDefinition<PlacePartnerMemberInput> = {
    name: 'tomAi_placePartnerMember',
    displayName: 'Place Partner Member',
    description:
        'Owner side: let a todo-based partner quest run a group or todo of this quest\'s release todo in its own lane, without copying it. '
        + 'Checks that `member` is in `releaseTodo` (directly or nested) and that `partnerQuest` exists and does not run tom_specs with releases '
        + '(refused `tomSpecsPartner`, naming its candidates group). Writes the pointer {id: <member>, ref: <quest>/<member>} into the partner\'s '
        + 'todo file (one pointer for every release that needs it), records the placement in config/partner-placements.<quest>.yaml, and sends '
        + 'the request to the partner\'s quest master (its quest-master run; its inbox when no window of it is open). The member is then a hold '
        + 'member here, never walked. `remove: true` ends the placement and deletes the pointer once no release needs it. Refused: '
        + '`notReleaseTodo`, `notInRelease`, `alreadyPlaced`, `idTaken`, `unknownQuest`, `sameQuest`.',
    tags: ['release', 'todos', 'quest', 'tom-ai-chat'],
    readOnly: false,
    requiresApproval: false,
    inputSchema: {
        type: 'object',
        required: ['releaseTodo', 'member', 'partnerQuest'],
        properties: {
            releaseTodo: { type: 'string', description: 'The release todo of this quest.' },
            member: { type: 'string', description: 'A group or todo id of this quest inside the release todo.' },
            partnerQuest: { type: 'string', description: 'The todo-based partner quest that runs it.' },
            note: { type: 'string', description: 'A word for the partner\'s quest master.' },
            remove: { type: 'boolean', description: 'End the placement (the release or release todo withdrawn). Default false.' },
        },
    },
    execute: async (input) => placePartnerMemberImpl(livePartnerMemberPorts(), input ?? {}, windowQuest()),
};

export const ACCEPT_PARTNER_MEMBER_TOOL: SharedToolDefinition<AcceptPartnerMemberInput> = {
    name: 'tomAi_acceptPartnerMember',
    displayName: 'Accept Partner Member',
    description:
        'Partner side, for its quest master: answer a placed member (the pointer `pointer` in this quest\'s todo file). `action: "queue"` puts '
        + 'a TODO or GROUP item of the pointer into `run` (default `default`; `position` as tomAi_addQueueItem takes it): the walk runs the '
        + 'record in this lane and writes status, notes and processes to the owner\'s file. `action: "hold"` keeps it out and adds a USER '
        + 'NOTIFICATIONS entry for the user to decide. Either is written as a dated note on the record and sent to the owner\'s release master '
        + 'as an event. Refused: `notAPointer`, `noPlacement`, `recordMissing`, `queueFailed`, `invalidAction`.',
    tags: ['release', 'todos', 'quest', 'queue', 'tom-ai-chat'],
    readOnly: false,
    requiresApproval: false,
    inputSchema: {
        type: 'object',
        required: ['pointer', 'action'],
        properties: {
            pointer: { type: 'string', description: 'The pointer\'s id in this quest (the member\'s id).' },
            action: { type: 'string', enum: ['queue', 'hold'] },
            run: { type: 'string', description: 'With queue: the run of this quest. Default `default`.' },
            position: { type: 'number', description: 'With queue: the insert index (0 the front, -1 the end).' },
            note: { type: 'string', description: 'A word for the owner, written into the note.' },
        },
    },
    execute: async (input) => acceptPartnerMemberImpl(livePartnerMemberPorts(), input ?? {}, windowQuest()),
};

export const PARTNER_MEMBER_TOOLS = [PLACE_PARTNER_MEMBER_TOOL, ACCEPT_PARTNER_MEMBER_TOOL];

/** Activation: a pointer deleted in any quest ends as `pointer-removed` in its owner's placements. Answers the stop function. */
export function installPartnerPointerListener(log: (line: string) => void = () => undefined): () => void {
    const { addTodoRetiredListener } = require('../utils/todoFileWrites') as typeof import('../utils/todoFileWrites');
    return addTodoRetiredListener((retired) => {
        for (const t of retired) {
            if (!t.ref || t.kind === 'archived') { continue; }
            try {
                const releases = partnerPointerRemoved(livePartnerMemberPorts(), t.quest, t.id, t.ref);
                if (releases.length) { log(`Partner member: ${t.quest} removed its pointer to ${t.ref} (${releases.join(', ')})`); }
            } catch (err) { log(`Partner member: the pointer ${t.quest}/${t.id} was removed, the placement not updated: ${err instanceof Error ? err.message : String(err)}`); }
        }
    });
}
