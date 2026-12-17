/**
 * RELEASE TODOS' page (media/releaseTodos/main.js) in a JSDOM running the real script, fed the real tree
 * (utils/releaseTodosTree.ts) of the fixture; the host is the posted messages.
 *
 *   RTD-1 render: the header (release, kind, line, light, position, Open release process), the missing phases' Add
 *         buttons, the nodes with their chips (status, release phase, own and inherited work type, process badge,
 *         another quest's read-only member, deleted), the phase hold
 *   RTD-2 fold a node; hide completed and cancelled nodes
 *   RTD-3 drag a member onto a release phase todo (a move), onto a sibling of its phase (a reorder)
 *   RTD-4 the refused move's reason shown on its node; the buttons' messages (add, remove, remove selected, work type,
 *         open, show, remove a release phase todo, add a release phase todo)
 */

import test, { describe } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { JSDOM } from 'jsdom';

import { treeForPage } from '../releaseTodosTree';
import { fixtureTree } from './_releaseTodosFixture';

const ROOT = join(__dirname, '..', '..', '..');
const asset = (file: string): string => readFileSync(join(ROOT, 'media', 'releaseTodos', file), 'utf-8');

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Win = any;

function setup(): { w: Win; posted: Array<Record<string, unknown>> } {
    const body = asset('index.html').split('<body>')[1].split('<script')[0];
    const dom = new JSDOM(`<!DOCTYPE html><body>${body}</body>`, { runScripts: 'outside-only' });
    const w = dom.window as Win;
    const posted: Array<Record<string, unknown>> = [];
    w.acquireVsCodeApi = () => ({ postMessage: (m: Record<string, unknown>) => posted.push(JSON.parse(JSON.stringify(m))) });
    w.eval(asset('main.js'));
    return { w, posted };
}
const HEADER = { release: 'app@1.5.0', kind: 'minor', line: '1.x', light: 'waiting', lightLabel: 'waiting', position: 'phase3 › review' };
function send(w: Win, refused?: { key?: string; reason: string }): void {
    const data = JSON.parse(JSON.stringify({ type: 'tree', header: HEADER, tree: treeForPage(fixtureTree().tree), ...(refused ? { refused } : {}) }));
    w.dispatchEvent(new w.MessageEvent('message', { data }));
}
const q = (w: Win, sel: string): Win => w.document.querySelector(sel);
const node = (w: Win, key: string): Win => q(w, `.node[data-key="${key}"]`);
const row = (w: Win, key: string): Win => q(w, `.row[data-key="${key}"]`);
const chips = (w: Win, key: string): string[] => [...row(w, key).querySelectorAll('.chip')].map((c: Win) => c.textContent);
const text = (el: Win): string => el.textContent.replace(/\s+/g, ' ').trim();

function dragTo(w: Win, from: Win, to: Win): void {
    from.dispatchEvent(new w.Event('dragstart', { bubbles: true }));
    to.dispatchEvent(new w.Event('dragover', { bubbles: true, cancelable: true }));
    to.dispatchEvent(new w.Event('drop', { bubbles: true, cancelable: true }));
}

describe('RELEASE TODOS page', () => {
    test('RTD-1: render', () => {
        const { w, posted } = setup();
        assert.deepEqual(posted, [{ type: 'ready' }]);
        send(w);
        assert.match(text(q(w, 'h1')), /app@1\.5\.0 minor line 1\.x\s*● waiting/);
        assert.equal(text(q(w, '.position')), 'process at phase3 › review');
        assert.ok(q(w, 'button.openProcess'));
        assert.deepEqual([...w.document.querySelectorAll('.missing button')].map(text), ['phase4']);
        assert.deepEqual([...node(w, 'q/rel').querySelector('.children').children].map((c: Win) => c.dataset.key), ['q/ph1', 'q/ph2', 'q/ph3']);
        assert.deepEqual(chips(w, 'q/ph2'), ['group', 'phase2', 'tom_release']);
        assert.deepEqual(chips(w, 'q/t2'), ['completed', 'tom_group']);
        assert.ok(row(w, 'q/t2').querySelector('.chip.worktype.inherited'), 'the inherited work type marked');
        assert.deepEqual(chips(w, 'q/t4'), ['in-progress', 'tom_release', 'tom_dev: implement › code']);
        assert.ok(node(w, 'q/cgp').classList.contains('readOnly'));
        assert.ok(chips(w, 'q/cgp').includes('core'));
        assert.equal(row(w, 'q/cgp').querySelector('.addMember'), null, 'another quest\'s group takes no members here');
        assert.ok(row(w, 'q/cgp').querySelector('.remove'), 'its pointer is removed here');
        assert.ok(chips(w, 'q/told').includes('deleted'));
        assert.equal(text(node(w, 'q/ph2').querySelector('.hold')), 'phase hold: waits for core/cg');
    });

    test('RTD-2: fold and hide', () => {
        const { w } = setup();
        send(w);
        q(w, '.fold[data-key="q/g1"]').click();
        assert.ok(node(w, 'q/g1').classList.contains('folded'));
        q(w, '.fold[data-key="q/g1"]').click();
        assert.ok(!node(w, 'q/g1').classList.contains('folded'));
        const hide = q(w, '#hideDone');
        hide.checked = true;
        hide.dispatchEvent(new w.Event('change', { bubbles: true }));
        assert.ok(node(w, 'q/ph1').classList.contains('hideDone'));
        assert.ok(!node(w, 'q/ph2').classList.contains('hideDone'));
    });

    test('RTD-3: drag a member', () => {
        const { w, posted } = setup();
        send(w);
        posted.length = 0;
        dragTo(w, row(w, 'q/g2'), row(w, 'q/ph3'));
        dragTo(w, row(w, 'q/cgp'), row(w, 'q/g2'));
        dragTo(w, row(w, 'q/t4'), row(w, 'q/t3'));
        assert.deepEqual(posted, [
            { type: 'move', member: 'q/g2', to: 'q/ph3' },
            { type: 'reorder', parent: 'q/ph2', phase: 0, members: ['q/cgp', 'q/g2'] },
            { type: 'move', member: 'q/t4', to: 'q/ph3' },
        ]);
    });

    test('RTD-4: the refused move and the buttons', () => {
        const { w, posted } = setup();
        send(w, { key: 'q/t3', reason: 'q/t3 depends on q/g2, a member of a later phase' });
        assert.equal(text(node(w, 'q/t3').querySelector('.refused')), 'q/t3 depends on q/g2, a member of a later phase');
        posted.length = 0;
        row(w, 'q/ph3').querySelector('.addMember').click();
        row(w, 'q/t3').querySelector('.remove').click();
        row(w, 'q/t3').querySelector('.workType').click();
        row(w, 'q/t3').querySelector('.open').click();
        row(w, 'q/t3').querySelector('.show').click();
        row(w, 'q/ph3').querySelector('.removePhaseTodo').click();
        q(w, '.missing button').click();
        for (const k of ['q/g2', 'q/cgp']) { const c = row(w, k).querySelector('.select'); c.checked = true; c.dispatchEvent(new w.Event('change', { bubbles: true })); }
        q(w, 'button.removeSelected').click();
        q(w, 'button.openProcess').click();
        assert.deepEqual(posted, [
            { type: 'addMember', parent: 'q/ph3' }, { type: 'remove', parent: 'q/ph3', members: ['q/t3'] }, { type: 'workType', node: 'q/t3' },
            { type: 'open', key: 'q/t3' }, { type: 'show', key: 'q/t3' }, { type: 'removePhaseTodo', phaseTodo: 'q/ph3' },
            { type: 'addPhaseTodo', releasePhase: 'phase4' }, { type: 'remove', parent: 'q/ph2', members: ['q/g2', 'q/cgp'] }, { type: 'openProcess' },
        ]);
    });
});
