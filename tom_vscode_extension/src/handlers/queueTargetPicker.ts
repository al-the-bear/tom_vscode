/* eslint-disable @typescript-eslint/no-require-imports -- the stores pull in the manager layer: loaded on use */
/**
 * Where a prompt is queued: the quest, run and session picks every queue and send-prompt button shares (vscimpb139,
 * needattn2, sendwhere1; the items: utils/todoQueueTarget.ts). The todo panels ask quest → run → session → position
 * with them. Every send-prompt button — the Q&A editor's Send prompt, Give me more details and suggested prompts, the
 * Needs-attention `sendPrompt` actions, the prompt buttons of an ask in the Q&A editor, USER NOTIFICATIONS and the
 * queue editor's ask panel — asks {@link pickPromptTarget}: **Send to default** (Enter: where the button always sent)
 * or the quest, then its runs with their state, then the run's free sessions, its default session (**Run default**)
 * and **New session…**. {@link queuePromptInQuest} queues the prompt there: this window's queue for its own quest,
 * the other quest's inbox (its window's queue, or waiting until one opens) otherwise.
 *
 * Every pick and text of the flow goes through a picker port (utils/pageHost.ts): VS Code's QuickPicks and input
 * boxes by default (handlers/webviewPageHost.ts `VSCODE_PICKER_PORT`), a page host's when `port` is given.
 */

import * as fs from 'fs';
import * as path from 'path';

import * as vscode from 'vscode';

import { inboxNote } from '../utils/qaRemoteView';
import { DEFAULT_RUN } from '../utils/processRuns';
import type { RunActivityEntry } from '../utils/runActivity';
import { runQueueSession, runSessionName } from '../utils/runSessions';
import {
    busySessionsOfEntries, positionPickItems, promptQuestPickItems, runPickItems, runSessionCandidates, sessionPickItems, type PromptTargetDefaults, type TodoPickItem,
    type TodoQueuePosition, type TodoRunChoice,
} from '../utils/todoQueueTarget';
import { WsPaths } from '../utils/workspacePaths';
import { isAnthropicSendInFlight } from './sendToChatState.js';
import type { PickerPort } from '../utils/pageHost';
import { VSCODE_PICKER_PORT } from './webviewPageHost';
import { offerStartPausedRun } from './pausedRunOffer';

/** How a pick of the flow is shown: a QuickPick with the active item preselected. A test may stand in. */
export type QueueTargetPick = <T>(items: TodoPickItem<T>[], title: string, placeholder: string) => Promise<T | undefined>;

/** A pick of the flow asked through `port` (VS Code's pickers, or a page host's): the value of the row chosen. */
export function queueTargetPickOf(port: PickerPort): QueueTargetPick {
    return async <T>(items: TodoPickItem<T>[], title: string, placeholder: string): Promise<T | undefined> => {
        const chosen = await port.pick<T>({ title, placeholder, items });
        return chosen?.value;
    };
}

const livePick: QueueTargetPick = queueTargetPickOf(VSCODE_PICKER_PORT);

let pick: QueueTargetPick = livePick;

/** The pick of a flow: through `port` when one is given (a page host), else the QuickPick (or a test's stand-in). */
function pickFor(port: PickerPort | undefined): QueueTargetPick {
    return port ? queueTargetPickOf(port) : pick;
}

/** Show one pick of the flow (the QuickPick, or a test's stand-in; `port`: a page host's pick). */
export function pickQueueTargetItem<T>(items: TodoPickItem<T>[], title: string, placeholder: string, port?: PickerPort): Promise<T | undefined> {
    return pickFor(port)(items, title, placeholder);
}

/** Test seam: how a pick of the flow is answered; undefined restores the QuickPick. */
export function setQueueTargetPickForTests(fn: QueueTargetPick | undefined): void {
    pick = fn ?? livePick;
}

/** A new session's name: letters, digits, "_" and "-", starting with a letter or digit. */
const SESSION_NAME = /^[A-Za-z0-9][A-Za-z0-9_-]*$/;

const SESSION_PROMPT = 'Its name: letters, digits, "_" and "-", starting with a letter or digit. It is made when the item is sent.';
const sessionNameCheck = (v: string): string | undefined => (SESSION_NAME.test(v.trim()) ? undefined : 'Letters, digits, "_" and "-", starting with a letter or digit.');

/** How the name of a new session is asked through `port` (a page host's): a text input that takes a valid session name. */
function askNewSessionWith(port: PickerPort, title: string): Promise<string | undefined> {
    return port.input({ title, prompt: SESSION_PROMPT, validate: sessionNameCheck });
}

/** VS Code's input box, as always. */
const liveAskNewSession = (title: string): Thenable<string | undefined> => vscode.window.showInputBox({ title, prompt: SESSION_PROMPT, validateInput: sessionNameCheck });
let askNewSession: (title: string) => Thenable<string | undefined> = liveAskNewSession;

/** Test seam: how the new session's name is asked; undefined restores the input box. */
export function setNewSessionAskForTests(fn: ((title: string) => Promise<string | undefined>) | undefined): void {
    askNewSession = fn ?? liveAskNewSession;
}

/** The window's quest; '' without one. */
function windowQuest(): string {
    const q = WsPaths.getWorkspaceQuestId();
    return q && q !== 'default' ? q : '';
}

/** The quests with an open window on this machine (a live heartbeat), `default` left out. */
export function openWindowQuests(): string[] {
    try {
        const ws = require('../services/windowState.js') as typeof import('../services/windowState');
        const hb = require('../utils/windowHeartbeat.js') as typeof import('../utils/windowHeartbeat');
        const now = Date.now();
        return ws.loadAllWindowStates().filter((s) => hb.isWindowAlive(s, now)).map((s) => s.activeQuest).filter((q) => !!q && q !== 'default');
    } catch {
        return [];
    }
}

/** The window's workspace quests (`_ai/workspaces/<workspace>.yaml`, else the recorded ones, else every quest). */
function workspaceQuestIds(): string[] {
    try {
        const live = require('../services/aiWorkspaceLive.js') as typeof import('../services/aiWorkspaceLive');
        const ws = live.windowWorkspaceQuests();
        if (ws) { return ws.quests; }
        return (require('../managers/questTodoManager.js') as typeof import('../managers/questTodoManager')).listQuestIds();
    } catch {
        return [];
    }
}

/** The window's runs and its own run; `default` alone without a process store. */
export function windowRuns(): { runs: string[]; windowRun: string } {
    try {
        const store = (require('../managers/processStateStore.js') as typeof import('../managers/processStateStore')).ProcessStateStore.instance;
        if (store) { return { runs: store.shownRuns().map((r) => r.run), windowRun: store.currentRun }; }
    } catch { /* no process store */ }
    return { runs: ['default'], windowRun: 'default' };
}

/** A quest's runs with their states, from its windows' run lists (vscimpb123); this window's from its process store too. */
export function runChoicesOf(quest: string): TodoRunChoice[] {
    const byRun = new Map<string, TodoRunChoice>();
    try {
        const ws = require('../services/windowState.js') as typeof import('../services/windowState');
        const hb = require('../utils/windowHeartbeat.js') as typeof import('../utils/windowHeartbeat');
        const now = Date.now();
        for (const state of ws.loadAllWindowStates()) {
            if (state.activeQuest !== quest || !hb.isWindowAlive(state, now)) { continue; }
            for (const r of ((state as unknown as { runs?: RunActivityEntry[] }).runs ?? [])) {
                if (!byRun.has(r.run)) { byRun.set(r.run, { run: r.run, state: r.state, detail: r.detail, pending: r.pending }); }
            }
        }
    } catch { /* no window states */ }
    if (quest === windowQuest()) {
        const { runs, windowRun } = windowRuns();
        for (const run of runs) { if (!byRun.has(run)) { byRun.set(run, { run }); } }
        const current = byRun.get(windowRun);
        if (current) { current.current = true; }
    }
    if (!byRun.has(DEFAULT_RUN)) { byRun.set(DEFAULT_RUN, { run: DEFAULT_RUN }); }
    return [...byRun.values()];
}

/** The quest's session names (its sessions folder). */
export function sessionNamesOf(quest: string): string[] {
    try {
        const memory = require('../services/memory-service.js') as typeof import('../services/memory-service');
        const { listSessions } = require('../services/agentSdkSessionStore.js') as typeof import('../services/agentSdkSessionStore');
        return listSessions(memory.TwoTierMemoryService.instance.agentSdkSessionsFolder(quest)).map((r) => r.name);
    } catch {
        return [];
    }
}

/** A quest name as a literal inside a regular expression. */
function regexLiteral(text: string): string {
    return text.split('').map((c) => ('.*+?^${}()|[]\\'.includes(c) ? `\\${c}` : c)).join('');
}

/**
 * Whether a session of `quest` is busy: in this window's quest, a queue item or a chat send runs in it
 * (vscimpb135's per-session slot); in another quest, its queue entries on disk say an item sends in it.
 */
export function busySessionTest(quest: string): (session: string) => boolean {
    if (quest === windowQuest()) {
        let holder: ((s: string) => boolean) = () => false;
        try {
            const qm = (require('../managers/promptQueueManager.js') as typeof import('../managers/promptQueueManager')).PromptQueueManager.instance;
            if (typeof qm.sessionHolder === 'function') { holder = (s) => !!qm.sessionHolder(s); }
        } catch { /* no queue */ }
        return (s) => isAnthropicSendInFlight(s) || holder(s);
    }
    const entries: Array<{ status?: string; session?: string; run?: string }> = [];
    try {
        const store = require('../storage/queueFileStorage.js') as typeof import('../storage/queueFileStorage');
        const folder = store.getQueueFolder();
        if (folder && fs.existsSync(folder)) {
            const pattern = new RegExp(`_${regexLiteral(quest)}\\.[a-z]+\\.entry\\.queue\\.yaml$`);
            for (const f of fs.readdirSync(folder)) {
                if (!pattern.test(f)) { continue; }
                const entry = store.readEntry(path.join(folder, f));
                const meta = entry?.doc.meta as unknown as Record<string, unknown> | undefined;
                if (!entry || (meta?.quest && meta.quest !== quest)) { continue; }
                const main = (entry.doc['prompt-queue'] as unknown as Array<Record<string, unknown>>).find((p) => p.type === 'main') ?? {};
                entries.push({ status: String(meta?.status ?? ''), session: typeof main.session === 'string' ? main.session : undefined, run: typeof main.run === 'string' ? main.run : undefined });
            }
        }
    } catch { /* no queue folder */ }
    const busy = busySessionsOfEntries(entries);
    return (s) => busy.has(s);
}

/** This window's run's default session (its queue settings), for the session pick's "Run default" label. */
export function runQueueDefaultSession(run: string): string | undefined {
    try {
        const queue = require('../managers/promptQueueManager.js') as typeof import('../managers/promptQueueManager');
        return runQueueSession(queue.PromptQueueManager.instance.runQueueSettings(run).defaultAgentSdkSession, run);
    } catch { return undefined; }
}

/** Where a prompt goes in a quest: its run, and its session — unset: the run's default session when it is sent. */
export interface RunSessionChoice {
    run: string;
    /** The session (its name in the run, `<name>@<run>` in a run other than `default`). */
    session?: string;
    /** The session is new: made with this name when the item is sent. */
    newSession?: boolean;
    /** Its place in the run's queue (qaactions1): the top, or next to send; unset: the end. */
    position?: 'top' | 'next';
}

export interface PickRunAndSessionOptions {
    /** The picks' title, e.g. "Send prompt". */
    title: string;
    /** The step labels shown before "run" and "session". Default `1/2`, `2/2`. */
    steps?: [string, string];
    /** The target as it was (the answer's run, the last target): its run preselected, and its session in that run. */
    preselect?: { run?: string; session?: string; newSession?: boolean };
    /** Ask through these pickers (a page host's); default VS Code's. */
    port?: PickerPort;
}

/**
 * Ask where a prompt goes in `quest`: its run (with its state; `preselect.run`, else the window's run, else
 * `default`), then a free session of that run, **Run default** or **New session…** (a name; made when the item is
 * sent). Undefined when the user cancels a step.
 */
export async function pickRunAndSession(quest: string, opts: PickRunAndSessionOptions): Promise<RunSessionChoice | undefined> {
    const [runStep, sessionStep] = opts.steps ?? ['1/2', '2/2'];
    const pick = pickFor(opts.port);
    const run = await pick(runPickItems(runChoicesOf(quest), opts.preselect?.run), `${opts.title} — ${runStep} run of ${quest}`, 'The process run whose queue gets it');
    if (!run) { return undefined; }
    const busy = busySessionTest(quest);
    const own = quest === windowQuest();
    const free = runSessionCandidates(sessionNamesOf(quest), run, own).filter((s) => !busy(s));
    const lastSession = opts.preselect && (opts.preselect.run ?? DEFAULT_RUN) === run ? opts.preselect : undefined;
    const s = await pick(sessionPickItems(free, run, lastSession, own ? runQueueDefaultSession(run) : undefined),
        `${opts.title} — ${sessionStep} session in run ${run}`, 'A free session: no item sends in it and no chat send runs in it');
    if (!s) { return undefined; }
    if (!('newSession' in s)) { return { run, ...(s.session ? { session: s.session } : {}) }; }
    const askTitle = `${opts.title}: a new session in run ${run}`;
    const name = await (opts.port ? askNewSessionWith(opts.port, askTitle) : askNewSession(askTitle));
    if (!name || !name.trim()) { return undefined; }
    return { run, session: runSessionName(name.trim(), run), newSession: true };
}

/** A choice as the messages carry it (`promptTarget`, with its quest when one was picked): undefined when it is none. */
export function parseRunSessionChoice(raw: unknown): PromptTarget | undefined {
    if (!raw || typeof raw !== 'object') { return undefined; }
    const r = raw as Record<string, unknown>;
    if (typeof r.run !== 'string' || !r.run) { return undefined; }
    return {
        ...(typeof r.quest === 'string' && r.quest ? { quest: r.quest } : {}),
        run: r.run,
        ...(typeof r.session === 'string' && r.session ? { session: r.session } : {}),
        ...(r.newSession === true ? { newSession: true } : {}),
        ...(r.position === 'top' || r.position === 'next' ? { position: r.position } : {}),
    };
}

/** `run <run>, session <session>` (`run default session` when it has none), for a confirmation. */
export function runSessionText(c: RunSessionChoice): string {
    const place = c.position === 'top' ? ', at the top of the queue' : c.position === 'next' ? ', next to send' : '';
    return `run ${c.run}, ${c.session ? `session ${c.session}${c.newSession ? ' (new)' : ''}` : 'its default session'}${place}`;
}

/** Where a send-prompt button's prompt goes (sendwhere1): run and session, and the quest — unset: the button's own. */
export interface PromptTarget extends RunSessionChoice {
    quest?: string;
}

/** How {@link pickPromptTarget} asks (qaactions1). */
export interface PickPromptTargetOptions {
    /** Ask the queue place too, as the last step (the Q&A editor's entry actions). */
    askPosition?: boolean;
    /** The place preselected, and the place Send to default takes. Default `end`. */
    position?: TodoQueuePosition;
    /** Ask through these pickers (a page host's); default VS Code's. */
    port?: PickerPort;
}

/**
 * Ask where a send-prompt button's prompt goes (sendwhere1). 1/3 the quest: **Send to default** first and
 * preselected — Enter sends to `defaults` (quest, run, session) with no further step —, then the default quest, the
 * other quests with an open window, the workspace's quests without one (their inbox). 2/3 the run of the chosen quest (the
 * default's run preselected in the default quest, else the window's run or `default`), 3/3 its session (the default's
 * session, else **Run default** preselected) — {@link pickRunAndSession}. With `askPosition` (qaactions1) a fourth step
 * asks the queue place (end, top, next; `position` preselected); Send to default takes `position`. Undefined when the
 * user cancels a step: nothing is queued.
 */
export async function pickPromptTarget(defaults: PromptTargetDefaults, title: string, opts: PickPromptTargetOptions = {}): Promise<(PromptTarget & { quest: string }) | undefined> {
    const own = windowQuest();
    const d: PromptTargetDefaults = { ...defaults, quest: defaults.quest || own };
    const n = opts.askPosition ? 4 : 3;
    const pick = pickFor(opts.port);
    const place = (p: TodoQueuePosition | undefined): { position?: 'top' | 'next' } => (p === 'top' || p === 'next' ? { position: p } : {});
    const q = await pick(promptQuestPickItems(workspaceQuestIds(), openWindowQuests(), own, d), `${title} — 1/${n} quest`, 'Enter sends to the default; or pick the quest whose queue gets it');
    if (!q) { return undefined; }
    if ('useDefault' in q) {
        return { quest: d.quest, run: d.run || DEFAULT_RUN, ...(d.session ? { session: d.session } : {}), ...place(opts.position) };
    }
    if (!q.quest) { return undefined; }
    const preselect = q.quest === d.quest ? { run: d.run || DEFAULT_RUN, ...(d.session ? { session: d.session } : {}) } : undefined;
    const choice = await pickRunAndSession(q.quest, { title, steps: [`2/${n}`, `3/${n}`], ...(preselect ? { preselect } : {}), ...(opts.port ? { port: opts.port } : {}) });
    if (!choice) { return undefined; }
    if (!opts.askPosition) { return { quest: q.quest, ...choice }; }
    const position = await pick(positionPickItems(opts.position), `${title} — 4/4 place in run ${choice.run}`, 'Where in the run\'s queue it goes');
    if (!position) { return undefined; }
    return { quest: q.quest, ...choice, ...place(position) };
}

/**
 * How a prompt is queued in a quest; a test may stand in. `port`: the page the queuing came from (the phone), which
 * asks whether to start a paused run; VS Code's notification otherwise.
 */
export type PromptQueuer = (quest: string, choice: RunSessionChoice, text: string, port?: PickerPort) => Promise<{ ok: true; where: string; itemId?: string } | { ok: false; error: string }>;

/**
 * Queue `text` in run and session `choice` of quest `quest`: this window's queue for the window's own quest (its item
 * named), the other quest's inbox otherwise (tomAi_sendItemToQuest's delivery: its window's queue, or waiting there
 * until one opens; a new session is made there when it is sent). Answers where it went, or why not.
 */
const liveQueuePromptInQuest: PromptQueuer = async (quest, choice, text, port) => {
    const own = WsPaths.getWorkspaceQuestId();
    const { run } = choice;
    if (!quest || quest === own) {
        const queue = require('../managers/promptQueueManager.js') as typeof import('../managers/promptQueueManager');
        const manager = queue.PromptQueueManager.instance;
        const opts = { originalText: text, run, ...(choice.session ? { session: choice.session } : {}) };
        const item = choice.position === 'next' ? await manager.enqueueNext(opts) : choice.position === 'top' ? await manager.enqueueTop(opts) : await manager.enqueue(opts);
        // A paused run of this window: asked whether to start it (pausedrun1). Another quest's run is its window's.
        void offerStartPausedRun(run || 'default', item.id, port);
        return { ok: true, where: `queue item ${item.id} in ${runSessionText(choice)} of this window`, itemId: item.id };
    }
    const { sendItemToQuestImpl } = require('../tools/send-to-quest-tools.js') as typeof import('../tools/send-to-quest-tools');
    const { liveQuestSendAccess } = require('../tools/chat-enhancement-tools.js') as typeof import('../tools/chat-enhancement-tools');
    const answer = JSON.parse(await sendItemToQuestImpl(liveQuestSendAccess, {
        quest, text, run,
        ...(choice.position ? { position: choice.position } : {}),
        ...(choice.session && !choice.newSession ? { session: choice.session } : {}),
        ...(choice.session && choice.newSession ? { newSession: { name: choice.session } } : {}),
    } as never)) as { ok?: boolean; error?: string; targetRunning?: boolean };
    if (!answer.ok) { return { ok: false, error: answer.error ?? `quest ${quest} did not take it` }; }
    return { ok: true, where: `the inbox of quest ${quest}, ${runSessionText(choice)}${answer.targetRunning ? '' : ` — ${inboxNote(quest)}`}` };
};

let queuer: PromptQueuer = liveQueuePromptInQuest;

/** Queue `text` in run and session `choice` of quest `quest` (see liveQueuePromptInQuest). */
export function queuePromptInQuest(quest: string, choice: RunSessionChoice, text: string, port?: PickerPort): ReturnType<PromptQueuer> {
    return queuer(quest, choice, text, port);
}

/** Test seam: how a prompt is queued in a quest; undefined restores the live queueing. */
export function setPromptQueuerForTests(fn: PromptQueuer | undefined): void {
    queuer = fn ?? liveQueuePromptInQuest;
}
