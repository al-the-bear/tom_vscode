/**
 * The version check of blocked todos in this window (verblock1; the logic: services/versionBlockCheck.ts): the
 * configured interval, the window's quest and the quests its queue walks, the windows of this machine for the
 * ownership, the round over the live todo files; the command *@T: Check version blocks now*. A reader that meets a
 * version not known yet, and a changed todo file (extension.ts's todo watcher), ask for a round through
 * `requestVersionCheck` (utils/todoBlockingCascade.ts).
 */

import * as vscode from 'vscode';
import { PromptQueueManager } from '../managers/promptQueueManager';
import { parseTodoWalk } from '../utils/queueStep3Utils';
import { loadSendToChatConfig } from '../utils/sendToChatConfig';
import { runVersionCheck, setVersionCheckRequestHook, type VersionCheckResult } from '../utils/todoBlockingCascade';
import { todoQuestsRoot } from '../utils/todoBlockingSync';
import { isWindowAlive } from '../utils/windowHeartbeat';
import { WsPaths } from '../utils/workspacePaths';
import { loadAllWindowStates } from './windowState';
import { VersionBlockCheck, ownsVersionCheck, versionCheckMinutes } from './versionBlockCheck';

/** Queue items whose walks still run: their quests are checked too. */
const OPEN_ITEM_STATUSES = new Set(['staged', 'pending', 'sending', 'waiting', 'retry', 'interrupted', 'decision-needed', 'todo-blocked']);

let live: VersionBlockCheck | undefined;

/** This window's version check, once started. */
export function versionBlockCheck(): VersionBlockCheck | undefined { return live; }

/** The window's quest and the quests its open queue items walk (a TODO / GROUP item names its quest). */
function checkedQuests(): string[] {
    const quests = new Set<string>();
    const own = WsPaths.getWorkspaceQuestId();
    if (own) { quests.add(own); }
    try {
        for (const item of PromptQueueManager.instance.items) {
            if (!OPEN_ITEM_STATUSES.has(item.status)) { continue; }
            const walk = parseTodoWalk(item.repeatCount);
            if (walk && walk.kind !== 'prefix') { quests.add(walk.quest); }
        }
    } catch { /* no queue yet: the window's quest */ }
    return [...quests];
}

/** `Released 05a_wst1a (tom_build_kit 1.122.0 ≥ 1.121.0)`: a round's outcome in one line. */
export function versionCheckSummary(result: VersionCheckResult | undefined): string {
    if (!result) { return 'Version check: no quest to check in this window.'; }
    const pkgs = Object.entries(result.packages).map(([p, a]) => `${p} ${a.version ?? `(${a.reason ?? 'not known'})`}`);
    const released = result.released.map((r) => `${r.quest}/${r.id} → ${r.to} (${r.note.replace(/^unblocked: /, '')})`);
    return [
        `Version check: ${pkgs.length ? pkgs.join(', ') : 'no blocked_until condition'} in ${result.quests.join(', ')}.`,
        released.length ? `Released: ${released.join('; ')}.` : 'Nothing released.',
        result.cleaned.length ? `Met conditions removed from ${result.cleaned.map((c) => `${c.quest}/${c.id}`).join(', ')}.` : '',
    ].filter(Boolean).join(' ');
}

/** Start the version check of this window (`windowId`: its window-state id) and register its command. */
export function registerVersionBlockCheck(context: vscode.ExtensionContext, windowId: string, log: (message: string) => void): VersionBlockCheck {
    const check = new VersionBlockCheck({
        minutes: () => versionCheckMinutes(loadSendToChatConfig()?.todoBlocking?.versionCheckMinutes),
        quests: checkedQuests,
        owns: (quest) => {
            const now = Date.now();
            const windows = loadAllWindowStates().map((s) => ({ windowId: s.windowId, activeQuest: s.activeQuest, alive: isWindowAlive(s, now) }));
            return ownsVersionCheck(quest, windowId, WsPaths.getWorkspaceQuestId() || undefined, windows);
        },
        round: (quests, fresh) => {
            const root = todoQuestsRoot() ?? WsPaths.ai('quests');
            if (!root) { return Promise.resolve({ quests, packages: {}, released: [], cleaned: [] }); }
            return runVersionCheck(root, quests, { fresh });
        },
        log,
        setTimer: (fn, ms) => setTimeout(fn, ms),
        clearTimer: (h) => clearTimeout(h as ReturnType<typeof setTimeout>),
    });
    live = check;
    setVersionCheckRequestHook(() => check.requestRound());
    context.subscriptions.push(
        { dispose: () => { check.dispose(); setVersionCheckRequestHook(undefined); if (live === check) { live = undefined; } } },
        vscode.commands.registerCommand('tomAi.checkVersionBlocks', async () => {
            const result = await check.checkNow();
            void vscode.window.showInformationMessage(versionCheckSummary(result));
            return result;
        }),
    );
    check.start();
    return check;
}
