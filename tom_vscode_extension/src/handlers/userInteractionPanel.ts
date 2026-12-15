/**
 * What waits for the user (services/userInteractions.ts: questions, tool
 * approvals, plan proposals, pickers, asks in the MD Browser) is answered in
 * the Q&A editor's Questions tab (handlers/qaPanel-handler.ts, peqa1): each
 * open ask is an entry there, with the card the user-input panel (*Tom AI —
 * Waiting for you*, vscimpb81, retired) showed for it. This module keeps that
 * panel's entry points, now opening the editor on the ask:
 *
 * - `@T: Show Pending Question` (`tomAi.showPendingQuestion`) and the
 *   status-bar entry while anything waits;
 * - `tomAi.showUserInteraction` (`{ itemId }`, `{ run }`, `{ focusId }`), run
 *   by a waiting queue item's indicator and USER NOTIFICATIONS;
 * - the editor opens on a new question, picker or plan proposal (an approval
 *   also shows in the @CHAT panel, which comes forward for it); an open editor
 *   only updates, so an ask of another run never takes the user away from the
 *   one they are answering.
 */

import * as vscode from 'vscode';
import { userInteractions, type OpenInteraction } from '../services/userInteractions';
import { queueItemsWaitingForUser } from '../services/userWaits';
import { closeQaPanel, qaPanelOpen, showAnswers } from './qaPanel-handler';

/** Whether the Q&A editor, where the asks are answered, is open (tests, diagnostics). */
export function userInteractionPanelOpen(): boolean {
    return qaPanelOpen();
}

/**
 * Show what waits for the user: the Q&A editor's Questions tab at interaction
 * `focusId` (default: the newest of run `run`, else the newest of all).
 */
export function showUserInteractions(opts: { run?: string; focusId?: string; preserveFocus?: boolean } = {}): void {
    const open = userInteractions.list().filter((i) => !i.proxyOf);
    const focus = opts.focusId ? userInteractions.get(opts.focusId) : undefined;
    const target = focus ?? open.filter((i) => !opts.run || i.run === opts.run).slice(-1)[0] ?? open.slice(-1)[0];
    showAnswers({ tab: 'questions', ...(target ? { askId: target.id } : {}), ...(opts.preserveFocus !== undefined ? { preserveFocus: opts.preserveFocus } : {}) });
}

/** The command that shows the newest open ask. */
export const SHOW_PENDING_QUESTION_COMMAND = 'tomAi.showPendingQuestion';
/** The command a waiting queue item's indicator runs: `{ itemId }`, `{ run }` or `{ focusId }`. */
export const SHOW_USER_INTERACTION_COMMAND = 'tomAi.showUserInteraction';

/**
 * Show what queue item `itemId` waits for: an ask in the MD Browser brings that
 * panel to the front, a waiting Needs-attention item opens the Q&A editor's
 * Questions tab (where it is a question, needattn4), anything else opens the
 * Q&A editor on it. Answers false
 * when the item waits for nothing.
 */
export function showInteractionOfItem(itemId: string): boolean {
    const open = userInteractions.forQueueItem(itemId);
    const first = open.find((i) => i.kind !== 'mdBrowser') ?? open[0];
    // A tomAi_needsAttention item it waits on (`mode: wait`): a question of the Q&A editor's Questions tab (needattn4).
    if (!first && (queueItemsWaitingForUser().get(itemId) ?? []).includes('attention')) {
        showAnswers({ tab: 'questions' });
        return true;
    }
    if (!first) {
        void vscode.window.showInformationMessage('This item does not wait for you any more.');
        return false;
    }
    if (first.kind === 'mdBrowser') {
        first.respond?.({ type: 'reveal', id: first.id });
        return true;
    }
    showUserInteractions({ run: first.run, focusId: first.id });
    return true;
}

/** Whether an interaction opening brings the editor forward by itself. */
function opensEditor(i: OpenInteraction): boolean {
    return i.kind === 'question' || i.kind === 'picker' || i.kind === 'plan';
}

/**
 * At activation: the commands, a status-bar entry while anything waits for the
 * user (it opens the editor on it), and the editor opened on a new ask.
 */
export function initUserInteractionPanel(context: vscode.ExtensionContext): void {
    context.subscriptions.push(
        vscode.commands.registerCommand(SHOW_PENDING_QUESTION_COMMAND, () => {
            if (!userInteractions.list().length) {
                void vscode.window.showInformationMessage('Nothing is waiting for your answer.');
                return false;
            }
            showUserInteractions();
            return true;
        }),
        vscode.commands.registerCommand(SHOW_USER_INTERACTION_COMMAND, (arg?: { itemId?: string; run?: string; focusId?: string }) => {
            if (arg?.itemId) { return showInteractionOfItem(arg.itemId); }
            showUserInteractions({ ...(arg?.run ? { run: arg.run } : {}), ...(arg?.focusId ? { focusId: arg.focusId } : {}) });
            return true;
        }),
    );
    const item = vscode.window.createStatusBarItem('tomAi.pendingQuestion', vscode.StatusBarAlignment.Left, 51);
    item.name = 'Tom AI: waiting for your answer';
    item.command = SHOW_PENDING_QUESTION_COMMAND;
    context.subscriptions.push(item);
    const update = (): void => {
        const open = userInteractions.list();
        if (!open.length) { item.hide(); return; }
        const runs = userInteractions.runs();
        item.text = `$(comment-discussion) ${open.length === 1 ? 'Waiting for you' : `${open.length} waiting for you`}`;
        item.tooltip = `${runs.map((r) => `run ${r.run}: ${r.count}`).join(', ')}. Click to answer in the Q&A editor.`;
        item.backgroundColor = new vscode.ThemeColor('statusBarItem.warningBackground');
        item.show();
    };
    const unsubscribe = userInteractions.onChange((added) => {
        update();
        // A new ask opens the editor on it; an open editor follows by itself (qaPanel-handler refreshes on changes).
        if (added && !added.proxyOf && opensEditor(added) && !qaPanelOpen()) {
            showUserInteractions({ run: added.run, focusId: added.id });
        }
    });
    context.subscriptions.push({ dispose: () => { unsubscribe(); closeQaPanel(); } });
    update();
}
