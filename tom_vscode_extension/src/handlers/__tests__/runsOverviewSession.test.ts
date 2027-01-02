/**
 * The RUNS page's session (src/handlers/runsOverview-handler.ts `RunsOverviewSession`) on a fake page host and a fake
 * environment, and its remote registration with the bridge.
 *
 *   ROS-1 `ready` answered with the whole state: the windows with their counts and (remote) their tabs' URL, the
 *         machine summary, the quests without a window with their pages' URLs, `remote`; at the desk the work-type
 *         lines and the reload line, on the remote neither
 *   ROS-2 Lift silence: on the remote only after the confirmation (cancelled: nothing lifted); at the desk at once
 *   ROS-3 Resume: the environment resumes the run with the message's ref; an outcome is told through the page host;
 *         the remote environment sends another window's resume through the bridge's `act` (a `controlRun` resume) and
 *         resumes the master's own run directly
 *   ROS-4 runDetail kept per session (a refresh keeps the open details); desk-only messages answer "only at the desk"
 *         on the remote and go to the desk's handler at the desk
 *   ROS-5 the registration: panel runsOverview, scope machine, the allow-list (`silence` in it), openRun answered with navigation to the
 *         tab its state points at (no window request), the desk-only types refused, the page served at `GET /`
 *   ROS-7 Go to quest (phonenav1): the page host's picker lists the quests with an open window first, each with its
 *         runs' states, then the quests without a window, marked; on the phone a window picked posts `navigate` with the
 *         URL its tile links to; at the desk another window goes to the front (the desk's bringToFront), this window's
 *         tile is shown; a quest without a window is shown in its section with a note, nothing opened; cancelled, nothing
 *   ROS-6 Silence (silencecmd2): the command's three questions asked through the page host's picker, on the phone as
 *         at the desk — the silence set `by: command` with the answers (hold or cancel the turns, the run left working);
 *         Escape at any question sets nothing; an outcome is told through the page host and the page posted again
 */

/* eslint-disable @typescript-eslint/no-explicit-any -- the fakes */
import test, { describe } from 'node:test';
import assert from 'node:assert/strict';

import { installVscodeStub } from '../../tools/__tests__/_vscode-stub.js';
installVscodeStub({});

import { runSilenceCommand, type SilenceCommandPorts } from '../queueControlHost.js';
import { COMMAND_SILENCE_ID } from '../../services/workspaceSilence.js';
import {
    goToQuestItems, runStatesLine,
    LIFT_SILENCE_CONFIRM, RUNS_OVERVIEW_REMOTE_MESSAGES, RunsOverviewSession, liveRunsOverviewEnv, registerRunsOverviewRemote, type RunsOverviewEnv,
} from '../runsOverview-handler.js';
import { remotePageRegistration } from '../remoteBridge-handler.js';
import { buildStartPageModel } from '../../utils/startPageModel.js';
import type { PageHost } from '../../utils/pageHost.js';
import type { RunsOverviewWindow } from '../../utils/runActivity.js';

type Json = any;

const WINDOWS: RunsOverviewWindow[] = [
    { windowId: 'me', quest: 'q1', workspace: 'ws', alive: true, isThisWindow: true, runs: [{ run: 'default', state: 'paused', pending: 1 } as any] },
    { windowId: 'w2', quest: 'q2', workspace: 'ws2', alive: true, isThisWindow: false, runs: [] },
];

function fakeHost(remote: boolean, confirmAnswer = true) {
    const posts: any[] = [];
    const notes: Array<[string, string]> = [];
    const confirms: any[] = [];
    const host: PageHost = {
        origin: remote ? { kind: 'remote', deviceId: 'd1', deviceName: 'Phone' } : { kind: 'vscode' },
        post: (m) => { posts.push(m); return true; },
        notify: (level, text) => { notes.push([level, text]); },
        confirm: async (r) => { confirms.push(r); return confirmAnswer; },
        pick: async () => undefined,
        input: async () => undefined,
    };
    return { host, posts, notes, confirms };
}

/** The command's other ports: no silence on, this window's runs, the silence start recorded. */
function silencePorts(calls: any[]): Omit<SilenceCommandPorts, 'pick' | 'info'> {
    return {
        current: () => undefined,
        runs: () => ['default', 'r2'],
        start: (input) => { calls.push(['start', input]); return { silence: { itemId: COMMAND_SILENCE_ID, quest: 'q1', run: 'r2', since: '2027-01-02T10:00:00Z' } as any, told: [1] }; },
        lift: () => ({ told: 0, runs: 0, staged: 0 }),
    };
}

/** A page host whose picker answers the rows labelled `answers` in turn (undefined: Escape); the picks recorded. */
function pickingHost(remote: boolean, answers: Array<string | undefined>) {
    const h = fakeHost(remote);
    const picks: any[] = [];
    h.host.pick = async (request: any) => {
        picks.push(request);
        const label = answers.shift();
        return label === undefined ? undefined : request.items.find((i: any) => i.label.includes(label));
    };
    return { ...h, picks };
}

function fakeEnv(over: Partial<RunsOverviewEnv> = {}) {
    const calls: any[] = [];
    const env: RunsOverviewEnv = {
        windows: (remote) => WINDOWS.map((w) => ({ ...w, isThisWindow: remote ? false : w.isThisWindow })),
        startPage: (windows, remote) => buildStartPageModel({ windows, asks: [{ windowId: 'w2', count: 2 }], perQuest: { q3: { decisions: 1, suggested: 0 } }, quests: ['q1', 'q2', 'q3'], attention: { total: 1, new: 1 }, remote }),
        frontable: () => new Set(['w2']),
        silence: () => 'Silenced by q1/default since 10:00',
        reload: () => ({ running: 'a', installed: 'b' }),
        untaken: () => 0,
        workTypeLines: (runs) => { calls.push(['workTypeLines', runs]); return { default: { line: 'x' } }; },
        liftSilence: async () => { calls.push(['liftSilence']); },
        silenceCommand: (ports) => runSilenceCommand({ ...silencePorts(calls), ...ports }),
        resume: async (windowId, run, ref) => { calls.push(['resume', windowId, run, ref]); return { ok: true, text: `Run ${run} resumed.` }; },
        deskMessage: async (msg) => { calls.push(['desk', msg.type]); return true; },
        ...over,
    };
    return { env, calls };
}

describe('the RUNS page session', () => {
    test('ROS-1: ready answers the whole state', async () => {
        const remote = fakeHost(true);
        await new RunsOverviewSession(remote.host, fakeEnv().env).onMessage({ type: 'ready' });
        const p = remote.posts[0];
        assert.equal(p.type, 'runs');
        assert.equal(p.remote, true);
        assert.deepEqual(p.windows.map((w: any) => [w.windowId, w.isThisWindow, w.waiting.total, w.url]), [['w2', false, 2, '/w/w2/qaPanel'], ['me', false, 0, '/w/me/qaPanel']], 'the remote order: waiting first');
        assert.deepEqual(p.machine, { waiting: 3, waitingNew: 0, attention: 1, attentionNew: 1 });
        assert.deepEqual(p.quests, [{ quest: 'q3', decisions: 1, suggested: 0, total: 1, new: 0, qaUrl: '/w/all/qaPanel?quest=q3', todosUrl: '/w/all/questTodoPanel?quest=q3' }]);
        assert.deepEqual(p.workTypeLines, {});
        assert.equal(p.reload, null, 'no reload line on the remote');
        assert.equal(p.windows.find((w: any) => w.windowId === 'w2').canFront, false, 'no front icon on the remote');
        assert.equal(p.silence, 'Silenced by q1/default since 10:00');
        const desk = fakeHost(false);
        await new RunsOverviewSession(desk.host, fakeEnv().env).onMessage({ type: 'ready' });
        const d = desk.posts[0];
        assert.equal(d.remote, false);
        assert.deepEqual(d.workTypeLines, { default: { line: 'x' } });
        assert.deepEqual(d.reload, { running: 'a', installed: 'b' });
        assert.equal(d.windows[0].isThisWindow, true);
        assert.equal(d.windows[0].url, undefined, 'no tab URL at the desk');
        assert.equal(d.windows[1].canFront, true);
    });

    test('ROS-2: Lift silence', async () => {
        const cancelled = fakeHost(true, false);
        const a = fakeEnv();
        await new RunsOverviewSession(cancelled.host, a.env).onMessage({ type: 'liftSilence' });
        assert.deepEqual(cancelled.confirms, [LIFT_SILENCE_CONFIRM]);
        assert.equal(a.calls.filter((c) => c[0] === 'liftSilence').length, 0, 'cancelled: nothing lifted');
        const confirmed = fakeHost(true, true);
        const b = fakeEnv();
        await new RunsOverviewSession(confirmed.host, b.env).onMessage({ type: 'liftSilence' });
        assert.equal(b.calls.filter((c) => c[0] === 'liftSilence').length, 1);
        assert.equal(confirmed.posts.length, 1, 'posted again');
        const desk = fakeHost(false);
        const c = fakeEnv();
        await new RunsOverviewSession(desk.host, c.env).onMessage({ type: 'liftSilence' });
        assert.deepEqual(desk.confirms, [], 'at the desk the banner\'s button acts at once');
        assert.equal(c.calls.filter((x) => x[0] === 'liftSilence').length, 1);
        assert.match(LIFT_SILENCE_CONFIRM.text, /a run you paused yourself stays paused/);
    });

    test('ROS-3: Resume', async () => {
        const h = fakeHost(false);
        const e = fakeEnv();
        await new RunsOverviewSession(h.host, e.env).onMessage({ type: 'resumeRun', windowId: 'w2', run: 'r1' }, 7);
        assert.deepEqual(e.calls.find((c) => c[0] === 'resume'), ['resume', 'w2', 'r1', 7]);
        assert.deepEqual(h.notes, [['info', 'Run r1 resumed.']]);
        const silent = fakeHost(true);
        await new RunsOverviewSession(silent.host, fakeEnv({ resume: async () => undefined }).env).onMessage({ type: 'resumeRun', windowId: 'w2', run: 'r1' }, 8);
        assert.deepEqual(silent.notes, [], 'the bridge\'s result frame tells the page');
        // The remote environment: another window through the bridge's act, its own run directly.
        const acted: any[] = [];
        const env = liveRunsOverviewEnv({ ownWindowId: 'master', act: async (ref: number, windowId: string, request: any) => { acted.push([ref, windowId, request]); return { state: 'done', text: 'done' }; } } as any);
        assert.equal(await env.resume('w2', 'r1', 9), undefined);
        assert.equal(acted.length, 1);
        assert.deepEqual([acted[0][0], acted[0][1], acted[0][2].type, acted[0][2].action, acted[0][2].run], [9, 'w2', 'controlRun', 'resume', 'r1']);
        assert.match(acted[0][2].by, /\/RUNS$/);
    });

    test('ROS-4: run details and desk-only messages', async () => {
        const h = fakeHost(true);
        const s = new RunsOverviewSession(h.host, fakeEnv().env);
        await s.onMessage({ type: 'runDetail', windowId: 'w2', run: 'r1' });
        await s.onMessage({ type: 'ready' });
        assert.deepEqual(h.posts.at(-1).openDetails, ['w2 r1'], 'kept for the refresh');
        await s.onMessage({ type: 'runDetail', windowId: 'w2', run: 'r1' });
        await s.onMessage({ type: 'ready' });
        assert.deepEqual(h.posts.at(-1).openDetails, []);
        const e = fakeEnv();
        const remote = fakeHost(true);
        await new RunsOverviewSession(remote.host, e.env).onMessage({ type: 'selectRun', windowId: 'me', run: 'default' });
        assert.deepEqual(remote.notes, [['warning', 'only at the desk']]);
        assert.equal(e.calls.filter((c) => c[0] === 'desk').length, 0);
        const desk = fakeHost(false);
        await new RunsOverviewSession(desk.host, e.env).onMessage({ type: 'selectRun', windowId: 'me', run: 'default' });
        assert.deepEqual(e.calls.filter((c) => c[0] === 'desk'), [['desk', 'selectRun']]);
    });

    test('ROS-5: the remote registration', () => {
        const subscriptions: Array<{ dispose(): void }> = [];
        registerRunsOverviewRemote({ subscriptions } as any);
        const reg = remotePageRegistration('runsOverview')!;
        assert.equal(reg.scope, 'machine');
        assert.deepEqual([...reg.messages], [...RUNS_OVERVIEW_REMOTE_MESSAGES]);
        assert.deepEqual([...reg.messages], ['ready', 'goToQuest', 'silence', 'liftSilence', 'resumeRun', 'runDetail', 'reloadBannerAction']);
        assert.equal(reg.navigate!.openRun({ type: 'openRun', windowId: 'w2', run: 'r1', state: 'waiting for user' }), '/w/w2/qaPanel?run=r1');
        assert.equal(reg.navigate!.openRun({ type: 'openRun', windowId: 'w2', run: 'r1', state: 'paused' }), '/w/w2/queueEditor?run=r1');
        for (const t of ['reloadWindow', 'selectRun', 'toggleRunHidden', 'pickWorkType', 'bringToFront']) {
            assert.equal(reg.navigate![t]({ type: t }), undefined, `${t}: only at the desk`);
        }
        assert.deepEqual(reg.compose!({ page: { windowId: 'all', panelId: 'runsOverview', params: {} }, deviceId: 'd', deviceName: 'P', ownWindowId: 'm' }), { init: { codiconsUri: '/vendor/codicon.css' } });
        for (const s of subscriptions) { s.dispose(); }
        assert.equal(remotePageRegistration('runsOverview'), undefined, 'unregistered on dispose');
    });

    test('ROS-6: Silence through the page host\'s picker', async () => {
        const phone = pickingHost(true, ['Silence the workspace', 'Cancel them now', 'r2']);
        const a = fakeEnv();
        await new RunsOverviewSession(phone.host, a.env).onMessage({ type: 'silence' });
        assert.deepEqual(phone.picks.map((p) => p.title), [
            'Silence the workspace', 'Silence the workspace: running turns', 'Silence the workspace: a run left working',
        ], 'the three questions, on the phone');
        assert.deepEqual(phone.picks[2].items.map((i: any) => i.label), ['None', 'default', 'r2']);
        assert.deepEqual(a.calls.filter((c) => c[0] === 'start'), [['start', { run: 'r2', itemId: COMMAND_SILENCE_ID, hard: true, by: 'command' }]]);
        assert.equal(phone.notes.length, 1, 'the outcome told');
        assert.match(phone.notes[0][1], /window\(s\) told/);
        assert.equal(phone.posts.length, 1, 'posted again');
        const desk = pickingHost(false, ['Silence the workspace', 'Hold them', 'None']);
        const b = fakeEnv();
        await new RunsOverviewSession(desk.host, b.env).onMessage({ type: 'silence' });
        assert.deepEqual(b.calls.filter((c) => c[0] === 'start'), [['start', { run: '', itemId: COMMAND_SILENCE_ID, hard: false, by: 'command' }]], 'at the desk the same questions');
        for (const escapeAt of [0, 1, 2]) {
            const answers: Array<string | undefined> = ['Silence the workspace', 'Hold them', 'None'];
            answers[escapeAt] = undefined;
            const esc = pickingHost(true, answers);
            const c = fakeEnv();
            await new RunsOverviewSession(esc.host, c.env).onMessage({ type: 'silence' });
            assert.equal(esc.picks.length, escapeAt + 1, 'no question after Escape');
            assert.deepEqual(c.calls.filter((x) => x[0] === 'start'), [], `Escape at question ${escapeAt + 1}: nothing set`);
        }
    });

    test('ROS-7: Go to quest', async () => {
        const model = fakeEnv().env.startPage(WINDOWS, false);
        const items = goToQuestItems(model);
        assert.deepEqual(items.map((i) => [i.label, i.separator ? 'sep' : i.description]), [
            ['q1', '1 paused'], ['q2', 'no runs'], ['Quests without a window', 'sep'], ['q3', 'no open window'],
        ], 'the window quests first, with their runs\' states, then the others');
        assert.equal(runStatesLine([{ state: 'running' }, { state: 'running' }, { state: 'waiting for user' }]), '2 running · 1 waiting for user');
        const pickOf = (h: ReturnType<typeof fakeHost>, label: string | undefined): Json[] => {
            const asked: Json[] = [];
            h.host.pick = async (r: Json) => { asked.push(r); return label === undefined ? undefined : r.items.find((i: Json) => i.label === label && !i.separator); };
            return asked;
        };
        // The phone: the window's tabs, at the URL its tile links to.
        const phone = fakeHost(true);
        const asked = pickOf(phone, 'q2');
        const session = new RunsOverviewSession(phone.host, fakeEnv().env);
        await session.onMessage({ type: 'ready' });
        const tileUrl = phone.posts[0].windows.find((w: Json) => w.windowId === 'w2').url;
        await session.onMessage({ type: 'goToQuest' });
        assert.equal(asked[0].title, 'Go to quest');
        assert.deepEqual(phone.posts.pop(), { type: 'navigate', url: tileUrl }, 'as a click on its name');
        // A quest without a window: shown in its section, with a note; nothing opened.
        const p2 = fakeHost(true);
        pickOf(p2, 'q3');
        await new RunsOverviewSession(p2.host, fakeEnv().env).onMessage({ type: 'goToQuest' });
        assert.deepEqual(p2.posts, [{ type: 'showQuest', quest: 'q3' }]);
        assert.match(p2.notes[0][1], /No window of quest q3 is open/);
        // The desk: another window to the front; this window's tile shown.
        const desk = fakeHost(false);
        pickOf(desk, 'q2');
        const d = fakeEnv();
        await new RunsOverviewSession(desk.host, d.env).onMessage({ type: 'goToQuest' });
        assert.deepEqual(d.calls.filter((c) => c[0] === 'desk'), [['desk', 'bringToFront']]);
        const desk2 = fakeHost(false);
        pickOf(desk2, 'q1');
        await new RunsOverviewSession(desk2.host, fakeEnv().env).onMessage({ type: 'goToQuest' });
        assert.deepEqual(desk2.posts, [{ type: 'showWindow', windowId: 'me' }]);
        // Cancelled: nothing.
        const none = fakeHost(true);
        pickOf(none, undefined);
        await new RunsOverviewSession(none.host, fakeEnv().env).onMessage({ type: 'goToQuest' });
        assert.deepEqual([none.posts, none.notes], [[], []]);
    });
});
