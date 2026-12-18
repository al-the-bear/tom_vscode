/**
 * The @TOM RELEASE views' host (release_cycles 10_rcy6; handlers/releaseSidebarViews-handler.ts) with stubbed ports.
 *
 *   RSH-1 one reading for the four views: read when a view asks and once per change, the release view narrowed to the
 *         selected release (`opts.release`), the todo tree and gate reports of that release only
 *   RSH-2 a selection change and the release-view watcher's event redraw every view (a `state` message each); the
 *         subscriptions are made when the first view attaches, once
 *   RSH-3 the buttons call their commands: Open explorer, a change item and a provider (the explorer at them), Open PRM,
 *         Open folder, Open release todos and a node (the RELEASE TODOS page at it), Open release process; a pick
 *         selects the release; without a selected release the buttons do nothing
 *   RSH-4 no selection: the views say so and offer the releases in work of the selected product; a reading that throws
 *         shows its message
 *   RSH-5 the views are registered with their ids, after RELEASES in @TOM RELEASE; the explorer takes `focus` and the
 *         RELEASE TODOS page `node`
 */

import test, { describe } from 'node:test';
import assert from 'node:assert/strict';
import * as fs from 'fs';
import * as path from 'path';

import { installVscodeStub } from '../../tools/__tests__/_vscode-stub.js';
installVscodeStub();

import { RELEASE_SIDEBAR_VIEW_IDS, ReleaseSidebarSource, ReleaseSidebarView, type ReleaseSidebarDeps } from '../releaseSidebarViews-handler.js';
import { fullRelease, product, stubAnswer } from '../../utils/__tests__/_releaseViewStub.js';
import { fixtureTree } from '../../utils/__tests__/_releaseTodosFixture.js';
import type { ReleaseViewAnswer, ReleaseViewOptions } from '../../utils/releaseView.js';
import type { SidebarSelection } from '../../utils/releaseSidebarModel.js';

const EXT = path.resolve(__dirname, '..', '..', '..');
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Json = any;

const SELECTED: SidebarSelection = { product: { ref: 'app@q', product: 'app', quest: 'q' }, release: { ref: 'app@1.5.0', product: 'app', quest: 'q', version: '1.5.0' } };

interface World {
    deps: ReleaseSidebarDeps;
    calls: Array<[string, ...unknown[]]>;
    reads: ReleaseViewOptions[];
    selection: SidebarSelection;
    fireSelection(): void;
    fireWatcher(): void;
    subscribed: number;
}

function world(o: { answer?: (opts: ReleaseViewOptions) => ReleaseViewAnswer | undefined; selection?: SidebarSelection } = {}): World {
    const listeners = { selection: new Set<() => void>(), watcher: new Set<() => void>() };
    const w: World = {
        calls: [], reads: [], selection: o.selection ?? SELECTED, subscribed: 0,
        fireSelection: () => { for (const l of listeners.selection) { l(); } },
        fireWatcher: () => { for (const l of listeners.watcher) { l(); } },
        deps: undefined as never,
    };
    const answer = o.answer ?? ((): ReleaseViewAnswer => ({ stamp: 's', products: [product({ inWork: [fullRelease()] })], unknownProducts: [] }));
    w.deps = {
        selection: () => w.selection,
        onSelectionChange: (fn) => { w.subscribed++; listeners.selection.add(fn); return { dispose: () => listeners.selection.delete(fn) }; },
        onReleaseViewChange: (fn) => { w.subscribed++; listeners.watcher.add(fn); return { dispose: () => listeners.watcher.delete(fn) }; },
        answer: (opts) => { w.reads.push(opts); return answer(opts); },
        phases: () => [{ id: 'phase3', steps: ['review', 'gate3'] }],
        gateReports: (folder, gates) => { w.calls.push(['gateReports', folder, gates]); return {}; },
        todos: (ref, quest) => { w.calls.push(['todos', ref, quest]); return fixtureTree().tree; },
        windowQuest: () => 'q',
        execute: async (command, ...args) => { w.calls.push([command, ...args]); return undefined; },
        selectRelease: async (ref, quest) => { w.calls.push(['selectRelease', ref, quest]); },
        openPrm: async (r) => { w.calls.push(['openPrm', r.ref]); },
        openFolder: async (folder) => { w.calls.push(['openFolder', folder]); },
        openProcess: async (r) => { w.calls.push(['openProcess', r.ref]); },
    };
    return w;
}

function page(): { posted: Json[]; webview: { postMessage(m: Json): Promise<boolean> } } {
    const posted: Json[] = [];
    return { posted, webview: { postMessage: async (m) => { posted.push(m); return true; } } };
}

describe('the @TOM RELEASE views\' host (10_rcy6)', () => {
    test('RSH-1: one reading for the four views', () => {
        const w = world();
        const source = new ReleaseSidebarSource(w.deps);
        for (const mode of ['release', 'changeSet', 'dependencies', 'todos'] as const) { assert.equal(source.state(mode).release?.ref, 'app@1.5.0'); }
        assert.equal(w.reads.length, 1, 'read once for the four');
        assert.deepEqual(w.reads[0], { product: 'app@q', release: 'app@1.5.0', releasedLimit: 'all' }, 'narrowed to the selected release');
        assert.deepEqual(w.calls.filter((c) => c[0] === 'todos'), [['todos', 'app@1.5.0', 'q']]);
        assert.deepEqual(w.calls.filter((c) => c[0] === 'gateReports').map((c) => c[2]), [['phase3/gate3']]);
    });

    test('RSH-2: a selection change and the watcher redraw every view', async () => {
        const w = world();
        const source = new ReleaseSidebarSource(w.deps);
        const views = (['release', 'changeSet', 'dependencies', 'todos'] as const).map((mode) => ({ view: new ReleaseSidebarView(mode, source, w.deps), page: page() }));
        for (const v of views) { v.view.attach(v.page.webview); await v.view.handle({ type: 'ready' }); }
        assert.equal(w.subscribed, 2, 'subscribed once, when the first view attached');
        assert.deepEqual(views.map((v) => v.page.posted.length), [1, 1, 1, 1]);
        assert.deepEqual(views.map((v) => v.page.posted[0].state.mode), ['release', 'changeSet', 'dependencies', 'todos']);
        // The selection changes: every view redraws from one new reading.
        w.selection = { product: SELECTED.product };
        w.fireSelection();
        assert.deepEqual(views.map((v) => v.page.posted.length), [2, 2, 2, 2]);
        assert.ok(views.every((v) => v.page.posted[1].state.empty?.kind === 'noRelease'));
        assert.equal(w.reads.length, 2);
        assert.deepEqual(w.reads[1], { product: 'app@q', releasedLimit: 0 }, 'no release: the selected product\'s releases');
        // The watcher's event.
        w.selection = SELECTED;
        w.fireWatcher();
        assert.ok(views.every((v) => v.page.posted[2].state.release?.ref === 'app@1.5.0'));
        assert.equal(w.reads.length, 3);
    });

    test('RSH-3: the buttons call their commands', async () => {
        const w = world();
        const source = new ReleaseSidebarSource(w.deps);
        const view = new ReleaseSidebarView('release', source, w.deps);
        const target = { release: 'app@1.5.0', quest: 'q' };
        await view.handle({ type: 'openExplorer' });
        await view.handle({ type: 'openItem', id: 'CHI-ITEM-1' });
        await view.handle({ type: 'openProvider', id: 'PRV-PROV-1' });
        await view.handle({ type: 'openPrm' });
        await view.handle({ type: 'openFolder' });
        await view.handle({ type: 'openTodos' });
        await view.handle({ type: 'openTodos', node: 'q/g2' });
        await view.handle({ type: 'openProcess' });
        await view.handle({ type: 'pick', ref: 'app@1.6.0', quest: 'q' });
        assert.deepEqual(w.calls.filter((c) => !['todos', 'gateReports'].includes(String(c[0]))), [
            ['tomAi.showReleaseExplorer', target],
            ['tomAi.showReleaseExplorer', { ...target, focus: 'item:CHI-ITEM-1' }],
            ['tomAi.showReleaseExplorer', { ...target, focus: 'provider:PRV-PROV-1' }],
            ['openPrm', 'app@1.5.0'],
            ['openFolder', '/r/products/app/releases/1.5.0'],
            ['tomAi.showReleaseTodos', target],
            ['tomAi.showReleaseTodos', { ...target, node: 'q/g2' }],
            ['openProcess', 'app@1.5.0'],
            ['selectRelease', 'app@1.6.0', 'q'],
        ]);
        // No selected release: the release's buttons do nothing.
        const none = world({ selection: {} });
        const idle = new ReleaseSidebarView('release', new ReleaseSidebarSource(none.deps), none.deps);
        for (const type of ['openExplorer', 'openPrm', 'openFolder', 'openTodos', 'openProcess']) { await idle.handle({ type }); }
        assert.deepEqual(none.calls, []);
    });

    test('RSH-4: no selection, and a reading that throws', async () => {
        const w = world({ selection: { product: SELECTED.product }, answer: () => stubAnswer() });
        const view = new ReleaseSidebarView('changeSet', new ReleaseSidebarSource(w.deps), w.deps);
        const p = page();
        view.attach(p.webview);
        view.post();
        assert.equal(p.posted[0].state.empty.kind, 'noRelease');
        assert.deepEqual(p.posted[0].state.empty.picks.map((x: Json) => x.ref), ['app@1.5.0']);
        const broken = world({ answer: () => { throw new Error('the PRM cache is gone'); } });
        const bview = new ReleaseSidebarView('release', new ReleaseSidebarSource(broken.deps), broken.deps);
        const bp = page();
        bview.attach(bp.webview);
        bview.post();
        assert.match(bp.posted[0].state.empty.text, /could not be read: the PRM cache is gone/);
    });

    test('RSH-5: registration and the pages\' focus', () => {
        const pkg = JSON.parse(fs.readFileSync(path.join(EXT, 'package.json'), 'utf8'));
        const ids = pkg.contributes.views['tomAi-release-sidebar'].map((v: Json) => v.id);
        assert.deepEqual(ids.slice(1, 5), Object.values(RELEASE_SIDEBAR_VIEW_IDS));
        assert.ok(pkg.contributes.views['tomAi-release-sidebar'].slice(1, 5).every((v: Json) => v.type === 'webview'));
        const notes = fs.readFileSync(path.join(EXT, 'src', 'handlers', 'sidebarNotes-handler.ts'), 'utf8');
        assert.match(notes, /\.\.\.registerReleaseSidebarViews\(context\)/);
        const explorer = fs.readFileSync(path.join(EXT, 'src', 'handlers', 'releaseExplorer-handler.ts'), 'utf8');
        assert.match(explorer, /pages!\.open\(ref, quest, o\?\.preserveFocus === true, typeof o\?\.focus === 'string' \? o\.focus : undefined\)/);
        const todos = fs.readFileSync(path.join(EXT, 'src', 'handlers', 'releaseTodos-handler.ts'), 'utf8');
        assert.match(todos, /pages!\.open\(target\.ref, target\.quest, node\)/);
    });
});
