/**
 * The todo panel: moving todos into another id group, and renaming a todo from
 * its detail pane (handlers/questTodoPanel-handler.ts, the webview's buttons).
 *
 *   GM-1 the ID edit: the input box offers the id, refuses one the quest has; the todo is renamed, references in
 *        the quest follow, the webview is told (qtRenamed, then the detail of the new id)
 *   GM-2 "Move to another group…": offered in the move picker; the group picked, the todos are numbered after its
 *        last todo below 999 and placed before its finalizer (`<prefix>999`); their own group is not offered,
 *        nor a group only archived todos hold (it is numbered past, though: `fin5` is taken in the archive);
 *        the groups come alphabetically, with "Enter a prefix…" after them
 *   GM-2-B "Move to a group todo…": offered when the quest has group todos (not on a group todo itself); the second
 *        picker lists every group todo of the quest; the todos become members of the picked one and leave the
 *        group todos they were in; the todos themselves stay
 *   GM-2-D a group todo moved to another quest takes its members along (a nested group's too) and says so; a member's
 *        blocker that stayed is named by its quest, and the staying todo's blocker names the moved todo in the new
 *        quest
 *   GM-3 the webview: the ID field has the edit button for a quest todo (not for session todos); a click posts
 *        qtRenameTodo with the id and file; qtRenamed selects the new id and loads the list again
 *   GM-4 "Rename group…": the input box previews the renames (the dry run) and refuses a prefix with a digit; the
 *        group is renamed with a stub per old id; qtGroupRenamed is posted; in the webview a group separator has the
 *        button (not in the session view), its click posts qtRenameGroup, qtGroupRenamed keeps the selection
 */

/* eslint-disable @typescript-eslint/naming-convention -- field names are the todo schema's YAML keys (snake_case) */
import test, { describe } from 'node:test';
import assert from 'node:assert/strict';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { readFileSync } from 'node:fs';
import { JSDOM } from 'jsdom';

import { installVscodeStub } from '../../tools/__tests__/_vscode-stub.js';

const WS = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'todo-group-move-')));
const QUEST = 'qp';
const stubbed = installVscodeStub({ workspaceFolders: [WS] });
const stubWindow = stubbed.stub.window as Record<string, unknown>;

import * as questTodo from '../../managers/questTodoManager.js';
import { handleQuestTodoMessage } from '../questTodoPanel-handler.js';

const ROOT = path.resolve(__dirname, '..', '..', '..');
const media = (...p: string[]): string => readFileSync(path.join(ROOT, 'media', ...p), 'utf-8');
const main = path.join(WS, '_ai', 'quests', QUEST, `todos.${QUEST}.todo.yaml`);

function seed(ids: string[]): void {
    for (const id of ids) {
        questTodo.createTodoFromJsonInFile(main, { id, title: `T ${id}`, description: `do ${id}`, status: 'not-started' } as never);
    }
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Json = any;
function fakeWebview(): { webview: never; posted: Json[] } {
    const posted: Json[] = [];
    return { webview: { postMessage: async (m: Json) => { posted.push(JSON.parse(JSON.stringify(m))); return true; } } as never, posted };
}

describe('todo panel: another group, and the id edit', () => {
    test('GM-1: renaming from the detail pane', async () => {
        seed(['ren1_ba-old', 'ren2_ba-other']);
        questTodo.updateTodoFromJsonInFile(main, 'ren2_ba-other', { blocked_by: ['ren1_ba-old'] } as never);
        let offered: Json;
        stubWindow.showInputBox = async (opts: Json) => { offered = opts; return 'ren7_ba-new'; };
        const { webview, posted } = fakeWebview();
        await handleQuestTodoMessage({ type: 'qtRenameTodo', questId: QUEST, todoId: 'ren1_ba-old', sourceFile: `todos.${QUEST}.todo.yaml` }, webview);
        assert.equal(offered.value, 'ren1_ba-old', 'the input offers the id');
        assert.match(String(offered.validateInput('ren2_ba-other')), /already has a todo ren2_ba-other/);
        assert.equal(offered.validateInput('ren8_ba-free'), undefined);
        assert.ok(questTodo.findTodoByIdInFile(main, 'ren7_ba-new'), 'renamed');
        assert.deepEqual(questTodo.findTodoByIdInFile(main, 'ren2_ba-other')!.blockedBy, ['ren7_ba-new'], 'the reference follows');
        assert.deepEqual(posted.find((m) => m.type === 'qtRenamed'), { type: 'qtRenamed', oldId: 'ren1_ba-old', todoId: 'ren7_ba-new', questId: QUEST });
        const detail = posted.find((m) => m.type === 'qtTodoDetail');
        assert.equal(detail?.todo?.id, 'ren7_ba-new', 'then the detail of the new id');
    });

    test('GM-2: Move to another group', async () => {
        seed(['fin1_bb-a', 'fin2_bb-b', 'fin999_bb-final', 'mov1_bb-x', 'mov2_bb-y', 'abc1_bb-z']);
        const archived = path.join(WS, '_ai', 'quests', QUEST, `todos-archived.${QUEST}.todo.yaml`);
        questTodo.createTodoFromJsonInFile(archived, { id: 'oldgrp1_bb-done', title: 'T', description: 'd', status: 'completed' } as never);
        questTodo.createTodoFromJsonInFile(archived, { id: 'fin5_bb-done', title: 'T', description: 'd', status: 'completed' } as never);
        const pickers: Json[] = [];
        stubWindow.showQuickPick = async (items: Json[], opts: Json) => {
            pickers.push({ items, opts });
            if (pickers.length === 1) { return items.find((i) => i.choice?.kind === 'pickGroup'); }
            return items.find((i) => i.option?.prefix === 'fin');
        };
        const { webview } = fakeWebview();
        await handleQuestTodoMessage({
            type: 'qtMoveTodosToDestination', questId: QUEST, file: 'all',
            todos: [{ todoId: 'mov1_bb-x', sourceFile: `todos.${QUEST}.todo.yaml` }, { todoId: 'mov2_bb-y', sourceFile: `todos.${QUEST}.todo.yaml` }],
        }, webview);
        assert.ok(pickers[0].items.some((i: Json) => /Move to another group/.test(i.label)), 'offered');
        assert.ok(!pickers[1].items.some((i: Json) => i.option?.prefix === 'mov'), 'not their own group');
        const groups = pickers[1].items.filter((i: Json) => i.option?.kind === 'group').map((i: Json) => i.option.prefix);
        assert.ok(!groups.includes('oldgrp'), 'a group only archived todos hold is not offered');
        assert.deepEqual(groups, [...groups].sort(), 'alphabetically');
        assert.equal(pickers[1].items[groups.length].option.kind, 'custom', 'then Enter a prefix…');
        const ids = questTodo.readTodoFile(main).map((t) => t.id).filter((id) => /^(fin|mov)/.test(id));
        assert.deepEqual(ids, ['fin1_bb-a', 'fin2_bb-b', 'fin6_bb-x', 'fin7_bb-y', 'fin999_bb-final'], 'at the end of the group, before its finalizer, numbered past the archived fin5');
    });

    test('GM-2-B: Move to a group todo', async () => {
        seed(['gt1_bc-a', 'gt2_bc-b']);
        /* eslint-disable @typescript-eslint/naming-convention -- the todo schema's YAML key */
        questTodo.createTodoFromJsonInFile(main, { id: 'grpa1_bc-alpha', title: 'Alpha', description: 'd', status: 'group', comprised_of: ['gt1_bc-a', `${QUEST}/gt2_bc-b`] } as never);
        questTodo.createTodoFromJsonInFile(main, { id: 'grpb1_bc-beta', title: 'Beta', description: 'd', status: 'group', comprised_of: [] } as never);
        /* eslint-enable @typescript-eslint/naming-convention */
        const pickers: Json[] = [];
        stubWindow.showQuickPick = async (items: Json[], opts: Json) => {
            pickers.push({ items, opts });
            if (pickers.length % 2 === 1) { return items.find((i) => i.choice?.kind === 'pickGroupTodo'); }
            return items.find((i) => i.groupId === 'grpb1_bc-beta');
        };
        const { webview } = fakeWebview();
        const move = (ids: string[]) => handleQuestTodoMessage({ type: 'qtMoveTodosToDestination', questId: QUEST, file: 'all', todos: ids.map((todoId) => ({ todoId, sourceFile: `todos.${QUEST}.todo.yaml` })) }, webview);
        await move(['gt1_bc-a', 'gt2_bc-b']);
        assert.ok(pickers[0].items.some((i: Json) => /Move to a group todo/.test(i.label)), 'offered');
        assert.deepEqual(pickers[1].items.map((i: Json) => i.groupId), ['grpa1_bc-alpha', 'grpb1_bc-beta'], 'every group todo of the quest, by title');
        assert.match(pickers[1].items[0].description, /2 members/);
        assert.deepEqual(questTodo.findTodoByIdInFile(main, 'grpb1_bc-beta')!.comprisedOf, ['gt1_bc-a', 'gt2_bc-b'], 'members of the picked group');
        assert.deepEqual(questTodo.findTodoByIdInFile(main, 'grpa1_bc-alpha')!.comprisedOf ?? [], [], 'out of the group they were in');
        assert.ok(questTodo.findTodoByIdInFile(main, 'gt1_bc-a'), 'the todo itself stays where it is');
        // A prefix group's move button: every todo of the group becomes a member, the completed ones too.
        seed(['pg1_bd-open', 'pg2_bd-done']);
        questTodo.updateTodoFromJsonInFile(main, 'pg2_bd-done', { status: 'completed' } as never);
        pickers.length = 0;
        await handleQuestTodoMessage({ type: 'qtMoveTodosToDestination', questId: QUEST, file: 'all',
            todos: [{ todoId: 'pg1_bd-open', sourceFile: `todos.${QUEST}.todo.yaml` }], groupTodoIds: ['pg1_bd-open', 'pg2_bd-done'] }, webview);
        assert.deepEqual(questTodo.findTodoByIdInFile(main, 'grpb1_bc-beta')!.comprisedOf, ['gt1_bc-a', 'gt2_bc-b', 'pg1_bd-open', 'pg2_bd-done']);
        // A group todo's own move button does not offer it.
        pickers.length = 0;
        stubWindow.showQuickPick = async (items: Json[]) => { pickers.push({ items }); return undefined; };
        await move(['grpa1_bc-alpha']);
        assert.ok(!pickers[0].items.some((i: Json) => i.choice?.kind === 'pickGroupTodo'), 'not for a group todo');
    });

    test('GM-2-C: Move to a new group todo', async () => {
        seed(['ng1_be-a', 'ng2_be-b']);
        const pickers: Json[] = [];
        stubWindow.showQuickPick = async (items: Json[]) => { pickers.push({ items }); return items.find((i) => i.choice?.kind === 'newGroupTodo'); };
        const inputs: Json[] = [];
        const originalInput = stubWindow.showInputBox;
        let typed: string | undefined = 'ngrp1';
        stubWindow.showInputBox = async (opts: Json) => { inputs.push(opts); return typed; };
        const { webview, posted } = fakeWebview();
        const groupMove = () => handleQuestTodoMessage({ type: 'qtMoveTodosToDestination', questId: QUEST, file: 'all',
            todos: [{ todoId: 'ng1_be-a', sourceFile: `todos.${QUEST}.todo.yaml` }], groupTodoIds: ['ng1_be-a', 'ng2_be-b'] }, webview);
        try {
            await groupMove();
            const code = /<id>_(\S+)$/.exec(inputs[0].prompt)![1];
            assert.match(code, /^\p{L}{4}$/u, 'the date code, four letters');
            const id = `ngrp1_${code}`;
            const made = questTodo.findTodoByIdInFile(main, id)!;
            assert.deepEqual([made.status, made.comprisedOf], ['group', ['ng1_be-a', 'ng2_be-b']], 'a group todo with the group\'s todos as members');
            const types = posted.map((m: Json) => m.type);
            assert.ok(types.indexOf('qtPendingSelect') >= 0 && types.indexOf('qtPendingSelect') < types.indexOf('qtArchiveResult'), 'its detail opens once the list reloaded');
            assert.equal(posted.find((m: Json) => m.type === 'qtPendingSelect').state.todoId, id);
            // The same id again is refused: by the input's validation, and nothing is made when it is typed anyway.
            const count = questTodo.readTodoFile(main).length;
            await groupMove();
            assert.equal(questTodo.readTodoFile(main).length, count, 'a duplicate creates nothing');
            assert.match(inputs[1].validateInput('ngrp1'), /already has a todo/);
            assert.equal(inputs[1].validateInput('ngrp2'), undefined);
            assert.match(inputs[1].validateInput(' '), /Enter the id/);
            // Cancelled: nothing.
            typed = undefined;
            await groupMove();
            assert.equal(questTodo.readTodoFile(main).length, count);
            // A single todo's move button does not offer it.
            pickers.length = 0;
            stubWindow.showQuickPick = async (items: Json[]) => { pickers.push({ items }); return undefined; };
            await handleQuestTodoMessage({ type: 'qtMoveTodosToDestination', questId: QUEST, file: 'all', todos: [{ todoId: 'ng1_be-a', sourceFile: `todos.${QUEST}.todo.yaml` }] }, webview);
            assert.ok(!pickers[0].items.some((i: Json) => i.choice?.kind === 'newGroupTodo'), 'a prefix group\'s button only');
        } finally { stubWindow.showInputBox = originalInput; }
    });

    test('GM-2-D: a group todo moved to another quest takes its members', async () => {
        seed(['gx_be-stay']);
        /* eslint-disable @typescript-eslint/naming-convention -- the todo schema's YAML keys */
        questTodo.createTodoFromJsonInFile(main, { id: 'gx_be-group', title: 'G', description: 'd', status: 'group', comprised_of: ['gx_be-m1', 'gx_be-sub'] } as never);
        questTodo.createTodoFromJsonInFile(main, { id: 'gx_be-m1', title: 'M1', description: 'd', status: 'not-started', blocked_by: ['gx_be-stay'] } as never);
        questTodo.createTodoFromJsonInFile(main, { id: 'gx_be-sub', title: 'Sub', description: 'd', status: 'group', comprised_of: ['gx_be-m2'] } as never);
        questTodo.createTodoFromJsonInFile(main, { id: 'gx_be-m2', title: 'M2', description: 'd', status: 'not-started' } as never);
        /* eslint-enable @typescript-eslint/naming-convention */
        // eslint-disable-next-line @typescript-eslint/naming-convention -- the todo file's keys
        questTodo.updateTodoFromJsonInFile(main, 'gx_be-stay', { blocked_by: ['gx_be-m2'] } as never);
        fs.mkdirSync(path.join(WS, '_ai', 'quests', 'qz'), { recursive: true });
        const pickers: Json[] = [];
        stubWindow.showQuickPick = async (items: Json[], opts: Json) => {
            pickers.push({ items, opts });
            if (pickers.length === 1) { return items.find((i) => i.choice?.kind === 'pickQuest'); }
            if (pickers.length === 2) { return items.find((i) => i.quest === 'qz') ?? { label: 'qz', quest: 'qz' }; }
            return items.find((i) => i.option?.kind === 'keep');
        };
        const shown: string[] = [];
        stubWindow.showInformationMessage = async (m: string) => { shown.push(m); return undefined; };
        const { webview } = fakeWebview();
        await handleQuestTodoMessage({ type: 'qtMoveTodosToDestination', questId: QUEST, file: 'all', todos: [{ todoId: 'gx_be-group', sourceFile: `todos.${QUEST}.todo.yaml` }] }, webview);
        const qz = path.join(WS, '_ai', 'quests', 'qz', 'todos.qz.todo.yaml');
        assert.deepEqual(questTodo.readTodoFile(qz).map((t) => t.id), ['gx_be-group', 'gx_be-m1', 'gx_be-sub', 'gx_be-m2'], 'the group with its members, nested ones too');
        assert.match(String(pickers[2].opts.title), /4 moved todos/, 'one id decision for all of them');
        assert.equal(questTodo.findTodoByIdInFile(main, 'gx_be-m1'), undefined, 'gone from the old quest');
        assert.deepEqual(questTodo.findTodoByIdInFile(qz, 'gx_be-m1')!.blockedBy, [`${QUEST}/gx_be-stay`]);
        assert.deepEqual(questTodo.findTodoByIdInFile(main, 'gx_be-stay')!.blockedBy, ['qz/gx_be-m2']);
        assert.match(shown.join('\n'), /Moved 4 todos to quest qz \(3 of them group members moved with their group\)\. 2 links between quests updated\./);
    });

    test('GM-3: the webview', () => {
        const setup = (mode: string): { w: Json; posted: Json[] } => {
            const w = new JSDOM(`<body>${media('questTodoPanel', 'fragment.html')}</body>`, { runScripts: 'outside-only' }).window as Json;
            const posted: Json[] = [];
            w.vscode = { postMessage: (m: Json) => posted.push(JSON.parse(JSON.stringify(m))), getState: () => undefined, setState: () => undefined };
            w.eval(`var qtViewConfig = ${JSON.stringify(mode ? { mode } : {})};\n` + media('questTodoPanel', 'grouping.js') + media('questTodoPanel', 'main.js'));
            w.eval("qtCurrentQuestId = 'qp';");
            return { w, posted };
        };
        const { w, posted } = setup('');
        w.qtRenderDetail({ id: 'ren9_bc-x', title: 'X', status: 'not-started', _sourceFile: 'todos.qp.todo.yaml' });
        const btn = w.document.getElementById('qt-d-id-edit');
        assert.ok(btn, 'the edit button');
        btn.click();
        assert.deepEqual(posted.filter((m) => m.type === 'qtRenameTodo'), [{ type: 'qtRenameTodo', questId: 'qp', todoId: 'ren9_bc-x', sourceFile: 'todos.qp.todo.yaml' }]);
        posted.length = 0;
        w.qtHandleMessage({ type: 'qtRenamed', oldId: 'ren9_bc-x', todoId: 'ren10_bc-x' });
        assert.equal(w.eval('qtSelectedTodoId'), 'ren10_bc-x');
        assert.equal(posted.filter((m) => m.type === 'qtGetTodos').length, 1);
        const session = setup('session');
        session.w.qtRenderDetail({ id: 'wt-3', title: 'S', status: 'pending' });
        assert.equal(session.w.document.getElementById('qt-d-id-edit'), null, 'no edit for session todos');
    });

    test('GM-4: Rename group…', async () => {
        seed(['grp1_bd-a', 'grp2_bd-b']);
        let box: Json;
        const checked: Json = {};
        stubWindow.showInputBox = async (opts: Json) => {
            box = opts;
            checked.digit = opts.validateInput('ng2');
            checked.preview = opts.validateInput('preview');
            return 'newg';
        };
        const { webview, posted } = fakeWebview();
        await handleQuestTodoMessage({ type: 'qtRenameGroup', questId: QUEST, prefix: 'grp' }, webview);
        assert.equal(box.value, 'grp');
        assert.match(String(checked.digit), /digit/);
        assert.match(String(checked.preview.message), /grp1_bd-a → preview1_bd-a, grp2_bd-b → preview2_bd-b/);
        const ids = questTodo.readTodoFile(main).map((t) => t.id);
        assert.ok(ids.includes('newg1_bd-a') && ids.includes('newg2_bd-b') && !ids.includes('grp1_bd-a'), ids.join(', '));
        const stubs = questTodo.readTodoFile(path.join(WS, '_ai', 'quests', QUEST, `todos-deleted.${QUEST}.todo.yaml`)).map((t) => t.id);
        assert.ok(stubs.includes('grp1_bd-a') && stubs.includes('grp2_bd-b'), 'a stub per old id');
        assert.deepEqual(posted.find((m) => m.type === 'qtGroupRenamed')?.renames, [{ from: 'grp1_bd-a', to: 'newg1_bd-a' }, { from: 'grp2_bd-b', to: 'newg2_bd-b' }]);

        const page = (mode: string): { w: Json; sent: Json[] } => {
            const w = new JSDOM(`<body>${media('questTodoPanel', 'fragment.html')}</body>`, { runScripts: 'outside-only' }).window as Json;
            const sent: Json[] = [];
            w.vscode = { postMessage: (m: Json) => sent.push(JSON.parse(JSON.stringify(m))), getState: () => undefined, setState: () => undefined };
            w.eval(`var qtViewConfig = ${JSON.stringify(mode ? { mode } : {})};\n` + media('questTodoPanel', 'grouping.js') + media('questTodoPanel', 'main.js'));
            if (!mode) { w.eval("qtCurrentQuestId = 'qp';"); }
            w.qtHandleMessage({ type: 'qtTodos', questId: mode ? '__session__' : 'qp', file: 'all', todos: [
                { id: 'grp1_bd-a', title: 'A', status: 'not-started', _sourceFile: 'todos.qp.todo.yaml' },
                { id: 'grp2_bd-b', title: 'B', status: 'not-started', _sourceFile: 'todos.qp.todo.yaml' }] });
            return { w, sent };
        };
        const { w, sent } = page('');
        const btn = w.document.querySelector('.qt-group-rename-btn');
        assert.ok(btn, 'the separator has the button');
        sent.length = 0;
        btn.click();
        assert.deepEqual(sent.filter((m) => m.type === 'qtRenameGroup'), [{ type: 'qtRenameGroup', questId: 'qp', prefix: 'grp' }]);
        w.eval("qtSelectedTodoId = 'grp2_bd-b';");
        w.qtHandleMessage({ type: 'qtGroupRenamed', renames: [{ from: 'grp2_bd-b', to: 'newg2_bd-b' }] });
        assert.equal(w.eval('qtSelectedTodoId'), 'newg2_bd-b', 'the selection follows');
        assert.equal(page('session').w.document.querySelector('.qt-group-rename-btn'), null, 'not in the session view');
    });
});
