/**
 * The queue item header's chips (rmcfollow18; media/shared/queueEntryRenderFunctions.js, queueEntryStyles.css): no
 * chip repeats what the item's body or another chip shows, and no chip pushes the header out of shape.
 *
 * Every item kind, checked for chips that repeat (the right-hand chips: from, notification, run, after reload, todos;
 * the badges after the status label):
 *
 * | Kind | Header chips | Dropped, and why |
 * | --- | --- | --- |
 * | prompt (plain) | status, profile, session, role, run, `todos …` when it names todos | nothing; a long `todos` chip shows its first id `+N more` |
 * | iteration (repeat count) | `[MP i/n]`, run | nothing |
 * | todo (TODO item) | `todo <id>`, run | the `todos` chip (the walk label names the todo) |
 * | group walk | `todo group <id>`, `[<member>]`, run | the `todos` chip (the member list); `[<member>]` while the member list marks it → being sent |
 * | prefix walk | `todos <prefix>*`, `[<todo>]`, run | as the group walk |
 * | process item (todo, group or prompt process) | Open process, run | the `todos` chip and the `[⚙ <todo>: <position>]` badge: the process tree under the header names the process, its todo or group and its position; without a tree a short `todo <id>` chip, without a todo `todos (N)` |
 * | chat entry | `[<source>]`, session, run | nothing |
 * | control item | `[<control label>]`, what it waits for, run | nothing |
 * | done notification | `notification of <id>` or `notification waits in <quest>`, run | nothing |
 * | from another quest | `from <quest>`, run | nothing |
 * | after reload | `after reload`, run | nothing |
 * | waiting (a limit) | status `WAITING … FOR <reset>`, run | nothing |
 *
 * USER NOTIFICATIONS renders only an item's asks (renderItemAsks), no item header; the remote queue page loads the
 * queue editor's page with these styles (and phone.css).
 *
 *   QH-1 a process item over a group with its process tree: no member chip, no process badge; Open process stays
 *   QH-2 a process item over one todo with its tree: no todo chip
 *   QH-3 a process item without a tree: `todo <id>` with the whole pattern in the tooltip; without a todo `todos (N)`
 *   QH-4 a plain item with 11 ids: the first id `+10 more`, every id in the tooltip
 *   QH-5 a plain item with 2 ids: `todos x1,x2` as before
 *   QH-6 a group walk whose member list marks the member being sent: no `[<member>]` badge
 *   QH-7 one case per item kind: its header chips as the table says
 *   QH-9 (ctrlstuck1) a silence control item waiting for 11 windows: its badge and wait text cut to the chip room (the
 *         ellipsis class), every window in the wait's tooltip, the trash, file and position kept (never shrinking);
 *         its body lists the 11 windows with their marks, folded to one line
 *   QH-8 the layout: every chip carries the ellipsis class and no chip text is longer than the cut-off (long names
 *        cut with … and the full text in the tooltip); the styles cut chips with an ellipsis and let the header wrap
 *        to a second row only at narrow widths
 */

import test, { describe } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { JSDOM } from 'jsdom';

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Win = any;

const media = (...parts: string[]): string => readFileSync(join(__dirname, '..', '..', '..', 'media', ...parts), 'utf-8');

function editor(t: { after(fn: () => void): void }, items: unknown[], run = 'default'): Win {
    const html = media('queueEditor', 'index.html').replace(/<script[\s\S]*?<\/script>/g, '');
    const dom = new JSDOM(html, { runScripts: 'outside-only' });
    const w = dom.window as Win;
    t.after(() => w.close());
    w.acquireVsCodeApi = () => ({ postMessage: () => undefined, setState: () => undefined, getState: () => ({}) });
    w.__INIT__ = { state: { items, autoSend: false, processRuns: ['default', run], currentRun: run }, queueDefaultPickerHtml: '', addFormPickerHtml: '' };
    w.eval([media('shared', 'queueEntryUtils.js'), media('shared', 'queueEntryRenderFunctions.js'), media('shared', 'queueEntryMessageHandlers.js'), media('queueEditor', 'main.js')].join('\n;\n'));
    return w;
}

const base = { type: 'normal', template: '(None)', createdAt: '2026-12-30T07:38:12.000Z', run: 'default', originalText: 'x', expandedText: 'x' };
const GROUP = 'diskcare_alßh-mbp-disk-stops-filling';
const MEMBERS = Array.from({ length: 10 }, (_, i) => `diskcare${i + 1}_alßh-step-${i + 1}`);
const PATTERN = [GROUP, ...MEMBERS].join(',');
const tree = (todo: string) => ({ header: { processName: 'Group main', todo: `al_the_bear/${todo}`, position: 'Work › Member', prompts: 2 }, nodes: [], prompts: {}, currentPath: ['Work'] });
const stateOf = (todo: string) => ({ todoId: todo, process: 'group_main', owner: '', text: 'Work › Member', light: 'running' });

const rowOf = (w: Win, id: string): Win => [...w.document.querySelectorAll('#queueList .queue-item')].find((e: Win) => e.getAttribute('data-qid') === id);
const header = (w: Win, id: string): Win => rowOf(w, id).querySelector('.status-bar');
const chips = (w: Win, id: string): string[] => [...header(w, id).querySelectorAll('.queue-from-chip')].map((c: Win) => c.textContent.trim());

describe('the queue item header (rmcfollow18)', () => {
    test('QH-1: a process item over a group', (t) => {
        const item = { ...base, id: 'pg', status: 'sending', process: { id: 'group_main', todo: `al_the_bear/${GROUP}` }, todoIdPattern: PATTERN, processTree: tree(GROUP), processState: stateOf(GROUP) };
        const w = editor(t, [item]);
        assert.equal(header(w, 'pg').querySelector('.queue-todo-chip'), null, 'no member chip');
        assert.doesNotMatch(header(w, 'pg').textContent, /diskcare1_/, 'no member id in the header');
        assert.equal(header(w, 'pg').querySelector('.process-state'), null, 'the process tree shows the todo and the position');
        assert.ok(header(w, 'pg').querySelector('.process-open'), 'Open process stays');
        assert.match(rowOf(w, 'pg').querySelector('.pt-header').textContent, new RegExp(`Group main on ${GROUP}`), 'the body names the group');
    });

    test('QH-2: a process item over one todo', (t) => {
        const todo = 'tj1_alßh-one';
        const w = editor(t, [{ ...base, id: 'pt', status: 'pending', process: { id: 'todo_main', todo: `al_the_bear/${todo}` }, todoIdPattern: todo, processTree: tree(todo) }]);
        assert.equal(header(w, 'pt').querySelector('.queue-todo-chip'), null);
        assert.doesNotMatch(header(w, 'pt').textContent, /tj1_/);
    });

    test('QH-3: a process item without its tree', (t) => {
        const w = editor(t, [
            { ...base, id: 'pn', status: 'pending', process: { id: 'group_main', todo: `al_the_bear/${GROUP}` }, todoIdPattern: PATTERN },
            { ...base, id: 'pc', status: 'pending', process: { id: 'prompt_main' }, todoIdPattern: 'a1,a2,a3' },
        ]);
        const short = header(w, 'pn').querySelector('.queue-todo-chip');
        assert.match(short.textContent, /^todo diskcare_al/, 'a short reference to the group');
        assert.doesNotMatch(short.textContent, /diskcare1_/);
        for (const id of [GROUP, ...MEMBERS]) { assert.ok(short.getAttribute('title').includes(id), `${id} in the tooltip`); }
        const counted = header(w, 'pc').querySelector('.queue-todo-chip');
        assert.equal(counted.textContent, 'todos (3)');
        assert.match(counted.getAttribute('title'), /a1, a2, a3/);
    });

    test('QH-4: a plain item with 11 ids', (t) => {
        const ids = Array.from({ length: 11 }, (_, i) => `x${String(i + 1).padStart(2, '0')}`);
        const w = editor(t, [{ ...base, id: 'p11', status: 'staged', todoIdPattern: ids.join(',') }]);
        const chip = header(w, 'p11').querySelector('.queue-todo-chip');
        assert.equal(chip.textContent, 'todos x01 +10 more');
        for (const id of ids) { assert.ok(chip.getAttribute('title').includes(id), id); }
    });

    test('QH-5: a plain item with 2 ids', (t) => {
        const w = editor(t, [{ ...base, id: 'p2', status: 'staged', todoIdPattern: 'x1,x2' }]);
        assert.equal(header(w, 'p2').querySelector('.queue-todo-chip').textContent, 'todos x1,x2');
    });

    test('QH-6: a group walk whose member list shows the member being sent', (t) => {
        const members = [{ id: 'b1', title: 'B1', status: 'in-progress', marker: 'sending' }, { id: 'b2', title: 'B2', status: 'not-started', marker: 'todo', checked: true }];
        const w = editor(t, [
            { ...base, id: 'gw', status: 'sending', itemKind: 'group', repeatCount: 'group:q1/g1', repeatTodoId: 'b1', todoIdPattern: 'g1,b1,b2', groupMembers: members },
            { ...base, id: 'gx', status: 'sending', itemKind: 'group', repeatCount: 'group:q1/g2', repeatTodoId: 'c1', todoIdPattern: 'g2,c1' },
        ]);
        assert.equal(header(w, 'gw').querySelector('.walk-info').textContent, 'todo group g1');
        assert.doesNotMatch(header(w, 'gw').textContent, /\[b1\]/, 'the member list marks it → being sent');
        assert.match(header(w, 'gx').textContent, /\[c1\]/, 'without a list it names the todo being worked on');
    });

    test('QH-7: every item kind', (t) => {
        const w = editor(t, [
            { ...base, id: 'k-prompt', status: 'pending' },
            { ...base, id: 'k-iter', status: 'pending', repeatCount: 3 },
            { ...base, id: 'k-todo', status: 'pending', itemKind: 'todo', repeatCount: 'todo:q1/t1', todoIdPattern: 't1' },
            { ...base, id: 'k-prefix', status: 'pending', itemKind: 'prefix', repeatCount: 'ww*', todoIdPattern: 'ww*' },
            { ...base, id: 'k-chat', status: 'chat-sent', chatSource: 'chat panel' },
            { ...base, id: 'k-control', status: 'pending', controlLabel: 'CONTROL · PAUSE RUN r2', controlKind: 'run-pause' },
            { ...base, id: 'k-note', status: 'pending', notificationOf: 'abcdef1234567890' },
            { ...base, id: 'k-waits', status: 'sent', doneNotificationPosted: { quest: 'tom_core', run: 'default', waiting: true } },
            { ...base, id: 'k-from', status: 'pending', from: { quest: 'al_the_bear', sentAt: '2026-12-30T07:00:00Z' } },
            { ...base, id: 'k-reload', status: 'pending', reloadPrompt: true },
            { ...base, id: 'k-wait', status: 'waiting', waitingResetLabel: '12:00' },
        ]);
        assert.deepEqual(chips(w, 'k-prompt'), ['run default']);
        assert.match(header(w, 'k-iter').innerHTML, /\[MP /);
        assert.deepEqual(chips(w, 'k-iter'), ['run default']);
        assert.equal(header(w, 'k-todo').querySelector('.walk-info').textContent, 'todo t1');
        assert.deepEqual(chips(w, 'k-todo'), ['run default'], 'no todos chip beside the walk label');
        assert.equal(header(w, 'k-prefix').querySelector('.walk-info').textContent, 'todos ww*');
        assert.deepEqual(chips(w, 'k-prefix'), ['run default']);
        assert.match(header(w, 'k-chat').querySelector('.chat-source-chip').textContent, /\[chat panel\]/);
        assert.deepEqual(chips(w, 'k-chat'), ['run default']);
        assert.match(header(w, 'k-control').querySelector('.control-badge').textContent, /PAUSE RUN r2/);
        assert.deepEqual(chips(w, 'k-control'), ['run default']);
        assert.deepEqual(chips(w, 'k-note'), ['notification of abcdef12', 'run default']);
        assert.deepEqual(chips(w, 'k-waits'), ['notification waits in tom_core', 'run default']);
        assert.deepEqual(chips(w, 'k-from'), ['from al_the_bear', 'run default']);
        assert.deepEqual(chips(w, 'k-reload'), ['run default', 'after reload']);
        assert.match(header(w, 'k-wait').textContent, /WAITING .*FOR 12:00/);
        assert.deepEqual(chips(w, 'k-wait'), ['run default']);
    });

    test('QH-8: the layout', (t) => {
        const longQuest = 'a_quest_with_a_very_long_name_that_goes_on_and_on';
        const longRun = 'rel-tom_secrets_manager-1_2_3-with-a-long-tail';
        const w = editor(t, [
            { ...base, id: 'l1', status: 'pending', run: longRun, from: { quest: longQuest }, todoIdPattern: PATTERN, reloadPrompt: true },
            { ...base, id: 'l2', status: 'pending', run: longRun, todoIdPattern: 'a_single_todo_id_that_is_longer_than_the_cut_off_x1' },
        ], longRun);
        const max = w.QUEUE_CHIP_MAX_CHARS as number;
        assert.ok(max >= 20 && max <= 60, `one cut-off constant (${max})`);
        for (const id of ['l1', 'l2']) {
            for (const chip of header(w, id).querySelectorAll('.queue-from-chip')) {
                assert.ok(chip.classList.contains('chip-ellipsis'), `${chip.textContent}: the ellipsis class`);
                assert.ok(chip.textContent.trim().length <= max, `${chip.textContent}: at most ${max} characters`);
            }
        }
        const from = [...header(w, 'l1').querySelectorAll('.queue-from-chip')].find((c: Win) => c.textContent.startsWith('from')) as Win;
        assert.match(from.textContent, /…$/, 'cut with …');
        assert.ok(from.getAttribute('title').includes(longQuest), 'the full name in the tooltip');
        const run = header(w, 'l1').querySelector('.queue-run-chip');
        assert.ok(run.getAttribute('title').includes(longRun), 'the run\'s full name in the tooltip');
        assert.match(header(w, 'l1').querySelector('.queue-todo-chip').textContent, /^todos diskcare_al.*\+10 more$/);
        assert.ok(header(w, 'l1').querySelector('.status-pos'), 'position, time and live trail kept together');
        const css = media('shared', 'queueEntryStyles.css');
        const rule = /\.chip-ellipsis\s*\{([^}]*)\}/.exec(css)?.[1] ?? '';
        for (const decl of [/max-width:/, /overflow:\s*hidden/, /text-overflow:\s*ellipsis/, /white-space:\s*nowrap/]) { assert.match(rule, decl); }
        assert.match(css, /\.status-pos\s*\{[^}]*flex-shrink:\s*0/, 'the position never shrinks out of view');
        assert.match(css, /@media \(max-width: \d+px\)\s*\{[^@]*\.status-bar\s*\{[^}]*flex-wrap:\s*wrap/, 'a second row only at narrow widths');
    });

    test('QH-9: a control item waiting for 11 windows', (t) => {
        const quests = ['ai_runtime', 'al_the_bear', 'build_tom', 'tom_core', 'tom_deploy', 'tom_forge', 'tom_secrets_manager', 'tom_specs', 'tom_uam', 'webwork', 'tom_lint'];
        const progress = quests.map((q, i) => (i < 9 ? { to: `quest ${q}`, label: `the window of ${q}`, state: 'confirmed', window: `w-${i}`, at: '2026-12-31T14:40:20Z' } : { to: `quest ${q}`, label: `the window of ${q}`, state: 'waiting' }));
        const item = {
            ...base, id: 'ctl', status: 'sending', run: 'another', controlKind: 'silence', controlLabel: 'CONTROL · SILENCE the workspace (interrupt all, automatic sources held)',
            control: { kind: 'silence' }, controlWait: 'waiting for the window of webwork, the window of tom_lint to confirm', controlProgress: progress,
        };
        const w = editor(t, [item], 'another');
        const max = w.QUEUE_CHIP_MAX_CHARS as number;
        const badge = header(w, 'ctl').querySelector('.control-badge');
        const wait = header(w, 'ctl').querySelector('.control-wait');
        for (const el of [badge, wait]) {
            assert.ok(el.classList.contains('chip-ellipsis'), `${el.className}: the ellipsis class`);
            assert.ok(el.textContent.length <= max, `${el.textContent}: at most ${max} characters`);
        }
        assert.match(badge.getAttribute('title'), /CONTROL · SILENCE the workspace \(interrupt all, automatic sources held\)/, 'the full label in the tooltip');
        for (const q of quests) { assert.ok(wait.getAttribute('title').includes(`the window of ${q}`), `${q} in the wait's tooltip`); }
        assert.ok(header(w, 'ctl').querySelector('.status-icons .codicon-trash'), 'the trash is there');
        assert.ok(header(w, 'ctl').querySelector('.status-icons .codicon-go-to-file'), 'the file button is there');
        assert.ok(header(w, 'ctl').querySelector('.status-pos'));
        assert.match(media('shared', 'queueEntryStyles.css'), /\.status-icons \{[^}]*flex-shrink: 0;/, 'the status line\'s buttons never shrink out of view');
        const body = rowOf(w, 'ctl').querySelector('.control-progress');
        assert.match(body.querySelector('.gm-head-label').textContent, /^Windows \(11\): 9 confirmed, 2 waiting$/);
        const rows = [...body.querySelectorAll('.cp-row')];
        assert.equal(rows.length, 11, 'every window listed');
        assert.deepEqual([rows[0].querySelector('.cp-mark').textContent, rows[10].querySelector('.cp-mark').textContent], ['✓', '…']);
        assert.match(rows[0].textContent, /the window of ai_runtime answered by window w-0 at 14:40/);
        const folded = w.document.createElement('div');
        folded.innerHTML = w.renderControlProgress(item, false);
        assert.equal(folded.textContent, 'Windows (11): 9 confirmed, 2 waiting', 'folded: one line');
    });
});
