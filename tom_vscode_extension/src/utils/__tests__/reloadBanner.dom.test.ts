/**
 * The reload round in the pages (reloadready1): the Prompt Queue's heading button and the banner every Tom panel
 * shows (media/shared/reloadBanner.js), in a JSDOM running the real scripts on the real pages, fed with the real
 * banner model (services/reloadRound.ts reloadBannerModel).
 *
 *   RB-1 the Prompt Queue editor: *Prepare all windows for reload* in the top heading, beside the hidden-runs and
 *        release-runs buttons; a click posts `prepareReloadAllWindows`
 *   RB-2 each panel (@CHAT, the Prompt Queue, the Q&A editor, the Status Page, RUNS — the phone's start page) loads
 *        the banner and draws both states: *Preparing for reload* with the runs and sessions and their marks (parked
 *        ✓ with the note, waiting in an ask, working), then *Ready for reload* with Reload Window; `null` hides it
 *   RB-3 the starting window: its windows (preparing n of m parked, ready, no answer) beside its own prompts, and
 *        *All windows ready for reload*; Cancel there, Cancel here everywhere; a button posts `reloadBannerAction`
 *        through the page's API
 *   RB-4 a prompt that has not parked after the bound: *still working*
 */

import test, { describe } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { JSDOM } from 'jsdom';

import { reloadBannerModel, reloadRoundOverview, type ReloadRound, type RoundPrompt, type WindowRoundState } from '../../services/reloadRound';

const ROOT = join(__dirname, '..', '..', '..');
const readMedia = (...parts: string[]): string => readFileSync(join(ROOT, 'media', ...parts), 'utf-8');

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Win = any;

const AT = '2027-01-01T12:00:00.000Z';
const T0 = Date.parse(AT);
const round: ReloadRound = { id: 'rr-1', windowId: 'w-a', quest: 'qa', at: AT };
const prompt = (id: string, status: RoundPrompt['status'], extra: Partial<RoundPrompt> = {}): RoundPrompt =>
    ({ id, run: 'default', session: 'default', kind: 'item', title: `prompt ${id}`, status, since: AT, ...extra });
const part = (prompts: RoundPrompt[]): WindowRoundState =>
    ({ roundId: round.id, windowId: 'w-a', quest: 'qa', prompts, restoreRuns: [], startedAt: AT, updatedAt: AT, ready: false });

const preparingParts = [prompt('a1', 'parked', { note: 'next: the docs' }), prompt('a2', 'asking', { run: 'r2', session: 'default@r2' }), prompt('a3', 'working', { kind: 'chat', session: 'chat' })];
const preparing = reloadBannerModel({ round, own: part(preparingParts), starter: false, nowMs: T0 + 60_000, stillWorkingMs: 600_000 })!;
const ready = reloadBannerModel({ round, own: part(preparingParts.map((p) => ({ ...p, status: 'parked' as const }))), starter: false, nowMs: T0, stillWorkingMs: 600_000 })!;

/** A page with its scripts removed, the banner script run in it; `api` records what it posts. */
function page(t: { after(fn: () => void): void }, panel: string): { w: Win; posted: unknown[] } {
    const raw = readMedia(panel, 'index.html');
    assert.match(raw, /\{\{sharedUri\}\}\/reloadBanner\.js/, `${panel} loads the banner script`);
    assert.match(raw, /\{\{sharedUri\}\}\/reloadBanner\.css/, `${panel} loads the banner style`);
    const w = new JSDOM(raw.replace(/<script[\s\S]*?<\/script>/g, ''), { runScripts: 'outside-only' }).window as Win;
    t.after(() => w.close());
    const posted: unknown[] = [];
    w.__tomVscodeApi = { postMessage: (m: unknown) => { posted.push(m); } };
    w.eval(readMedia('shared', 'reloadBanner.js'));
    return { w, posted };
}
const send = (w: Win, banner: unknown): void => { w.dispatchEvent(new w.MessageEvent('message', { data: { type: 'reloadBanner', banner } })); };
const text = (w: Win): string => (w.document.getElementById('tomReloadBanner')?.textContent ?? '').replace(/\s+/g, ' ');

describe('the reload round in the pages', () => {
    test('RB-1: the Prompt Queue heading button', (t) => {
        const html = readMedia('queueEditor', 'index.html').replace(/<script[\s\S]*?<\/script>/g, '');
        const w = new JSDOM(html, { runScripts: 'outside-only' }).window as Win;
        t.after(() => w.close());
        const posted: Array<{ type?: string }> = [];
        w.acquireVsCodeApi = () => ({ postMessage: (m: { type?: string }) => { posted.push(m); }, setState: () => undefined, getState: () => ({}) });
        w.__INIT__ = { state: { items: [], autoSend: true, processRuns: ['default'], currentRun: 'default' }, queueDefaultPickerHtml: '<select id="queueDefault-transport-profile"></select>', addFormPickerHtml: '<select id="addForm-transport-profile"></select>' };
        w.eval([readMedia('shared', 'queueEntryUtils.js'), readMedia('shared', 'queueEntryRenderFunctions.js'), readMedia('shared', 'queueEntryMessageHandlers.js'), readMedia('queueEditor', 'main.js')].join('\n;\n'));
        const toggles = w.document.getElementById('compactionPickers').querySelector('.run-view-toggles');
        const ids = [...toggles.querySelectorAll('button')].map((b: Win) => b.id);
        assert.deepEqual(ids, ['showHiddenRunsBtn', 'showReleaseLanesBtn', 'prepareReloadBtn'], 'in the top heading, beside the hidden-runs and release-runs buttons');
        const btn = w.document.getElementById('prepareReloadBtn');
        assert.match(btn.title, /^Prepare all windows for reload/);
        btn.click();
        assert.ok(posted.some((m) => m.type === 'prepareReloadAllWindows'));
        // The phone's queue page: the same button, not hidden with the run-view buttons; its message allowed.
        const phone = readMedia('queueEditor', 'phone.css');
        assert.doesNotMatch(phone, /\.run-view-toggles\s*[,{]/, 'the toggles group itself stays on the phone');
        assert.doesNotMatch(phone, /#prepareReloadBtn[^{]*\{[^}]*display: none/);
        const handler = readFileSync(join(ROOT, 'src', 'handlers', 'queueEditor-handler.ts'), 'utf-8');
        const allowed = handler.slice(handler.indexOf('export const QUEUE_REMOTE_MESSAGES'), handler.indexOf('];', handler.indexOf('export const QUEUE_REMOTE_MESSAGES')));
        assert.match(allowed, /'prepareReloadAllWindows', 'reloadBannerAction'/);
    });

    for (const panel of ['chatPanel', 'queueEditor', 'qaPanel', 'statusPage', 'runsOverview']) {
        test(`RB-2: ${panel} shows both states`, (t) => {
            const { w } = page(t, panel);
            send(w, preparing);
            const host = w.document.getElementById('tomReloadBanner');
            assert.equal(host.hidden, false);
            assert.match(text(w), /Preparing for reload/);
            assert.match(text(w), /2 of 3 running prompt\(s\) parked/, 'a prompt waiting in an ask counts as parked');
            const rows = [...host.querySelectorAll('.trb-prompt')];
            assert.deepEqual(rows.map((r: Win) => r.className.replace('trb-prompt ', '')), ['mark-parked', 'mark-asking', 'mark-working']);
            assert.match(rows[0].textContent, /✓ default \/ default prompt a1 parked/);
            assert.match(rows[0].textContent, /next: the docs/);
            assert.match(rows[1].textContent, /r2 \/ default@r2 prompt a2 waiting in an ask/);
            assert.match(rows[2].textContent, /default \/ chat \(chat\) prompt a3 working: told to park/);
            assert.equal(host.querySelector('[data-reload-action="reload"]'), null, 'no Reload Window while preparing');
            send(w, ready);
            assert.match(text(w), /Ready for reload/);
            assert.ok([...host.querySelectorAll('.trb-prompt')].every((r: Win) => r.classList.contains('mark-parked')), 'all ticked');
            assert.ok(host.querySelector('[data-reload-action="reload"]'), 'Reload Window');
            assert.equal(host.querySelector('.trb-windows'), null, 'no windows in a window that did not start it');
            send(w, null);
            assert.equal(host.hidden, true);
            assert.equal(host.innerHTML, '');
        });
    }

    test('RB-3: the starting window: its windows, Cancel', (t) => {
        const own = part([prompt('a1', 'parked')]);
        const others: WindowRoundState[] = [own, { ...part([prompt('b1', 'parked'), prompt('b2', 'working')]), quest: 'qb', windowId: 'w-b' }];
        const open = [{ windowId: 'w-a', quest: 'qa' }, { windowId: 'w-b', quest: 'qb' }, { windowId: 'w-c', quest: 'qc' }];
        const model = reloadBannerModel({ round, own, starter: true, overview: reloadRoundOverview(round, others, open, T0 + 60_000), nowMs: T0 + 60_000, stillWorkingMs: 600_000 })!;
        const { w, posted } = page(t, 'queueEditor');
        send(w, model);
        const windows = [...w.document.querySelectorAll('.trb-window')].map((r: Win) => r.textContent.replace(/\s+/g, ' ').trim());
        assert.deepEqual(windows, ['qa (this window) ready', 'qb preparing (1 of 2 parked)', 'qc no answer']);
        assert.doesNotMatch(text(w), /All windows ready for reload/);
        assert.ok(w.document.querySelector('[data-reload-action="reload"]'), 'this window is ready: it may reload now');
        w.document.querySelector('[data-reload-action="cancel"]').click();
        w.document.querySelector('[data-reload-action="cancelHere"]').click();
        assert.deepEqual(JSON.parse(JSON.stringify(posted)), [{ type: 'reloadBannerAction', action: 'cancel' }, { type: 'reloadBannerAction', action: 'cancelHere' }]);
        const allReady = reloadBannerModel({ round, own, starter: true, overview: reloadRoundOverview(round, [own, { ...own, quest: 'qb', windowId: 'w-b' }], open.slice(0, 2), T0), nowMs: T0, stillWorkingMs: 600_000 })!;
        send(w, allReady);
        assert.match(text(w), /All windows ready for reload/);
        // Another window's banner: Cancel here only; its buttons post through reloadBannerPost when the page sets it.
        const other = page(t, 'runsOverview');
        const viaPost: unknown[] = [];
        other.w.reloadBannerPost = (m: unknown) => { viaPost.push(m); };
        send(other.w, preparing);
        assert.equal(other.w.document.querySelector('[data-reload-action="cancel"]'), null);
        other.w.document.querySelector('[data-reload-action="cancelHere"]').click();
        assert.deepEqual(JSON.parse(JSON.stringify(viaPost)), [{ type: 'reloadBannerAction', action: 'cancelHere' }]);
    });

    test('RB-4: still working after the bound', (t) => {
        const model = reloadBannerModel({ round, own: part([prompt('a1', 'working')]), starter: false, nowMs: T0 + 11 * 60_000, stillWorkingMs: 10 * 60_000 })!;
        const { w } = page(t, 'statusPage');
        send(w, model);
        const row = w.document.querySelector('.trb-prompt');
        assert.ok(row.classList.contains('mark-stillWorking'));
        assert.match(row.textContent, /still working/);
    });
});
