/**
 * The WORKSPACE RELEASE MAP page's host (release_cycles 10_rcy8; handlers/releaseMap-handler.ts) with stubbed ports.
 *
 *   RMH-1 one page per window: open creates it, a second open reveals it; the map posted on ready with the options and
 *         the quest filter's choices; the release-view watcher's update posts it again; no release view: said
 *   RMH-2 the options: planned releases and a quest build the map again
 *   RMH-3 the clicks: a release node opens its RELEASE EXPLORER, a quest node nothing; a dependency, synchronization
 *         point or owed edge opens the PRM's rendition at its entry, a partner edge its reference todo
 *   RMH-4 the command, its palette title and the RELEASES title menu; registered at activation
 */

import test, { describe } from 'node:test';
import assert from 'node:assert/strict';
import * as fs from 'fs';
import * as path from 'path';

import { installVscodeStub } from '../../tools/__tests__/_vscode-stub.js';
installVscodeStub();

import { ReleaseMapPage, RELEASE_MAP_COMMAND, type MapMessage, type MapPanel, type ReleaseMapDeps } from '../releaseMap-handler.js';
import { scenario } from '../../utils/__tests__/_releaseMapFixture.js';
import type { ReleaseViewAnswer } from '../../utils/releaseView.js';

const EXT = path.resolve(__dirname, '..', '..', '..');
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Json = any;

function world(view: () => ReleaseViewAnswer | undefined = scenario): { deps: ReleaseMapDeps; posted: Json[]; calls: Array<[string, ...unknown[]]>; panels: number; reveals: number; send(m: MapMessage): Promise<void> } {
    let onMessage: ((m: MapMessage) => void) | undefined;
    const w = {
        posted: [] as Json[], calls: [] as Array<[string, ...unknown[]]>, panels: 0, reveals: 0,
        send: async (m: MapMessage) => { onMessage?.(m); await new Promise((r) => setTimeout(r, 5)); },
        deps: undefined as never as ReleaseMapDeps,
    };
    w.deps = {
        view,
        createPanel: (): MapPanel => {
            w.panels++;
            return {
                reveal: () => { w.reveals++; },
                webview: { postMessage: async (m: Json) => { w.posted.push(JSON.parse(JSON.stringify(m))); return true; }, onDidReceiveMessage: (fn) => { onMessage = fn; } },
                onDidDispose: () => undefined,
            };
        },
        openExplorer: async (release, quest) => { w.calls.push(['openExplorer', release, quest]); },
        openEntry: async (file, anchor) => { w.calls.push(['openEntry', file, anchor]); },
        revealTodo: async (ref) => { w.calls.push(['revealTodo', ref]); },
    };
    return w;
}

describe('the WORKSPACE RELEASE MAP page (10_rcy8)', () => {
    test('RMH-1: one page, the map posted', async () => {
        const w = world();
        const page = new ReleaseMapPage(w.deps);
        page.open();
        await w.send({ type: 'ready' });
        assert.equal(w.posted[0].type, 'map');
        assert.deepEqual(w.posted[0].options, { includePlanned: false });
        assert.deepEqual(w.posted[0].quests, ['core', 'q']);
        assert.equal(w.posted[0].map.cycles.length, 1);
        page.open();
        assert.deepEqual([w.panels, w.reveals], [1, 1], 'a second open reveals the page');
        page.update();
        assert.equal(w.posted.at(-1).type, 'map');
        const none = world(() => undefined);
        const empty = new ReleaseMapPage(none.deps);
        empty.open();
        await none.send({ type: 'ready' });
        assert.deepEqual(none.posted[0].type, 'empty');
    });

    test('RMH-2: the options', async () => {
        const w = world();
        const page = new ReleaseMapPage(w.deps);
        page.open();
        await w.send({ type: 'options', includePlanned: true, quest: 'core' });
        const last = w.posted.at(-1);
        assert.deepEqual(last.options, { includePlanned: true, quest: 'core' });
        assert.deepEqual(last.map.edges.map((e: Json) => e.id), ['core@2.4.0#DEP-1']);
        assert.deepEqual(last.quests, ['core', 'q'], 'the filter keeps every quest to choose from');
        await w.send({ type: 'options', includePlanned: true, quest: '' });
        assert.ok(w.posted.at(-1).map.nodes.some((n: Json) => n.id === 'app@1.6.0'));
    });

    test('RMH-3: the clicks', async () => {
        const w = world();
        const page = new ReleaseMapPage(w.deps);
        page.open();
        await w.send({ type: 'ready' });
        await w.send({ type: 'openNode', id: 'core@2.4.0' });
        await w.send({ type: 'openNode', id: 'quest:uam' });
        await w.send({ type: 'openEdge', id: 'app@1.5.0#DEP-1' });
        await w.send({ type: 'openEdge', id: 'app@1.5.0#SYNPOI-SYNC-1' });
        await w.send({ type: 'openEdge', id: 'app@1.5.0#partner:core' });
        await w.send({ type: 'openEdge', id: 'app@1.5.0#OWED-1' });
        const prm = '/r/products/app/releases/1.5.0/app.prm.tomspecs.md';
        assert.deepEqual(w.calls, [
            ['openExplorer', 'core@2.4.0', 'core'],
            ['openEntry', prm, 'DEP-1'],
            ['openEntry', prm, 'SYNPOI-SYNC-1'],
            ['revealTodo', 'core/c1'],
            ['openEntry', prm, 'OWED-1'],
        ]);
    });

    test('RMH-4: the command and the menu', () => {
        const pkg = JSON.parse(fs.readFileSync(path.join(EXT, 'package.json'), 'utf8'));
        assert.equal(RELEASE_MAP_COMMAND, 'tomAi.showReleaseMap');
        assert.equal(pkg.contributes.commands.find((c: Json) => c.command === RELEASE_MAP_COMMAND)?.title, '@T: Release Map');
        assert.ok(pkg.contributes.menus['view/title'].some((m: Json) => m.command === RELEASE_MAP_COMMAND && m.when === 'view == tomAi.releases'));
        assert.match(fs.readFileSync(path.join(EXT, 'src', 'extension.ts'), 'utf8'), /registerReleaseMap\(context\)/);
    });
});
