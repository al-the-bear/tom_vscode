/**
 * The todos page on the remote (media/questTodoPanel/main.js, style.css; the idea remote_control, part-todos), in JSDOM.
 *
 *   QTRD-1 `qtViewConfig.remote` from `__INIT__`: the page listens itself, the body is marked, it asks nothing of the
 *          edit form (templates, roles, profiles, aspects) nor the Done notification; `?todo=` asks the pending select
 *   QTRD-2 the read-only detail: no edit form, always the three status buttons (the todo's own status greyed out and
 *          sending nothing), each posting its message with the shown status as `expectStatus`; a stale refusal reloads
 *          the list
 *   QTRD-3 the decision answer fields: typing posts `qtWriteDecision` after a pause, Answer done and Skip post theirs,
 *          read only for a todo in progress; `qtDecisionBack` asks the stored text again
 *   QTRD-4 the Queue button follows `qtQueueOpen`: a quest without an open window gets the note instead; a group todo
 *          queues its GROUP item; a todo link to another quest posts `qtOpenTodoLink`
 *   QTRD-5 the stylesheet: the desk-only controls hidden, one column under 600 px on the remote only
 *   QTRD-6 at the desk: the edit form as before, the edit form's choices asked, the toolbar's status buttons sending
 *          `expectStatus`
 *   QTRD-7 (rmcfollow4) "Add into a running or queued group…": shown on the remote (no rule hides it) and at the desk,
 *          a click posts `qtAddIntoRunningGroup` with the shown quest; hidden in the session todos' mode, posting nothing
 *   QTRD-8 (rmcfollow22) a group todo's Members on the phone: the members in order with their status, Sort by priority
 *          and Remove completed on top (Remove completed only with a completed member), the two up buttons on the
 *          movable members only, each posting `qtGroupMemberOrder`; the message is allowed from the phone; a release
 *          phase group shows no order buttons
 */

/* eslint-disable @typescript-eslint/naming-convention -- todo YAML keys */
import test, { describe } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { JSDOM } from 'jsdom';

import { QUEST_TODO_REMOTE_MESSAGES } from '../questTodoRemote.js';

function media(...parts: string[]): string {
    return readFileSync(join(__dirname, '..', '..', '..', 'media', ...parts), 'utf-8');
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Win = any;

function setup(t: { after(fn: () => void): void }, remote: Record<string, unknown> | undefined): { w: Win; posted: Array<Record<string, unknown>> } {
    const dom = new JSDOM(`<body>${media('questTodoPanel', 'fragment.html')}</body>`, { runScripts: 'outside-only' });
    const w = dom.window as Win;
    t.after(() => w.close());
    const posted: Array<Record<string, unknown>> = [];
    w.vscode = { postMessage: (m: Record<string, unknown>) => posted.push(JSON.parse(JSON.stringify(m))), getState: () => undefined, setState: () => undefined };
    if (remote) {
        w.__INIT__ = { qtViewConfig: { mode: 'default', remote: true, scopeInstance: 'remote', ...remote } };
        w.eval(media('questTodoPanel', 'grouping.js') + media('questTodoPanel', 'main.js'));
    } else {
        w.eval('var qtViewConfig = {};\n' + media('questTodoPanel', 'grouping.js') + media('questTodoPanel', 'main.js'));
    }
    return { w, posted };
}

const types = (posted: Array<Record<string, unknown>>): string[] => posted.map((m) => String(m.type));
const tick = (ms = 20): Promise<void> => new Promise((r) => setTimeout(r, ms));

const decisionTodo = {
    id: 'd1', title: 'Pick a store', status: 'decision-needed', priority: 'high', description: 'Which one', notes: 'n',
    decisions: [{ summary: 'Which store', decision_needed: '(a) or (b)', decision: '' }],
    references: [{ path: 'doc/guide.md' }],
};

describe('the todos page on the remote', () => {
    test('QTRD-1: the remote mode starts', async (t) => {
        const { w, posted } = setup(t, { questId: 'q1', select: 'd1' });
        assert.ok(w.document.body.classList.contains('qt-remote'));
        const sent = types(posted);
        assert.ok(sent.includes('qtInitConfig') && sent.includes('qtGetQuests') && sent.includes('qtGetScope'));
        for (const desk of ['qtGetTemplates', 'qtGetRoles', 'qtGetProfiles', 'qtGetAspects', 'qtGetDoneNotification']) {
            assert.ok(!sent.includes(desk), `${desk} not asked`);
        }
        assert.ok(sent.includes('qtGetPendingSelect'), '?todo= opens the todo');
        // The page listens itself: a message reaches qtHandleMessage.
        w.postMessage({ type: 'qtQueueOpen', quests: ['q1'] }, '*');
        await tick();
        assert.deepEqual(JSON.parse(JSON.stringify(w.eval('qtQueueOpenQuests'))), ['q1']);
    });

    test('QTRD-2: the read-only detail and its status buttons', async (t) => {
        const { w, posted } = setup(t, { questId: 'q1' });
        w.eval("qtCurrentQuestId = 'q1'; qtSelectedTodoId = 'd1';");
        w.qtRenderDetail(decisionTodo);
        const pane = w.document.getElementById('qt-detail-pane');
        assert.equal(pane.querySelector('.qt-detail-form'), null, 'no edit form');
        assert.ok(w.document.body.classList.contains('qt-remote-detail-open'));
        const labels = (): string[] => [...pane.querySelectorAll('.qt-remote-status-btn')].map((b: Win) => b.textContent.trim());
        assert.deepEqual(labels(), ['Complete', 'Cancel', 'Not started']);
        pane.querySelector('.qt-remote-status-btn').click();
        assert.deepEqual(posted.filter((m) => m.type === 'qtCompleteTodo').map((m) => [m.todoId, m.expectStatus, m.questId]), [['d1', 'decision-needed', 'q1']]);
        // Always the same three buttons; the todo's own status greyed out and not clickable (rmcfollow3).
        const disabled = (): string[] => [...pane.querySelectorAll('.qt-remote-status-btn')].filter((b: Win) => b.disabled).map((b: Win) => b.textContent.trim());
        assert.deepEqual(disabled(), [], 'a decision-needed todo: none is its status');
        w.qtRenderDetail({ id: 'c1', title: 'Done', status: 'completed' });
        assert.deepEqual(labels(), ['Complete', 'Cancel', 'Not started']);
        assert.deepEqual(disabled(), ['Complete']);
        w.qtRenderDetail({ id: 'n1', title: 'New', status: 'not-started' });
        assert.deepEqual(labels(), ['Complete', 'Cancel', 'Not started']);
        assert.deepEqual(disabled(), ['Not started']);
        const current = pane.querySelector('.qt-remote-status-current');
        assert.equal(current.getAttribute('title'), 'It is not-started already');
        posted.length = 0;
        current.click();
        assert.deepEqual(types(posted), [], 'the greyed-out button sends nothing');
        posted.length = 0;
        w.postMessage({ type: 'qtStatusResult', success: false, stale: true, wasStack: false }, '*');
        await tick();
        assert.ok(types(posted).includes('qtGetTodos'), 'a stale refusal reloads the list');
        assert.ok(types(posted).includes('qtGetTodo'), 'and the detail');
    });

    test('QTRD-3: the decision answer fields', async (t) => {
        const { w, posted } = setup(t, { questId: 'q1' });
        w.eval("qtCurrentQuestId = 'q1'; qtSelectedTodoId = 'd1';");
        w.qtRenderDetail(decisionTodo);
        const area = w.document.querySelector('.qt-remote-decision-answer');
        assert.equal(area.readOnly, false);
        area.value = '(b) because';
        area.dispatchEvent(new w.Event('input'));
        assert.equal(posted.filter((m) => m.type === 'qtWriteDecision').length, 0, 'debounced');
        await tick(700);
        assert.deepEqual(posted.filter((m) => m.type === 'qtWriteDecision').map((m) => [m.questId, m.todoId, m.index, m.text]), [['q1', 'd1', 0, '(b) because']]);
        w.document.getElementById('qt-remote-answer-done').click();
        w.document.getElementById('qt-remote-skip').click();
        assert.deepEqual(posted.filter((m) => m.type === 'qtReleaseDecisions' || m.type === 'qtSkipDecisions').map((m) => [m.type, m.todoId]), [['qtReleaseDecisions', 'd1'], ['qtSkipDecisions', 'd1']]);
        posted.length = 0;
        w.postMessage({ type: 'qtDecisionBack', questId: 'q1', todoId: 'd1' }, '*');
        await tick();
        assert.ok(types(posted).includes('qtGetTodo'), 'the stored text asked again');
        w.qtRenderDetail({ ...decisionTodo, status: 'in-progress' });
        assert.equal(w.document.querySelector('.qt-remote-decision-answer').readOnly, true);
        assert.equal(w.document.getElementById('qt-remote-answer-done'), null);
        // A reference: the remote MD Browser page through the bridge.
        posted.length = 0;
        w.qtRenderDetail(decisionTodo);
        w.document.querySelector('.qt-remote-ref').click();
        assert.deepEqual(posted.filter((m) => m.type === 'qtOpenInEditor'), [{ type: 'qtOpenInEditor', path: 'doc/guide.md' }]);
    });

    test('QTRD-4: the Queue button and todo links', async (t) => {
        const { w, posted } = setup(t, { questId: 'q1' });
        w.eval("qtCurrentQuestId = 'q1'; qtSelectedTodoId = 'n1';");
        w.qtRenderDetail({ id: 'n1', title: 'New', status: 'not-started' });
        assert.ok(w.document.getElementById('qt-remote-queue-btn'), 'not told yet: shown');
        w.postMessage({ type: 'qtQueueOpen', quests: ['q2'] }, '*');
        await tick();
        assert.equal(w.document.getElementById('qt-remote-queue-btn'), null);
        assert.equal(w.document.querySelector('.qt-remote-queue-note').textContent, 'open a window of q1 to queue');
        w.postMessage({ type: 'qtQueueOpen', quests: ['q1', 'q2'] }, '*');
        await tick();
        w.document.getElementById('qt-remote-queue-btn').click();
        w.qtRenderDetail({ id: 'g1', title: 'Group', status: 'group', comprised_of: ['n1'] });
        w.document.getElementById('qt-remote-queue-btn').click();
        assert.deepEqual(posted.filter((m) => String(m.type).startsWith('qtQueue')).map((m) => [m.type, m.questId, m.todoId]), [['qtQueueAsTodoItem', 'q1', 'n1'], ['qtQueueTodoGroup', 'q1', 'g1']]);
        posted.length = 0;
        w.qtGoToTodoRef('q2/z1', 'q1');
        assert.deepEqual(posted, [{ type: 'qtOpenTodoLink', questId: 'q2', todoId: 'z1' }]);
    });

    test('QTRD-5: the stylesheet', () => {
        const css = media('questTodoPanel', 'style.css');
        for (const id of ['#qt-btn-add-todo', '#qt-btn-send-chat', '#qt-btn-popout', '#qt-template-btn', '#qt-done-notification', '#qt-btn-complete']) {
            assert.match(css, new RegExp(`body\\.qt-remote ${id}[,\\s]`), `${id} hidden on the remote`);
        }
        const narrow = css.slice(css.indexOf('@media (max-width: 600px)'));
        assert.match(narrow, /body\.qt-remote \.qt-split \{ flex-direction: column; \}/);
        assert.match(narrow, /body\.qt-remote\.qt-remote-detail-open \.qt-list-pane \{ display: none; \}/);
        const block = narrow.slice(0, narrow.indexOf('\n}\n') + 2);
        for (const line of block.split('\n').filter((l) => l.includes('{') && !l.startsWith('@media'))) {
            assert.match(line.trim(), /^body\.qt-remote/, `a narrow rule of the remote only: ${line}`);
        }
    });

    test('QTRD-7: add into a running or queued group', (t) => {
        const css = media('questTodoPanel', 'style.css');
        assert.doesNotMatch(css, /body\.qt-remote #qt-btn-add-into-group/, 'not hidden on the remote');
        const { w, posted } = setup(t, { questId: 'q1' });
        const btn = w.document.getElementById('qt-btn-add-into-group');
        assert.ok(btn, 'the toolbar button');
        assert.notEqual(btn.style.display, 'none');
        w.eval("qtCurrentQuestId = 'q1';");
        posted.length = 0;
        btn.click();
        assert.deepEqual(posted, [{ type: 'qtAddIntoRunningGroup', questId: 'q1' }]);
        const desk = setup(t, undefined);
        desk.w.eval("qtCurrentQuestId = 'q2';");
        desk.posted.length = 0;
        desk.w.document.getElementById('qt-btn-add-into-group').click();
        assert.deepEqual(desk.posted, [{ type: 'qtAddIntoRunningGroup', questId: 'q2' }], 'at the desk too');
        // The session todos: no groups of a quest there.
        const dom = new JSDOM(`<body>${media('questTodoPanel', 'fragment.html')}</body>`, { runScripts: 'outside-only' });
        const sw = dom.window as Win;
        t.after(() => sw.close());
        const sposted: Array<Record<string, unknown>> = [];
        sw.vscode = { postMessage: (m: Record<string, unknown>) => sposted.push(m), getState: () => undefined, setState: () => undefined };
        sw.eval('var qtViewConfig = { mode: "session" };\n' + media('questTodoPanel', 'grouping.js') + media('questTodoPanel', 'main.js'));
        const sbtn = sw.document.getElementById('qt-btn-add-into-group');
        assert.equal(sbtn.style.display, 'none', 'hidden for session todos');
        sposted.length = 0;
        sbtn.click();
        assert.deepEqual(types(sposted), [], 'and it posts nothing');
    });

    test('QTRD-8: a group todo\'s members on the phone', (t) => {
        assert.ok(QUEST_TODO_REMOTE_MESSAGES.includes('qtGroupMemberOrder'), 'allowed from the phone');
        const { w, posted } = setup(t, { questId: 'q1' });
        w.eval("qtCurrentQuestId = 'q1'; qtSelectedTodoId = 'g1';");
        const members = [
            { ref: 'm1', title: 'Done', status: 'completed', found: true },
            { ref: 'm2', title: 'Running', status: 'in-progress', found: true },
            { ref: 'm3', title: 'Open', status: 'not-started', found: true },
            { ref: 'q2/x1', title: 'Foreign', status: 'not-started', found: true },
        ];
        w.qtRenderDetail({ id: 'g1', title: 'Group', status: 'group', comprised_of: members.map((m) => m.ref), group_members: members, move_members: ['m3', 'q2/x1'] });
        const box = w.document.getElementById('qt-remote-members');
        assert.ok(box, 'the Members section');
        assert.match(box.querySelector('summary').textContent, /Members \(1\/4 done\)/);
        assert.deepEqual([...box.querySelectorAll('.qt-remote-member .tid')].map((e: Win) => e.textContent), ['m1', 'm2', 'm3', 'q2/x1']);
        const actions = (sel: string): string[] => [...box.querySelectorAll(sel)].map((b: Win) => `${b.getAttribute('data-qt-member-order')}:${b.getAttribute('data-qt-member-order-ref') ?? ''}`);
        assert.deepEqual(actions('.qt-member-toolbar .qt-member-order-btn'), ['sort:', 'removeCompleted:']);
        assert.deepEqual(actions('.qt-remote-member .qt-member-order-btn'), ['top:m3', 'topAfterBlocking:m3', 'top:q2/x1', 'topAfterBlocking:q2/x1'], 'open, not running members only');
        posted.length = 0;
        box.querySelector('.qt-member-order-btn[data-qt-member-order="topAfterBlocking"][data-qt-member-order-ref="q2/x1"]').click();
        box.querySelector('.qt-member-toolbar .qt-member-order-btn[data-qt-member-order="sort"]').click();
        assert.deepEqual(posted, [
            { type: 'qtGroupMemberOrder', action: 'topAfterBlocking', questId: 'q1', groupId: 'g1', ref: 'q2/x1' },
            { type: 'qtGroupMemberOrder', action: 'sort', questId: 'q1', groupId: 'g1' },
        ]);
        w.qtRenderDetail({ id: 'g2', title: 'Open', status: 'group', comprised_of: ['m3'], group_members: [members[2]], move_members: ['m3'] });
        assert.deepEqual([...w.document.querySelectorAll('#qt-remote-members .qt-member-toolbar .qt-member-order-btn')].map((b: Win) => b.getAttribute('data-qt-member-order')), ['sort'], 'no completed member: no Remove completed');
        w.qtRenderDetail({ id: 'p1', title: 'Phase', status: 'group', group_kind: 'release_phase', comprised_of: ['m3'], group_members: [members[2]] });
        assert.equal(w.document.querySelectorAll('#qt-remote-members .qt-member-order-btn').length, 0, 'a release phase: no order buttons');
    });

    test('QTRD-6: at the desk as before', (t) => {
        const { w, posted } = setup(t, undefined);
        assert.ok(!w.document.body.classList.contains('qt-remote'));
        for (const desk of ['qtGetTemplates', 'qtGetRoles', 'qtGetProfiles', 'qtGetAspects', 'qtGetDoneNotification']) {
            assert.ok(types(posted).includes(desk), `${desk} asked`);
        }
        w.qtRenderDetail({ id: 'n1', title: 'New', status: 'not-started' });
        assert.ok(w.document.querySelector('#qt-detail-pane .qt-detail-form'), 'the edit form');
        assert.equal(w.document.querySelector('.qt-remote-detail'), null);
        w.eval("qtTodos = [{ id: 'n1', title: 'New', status: 'not-started', sourceFile: 'todos.q1.todo.yaml' }]; qtCurrentQuestId = 'q1'; qtSelectedTodoId = 'n1'; qtDetailTodo = null; qtUpdateArchiveButtons();");
        posted.length = 0;
        w.document.getElementById('qt-btn-cancel').click();
        assert.deepEqual(posted.map((m) => [m.type, m.todoId, m.expectStatus]), [['qtCancelTodo', 'n1', 'not-started']]);
    });
});
