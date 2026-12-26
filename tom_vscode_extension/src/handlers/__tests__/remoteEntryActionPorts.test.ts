/**
 * The remote entry-action ports (src/handlers/entryActionRunner.ts `remoteEntryActionPorts`) and the remote runs
 * (src/handlers/remoteActionRun.ts), on a fake page host and fake run backends; the background process for real.
 *
 *   REP-1 a run action not started without the confirmation; the confirmation names the command, its folder (the
 *         action's, else the master's), its shell (else the default) and the item with its source
 *   REP-2 confirmed: started in a terminal, its output posted as `attentionRun` (running, then the end of the output and
 *         the exit code; at most once per interval while it runs), a failing exit code `failed`
 *   REP-3 Stop: an interrupt, a kill after the wait when it does not end, the state `stopped`; nothing left to stop
 *   REP-4 no shell integration: a background process, the note on the page, the whole output in the output channel
 *   REP-5 `who` names the device; a run without its item "only at the desk"; `copy` copies nothing at the master; a
 *         folder not on this machine fails before anything starts; a second run of an item still running refused;
 *         a page coming back reads the runs kept
 *   REP-6 the real background process: output and exit code; Stop ends a long command
 */

/* eslint-disable @typescript-eslint/no-explicit-any -- the fakes */
import test, { describe, after } from 'node:test';
import assert from 'node:assert/strict';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';

import { installVscodeStub } from '../../tools/__tests__/_vscode-stub.js';
const vs = installVscodeStub({});
const clipboard: string[] = [];
(vs.stub as any).env.clipboard = { writeText: async (t: string) => { clipboard.push(t); } };

import { ENTRY_ACTION_ONLY_AT_DESK, performEntryAction, remoteEntryActionPorts, type EntryRunAbout } from '../entryActionRunner.js';
import { NO_SHELL_INTEGRATION_NOTE, RemoteActionRuns, startProcess, type RemoteRunBackends, type RemoteRunControls, type RemoteRunEvents } from '../remoteActionRun.js';
import type { PageHost, PageConfirmRequest } from '../../utils/pageHost.js';
import type { EntryAction } from '../../utils/entryActions.js';

const DIR = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'remote-runs-')));
after(() => fs.rmSync(DIR, { recursive: true, force: true }));
const tick = (ms = 10): Promise<void> => new Promise((r) => setTimeout(r, ms));

function fakeHost(confirmAnswer: boolean) {
    const posts: any[] = [];
    const confirms: PageConfirmRequest[] = [];
    const host: PageHost = {
        origin: { kind: 'remote', deviceId: 'd1', deviceName: 'Phone' },
        post: (m) => { posts.push(m); return true; },
        notify: () => undefined,
        confirm: async (r) => { confirms.push(r); return confirmAnswer; },
        pick: async () => undefined,
        input: async () => undefined,
    };
    return { host, posts, confirms };
}

/** Fake backends: a terminal with integration (unless `integration` is false) or a process, driven by the test. */
function fakeBackends(integration = true) {
    const started: Array<{ where: 'terminal' | 'process'; spec: any; events: RemoteRunEvents; interrupts: number; kills: number }> = [];
    const channel: string[] = [];
    const controls = (entry: typeof started[number]): RemoteRunControls => ({ interrupt: () => { entry.interrupts++; }, kill: () => { entry.kills++; } });
    const backends: RemoteRunBackends = {
        startInTerminal: async (spec, events) => {
            if (!integration) { return undefined; }
            const entry = { where: 'terminal' as const, spec, events, interrupts: 0, kills: 0 };
            started.push(entry);
            return controls(entry);
        },
        startProcess: (spec, events) => {
            const entry = { where: 'process' as const, spec, events, interrupts: 0, kills: 0 };
            started.push(entry);
            return controls(entry);
        },
        channel: () => ({ append: (t) => { channel.push(t); }, appendLine: (t) => { channel.push(`${t}\n`); } }),
    };
    return { backends, started, channel };
}

const RUN: EntryAction = { id: 'fix', label: 'Fix it', kind: 'run', command: 'make fix' } as EntryAction;
const ABOUT: EntryRunAbout = { id: 'att-1', title: 'CI waits', source: { host: 'mbp', quest: 'q1', script: 'ci.sh' } };
const portsOf = (host: PageHost, runs: RemoteActionRuns) => remoteEntryActionPorts(host, { windowId: () => 'master', runs: () => runs, defaultFolder: () => DIR, defaultShell: () => '/bin/zsh', hostName: () => 'mbp' });

describe('the remote entry-action ports', () => {
    test('REP-1: not started without the confirmation', async () => {
        const f = fakeHost(false);
        const b = fakeBackends();
        const out = await performEntryAction(RUN, { quest: 'q1' }, portsOf(f.host, new RemoteActionRuns(b.backends)), ABOUT);
        assert.deepEqual(out, { ok: false, cancelled: true, message: 'Not run.' });
        assert.equal(b.started.length, 0, 'nothing started');
        assert.equal(f.confirms[0].title, 'Run this command on mbp?');
        assert.equal(f.confirms[0].confirmLabel, 'Run');
        assert.match(f.confirms[0].text, /^Command: make fix\nFolder: .*remote-runs-.*\nShell: \/bin\/zsh\nItem: CI waits \(from host mbp, quest q1, script ci\.sh\)\n/);
        assert.match(f.confirms[0].text, /a command that reads input cannot be answered from the phone/);
        await performEntryAction({ ...RUN, cwd: '/somewhere', shell: '/bin/bash' } as EntryAction, {}, portsOf(f.host, new RemoteActionRuns(b.backends)), ABOUT);
        assert.match(f.confirms[1].text, /Folder: \/somewhere\nShell: \/bin\/bash/, 'the action\'s own folder and shell');
    });

    test('REP-2: confirmed, run with its output and exit code posted', async () => {
        const f = fakeHost(true);
        const b = fakeBackends();
        const runs = new RemoteActionRuns(b.backends, { throttleMs: 30 });
        const out = await performEntryAction(RUN, {}, portsOf(f.host, runs), ABOUT);
        assert.deepEqual(out, { ok: true, message: 'Running in a terminal of the master window: make fix' });
        assert.equal(b.started[0].where, 'terminal');
        assert.deepEqual([b.started[0].spec.id, b.started[0].spec.label, b.started[0].spec.command, b.started[0].spec.cwd], ['att-1', 'Fix it', 'make fix', DIR]);
        assert.deepEqual(f.posts.map((p) => [p.type, p.id, p.state, p.tail, p.exitCode, p.mode]), [['attentionRun', 'att-1', 'running', '', null, 'terminal']], 'running at once');
        b.started[0].events.data('step 1\n\x1b[32mstep 2\x1b[0m\n');
        b.started[0].events.data('step 3');
        assert.equal(f.posts.length, 1, 'throttled');
        await tick(60);
        assert.equal(f.posts.length, 2);
        assert.equal(f.posts[1].tail, 'step 1\nstep 2\nstep 3');
        b.started[0].events.exit(0);
        assert.deepEqual([f.posts.at(-1).state, f.posts.at(-1).exitCode], ['done', 0], 'the end at once');
        assert.equal(f.posts.at(-1).label, 'Fix it');
        // A failing command.
        const g = fakeHost(true);
        await performEntryAction(RUN, {}, portsOf(g.host, runs), { ...ABOUT, id: 'att-2' });
        b.started[1].events.exit(2);
        assert.deepEqual([g.posts.at(-1).state, g.posts.at(-1).exitCode], ['failed', 2]);
    });

    test('REP-3: Stop', async () => {
        const f = fakeHost(true);
        const b = fakeBackends();
        const runs = new RemoteActionRuns(b.backends, { killAfterMs: 30 });
        await performEntryAction(RUN, {}, portsOf(f.host, runs), ABOUT);
        assert.equal(runs.stop('att-1'), true);
        assert.equal(b.started[0].interrupts, 1, 'an interrupt first');
        await tick(60);
        assert.equal(b.started[0].kills, 1, 'then a kill');
        b.started[0].events.exit(undefined);
        assert.deepEqual([f.posts.at(-1).state, f.posts.at(-1).exitCode], ['stopped', null]);
        assert.equal(runs.stop('att-1'), false, 'nothing left to stop');
        // Ended by the interrupt: no kill.
        const g = fakeHost(true);
        await performEntryAction(RUN, {}, portsOf(g.host, runs), { ...ABOUT, id: 'att-3' });
        runs.stop('att-3');
        b.started[1].events.exit(130);
        await tick(60);
        assert.equal(b.started[1].kills, 0);
        assert.equal(g.posts.at(-1).state, 'stopped');
    });

    test('REP-4: without shell integration a background process', async () => {
        const f = fakeHost(true);
        const b = fakeBackends(false);
        const runs = new RemoteActionRuns(b.backends, { throttleMs: 5 });
        const out = await performEntryAction(RUN, {}, portsOf(f.host, runs), ABOUT);
        assert.equal(out.ok, true);
        assert.match(out.message, /background process .* "Tom AI Remote Runs"/);
        assert.equal(b.started[0].where, 'process');
        assert.equal(f.posts[0].note, NO_SHELL_INTEGRATION_NOTE);
        assert.equal(f.posts[0].mode, 'process');
        b.started[0].events.data('all of it\n');
        b.started[0].events.exit(0);
        assert.match(b.channel.join(''), /=== Fix it: make fix \(in .*\) ===\nall of it\n=== Fix it: done \(exit code 0\) ===\n/);
    });

    test('REP-5: who, refusals, copy, the folder, a page coming back', async () => {
        const f = fakeHost(true);
        const b = fakeBackends();
        const runs = new RemoteActionRuns(b.backends);
        const ports = portsOf(f.host, runs);
        assert.equal(ports.who().device, 'Phone');
        assert.equal(ports.who().window, 'master');
        assert.deepEqual(await performEntryAction(RUN, {}, ports), { ok: false, message: ENTRY_ACTION_ONLY_AT_DESK }, 'a run without its item');
        assert.deepEqual(f.confirms, []);
        await performEntryAction({ id: 'c', label: 'Copy', kind: 'copy', command: 'echo hi' } as EntryAction, {}, ports);
        assert.deepEqual(clipboard, [], 'the page copied it');
        const gone = await performEntryAction({ ...RUN, cwd: path.join(DIR, 'missing') } as EntryAction, {}, ports, ABOUT);
        assert.equal(gone.ok, false);
        assert.match(gone.message, /does not exist on this machine; nothing was run/);
        assert.equal(b.started.length, 0);
        await performEntryAction(RUN, {}, ports, ABOUT);
        const again = await performEntryAction(RUN, {}, ports, ABOUT);
        assert.deepEqual(again, { ok: false, message: 'This item\'s command is still running.' });
        // Another page: hears of every run while open, and reads the runs kept.
        const other = fakeHost(true);
        runs.watchAll(other.host);
        b.started[0].events.exit(0);
        assert.equal(other.posts.at(-1).state, 'done');
        runs.unwatch(other.host);
        assert.deepEqual(runs.views().map((v) => [v.id, v.state]), [['att-1', 'done']]);
    });

    test('REP-6: the real background process', { skip: process.platform === 'win32' }, async () => {
        const events: { data: string[]; exit?: number | null } = { data: [] };
        let resolve!: () => void;
        const ended = new Promise<void>((r) => { resolve = r; });
        startProcess({ id: 'x', label: 'x', command: 'echo out; echo err 1>&2; exit 3', cwd: DIR }, { data: (c) => events.data.push(c), exit: (c) => { events.exit = c ?? null; resolve(); } });
        await ended;
        assert.equal(events.exit, 3);
        assert.match(events.data.join(''), /out/);
        assert.match(events.data.join(''), /err/);
        let stopped!: () => void;
        const stopEnded = new Promise<void>((r) => { stopped = r; });
        let code: number | undefined | null = 0;
        const c = startProcess({ id: 'y', label: 'y', command: 'sleep 30', cwd: DIR }, { data: () => undefined, exit: (x) => { code = x; stopped(); } });
        await tick(100);
        c.interrupt();
        await stopEnded;
        assert.notEqual(code, 0, 'ended by the interrupt');
    });
});
