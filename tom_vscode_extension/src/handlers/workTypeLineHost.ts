/**
 * The work-type line of a run (collab_execution 05_cex3) on the host side, shared by the Prompt Queue editor's run
 * tabs, RUNS and the PROCESS view's run header: the line's data (tomAi_getWorkType's answer as a
 * utils/workTypeItems.ts WorkTypeLineView) and its picker — two levels: where to set it (the run, the quest), then
 * the value (the fitting processes, `none`, *inherit*: the level's own value removed). A locked run's line is
 * read-only (a release lane, a run following a user-led process). The webview side is media/shared/workTypeLine.js.
 */

import * as vscode from 'vscode';

import { getWorkType, setWorkType } from '../services/workTypeService';
import { fittingWorkTypes, WORK_TYPE_NONE, workTypeLock, type WorkTypeCategory } from '../utils/workType';
import { itemWorkTypeCategory, workTypeLineView, type WorkTypeItem, type WorkTypeLineView } from '../utils/workTypeItems';
import { DEFAULT_RUN, normalizeRun } from '../utils/processRuns';
import { liveWorkTypePorts } from '../tools/work-type-tools';
import { readQuestDeputy, writeQuestDeputy } from '../managers/extensionConfigStore';
import { deputySettingText, resolveDeputySetting, type DeputySettingValue, type ResolvedDeputySetting } from '../utils/deputySetting';
import { PROCESS_USER_FIRST_MINUTES } from '../utils/processDefinition';
import { loadSendToChatConfig } from '../utils/sendToChatConfig';

const INHERIT = '__inherit__';

/** The line of `run` in the window's quest; undefined without a quest. */
export function workTypeLineFor(run: string): WorkTypeLineView | undefined {
    try {
        const answer = getWorkType(liveWorkTypePorts(), { run }) as Parameters<typeof workTypeLineView>[1] & { ok?: boolean };
        if (!answer.ok) { return undefined; }
        const line = workTypeLineView(normalizeRun(run), answer);
        // The deputy setting beside the work types (07_cex4): who answers the asks of the run's queued processes.
        const deputy = deputyOf(normalizeRun(run));
        return { ...line, fields: [...line.fields, { category: 'deputy', label: 'Deputy', value: deputySettingText(deputy), source: deputy.source, free: true }] };
    } catch { return undefined; }
}

/** The deputy setting of `run` at its levels (07_cex4). */
function deputyOf(run: string): ResolvedDeputySetting {
    const queue = liveQueue();
    const quest = liveWorkTypePorts().windowQuest();
    return resolveDeputySetting({
        run: queue && run !== DEFAULT_RUN && queue.hasOwnRunSettings(run) ? queue.runQueueSettings(run).deputy : undefined,
        quest: quest ? readQuestDeputy(quest) : undefined,
        workspace: loadSendToChatConfig()?.deputy,
    });
}

function liveQueue(): import('../managers/promptQueueManager').PromptQueueManager | undefined {
    try {
        // eslint-disable-next-line @typescript-eslint/no-require-imports -- loaded lazily: the queue imports the handlers' neighbours
        return (require('../managers/promptQueueManager') as typeof import('../managers/promptQueueManager')).PromptQueueManager.instance;
    } catch { return undefined; }
}

const DEPUTY_INHERIT = '__inherit__';

/**
 * The deputy picker (07_cex4): the level (the run, the quest; the workspace's is in the Configuration editor), then
 * who — wait for me, the judge, the coordinator, the quest keeper — and after how many minutes. Answers whether
 * something changed. It is the user's: agents read it, never set it.
 */
export async function pickDeputy(runInput: string): Promise<boolean> {
    const run = normalizeRun(runInput);
    const quest = liveWorkTypePorts().windowQuest();
    const queue = liveQueue();
    if (!quest || !queue) { return false; }
    const runValue = run !== DEFAULT_RUN && queue.hasOwnRunSettings(run) ? queue.runQueueSettings(run).deputy : undefined;
    const questValue = readQuestDeputy(quest);
    const level = await vscode.window.showQuickPick([
        ...(run === DEFAULT_RUN ? [] : [{ label: `$(list-ordered) Run ${run}`, description: runValue ? deputySettingText({ who: runValue.who, afterMinutes: runValue.afterMinutes ?? 0 }) : '(inherits)', level: 'run' as const }]),
        { label: `$(folder) Quest ${quest}`, description: questValue ? deputySettingText({ who: questValue.who, afterMinutes: questValue.afterMinutes ?? 0 }) : '(inherits the workspace\'s)', level: 'quest' as const },
    ], { title: 'Deputy — who answers the asks of queued processes when you do not: where to set it', placeHolder: 'The run wins over the quest, the quest over the workspace (Configuration editor › Deputy)' });
    if (!level) { return false; }
    const current = level.level === 'run' ? runValue : questValue;
    const who = await vscode.window.showQuickPick([
        { label: 'Wait for me', description: 'an ask you forget stays open (the default)', value: 'user' as const },
        { label: 'The judge', description: 'quality_assurance, in the quest keeper\'s lane', value: 'judge' as const },
        { label: 'The coordinator', description: 'the release master in a release lane, else the quest master', value: 'coordinator' as const },
        { label: 'The quest keeper', description: 'the quest-keeper run', value: 'questKeeper' as const },
        ...(current ? [{ label: '$(arrow-up) inherit', description: level.level === 'run' ? 'the quest\'s value' : 'the workspace\'s value', value: DEPUTY_INHERIT }] : []),
    ], { title: `Deputy of the ${level.level === 'run' ? `run ${run}` : `quest ${quest}`}` });
    if (!who) { return false; }
    let value: DeputySettingValue | undefined;
    if (who.value === DEPUTY_INHERIT) { value = undefined; } else if (who.value === 'user') { value = { who: 'user' }; } else {
        const after = await vscode.window.showQuickPick(PROCESS_USER_FIRST_MINUTES.map((m) => ({ label: m ? `${m} min` : 'at once', value: m })), { title: 'You have first: how many minutes before the deputy answers' });
        if (!after) { return false; }
        value = { who: who.value as DeputySettingValue['who'], afterMinutes: after.value };
    }
    if (level.level === 'run') { queue.setRunQueueSettings(run, { deputy: value }); } else { writeQuestDeputy(value, quest); }
    return true;
}

/** The lines of `runs`, by run. */
export function workTypeLinesFor(runs: readonly string[]): Record<string, WorkTypeLineView> {
    const out: Record<string, WorkTypeLineView> = {};
    for (const run of runs) {
        const line = workTypeLineFor(run);
        if (line) { out[normalizeRun(run)] = line; }
    }
    return out;
}

const isCategory = (c: unknown): c is WorkTypeCategory => c === 'todo' || c === 'queuedPrompt' || c === 'chatPrompt';

/** A line's picker: the level, then the value; written as the user's choice. Answers whether something changed. */
export async function pickWorkType(runInput: string, category: WorkTypeCategory): Promise<boolean> {
    const ports = liveWorkTypePorts();
    const quest = ports.windowQuest();
    if (!quest) { return false; }
    const run = normalizeRun(runInput);
    const mode = ports.questMode(quest);
    const ctx = { processes: ports.processes(), ...(mode ? { questMode: mode } : {}), laneProcesses: ports.laneProcesses(run) };
    const locked = workTypeLock(run, ctx);
    const runValue = ports.runWorkType(run)?.[category];
    const questValue = ports.questWorkType(quest)?.[category];
    const level = await vscode.window.showQuickPick([
        ...(locked || run === DEFAULT_RUN ? [] : [{ label: `$(list-ordered) Run ${run}`, description: runValue ?? '(inherits)', level: 'run' as const }]),
        { label: `$(folder) Quest ${quest}`, description: questValue ?? '(default: none)', level: 'quest' as const },
    ], { title: `Work type — ${category}: where to set it`, placeHolder: locked ? `Run ${run} is locked (${locked}): only the quest level can be set` : 'The run wins over the quest' });
    if (!level) { return false; }
    const current = level.level === 'run' ? runValue : questValue;
    const fitting = fittingWorkTypes(category, level.level === 'run' ? run : undefined, ctx);
    const picked = await vscode.window.showQuickPick([
        ...fitting.map((p) => ({ label: p, description: p === current ? 'now' : undefined, value: p })),
        { label: WORK_TYPE_NONE, description: current === WORK_TYPE_NONE ? 'now' : 'run as they are', value: WORK_TYPE_NONE },
        ...(current !== undefined ? [{ label: '$(arrow-up) inherit', description: level.level === 'run' ? 'the quest\'s value' : 'the default (none)', value: INHERIT }] : []),
    ], { title: `Work type — ${category} of the ${level.level === 'run' ? `run ${run}` : `quest ${quest}`}` });
    if (!picked) { return false; }
    if (picked.value === INHERIT) {
        const levelValue = { ...((level.level === 'run' ? ports.runWorkType(run) : ports.questWorkType(quest)) ?? {}) };
        delete levelValue[category];
        const next = Object.keys(levelValue).length ? levelValue : undefined;
        if (level.level === 'run') { ports.setRunWorkType(run, next); } else { ports.setQuestWorkType(quest, next); }
        return true;
    }
    const result = await setWorkType(ports, { level: level.level, category, value: picked.value, ...(level.level === 'run' ? { run } : {}) }, 'user');
    if (result.ok !== true) {
        void vscode.window.showWarningMessage(`Work type not set: ${String(result.error ?? 'refused')}`);
        return false;
    }
    return true;
}

/** A webview's `pickWorkType` message ({run, category}); true when it was one. */
export async function handleWorkTypeMessage(msg: { type?: string; run?: unknown; category?: unknown }, after?: () => void): Promise<boolean> {
    if (msg.type !== 'pickWorkType') { return false; }
    if (typeof msg.run === 'string' && msg.category === 'deputy') {
        if (await pickDeputy(msg.run)) { after?.(); }
        return true;
    }
    if (typeof msg.run === 'string' && isCategory(msg.category) && await pickWorkType(msg.run, msg.category)) { after?.(); }
    return true;
}

/**
 * The pin picker of an item that has not started (the queue editor's work type chip): no pin (the work type is looked
 * up when it starts), `none`, or a process that fits its category in its run. Answers the pin, '' for no pin,
 * undefined when dismissed.
 */
export async function pickItemWorkTypePin(item: WorkTypeItem & { id: string }): Promise<string | undefined> {
    const ports = liveWorkTypePorts();
    const quest = ports.windowQuest();
    const run = normalizeRun(item.run);
    const mode = quest ? ports.questMode(quest) : undefined;
    const category = itemWorkTypeCategory(item);
    const fitting = fittingWorkTypes(category, run, { processes: ports.processes(), ...(mode ? { questMode: mode } : {}), laneProcesses: ports.laneProcesses(run) });
    const picked = await vscode.window.showQuickPick([
        { label: '$(arrow-up) No pin', description: item.workType ? '' : 'now', detail: 'The work type is looked up when the item starts', value: '' },
        { label: WORK_TYPE_NONE, description: item.workType === WORK_TYPE_NONE ? 'now' : 'runs as it is', value: WORK_TYPE_NONE },
        ...fitting.map((p) => ({ label: p, description: p === item.workType ? 'now' : undefined, value: p })),
    ], { title: `Work type of item ${item.id} (${category})`, placeHolder: 'Pin a process, none, or leave it to the run and the quest' });
    return picked?.value;
}
