/**
 * The RELEASE LINES page's host (release_cycles 10_rcy9; handlers/releaseLines-handler.ts) with stubbed ports.
 *
 *   RLH-1 one page per product: open creates it, a second open of the product reveals it, another product gets its own;
 *         the lines posted on ready and on the watcher's update; no lines: said
 *   RLH-2 the clicks: a release opens its RELEASE EXPLORER, an unknown one nothing; Consolidate runs tomAi_consolidate
 *         for the product, posts its answer and draws the page again
 *   RLH-3 the command's argument: `<product>@<quest>`, a bare id in the window's quest, {product}, a RELEASES row
 *   RLH-4 the command, its palette title and the RELEASES product menu; registered at activation; the explorer's
 *         Release lines link opens it for the release's product
 */

import test, { describe } from 'node:test';
import assert from 'node:assert/strict';
import * as fs from 'fs';
import * as path from 'path';

import { installVscodeStub } from '../../tools/__tests__/_vscode-stub.js';
installVscodeStub();

import { productOfArg, ReleaseLinesPages, RELEASE_LINES_COMMAND, type LinesMessage, type LinesPanel, type ReleaseLinesDeps } from '../releaseLines-handler.js';
import { ReleaseExplorerPages, type ExplorerDeps, type ExplorerMessage, type ExplorerPanel } from '../releaseExplorer-handler.js';
import { buildReleaseLines, type ReleaseLines } from '../../utils/releaseLines.js';
import { LINES_NOW, linesScenario } from '../../utils/__tests__/_releaseLinesFixture.js';
import { input } from '../../utils/__tests__/_releaseViewStub.js';

const EXT = path.resolve(__dirname, '..', '..', '..');
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Json = any;

const linesOf = (product: string): ReleaseLines | { error: string } => buildReleaseLines(linesScenario(), product, { now: LINES_NOW }) ?? { error: `There is no product ${product}.` };

function world(): { deps: ReleaseLinesDeps; posted: Record<string, Json[]>; calls: Array<[string, ...unknown[]]>; titles: string[]; reveals: number; send(title: string, m: LinesMessage): Promise<void> } {
    const handlers = new Map<string, (m: LinesMessage) => void>();
    const w = {
        posted: {} as Record<string, Json[]>, calls: [] as Array<[string, ...unknown[]]>, titles: [] as string[], reveals: 0,
        send: async (title: string, m: LinesMessage) => { handlers.get(title)?.(m); await new Promise((r) => setTimeout(r, 5)); },
        deps: undefined as never as ReleaseLinesDeps,
    };
    w.deps = {
        lines: linesOf,
        createPanel: (title): LinesPanel => {
            w.titles.push(title);
            w.posted[title] = [];
            return {
                reveal: () => { w.reveals++; },
                webview: { postMessage: async (m: Json) => { w.posted[title].push(JSON.parse(JSON.stringify(m))); return true; }, onDidReceiveMessage: (fn) => { handlers.set(title, fn); } },
                onDidDispose: () => undefined,
            };
        },
        openExplorer: async (release, quest) => { w.calls.push(['openExplorer', release, quest]); },
        runTool: async (name, inp) => { w.calls.push(['runTool', name, inp]); return JSON.stringify({ ok: true, product: 'app@q', major: 1, report: 'products/app/consolidation/major-1.md' }); },
    };
    return w;
}

describe('the RELEASE LINES page (10_rcy9)', () => {
    test('RLH-1: one page per product', async () => {
        const w = world();
        const pages = new ReleaseLinesPages(w.deps);
        pages.open('app@q');
        await w.send('Release Lines: app', { type: 'ready' });
        const posted = w.posted['Release Lines: app'];
        assert.equal(posted[0].type, 'lines');
        assert.deepEqual(posted[0].lines.lanes.map((l: Json) => l.line), ['1.x', '2.x', '1.0.x']);
        pages.open('app@q');
        assert.deepEqual([w.titles.length, w.reveals], [1, 1], 'a second open reveals the page');
        pages.open('core@core');
        assert.deepEqual(w.titles, ['Release Lines: app', 'Release Lines: core']);
        pages.updateAll();
        assert.equal(w.posted['Release Lines: core'].at(-1).type, 'lines', 'the watcher draws every page again');
        pages.open('ghost@q');
        await w.send('Release Lines: ghost', { type: 'ready' });
        assert.deepEqual(w.posted['Release Lines: ghost'].at(-1), { type: 'empty', text: 'There is no product ghost@q.' });
    });

    test('RLH-2: the clicks', async () => {
        const w = world();
        const pages = new ReleaseLinesPages(w.deps);
        pages.open('app@q');
        await w.send('Release Lines: app', { type: 'ready' });
        await w.send('Release Lines: app', { type: 'openRelease', ref: 'app@1.2.0' });
        await w.send('Release Lines: app', { type: 'openRelease', ref: 'app@9.9.9' });
        await w.send('Release Lines: app', { type: 'consolidate' });
        assert.deepEqual(w.calls, [['openExplorer', 'app@1.2.0', 'q'], ['runTool', 'tomAi_consolidate', { product: 'app@q' }]]);
        const posted = w.posted['Release Lines: app'];
        assert.deepEqual(posted.at(-2), { type: 'answer', action: 'Consolidate', ok: true, text: 'report products/app/consolidation/major-1.md' });
        assert.equal(posted.at(-1).type, 'lines', 'drawn again with the new result');
    });

    test('RLH-3: the command\'s argument', () => {
        assert.equal(productOfArg('app@q', 'w'), 'app@q');
        assert.equal(productOfArg('app', 'w'), 'app@w');
        assert.equal(productOfArg({ product: 'app@q' }, 'w'), 'app@q');
        assert.equal(productOfArg({ kind: 'product', productRef: 'core@core', product: 'core' }, 'w'), 'core@core', 'a RELEASES row');
        assert.equal(productOfArg(undefined, 'w'), undefined);
        assert.equal(productOfArg('app', ''), undefined, 'a bare id without a window quest');
    });

    test('RLH-4: the command, the menu and the explorer\'s link', async () => {
        const pkg = JSON.parse(fs.readFileSync(path.join(EXT, 'package.json'), 'utf8'));
        assert.equal(RELEASE_LINES_COMMAND, 'tomAi.showReleaseLines');
        assert.equal(pkg.contributes.commands.find((c: Json) => c.command === RELEASE_LINES_COMMAND)?.title, '@T: Release Lines');
        assert.ok(pkg.contributes.menus['view/item/context'].some((m: Json) => m.command === RELEASE_LINES_COMMAND && m.when === 'view == tomAi.releases && viewItem == tomRelease.product'));
        assert.match(fs.readFileSync(path.join(EXT, 'src', 'extension.ts'), 'utf8'), /registerReleaseLines\(context\)/);

        // The explorer: its page carries the strip once the input has the lines; its link opens the product's page.
        const opened: string[] = [];
        let onMessage: ((m: ExplorerMessage) => void) | undefined;
        const lines = linesOf('app@q') as ReleaseLines;
        const release = linesScenario().products[0].inWork[0];
        const deps = {
            input: () => input(release, { lines }), windowQuest: () => 'q',
            createPanel: (): ExplorerPanel => ({ reveal: () => undefined, dispose: () => undefined, onDidDispose: () => undefined, webview: { postMessage: async () => true, onDidReceiveMessage: (fn) => { onMessage = fn; } } }),
            openLines: async (product: string) => { opened.push(product); },
        } as unknown as ExplorerDeps;
        new ReleaseExplorerPages(deps).open('app@1.2.0', 'q', false);
        onMessage?.({ type: 'ready' });
        await new Promise((r) => setTimeout(r, 5));
        onMessage?.({ type: 'openLines' });
        await new Promise((r) => setTimeout(r, 5));
        assert.deepEqual(opened, ['app@q']);
    });
});
