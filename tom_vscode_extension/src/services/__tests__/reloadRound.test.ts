/**
 * The reload round (reloadready1, services/reloadRound.ts): its files, readiness, the windows overview over the real
 * window requests, the banner model and the parked waits.
 *
 *   RR-1 the files: the round and each window's part (keyed by its quest: a reload changes the window's id) written,
 *        read back, listed by round, removed; `ready` derived when written
 *   RR-2 readiness: a window is ready when no prompt works (parked, asking, waiting count); none running: ready at once
 *   RR-3 (a window that reloaded or left with Cancel here is cleared) three windows through the window requests: the starting window posts `reloadRound` to the other two quests;
 *        one takes it and writes its part, one does not answer; the starter's overview shows itself ready, the other
 *        preparing (n of m parked) then ready, the silent one preparing before the no-answer bound and *no answer*
 *        after it; *All windows ready* only when every window is
 *   RR-4 the banner: Preparing with the prompts and their marks (parked with the note, asking, waiting, working),
 *        *still working* after the bound, Ready with all ticked; the windows only in the starting window
 *   RR-5 the parked waits: a park blocks until it is answered; answerAll answers every one
 *   RR-6 the texts: the continuation carries the note; the bound from the configuration
 */

import test, { after, describe } from 'node:test';
import assert from 'node:assert/strict';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';

import {
    clearWindowRoundStates, configureReloadRound, DEFAULT_STILL_WORKING_MINUTES, NO_ANSWER_MS, ReadyForReloadRegistry, readAllWindowRoundStates,
    readReloadRound, readWindowRoundState, reloadBannerModel, reloadContinueText, reloadRoundOverview, stillWorkingMinutesOf, windowRoundKey,
    windowRoundReady, writeReloadRound, writeWindowRoundState, type ReloadRound, type RoundPrompt, type WindowRoundState,
} from '../reloadRound';
import { configureWindowRequests, postWindowRequest, takeWindowRequests, type WindowRequestHandlers } from '../windowRequests';

const SANDBOX = fs.mkdtempSync(path.join(os.tmpdir(), 'tom-reload-round-'));
after(() => { configureReloadRound(undefined); configureWindowRequests(undefined, undefined); fs.rmSync(SANDBOX, { recursive: true, force: true }); });

const AT = '2027-01-01T12:00:00.000Z';
const T0 = Date.parse(AT);
const round: ReloadRound = { id: 'rr-1', windowId: 'w-a', quest: 'qa', at: AT };

function prompt(id: string, status: RoundPrompt['status'], extra: Partial<RoundPrompt> = {}): RoundPrompt {
    return { id, run: 'default', session: 'default', kind: 'item', title: `prompt ${id}`, status, since: AT, ...extra };
}

function part(quest: string, windowId: string, prompts: RoundPrompt[]): WindowRoundState {
    return { roundId: round.id, windowId, quest, prompts, restoreRuns: ['default'], startedAt: AT, updatedAt: AT, ready: false };
}

describe('the reload round', () => {
    test('RR-1: the files', () => {
        const dir = fs.mkdtempSync(path.join(SANDBOX, 'files-'));
        configureReloadRound(dir);
        assert.equal(readReloadRound(), undefined);
        assert.equal(writeReloadRound(round), true);
        assert.deepEqual(readReloadRound(), round);
        writeWindowRoundState('qa', part('qa', 'w-a', [prompt('a1', 'parked', { note: 'writing the docs next' })]));
        writeWindowRoundState('qb', part('qb', 'w-b', [prompt('b1', 'working')]));
        writeWindowRoundState('q/c', { ...part('q/c', 'w-c', []), roundId: 'rr-old' });
        const qa = readWindowRoundState('qa')!;
        assert.equal(qa.ready, true, 'ready derived when written');
        assert.equal(qa.prompts[0].note, 'writing the docs next');
        assert.equal(readWindowRoundState('qb')!.ready, false);
        assert.deepEqual(readAllWindowRoundStates('rr-1').map((s) => s.quest), ['qa', 'qb']);
        assert.equal(readAllWindowRoundStates().length, 3);
        assert.equal(windowRoundKey('q/c'), 'q_c');
        assert.equal(windowRoundKey(undefined), 'default');
        writeWindowRoundState('qb', undefined);
        assert.equal(readWindowRoundState('qb'), undefined);
        assert.equal(clearWindowRoundStates(), 2);
        writeReloadRound(undefined);
        assert.equal(readReloadRound(), undefined);
    });

    test('RR-2: readiness', () => {
        assert.equal(windowRoundReady([]), true, 'nothing runs: ready at once');
        assert.equal(windowRoundReady([prompt('a', 'parked'), prompt('b', 'asking'), prompt('c', 'waiting')]), true);
        assert.equal(windowRoundReady([prompt('a', 'parked'), prompt('b', 'working')]), false);
    });

    test('RR-3: three windows through the window requests', () => {
        const dir = fs.mkdtempSync(path.join(SANDBOX, 'windows-'));
        configureReloadRound(dir);
        // Window A (quest qa) starts the round and tells the other two quests' windows.
        configureWindowRequests(dir, 'w-a', 'qa');
        writeReloadRound(round);
        writeWindowRoundState('qa', part('qa', 'w-a', []));
        for (const quest of ['qb', 'qc']) { assert.ok(postWindowRequest({ quest }, { type: 'reloadRound', round, from: 'w-a' })); }
        const open = [{ windowId: 'w-a', quest: 'qa' }, { windowId: 'w-b', quest: 'qb' }, { windowId: 'w-c', quest: 'qc' }];
        // Window C has not taken it yet: before the bound it is still preparing, after it no answer.
        let view = reloadRoundOverview(round, readAllWindowRoundStates(round.id), open, T0 + 1000);
        assert.deepEqual(view.rows.map((r) => [r.quest, r.state]), [['qa', 'ready'], ['qb', 'preparing'], ['qc', 'preparing']]);
        assert.equal(view.rows[0].starter, true, 'the starting window first');
        // Window B takes the request: it writes its part, one prompt working, one parked.
        configureWindowRequests(dir, 'w-b', 'qb');
        const handlers = {
            reloadRound: (r) => { writeWindowRoundState('qb', { ...part('qb', 'w-b', [prompt('b1', 'parked'), prompt('b2', 'working')]), roundId: r.id }); return true; },
        } as Partial<WindowRequestHandlers> as WindowRequestHandlers;
        assert.equal(takeWindowRequests(handlers), 1);
        view = reloadRoundOverview(round, readAllWindowRoundStates(round.id), open, T0 + NO_ANSWER_MS);
        assert.deepEqual(view.rows.map((r) => [r.quest, r.state, r.parked, r.total]), [['qa', 'ready', 0, 0], ['qb', 'preparing', 1, 2], ['qc', 'noAnswer', 0, 0]]);
        assert.equal(view.allReady, false);
        // B's second prompt parks; C answers at last.
        writeWindowRoundState('qb', part('qb', 'w-b', [prompt('b1', 'parked'), prompt('b2', 'parked')]));
        configureWindowRequests(dir, 'w-c', 'qc');
        assert.equal(takeWindowRequests({ reloadRound: () => { writeWindowRoundState('qc', part('qc', 'w-c', [prompt('c1', 'asking')])); return true; } } as Partial<WindowRequestHandlers> as WindowRequestHandlers), 1);
        view = reloadRoundOverview(round, readAllWindowRoundStates(round.id), open, T0 + NO_ANSWER_MS);
        assert.deepEqual(view.rows.map((r) => r.state), ['ready', 'ready', 'ready']);
        assert.equal(view.allReady, true, 'All windows ready for reload');
        // Window C reloads: its part goes, the round names it reloaded, and the overview clears it (no *no answer*).
        writeWindowRoundState('qc', undefined);
        writeReloadRound({ ...round, reloaded: ['qc'] });
        assert.deepEqual(readReloadRound()?.reloaded, ['qc']);
        view = reloadRoundOverview(readReloadRound()!, readAllWindowRoundStates(round.id), open, T0 + 10 * NO_ANSWER_MS);
        assert.deepEqual(view.rows.map((r) => r.quest), ['qa', 'qb'], 'the reloaded window is cleared from the round');
        // Window B leaves with Cancel here: its part goes, the round names it left, the overview clears it too.
        writeWindowRoundState('qb', undefined);
        writeReloadRound({ ...readReloadRound()!, left: ['qb'] });
        assert.deepEqual(readReloadRound()?.left, ['qb']);
        view = reloadRoundOverview(readReloadRound()!, readAllWindowRoundStates(round.id), open, T0 + 10 * NO_ANSWER_MS);
        assert.deepEqual(view.rows.map((r) => r.quest), ['qa'], 'a window that left with Cancel here is cleared, not *no answer*');
        configureWindowRequests(undefined, undefined);
    });

    test('RR-4: the banner', () => {
        const own = part('qa', 'w-a', [
            prompt('a1', 'parked', { note: 'next: the docs' }), prompt('a2', 'asking'), prompt('a3', 'waiting'),
            prompt('a4', 'working', { since: new Date(T0 + 5 * 60_000).toISOString() }), prompt('a5', 'working', { kind: 'chat', session: 'chat' }),
        ]);
        const overview = reloadRoundOverview(round, [own], [{ windowId: 'w-a', quest: 'qa' }, { windowId: 'w-b', quest: 'qb' }], T0 + 11 * 60_000);
        const preparing = reloadBannerModel({ round, own, starter: true, overview, nowMs: T0 + 11 * 60_000, stillWorkingMs: 10 * 60_000 })!;
        assert.equal(preparing.state, 'preparing');
        assert.equal(preparing.title, 'Preparing for reload');
        assert.match(preparing.text, /3 of 5 running prompt\(s\) parked/);
        assert.deepEqual(preparing.prompts.map((p) => p.mark), ['parked', 'asking', 'waiting', 'working', 'stillWorking'], 'still working after the bound');
        assert.equal(preparing.prompts[0].note, 'next: the docs');
        assert.deepEqual(preparing.windows?.map((w) => [w.quest, w.state]), [['qa', 'preparing'], ['qb', 'noAnswer']]);
        const ready = reloadBannerModel({ round, own: { ...own, prompts: own.prompts.map((p) => ({ ...p, status: 'parked' as const })) }, starter: false, nowMs: T0, stillWorkingMs: 600_000 })!;
        assert.equal(ready.state, 'ready');
        assert.equal(ready.title, 'Ready for reload');
        assert.ok(ready.prompts.every((p) => p.mark === 'parked'));
        assert.equal(ready.windows, undefined, 'the windows only in the starting window');
        const idle = reloadBannerModel({ round, own: part('qa', 'w-a', []), starter: false, nowMs: T0, stillWorkingMs: 1 })!;
        assert.equal(idle.state, 'ready');
        assert.match(idle.text, /Nothing runs in this window/);
        assert.equal(reloadBannerModel({ round, own: undefined, starter: true, nowMs: T0, stillWorkingMs: 1 }), undefined, 'no part: no banner');
        assert.equal(reloadBannerModel({ round, own: { ...own, roundId: 'rr-other' }, starter: true, nowMs: T0, stillWorkingMs: 1 }), undefined);
    });

    test('RR-5: the parked waits', async () => {
        const r = new ReadyForReloadRegistry();
        let done = '';
        const a = r.park('a').then((t) => { done = t; return t; });
        const b = r.park('b');
        await new Promise((res) => setImmediate(res));
        assert.equal(done, '', 'a park blocks');
        assert.deepEqual(r.parked().sort(), ['a', 'b']);
        assert.equal(r.isParked('a'), true);
        assert.equal(r.answer('a', 'go on'), true);
        assert.equal(await a, 'go on');
        assert.equal(r.answer('a', 'again'), false);
        assert.deepEqual(r.answerAll('cancelled'), ['b']);
        assert.equal(await b, 'cancelled');
        assert.deepEqual(r.parked(), []);
    });

    test('RR-6: the texts and the bound', () => {
        assert.equal(reloadContinueText(''), 'The window was reloaded; continue where you left off.');
        assert.match(reloadContinueText('next: run the tests'), /continue where you left off\.\n\nYour note before the reload: next: run the tests$/);
        assert.equal(stillWorkingMinutesOf(undefined), DEFAULT_STILL_WORKING_MINUTES);
        assert.equal(stillWorkingMinutesOf(0), DEFAULT_STILL_WORKING_MINUTES);
        assert.equal(stillWorkingMinutesOf(25), 25);
        assert.equal(DEFAULT_STILL_WORKING_MINUTES, 10);
    });
});
