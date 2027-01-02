/**
 * Hidden runs and release lanes in the Prompt Queue editor and @TOM › RUNS (media/queueEditor/main.js,
 * media/runsOverview/main.js; collab_execution 02_cex1), in a JSDOM running the real scripts.
 *
 *   HR-1 the editor: the two icon buttons at the far right of the second header; the hidden runs' tabs (hiddenRuns from
 *        the host) left out until Hidden runs is pressed, a hidden run that needs you shown all the same; the release
 *        lanes' tabs left out until Release lanes is pressed, then after the others grouped by product, by version;
 *        both choices kept in the view's state
 *   HR-2 RUNS: hidden runs left out behind "Show <n> hidden runs", a hidden run waiting for the user shown; release
 *        lanes grouped by product, never hidden and without an eye; the eye of a run of this window posts
 *        toggleRunHidden
 *   HR-3 the hosts: the editor's lane state and the PROCESS view's state (its run list and todo picker leave them out
 *        behind the same two buttons, processFocusViews PFV-6) name the hidden runs, the window state carries `hidden`, RUNS writes the
 *        run's queue settings and never hides a release lane
 */

import test, { describe } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { JSDOM } from 'jsdom';

const ROOT = join(__dirname, '..', '..', '..');
const readMedia = (...parts: string[]): string => readFileSync(join(ROOT, 'media', ...parts), 'utf-8');
const src = (...parts: string[]): string => readFileSync(join(ROOT, 'src', ...parts), 'utf-8');

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Win = any;

const RUNS = ['default', 'planning', 'quest-keeper', 'quest-master', 'chg1', 'rel-web-2_0_0', 'rel-tom_uam-1_10_0', 'rel-tom_uam-1_2_0'];
const base = { type: 'normal', template: '(None)', createdAt: '2026-11-11T10:00:00.000Z', status: 'pending', originalText: 'x', expandedText: 'x' };

function editor(t: { after(fn: () => void): void }, items: unknown[] = [], saved: Record<string, unknown> = {}): { w: Win; state: () => Record<string, unknown> } {
    const html = readMedia('queueEditor', 'index.html').replace(/<script[\s\S]*?<\/script>/g, '');
    const w = new JSDOM(html, { runScripts: 'outside-only' }).window as Win;
    t.after(() => w.close());
    let viewState: Record<string, unknown> = { ...saved };
    w.acquireVsCodeApi = () => ({ postMessage: () => undefined, setState: (s: Record<string, unknown>) => { viewState = JSON.parse(JSON.stringify(s)); }, getState: () => viewState });
    w.__INIT__ = {
        state: { items, autoSend: true, processRuns: RUNS, currentRun: 'default', hiddenRuns: ['planning', 'quest-keeper', 'quest-master'] },
        queueDefaultPickerHtml: '<select id="queueDefault-transport-profile"></select>',
        addFormPickerHtml: '<select id="addForm-transport-profile"></select>',
    };
    w.eval([readMedia('shared', 'queueEntryUtils.js'), readMedia('shared', 'queueEntryRenderFunctions.js'), readMedia('shared', 'queueEntryMessageHandlers.js'), readMedia('queueEditor', 'main.js')].join('\n;\n'));
    return { w, state: () => viewState };
}
const tabRuns = (w: Win): string[] => [...w.document.querySelectorAll('#runTabs .run-tab')].map((b: Win) => b.dataset.run);

describe('hidden runs and release lanes', () => {
    test('HR-1: the Prompt Queue editor', (t) => {
        const questionItem = { ...base, id: 'q', status: 'sending', run: 'quest-keeper', waitingForUser: ['question'] };
        const { w, state } = editor(t, [questionItem]);
        const d = w.document;
        const header = d.getElementById('compactionPickers');
        const toggles = header.querySelector('.run-view-toggles');
        assert.ok(toggles, 'in the second header');
        assert.equal(header.lastElementChild, toggles, 'at its far right');
        assert.deepEqual([...toggles.querySelectorAll('button')].map((b: Win) => b.id), ['showHiddenRunsBtn', 'showReleaseLanesBtn', 'prepareReloadBtn'], 'beside them Prepare all windows for reload (reloadready1)');
        assert.deepEqual(tabRuns(w), ['default', 'chg1', 'quest-keeper'], 'hidden runs and release lanes left out; quest-keeper waits for you');
        d.getElementById('showHiddenRunsBtn').click();
        assert.deepEqual(tabRuns(w), ['default', 'chg1', 'planning', 'quest-keeper', 'quest-master']);
        assert.equal(d.getElementById('showHiddenRunsBtn').getAttribute('aria-pressed'), 'true');
        d.getElementById('showReleaseLanesBtn').click();
        assert.deepEqual(tabRuns(w).slice(5), ['rel-tom_uam-1_2_0', 'rel-tom_uam-1_10_0', 'rel-web-2_0_0'], 'after the others, by product, by version');
        assert.deepEqual([...d.querySelectorAll('#runTabs .run-tab-group')].map((g: Win) => g.dataset.product), ['tom_uam', 'web'], 'a label per product');
        assert.deepEqual([state().showHiddenRuns, state().showReleaseLanes], [true, true], 'kept in the view state');
        d.getElementById('showHiddenRunsBtn').click();
        assert.deepEqual(tabRuns(w), ['default', 'chg1', 'quest-keeper', 'rel-tom_uam-1_2_0', 'rel-tom_uam-1_10_0', 'rel-web-2_0_0'], 'release lanes are never hidden');
    });

    test('HR-2: @TOM › RUNS', () => {
        const body = readMedia('runsOverview', 'index.html').split('<body>')[1]?.split('<script')[0] ?? '<div id="root"></div>';
        const w = new JSDOM(`<!DOCTYPE html><body>${body}</body>`, { runScripts: 'outside-only' }).window as Win;
        const posted: Win[] = [];
        let saved: Record<string, unknown> = {};
        w.acquireVsCodeApi = () => ({ postMessage: (m: Win) => posted.push(JSON.parse(JSON.stringify(m))), getState: () => saved, setState: (s: Record<string, unknown>) => { saved = JSON.parse(JSON.stringify(s)); } });
        w.__INIT__ = {};
        w.eval(readMedia('shared', 'windowFront.js') + '\n;\n' + readMedia('runsOverview', 'main.js'));
        const r = (run: string, state = 'idle', hidden = false): Record<string, unknown> => ({ run, state, pending: 0, ...(hidden ? { hidden: true } : {}) });
        const send = (): void => {
            w.dispatchEvent(new w.MessageEvent('message', { data: { type: 'runs', windows: [{ windowId: 'me', quest: 'qa', isThisWindow: true, alive: true, runs: [
                r('default'), r('planning', 'idle', true), r('quest-keeper', 'waiting for user', true), r('quest-master', 'idle', true),
                r('rel-web-2_0_0'), r('rel-tom_uam-1_10_0'), r('rel-tom_uam-1_2_0'), r('chg1'),
            ] }] } }));
        };
        send();
        const rows = (): string[] => [...w.document.querySelectorAll('.window[data-window-id="me"] .run')].map((e: Win) => e.dataset.run);
        assert.deepEqual(rows(), ['default', 'quest-keeper', 'chg1', 'rel-tom_uam-1_2_0', 'rel-tom_uam-1_10_0', 'rel-web-2_0_0'], 'hidden runs out, the one waiting for you shown, release lanes by product');
        assert.deepEqual([...w.document.querySelectorAll('.release-group')].map((g: Win) => g.dataset.product), ['tom_uam', 'web']);
        assert.equal(w.document.querySelector('.run[data-run="rel-web-2_0_0"] .run-hide'), null, 'a release lane has no eye');
        const show = w.document.querySelector('[data-show-hidden="me"]');
        assert.equal(show.textContent, 'Show 2 hidden runs');
        show.click();
        assert.deepEqual(rows().slice(0, 5), ['default', 'planning', 'quest-keeper', 'quest-master', 'chg1']);
        w.document.querySelector('.run[data-run="chg1"] .run-hide').click();
        assert.deepEqual(posted.at(-1), { type: 'toggleRunHidden', run: 'chg1', hidden: true });
        w.document.querySelector('.run[data-run="planning"] .run-hide').click();
        assert.deepEqual(posted.at(-1), { type: 'toggleRunHidden', run: 'planning', hidden: false });
        w.close();
    });

    test('HR-3: the hosts', () => {
        const editorHost = src('handlers', 'queueEditor-handler.ts');
        assert.match(editorHost, /const hiddenRuns = \[\.\.\.runs\]\.filter\(\(run\) => isRunHidden\(run, qm\.runQueueSettings\(run\)\.hidden\)\);/);
        assert.match(src('handlers', 'windowActivity-handler.ts'), /hiddenOf = \(run\) => isRunHidden\(run, PromptQueueManager\.instance\.runQueueSettings\(run\)\.hidden\);/);
        const runsHost = src('handlers', 'runsOverview-handler.ts');
        assert.match(runsHost, /if \(isReleaseRun\(msg\.run\)\) \{ return(?: true)?; \}\s*[\s\S]*?setRunQueueSettings\(msg\.run, \{ hidden: msg\.hidden === true \}\)/);
        assert.match(src('extension.ts'), /ensureStandardRunLanes\(\{/);
        const processHost = src('handlers', 'processPanel-handler.ts');
        assert.match(processHost, /hiddenRuns: hiddenRunsOf\(\[\.\.\.store\.shownRuns\(\)\.map\(\(r\) => r\.run\), \.\.\.lights\.map\(\(l\) => l\.ref\.run\)\], queue\)/);
        assert.match(processHost, /filter\(\(run\) => isRunHidden\(run, queue\?\.runQueueSettings\(run\)\.hidden\)\)/);
    });
});
