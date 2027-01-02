/**
 * A group todo's member order in the todo panel (rmcfollow22; handlers/questTodoPanel-handler.ts
 * groupMemberOrderAction and the qtGroupMemberOrder message, media/questTodoPanel/main.js qtMemberToolbar /
 * qtMemberMoveButtons, utils/groupMemberOrder.ts), on real todo files, through the real host under the vscode stub and
 * the real webview script in JSDOM.
 *
 *   GMOP-1 the list: a group row carries `move_members` (open, not in progress); a release phase group none
 *   GMOP-2 the desk's list: Sort by priority and Remove completed on top of a group's members section, the two up
 *          buttons on the open member rows and member lines only (another quest's line too), no Do next there; a click
 *          posts qtGroupMemberOrder and does not open the row (a release phase group is not in the list; its detail and the
 *          phone show no order buttons: QTRD-8)
 *   GMOP-3 the desk's detail: the same buttons on top of Members and on each movable member badge; a click posts and
 *          does not navigate; a qtGroupOrderChanged of the shown group asks its detail again
 *   GMOP-4 Sort by priority: asks with the old and the new order — Cancel writes nothing, Apply writes `comprised_of`;
 *          already sorted: nothing asked, nothing written
 *   GMOP-5 Move to top: written at once, a member waiting for one further down lands after it (the note says so);
 *          after the blocking members: past the open blockers at the top
 *   GMOP-6 Remove completed: asks, Cancel writes nothing, confirmed the completed members leave; a release phase group
 *          refused; the message through handleQuestTodoMessage notes the result on the page and refreshes the list
 *   GMOP-7 Remove completed on a group reached through a reference entry (a group of another quest walked here, as the
 *          Prompt Queue's member list calls it): its members are read in the record's quest; only the completed and
 *          the archived members leave, the open, in-progress, blocked and unresolved ones keep their order, ids with
 *          ß and ü included; the record's `comprised_of` is written, the pointer stays a pointer
 */

/* eslint-disable @typescript-eslint/naming-convention -- field names are the todo schema's YAML keys (snake_case) */
import test, { after, describe } from 'node:test';
import assert from 'node:assert/strict';
import * as fs from 'fs';
import * as path from 'path';
import { readFileSync } from 'node:fs';
import { JSDOM } from 'jsdom';
import * as YAML from 'yaml';

import { installVscodeStub } from '../../tools/__tests__/_vscode-stub.js';

const ROOT = path.resolve(__dirname, '..', '..', '..');
const WS = fs.realpathSync(fs.mkdtempSync(path.join(ROOT, '..', '..', '..', 'ztmp', 'vscode_extension_261231_rmcfollow22_order-')));
const QUEST = 'qo';
const stubbed = installVscodeStub({ workspaceFolders: [WS] });

import * as questTodo from '../../managers/questTodoManager.js';
import { groupMemberOrderAction, handleQuestTodoMessage, type TodoPageSession } from '../questTodoPanel-handler.js';
import type { PageConfirmRequest, PageHost, PageNotifyLevel } from '../../utils/pageHost.js';

after(() => {
    stubbed.restore();
    fs.rmSync(WS, { recursive: true, force: true });
});

const media = (...p: string[]): string => readFileSync(path.join(ROOT, 'media', ...p), 'utf-8');
const main = path.join(WS, '_ai', 'quests', QUEST, `todos.${QUEST}.todo.yaml`);
fs.mkdirSync(path.join(WS, '_ai', 'quests', 'other'), { recursive: true });
questTodo.createTodoInFile(path.join(WS, '_ai', 'quests', 'other', 'todos.other.todo.yaml'), { id: 'ox1_x', title: 'Other', description: 'd', status: 'not-started' } as never);

const seed: Array<[string, string, string?]> = [
    ['c1_done', 'completed'], ['a1_low', 'not-started', 'low'], ['b1_high', 'not-started', 'high'], ['k1_blk', 'not-started', 'low'],
    ['z1_none', 'not-started'], ['t1_waits', 'not-started'], ['p1_x', 'not-started'],
];
for (const [id, status, priority] of seed) {
    questTodo.createTodoInFile(main, { id, title: `T ${id}`, description: `do ${id}`, status, ...(priority ? { priority } : {}) } as never);
}
questTodo.updateTodoInFile(main, 't1_waits', { blocked_by: ['k1_blk'] } as never);
const START = ['c1_done', 'a1_low', 'b1_high', 'k1_blk', 'z1_none', 't1_waits'];
questTodo.createTodoInFile(main, { id: 'g1_grp', title: 'The group', description: 'g', status: 'group', comprised_of: [...START] } as never);
questTodo.createTodoInFile(main, { id: 'g2_foreign', title: 'With another quest', description: 'g', status: 'group', comprised_of: ['c1_done', 'p1_x', 'other/ox1_x'] } as never);
questTodo.createTodoInFile(main, { id: 'r1_phase', title: 'A phase', description: 'r', status: 'group', group_kind: 'release_phase', comprised_of: ['p1_x', 'z1_none'] } as never);

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Json = any;

/** A page session with a fake host: what is posted, noted and asked; the confirmations answer `answer.value`. */
function fakeSession(answer: { value: boolean }): { session: TodoPageSession; posted: Json[]; notes: Array<[PageNotifyLevel, string]>; confirms: PageConfirmRequest[] } {
    const posted: Json[] = [];
    const notes: Array<[PageNotifyLevel, string]> = [];
    const confirms: PageConfirmRequest[] = [];
    const host: PageHost = {
        origin: { kind: 'remote', deviceId: 'd1', deviceName: 'iPhone' },
        post: (m) => { posted.push(JSON.parse(JSON.stringify(m))); return true; },
        notify: (level, text) => { notes.push([level, text]); },
        pick: async () => undefined,
        input: async () => undefined,
        confirm: async (r) => { confirms.push(r); return answer.value; },
    };
    const session: TodoPageSession = { host, remote: true, postMessage: (m: unknown) => { posted.push(JSON.parse(JSON.stringify(m))); return true; } };
    return { session, posted, notes, confirms };
}

const order = (id = 'g1_grp'): string[] => questTodo.findTodoByIdInFile(main, id)!.comprised_of ?? [];

async function listRows(): Promise<Json[]> {
    const { session, posted } = fakeSession({ value: true });
    await handleQuestTodoMessage({ type: 'qtGetTodos', questId: QUEST, file: 'all' }, session);
    return posted.filter((m) => m.type === 'qtTodos').at(-1)!.todos;
}

function page(t: { after(fn: () => void): void }): { w: Json; posted: Json[] } {
    const dom = new JSDOM(`<body>${media('questTodoPanel', 'fragment.html')}</body>`, { runScripts: 'outside-only' });
    const w = dom.window as Json;
    t.after(() => w.close());
    const posted: Json[] = [];
    w.vscode = { postMessage: (m: Json) => posted.push(JSON.parse(JSON.stringify(m))), getState: () => undefined, setState: () => undefined };
    w.eval('var qtViewConfig = {};\n' + media('questTodoPanel', 'grouping.js') + media('questTodoPanel', 'main.js'));
    w.eval(`qtCurrentQuestId = '${QUEST}';`);
    return { w, posted };
}

const actionsOf = (root: Json, sel: string): string[] => [...root.querySelectorAll(sel)].map((b: Json) => `${b.getAttribute('data-qt-member-order')}:${b.getAttribute('data-qt-member-order-ref') ?? ''}`);

describe('todo panel: a group\'s member order', () => {
    test('GMOP-1: the list rows', async () => {
        const rows = await listRows();
        assert.deepEqual(rows.find((r) => r.id === 'g1_grp').move_members, ['a1_low', 'b1_high', 'k1_blk', 'z1_none', 't1_waits']);
        assert.deepEqual(rows.find((r) => r.id === 'g2_foreign').move_members, ['p1_x', 'other/ox1_x'], 'another quest\'s member too');
        assert.equal(rows.find((r) => r.id === 'r1_phase').move_members, undefined, 'a release phase group: none');
    });

    test('GMOP-2: the desk\'s list', async (t) => {
        const rows = await listRows();
        const { w, posted } = page(t);
        w.eval(`qtTodos = ${JSON.stringify(rows)};`);
        w.qtExpandAllGroups();
        const pane = w.document.getElementById('qt-list-pane');
        const section = (id: string): Json => [...pane.querySelectorAll('.qt-todogroup-header')].find((h: Json) => h.getAttribute('data-qt-todogroup').endsWith(id))!.nextElementSibling;
        const g1 = section('g1_grp');
        assert.deepEqual(actionsOf(g1, '.qt-member-toolbar .qt-member-order-btn'), ['sort:', 'removeCompleted:'], 'on top of the members');
        assert.deepEqual(actionsOf(g1, '.qt-todo-item .qt-member-order-btn').filter((a) => a.startsWith('top:')), ['top:a1_low', 'top:b1_high', 'top:k1_blk', 'top:z1_none', 'top:t1_waits'], 'the open member rows only');
        assert.equal(g1.querySelector('.qt-todo-item[data-qt-id="c1_done"] .qt-member-order-btn'), null, 'not on the completed member');
        assert.equal(g1.querySelectorAll('.qt-do-next-btn').length, 0, 'no Do next in a group section');
        const g2 = section('g2_foreign');
        assert.deepEqual(actionsOf(g2, '.qt-group-member-line .qt-member-order-btn'), ['top:other/ox1_x', 'topAfterBlocking:other/ox1_x'], 'another quest\'s member line');
        posted.length = 0;
        g1.querySelector('.qt-todo-item[data-qt-id="t1_waits"] .qt-member-order-btn[data-qt-member-order="topAfterBlocking"]').click();
        g1.querySelector('.qt-member-toolbar .qt-member-order-btn[data-qt-member-order="sort"]').click();
        assert.deepEqual(posted, [
            { type: 'qtGroupMemberOrder', action: 'topAfterBlocking', questId: QUEST, groupId: 'g1_grp', ref: 't1_waits' },
            { type: 'qtGroupMemberOrder', action: 'sort', questId: QUEST, groupId: 'g1_grp' },
        ], 'the row not opened: no detail request');
    });

    test('GMOP-3: the desk\'s detail', async (t) => {
        const { session, posted: hostPosted } = fakeSession({ value: true });
        await handleQuestTodoMessage({ type: 'qtGetTodo', questId: QUEST, todoId: 'g1_grp' }, session);
        const detail = hostPosted.find((m) => m.type === 'qtTodoDetail').todo;
        assert.deepEqual(detail.move_members, ['a1_low', 'b1_high', 'k1_blk', 'z1_none', 't1_waits']);
        const { w, posted } = page(t);
        w.eval(`qtTodos = ${JSON.stringify(await listRows())};`);
        w.qtRenderDetail(detail);
        const toolbar = w.document.getElementById('qt-d-member-toolbar');
        assert.deepEqual(actionsOf(toolbar, '.qt-member-order-btn'), ['sort:', 'removeCompleted:']);
        const wrap = w.document.getElementById('qt-d-comprised-wrap');
        assert.deepEqual(actionsOf(wrap, '.qt-member-order-btn').filter((a) => a.startsWith('top:')), ['top:a1_low', 'top:b1_high', 'top:k1_blk', 'top:z1_none', 'top:t1_waits']);
        posted.length = 0;
        wrap.querySelector('.qt-member-order-btn[data-qt-member-order="top"][data-qt-member-order-ref="b1_high"]').click();
        toolbar.querySelector('.qt-member-order-btn[data-qt-member-order="removeCompleted"]').click();
        assert.deepEqual(posted, [
            { type: 'qtGroupMemberOrder', action: 'top', questId: QUEST, groupId: 'g1_grp', ref: 'b1_high' },
            { type: 'qtGroupMemberOrder', action: 'removeCompleted', questId: QUEST, groupId: 'g1_grp' },
        ], 'the badge click did not navigate');
        // Reordered on the host: the shown group's detail asked again, another group's change ignored.
        posted.length = 0;
        w.qtHandleMessage({ type: 'qtGroupOrderChanged', questId: QUEST, groupId: 'g2_foreign' });
        w.qtHandleMessage({ type: 'qtGroupOrderChanged', questId: QUEST, groupId: 'g1_grp' });
        assert.deepEqual((posted as Json[]).map((m: Json) => [m.type, m.todoId]), [['qtGetTodo', 'g1_grp']]);
    });

    test('GMOP-4, GMOP-5, GMOP-6: the actions on the files', async () => {
        const answer = { value: false };
        const { session, confirms } = fakeSession(answer);
        const host = session.host;

        // Move to top: t1_waits waits for k1_blk further down, so it lands right after it.
        let r = await groupMemberOrderAction(QUEST, { action: 'top', groupId: 'g1_grp', ref: 't1_waits' }, host);
        assert.equal(r.written, true);
        assert.match(r.message!, /placed after k1_blk, which it depends on/);
        assert.deepEqual(order(), ['c1_done', 'a1_low', 'b1_high', 'k1_blk', 't1_waits', 'z1_none']);
        assert.equal(confirms.length, 0, 'a move asks nothing');

        // Sort: Cancel writes nothing; Apply writes the new order.
        r = await groupMemberOrderAction(QUEST, { action: 'sort', groupId: 'g1_grp' }, host);
        assert.deepEqual([r.written, confirms.length], [false, 1]);
        assert.match(confirms[0].text, /Now:\n1\. c1_done — T c1_done\n2\. a1_low/);
        assert.match(confirms[0].text, /New:\n1\. c1_done — T c1_done\n2\. k1_blk — T k1_blk\n3\. b1_high/);
        assert.equal(confirms[0].confirmLabel, 'Apply');
        assert.deepEqual(order(), ['c1_done', 'a1_low', 'b1_high', 'k1_blk', 't1_waits', 'z1_none'], 'Cancel: unchanged');
        answer.value = true;
        r = await groupMemberOrderAction(QUEST, { action: 'sort', groupId: 'g1_grp' }, host);
        assert.equal(r.written, true);
        assert.deepEqual(order(), ['c1_done', 'k1_blk', 'b1_high', 'a1_low', 't1_waits', 'z1_none'], 'the blocker first, then by priority; t1_waits after its blocker');
        r = await groupMemberOrderAction(QUEST, { action: 'sort', groupId: 'g1_grp' }, host);
        assert.deepEqual([r.written, confirms.length], [false, 2], 'sorted already: nothing asked');
        assert.match(r.message!, /in priority order already/);

        // Move to top after the blocking members.
        r = await groupMemberOrderAction(QUEST, { action: 'topAfterBlocking', groupId: 'g1_grp', ref: 'z1_none' }, host);
        assert.equal(r.written, true);
        assert.deepEqual(order(), ['c1_done', 'k1_blk', 'z1_none', 'b1_high', 'a1_low', 't1_waits']);
        r = await groupMemberOrderAction(QUEST, { action: 'top', groupId: 'g1_grp', ref: 'c1_done' }, host);
        assert.deepEqual([r.ok, r.written], [false, false], 'a completed member does not move');

        // Remove completed, through the message: the result is noted on the page and the list refreshed.
        answer.value = false;
        const msgSession = fakeSession(answer);
        await handleQuestTodoMessage({ type: 'qtGroupMemberOrder', action: 'removeCompleted', questId: QUEST, groupId: 'g1_grp' }, msgSession.session);
        assert.equal(msgSession.confirms.length, 1);
        assert.match(msgSession.confirms[0].title, /Remove 1 completed member from g1_grp/);
        assert.equal(order()[0], 'c1_done', 'Cancel: unchanged');
        answer.value = true;
        await handleQuestTodoMessage({ type: 'qtGroupMemberOrder', action: 'removeCompleted', questId: QUEST, groupId: 'g1_grp' }, msgSession.session);
        assert.deepEqual(order(), ['k1_blk', 'z1_none', 'b1_high', 'a1_low', 't1_waits']);
        assert.ok(questTodo.findTodoByIdInFile(main, 'c1_done'), 'the todo stays');
        assert.deepEqual(msgSession.notes.at(-1), ['info', 'g1_grp: removed c1_done.']);
        assert.deepEqual(msgSession.posted.filter((m) => m.type === 'qtRefreshRequest' || m.type === 'qtGroupOrderChanged').slice(-2), [
            { type: 'qtRefreshRequest' }, { type: 'qtGroupOrderChanged', questId: QUEST, groupId: 'g1_grp' },
        ], 'the list reloaded; the group\'s detail asked again where it is shown');

        // A release phase group is refused.
        r = await groupMemberOrderAction(QUEST, { action: 'sort', groupId: 'r1_phase' }, host);
        assert.deepEqual([r.ok, r.written], [false, false]);
        assert.match(r.message!, /release phase/);
        assert.deepEqual(order('r1_phase'), ['p1_x', 'z1_none']);
    });

    test('GMOP-7: Remove completed on a referenced group with archived, completed, open and non-ASCII members', async () => {
        const rec = path.join(WS, '_ai', 'quests', 'rec', 'todos.rec.todo.yaml');
        const archived = path.join(WS, '_ai', 'quests', 'rec', 'todos-archived.rec.todo.yaml');
        for (const [id, status] of [['cß1_done', 'completed'], ['ü1_open', 'not-started'], ['ip1_work', 'in-progress'], ['bl1_wait', 'blocked'], ['nß2_next', 'not-started']]) {
            questTodo.createTodoInFile(rec, { id, title: `T ${id}`, description: `do ${id}`, status } as never);
        }
        questTodo.createTodoInFile(archived, { id: 'ar1_old', title: 'Archived', description: 'd', status: 'completed' } as never);
        const MEMBERS = ['cß1_done', 'ü1_open', 'ar1_old', 'ip1_work', 'bl1_wait', 'gone1_x', 'nß2_next'];
        questTodo.createTodoInFile(rec, { id: 'dep1_alßi-dep-1-group', title: 'Dep group', description: 'g', status: 'group', comprised_of: [...MEMBERS] } as never);
        // The reference entry in this quest (what a partner placement writes): id and ref only.
        const doc = YAML.parseDocument(fs.readFileSync(main, 'utf8'));
        (doc.get('todos') as YAML.YAMLSeq).add(doc.createNode({ id: 'dep1_alßi-dep-1-group', ref: 'rec/dep1_alßi-dep-1-group' }));
        fs.writeFileSync(main, doc.toString());
        assert.equal(questTodo.findTodoById(QUEST, 'dep1_alßi-dep-1-group')?.recordQuest, 'rec', 'the pointer resolves');
        const recOrder = (): string[] => questTodo.findTodoByIdInFile(rec, 'dep1_alßi-dep-1-group')?.comprised_of ?? [];

        const { session, confirms } = fakeSession({ value: true });
        const r = await groupMemberOrderAction(QUEST, { action: 'removeCompleted', groupId: 'dep1_alßi-dep-1-group', running: null }, session.host);
        assert.deepEqual([r.ok, r.written], [true, true], r.message);
        assert.match(confirms[0].title, /Remove 2 completed members from dep1_alßi-dep-1-group/);
        assert.deepEqual(recOrder(), ['ü1_open', 'ip1_work', 'bl1_wait', 'gone1_x', 'nß2_next'], 'only the completed and archived members leave; the rest keep their order');
        assert.ok(questTodo.findTodoByIdInFile(rec, 'cß1_done'), 'the todo stays');
        const pointer = (YAML.parse(fs.readFileSync(main, 'utf8')).todos as Json[]).find((t) => t.id === 'dep1_alßi-dep-1-group');
        assert.deepEqual(pointer, { id: 'dep1_alßi-dep-1-group', ref: 'rec/dep1_alßi-dep-1-group' }, 'the pointer stays a pointer');

        // Again, nothing completed is left: nothing asked, nothing written.
        const again = await groupMemberOrderAction(QUEST, { action: 'removeCompleted', groupId: 'dep1_alßi-dep-1-group', running: null }, session.host);
        assert.deepEqual([again.written, confirms.length], [false, 1]);
        assert.match(again.message!, /has no completed member/);
        assert.deepEqual(recOrder(), ['ü1_open', 'ip1_work', 'bl1_wait', 'gone1_x', 'nß2_next']);
    });
});
