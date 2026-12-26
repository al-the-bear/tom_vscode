/* eslint-disable @typescript-eslint/no-require-imports -- the live ports load the window's modules on use */
/**
 * What a click on an entry action of the Q&A editor does (qaactions1; the actions: utils/entryActions.ts) — on every
 * tab alike, an agent's actions and the editor's own. Every queuing action asks its target through the shared pickers,
 * the entry's own place preselected; a dismissed picker queues and records nothing.
 *
 * - `suggestTodo` — Add todo's pickers (handlers/todoAddFlow.ts): its id, then where it goes; filed as the entry's agent
 *   filed it (`filed_by`).
 * - `fileIntoGroup` — the same, into the group todo `group`, else the group todo picked.
 * - `queueTodo` — the todo panel's flow (questTodoPanel-handler.ts `queueTodoWithFlow`): quest, run, session; the todo's
 *   quest preselected, the entry's run preselected when the entry is of that quest; the action's `position`, else the
 *   queue-place switch.
 * - `sendPrompt` — handlers/queueTargetPicker.ts `pickPromptTarget` with the place step: Send to default (the action's
 *   quest and run, else the entry's) or quest → run → session → place; queued with `queuePromptInQuest` (this window's
 *   queue, another quest's inbox).
 * - `sendToQuestMaster` — the same with the quest's `quest-master` run as the default.
 * - `answer` — nothing here: the caller records it (Needs attention) or answers the ask with its label.
 * - `run` / `copy` — a terminal of this window / the clipboard.
 */

import * as os from 'os';

import { QUEST_MASTER_RUN, type EntryAction, type EntryActionContext } from '../utils/entryActions';

export type { EntryActionContext } from '../utils/entryActions';
import type { PickPromptTargetOptions, PromptTarget, RunSessionChoice } from './queueTargetPicker';
import type { AddTodoResult, AddTodoSource, PlacementPreset } from './todoAddFlow';
import type { PickerPort } from '../utils/pageHost';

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
    who(): { window: string; host: string };
    /** The window's quest (an action and its entry naming none). */
    windowQuest(): string | undefined;
    /** Why `action` is not run here (a remote page: a terminal only the desk has); undefined runs it. */
    refuse?(action: EntryAction): string | undefined;
}

/** The page an action is clicked on, when it is not VS Code's own: its pickers, and whether it is a remote page. */
export interface EntryActionPage {
    port: PickerPort;
    remote: boolean;
}

/** The answer an action only the desk runs gets on a remote page (the bridge's ONLY_AT_DESK). */
export const ENTRY_ACTION_ONLY_AT_DESK = 'only at the desk';

/** What a click did. `answered`: an answering choice — the caller records it or answers the ask. */
export type EntryActionOutcome =
    | { ok: true; message: string; answered?: true; todoId?: string }
    | { ok: false; message: string; cancelled?: true };

const cancelled = (what: string): EntryActionOutcome => ({ ok: false, cancelled: true, message: `${what}: no target picked.` });

/** Run `action` clicked on an entry of `ctx`; answers what happened, for a message. */
export async function performEntryAction(action: EntryAction, ctx: EntryActionContext, ports: EntryActionPorts): Promise<EntryActionOutcome> {
    const questOf = (): string => action.quest ?? ctx.quest ?? ports.windowQuest() ?? '';
    const refused = ports.refuse?.(action);
    if (refused) { return { ok: false, message: refused }; }
    switch (action.kind) {
        case 'run':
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
            const choice = await ports.where(quest, run, title, { askPosition: true, ...(action.position ? { position: action.position } : {}) });
            if (!choice) { return cancelled('Not sent'); }
            const r = await ports.queuePrompt(choice.quest ?? quest, choice, action.prompt ?? '');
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
            if (r.ok) { return { ok: true, todoId: r.todoId, message: `Todo ${r.todoId} added to quest ${r.quest} (${r.where}).${r.warning ? ` ${r.warning}` : ''}` }; }
            if (r.cancelled) { return { ok: false, cancelled: true, message: 'Not added.' }; }
            return { ok: false, message: `The todo was not added: ${r.error}` };
        }
        default:
            return { ok: true, answered: true, message: `Answered: ${action.label}.` };
    }
}

/**
 * The live ports: VS Code's terminal and clipboard, the shared pickers, this window's queue or another quest's inbox.
 * `page`: the page host's pickers (a remote page's), VS Code's when unset; on a remote page a `run` action is refused
 * (a terminal of the desk) and `copy` copies nothing here (the page copied it within the tap).
 */
export function liveEntryActionPorts(windowId: () => string, page?: EntryActionPage): EntryActionPorts {
    const vscode = require('vscode') as typeof import('vscode');
    const port = page?.port;
    const remote = page?.remote === true;
    return {
        ...(remote ? { refuse: (action: EntryAction) => (action.kind === 'run' ? ENTRY_ACTION_ONLY_AT_DESK : undefined) } : {}),
        runInTerminal: (action) => {
            const terminal = vscode.window.createTerminal({
                name: `Action: ${action.label}`,
                ...(action.cwd ? { cwd: action.cwd } : {}),
                ...(action.shell ? { shellPath: action.shell } : {}),
            });
            terminal.show();
            terminal.sendText(action.command ?? '');
        },
        copy: async (text) => { if (!remote) { await vscode.env.clipboard.writeText(text); } },
        where: (quest, run, title, opts) => {
            const { pickPromptTarget } = require('./queueTargetPicker') as typeof import('./queueTargetPicker');
            return pickPromptTarget({ quest, run }, title, { ...(opts ?? {}), ...(port ? { port } : {}) });
        },
        queuePrompt: (quest, choice, text) => {
            const { queuePromptInQuest } = require('./queueTargetPicker') as typeof import('./queueTargetPicker');
            return queuePromptInQuest(quest, choice, text);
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
        who: () => ({ window: windowId(), host: os.hostname() }),
        windowQuest: () => {
            const paths = require('../utils/workspacePaths') as typeof import('../utils/workspacePaths');
            const q = paths.WsPaths.getWorkspaceQuestId();
            return q && q !== 'default' ? q : undefined;
        },
    };
}

let testPorts: EntryActionPorts | undefined;

/** Replace what the actions do (tests); undefined restores the live ports. */
export function setEntryActionPorts(ports: EntryActionPorts | undefined): void {
    testPorts = ports;
}

/** The ports in use: a test's (refusing as a remote page's would), else the live ones (with `page`'s pickers when given). */
export function entryActionPorts(windowId: () => string, page?: EntryActionPage): EntryActionPorts {
    if (testPorts) { return page?.remote ? { ...testPorts, refuse: (a) => (a.kind === 'run' ? ENTRY_ACTION_ONLY_AT_DESK : testPorts!.refuse?.(a)) } : testPorts; }
    return liveEntryActionPorts(windowId, page);
}
