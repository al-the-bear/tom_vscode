/**
 * The todo panel's "Sort groups by stem" (vscimpb175; media/questTodoPanel/grouping.js qtPrefixStem /
 * qtOrderGroupsByStem, main.js's sort picker).
 *
 *   GS-1 the stem: the prefix after its first underscore, a trailing `-` / `_` dropped; none without an underscore
 *   GS-2 the order: stems alphabetically (any case); the same stem in natural order of the whole prefix; then the
 *        groups without a stem alphabetically; `Unprefixed` last; the same prefix of two quests keeps the quest order;
 *        off (the plain grouping) = the natural order of the prefixes, as before
 *   GS-3 the sort picker: the checkbox under "Group by prefix", off by default, its tooltip explaining the stem with an
 *        example; disabled while grouping is off; on, the list's prefix groups follow the stem order at once and the
 *        state saves `groupsByStem: true`; a saved state restores it (as after a reload of the view); Reset turns it
 *        off; the group todos' sections on top are not affected
 *   GS-4 the host keeps it with the panel's other sort settings (QtPanelState.groupsByStem)
 */

import test, { describe } from 'node:test';
import assert from 'node:assert/strict';
import * as vm from 'node:vm';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { JSDOM } from 'jsdom';

const ROOT = join(__dirname, '..', '..', '..');
const media = (...parts: string[]): string => readFileSync(join(ROOT, 'media', ...parts), 'utf-8');

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Win = any;

function grouping(): Win {
    const sandbox: Record<string, unknown> = {};
    vm.createContext(sandbox);
    vm.runInContext(media('questTodoPanel', 'grouping.js'), sandbox);
    return sandbox;
}

const ids = ['vscimpb3_x', '02b_rdv1_x', '01b_flutterm1_x', 'qr1_x', '02_wslayout-3_x', '01b_rdv2_x', 'Checks2_x', 'loose', 'aaa_cleanup1_x', '10_Alpha1_x'];
const todo = (id: string) => ({ id, title: id, status: 'not-started' });

describe('sort groups by stem', () => {
    test('QTGBS-1: the stem', () => {
        const g = grouping();
        assert.equal(g.qtPrefixStem('01b_flutterm'), 'flutterm');
        assert.equal(g.qtPrefixStem('02_wslayout-'), 'wslayout', 'a trailing - dropped');
        assert.equal(g.qtPrefixStem('001_clean_up_'), 'clean_up', 'after the first underscore; a trailing _ dropped');
        assert.equal(g.qtPrefixStem('vscimpb'), '');
        assert.equal(g.qtPrefixStem(''), '');
    });

    test('QTGBS-2: the order', () => {
        const g = grouping();
        const groups = g.qtGroupTodosByPrefix(ids.map(todo));
        assert.deepEqual(Array.from(groups.map((x: Win) => x.prefix)), ['01b_flutterm', '01b_rdv', '02_wslayout-', '02b_rdv', '10_Alpha', 'aaa_cleanup', 'Checks', 'qr', 'vscimpb', ''], 'off: the natural order of the prefixes, as before');
        const byStem = g.qtOrderGroupsByStem(groups);
        assert.deepEqual(Array.from(byStem.map((x: Win) => x.prefix)),
            ['10_Alpha', 'aaa_cleanup', '01b_flutterm', '01b_rdv', '02b_rdv', '02_wslayout-', 'Checks', 'qr', 'vscimpb', ''],
            'stems alphabetically (any case: Alpha, cleanup, flutterm, rdv, wslayout); rdv by its whole prefix; then no stem alphabetically; Unprefixed last');
        assert.deepEqual(groups.map((x: Win) => x.prefix)[0], '01b_flutterm', 'the input is not reordered');
        const quests = g.qtOrderGroupsByStem([{ prefix: '01_rdv', quest: 'qb' }, { prefix: '01_rdv', quest: 'qa' }, { prefix: '', quest: 'qa' }, { prefix: 'x', quest: 'qa' }]);
        assert.deepEqual(Array.from(quests.map((x: Win) => `${x.quest}:${x.prefix}`)), ['qa:01_rdv', 'qb:01_rdv', 'qa:x', 'qa:'], 'the same prefix of two quests: by quest');
    });

    test('QTGBS-3: the sort picker', (t) => {
        const dom = new JSDOM(`<body>${media('questTodoPanel', 'fragment.html')}</body>`, { runScripts: 'outside-only' });
        const w = dom.window as Win;
        t.after(() => w.close());
        const posted: Array<Record<string, Win>> = [];
        w.vscode = { postMessage: (m: Record<string, unknown>) => posted.push(JSON.parse(JSON.stringify(m))), getState: () => undefined, setState: () => undefined };
        w.eval('var qtViewConfig = {};\n' + media('questTodoPanel', 'grouping.js') + media('questTodoPanel', 'main.js'));
        const groupTodo = { id: 'grp1_x', title: 'A group', status: 'group', comprised_of: ['qr1_x'] };
        w.eval(`qtTodos = ${JSON.stringify([...ids.map(todo), groupTodo])};`);
        w.qtExpandAllGroups();
        const order = (): string[] => [...w.document.querySelectorAll('#qt-list-pane .qt-group-header')].map((h: Win) => h.getAttribute('data-qt-group'));
        const before = order();
        assert.deepEqual(before.slice(0, 3), ['01b_flutterm', '01b_rdv', '02_wslayout-'], 'off by default: natural order');

        w.qtToggleSortPicker();
        const box = (): Win => w.document.getElementById('qt-sp-stem');
        assert.ok(box(), 'the checkbox');
        assert.equal(box().checked, false, 'off by default');
        assert.equal(box().disabled, false, 'available while grouped');
        const label = box().closest('label');
        assert.match(label.textContent, /Sort groups by stem/);
        assert.match(label.getAttribute('title'), /01b_flutterm has the stem flutterm/);
        assert.equal(w.document.getElementById('qt-sp-group').closest('label').nextElementSibling, label, 'right under Group by prefix');

        posted.length = 0;
        box().checked = true;
        box().dispatchEvent(new w.Event('change'));
        assert.deepEqual(order().slice(0, 5), ['10_Alpha', 'aaa_cleanup', '01b_flutterm', '01b_rdv', '02b_rdv'], 'reordered at once');
        assert.equal(order().at(-1), '', 'Unprefixed last');
        assert.ok(w.document.querySelector('#qt-list-pane .qt-todogroup-header'), 'the group todo\'s section is still on top');
        assert.equal(posted.filter((m) => m.type === 'qtSaveState').at(-1)!.state.groupsByStem, true, 'kept with the sort settings');
        assert.ok(w.document.getElementById('qt-btn-sort').classList.contains('active-indicator'), 'the Sort button is marked');

        // Grouping off: the option is disabled (and a change does nothing).
        const groupBox = w.document.getElementById('qt-sp-group');
        groupBox.checked = false;
        groupBox.dispatchEvent(new w.Event('change'));
        assert.equal(box().disabled, true, 'disabled without grouping');
        assert.match(box().closest('label').getAttribute('title'), /Only while Group by prefix is on/);
        groupBox.checked = true;
        groupBox.dispatchEvent(new w.Event('change'));
        assert.equal(box().checked, true, 'its state kept');
        assert.equal(order()[0], '10_Alpha');

        // Reset: off again.
        w.document.getElementById('qt-sp-reset').click();
        assert.equal(box().checked, false);
        assert.deepEqual(order(), before);

        // A saved state restores it (as the view does after a reload).
        w.qtHandleMessage({ type: 'qtState', state: { groupsByStem: true } });
        w.qtRenderList();
        assert.equal(order()[0], '10_Alpha', 'restored from the saved state');
        w.qtHandleMessage({ type: 'qtState', state: {} });
        w.qtRenderList();
        assert.deepEqual(order(), before, 'a state without it: off');
    });

    test('QTGBS-4: the host keeps it', () => {
        const host = readFileSync(join(ROOT, 'src', 'handlers', 'questTodoPanel-handler.ts'), 'utf-8');
        assert.match(host, /interface QtPanelState \{[\s\S]*?groupsByStem\?: boolean;[\s\S]*?\}/);
    });
});
