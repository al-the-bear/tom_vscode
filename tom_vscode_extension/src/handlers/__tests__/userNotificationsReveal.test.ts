/**
 * USER NOTIFICATIONS: Answer on a decision-needed row opens its todo in the @TOM TODO panel, of any quest (pefix7),
 * through the real host function (userNotifications-handler.ts answerRow) under the vscode stub.
 *
 *   UR-1 a todo of another quest than the window's: `tomAi.todo.reveal` with that quest and id (the command switches
 *        the panel to the quest and selects the todo); the bottom panel's Quest TODO section (the window's quest
 *        only) is not used
 *   UR-2 the panel could not be shown: the answer says so, naming the todo and the panel
 */

import test, { after, describe } from 'node:test';
import assert from 'node:assert/strict';
import * as fs from 'fs';
import * as path from 'path';

const EXT_ROOT = path.resolve(__dirname, '..', '..', '..');
const SANDBOX = fs.realpathSync(fs.mkdtempSync(path.join(EXT_ROOT, '..', '..', '..', 'ztmp', 'vscode_extension_261201_pefix7_reveal-')));
const WS = path.join(SANDBOX, 'ws');
fs.mkdirSync(path.join(WS, '_ai', 'quests', 'webwork'), { recursive: true });
fs.mkdirSync(path.join(WS, '_ai', 'quests', 'tom_forge'), { recursive: true });

import { installVscodeStub } from '../../tools/__tests__/_vscode-stub.js';
const vscodeStub = installVscodeStub({ workspaceFolders: [WS], commandResults: { 'tomAi.todo.reveal': true } });
(vscodeStub.stub.workspace as Record<string, unknown>).workspaceFile = { fsPath: path.join(WS, 'webwork.code-workspace'), scheme: 'file' };

import { answerRow } from '../userNotifications-handler.js';
import type { UserNotificationRow } from '../../utils/userNotifications.js';

after(() => {
    vscodeStub.restore();
    fs.rmSync(SANDBOX, { recursive: true, force: true });
});

/** A decision-needed row of todo `id` of quest `quest`, raised in window w2. */
function decisionRow(quest: string, id: string): UserNotificationRow {
    return {
        id: `todo:${quest}/${id}`, type: 'userTodo', kind: 'decision-needed', state: 'open', at: '2026-12-01T10:00:00.000Z',
        windowId: 'w2', quest, run: 'default', icon: 'question', title: `Decision needed in todo ${id}`, details: [],
        todo: { quest, id },
    } as unknown as UserNotificationRow;
}

describe('USER NOTIFICATIONS: opening a decision\'s todo', () => {
    test('UNR-1: a todo of another quest', async () => {
        vscodeStub.spies.clear();
        const result = await answerRow(decisionRow('tom_forge', 'tf3_x'), 'w1');
        assert.deepEqual(result, { ok: true });
        const commands = vscodeStub.spies.byMethod('commands.executeCommand').map((c) => c.args);
        assert.deepEqual(commands, [['tomAi.todo.reveal', { quest: 'tom_forge', id: 'tf3_x' }]], 'the reveal, with the todo\'s own quest');
        assert.ok(!commands.some((c) => c[0] === 'tomAi.wsPanel.focus'), 'not the bottom panel\'s section');
    });

    test('UNR-2: the panel could not be shown', async () => {
        const failing = installVscodeStub({ commandResults: { 'tomAi.todo.reveal': false } });
        try {
            const result = await answerRow(decisionRow('tom_forge', 'tf3_x'), 'w1');
            assert.deepEqual(result, { ok: false, message: 'Todo tom_forge/tf3_x could not be shown in the @TOM TODO panel.' });
        } finally {
            installVscodeStub({ commandResults: { 'tomAi.todo.reveal': true } });
            void failing;
        }
    });
});
