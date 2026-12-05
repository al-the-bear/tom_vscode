/**
 * Requests between the windows of this machine, as they are delivered (vscimpb214; src/services/windowRequests.ts),
 * in a sandbox folder; one module plays each window in turn (configureWindowRequests).
 *
 *   WD-1 the sweep is the mechanism: with `fs.watch` delivering nothing, a request written for a window is taken by
 *        its sweep within a few sweeps; a watcher that fails is made again by the next sweep; the asks of other
 *        windows that change reach `onInteractions` through the sweep too
 *   WD-2 the reply: a request sent with `reply` is answered by the window that takes it (`{ok, window, quest}`),
 *        read once; a handler that answers later (a promise) replies when done, with its detail or its error; a
 *        request the window cannot carry out is answered `ok: false`
 *   WD-3 addressed by quest: a request for a quest's window outlives that window's reload — the reloaded window (a
 *        new id) takes it at its start, a window of another quest does not, and a window never takes what it sent
 *        to its own quest; two windows of the quest: one takes it (the unlink decides)
 *   WD-4 withdrawn: a request withdrawn before it is taken is never carried out (withdraw answers true), one
 *        withdrawn after it was taken answers false
 *   WD-5 not taken in time: the views count a window's requests (and its quest's) older than the limit; the sender
 *        is told once about a request it sent that waits longer than the limit, and not about one taken; replies
 *        nobody read are cleared after an hour
 */

import * as fs from 'fs';
import * as path from 'path';
import test, { after, describe } from 'node:test';
import assert from 'node:assert/strict';

import {
    checkSentRequests, clearOldReplies, configureWindowRequests, onRequestNotTaken, postWindowRequest, readRequestReply, requestPending,
    startWindowRequests, takeWindowRequests, untakenRequestCount, withdrawWindowRequest, type WindowRequestHandlers,
} from '../windowRequests.js';

const EXT = path.join(__dirname, '..', '..', '..');
const SANDBOX = fs.realpathSync(fs.mkdtempSync(path.join(EXT, '..', '..', '..', 'ztmp', 'vscode_extension_261205_vscimpb214_wd-')));
after(() => { configureWindowRequests(undefined, undefined); onRequestNotTaken(undefined); fs.rmSync(SANDBOX, { recursive: true, force: true }); });

let n = 0;
const root = (): string => path.join(SANDBOX, `r${++n}`);
const wait = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms));
async function until(what: string, cond: () => boolean, ms = 3000): Promise<void> {
    const end = Date.now() + ms;
    while (!cond()) {
        if (Date.now() > end) { throw new Error(`timed out waiting for ${what}`); }
        await wait(10);
    }
}

/** Handlers that record what they were asked. */
function recorder(log: string[], over: Partial<WindowRequestHandlers> = {}): WindowRequestHandlers {
    return {
        answerAsk: () => false,
        resumeRun: (run) => { log.push(`resume ${run}`); return true; },
        controlRun: (action, run) => { log.push(`${action} ${run}`); return true; },
        ...over,
    };
}

// eslint-disable-next-line @typescript-eslint/no-require-imports
const realFs = require('fs') as { watch: typeof fs.watch };

describe('requests between windows', () => {
    test('WD-1: the sweep takes requests when no watcher delivers', async () => {
        const dir = root();
        const original = realFs.watch;
        const made: Array<{ emit(event: string): void }> = [];
        // A watcher that never fires (as in the extension host where the requests stayed untaken).
        realFs.watch = ((): fs.FSWatcher => {
            const handlers = new Map<string, () => void>();
            const w = { on: (event: string, h: () => void) => { handlers.set(event, h); return w; }, close: () => undefined, emit: (event: string) => handlers.get(event)?.() };
            made.push(w);
            return w as unknown as fs.FSWatcher;
        }) as typeof fs.watch;
        try {
            configureWindowRequests(dir, 'w-a', 'qa');
            const log: string[] = [];
            let asksChanged = 0;
            const stop = startWindowRequests(recorder(log), () => { asksChanged++; }, { sweepMs: 20 });
            try {
                assert.equal(made.length, 3, 'its folder, its quest\'s and the asks are watched');
                configureWindowRequests(dir, 'w-b', 'qb');
                assert.ok(postWindowRequest('w-a', { type: 'resumeRun', run: 'r1' }));
                configureWindowRequests(dir, 'w-a', 'qa');
                await until('the request taken by the sweep', () => log.length === 1);
                assert.deepEqual(log, ['resume r1']);
                // A failing watcher is made again by the next sweep.
                made[0].emit('error');
                await until('the watcher made again', () => made.length === 4);
                // Another window's asks change: noticed by the sweep.
                fs.writeFileSync(path.join(dir, 'interactions', 'w-c.json'), '{"interactions":[]}\n');
                await until('the asks change noticed', () => asksChanged === 1);
            } finally { stop(); }
        } finally { realFs.watch = original; }
    });

    test('WD-2: the reply of the window that took it', async () => {
        const dir = root();
        configureWindowRequests(dir, 'w-a', 'qa');
        const sent = postWindowRequest('w-b', { type: 'controlRun', action: 'resume', run: 'main', by: 'qa/r1' }, { reply: true })!;
        const refused = postWindowRequest('w-b', { type: 'continueCheckpoint', itemId: 'x' }, { reply: true })!;
        const later = postWindowRequest('w-b', { type: 'proceedRun', run: 'main', by: 'qa/r1' }, { reply: true })!;
        const failing = postWindowRequest('w-b', { type: 'setChatVariable', run: 'main', name: 'x', value: '1', by: 'qa/r1' }, { reply: true })!;
        assert.equal(readRequestReply(sent), undefined, 'not taken yet');
        configureWindowRequests(dir, 'w-b', 'qb');
        const log: string[] = [];
        const done = takeWindowRequests(recorder(log, {
            proceedRun: async () => { await wait(20); return { ok: true, detail: 'P1 queued' }; },
            setChatVariable: async () => { throw new Error('no run "main"'); },
        }));
        assert.equal(done, 3, 'the resume and the two later ones (the checkpoint is not carried out)');
        configureWindowRequests(dir, 'w-a', 'qa');
        const reply = readRequestReply(sent);
        assert.deepEqual(reply && { ok: reply.ok, window: reply.window, quest: reply.quest }, { ok: true, window: 'w-b', quest: 'qb' });
        assert.equal(readRequestReply(sent), undefined, 'read once');
        const no = readRequestReply(refused)!;
        assert.deepEqual([no.ok, no.error], [false, 'that window could not carry it out'], 'a request it cannot carry out (no checkpoint handler)');
        await until('the later replies', () => fs.readdirSync(path.join(dir, 'replies')).length === 2);
        const p = readRequestReply(later)!;
        assert.deepEqual([p.ok, p.detail], [true, 'P1 queued']);
        const f = readRequestReply(failing)!;
        assert.deepEqual([f.ok, f.error], [false, 'no run "main"']);
    });

    test('WD-3: addressed by quest, it outlives the window\'s reload', async () => {
        const dir = root();
        configureWindowRequests(dir, 'w-a', 'qa');
        const sent = postWindowRequest({ quest: 'qb' }, { type: 'controlRun', action: 'resume', run: 'default', by: 'qa/r1' }, { reply: true })!;
        assert.equal(sent.to, 'quest qb');
        const own = postWindowRequest({ quest: 'qa' }, { type: 'resumeRun', run: 'mine' })!;
        // The window it was meant for was reloaded before it took it: a window of another quest does not take it.
        configureWindowRequests(dir, 'w-other', 'qc');
        const other: string[] = [];
        assert.equal(takeWindowRequests(recorder(other)), 0);
        // The sender does not take what it sent to its own quest.
        configureWindowRequests(dir, 'w-a', 'qa');
        const self: string[] = [];
        assert.equal(takeWindowRequests(recorder(self)), 0);
        assert.ok(requestPending(own));
        // The reloaded window of qb (a new id) takes it at its start.
        configureWindowRequests(dir, 'w-b2', 'qb');
        const log: string[] = [];
        const stop = startWindowRequests(recorder(log), undefined, { sweepMs: 20 });
        stop();
        assert.deepEqual(log, ['resume default']);
        configureWindowRequests(dir, 'w-a', 'qa');
        assert.equal(readRequestReply(sent)?.window, 'w-b2', 'the reply names the window that took it');
        // Another window of qa takes the request w-a sent to its own quest.
        configureWindowRequests(dir, 'w-a2', 'qa');
        const twin: string[] = [];
        assert.equal(takeWindowRequests(recorder(twin)), 1);
        assert.deepEqual(twin, ['resume mine']);
        // Two windows of a quest: one takes it.
        configureWindowRequests(dir, 'w-x', 'qx');
        postWindowRequest({ quest: 'qb' }, { type: 'resumeRun', run: 'once' });
        const first: string[] = [];
        const second: string[] = [];
        configureWindowRequests(dir, 'w-b2', 'qb');
        takeWindowRequests(recorder(first));
        configureWindowRequests(dir, 'w-b3', 'qb');
        takeWindowRequests(recorder(second));
        assert.deepEqual([...first, ...second], ['resume once']);
        // An ask's request keeps its own `id` (the request's is `requestId`).
        configureWindowRequests(dir, 'w-a', 'qa');
        postWindowRequest('w-b', { type: 'answerAsk', id: 'ask-7', response: { text: 'yes' } }, { reply: true });
        configureWindowRequests(dir, 'w-b', 'qb');
        const answered: string[] = [];
        takeWindowRequests(recorder([], { answerAsk: (id) => { answered.push(id); return true; } }));
        assert.deepEqual(answered, ['ask-7']);
    });

    test('WD-4: withdrawn before it is taken', () => {
        const dir = root();
        configureWindowRequests(dir, 'w-a', 'qa');
        const sent = postWindowRequest({ quest: 'qb' }, { type: 'resumeRun', run: 'r' }, { reply: true })!;
        assert.equal(withdrawWindowRequest(sent), true);
        configureWindowRequests(dir, 'w-b', 'qb');
        const log: string[] = [];
        assert.equal(takeWindowRequests(recorder(log)), 0);
        assert.deepEqual(log, [], 'never carried out');
        configureWindowRequests(dir, 'w-a', 'qa');
        const taken = postWindowRequest('w-b', { type: 'resumeRun', run: 'r' })!;
        configureWindowRequests(dir, 'w-b', 'qb');
        takeWindowRequests(recorder(log));
        configureWindowRequests(dir, 'w-a', 'qa');
        assert.equal(withdrawWindowRequest(taken), false, 'too late: it was taken');
    });

    test('WD-5: not taken in time', () => {
        const dir = root();
        configureWindowRequests(dir, 'w-a', 'qa');
        const told: Array<{ to: string; type: string }> = [];
        onRequestNotTaken((info) => { told.push({ to: info.to, type: info.type }); });
        const old = postWindowRequest('w-b', { type: 'resumeRun', run: 'r' })!;
        const forQuest = postWindowRequest({ quest: 'qb' }, { type: 'continueCheckpoint', itemId: 'c1' })!;
        const fresh = postWindowRequest('w-b', { type: 'openRun', run: 'r', show: 'queue' })!;
        const taken = postWindowRequest('w-b', { type: 'revealAsk', id: 'a1' })!;
        fs.unlinkSync(taken.file);
        const past = (Date.now() - 200_000) / 1000;
        fs.utimesSync(old.file, past, past);
        fs.utimesSync(forQuest.file, past, past);
        assert.equal(untakenRequestCount('w-b', 'qb'), 2, 'the old ones, its own and its quest\'s');
        assert.equal(untakenRequestCount('w-b', undefined), 1);
        assert.equal(untakenRequestCount('w-c', 'qc'), 0);
        assert.ok(requestPending(fresh));
        // The sender: told once about each not taken in time (by when it sent them), not about the taken one.
        assert.equal(checkSentRequests(Date.now() + 200_000), 3);
        assert.deepEqual(told.map((t) => `${t.to} ${t.type}`).sort(), ['quest qb continueCheckpoint', 'w-b openRun', 'w-b resumeRun']);
        assert.equal(checkSentRequests(Date.now() + 400_000), 0, 'once');
        onRequestNotTaken(undefined);
        // Replies nobody read are cleared after an hour.
        const replied = postWindowRequest('w-b', { type: 'resumeRun', run: 'r' }, { reply: true })!;
        configureWindowRequests(dir, 'w-b', 'qb');
        takeWindowRequests({ answerAsk: () => false, resumeRun: () => true });
        assert.equal(clearOldReplies(), 0, 'a fresh reply stays');
        assert.equal(clearOldReplies(Date.now() + 3_700_000), 1);
        configureWindowRequests(dir, 'w-a', 'qa');
        assert.equal(readRequestReply(replied), undefined);
    });
});
