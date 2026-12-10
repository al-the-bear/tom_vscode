/**
 * The window's selected product and release (services/windowSelection.ts, release_cycles 01b_rcy2).
 *
 *   WS-1 the default: the window quest's product when it has exactly one (marked default); none with two or none; no release
 *   WS-2 select and clear a product (`<product>@<quest>` or bare in the window's quest); a cleared product stays
 *        cleared; an unknown one is refused; listeners hear each change
 *   WS-3 a release selects its product; another product clears a release of another product; the same product keeps it;
 *        clearing the release keeps the product; a malformed release is refused
 *   WS-4 a product removed or moved meanwhile reads as no selection, and its release with it
 *   WS-5 the selection is window state: a new instance on the same state (a reload) reads it again
 */

import test, { describe } from 'node:test';
import assert from 'node:assert/strict';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';

import { parseReleaseRef, WindowSelection, WINDOW_SELECTION_KEY, type SelectionMemento } from '../windowSelection.js';

function questsRoot(): string {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'window-selection-'));
    const record = (quest: string, products: string[]): void => {
        fs.mkdirSync(path.join(root, quest), { recursive: true });
        fs.writeFileSync(path.join(root, quest, 'quest.yaml'),
            `type: folder\nrepositories: []\n${products.length ? `products:\n${products.map((p) => `  - id: ${p}\n    name: ${p.toUpperCase()}\n`).join('')}` : ''}`);
    };
    record('tom_uam', ['tom_uam']);
    record('tom_sqm', ['sqm_app', 'sqm_lib']);
    record('plain', []);
    return root;
}

class Memento implements SelectionMemento {
    readonly data = new Map<string, unknown>();
    get<T>(key: string): T | undefined { return this.data.get(key) as T | undefined; }
    update(key: string, value: unknown): void { this.data.set(key, JSON.parse(JSON.stringify(value))); }
}

function selection(root: string, quest: string, state = new Memento()): { s: WindowSelection; state: Memento } {
    return { s: new WindowSelection({ state, questsRoot: () => root, windowQuest: () => quest }), state };
}

describe('the window\'s selection', () => {
    test('WISE-1: the default', () => {
        const root = questsRoot();
        assert.deepEqual(selection(root, 'tom_uam').s.getSelection(), { product: { ref: 'tom_uam@tom_uam', product: 'tom_uam', quest: 'tom_uam', name: 'TOM_UAM', isDefault: true } });
        assert.deepEqual(selection(root, 'tom_sqm').s.getSelection(), {}, 'two products: none');
        assert.deepEqual(selection(root, 'plain').s.getSelection(), {}, 'no products: none');
        assert.deepEqual(selection(root, '').s.getSelection(), {}, 'no window quest: none');
    });

    test('WISE-2: select and clear a product', async () => {
        const root = questsRoot();
        const { s } = selection(root, 'tom_sqm');
        const heard: string[] = [];
        const sub = s.onDidChangeSelection((sel) => heard.push(sel.product?.ref ?? '-'));
        assert.equal((await s.selectProduct('sqm_lib')).ok, true, 'bare: the window quest');
        assert.equal(s.getSelection().product?.ref, 'sqm_lib@tom_sqm');
        assert.equal(s.getSelection().product?.isDefault, false);
        assert.equal((await s.selectProduct('tom_uam@tom_uam')).ok, true);
        assert.equal(s.getSelection().product?.ref, 'tom_uam@tom_uam');
        const refused = await s.selectProduct('nothing@tom_uam');
        assert.equal(refused.ok, false);
        assert.match(refused.ok ? '' : refused.error, /has no product "nothing"/);
        assert.equal((await s.selectProduct('Bad Ref')).ok, false);
        assert.equal(s.getSelection().product?.ref, 'tom_uam@tom_uam', 'a refusal changes nothing');
        await s.selectProduct(undefined);
        assert.deepEqual(s.getSelection(), {});
        sub.dispose();
        await s.selectProduct('sqm_app');
        assert.deepEqual(heard, ['sqm_lib@tom_sqm', 'tom_uam@tom_uam', '-'], 'each change heard, until disposed');
        // In a quest with one product, a product cleared by hand stays cleared.
        const one = selection(root, 'tom_uam').s;
        await one.selectProduct(undefined);
        assert.deepEqual(one.getSelection(), {}, 'the default does not come back');
    });

    test('WISE-3: releases', async () => {
        const root = questsRoot();
        const { s } = selection(root, 'plain');
        assert.deepEqual(parseReleaseRef('tom_uam@1.2.0'), { product: 'tom_uam', version: '1.2.0' });
        assert.equal(parseReleaseRef('tom_uam@tom_uam'), undefined, 'a quest is no version');
        assert.equal((await s.selectRelease('tom_uam@1.2.0', 'tom_uam')).ok, true);
        assert.deepEqual(s.getSelection(), {
            product: { ref: 'tom_uam@tom_uam', product: 'tom_uam', quest: 'tom_uam', name: 'TOM_UAM', isDefault: false },
            release: { ref: 'tom_uam@1.2.0', product: 'tom_uam', quest: 'tom_uam', version: '1.2.0' },
        }, 'the release selects its product');
        assert.equal((await s.selectRelease('tom_uam@1.3.0')).ok, true, 'the quest of the selected product');
        assert.equal(s.getSelection().release?.version, '1.3.0');
        await s.selectProduct('tom_uam@tom_uam');
        assert.equal(s.getSelection().release?.version, '1.3.0', 'the same product keeps its release');
        await s.selectProduct('sqm_app@tom_sqm');
        assert.equal(s.getSelection().release, undefined, 'another product clears it');
        await s.selectRelease('sqm_app@2.0.0', 'tom_sqm');
        await s.selectRelease(undefined);
        assert.deepEqual([s.getSelection().product?.ref, s.getSelection().release], ['sqm_app@tom_sqm', undefined], 'clearing the release keeps the product');
        assert.equal((await s.selectRelease('sqm_app@latest', 'tom_sqm')).ok, false, 'a version starts with a digit');
        assert.equal((await s.selectRelease('none@1.0.0', 'tom_sqm')).ok, false, 'an unknown product');
    });

    test('WISE-4: a stale product reads as none', async () => {
        const root = questsRoot();
        const { s, state } = selection(root, 'plain');
        await s.selectRelease('sqm_lib@1.0.0', 'tom_sqm');
        assert.equal(s.getSelection().product?.ref, 'sqm_lib@tom_sqm');
        // The product moves to another quest (removed from tom_sqm).
        fs.writeFileSync(path.join(root, 'tom_sqm', 'quest.yaml'), 'type: folder\nrepositories: []\nproducts:\n  - id: sqm_app\n    name: App\n');
        assert.deepEqual(s.getSelection(), {}, 'no selection, no release');
        assert.ok(state.get(WINDOW_SELECTION_KEY), 'what is stored stays (it reads again if the product comes back)');
    });

    test('WISE-5: kept across a reload', async () => {
        const root = questsRoot();
        const { s, state } = selection(root, 'tom_sqm');
        await s.selectRelease('sqm_app@3.1.0');
        const reloaded = selection(root, 'tom_sqm', state).s;
        assert.deepEqual(reloaded.getSelection(), s.getSelection());
        assert.equal(reloaded.getSelection().release?.ref, 'sqm_app@3.1.0');
    });
});
