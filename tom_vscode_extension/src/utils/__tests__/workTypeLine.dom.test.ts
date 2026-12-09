/**
 * The work-type pickers (collab_execution 05_cex3) in a JSDOM running the real scripts: the shared line
 * (media/shared/workTypeLine.js), the Prompt Queue editor's run tab line and item chip, @TOM › RUNS and the PROCESS
 * view's run header.
 *
 *   WTL-1 the line: three label/picker buttons with value and source, the warning on a value that does not fit, the
 *         lock (buttons read-only), the default lane's note; a click posts pickWorkType, a disabled one nothing
 *   WTL-2 the queue editor: the tab's run's line under its defaults, posting pickWorkType; an item that has not
 *         started shows `work type: X (source)`, its chip posts editItemWorkType while it is staged or pending
 *   WTL-3 RUNS: the line under this window's runs only; a click on it posts pickWorkType, not selectRun
 *   WTL-4 the PROCESS view: the line under the runs; a click posts pickWorkType
 */

import test, { describe } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { JSDOM } from 'jsdom';

const ROOT = join(__dirname, '..', '..', '..');
const media = (...parts: string[]): string => readFileSync(join(ROOT, 'media', ...parts), 'utf-8');

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Win = any;

const LINE = {
    run: 'chg1',
    fields: [
        { category: 'todo', label: 'Todo', value: 'group_flow', source: 'group g1' },
        { category: 'queuedPrompt', label: 'Queued prompt', value: 'prompt_qa', source: 'run' },
        { category: 'chatPrompt', label: 'Chat prompt', value: 'gone', source: 'quest', invalid: 'no process gone' },
    ],
};
const fields = (root: Win): Win[] => [...root.querySelectorAll('.wt-field')];

function bare(): Win {
    const w = new JSDOM('<!DOCTYPE html><body><div id="host"></div></body>', { runScripts: 'outside-only' }).window as Win;
    w.eval(media('shared', 'workTypeLine.js'));
    return w;
}

describe('the work-type pickers', () => {
    test('WTL-1: the shared line', () => {
        const w = bare();
        const api = w.TomWorkTypeLine;
        assert.equal(api.html(undefined), '');
        const host = w.document.getElementById('host');
        host.innerHTML = api.html(LINE);
        const btns = fields(host);
        assert.deepEqual(btns.map((b) => b.dataset.wtCategory), ['todo', 'queuedPrompt', 'chatPrompt']);
        assert.deepEqual(btns.map((b) => b.querySelector('.wt-label').textContent), ['Todo', 'Queued prompt', 'Chat prompt']);
        assert.equal(btns[0].querySelector('.wt-value').textContent, 'group_flow (group g1)');
        assert.ok(btns[2].querySelector('.wt-warning'), 'the warning on a value that does not fit');
        assert.ok(!btns[0].querySelector('.wt-warning'));
        assert.ok(!host.querySelector('.wt-lock'));
        const posted: Win[] = [];
        const keep = (m: Win): void => { posted.push(JSON.parse(JSON.stringify(m))); };
        api.bind(host, keep);
        api.bind(host, keep);
        btns[1].click();
        assert.deepEqual(posted, [{ type: 'pickWorkType', run: 'chg1', category: 'queuedPrompt' }], 'bound once');
        host.innerHTML = api.html({ ...LINE, locked: 'a release lane' });
        assert.ok(host.querySelector('.wt-lock'), 'the lock icon');
        assert.ok(fields(host).every((b) => b.disabled), 'read-only');
        fields(host)[0].click();
        assert.equal(posted.length, 1, 'a locked field posts nothing');
        host.innerHTML = api.html({ ...LINE, run: 'default', note: 'the quest\'s work types' });
        assert.ok(host.querySelector('.wt-note'), 'the default lane\'s note');
    });

    test('WTL-2: the Prompt Queue editor', (t) => {
        const html = media('queueEditor', 'index.html').replace(/<script[\s\S]*?<\/script>/g, '');
        const w = new JSDOM(html, { runScripts: 'outside-only' }).window as Win;
        t.after(() => w.close());
        const posted: Win[] = [];
        let kept: Win = {};
        w.acquireVsCodeApi = () => ({ postMessage: (m: Win) => posted.push(JSON.parse(JSON.stringify(m))), setState: (s: Win) => { kept = s; }, getState: () => kept });
        const item = (id: string, status: string): Win => ({
            id, status, type: 'normal', template: '(None)', createdAt: '2026-12-09T10:00:00.000Z', originalText: 'x', expandedText: 'x',
            run: 'chg1', repeatCount: 'todo:q/x1', workTypeLine: 'work type: todo_flow (run)',
        });
        w.__INIT__ = {
            state: { items: [item('i1', 'staged'), item('i2', 'sending')], autoSend: true, processRuns: ['default', 'chg1'], currentRun: 'chg1', workTypeLines: { chg1: LINE } },
            queueDefaultPickerHtml: '<select id="queueDefault-transport-profile"></select>',
            addFormPickerHtml: '<select id="addForm-transport-profile"></select>',
        };
        w.eval([media('shared', 'workTypeLine.js'), media('shared', 'queueEntryUtils.js'), media('shared', 'queueEntryRenderFunctions.js'), media('shared', 'queueEntryMessageHandlers.js'), media('queueEditor', 'main.js')].join('\n;\n'));
        const d = w.document;
        const line = d.getElementById('runWorkTypeLine');
        assert.equal(fields(line).length, 3, 'the tab\'s run\'s line');
        fields(line)[0].click();
        assert.deepEqual(posted.filter((m) => m.type === 'pickWorkType'), [{ type: 'pickWorkType', run: 'chg1', category: 'todo' }]);
        const chips = [...d.querySelectorAll('.work-type-badge')];
        assert.equal(chips.length, 2);
        assert.ok(chips.every((c: Win) => /work type: todo_flow \(run\)/.test(c.textContent)));
        // Inline handlers do not run in this JSDOM: the staged item's chip names its call, which posts; the sending one's none.
        const calls = chips.map((c: Win) => c.getAttribute('onclick') ?? '');
        assert.equal(calls.filter((c: string) => /editItemWorkType\('i1'\)/.test(c)).length, 1, 'the staged item\'s chip pins');
        assert.equal(calls.filter((c: string) => c === '').length, 1, 'a sending item\'s chip does not pin');
        w.editItemWorkType('i1');
        assert.deepEqual(posted.filter((m) => m.type === 'editItemWorkType'), [{ type: 'editItemWorkType', id: 'i1' }]);
    });

    test('WTL-3: @TOM › RUNS', () => {
        const body = media('runsOverview', 'index.html').split('<body>')[1]?.split('<script')[0] ?? '<div id="root"></div>';
        const w = new JSDOM(`<!DOCTYPE html><body>${body}</body>`, { runScripts: 'outside-only' }).window as Win;
        const posted: Win[] = [];
        // Both tiles unfolded by hand.
        let saved: Win = { folded: { me: { expanded: true, needsUser: false }, them: { expanded: true, needsUser: false } } };
        w.acquireVsCodeApi = () => ({ postMessage: (m: Win) => posted.push(JSON.parse(JSON.stringify(m))), getState: () => saved, setState: (s: Win) => { saved = s; } });
        w.__INIT__ = {};
        w.eval([media('shared', 'windowFront.js'), media('shared', 'workTypeLine.js'), media('runsOverview', 'main.js')].join('\n;\n'));
        const run = (name: string): Win => ({ run: name, state: 'idle', pending: 0 });
        w.dispatchEvent(new w.MessageEvent('message', { data: { type: 'runs', workTypeLines: { chg1: LINE, other: { ...LINE, run: 'other' } }, windows: [
            { windowId: 'me', quest: 'qa', isThisWindow: true, alive: true, runs: [run('chg1')] },
            { windowId: 'them', quest: 'qb', isThisWindow: false, alive: true, runs: [run('other')] },
        ] } }));
        const d = w.document;
        const lines = [...d.querySelectorAll('.wt-line')];
        assert.deepEqual(lines.map((l: Win) => l.dataset.wtRun), ['chg1'], 'this window\'s runs only');
        fields(lines[0])[2].click();
        assert.deepEqual(posted.filter((m) => m.type === 'pickWorkType' || m.type === 'selectRun'), [{ type: 'pickWorkType', run: 'chg1', category: 'chatPrompt' }]);
    });

    test('WTL-4: the PROCESS view', () => {
        const body = media('processPanel', 'index.html').split('<body>')[1].split('<script')[0];
        const w = new JSDOM(`<!DOCTYPE html><body>${body}</body>`, { runScripts: 'outside-only' }).window as Win;
        const posted: Win[] = [];
        w.acquireVsCodeApi = () => ({ postMessage: (m: Win) => posted.push(JSON.parse(JSON.stringify(m))), getState: () => ({}), setState: () => undefined });
        w.marked = { parse: (s: string) => s };
        w.eval([media('shared', 'workTypeLine.js'), media('processPanel', 'main.js')].join('\n;\n'));
        w.dispatchEvent(new w.MessageEvent('message', { data: {
            type: 'state', quest: 'qa', run: 'default', state: {}, runs: [{ run: 'default', current: true }],
            workTypeLine: { ...LINE, run: 'default', note: 'the quest\'s work types' },
        } }));
        const line = w.document.querySelector('.wt-line');
        assert.ok(line, 'under the runs');
        fields(line)[1].click();
        assert.deepEqual(posted.filter((m) => m.type === 'pickWorkType'), [{ type: 'pickWorkType', run: 'default', category: 'queuedPrompt' }]);
    });
});
