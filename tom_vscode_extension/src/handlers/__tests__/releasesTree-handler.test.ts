/**
 * The RELEASES tree's controller (handlers/releasesTree-handler.ts) and the selected product and release on the status
 * bar (services/releaseSelectionStatusBar.ts), release_cycles 10_rcy3, on a stubbed release view.
 *
 *   RTH-1 a click on a release selects it (with its quest), on a product selects the product; *show all* lists the rest
 *   RTH-2 a selection made elsewhere is revealed (a release beyond the first three shows its group whole first)
 *   RTH-3 the refresh on the watcher's event reads the view again and redraws
 *   RTH-4 the status bar item: `$(package) app · 1.5.0` with the tooltip (product@quest, kind, position, light), the
 *         product alone, "no product selected" with products, hidden without products and selection
 *   RTH-5 the package.json contributions: the view first in @TOM RELEASE, its menus by context value
 */

import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import * as fs from 'fs';
import * as path from 'path';

import { installVscodeStub } from '../../tools/__tests__/_vscode-stub.js';
installVscodeStub();

import { ReleasesTreeController, RELEASES_COMMANDS, RELEASES_VIEW_ID } from '../releasesTree-handler.js';
import { ReleaseSelectionStatusBar, releaseSelectionStatusView } from '../../services/releaseSelectionStatusBar.js';
import { RELEASE_TREE_CONTEXT, type ReleaseTreeRow } from '../../utils/releasesTreeModel.js';
import type { WindowSelectionState } from '../../services/windowSelection.js';
import { stubAnswer } from '../../utils/__tests__/_releaseViewStub.js';

const EXT = path.join(__dirname, '..', '..', '..');

function controller(selection: WindowSelectionState = {}) {
    const calls: string[] = [];
    const revealed: string[] = [];
    let builds = 0;
    const state = { selection };
    const c = new ReleasesTreeController({
        build: () => { builds++; return stubAnswer(); },
        selection: () => state.selection,
        selectRelease: async (ref, quest) => { calls.push(`release ${ref} ${quest}`); },
        selectProduct: async (ref) => { calls.push(`product ${ref}`); },
        reveal: (row) => { revealed.push(row.id); },
        openExplorer: (ref, quest) => { calls.push(`explorer ${ref} ${quest}`); },
    });
    return { c, calls, revealed, state, builds: () => builds };
}

const walk = (c: ReleasesTreeController, ...ids: string[]): ReleaseTreeRow => {
    let rows = c.children();
    let row: ReleaseTreeRow | undefined;
    for (const id of ids) {
        row = rows.find((r) => r.id === id);
        assert.ok(row, `${id} in ${rows.map((r) => r.id).join(', ')}`);
        rows = c.children(row);
    }
    return row!;
};

describe('the RELEASES tree controller (10_rcy3)', () => {
    test('RTH-1: clicks select', async () => {
        const { c, calls } = controller();
        await c.click(walk(c, 'quest:q', 'product:app@q', 'group:app@q:inWork', 'release:app@q:1.5.0'));
        await c.click(walk(c, 'quest:q', 'product:app@q'));
        assert.deepEqual(calls, ['release app@1.5.0 q', 'explorer app@1.5.0 q', 'product app@q'], 'a click on a release selects it and opens its explorer');
        let fired = 0;
        c.onDidChange(() => { fired++; });
        await c.click(walk(c, 'quest:q', 'product:app@q', 'group:app@q:released', 'showAll:app@q'));
        assert.equal(fired, 1);
        assert.equal(c.children(walk(c, 'quest:q', 'product:app@q', 'group:app@q:released')).length, 5);
    });

    test('RTH-2: a selection made elsewhere is revealed', async () => {
        const { c, revealed, state } = controller({ product: { ref: 'app@q', product: 'app', quest: 'q', name: 'The App', isDefault: false } });
        await c.revealSelection();
        state.selection = { ...state.selection, release: { ref: 'app@1.0.0', product: 'app', quest: 'q', version: '1.0.0' } };
        let fired = 0;
        c.onDidChange(() => { fired++; });
        await c.revealSelection();
        assert.deepEqual(revealed, ['product:app@q', 'release:app@q:1.0.0']);
        assert.equal(fired, 1, 'its released group shown whole first');
        assert.equal(c.selectedRelease()?.ref, 'app@1.0.0');
    });

    test('RTH-3: the refresh on the watcher\'s event', async () => {
        const { c, builds } = controller();
        c.children();
        let fired = 0;
        c.onDidChange(() => { fired++; });
        await c.refresh();
        assert.deepEqual([builds(), fired], [2, 1]);
    });

    test('RTH-4: the status bar item', () => {
        const answer = stubAnswer();
        const release = answer.products[0].inWork[0];
        const product = { ref: 'app@q', product: 'app', quest: 'q', name: 'The App', isDefault: false };
        const v = releaseSelectionStatusView({ product, release: { ref: 'app@1.5.0', product: 'app', quest: 'q', version: '1.5.0' } }, release, true)!;
        assert.equal(v.text, '$(package) app · 1.5.0');
        assert.equal(v.tooltip, 'Product The App (app@q)\nRelease app@1.5.0 · minor · phase3 › review · needs you\nClick: the RELEASES view.');
        assert.equal(releaseSelectionStatusView({ product }, undefined, true)!.text, '$(package) app');
        assert.equal(releaseSelectionStatusView({}, undefined, true)!.text, '$(package) no product selected');
        assert.equal(releaseSelectionStatusView({}, undefined, false), undefined, 'hidden: no products, nothing selected');
        const bar = new ReleaseSelectionStatusBar();
        const item = (bar as unknown as { item: { text: string; command?: string; show(): void; hide(): void } }).item;
        let shown = 0; let hidden = 0;
        item.show = () => { shown++; }; item.hide = () => { hidden++; };
        bar.update({ product }, undefined, true);
        assert.deepEqual([item.text, item.command, shown], ['$(package) app', 'tomAi.releases.focus', 1]);
        bar.update({}, undefined, false);
        assert.equal(hidden, 1);
        bar.dispose();
    });

    test('RTH-5: the contributions', () => {
        const pkg = JSON.parse(fs.readFileSync(path.join(EXT, 'package.json'), 'utf8'));
        assert.equal(pkg.contributes.views['tomAi-release-sidebar'][0].id, RELEASES_VIEW_ID);
        const commands = new Set((pkg.contributes.commands as Array<{ command: string }>).map((x) => x.command));
        for (const id of Object.values(RELEASES_COMMANDS)) { assert.ok(commands.has(id), `${id} contributed`); }
        const menu = (pkg.contributes.menus['view/item/context'] as Array<{ command: string; when: string }>).filter((m) => m.when.includes(`view == ${RELEASES_VIEW_ID}`));
        const on = (ctx: string): string[] => menu.filter((m) => m.when.includes(`viewItem == ${ctx}`) || (m.when.includes('viewItem =~') && new RegExp(m.when.split('viewItem =~ /')[1].split('/')[0]).test(ctx))).map((m) => m.command);
        assert.deepEqual([...new Set(on(RELEASE_TREE_CONTEXT.release))], [RELEASES_COMMANDS.openPrm, RELEASES_COMMANDS.openProcess, RELEASES_COMMANDS.openFolder, 'tomAi.releases.checkDependencies', RELEASES_COMMANDS.openExplorer, RELEASES_COMMANDS.openTodos], 'and Check dependencies (10_rcy12)');
        assert.deepEqual([...new Set(on(RELEASE_TREE_CONTEXT.releaseRemote))], [RELEASES_COMMANDS.openProcess, RELEASES_COMMANDS.openExplorer, RELEASES_COMMANDS.openTodos]);
        assert.deepEqual([...new Set(on(RELEASE_TREE_CONTEXT.product))], [RELEASES_COMMANDS.releasePlanning, 'tomAi.showReleaseLines', 'tomAi.startRelease'], 'a product: Release planning, Release lines (10_rcy9), Start release (10_rcy12)');
        assert.deepEqual([...new Set(on(RELEASE_TREE_CONTEXT.notMigrated))], [RELEASES_COMMANDS.migrate]);
    });
});
