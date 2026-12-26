/**
 * The remote ask (src/handlers/mdBrowserRemoteAsk.ts; the idea remote_control, part-mdbrowser) with fakes of the
 * windows' asks, the bridge's `act`, the master's slot and the page.
 *
 *   RMA-1 found across windows (the master's own first); an ask no window lists is not found
 *   RMA-2 the master's own ask: the click reaches its slot (no window request); its outcome toasted and under the
 *         cleared bar; a click on a closed ask says "already answered" and shows the bar again
 *   RMA-3 another window's ask: the click goes as `answerAsk` with an `mdButton` response naming the device; done:
 *         the outcome; refused: "already answered" and the bar again; not taken: the reason and the bar again
 *   RMA-4 following: the ask leaving its window clears the bar with "This ask is closed."; the journal's outcome
 *         follows as a toast and under the bar; a page's own click is not reported closed twice
 *   RMA-5 a decision left open: the reply's decision replaces the bar with its choices; a tap takes one through
 *         `takeProcessDecision` in the ask's window; a refused tap shows the choices again
 *   RMA-6 a run waiting at a review: Finish review round goes as `finishReviewRound` to its window (directly for the
 *         master's own), and the decision after it comes to the page
 */

import test, { describe } from 'node:test';
import assert from 'node:assert/strict';

import { RemoteMdAsk, type RemoteAskActOutcome, type RemoteMdAskDeps } from '../mdBrowserRemoteAsk.js';
import type { MdAskView, MdRemoteBar } from '../../utils/mdBrowserRemote.js';

const view = (id: string, extra: Partial<MdAskView> = {}): MdAskView => ({
    id, kind: 'mdBrowser', run: 'r1', title: `Review ${id}`, createdAt: 1,
    data: { file: `docs/${id}.md`, requestId: id, buttons: [{ id: 'finish', label: 'Finish review round' }, { id: 'later', label: 'Later' }], keepFile: true, quest: 'q1' },
    ...extra,
});

function fakes(opts: { own?: MdAskView[]; other?: Record<string, MdAskView[]>; act?: (w: string, r: Record<string, unknown>) => RemoteAskActOutcome } = {}) {
    const own = opts.own ?? [];
    const other = opts.other ?? {};
    const acts: Array<[string, Record<string, unknown>]> = [];
    const ownClicks: string[] = [];
    const shown: MdRemoteBar[] = [];
    const cleared: Array<[string, string]> = [];
    const notes: string[] = [];
    let journal: string | undefined;
    let tick: () => void = () => undefined;
    const deps: RemoteMdAskDeps = {
        ownWindowId: 'master',
        deviceName: 'iPhone',
        ownAsks: () => own,
        windowAsks: (w) => other[w] ?? [],
        otherAsks: () => Object.entries(other).map(([windowId, interactions]) => ({ windowId, interactions })),
        clickOwn: async (requestId, buttonId) => {
            ownClicks.push(`${requestId}:${buttonId}`);
            const i = own.findIndex((v) => v.id === requestId);
            if (i < 0) { return undefined; }
            own.splice(i, 1);
            return { ok: true, summary: `Answered: ${buttonId}` };
        },
        act: async (w, r) => { acts.push([w, r]); return (opts.act ?? (() => ({ state: 'done', text: 'done: ok' })))(w, r); },
        takeDecisionHere: async (run, label) => ({ ok: true, detail: `Decided here: ${label} (${run})` }),
        finishReviewHere: async (run) => ({ ok: true, detail: 'confirmed here', data: { decision: { run, where: 'p › d', options: ['A', 'B'] } } }),
        journalOutcome: () => journal,
        page: {
            showBar: (bar) => { shown.push(bar); },
            clearBar: (id, note) => { cleared.push([id, note]); },
            notify: (_level, text) => { notes.push(text); },
        },
        setInterval: (fn) => { tick = fn; return 1; },
        clearInterval: () => { tick = () => undefined; },
    };
    return { deps, acts, ownClicks, shown, cleared, notes, own, other, setJournal: (t: string) => { journal = t; }, tick: () => tick() };
}

describe('the remote ask', () => {
    test('RMA-1: found across windows', () => {
        const f = fakes({ own: [view('a1')], other: { w2: [view('b1')] } });
        const ask = new RemoteMdAsk(f.deps);
        assert.equal(ask.find('a1')?.windowId, 'master');
        assert.equal(ask.find('b1')?.windowId, 'w2');
        assert.equal(ask.find('b1')?.file, 'docs/b1.md');
        assert.equal(ask.find('zz'), undefined);
        const opened = ask.open('b1');
        assert.deepEqual(ask.shownBar, opened?.bar);
    });

    test('RMA-2: the master\'s own ask', async () => {
        const f = fakes({ own: [view('a1')] });
        const ask = new RemoteMdAsk(f.deps);
        ask.open('a1');
        await ask.click('a1', 'later', true);
        assert.deepEqual(f.ownClicks, ['a1:later']);
        assert.deepEqual(f.acts, [], 'no window request');
        assert.deepEqual(f.cleared.at(-1), ['a1', 'Answered: later']);
        assert.equal(f.notes.at(-1), 'Answered: later');
        // Clicked again (closed meanwhile): already answered, the bar shown again.
        f.own.push(view('a2'));
        ask.open('a2');
        f.own.length = 0;
        f.deps.clickOwn = async () => undefined;
        f.own.push(view('a2'));
        await ask.click('a2', 'later', true);
        assert.equal(f.notes.at(-1), 'This ask was already answered.');
        assert.equal(f.shown.at(-1)?.requestId, 'a2');
    });

    test('RMA-3: another window\'s ask', async () => {
        let next: RemoteAskActOutcome = { state: 'done', text: 'done: The review is confirmed; the process is at p › refine and its prompt is queued.' };
        const f = fakes({ other: { w2: [view('b1')] }, act: () => next });
        const ask = new RemoteMdAsk(f.deps);
        ask.open('b1');
        await ask.click('b1', 'finish', false);
        assert.deepEqual(f.acts[0], ['w2', { type: 'answerAsk', id: 'b1', response: { type: 'mdButton', buttonId: 'finish', keepFile: false, from: 'iPhone' } }]);
        assert.deepEqual(f.cleared.at(-1), ['b1', 'The review is confirmed; the process is at p › refine and its prompt is queued.']);
        next = { state: 'refused', text: 'This ask was already answered or closed.' };
        await ask.click('b1', 'later', true);
        assert.equal(f.notes.at(-1), 'This ask was already answered.');
        assert.equal(f.shown.at(-1)?.requestId, 'b1', 'the bar again');
        next = { state: 'notTaken', text: 'not taken: the window may be busy or closed; check the start page' };
        await ask.click('b1', 'later', true);
        assert.match(f.notes.at(-1)!, /^Not taken: not taken: the window may be busy/);
        assert.equal(f.shown.at(-1)?.requestId, 'b1');
    });

    test('RMA-4: following the ask and the journal', () => {
        const f = fakes({ other: { w2: [view('b1')] } });
        const ask = new RemoteMdAsk(f.deps);
        ask.open('b1');
        f.tick();
        assert.deepEqual(f.cleared, [], 'still open');
        f.other.w2 = [];
        f.tick();
        assert.deepEqual(f.cleared.at(-1), ['b1', 'This ask is closed.']);
        f.tick();
        assert.equal(f.notes.length, 0, 'no outcome yet');
        f.setJournal('The review is confirmed; the process is at p › refine and its prompt is queued.');
        f.tick();
        assert.equal(f.notes.at(-1), 'The review is confirmed; the process is at p › refine and its prompt is queued.');
        assert.deepEqual(f.cleared.at(-1), ['b1', 'This ask is closed: The review is confirmed; the process is at p › refine and its prompt is queued.']);
        const n = f.notes.length;
        f.tick();
        assert.equal(f.notes.length, n, 'told once');
    });

    test('RMA-5: a decision left open comes to the phone', async () => {
        let next: RemoteAskActOutcome = {
            state: 'done', text: 'done: The review is confirmed; the process is at a decision (p1 › review2 #1), left open for the phone: Go on / Repeat.',
            data: { decision: { run: 'r1', where: 'p1 › review2 #1', options: ['Go on', 'Repeat'] } },
        };
        const f = fakes({ other: { w2: [view('b1')] }, act: () => next });
        const ask = new RemoteMdAsk(f.deps);
        ask.open('b1');
        await ask.click('b1', 'finish', true);
        const bar = f.shown.at(-1)!;
        assert.deepEqual(bar, { requestId: 'decision:r1', title: 'Decision: p1 › review2 #1', buttons: [{ id: 'decide-1', label: 'Go on' }, { id: 'decide-2', label: 'Repeat' }], keepFile: true });
        next = { state: 'refused', text: 'the step still runs' };
        await ask.click('decision:r1', 'decide-2', true);
        assert.deepEqual(f.acts.at(-1), ['w2', { type: 'takeProcessDecision', run: 'r1', label: 'Repeat' }]);
        assert.match(f.notes.at(-1)!, /The decision was not taken: the step still runs/);
        assert.equal(f.shown.at(-1)?.requestId, 'decision:r1', 'the choices again');
        next = { state: 'done', text: 'done: Decided: Repeat; the process is at p1 › review2 #2.' };
        await ask.click('decision:r1', 'decide-2', true);
        assert.deepEqual(f.cleared.at(-1), ['decision:r1', 'Decided: Repeat; the process is at p1 › review2 #2.']);
    });

    test('RMA-6: a run waiting at a review', async () => {
        const f = fakes({ act: () => ({ state: 'done', text: 'done: confirmed there', data: { decision: { run: 'r9', where: 'p › d', options: ['A'] } } }) });
        const other = new RemoteMdAsk(f.deps);
        assert.deepEqual(other.openReview('w2', 'r9', 'p › review'), { requestId: 'review:r9', title: 'Review: p › review', buttons: [{ id: 'finish', label: 'Finish review round' }], keepFile: true });
        await other.click('review:r9', 'finish', true);
        assert.deepEqual(f.acts.at(-1), ['w2', { type: 'finishReviewRound', run: 'r9' }]);
        assert.equal(f.shown.at(-1)?.requestId, 'decision:r9');
        await other.click('decision:r9', 'decide-1', true);
        assert.deepEqual(f.acts.at(-1), ['w2', { type: 'takeProcessDecision', run: 'r9', label: 'A' }]);
        // The master's own run: no window request.
        const g = fakes();
        const own = new RemoteMdAsk(g.deps);
        own.openReview('master', 'r1', 'p › review');
        await own.click('review:r1', 'finish', true);
        assert.deepEqual(g.acts, []);
        assert.equal(g.notes.at(-1), 'confirmed here');
        await own.click('decision:r1', 'decide-2', true);
        assert.equal(g.notes.at(-1), 'Decided here: B (r1)');
    });
});
