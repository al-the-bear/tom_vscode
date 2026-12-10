/**
 * The nested display of a process item (collab_execution 04_cex5): the model (utils/processTreeView.ts) drawn by
 * media/shared/queueEntryRenderFunctions.js renderProcessTree in the Prompt Queue editor.
 *
 *   PT-1 the current path is open: release todo → release phase todo → group → todo → the running step
 *   PT-2 a finished todo is folded to one line, its prompts inside
 *   PT-3 a release todo with two release phase todos: the item runs the first (its release todo the context above
 *        it, the other release phase todo at its place), the running one open, the next greyed and never expanded
 *   PT-4 a hold member of another quest at its place with its quest and status, never expanded into steps
 *   PT-5 a child under the prompt that queued it; what ran between prompts; a decision
 *   PT-6 the hold: in the header and at the running step
 *   PT-7 the prompt / answer button: its prompt and answer go to the MD overlay
 *   PT-8 folded (the item collapsed): the header and the current path only
 *   PT-9 the header: the process, its todo (linked), the input, the position; a prompt-category process lists what it
 *        filed; no prompt text box for a process item
 *   PT-11 the header line of the settings its process applies to its run (04_cex7): settings: review no_review, leases off
 *   PT-10 + Process: the button posts addProcessItem with the tab's run; the flow picks a process the queue runs, a todo
 *        it fits and a lane other than default; a lane that follows another process asks first (Queue anyway queues,
 *        Cancel queues nothing — 02_cex2's predicate with the open process items' processes)
 */

import test, { describe } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { JSDOM } from 'jsdom';

import { validateProcessDefinition, type ProcessDefinition, type ProcessState, selectProcess } from '../processDefinition.js';
import { groupWalkOrder, type WalkRecord } from '../todoWalkOrder.js';
import { buildProcessTree, type ProcessTreeInput, type TreeTodo } from '../processTreeView.js';
import { laneProcess, type ProcessHistoryEntry } from '../processItem.js';
import { addProcessItemFlow, fittingTodos, queuedProcesses, type ProcessAddDeps } from '../../handlers/queueProcessAdd.js';
import { manualQueueWarning } from '../manualQueueWarning.js';

function readMedia(...parts: string[]): string {
    return readFileSync(join(__dirname, '..', '..', '..', 'media', ...parts), 'utf-8');
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Win = any;

function setup(t: { after(fn: () => void): void }, items: unknown[], expanded: Record<string, boolean> = {}): { w: Win; posted: unknown[] } {
    const html = readMedia('queueEditor', 'index.html').replace(/<script[\s\S]*?<\/script>/g, '');
    const dom = new JSDOM(html, { runScripts: 'outside-only' });
    const w = dom.window as Win;
    t.after(() => w.close());
    const posted: unknown[] = [];
    w.acquireVsCodeApi = () => ({ postMessage: (m: unknown) => posted.push(m), setState: () => undefined, getState: () => ({}) });
    w.__INIT__ = {
        state: { items, autoSend: true, processRuns: ['default', 'r1'], currentRun: 'r1', runQueueSettings: {}, collapsedIds: Object.entries(expanded).filter(([, open]) => !open).map(([id]) => id) },
        queueDefaultPickerHtml: '<select id="queueDefault-transport-profile"></select>',
        addFormPickerHtml: '<select id="addForm-transport-profile"></select>',
    };
    w.eval([
        readMedia('shared', 'todoLinks.js'),
        readMedia('shared', 'queueEntryUtils.js'),
        readMedia('shared', 'queueEntryRenderFunctions.js'),
        readMedia('shared', 'queueEntryMessageHandlers.js'),
        readMedia('queueEditor', 'main.js'),
    ].join('\n;\n'));
    return { w, posted };
}

const def = (raw: Record<string, unknown>): ProcessDefinition => {
    const v = validateProcessDefinition(raw);
    assert.deepEqual(v.errors, [], String(raw.id));
    return v.definition!;
};
const EXEC = { categories: ['todo-execution'] };
const DEFS = new Map([
    def({ id: 'phase_main', ...EXEC, input: { kind: 'release-todo' }, phases: [{ id: 'a', steps: [{ id: 'groups', name: 'Groups', loop: { over: 'groups', process: 'group_main' } }] }] }),
    def({ id: 'group_main', ...EXEC, input: { kind: 'group' }, phases: [{ id: 'a', steps: [{ id: 'todos', name: 'Todos', loop: { over: 'todos', process: 'todo_main' } }] }] }),
    def({ id: 'todo_main', name: 'Todo work', ...EXEC, input: { kind: 'todo' }, phases: [{ id: 'a', steps: [{ id: 's1', name: 'Implement' }, { id: 's2', name: 'Verify' }] }] }),
    def({ id: 'filer', name: 'Planner', categories: ['queued-prompt-execution'], input: { kind: 'prompt' }, phases: [{ id: 'a', steps: [{ id: 'plan', name: 'Plan' }] }] }),
].map((d) => [d.id, d]));

const RECORDS: WalkRecord[] = [
    { quest: 'q', id: 'rel', status: 'group', title: 'Release 1.0', groupKind: 'release', comprisedOf: ['rp1', 'rp2'], phases: [['rp1'], ['rp2']] },
    { quest: 'q', id: 'rp1', status: 'group', title: 'Build', groupKind: 'release_phase', comprisedOf: ['g1', 'o/og'] },
    { quest: 'q', id: 'rp2', status: 'group', title: 'Ship', groupKind: 'release_phase', comprisedOf: ['g2'] },
    { quest: 'q', id: 'g1', status: 'group', title: 'The group', comprisedOf: ['t1', 't2', 'g1_review'] },
    { quest: 'q', id: 'g2', status: 'group', comprisedOf: [] },
    { quest: 'q', id: 't1', status: 'completed', title: 'Done one' },
    { quest: 'q', id: 't2', status: 'in-progress', title: 'Running one' },
    { quest: 'q', id: 'g1_review', status: 'not-started', title: 'Review' },
    { quest: 'o', id: 'og', status: 'in-progress', title: 'Other quest group' },
];
const lookup = (quest: string, id: string) => RECORDS.find((r) => r.quest === quest && r.id === id);
const at = (d: ProcessDefinition, step: string, inputs?: Record<string, string>): ProcessState => ({ ...selectProcess(d), step, ...(inputs ? { inputs } : {}) });
const LEVELS = [
    at(DEFS.get('phase_main')!, 'groups'),
    at(DEFS.get('group_main')!, 'todos', { group: 'q/g1' }),
    at(DEFS.get('todo_main')!, 's2', { todo: 'q/t2' }),
];
const T = '2026-12-09T10:00:00.000Z';
const HISTORY: ProcessHistoryEntry[] = [
    { kind: 'prompt', at: T, position: 'todo_main:a#1/s1#1/#1', todo: 'q/t1', depth: 2, prompt: 'Implement t1.', answer: 'Done t1.' },
    { kind: 'prompt', at: T, position: 'todo_main:a#1/s1#1/#1', todo: 'q/t2', depth: 2, prompt: 'Implement t2.', answer: 'Implemented t2.', items: [{ id: 'c1', why: 'child' }] },
    { kind: 'slot', at: T, position: 'todo_main:a#1/s1#1/#1', todo: 'q/t2', depth: 2, items: [{ id: 'c1', why: 'child' }, { id: 'm1', why: 'message' }] },
];

function treeInput(extra: Partial<ProcessTreeInput> = {}): ProcessTreeInput {
    return {
        item: {
            id: 'p1', status: 'todo-blocked', process: { id: 'phase_main', todo: 'rp1' },
            processProgress: { status: 'running', prompts: 2, levels: [], history: HISTORY },
            processHold: { kind: 'decision-needed', text: 'q/t2 has open decisions', since: T },
        },
        quest: 'q',
        levels: LEVELS,
        defs: DEFS,
        todo: (ref): TreeTodo | undefined => {
            const [q, id] = ref.split('/');
            const r = lookup(q, id);
            return r ? { quest: q, id, status: r.status, ...(r.title ? { title: r.title } : {}), ...(r.groupKind ? { groupKind: r.groupKind } : {}) } : undefined;
        },
        parentOf: (ref) => (ref === 'q/rp1' || ref === 'q/rp2' ? 'q/rel' : undefined),
        walkOrder: (ref) => { const [q, id] = ref.split('/'); const r = lookup(q, id); return r ? groupWalkOrder(r, lookup) : undefined; },
        items: [{ id: 'c1', status: 'sent', originalText: 'Write the migration' }, { id: 'm1', status: 'sent', originalText: 'A message from the user' }],
        ...extra,
    };
}
const processItem = (processTree: unknown, extra: Record<string, unknown> = {}) => ({
    id: 'p1', status: 'todo-blocked', type: 'normal', template: '(None)', createdAt: T, originalText: '', expandedText: '', transport: 'anthropic', run: 'r1',
    process: { id: 'phase_main', todo: 'rp1' }, processTree, blockedOn: 'decision-needed: q/t2 has open decisions', ...extra,
});
const nodeOf = (w: Win, text: string): Win => [...w.document.querySelectorAll('.process-tree .pt-node')]
    .find((n: Win) => (n.querySelector(':scope > summary') ?? n).textContent.includes(text));

describe('the nested display of a process item', () => {
    test('PT-1..3: the current path open, a finished todo folded, the release phase todos', (t) => {
        const { w } = setup(t, [processItem(buildProcessTree(treeInput()))]);
        for (const label of ['rel — Release 1.0', 'rp1 — Build', 'g1 — The group', 't2 — Running one']) {
            const n = nodeOf(w, label);
            assert.ok(n, label);
            assert.equal(n.tagName, 'DETAILS', label);
            assert.equal(n.open, true, `${label} is open`);
            assert.ok(n.classList.contains('pt-current'), label);
        }
        const verify = nodeOf(w, 'Verify');
        assert.ok(verify.classList.contains('pt-current'), 'the running step');
        const implement = [...w.document.querySelectorAll('.pt-k-step')].find((n: Win) => n.textContent.includes('Implement') && n.closest('.pt-k-todo')?.textContent.includes('t2 — Running one'));
        assert.ok(implement.classList.contains('pt-done'));
        const t1 = nodeOf(w, 't1 — Done one');
        assert.equal(t1.tagName, 'DETAILS');
        assert.equal(t1.open, false, 'a finished todo is folded');
        assert.ok(t1.classList.contains('pt-done'));
        assert.match(t1.querySelector('.pt-children').textContent, /Done t1\./, 'its prompt inside');
        const rp2 = nodeOf(w, 'rp2 — Ship');
        assert.ok(rp2.classList.contains('pt-future'), 'the next release phase todo is greyed');
        assert.ok(rp2.classList.contains('pt-leaf'), 'and never expanded');
        assert.match(nodeOf(w, 'rel — Release 1.0').querySelector('summary .pt-kind').textContent, /release/);
        assert.equal(nodeOf(w, 'g1_review').querySelector('.pt-note').textContent, 'review', 'the review todo at the end of its group');
    });

    test('PRTR-4: a hold member of another quest', (t) => {
        const { w } = setup(t, [processItem(buildProcessTree(treeInput()))]);
        const og = w.document.querySelector('.process-tree .pt-k-hold-member');
        assert.match(og.textContent, /^hold member og/);
        assert.ok(og.classList.contains('pt-k-hold-member'));
        assert.ok(og.classList.contains('pt-leaf'), 'never expanded into steps');
        assert.equal(og.querySelector('.pt-note').textContent, 'quest o');
        assert.equal(og.querySelector('.pt-status').textContent, 'in-progress');
    });

    test('PRTR-5: a child, what ran between prompts, a decision', (t) => {
        const history = [...HISTORY, { kind: 'decision' as const, at: T, position: 'todo_main:a#1/s1#1/#1', todo: 'q/t2', depth: 2, text: 'confirm — now at Verify' }];
        const input = treeInput();
        input.item.processProgress = { ...input.item.processProgress!, history };
        const { w } = setup(t, [processItem(buildProcessTree(input))]);
        const prompt = [...w.document.querySelectorAll('.pt-k-prompt')].find((n: Win) => n.textContent.includes('Implemented t2.'));
        assert.ok(prompt);
        const child = prompt.querySelector('.pt-k-item');
        assert.match(child.textContent, /child: Write the migration/);
        assert.equal(child.querySelector('.pt-note').textContent, 'child');
        const between = nodeOf(w, 'between prompts');
        assert.match(between.textContent, /message: A message from the user/);
        assert.ok(nodeOf(w, 'decided: confirm — now at Verify'));
    });

    test('PRTR-6: the hold', (t) => {
        const { w } = setup(t, [processItem(buildProcessTree(treeInput()))]);
        assert.match(w.document.querySelector('.process-tree .pt-hold-line').textContent, /decision-needed: q\/t2 has open decisions/);
        const hold = w.document.querySelector('.process-tree .pt-k-hold');
        assert.ok(hold.closest('.pt-k-step').textContent.includes('Verify'), 'at the running step');
    });

    test('PRTR-7: the prompt / answer button', (t) => {
        const { w, posted } = setup(t, [processItem(buildProcessTree(treeInput()))]);
        const button = [...w.document.querySelectorAll('.pt-prompt')].find((b: Win) => b.closest('.pt-k-prompt').textContent.includes('Implemented t2.'));
        // The button's handler (inline handlers do not run in the test's DOM).
        w.eval(button.getAttribute('onclick').replace('event.stopPropagation(); ', ''));
        const msg = posted.find((m: Win) => m.type === 'renderMarkdown') as Win;
        assert.ok(msg, 'the overlay is asked for');
        assert.match(msg.markdown, /## Prompt\n\nImplement t2\.\n\n## Answer\n\nImplemented t2\./);
    });

    test('PRTR-8: folded', (t) => {
        const { w } = setup(t, [processItem(buildProcessTree(treeInput()))], { p1: false });
        const tree = w.document.querySelector('.process-tree');
        assert.ok(tree.classList.contains('pt-collapsed'));
        assert.equal(tree.querySelectorAll('.pt-node').length, 0, 'no tree');
        assert.equal(tree.querySelector('.pt-path').textContent, 'rel — Release 1.0 › rp1 — Build › Groups › g1 — The group › Todos › t2 — Running one › Verify › held — decision-needed: q/t2 has open decisions');
    });

    test('PRTR-9: the header; a prompt process lists what it filed', (t) => {
        const tree = buildProcessTree(treeInput({
            item: { id: 'p1', status: 'sending', process: { id: 'filer', todo: 't2', input: { kind: 'prompt', text: 'Plan the release' } }, processProgress: { status: 'running', prompts: 1, levels: [] } },
            levels: [at(DEFS.get('filer')!, 'plan')],
            filed: () => [{ quest: 'q', id: 'g9', status: 'group', title: 'New group' }, { quest: 'q', id: 'cand', status: 'group', groupKind: 'candidates' }],
        }));
        const { w } = setup(t, [processItem(tree, { status: 'sending', process: { id: 'filer', todo: 't2' } })]);
        const head = w.document.querySelector('.process-tree .pt-header');
        assert.match(head.textContent, /Planner on t2 “Plan the release” — a › Plan \(1 prompt\)/);
        assert.ok(head.querySelector('a, .todo-link, [data-todo]') || /t2/.test(head.innerHTML), 'the todo is linked');
        assert.ok(nodeOf(w, 'Plan').classList.contains('pt-current'), 'its one step');
        assert.equal(nodeOf(w, 'filed: g9 — New group').querySelector('.pt-note').textContent, 'group');
        assert.equal(nodeOf(w, 'filed: cand').querySelector('.pt-note').textContent, 'candidates');
        assert.equal(w.document.querySelector('.queue-item[data-qid="p1"] .mainprompt-content'), null, 'no prompt text of its own');
        assert.equal(w.document.querySelector('.queue-item[data-qid="p1"] textarea[onchange^="updateText"]'), null);
    });

    test('PRTR-10: + Process and the warning', async (t) => {
        const { w, posted } = setup(t, []);
        assert.equal(w.document.getElementById('addProcessItemBtn').getAttribute('onclick'), 'addProcessItem()');
        w.eval('addProcessItem()');
        assert.equal(JSON.stringify(posted.find((m: Win) => m.type === 'addProcessItem')), JSON.stringify({ type: 'addProcessItem', run: 'r1' }));

        const defs = [...DEFS.values()];
        assert.deepEqual(queuedProcesses(defs).map((d) => d.id).sort(), ['filer', 'group_main', 'phase_main', 'todo_main']);
        const todos = RECORDS.filter((r) => r.quest === 'q').map((r) => ({ id: r.id, status: r.status, ...(r.groupKind ? { groupKind: r.groupKind } : {}) }));
        assert.deepEqual(fittingTodos(DEFS.get('todo_main')!, todos).map((x) => x.id), ['t2', 'g1_review'], 'open plain todos');
        assert.deepEqual(fittingTodos(DEFS.get('phase_main')!, todos).map((x) => x.id), ['rp1', 'rp2']);

        // The lane r1 follows another process: an open process item there runs group_main.
        const queueItems = [{ status: 'pending', run: 'r1', process: { id: 'group_main', todo: 'g1' }, processProgress: { status: 'running' as const, prompts: 1, levels: [] } }];
        assert.equal(laneProcess(queueItems, 'r1'), 'group_main');
        assert.equal(laneProcess(queueItems, 'r2'), undefined);
        const queued: string[] = [];
        let answer = false;
        const asked: string[] = [];
        const deps = (picks: unknown[]): ProcessAddDeps => ({
            processes: () => defs,
            todos: () => todos,
            runs: () => ['default', 'r1', 'r2'],
            pick: async () => picks.shift() as never,
            input: async () => 'the input',
            confirm: async (run, process) => {
                const warning = manualQueueWarning({ run, origin: 'manual', process }, { runProcess: (_q, r) => laneProcess(queueItems, r) });
                if (!warning) { return true; }
                asked.push(warning.message);
                return answer;
            },
            enqueue: async (process, run) => { queued.push(`${process.id} on ${process.todo} in ${run}`); return { id: 'new' }; },
        });
        const todoMain = DEFS.get('todo_main')!;
        const t2 = todos.find((x) => x.id === 't2')!;
        assert.deepEqual(await addProcessItemFlow(deps([todoMain, t2]), 'r1'), { cancelled: 'cancelled at the warning' }, 'Cancel queues nothing');
        assert.match(asked[0], /The run "r1" follows the process "group_main"; queuing the process "todo_main" there runs it beside that one\./);
        answer = true;
        assert.deepEqual(await addProcessItemFlow(deps([todoMain, t2]), 'r1'), { id: 'new' }, 'Queue anyway queues');
        assert.deepEqual(await addProcessItemFlow(deps([todoMain, t2, 'r2']), 'default'), { id: 'new' }, 'from the default tab a lane is picked');
        assert.deepEqual(queued, ['todo_main on t2 in r1', 'todo_main on t2 in r2']);
        assert.equal(asked.length, 2, 'r2 follows no process: no warning');
    });

    test('PRTR-11: the settings line', (t) => {
        const input = treeInput();
        input.item = { ...input.item, processSettings: { settings: { review: 'no_review', leases: 'off' } } };
        const { w } = setup(t, [processItem(buildProcessTree(input))]);
        assert.equal(w.document.querySelector('.process-tree .pt-header .pt-settings').textContent.trim(), 'settings: review no_review, leases off');
        const { w: w2 } = setup(t, [processItem(buildProcessTree(treeInput()))]);
        assert.equal(w2.document.querySelector('.process-tree .pt-settings'), null, 'none applied: no line');
    });
});
