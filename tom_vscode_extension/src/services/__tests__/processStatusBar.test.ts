/**
 * The status bar item `tomAi.processFocus` (release_cycles 02b_rcy3, services/processStatusBar.ts).
 *
 *   SB-1 the focus: `$(play) <todo id>: <position text>`, coloured by its light (idle: the bar's colour), the tooltip
 *        naming the process, the todo, the lane, the pin and the light
 *   SB-2 the selected product and release follow it; a selection alone shows; neither: hidden
 *   SB-3 the item: shown with the text and the colour, hidden with nothing to show
 */

import test, { after, describe } from 'node:test';
import assert from 'node:assert/strict';

import { installVscodeStub } from '../../tools/__tests__/_vscode-stub.js';

const vscodeStub = installVscodeStub({});
// eslint-disable-next-line @typescript-eslint/no-require-imports, @typescript-eslint/naming-convention -- loaded after the stub; a class
const { processStatusBarView, ProcessStatusBar } = require('../processStatusBar.js') as typeof import('../processStatusBar');
after(() => vscodeStub.restore());

const FOCUS = { todoId: 'a1', title: 'Build the parser', process: 'flow', run: 'lane1', position: 'P1 › Work', light: 'running' as const, detail: 'P1 › Work prompt', pinned: true };

describe('the process focus status bar item', () => {
    test('PSB-1: the focus', () => {
        const v = processStatusBarView(FOCUS, undefined)!;
        assert.equal(v.text, '$(play) a1: P1 › Work');
        assert.equal(v.color, 'charts.green');
        assert.match(v.tooltip, /^Process flow on a1 — Build the parser \(lane lane1, pinned\): P1 › Work · running — P1 › Work prompt\n/);
        assert.deepEqual(['needs-you', 'error', 'waiting', 'idle'].map((l) => processStatusBarView({ ...FOCUS, light: l as never }, undefined)!.color),
            ['charts.orange', 'errorForeground', 'charts.yellow', undefined]);
    });

    test('PSB-2: the product and release', () => {
        const product = { product: 'tom_uam', quest: 'tom_uam', name: 'Tom UAM' };
        assert.equal(processStatusBarView(FOCUS, { product, release: { version: '1.0.0' } })!.text, '$(play) a1: P1 › Work  $(package) tom_uam@1.0.0');
        const alone = processStatusBarView(undefined, { product })!;
        assert.deepEqual([alone.text, alone.color], ['$(package) tom_uam', undefined]);
        assert.match(alone.tooltip, /Product Tom UAM \(tom_uam@tom_uam\)/);
        assert.equal(processStatusBarView(undefined, {}), undefined, 'neither: hidden');
        assert.equal(processStatusBarView(undefined, undefined), undefined);
    });

    test('PSB-3: the item', () => {
        const bar = new ProcessStatusBar();
        const item = (bar as unknown as { item: { text: string; color?: { id: string }; show(): void; hide(): void } }).item;
        let shown = 0;
        let hidden = 0;
        item.show = () => { shown++; };
        item.hide = () => { hidden++; };
        bar.update({ ...FOCUS, light: 'error' }, undefined);
        assert.deepEqual([item.text, item.color?.id, shown], ['$(play) a1: P1 › Work', 'errorForeground', 1]);
        bar.update(undefined, undefined);
        assert.equal(hidden, 1);
        bar.dispose();
    });
});
