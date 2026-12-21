/**
 * The @TOM PRODUCT views' host (release_cycles 10_rcy7; handlers/productSidebarViews-handler.ts) with stubbed ports.
 *
 *   PSH-1 one reading for both views (the product view and the candidates of the selected product only); a selection
 *         change, the release-view watcher and the todo files redraw both; subscribed once
 *   PSH-2 PRODUCT's buttons: the picker writes the selection; a release selects it and focuses @TOM RELEASE; the folder
 *         revealed; Start release…, Release lines, Release planning, Manage… call their commands; a refused selection
 *         shows as the note
 *   PSH-3 CANDIDATES' actions: Add to candidates picks an own todo (the candidates and change items left out) and adds it
 *         through the write path (stubbed), its answer as the note; a refusal shown; Show in release planning, Show in
 *         todo panel, Open release planning
 *   PSH-4 a product of another quest selected: no product of this window; the buttons' commands looked up
 *   PSH-5 registration: PRODUCT and CANDIDATES in sidebarNotes-handler, PRODUCT TODOS' second registration under
 *         `tomAi.productTodosProduct` (its own provider instance), the container's order
 */

import test, { describe } from 'node:test';
import assert from 'node:assert/strict';
import * as fs from 'fs';
import * as path from 'path';

import { installVscodeStub } from '../../tools/__tests__/_vscode-stub.js';
installVscodeStub();

import { PRODUCT_SIDEBAR_VIEW_IDS, ProductSidebarSource, ProductSidebarView, type ProductSidebarDeps } from '../productSidebarViews-handler.js';
import { model, product } from '../../utils/__tests__/_releaseViewStub.js';

const EXT = path.resolve(__dirname, '..', '..', '..');
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Json = any;

interface World {
    deps: ProductSidebarDeps;
    calls: Array<[string, ...unknown[]]>;
    reads: string[];
    selected?: { ref: string; product: string; quest: string };
    fire: { selection(): void; watcher(): void; todos(): void };
    subscribed: number;
    commands: Set<string>;
    addAnswer: { ok: true; record?: string } | { ok: false; error: string };
}

function world(): World {
    const ls = { selection: new Set<() => void>(), watcher: new Set<() => void>(), todos: new Set<() => void>() };
    const sub = (set: Set<() => void>) => (fn: () => void): { dispose(): void } => { w.subscribed++; set.add(fn); return { dispose: () => set.delete(fn) }; };
    const w: World = {
        calls: [], reads: [], selected: { ref: 'app@q', product: 'app', quest: 'q' }, subscribed: 0, commands: new Set(['tomAi.showReleaseLines']),
        fire: { selection: () => ls.selection.forEach((f) => f()), watcher: () => ls.watcher.forEach((f) => f()), todos: () => ls.todos.forEach((f) => f()) },
        addAnswer: { ok: true, record: 'q/t9' },
        deps: undefined as never,
    };
    w.deps = {
        quest: () => 'q',
        products: () => [{ id: 'app', name: 'The App', folder: 'products/app', projects: ['app_client'] }, { id: 'core', name: 'Core' }],
        selectedProduct: () => w.selected,
        onSelectionChange: sub(ls.selection),
        onReleaseViewChange: sub(ls.watcher),
        onTodoFilesChange: sub(ls.todos),
        productView: (ref) => { w.reads.push(`view ${ref}`); return product({ inWork: [model('1.5.0', { status: 'inWork' })] }); },
        candidates: (ref) => { w.reads.push(`candidates ${ref}`); return { ok: true, group: 'cand', candidates: [{ member: 'q/t1', record: 'q/t1', holder: 'q/cand', holderKind: 'candidates', flow: 'accepted', title: 'Own', category: 'B' }] }; },
        holderTitle: () => undefined,
        hasCommand: async (id) => w.commands.has(id),
        execute: async (command, ...args) => { w.calls.push([command, ...args]); return undefined; },
        selectProduct: async (ref) => { w.calls.push(['selectProduct', ref]); return ref === 'gone@q' ? 'Quest q has no product "gone".' : undefined; },
        selectRelease: async (ref, quest) => { w.calls.push(['selectRelease', ref, quest]); return undefined; },
        revealFolder: async (folder) => { w.calls.push(['revealFolder', folder]); },
        pickOwnTodo: async (quest, exclude) => { w.calls.push(['pickOwnTodo', quest, [...exclude].sort()]); return 't9'; },
        addCandidate: (productRef, todo, quest) => { w.calls.push(['addCandidate', productRef, todo, quest]); return w.addAnswer; },
    };
    return w;
}

function page(): { posted: Json[]; webview: { postMessage(m: Json): Promise<boolean> } } {
    const posted: Json[] = [];
    return { posted, webview: { postMessage: async (m) => { posted.push(m); return true; } } };
}
const settle = (): Promise<void> => new Promise((r) => setTimeout(r, 10));

describe('the @TOM PRODUCT views\' host (10_rcy7)', () => {
    test('PSH-1: one reading, redrawn on every change', async () => {
        const w = world();
        const source = new ProductSidebarSource(w.deps);
        const views = (['product', 'candidates'] as const).map((mode) => ({ v: new ProductSidebarView(mode, source, w.deps), p: page() }));
        for (const x of views) { x.v.attach(x.p.webview); await x.v.post(); }
        assert.deepEqual(w.reads, ['view app@q', 'candidates app@q'], 'read once for both');
        assert.equal(w.subscribed, 3);
        assert.equal(views[0].p.posted[0].state.product.ref, 'app@q');
        assert.deepEqual(views[0].p.posted[0].state.buttons, { startRelease: false, releaseLines: true });
        assert.equal(views[1].p.posted[0].state.sections[0].title, 'accepted');
        for (const fire of [w.fire.selection, w.fire.watcher, w.fire.todos]) { fire(); }
        await settle();
        assert.deepEqual(views.map((x) => x.p.posted.length), [4, 4]);
        // A selection naming no product of this quest: the views say so.
        w.selected = undefined;
        w.fire.selection();
        await settle();
        assert.equal(views[0].p.posted.at(-1).state.empty.kind, 'noSelection');
        assert.equal(views[1].p.posted.at(-1).state.empty.kind, 'noSelection');
    });

    test('PSH-2: PRODUCT\'s buttons', async () => {
        const w = world();
        const v = new ProductSidebarView('product', new ProductSidebarSource(w.deps), w.deps);
        const p = page();
        v.attach(p.webview);
        await v.handle({ type: 'pickProduct', ref: 'core@q' });
        await v.handle({ type: 'openRelease', ref: 'app@1.5.0', quest: 'q' });
        await v.handle({ type: 'revealFolder', folder: 'products/app' });
        await v.handle({ type: 'startRelease' });
        await v.handle({ type: 'releaseLines' });
        await v.handle({ type: 'releasePlanning' });
        await v.handle({ type: 'manage' });
        assert.deepEqual(w.calls, [
            ['selectProduct', 'core@q'],
            ['selectRelease', 'app@1.5.0', 'q'], ['workbench.view.extension.tomAi-release-sidebar'],
            ['revealFolder', 'products/app'],
            ['tomAi.startRelease', { product: 'app@q' }],
            ['tomAi.showReleaseLines', { product: 'app@q' }],
            ['tomAi.showReleasePlanning', { product: 'app@q' }],
            ['tomAi.showProductManagement'],
        ]);
        await v.handle({ type: 'pickProduct', ref: 'gone@q' });
        assert.deepEqual(p.posted.at(-1).state.note, { ok: false, text: 'Quest q has no product "gone".' });
    });

    test('PSH-3: CANDIDATES\' actions', async () => {
        const w = world();
        const v = new ProductSidebarView('candidates', new ProductSidebarSource(w.deps), w.deps);
        const p = page();
        v.attach(p.webview);
        await v.handle({ type: 'add' });
        assert.deepEqual(w.calls.slice(0, 2), [['pickOwnTodo', 'q', ['q/t1']], ['addCandidate', 'app@q', 't9', 'q']]);
        assert.deepEqual(p.posted.at(-1).state.note, { ok: true, text: 'q/t9 is a candidate of app@q now.' });
        assert.ok(w.reads.filter((r) => r.startsWith('candidates')).length >= 2, 'read again after the write');
        w.addAnswer = { ok: false, error: 'q/t9 is a change item already.' };
        await v.handle({ type: 'add' });
        assert.deepEqual(p.posted.at(-1).state.note, { ok: false, text: 'q/t9 is a change item already.' });
        w.calls.length = 0;
        await v.handle({ type: 'showInPlanning', member: 'q/t1' });
        await v.handle({ type: 'showInTodoPanel', record: 'q/t1' });
        await v.handle({ type: 'openPlanning' });
        assert.deepEqual(w.calls, [
            ['tomAi.showReleasePlanning', { product: 'app@q', candidate: 'q/t1' }],
            ['tomAi.todo.reveal', 'q/t1'],
            ['tomAi.showReleasePlanning', { product: 'app@q' }],
        ]);
    });

    test('PSH-4: a product of another quest selected', async () => {
        const w = world();
        w.selected = { ref: 'core@core', product: 'core', quest: 'core' };
        const v = new ProductSidebarView('product', new ProductSidebarSource(w.deps), w.deps);
        const p = page();
        v.attach(p.webview);
        await v.post();
        assert.equal(p.posted[0].state.empty.kind, 'noSelection');
        assert.deepEqual(w.reads, [], 'nothing read for another quest\'s product');
        await v.handle({ type: 'startRelease' });
        assert.deepEqual(w.calls, [], 'no product: no command');
    });

    test('PSH-5: registration', () => {
        const notes = fs.readFileSync(path.join(EXT, 'src', 'handlers', 'sidebarNotes-handler.ts'), 'utf8');
        assert.match(notes, /\.\.\.registerProductSidebarViews\(context\)/);
        assert.match(notes, /registerGatedWebviewViewProvider\(VIEW_IDS\.productTodosProduct, productTodosProductProvider/, 'PRODUCT TODOS registered a second time, its own provider instance');
        const pkg = JSON.parse(fs.readFileSync(path.join(EXT, 'package.json'), 'utf8'));
        assert.deepEqual(pkg.contributes.views['tomAi-product-sidebar'].map((x: Json) => x.id),
            [PRODUCT_SIDEBAR_VIEW_IDS.product, 'tomAi.productTodosProduct', PRODUCT_SIDEBAR_VIEW_IDS.candidates, 'tomAi.incomingRequests', 'tomAi.incomingIssues', 'tomAi.acceptedIssues']);
    });
});
