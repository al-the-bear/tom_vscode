/**
 * The live side of the cross-quest markers (xqref1; src/utils/crossQuestTodos.ts): a quest's live todos, the other
 * quests' live todos, its partner placements (`config/partner-placements.<quest>.yaml`, the ones still standing) and
 * the queue coverage every other window of this machine publishes with its heartbeat (`queueTodos` in its state file,
 * alive by the heartbeat rule). Read by the todo panel, tomAi_getQuestTodo / tomAi_listQuestTodos and the check
 * before queueing a todo or group here. Vscode-free; every part read best-effort (a file that cannot be read adds
 * nothing).
 */

import * as questTodo from '../managers/questTodoManager';
import {
    crossQuestConflicts, crossQuestConflictText, crossQuestMarkers,
    type CrossQuestMarker, type CrossQuestQueued, type CrossQuestTodo, type CrossQuestWindow, type QueueRequest,
} from '../utils/crossQuestTodos';
import { isWindowAlive } from '../utils/windowHeartbeat';
import { loadAllWindowStates } from './windowState';
import { readPartnerPlacements } from './partnerPlacementsLive';

/** The placement states whose pointer still stands in the partner's file. */
const STANDING_PLACEMENTS = new Set(['placed', 'queued', 'held']);

/** The markers of quest `quest`, with its own live todos. */
export interface LiveCrossQuestMarkers {
    markers: Map<string, CrossQuestMarker>;
    own: readonly CrossQuestTodo[];
}

/** The markers of quest `quest`'s todos, read now (see the module comment). */
export function liveCrossQuestMarkers(quest: string, nowMs: number = Date.now()): LiveCrossQuestMarkers {
    const read = (q: string): readonly CrossQuestTodo[] => {
        try { return questTodo.readAllTodosShared(q) as unknown as readonly CrossQuestTodo[]; } catch { return []; }
    };
    const own = read(quest);
    let others: Array<{ quest: string; todos: readonly CrossQuestTodo[] }> = [];
    try { others = questTodo.listQuestIds().filter((q) => q !== quest).map((q) => ({ quest: q, todos: read(q) })); } catch { others = []; }
    let placements: Array<{ member: string; partner: string }> = [];
    try { placements = readPartnerPlacements(quest).filter((p) => STANDING_PLACEMENTS.has(p.state)); } catch { placements = []; }
    let windows: CrossQuestWindow[] = [];
    try {
        windows = loadAllWindowStates().map((s) => ({
            windowId: s.windowId,
            quest: s.activeQuest || '',
            alive: isWindowAlive(s, nowMs),
            items: Array.isArray(s.queueTodos) ? s.queueTodos : [],
        }));
    } catch { windows = []; }
    return { markers: crossQuestMarkers(quest, own, others, placements, windows), own };
}

/**
 * The warning before queueing `requests` (each item's request, undefined: it queues no todo) in quest `quest`: the
 * other quests' items already covering any of them, each named once; undefined when none does. The markers are read once.
 */
export function liveCrossQuestWarning(quest: string, requests: ReadonlyArray<QueueRequest | undefined>): string | undefined {
    const wanted = requests.filter((r): r is QueueRequest => !!r);
    if (!wanted.length || !quest || quest === 'default' || quest.startsWith('__')) { return undefined; }
    const { markers, own } = liveCrossQuestMarkers(quest);
    const hits = new Map<string, Omit<CrossQuestQueued, 'running'>>();
    for (const r of wanted) { for (const h of crossQuestConflicts(markers, own, r)) { hits.set(`${h.quest}|${h.item}`, h); } }
    return hits.size ? crossQuestConflictText([...hits.values()]) : undefined;
}

/** The other quests' items already covering what `request` queues in quest `quest`, and the warning naming them. */
export function liveCrossQuestConflicts(quest: string, request: QueueRequest): { hits: Array<Omit<CrossQuestQueued, 'running'>>; warning?: string } {
    if (!quest || quest === 'default' || quest.startsWith('__')) { return { hits: [] }; }
    const { markers, own } = liveCrossQuestMarkers(quest);
    const hits = crossQuestConflicts(markers, own, request);
    return hits.length ? { hits, warning: crossQuestConflictText(hits) } : { hits };
}

