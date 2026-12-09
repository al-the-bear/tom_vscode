/**
 * The window's process focus, live (release_cycles 02b_rcy3): the commands, the updates and the status bar.
 *
 * - `tomAi.openProcess {quest?, todoId, process?, owner?}` — *Open process* on a todo (todo panel, todo editor), a
 *   queue item or a release todo: pins the PROCESS view's focus to that todo process and shows the view.
 * - `tomAi.processFocus.unpin` — the pin button in the view's header: the focus follows the window's lane again.
 * - `tomAi.processFocus.menu` — the status bar item's click: focus the PROCESS view, select the product, select the
 *   release.
 * - **Updates**, debounced, no timer: the queue's changes decide the followed focus again (ProcessStateStore.refocus:
 *   the process whose item is sending or next); the store's changes (its todo files' watcher) and the selection's
 *   events redraw the status bar item (services/processStatusBar.ts).
 */

import * as vscode from 'vscode';

import { ProcessStateStore } from '../managers/processStateStore';
import { PromptQueueManager } from '../managers/promptQueueManager';
import { listTodoProcesses } from '../managers/todoProcessPositions';
import { PROCESS_VIEW_ID } from './processPanel-handler';
import { SELECT_PRODUCT_COMMAND, SELECT_RELEASE_COMMAND } from './windowSelection-handler';
import { windowSelection } from '../services/windowSelection';
import { PROCESS_FOCUS_MENU_COMMAND, ProcessStatusBar, type StatusFocus } from '../services/processStatusBar';
import { todoProcessLight } from '../services/todoProcessLights';
import type { LightQueueItem } from '../utils/processLight';

export const OPEN_PROCESS_COMMAND = 'tomAi.openProcess';
export const UNPIN_PROCESS_FOCUS_COMMAND = 'tomAi.processFocus.unpin';

/** How long changes are gathered before the focus and the status bar follow them. */
const DEBOUNCE_MS = 150;

/** What *Open process* names. */
export interface OpenProcessArgs {
    quest?: string;
    todoId: string;
    process?: string;
    owner?: string;
}

/** The focus as the status bar shows it; undefined when the window shows no todo process. */
export function statusFocus(store: ProcessStateStore | undefined): StatusFocus | undefined {
    const key = store?.currentTodoProcess;
    if (!store || !key) { return undefined; }
    const record = listTodoProcesses(key.quest).find((r) => r.todoId === key.todoId && r.process === key.process && (r.owner ?? '') === (key.owner ?? ''));
    if (!record) { return undefined; }
    const light = todoProcessLight(record);
    return { todoId: record.todoId, title: record.title, process: record.process, run: record.run, position: light.position, light: light.light, detail: light.detail, pinned: store.focusPinned };
}

/** Pin the focus to a todo process and show the PROCESS view; answers an error to show, or undefined. */
export async function openProcess(args: OpenProcessArgs): Promise<string | undefined> {
    const store = await ProcessStateStore.ready;
    if (!args?.todoId) { return 'Open process: no todo named.'; }
    if (args.quest && args.quest !== store.activeQuest) {
        return `Open process: ${args.quest}/${args.todoId} belongs to another quest; open it in a window of ${args.quest}.`;
    }
    const quest = store.activeQuest;
    const records = listTodoProcesses(quest).filter((r) => r.todoId === args.todoId && (!args.process || r.process === args.process) && (args.owner === undefined || (r.owner ?? '') === args.owner));
    // Several processes on the todo and none named: the open one first.
    const record = records.find((r) => r.levels[0]?.completed !== true) ?? records[0];
    if (!record) { return `Open process: the todo ${args.todoId} carries no process${args.process ? ` ${args.process}` : ''}.`; }
    const result = store.selectTodoProcess({ quest, todoId: record.todoId, process: record.process, ...(record.owner ? { owner: record.owner } : {}) });
    if (!result.ok) { return `Open process: ${result.error}`; }
    await vscode.commands.executeCommand(`${PROCESS_VIEW_ID}.focus`);
    return undefined;
}

/** Register the commands, the status bar item and the updates (activation, after the store and the queue). */
export function registerProcessFocus(context: vscode.ExtensionContext): void {
    const bar = new ProcessStatusBar();
    context.subscriptions.push(bar);
    ProcessStateStore.queueItems = () => {
        try { return PromptQueueManager.instance.items as unknown as readonly LightQueueItem[]; } catch { return []; }
    };

    const drawBar = (): void => {
        const selection = windowSelection()?.getSelection();
        bar.update(statusFocus(ProcessStateStore.instance), selection);
    };
    let pending: ReturnType<typeof setTimeout> | undefined;
    let refocus = false;
    /** Gather changes for a moment; then decide the focus again (on queue changes) and redraw the bar. */
    const schedule = (withRefocus: boolean): void => {
        refocus = refocus || withRefocus;
        if (pending) { return; }
        pending = setTimeout(() => {
            pending = undefined;
            const again = refocus;
            refocus = false;
            // A refocus that changes the focus fires the store, which redraws the bar through its own listener.
            if (again) { ProcessStateStore.instance?.refocus(); }
            drawBar();
        }, DEBOUNCE_MS);
    };
    context.subscriptions.push({ dispose: () => { if (pending) { clearTimeout(pending); } } });

    void ProcessStateStore.ready.then((store) => {
        context.subscriptions.push(store.onDidChange(() => schedule(false)));
        schedule(true);
    });
    void PromptQueueManager.whenReady().then((queue) => {
        context.subscriptions.push(queue.onDidChange(() => schedule(true)));
        schedule(true);
    });
    const selection = windowSelection();
    if (selection) { context.subscriptions.push(selection.onDidChangeSelection(() => schedule(false))); }

    context.subscriptions.push(
        vscode.commands.registerCommand(OPEN_PROCESS_COMMAND, async (args?: OpenProcessArgs) => {
            const error = await openProcess(args ?? { todoId: '' });
            if (error) { void vscode.window.showWarningMessage(error); }
        }),
        vscode.commands.registerCommand(UNPIN_PROCESS_FOCUS_COMMAND, () => {
            ProcessStateStore.instance?.unpinTodoProcess();
        }),
        vscode.commands.registerCommand(PROCESS_FOCUS_MENU_COMMAND, async () => {
            const items = [
                { label: '$(type-hierarchy) Focus the PROCESS view', run: () => vscode.commands.executeCommand(`${PROCESS_VIEW_ID}.focus`) },
                { label: '$(package) Select product…', run: () => vscode.commands.executeCommand(SELECT_PRODUCT_COMMAND) },
                { label: '$(tag) Select release…', run: () => vscode.commands.executeCommand(SELECT_RELEASE_COMMAND) },
            ];
            const picked = await vscode.window.showQuickPick(items, { title: 'Tom AI: process focus' });
            if (picked) { await picked.run(); }
        }),
    );
}
