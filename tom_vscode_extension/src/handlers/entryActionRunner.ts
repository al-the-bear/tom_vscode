/* eslint-disable @typescript-eslint/no-require-imports -- the live ports load the window's modules on use */
/**
 * What a click on an entry action of the Q&A editor does (qaactions1; the actions: utils/entryActions.ts) — on every
 * tab alike, an agent's actions and the editor's own. Every queuing action asks its target through the shared pickers,
 * the entry's own place preselected; a dismissed picker queues and records nothing.
 *
 * - `suggestTodo` — Add todo's pickers (handlers/todoAddFlow.ts): its id, then where it goes; filed as the entry's agent
 *   filed it (`filed_by`).
 * - `fileIntoGroup` — the same, into the group todo `group`, else the group todo picked.
 * - **Add and queue** (`andQueue`, rmcfollow8) of either: filed as above, then queued ({@link queueAddedTodo}) — a queued
 *   walk that reaches it (its id group's `<prefix>*` walk, a GROUP item over a group todo listing it) takes it and it is
 *   not queued again; otherwise it is queued as a TODO item where the user picks (as `queueTodo`).
 * - `queueTodo` — the todo panel's flow (questTodoPanel-handler.ts `queueTodoWithFlow`): quest, run, session; the todo's
 *   quest preselected, the entry's run preselected when the entry is of that quest; the action's `position`, else the
 *   queue-place switch.
 * - `sendPrompt` — handlers/queueTargetPicker.ts `pickPromptTarget` with the place step: Send to default (the action's
 *   quest and run, else the entry's) or quest → run → session → place; queued with `queuePromptInQuest` (this window's
 *   queue, another quest's inbox).
 * - `sendToQuestMaster` — first the user's instruction in a text area (a multi-line text, optional: what the quest master
 *   is to do; written above the prompt, utils/entryActions.ts `withUserInstruction`; {@link askQuestMasterInstruction}:
 *   the page's own text area at the desk, the remote page's on a phone, never skipped), then the same with the quest's
 *   `quest-master` run as the default.
 * - `answer` — nothing here: the caller records it (Needs attention) or answers the ask with its label.
 * - `run` / `copy` — a terminal of this window / the clipboard.
 */

import * as os from 'os';

import { QUEST_MASTER_RUN, withUserInstruction, type EntryAction, type EntryActionContext } from '../utils/entryActions';
import { walkName, type RunningGroupTarget } from '../utils/runningGroupTargets';

export type { EntryActionContext } from '../utils/entryActions';
import type { PickPromptTargetOptions, PromptTarget, RunSessionChoice } from './queueTargetPicker';
import type { AddTodoResult, AddTodoSource, PlacementPreset } from './todoAddFlow';
import type { PageHost, PageTextRequest, PickerPort } from '../utils/pageHost';
import type { RemoteActionRuns } from './remoteActionRun';

/** What the actions do in the window: the terminal, the clipboard, the pickers and queues, Add todo; who clicked. */
export interface EntryActionPorts {
    runInTerminal(action: EntryAction): void;
    copy(text: string): Promise<void>;
    /**
     * Ask where a prompt goes (sendwhere1): Send to default — `quest` and `run` — or the quest, run, session (and with
     * `opts.askPosition` the place) picked; the choice's `quest` unset: the default. Undefined when the user cancels.
     */
    where(quest: string, run: string, title: string, opts?: PickPromptTargetOptions): Promise<PromptTarget | undefined>;
    queuePrompt(quest: string, choice: RunSessionChoice, text: string): Promise<{ ok: true; where: string } | { ok: false; error: string }>;
    /**
     * Queue todo `id` of `quest` where the user picks (attnqueue1): its quest preselected, `run` preselected in it, at
     * `position` (unset: the queue-place switch). `cancelled` when the user dismissed a picker.
     */
    queueTodo(quest: string, id: string, run?: string, position?: EntryAction['position']): Promise<{ ok: true; where: string } | { ok: false; error: string } | { cancelled: true }>;
    /** Add a todo with Add todo's pickers (`preset`: into a group todo). Unset: the action is not available here. */
    addTodo?(source: AddTodoSource, preset?: PlacementPreset): Promise<AddTodoResult>;
    /** The queued walk of `quest` that reaches todo `id` by itself (Add and queue); undefined: none. */
    walkTaking?(quest: string, id: string): RunningGroupTarget | undefined;
    /** The pickers the actions ask through (the user's instruction, Create todo's form): a page host's, else VS Code's. */
    picker?(): PickerPort;
    /**
     * The user's instruction for the quest master asked in the page itself, in a text area (qmtextarea1): the desk
     * page's {@link PageHost.askText}. Unset: the picker's multi-line input (a remote page's text area).
     */
    askInstruction?(request: PageTextRequest): Promise<string | undefined>;
    /** Who clicked: the window, the host and, on a remote page, the device. */
    who(): { window: string; host: string; device?: string };
    /** The window's quest (an action and its entry naming none). */
    windowQuest(): string | undefined;
    /** Why `action` is not run here (`about`: the item a run is for); undefined runs it. */
    refuse?(action: EntryAction, about?: EntryRunAbout): string | undefined;
    /**
     * A remote page's run (part-qa): confirmed through the page host (the command, its folder and shell), then run in
     * the master window with its output posted to the page. Unset: `runInTerminal`, as at the desk.
     */
    runConfirmed?(action: EntryAction, about: EntryRunAbout): Promise<EntryActionOutcome>;
}

/** The item a remote run is for: its id (the page shows the run under it), title and source, for the confirmation. */
export interface EntryRunAbout {
    id: string;
    title: string;
    source?: { host?: string; quest?: string; script?: string };
}

/** The answer an action only the desk runs gets on a remote page (the bridge's ONLY_AT_DESK). */
export const ENTRY_ACTION_ONLY_AT_DESK = 'only at the desk';

/** What a click did. `answered`: an answering choice — the caller records it or answers the ask. */
export type EntryActionOutcome =
    | { ok: true; message: string; answered?: true; todoId?: string }
    | { ok: false; message: string; cancelled?: true };

const cancelled = (what: string): EntryActionOutcome => ({ ok: false, cancelled: true, message: `${what}: no target picked.` });

/** The question of {@link askQuestMasterInstruction}: a text area, optional, empty at first. */
export function questMasterInstructionRequest(quest: string): PageTextRequest {
    return {
        title: `Send to the quest master of ${quest}: your instruction`,
        prompt: 'What the quest master is to do with it (optional). It goes into the prompt above the entry; empty: the entry alone.',
        placeholder: 'e.g. file a todo for this and queue it after the current group',
        value: '',
        multiline: true,
        ignoreFocusOut: true,
    };
}

/** The refusal when no page can ask the instruction: nothing is sent without asking (qmtextarea1). */
export const NO_INSTRUCTION_ASK = 'Not sent: nothing here can ask for your instruction to the quest master (open the Q&A editor and send it from there).';

/**
 * Ask the user's instruction for the quest master of `quest` (rmcfollow8, qmtextarea1) — the one helper every Send to
 * quest master asks through: in the page's own text area ({@link EntryActionPorts.askInstruction}), else the picker's
 * multi-line input (a remote page's text area). Undefined when cancelled; '' when left empty (the prompt as it is);
 * `null` when nothing can ask (the caller sends nothing: no path skips the question).
 */
export async function askQuestMasterInstruction(ports: EntryActionPorts, quest: string): Promise<string | undefined | null> {
    const request = questMasterInstructionRequest(quest);
    if (ports.askInstruction) { return ports.askInstruction(request); }
    const picker = ports.picker?.();
    if (!picker) { return null; }
    return picker.input(request);
}

/**
 * Queue todo `todoId` of `quest` just filed (Add and queue, rmcfollow8): a queued walk that reaches it takes it (not
 * queued again: *joined the walk of …*); else it is queued as a TODO item where the user picks — quest, run, session,
 * the queue-place switch — the run `run` preselected (*queued in …*). A dismissed picker leaves it filed, not queued.
 */
export async function queueAddedTodo(quest: string, todoId: string, run: string | undefined, ports: EntryActionPorts): Promise<{ ok: boolean; message: string; cancelled?: true }> {
    const walk = ports.walkTaking?.(quest, todoId);
    if (walk) { return { ok: true, message: `It joined ${walkName(walk)}: not queued again.` }; }
    const r = await ports.queueTodo(quest, todoId, run);
    if ('cancelled' in r) { return { ok: false, cancelled: true, message: 'It was not queued (no target picked).' }; }
    if (!r.ok) { return { ok: false, message: `It was not queued: ${r.error}` }; }
    return { ok: true, message: `Queued in ${r.where}.` };
}

/** Run `action` clicked on an entry of `ctx`; answers what happened, for a message. `andQueue`: Add and queue. */
export async function performEntryAction(action: EntryAction, ctx: EntryActionContext, ports: EntryActionPorts, about?: EntryRunAbout, opts: { andQueue?: boolean } = {}): Promise<EntryActionOutcome> {
    const questOf = (): string => action.quest ?? ctx.quest ?? ports.windowQuest() ?? '';
    const refused = ports.refuse?.(action, about);
    if (refused) { return { ok: false, message: refused }; }
    switch (action.kind) {
        case 'run':
            if (ports.runConfirmed && about) { return ports.runConfirmed(action, about); }
            ports.runInTerminal(action);
            return { ok: true, message: `Running in a terminal: ${action.command}` };
        case 'copy':
            await ports.copy(action.command ?? '');
            return { ok: true, message: `Copied: ${action.command}` };
        case 'queueTodo': {
            const [quest, todo] = (action.todo ?? '').split('/');
            // The entry's run is preselected when the entry comes from the todo's quest.
            const run = action.run ?? (ctx.quest === quest ? ctx.run : undefined);
            const r = await ports.queueTodo(quest, todo, run, action.position);
            if ('cancelled' in r) { return cancelled('Not queued'); }
            if (!r.ok) { return { ok: false, message: `The todo ${action.todo} was not queued: ${r.error}` }; }
            return { ok: true, message: `Todo ${action.todo} queued: ${r.where}.` };
        }
        case 'sendPrompt':
        case 'sendToQuestMaster': {
            const quest = questOf();
            const master = action.kind === 'sendToQuestMaster';
            if (master && !quest) { return { ok: false, message: 'No quest to send it to: the action and its entry name none.' }; }
            const run = master ? QUEST_MASTER_RUN : action.run ?? ctx.run ?? 'default';
            const title = master ? `Send to the quest master of ${quest}` : `Send prompt: ${action.label}`;
            // The quest master gets the user's instruction above the entry (rmcfollow8).
            const instruction = master ? await askQuestMasterInstruction(ports, quest) : '';
            if (instruction === null) { return { ok: false, message: NO_INSTRUCTION_ASK }; }
            if (instruction === undefined) { return { ok: false, cancelled: true, message: 'Not sent.' }; }
            const choice = await ports.where(quest, run, title, { askPosition: true, ...(action.position ? { position: action.position } : {}) });
            if (!choice) { return cancelled('Not sent'); }
            const r = await ports.queuePrompt(choice.quest ?? quest, choice, withUserInstruction(action.prompt ?? '', instruction));
            if (!r.ok) { return { ok: false, message: `The prompt was not queued: ${r.error}` }; }
            return { ok: true, message: `Prompt queued: ${r.where}.` };
        }
        case 'suggestTodo':
        case 'fileIntoGroup': {
            if (!ports.addTodo) { return { ok: false, message: 'Todos are not added from here.' }; }
            const quest = questOf();
            if (!quest || quest === 'default') { return { ok: false, message: 'No quest to add the todo to: the action and its entry name none.' }; }
            const r = await ports.addTodo(
                { quest, todo: action.record ?? {}, ...(action.file ? { file: action.file } : {}), ...(ctx.filedBy ? { filedBy: ctx.filedBy } : {}) },
                action.kind === 'fileIntoGroup' ? { groupTodo: true, ...(action.group ? { group: action.group } : {}) } : undefined,
            );
            return addedOutcome(r, ctx, ports, opts.andQueue === true);
        }
        default:
            return { ok: true, answered: true, message: `Answered: ${action.label}.` };
    }
}

/**
 * What an Add todo did, as the outcome of its click; with `andQueue` the todo filed is queued too ({@link queueAddedTodo},
 * the entry's run preselected) and the message says where.
 */
export async function addedOutcome(r: AddTodoResult, ctx: EntryActionContext, ports: EntryActionPorts, andQueue: boolean): Promise<EntryActionOutcome> {
    if (!r.ok) {
        if (r.cancelled) { return { ok: false, cancelled: true, message: 'Not added.' }; }
        return { ok: false, message: `The todo was not added: ${r.error}` };
    }
    const added = `Todo ${r.todoId} added to quest ${r.quest} (${r.where}).${r.warning ? ` ${r.warning}` : ''}`;
    if (!andQueue) { return { ok: true, todoId: r.todoId, message: added }; }
    const queued = await queueAddedTodo(r.quest, r.todoId, ctx.quest === r.quest ? ctx.run : undefined, ports);
    return { ok: true, todoId: r.todoId, message: `${added} ${queued.message}` };
}

/**
 * The live ports: VS Code's terminal and clipboard, the shared pickers, this window's queue or another quest's inbox.
 * `port`: the pickers of a page host, VS Code's when unset.
 */
export function liveEntryActionPorts(windowId: () => string, port?: PickerPort): EntryActionPorts {
    const vscode = require('vscode') as typeof import('vscode');
    return {
        runInTerminal: (action) => {
            const terminal = vscode.window.createTerminal({
                name: `Action: ${action.label}`,
                ...(action.cwd ? { cwd: action.cwd } : {}),
                ...(action.shell ? { shellPath: action.shell } : {}),
            });
            terminal.show();
            terminal.sendText(action.command ?? '');
        },
        copy: async (text) => { await vscode.env.clipboard.writeText(text); },
        where: (quest, run, title, opts) => {
            const { pickPromptTarget } = require('./queueTargetPicker') as typeof import('./queueTargetPicker');
            return pickPromptTarget({ quest, run }, title, { ...(opts ?? {}), ...(port ? { port } : {}) });
        },
        queuePrompt: (quest, choice, text) => {
            const { queuePromptInQuest } = require('./queueTargetPicker') as typeof import('./queueTargetPicker');
            return queuePromptInQuest(quest, choice, text, port);
        },
        queueTodo: async (quest, id, run, position) => {
            const panel = require('./questTodoPanel-handler') as typeof import('./questTodoPanel-handler');
            const r = await panel.queueTodoWithFlow(quest, id, run, position, port);
            if ('cancelled' in r) { return { cancelled: true }; }
            if ('error' in r) { return { ok: false, error: r.error }; }
            return { ok: true, where: `${panel.todoQueueOutcomeWhere(r.queued)}${r.held ? ` (held in error: ${r.held})` : ''}` };
        },
        addTodo: (source, preset) => {
            const { addTodoWithPickers } = require('./todoAddFlow') as typeof import('./todoAddFlow');
            return addTodoWithPickers(source, preset, port);
        },
        walkTaking: (quest, id) => {
            const panel = require('./questTodoPanel-handler') as typeof import('./questTodoPanel-handler');
            const todos = require('../managers/questTodoManager') as typeof import('../managers/questTodoManager');
            const { walkTakingTodo } = require('../utils/runningGroupTargets') as typeof import('../utils/runningGroupTargets');
            return walkTakingTodo(quest, id, panel.queueItemsOfQuest(quest), todos.readAllTodos(quest));
        },
        picker: () => port ?? (require('./webviewPageHost') as typeof import('./webviewPageHost')).VSCODE_PICKER_PORT,
        who: () => ({ window: windowId(), host: os.hostname() }),
        windowQuest: () => {
            const paths = require('../utils/workspacePaths') as typeof import('../utils/workspacePaths');
            const q = paths.WsPaths.getWorkspaceQuestId();
            return q && q !== 'default' ? q : undefined;
        },
    };
}

/** What the remote ports need beside the page host: the master window, its remote runs, the defaults a run shows. */
export interface RemoteEntryActionOrigin {
    windowId(): string;
    /** The master window's remote runs (handlers/remoteActionRun.ts). */
    runs?(): Pick<RemoteActionRuns, 'start'>;
    /** The folder a run without `cwd` runs in: the master's workspace folder. */
    defaultFolder?(): string | undefined;
    /** The shell a run without `shell` runs in, for the confirmation: the default shell. */
    defaultShell?(): string | undefined;
    /** This machine's name, for the confirmation. */
    hostName?(): string;
}

/** The confirmation of a remote run (part-qa, Decisions BP-6): the exact command, its folder and its shell. */
export function remoteRunConfirmation(action: EntryAction, about: EntryRunAbout, folder: string, shell: string, hostName: string): { title: string; text: string; confirmLabel: string } {
    const s = about.source ?? {};
    const from = [s.host ? `host ${s.host}` : '', s.quest ? `quest ${s.quest}` : '', s.script ? `script ${s.script}` : ''].filter(Boolean).join(', ');
    return {
        title: `Run this command on ${hostName}?`,
        text: [
            `Command: ${action.command ?? ''}`,
            `Folder: ${folder}`,
            `Shell: ${shell}`,
            `Item: ${about.title}${from ? ` (from ${from})` : ''}`,
            'It runs in a terminal of the master window; a command that reads input cannot be answered from the phone (Stop ends it).',
        ].join('\n'),
        confirmLabel: 'Run',
    };
}

/**
 * The ports of a remote page (part-qa): the pickers on the page host; `copy` never reaches the master (the page copied
 * it within the tap); a `run` action for a Needs attention item confirmed through the page host and run in the master
 * window with its output posted to the page as `attentionRun` (other runs: "only at the desk"); `who` names the device.
 */
export function remoteEntryActionPorts(host: PageHost, origin: RemoteEntryActionOrigin): EntryActionPorts {
    const live = liveEntryActionPorts(() => origin.windowId(), host);
    const device = host.origin.kind === 'remote' ? host.origin.deviceName : undefined;
    const runs = (): Pick<RemoteActionRuns, 'start'> => origin.runs?.() ?? (require('./remoteActionRun') as typeof import('./remoteActionRun')).remoteActionRuns();
    const vscodeOf = (): typeof import('vscode') => require('vscode') as typeof import('vscode');
    const folderOf = (): string | undefined => (origin.defaultFolder ? origin.defaultFolder() : vscodeOf().workspace.workspaceFolders?.[0]?.uri.fsPath);
    const shellOf = (): string | undefined => (origin.defaultShell ? origin.defaultShell() : vscodeOf().env.shell || undefined);
    return {
        ...live,
        copy: async () => { /* the page copied it within the tap */ },
        refuse: (action, about) => (action.kind === 'run' && !about ? ENTRY_ACTION_ONLY_AT_DESK : undefined),
        runConfirmed: async (action, about) => {
            const folder = action.cwd ?? folderOf();
            if (!folder) { return { ok: false, message: 'Not run: the action names no folder and the master window has none.' }; }
            const confirmed = await host.confirm(remoteRunConfirmation(action, about, folder, action.shell ?? shellOf() ?? 'the default shell', origin.hostName?.() ?? os.hostname()));
            if (!confirmed) { return { ok: false, cancelled: true, message: 'Not run.' }; }
            const started = await runs().start({ id: about.id, label: action.label, command: action.command ?? '', cwd: folder, ...(action.shell ? { shell: action.shell } : {}) }, host);
            if (!started.ok) { return { ok: false, message: started.error }; }
            return {
                ok: true,
                message: started.mode === 'terminal'
                    ? `Running in a terminal of the master window: ${action.command}`
                    : `Running as a background process (the shell has no shell integration): ${action.command} — its whole output is in the output channel "Tom AI Remote Runs".`,
            };
        },
        who: () => ({ ...live.who(), ...(device ? { device } : {}) }),
    };
}

let testPorts: EntryActionPorts | undefined;

/** Replace what the actions do (tests); undefined restores the live ports. */
export function setEntryActionPorts(ports: EntryActionPorts | undefined): void {
    testPorts = ports;
}

/**
 * The ports in use: a test's, else a remote page's (`host` of a remote page), else the live ones of the desk — with the
 * desk page's own text area for the quest master's instruction when its host asks texts itself (qmtextarea1).
 */
export function entryActionPorts(windowId: () => string, host?: PageHost): EntryActionPorts {
    if (testPorts) { return testPorts; }
    if (host?.origin.kind === 'remote') { return remoteEntryActionPorts(host, { windowId }); }
    const live = liveEntryActionPorts(windowId);
    const askText = host?.askText?.bind(host);
    return askText ? { ...live, askInstruction: askText } : live;
}
