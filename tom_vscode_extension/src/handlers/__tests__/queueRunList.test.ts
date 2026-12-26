/**
 * The run list without the relay (src/handlers/queueRunList.ts, media/remote/runList.js; the idea remote_control,
 * part-queue), with a fake page host, fake window states and a fake `act`, under the vscode stub; the page in JSDOM.
 *
 *   QRL-1 the rows from the window's state file: state, detail, position, pending, failed item, the buttons it offers;
 *         hidden runs left out; the note says why
 *   QRL-2 the buttons as window requests: Pause / Resume `controlRun`, Resend `resendItem` with the failed item, Proceed
 *         `proceedRun` with the shown position as `expect`; a button the run no longer offers is refused; the list is
 *         posted again after each action
 *   QRL-3 Proceed of a user's own step: refused by the owner with its confirmation, asked on the phone with the desk's
 *         text, sent again with `confirmed`; declined: not sent again
 *   QRL-4 the page: the runs and their buttons from the first-paint model, a click posting `runAction`, a `runList`
 *         message redrawing it
 *   QRL-5 the bridge: the queue editor's registration carries the run list as its fallback
 */

import * as fs from 'fs';
import * as path from 'path';
import test, { describe } from 'node:test';
import assert from 'node:assert/strict';
import { JSDOM } from 'jsdom';

import { installVscodeStub } from '../../tools/__tests__/_vscode-stub.js';
installVscodeStub({});

import { RUN_LIST_NOTE, RunListSession, runListModel, type RunListDeps } from '../queueRunList.js';
import type { RemoteActOutcome } from '../remoteBridge-handler.js';
import type { WindowRequest } from '../../services/windowRequests.js';
import type { RunActivityEntry } from '../../utils/runActivity.js';
import type { PageHost, PageConfirmRequest } from '../../utils/pageHost.js';

const RUNS: RunActivityEntry[] = [
    { run: 'default', state: 'idle', pending: 0 },
    { run: 'r1', state: 'running', pending: 2, process: 'spec', position: 'p1 › draft', detail: 'sending: Draft', busy: true },
    { run: 'r2', state: 'paused', pending: 1, failed: { item: 'q7', title: 'Do it', reason: 'rate limit' } },
    { run: 'r3', state: 'idle', pending: 0, hidden: true },
];

function fakes(replies: Array<RemoteActOutcome> = [], confirmAnswer = true) {
    const posted: Array<Record<string, unknown>> = [];
    const notes: string[] = [];
    const confirms: PageConfirmRequest[] = [];
    const sent: WindowRequest[] = [];
    const host: PageHost = {
        origin: { kind: 'remote', deviceId: 'd1', deviceName: 'iPhone' },
        post: (m) => { posted.push(m as Record<string, unknown>); return true; },
        notify: (_l, t) => { notes.push(t); },
        pick: async () => undefined, input: async () => undefined,
        confirm: async (r) => { confirms.push(r); return confirmAnswer; },
    };
    const deps: RunListDeps = {
        readWindow: () => ({ quest: 'q1', runs: RUNS }),
        act: async (_w, request) => { sent.push(request); return replies.shift() ?? { state: 'done', text: 'done' }; },
        setTimer: () => undefined,
    };
    return { host, deps, posted, notes, confirms, sent, session: new RunListSession(host, 'w2', 'remote:iPhone', deps) };
}

describe('the run list without the relay', () => {
    test('QRL-1: the rows', () => {
        const model = runListModel('w2', { readWindow: () => ({ quest: 'q1', runs: RUNS }) });
        assert.equal(model.note, RUN_LIST_NOTE);
        assert.deepEqual(model.runs.map((r) => r.run), ['default', 'r1', 'r2'], 'hidden runs left out');
        assert.deepEqual(model.runs.map((r) => r.actions.map((a) => a.action)), [['pause'], ['pause', 'proceed'], ['resume', 'resend']]);
        assert.deepEqual(model.runs[2].failed, { item: 'q7', title: 'Do it', reason: 'rate limit' });
        assert.equal(model.runs[1].detail, 'sending: Draft');
        assert.deepEqual(runListModel('gone', { readWindow: () => undefined }).runs, []);
    });

    test('QRL-2: the buttons as window requests', async () => {
        const f = fakes();
        await f.session.onMessage({ type: 'ready' });
        assert.equal(f.posted[0].type, 'runList');
        await f.session.onMessage({ type: 'runAction', run: 'r1', action: 'pause' });
        await f.session.onMessage({ type: 'runAction', run: 'r2', action: 'resume' });
        await f.session.onMessage({ type: 'runAction', run: 'r2', action: 'resend' });
        await f.session.onMessage({ type: 'runAction', run: 'r1', action: 'proceed' });
        assert.deepEqual(f.sent, [
            { type: 'controlRun', action: 'pause', run: 'r1', by: 'remote:iPhone' },
            { type: 'controlRun', action: 'resume', run: 'r2', by: 'remote:iPhone' },
            { type: 'resendItem', run: 'r2', itemId: 'q7', mode: 'resend', by: 'remote:iPhone' },
            { type: 'proceedRun', run: 'r1', by: 'remote:iPhone', expect: 'p1 › draft' },
        ]);
        assert.equal(f.posted.length, 5, 'posted again after each action');
        await f.session.onMessage({ type: 'runAction', run: 'r2', action: 'proceed' });
        assert.match(f.notes.at(-1)!, /Run r2 does not offer proceed now/);
        assert.equal(f.sent.length, 4, 'nothing sent');
    });

    test('QRL-3: Proceed of a user\'s own step', async () => {
        const step = { message: 'User action: Review', detail: 'By confirming, I hereby confirm that I have done it.', confirm: 'Confirm done' };
        const refusal: RemoteActOutcome = { state: 'refused', text: 'a user step: Proceed it in the PROCESS view', data: { userStep: step } };
        const yes = fakes([refusal]);
        await yes.session.onMessage({ type: 'runAction', run: 'r1', action: 'proceed' });
        assert.deepEqual(yes.confirms, [{ title: step.message, text: step.detail, confirmLabel: 'Confirm done' }]);
        assert.deepEqual(yes.sent.at(-1), { type: 'proceedRun', run: 'r1', by: 'remote:iPhone', expect: 'p1 › draft', confirmed: true });
        const no = fakes([refusal], false);
        await no.session.onMessage({ type: 'runAction', run: 'r1', action: 'proceed' });
        assert.equal(no.sent.length, 1, 'declined: not sent again');
        const other = fakes([{ state: 'refused', text: 'the step is still running' }]);
        await other.session.onMessage({ type: 'runAction', run: 'r1', action: 'proceed' });
        assert.deepEqual(other.confirms, [], 'another refusal asks nothing');
    });

    test('QRL-4: the page', async (t) => {
        const read = (...p: string[]) => fs.readFileSync(path.join(__dirname, '..', '..', '..', 'media', ...p), 'utf8');
        const dom = new JSDOM(read('remote', 'runList.html').replace(/<script[\s\S]*?<\/script>/g, ''), { runScripts: 'outside-only' });
        const w = dom.window as unknown as Record<string, unknown> & { document: Document; eval(code: string): void; postMessage(m: unknown, o: string): void; close(): void };
        t.after(() => w.close());
        const posted: Array<Record<string, unknown>> = [];
        w.acquireVsCodeApi = () => ({ postMessage: (m: Record<string, unknown>) => posted.push(m) });
        w.__INIT__ = { model: runListModel('w2', { readWindow: () => ({ quest: 'q1', runs: RUNS }) }) };
        w.eval(read('remote', 'runList.js'));
        const cards = () => [...w.document.querySelectorAll('.run-card')] as HTMLElement[];
        assert.deepEqual(cards().map((c) => c.dataset.run), ['default', 'r1', 'r2']);
        assert.equal(w.document.getElementById('runListNote')?.textContent, RUN_LIST_NOTE);
        assert.deepEqual([...cards()[1].querySelectorAll('button')].map((b) => b.textContent), ['Pause', 'Proceed']);
        assert.match(cards()[2].textContent ?? '', /Failed: Do it \(rate limit\)/);
        (cards()[2].querySelector('button[data-action="resend"]') as HTMLButtonElement).click();
        assert.deepEqual(JSON.parse(JSON.stringify(posted.filter((m) => m.type === 'runAction'))), [{ type: 'runAction', run: 'r2', action: 'resend' }]);
        assert.ok(posted.some((m) => m.type === 'ready'));
        w.postMessage({ type: 'runList', model: { runs: [{ run: 'only', state: 'idle', pending: 0, actions: [] }], note: 'n' } }, '*');
        await new Promise((r) => setTimeout(r, 20));
        assert.deepEqual(cards().map((c) => c.dataset.run), ['only']);
    });

    test('QRL-5: the queue editor falls back to the run list', () => {
        const src = fs.readFileSync(path.join(__dirname, '..', '..', '..', 'src', 'handlers', 'queueEditor-handler.ts'), 'utf8');
        assert.match(src, /panelId: 'queueEditor',\s*scope: 'window',/);
        assert.match(src, /fallback: queueRunListRegistration\(\),/);
        const bridge = fs.readFileSync(path.join(__dirname, '..', '..', '..', 'src', 'handlers', 'remoteBridge-handler.ts'), 'utf8');
        assert.match(bridge, /if \(!relay && registration\.fallback\) \{ return \{ ok: true, window: resolved\.window, fallback: true \}; \}/);
    });
});
