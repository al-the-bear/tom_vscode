/**
 * The @TOM RELEASE views' page (release_cycles 10_rcy6; media/releaseSidebar/) in JSDOM, fed with the state
 * utils/releaseSidebarModel.ts builds from the stubbed release view; and the focus the RELEASE EXPLORER and RELEASE
 * TODOS pages take from the side bar.
 *
 *   RSD-1 RELEASE: product@version with the light, the facts (name, kind, line, base, status), the step bar (passed,
 *         current, pending, gates marked), the position, the gates passed and pending; the five buttons post their
 *         messages; Open PRM / Open folder disabled when the release has neither
 *   RSD-2 CHANGE SET: a row per item with id, title, category, status and the trace strip; the trace's time; a click
 *         posts openItem; a release whose PRM is not read says why
 *   RSD-3 DEPENDENCIES: per provider `<product>@<quest>` and its kind, its changes with status, needed by, provider
 *         release and at risk; the double check's findings; a click on a provider posts openProvider
 *   RSD-4 RELEASE TODOS: the release todo, its phases with status, light and todos counted, their groups (another
 *         quest's marked); a click on a node posts openTodos with its key, Edit… without one
 *   RSD-5 no release selected: the text and the releases in work, a click posts pick; not on this machine and an
 *         unreadable PRM: the header says so
 *   RSD-6 the RELEASE EXPLORER scrolls to and marks `item:<id>` / `provider:<id>`; RELEASE TODOS unfolds to and marks
 *         its node
 */

import test, { describe } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { JSDOM } from 'jsdom';

import { buildSidebarState, type ReleaseSidebarMode, type SidebarInput } from '../releaseSidebarModel';
import { buildExplorerPage } from '../releaseExplorerModel';
import { treeForPage } from '../releaseTodosTree';
import { fullRelease, input as explorerInput, model, product, stubAnswer } from './_releaseViewStub';
import { fixtureTree } from './_releaseTodosFixture';

const ROOT = join(__dirname, '..', '..', '..');
const asset = (folder: string, file: string): string => readFileSync(join(ROOT, 'media', folder, file), 'utf-8');

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Win = any;

function setup(folder: string, mode?: ReleaseSidebarMode): { w: Win; posted: Array<Record<string, unknown>> } {
    const body = asset(folder, 'index.html').split('<body>')[1].split('<script')[0];
    const dom = new JSDOM(`<!DOCTYPE html><body>${body}</body>`, { runScripts: 'outside-only' });
    const w = dom.window as Win;
    const posted: Array<Record<string, unknown>> = [];
    w.acquireVsCodeApi = () => ({ postMessage: (m: Record<string, unknown>) => posted.push(JSON.parse(JSON.stringify(m))) });
    w.HTMLElement.prototype.scrollIntoView = function (): void { (w.scrolled ??= []).push(this); };
    if (mode) { w.__INIT__ = { mode }; }
    w.eval(asset(folder, 'main.js'));
    return { w, posted };
}
const send = (w: Win, data: unknown): void => { w.dispatchEvent(new w.MessageEvent('message', { data: JSON.parse(JSON.stringify(data)) })); };
const q = (w: Win, sel: string): Win => w.document.querySelector(sel);
const all = (w: Win, sel: string): Win[] => [...w.document.querySelectorAll(sel)];
const text = (el: Win): string => el.textContent.replace(/\s+/g, ' ').trim();

const SELECTED = { product: { ref: 'app@q', product: 'app', quest: 'q' }, release: { ref: 'app@1.5.0', product: 'app', quest: 'q', version: '1.5.0' } };
function inputOf(o: Partial<SidebarInput> = {}): SidebarInput {
    const r = fullRelease();
    const withQuest = { ...r, prm: { ...r.prm!, providers: [{ id: 'PRV-PROV-1', name: 'core', kind: 'internalTomSpecs', quest: 'core' }] } };
    return {
        answer: { stamp: 's', products: [product({ inWork: [withQuest] })], unknownProducts: [] }, selection: SELECTED,
        phases: [{ id: 'phase2', steps: ['deepening', 'gate2'] }, { id: 'phase3', steps: ['review', 'gate3'] }], gateReports: {}, windowQuest: 'q', todos: fixtureTree().tree, ...o,
    };
}
function view(mode: ReleaseSidebarMode, o: Partial<SidebarInput> = {}): { w: Win; posted: Array<Record<string, unknown>> } {
    const v = setup('releaseSidebar', mode);
    send(v.w, { type: 'state', state: buildSidebarState(mode, inputOf(o)) });
    return v;
}

describe('the @TOM RELEASE views\' page (10_rcy6)', () => {
    test('RSD-1: RELEASE', () => {
        const { w, posted } = view('release');
        assert.deepEqual(posted, [{ type: 'ready' }]);
        assert.equal(text(q(w, '.head')), 'app@1.5.0 waiting at risk');
        assert.ok(q(w, '.head .light').classList.contains('light-waiting'));
        assert.equal(text(q(w, '.facts')), 'The App · kind minor · line 1.x · base 1.4.0 · inWork');
        assert.deepEqual(all(w, '.steps .step').map((s) => s.className), ['step passed', 'step passed gate', 'step current', 'step pending gate']);
        assert.match(text(w.document.body), /at phase3 › review/);
        assert.deepEqual(all(w, '.gates').map(text), ['Gates passed: phase2 › gate2', 'Gates pending: phase3 › gate3']);
        const buttons = all(w, 'button.act');
        assert.deepEqual(buttons.map(text), ['Open explorer', 'Open PRM', 'Open folder', 'Open release todos', 'Open release process']);
        buttons.forEach((b) => b.click());
        assert.deepEqual(posted.slice(1).map((m) => m.type), ['openExplorer', 'openPrm', 'openFolder', 'openTodos', 'openProcess']);
        // No folder, no PRM, no release todo: those buttons disabled.
        const bare = model('1.5.0', { status: 'inWork', folder: undefined, prm: undefined, marks: ['prmUnavailable'] });
        const b = view('release', { answer: { stamp: 's', products: [product({ inWork: [bare] })], unknownProducts: [] } });
        assert.deepEqual(all(b.w, 'button.act').map((x) => x.disabled), [false, true, true, true, true]);
        all(b.w, 'button.act').forEach((x) => x.click());
        assert.deepEqual(b.posted.slice(1).map((m) => m.type), ['openExplorer'], 'a disabled button posts nothing');
    });

    test('RSD-2: CHANGE SET', () => {
        const { w, posted } = view('changeSet');
        const rows = all(w, '.row.item');
        assert.deepEqual(rows.map((r) => r.dataset.id), ['CHI-ITEM-1', 'CHI-ITEM-2']);
        assert.deepEqual([...rows[0].querySelectorAll('.chip')].map(text), ['cFeature', 'specified']);
        assert.deepEqual([...rows[0].querySelectorAll('.trace .mark')].map((m: Win) => `${m.className.replace('mark ', '')}:${text(m)}`), ['yes:S✓', 'yes:C✓', 'no:T✗', 'notApplicable:I–', 'notApplicable:V–']);
        assert.deepEqual([...rows[1].querySelectorAll('.trace .mark')].map((m: Win) => text(m)), ['S?', 'C?', 'T?', 'I?', 'V?'], 'no trace yet');
        assert.match(text(w.document.body), /Trace of 2026-12-16T10:00:00Z/);
        rows[0].querySelector('.title').click();
        assert.deepEqual(posted.at(-1), { type: 'openItem', id: 'CHI-ITEM-1' });
        const away = model('2.0.0', { status: 'inWork', folder: undefined, prm: undefined, marks: ['notOnThisMachine', 'prmUnavailable'] });
        const n = view('changeSet', { answer: { stamp: 's', products: [product({ inWork: [away], repository: 'app_repo' })], unknownProducts: [] }, selection: { ...SELECTED, release: { ...SELECTED.release, ref: 'app@2.0.0', version: '2.0.0' } } });
        assert.deepEqual(all(n.w, '.row.item'), []);
        assert.match(text(n.w.document.body), /Not on this machine: app_repo is not cloned here\./);
    });

    test('RSD-3: DEPENDENCIES', () => {
        const { w, posted } = view('dependencies');
        assert.equal(text(q(w, '.provider')), 'core@core internalTomSpecs');
        const change = q(w, '.change');
        assert.ok(change.classList.contains('risk'));
        assert.equal(text(change), 'DEP-1 Export API — in-progress · by contract phase4 · by implementation — · provider release core@2.4.0 at risk');
        assert.match(text(w.document.body), /dep-check at 2026-12-15T09:00:00Z: 1 finding\(s\)/);
        q(w, '.provider .name').click();
        assert.deepEqual(posted.at(-1), { type: 'openProvider', id: 'PRV-PROV-1' });
    });

    test('RSD-4: RELEASE TODOS', () => {
        const { w, posted } = view('todos');
        assert.equal(text(q(w, '.node.root')), 'Specification of App 1.5.0 group');
        assert.deepEqual(all(w, '.node.phase').map(text), ['phase1: Phase 1 completed2/2 todos', 'phase2: Phase 2 group0/2 todos', 'phase3: Phase 3 group0/2 todos']);
        assert.deepEqual(all(w, '.node.group').map(text), ['Group one completed2/2 todos', 'Group two group0/1 todos', 'Core group (core) group0/1 todos']);
        assert.match(text(w.document.body), /No release phase todo yet for: phase4/);
        all(w, '.node.group')[1].click();
        assert.deepEqual(posted.at(-1), { type: 'openTodos', node: 'q/g2' });
        q(w, 'button.act').click();
        assert.deepEqual(posted.at(-1), { type: 'openTodos' }, 'Edit…: the page');
        const none = view('todos', { todos: { error: 'app@1.5.0 has no release todo in quest q yet' } });
        assert.match(text(none.w.document.body), /has no release todo in quest q yet/);
    });

    test('RSD-5: no release selected, not on this machine, an unreadable PRM', () => {
        const { w, posted } = view('release', { answer: stubAnswer(), selection: { product: SELECTED.product } });
        assert.match(text(w.document.body), /^No release selected\. Pick a release in work of app@q:/);
        const pick = q(w, 'a.pick-link');
        assert.equal(text(pick.parentNode), 'app@1.5.0 needs you phase3 › review');
        pick.click();
        assert.deepEqual(posted.at(-1), { type: 'pick', ref: 'app@1.5.0', quest: 'q' });
        const empty = view('dependencies', { answer: { stamp: 's', products: [], unknownProducts: [] }, selection: {} });
        assert.equal(text(empty.w.document.body), 'No products: no quest of this workspace records one.');
        const broken = model('1.5.0', { status: 'inWork', light: 'error', prm: undefined, prmError: { message: 'line 3: bad indentation', findings: [] } });
        const e = view('release', { answer: { stamp: 's', products: [product({ inWork: [broken] })], unknownProducts: [] } });
        assert.ok(q(e.w, '.head .light').classList.contains('light-error'));
        assert.equal(text(q(e.w, '.note.error')), 'The release document (PRM) cannot be read: line 3: bad indentation');
    });

    test('RSD-6: the pages open at the item, provider or node', () => {
        const { w } = setup('releaseExplorer');
        send(w, { type: 'page', page: buildExplorerPage(explorerInput()), focus: 'item:CHI-ITEM-2' });
        const item = q(w, 'tr.item[data-item="CHI-ITEM-2"]');
        assert.ok(item.classList.contains('focused'));
        assert.equal(w.scrolled.at(-1), item);
        send(w, { type: 'page', page: buildExplorerPage(explorerInput()), focus: 'provider:PRV-PROV-1' });
        const provider = q(w, 'h3.provider[data-provider="PRV-PROV-1"]');
        assert.ok(provider.classList.contains('focused'));
        assert.equal(all(w, '.focused').length, 1, 'one mark at a time');
        send(w, { type: 'page', page: buildExplorerPage(explorerInput()), focus: 'item:NO-SUCH' });
        // RELEASE TODOS: the node's ancestors unfolded, its row marked.
        const t = setup('releaseTodos');
        const header = { release: 'app@1.5.0', light: 'waiting', lightLabel: 'waiting' };
        send(t.w, { type: 'tree', header, tree: treeForPage(fixtureTree().tree) });
        q(t.w, '.fold[data-key="q/ph1"]').click();
        assert.ok(q(t.w, '.node[data-key="q/ph1"]').classList.contains('folded'));
        send(t.w, { type: 'tree', header, tree: treeForPage(fixtureTree().tree), focus: 'q/g1b' });
        assert.ok(!q(t.w, '.node[data-key="q/ph1"]').classList.contains('folded'), 'unfolded to the node');
        const row = q(t.w, '.row[data-key="q/g1b"]');
        assert.ok(row.classList.contains('focused'));
        assert.equal(t.w.scrolled.at(-1), row);
    });
});
