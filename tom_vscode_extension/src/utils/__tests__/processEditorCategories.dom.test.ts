/**
 * The process editor's list and form for the process keys of collab_execution part categories (03_cex5), and the
 * shared two-level process picker (media/shared/processPicker.js), in a JSDOM running the real scripts.
 *
 *   PE-1 the picker: spanning categories (a process with two in both, known categories first), bound to a category
 *        with the author's groups first and the rest directly after them, and flat when no process has a group
 *   PE-2 the list: the sort (manual keeps the host's order, name, category, last changed), Up / Down only with
 *        manual, the text and category filters, Group by category, the invalid badge, the view kept in the state
 *   PE-3 the purpose fields round trip: categories, group (with the names in use), input kind and template, the
 *        revisioning mode as one or several
 *   PE-4 the settings round trip: review, leases, the automatic merge (off kept), the quiet check (0 kept), the
 *        what-changed switches, heartbeat entries added, renamed, switched and removed
 *   PE-5 decidedBy on a gate and a user-mode decision (user drops userFirst and deputy); the loop step's fields
 *        (over, the processes of the fitting input, max); a gate added and removed
 *   PE-6 the guidelines per process type through the aspect picker; the validator's notes shown, not blocking
 */

import test, { describe } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { JSDOM } from 'jsdom';

const ROOT = join(__dirname, '..', '..', '..');
const media = (dir: string, file: string): string => readFileSync(join(ROOT, 'media', dir, file), 'utf-8');

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Win = any;

function setup(state: Record<string, unknown> = {}): { w: Win; posted: Win[]; stored: () => Win } {
    const body = media('processEditor', 'index.html').split('<body>')[1].split('<script')[0].replace(/\{\{[a-zA-Z]+\}\}/g, '');
    const w = new JSDOM(`<!DOCTYPE html><body>${body}</body>`, { runScripts: 'outside-only', pretendToBeVisual: true }).window as Win;
    const posted: Win[] = [];
    let kept: Win = state;
    w.acquireVsCodeApi = () => ({ postMessage: (m: Win) => posted.push(JSON.parse(JSON.stringify(m))), getState: () => kept, setState: (s: Win) => { kept = JSON.parse(JSON.stringify(s)); } });
    w.eval(media('shared', 'processPicker.js'));
    w.eval(media('shared', 'aspectPicker.js'));
    w.eval(media('processEditor', 'main.js'));
    return { w, posted, stored: () => kept };
}
const send = (w: Win, data: Win): void => { w.dispatchEvent(new w.MessageEvent('message', { data })); };
const $$ = (w: Win, sel: string): Win[] => [...w.document.querySelectorAll(sel)];
const ids = (w: Win): string[] => $$(w, '#list .item').map((li) => li.dataset.id);
const field = (w: Win, path: string): Win => w.document.querySelector(`[data-path="${path}"]`);
const fire = (w: Win, el: Win, type = 'change'): void => { el.dispatchEvent(new w.Event(type, { bubbles: true })); };
const choose = (w: Win, el: Win, value: string): void => { el.value = value; fire(w, el); };
const tick = (w: Win, el: Win, on: boolean): void => { el.checked = on; fire(w, el); };

const META = {
    categories: ['todo-execution', 'queued-prompt-execution', 'chat-prompt-execution', 'issue-acceptance', 'release-master', 'quest-master', 'quest-keeper', 'planning', 'user-process', 'other'],
    inputKinds: ['prompt', 'todo', 'group', 'release-todo', 'issue'], revisioningModes: ['main', 'releasebranch-strict', 'releasebranch-free'],
    deputies: ['judge', 'coordinator', 'questKeeper'], userFirstMinutes: [0, 1, 3, 5, 15, 30, 60, 120],
    whatChanged: ['enabled', 'finishedTodo', 'finishedGroup', 'releasePhaseFinished', 'releaseTagged', 'merge'],
    guidelineTypes: ['release', 'group', 'todo', 'prompt'],
    aspects: { sections: [{ id: 'commit', name: 'Commit', label: 'Commit', options: ['per-todo', 'per-group', 'none'] }] },
};
const PROCESSES = [
    { id: 'zeta', name: 'Zeta', valid: true, categories: ['todo-execution'], group: 'Main', input: 'group', changed: 300, summary: '' },
    { id: 'alpha', name: 'Alpha', valid: true, categories: ['user-process', 'planning'], group: '', input: 'prompt', changed: 100, summary: 'specs' },
    { id: 'mid', name: 'Mid', valid: false, errorCount: 2, categories: ['other'], input: 'prompt', changed: 200, summary: '' },
    { id: 'todo_main', name: 'Todo main', valid: true, categories: ['todo-execution'], input: 'todo', changed: 50, summary: '' },
];
const list = (w: Win, selected = 'alpha'): void => send(w, { type: 'list', processes: PROCESSES, roles: [], currentProcess: '', selected, meta: META });
const DEF = {
    id: 'alpha', name: 'Alpha',
    phases: [{ id: 'a', steps: [{ id: 's', prompt: 'x' }, { id: 'd', decision: { targets: [{ to: 's' }] } }], gate: { id: 'g' } }],
};
const load = (w: Win, def: Win = DEF, notes: Win[] = []): void => send(w, { type: 'load', id: def.id, definition: def, description: '#', errors: [], notes, files: { yaml: '/x.yaml', description: '/x.md' } });
const saved = (w: Win, posted: Win[]): Win => {
    w.document.querySelector('[data-op="save"]').click();
    return posted.filter((m) => m.type === 'save').pop().definition;
};

describe('the process editor and the two-level process picker', () => {
    test('PEC-1: the picker', () => {
        const { w } = setup();
        const pick = w.TomProcessPicker;
        const plain = (x: Win): Win => JSON.parse(JSON.stringify(x));
        const all = plain(pick.tree(PROCESSES));
        assert.equal(all.kind, 'sections');
        assert.deepEqual(all.sections.map((s: Win) => [s.key, s.items.map((p: Win) => p.id)]), [
            ['todo-execution', ['zeta', 'todo_main']], ['planning', ['alpha']], ['user-process', ['alpha']], ['other', ['mid']],
        ], 'categories first, in their order; alpha in both of its categories');
        const bound = plain(pick.tree(PROCESSES, { category: 'todo-execution' }));
        assert.deepEqual([bound.kind, bound.sections.map((s: Win) => s.key), bound.loose.map((p: Win) => p.id)], ['sections', ['Main'], ['todo_main']], 'the groups first, the rest after them');
        const flat = plain(pick.tree(PROCESSES, { category: 'planning' }));
        assert.deepEqual([flat.kind, flat.sections, flat.loose.map((p: Win) => p.id)], ['flat', [], ['alpha']], 'no group set: one flat list');
        const html = pick.html(bound, (p: Win) => `<li class="row">${p.id}</li>`, { open: { Main: false } });
        const d = new w.DOMParser().parseFromString(`<ul>${html}</ul>`, 'text/html');
        assert.equal(d.querySelector('details[data-section="Main"]').open, false, 'a folded section stays folded');
        assert.deepEqual([...d.querySelectorAll('.row')].map((r: Win) => r.textContent), ['zeta', 'todo_main']);
        assert.match(pick.html({ kind: 'flat', sections: [], loose: [] }, () => '', { empty: 'Nothing.' }), /Nothing\./);
    });

    test('PEC-2: the list', () => {
        const { w, posted, stored } = setup();
        list(w);
        assert.deepEqual(ids(w), ['zeta', 'alpha', 'mid', 'todo_main'], 'manual: the host\'s stored order');
        const up = w.document.getElementById('btn-move-up');
        assert.deepEqual([up.hidden, up.disabled], [false, false], 'Up with manual');
        const sort = w.document.getElementById('list-sort');
        choose(w, sort, 'name');
        assert.deepEqual(ids(w), ['alpha', 'mid', 'todo_main', 'zeta']);
        assert.equal(up.hidden, true, 'no Up / Down outside the manual order');
        choose(w, sort, 'category');
        assert.deepEqual(ids(w), ['todo_main', 'zeta', 'alpha', 'mid'], 'todo-execution, then planning (alpha\'s first known), then other');
        choose(w, sort, 'changed');
        assert.deepEqual(ids(w), ['zeta', 'mid', 'alpha', 'todo_main']);
        assert.equal(w.document.querySelector('.item[data-id="mid"] .badge.error').textContent, 'invalid', 'the badge stays');
        const textBox = w.document.getElementById('list-filter-text');
        textBox.value = 'SPECS';
        fire(w, textBox, 'input');
        assert.deepEqual(ids(w), ['alpha'], 'the text in the summary');
        textBox.value = '';
        fire(w, textBox, 'input');
        tick(w, w.document.querySelector('[data-filter-category="todo-execution"]'), false);
        assert.deepEqual(ids(w), ['mid', 'alpha']);
        tick(w, w.document.querySelector('[data-filter-category="todo-execution"]'), true);
        tick(w, w.document.getElementById('list-group'), true);
        assert.deepEqual($$(w, '#list details.tom-pp-section').map((d) => d.dataset.section), ['todo-execution', 'planning', 'user-process', 'other']);
        assert.equal($$(w, '#list .item[data-id="alpha"]').length, 2, 'in each of its categories');
        assert.deepEqual(stored(), { sort: 'changed', group: true, text: '', hidden: [], folded: {} });
        // The view comes back with the page.
        const again = setup(stored());
        list(again.w);
        assert.equal(again.w.document.getElementById('list-sort').value, 'changed');
        assert.equal(again.w.document.getElementById('list-group').checked, true);
        $$(w, '#list .item')[0].click();
        assert.equal(posted.filter((m) => m.type === 'select').pop().id, 'zeta', 'a row in a section still selects');
    });

    test('PEC-3: purpose fields', () => {
        const { w, posted } = setup();
        list(w);
        load(w);
        tick(w, w.document.querySelector('[data-category="user-process"]'), true);
        tick(w, w.document.querySelector('[data-category="todo-execution"]'), true);
        assert.deepEqual($$(w, '#process-groups option').map((o) => o.value), ['Main'], 'the groups in use');
        const group = field(w, 'group');
        group.value = 'Specs';
        fire(w, group, 'input');
        choose(w, w.document.querySelector('[data-input-kind]'), 'group');
        const template = field(w, 'input.template');
        template.value = 'process-input-group';
        fire(w, template, 'input');
        tick(w, w.document.querySelector('[data-mode="releasebranch-free"]'), true);
        let def = saved(w, posted);
        assert.deepEqual([def.categories, def.group, def.input, def.revisioning_mode],
            [['todo-execution', 'user-process'], 'Specs', { kind: 'group', template: 'process-input-group' }, 'releasebranch-free'], 'in the categories\' order; one mode as a string');
        tick(w, w.document.querySelector('[data-mode="main"]'), true);
        tick(w, w.document.querySelector('[data-category="todo-execution"]'), false);
        tick(w, w.document.querySelector('[data-category="user-process"]'), false);
        choose(w, w.document.querySelector('[data-input-kind]'), '');
        def = saved(w, posted);
        assert.deepEqual(def.revisioning_mode, ['main', 'releasebranch-free'], 'several as a list');
        assert.equal('categories' in def, false, 'none ticked: no key (other)');
        assert.equal('input' in def, false, 'prompt: no key');
    });

    test('PEC-4: settings', () => {
        const { w, posted } = setup();
        list(w);
        load(w);
        choose(w, field(w, 'settings.review'), 'no_review');
        choose(w, field(w, 'settings.leases'), 'off');
        choose(w, field(w, 'settings.branches.autoMerge'), 'false');
        const quiet = field(w, 'settings.releaseMaster.quietCheckMinutes');
        quiet.value = '0';
        fire(w, quiet, 'input');
        choose(w, field(w, 'settings.whatChanged.merge'), 'true');
        w.document.querySelector('[data-op="add-heartbeat"]').click();
        w.document.querySelector('[data-op="add-heartbeat"]').click();
        let def = saved(w, posted);
        assert.deepEqual(def.settings, {
            review: 'no_review', leases: 'off', branches: { autoMerge: false }, releaseMaster: { quietCheckMinutes: 0 },
            whatChanged: { merge: true }, heartbeat: { '12:00': true, '13:00': true },
        }, 'off and 0 are values');
        const time = w.document.querySelector('[data-hb-time="13:00"]');
        time.value = '21:00';
        fire(w, time, 'input');
        assert.ok(w.document.querySelector('[data-hb-time="13:00"]'), 'not renamed while typing');
        fire(w, time, 'change');
        tick(w, w.document.querySelector('[data-hb-enabled="12:00"]'), false);
        w.document.querySelector('[data-op="remove-heartbeat"][data-key="21:00"]').click();
        choose(w, field(w, 'settings.branches.autoMerge'), '');
        def = saved(w, posted);
        assert.deepEqual(def.settings.heartbeat, { '12:00': false });
        assert.equal('branches' in def.settings, false, 'unset: the empty map goes');
    });

    test('PEC-5: decidedBy, the loop step, the gate', () => {
        const { w, posted } = setup();
        list(w);
        load(w, { ...DEF, input: { kind: 'group' }, categories: ['todo-execution'] });
        choose(w, field(w, 'phases.0.gate.decidedBy'), 'agent');
        choose(w, field(w, 'phases.0.gate.userFirst'), '15');
        choose(w, field(w, 'phases.0.gate.deputy'), 'coordinator');
        let def = saved(w, posted);
        assert.deepEqual([def.phases[0].gate.decidedBy, def.phases[0].gate.userFirst, def.phases[0].gate.deputy], ['agent', 15, 'coordinator']);
        choose(w, field(w, 'phases.0.gate.decidedBy'), 'user');
        assert.equal(field(w, 'phases.0.gate.deputy').disabled, true);
        choose(w, field(w, 'phases.0.steps.1.decision.decidedBy'), 'user');
        def = saved(w, posted);
        assert.deepEqual(def.phases[0].gate, { id: 'g', decidedBy: 'user' }, 'user: no deputy, no minutes');
        assert.equal(def.phases[0].steps[1].decision.decidedBy, 'user', 'a user-mode decision');
        choose(w, field(w, 'phases.0.steps.1.decision.mode'), 'auto');
        assert.equal(field(w, 'phases.0.steps.1.decision.decidedBy'), null, 'not on an automatic decision');
        // The loop step.
        choose(w, field(w, 'phases.0.steps.0.loop.over'), 'todos');
        assert.deepEqual($$(w, '[data-path="phases.0.steps.0.loop.process"] option').map((o) => o.value), ['', 'todo_main'], 'the todo processes');
        choose(w, field(w, 'phases.0.steps.0.loop.process'), 'todo_main');
        const max = field(w, 'phases.0.steps.0.loop.maxIterations');
        max.value = '20';
        fire(w, max, 'input');
        def = saved(w, posted);
        assert.deepEqual(def.phases[0].steps[0].loop, { over: 'todos', process: 'todo_main', maxIterations: 20 });
        choose(w, field(w, 'phases.0.steps.0.loop.over'), '');
        // The gate.
        w.document.querySelector('[data-op="remove-gate"]').click();
        assert.ok(w.document.querySelector('[data-op="add-gate"]'), 'a gate can be added again');
        assert.equal(w.document.querySelector('[data-op="add-postgate"]'), null, 'no post-gate step without a gate');
        def = saved(w, posted);
        assert.equal('gate' in def.phases[0], false);
        assert.equal('loop' in def.phases[0].steps[0], false, 'no over: no loop');
        w.document.querySelector('[data-op="add-gate"]').click();
        assert.equal(saved(w, posted).phases[0].gate.id, 'gate');
    });

    test('PEC-6: guidelines and notes', () => {
        const { w, posted } = setup();
        list(w);
        load(w, { ...DEF, input: { kind: 'release-todo' }, phases: [{ id: 'a', steps: [{ id: 'l', loop: { over: 'groups', process: 'zeta' } }] }] },
            [{ severity: 'info', path: 'phases[0].gate', message: 'no decidedBy' }]);
        assert.deepEqual($$(w, '[data-guidelines-row]').map((r) => r.dataset.guidelinesRow), ['release', 'group', 'todo'], 'its own type and those its loop runs');
        w.TomAspectPicker.open = (_btn: Win, v: Win, opts: Win): void => { assert.equal(v.level, 'item'); opts.onChoose('commit', 'per-group'); };
        w.document.querySelector('[data-guidelines-type="group"]').click();
        w.TomAspectPicker.open = (_btn: Win, _v: Win, opts: Win): void => { opts.onChoose('commit', ['+per-todo']); };
        w.document.querySelector('[data-guidelines-type="todo"]').click();
        assert.match(w.document.querySelector('[data-guidelines-row="group"]').textContent, /commit: per-group/);
        let def = saved(w, posted);
        assert.deepEqual(def.guidelines, { group: { commit: 'per-group' }, todo: { commit: ['+per-todo'] } });
        w.TomAspectPicker.open = (_btn: Win, _v: Win, opts: Win): void => { opts.onChoose('commit', ''); };
        w.document.querySelector('[data-guidelines-type="group"]').click();
        def = saved(w, posted);
        assert.deepEqual(def.guidelines, { todo: { commit: ['+per-todo'] } }, "Don't add removes the entry");
        assert.match(w.document.getElementById('errors').textContent, /1 note\(s\) — they do not stop a save:.*info.*no decidedBy/);
        send(w, { type: 'validation', errors: [], notes: [{ severity: 'warning', path: 'phases[0].steps[0].userAction', message: 'stops for the user' }] });
        assert.match(w.document.querySelector('.notes .note-warning').textContent, /warning.*stops for the user/);
    });
});
