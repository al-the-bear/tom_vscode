/**
 * The todo panel's "Do next" on a prefix group member (vscimpb159; handlers/questTodoPanel-handler.ts _doNext, the
 * list's flags, media/questTodoPanel/main.js qtDoNextButton), through the real host under the vscode stub and the
 * real webview script in JSDOM.
 *
 *   DP-1 the list: rows carry `do_next_prefix` where the button is offered
 *   DP-2 the webview: the button (codicon-debug-step-out) on the offered rows of a prefix group, not on the others nor
 *        in a group todo's section (its members have Move to top: groupMemberOrderPanel.test.ts); a click posts qtDoNext
 *        with the todo and does not open the row
 *   DP-3 a prefix group: the confirmation names the new id; confirmed, the todo is renamed (a reference follows) and
 *        the walk takes it next; declined, nothing changes
 */

/* eslint-disable @typescript-eslint/naming-convention -- field names are the todo schema's YAML keys (snake_case) */
import test, { after, describe } from 'node:test';
import assert from 'node:assert/strict';
import * as fs from 'fs';
import * as path from 'path';
import { readFileSync } from 'node:fs';
import { JSDOM } from 'jsdom';

import { installVscodeStub } from '../../tools/__tests__/_vscode-stub.js';

const ROOT = path.resolve(__dirname, '..', '..', '..');
const WS = fs.realpathSync(fs.mkdtempSync(path.join(ROOT, '..', '..', '..', 'ztmp', 'vscode_extension_261202_vscimpb159_donext-')));
const QUEST = 'qd';
const stubbed = installVscodeStub({ workspaceFolders: [WS] });
const stubWindow = stubbed.stub.window as Record<string, unknown>;

import * as questTodo from '../../managers/questTodoManager.js';
import { handleQuestTodoMessage } from '../questTodoPanel-handler.js';
import { pickNextTodoForIteration } from '../../utils/queueStep3Utils.js';

after(() => {
    stubbed.restore();
    fs.rmSync(WS, { recursive: true, force: true });
});

const media = (...p: string[]): string => readFileSync(path.join(ROOT, 'media', ...p), 'utf-8');
const main = path.join(WS, '_ai', 'quests', QUEST, `todos.${QUEST}.todo.yaml`);
fs.mkdirSync(path.join(WS, '_ai', 'quests', 'other'), { recursive: true });
questTodo.createTodoFromJsonInFile(path.join(WS, '_ai', 'quests', 'other', 'todos.other.todo.yaml'), { id: 'ox1_x', title: 'Other', description: 'd', status: 'not-started' } as never);

const seed: Array<[string, string]> = [
    ['dn1_aa-done', 'completed'], ['dn2_ab-running', 'in-progress'], ['dn3_ac-next', 'not-started'], ['dn4_ad-later', 'not-started'],
    ['mb1_a', 'in-progress'], ['mb2_b', 'not-started'], ['mb3_c', 'not-started'],
];
for (const [id, status] of seed) {
    questTodo.createTodoFromJsonInFile(main, { id, title: `T ${id}`, description: `do ${id}`, status } as never);
}
questTodo.createTodoFromJsonInFile(main, { id: 'grp1_g', title: 'The group', description: 'g', status: 'group', comprised_of: ['mb1_a', 'mb2_b', 'mb3_c', 'other/ox1_x'] } as never);
questTodo.updateTodoFromJsonInFile(main, 'mb3_c', { blocked_by: ['dn4_ad-later'] } as never);

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Json = any;
function fakeWebview(): { webview: never; posted: Json[] } {
    const posted: Json[] = [];
    return { webview: { postMessage: async (m: Json) => { posted.push(JSON.parse(JSON.stringify(m))); return true; } } as never, posted };
}

async function listRows(): Promise<Json[]> {
    const { webview, posted } = fakeWebview();
    await handleQuestTodoMessage({ type: 'qtGetTodos', questId: QUEST, file: 'all' }, webview);
    return posted.filter((m) => m.type === 'qtTodos').at(-1)!.todos;
}

const walkSources = (): Json[] => questTodo.readAllTodos(QUEST).map((t) => ({ id: t.id, status: t.status, comprisedOf: t.comprisedOf }));

describe('todo panel: Do next', () => {
    test('DP-1, DP-2: the flags and the button', async (t) => {
        const rows = await listRows();
        const flagged = rows.filter((r) => r.do_next_prefix).map((r) => r.id).sort();
        assert.deepEqual(flagged, ['dn4_ad-later', 'mb3_c'], 'open, not in progress, not next already');

        const dom = new JSDOM(`<body>${media('questTodoPanel', 'fragment.html')}</body>`, { runScripts: 'outside-only' });
        const w = dom.window as Json;
        t.after(() => w.close());
        const posted: Json[] = [];
        w.vscode = { postMessage: (m: Json) => posted.push(JSON.parse(JSON.stringify(m))), getState: () => undefined, setState: () => undefined };
        w.eval('var qtViewConfig = {};\n' + media('questTodoPanel', 'grouping.js') + media('questTodoPanel', 'main.js'));
        w.eval(`qtCurrentQuestId = '${QUEST}';`);
        w.eval(`qtTodos = ${JSON.stringify(rows)};`);
        w.qtExpandAllGroups();
        const pane = w.document.getElementById('qt-list-pane');
        const prefixRow = (id: string): Json => [...pane.querySelectorAll('.qt-todo-item')].find((el: Json) => el.getAttribute('data-qt-id') === id && !el.closest('.qt-todogroup-members'));
        assert.ok(prefixRow('dn4_ad-later').querySelector('.qt-do-next-btn .codicon-debug-step-out'), 'offered in its prefix group, the step icon');
        for (const id of ['dn1_aa-done', 'dn2_ab-running', 'dn3_ac-next']) {
            assert.equal(prefixRow(id).querySelector('.qt-do-next-btn'), null, `not on ${id}`);
        }
        const section = pane.querySelector('.qt-todogroup-members');
        assert.equal(section.querySelectorAll('.qt-do-next-btn').length, 0, 'none in a group todo\'s section');

        posted.length = 0;
        prefixRow('dn4_ad-later').querySelector('.qt-do-next-btn').click();
        assert.deepEqual(posted, [{ type: 'qtDoNext', kind: 'prefix', questId: QUEST, todoId: 'dn4_ad-later' }], 'not opened: no detail request');
    });

    test('TDNP-3: a prefix group', async () => {
        const asked: Json[] = [];
        let answer: string | undefined;
        stubWindow.showInformationMessage = async (text: string, ...rest: Json[]) => { asked.push([text, ...rest]); return rest[0]?.modal ? answer : undefined; };
        const { webview, posted } = fakeWebview();

        answer = undefined;
        await handleQuestTodoMessage({ type: 'qtDoNext', kind: 'prefix', questId: QUEST, todoId: 'dn4_ad-later' }, webview);
        assert.match(asked[0][0], /renamed to dn2a_ad-later/, 'the confirmation names the new id');
        assert.ok(questTodo.findTodoByIdInFile(main, 'dn4_ad-later'), 'declined: unchanged');

        answer = 'Rename';
        await handleQuestTodoMessage({ type: 'qtDoNext', kind: 'prefix', questId: QUEST, todoId: 'dn4_ad-later' }, webview);
        assert.ok(questTodo.findTodoByIdInFile(main, 'dn2a_ad-later'), 'renamed');
        assert.equal(questTodo.findTodoByIdInFile(main, 'dn4_ad-later'), undefined);
        assert.deepEqual(questTodo.findTodoByIdInFile(main, 'mb3_c')!.blockedBy, ['dn2a_ad-later'], 'the reference follows');
        assert.deepEqual(posted.find((m) => m.type === 'qtRenamed'), { type: 'qtRenamed', oldId: 'dn4_ad-later', todoId: 'dn2a_ad-later', questId: QUEST });
        assert.equal(pickNextTodoForIteration('dn*', walkSources())?.id, 'dn2a_ad-later', 'the walk takes it next');
    });
});

