/**
 * The Start Page's model (src/utils/startPageModel.ts).
 *
 *   SPM-1 asks counted for the window that holds them, only while it is alive and of this VS Code variant; the per-quest
 *         decisions and suggestions counted once, on the first alive window of the quest ("also open in another window")
 *   SPM-2 the new part: the new asks (at most the asks), the new decisions, the open suggestions; "5, 2 new"
 *   SPM-3 reachability: gone, other VS Code variant
 *   SPM-4 the ordering: as RUNS at the desk; on the remote waiting first, then the alive by quest, the gone last
 *   SPM-5 the quests without a window (those with something waiting first) and the machine summary
 */

import test, { describe } from 'node:test';
import assert from 'node:assert/strict';

import { buildStartPageModel, waitingLabel, type StartPageInput } from '../startPageModel.js';
import type { RunsOverviewWindow } from '../runActivity.js';

const win = (windowId: string, quest: string, over: Partial<RunsOverviewWindow> = {}): RunsOverviewWindow => ({ windowId, quest, workspace: `ws-${windowId}`, alive: true, isThisWindow: false, runs: [], ...over });
const base = (over: Partial<StartPageInput> = {}): StartPageInput => ({
    windows: [win('w1', 'q1', { isThisWindow: true }), win('w2', 'q2'), win('w3', 'q2'), win('gone', 'q3', { alive: false }), win('ins', 'q4', { variant: 'vscode-insiders' })],
    asks: [{ windowId: 'w1', count: 1 }, { windowId: 'w2', count: 3 }, { windowId: 'gone', count: 5 }, { windowId: 'ins', count: 2 }],
    perQuest: { q1: { decisions: 2, suggested: 0, newQuestions: 1, newDecisions: 1 }, q2: { decisions: 1, suggested: 1, newQuestions: 9, newDecisions: 0 }, q5: { decisions: 0, suggested: 2 }, q6: { decisions: 0, suggested: 0 } },
    quests: ['q1', 'q2', 'q3', 'q5', 'q6', 'default'],
    attention: { total: 4, new: 1 },
    ownVariant: 'vscode',
    ...over,
});
const byId = (m: ReturnType<typeof buildStartPageModel>, id: string) => m.windows.find((w) => w.windowId === id)!;

describe('the Start Page model', () => {
    test('SPM-1: asks and per-quest counts', () => {
        const m = buildStartPageModel(base());
        assert.deepEqual(byId(m, 'w1').waiting, { asks: 1, decisions: 2, suggested: 0, total: 3, new: 2 });
        assert.deepEqual(byId(m, 'w2').waiting, { asks: 3, decisions: 1, suggested: 1, total: 5, new: 4 }, 'the first window of q2');
        assert.deepEqual(byId(m, 'w3').waiting, { asks: 0, decisions: 0, suggested: 0, total: 0, new: 0 }, 'q2 counted once');
        assert.equal(byId(m, 'w3').alsoOpenElsewhere, true);
        assert.equal(byId(m, 'gone').waiting.asks, 0, 'a gone window\'s asks are not counted');
        assert.equal(byId(m, 'gone').waiting.decisions, 0);
        assert.equal(byId(m, 'ins').waiting.asks, 0, 'another variant\'s asks are not counted');
    });

    test('SPM-2: the new part', () => {
        const m = buildStartPageModel(base());
        assert.equal(byId(m, 'w2').waiting.new, 4, 'new asks capped at the asks (3), plus the open suggestion');
        assert.equal(waitingLabel(5, 2), '5, 2 new');
        assert.equal(waitingLabel(5, 0), '5');
        assert.equal(waitingLabel(0, 0), '');
    });

    test('SPM-3: reachability', () => {
        const m = buildStartPageModel(base());
        assert.deepEqual([byId(m, 'w1').reachable, byId(m, 'w1').unreachable], [true, undefined]);
        assert.deepEqual([byId(m, 'gone').reachable, byId(m, 'gone').unreachable], [false, 'gone']);
        assert.deepEqual([byId(m, 'ins').reachable, byId(m, 'ins').unreachable], [false, 'other VS Code variant — not reachable']);
        assert.equal(buildStartPageModel(base({ ownVariant: undefined })).windows.find((w) => w.windowId === 'ins')!.reachable, true, 'no own variant known: reachable');
    });

    test('SPM-4: the ordering', () => {
        assert.deepEqual(buildStartPageModel(base()).windows.map((w) => w.windowId), ['w1', 'w2', 'w3', 'gone', 'ins'], 'at the desk: as given (RUNS)');
        assert.deepEqual(buildStartPageModel(base({ remote: true })).windows.map((w) => w.windowId), ['w1', 'w2', 'w3', 'ins', 'gone'], 'remote: waiting first, then alive by quest, gone last');
    });

    test('SPM-5: quests without a window and the summary', () => {
        const m = buildStartPageModel(base());
        assert.deepEqual(m.quests.map((q) => [q.quest, q.total, q.new]), [['q5', 2, 2], ['q3', 0, 0], ['q6', 0, 0]], 'q3: its window is gone; default left out');
        assert.deepEqual(m.machine, { waiting: 3 + 5 + 2, waitingNew: 2 + 4 + 2, attention: 4, attentionNew: 1 });
        assert.equal(buildStartPageModel(base({ notificationsUnread: 7 })).machine.notificationsUnread, 7);
    });
});
