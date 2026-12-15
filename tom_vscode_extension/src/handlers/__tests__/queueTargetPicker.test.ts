/**
 * The run → session picker every send-prompt button shares (needattn2; handlers/queueTargetPicker.ts), and how an
 * ask's prompt button carries the pick to the asking window (handlers/qaPanel-handler.ts withPromptTarget,
 * handlers/userNotifications-handler.ts rowPromptOrigin, tools/ask-user-tool.ts panelAnswer).
 *
 *   QTP-1 the picks: the quest's runs (`default` first) with the preselected run active, then the run's free sessions,
 *         Run default (preselected) and New session…; the titles name the steps; the answer is the run and session
 *   QTP-2 New session… asks a name and answers `<name>@<run>` (a run other than default) as new; Escape at any step
 *         answers nothing
 *   QTP-3 a choice as messages carry it, and its text
 *   QTP-4 an ask's answer with a prompt button: where it goes is asked (the ask's quest and run, the prompt's label in
 *         the title) and added as `promptTarget`; cancelled: false (nothing is sent); an answer without a prompt is
 *         left alone; USER NOTIFICATIONS' row names the ask's quest, run and prompt
 *   QTP-5 the asking window queues into `promptTarget` and the agent is told where; without it, as before
 */

import test, { after, describe } from 'node:test';
import assert from 'node:assert/strict';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';

const SANDBOX = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'queue-target-picker-')));
const WS = path.join(SANDBOX, 'ws');
fs.mkdirSync(path.join(WS, '_ai', 'quests', 'q1'), { recursive: true });
after(() => fs.rmSync(SANDBOX, { recursive: true, force: true }));

import { installVscodeStub } from '../../tools/__tests__/_vscode-stub.js';
const vs = installVscodeStub({ workspaceFolders: [WS] });
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Json = any;
(vs.stub as Json).workspace.workspaceFile = { fsPath: path.join(WS, 'q1.code-workspace'), scheme: 'file' };

import { parseRunSessionChoice, pickRunAndSession, runSessionText, setNewSessionAskForTests, setQueueTargetPickForTests } from '../queueTargetPicker.js';
import { withPromptTarget } from '../qaPanel-handler.js';
import { rowPromptOrigin } from '../userNotifications-handler.js';
import { panelAnswer } from '../../tools/ask-user-tool.js';

after(() => { setQueueTargetPickForTests(undefined); setNewSessionAskForTests(undefined); });

/** The picks shown, and what each answers (by label; undefined: Escape). */
const shown: Array<{ title: string; items: Json[] }> = [];
function answerPicks(...labels: Array<string | undefined>): void {
    shown.length = 0;
    setQueueTargetPickForTests(async (items, title) => {
        shown.push({ title, items: items.map((i) => ({ ...i })) });
        const want = labels.shift();
        if (want === undefined) { return undefined; }
        const hit = items.find((i) => i.label === want || i.label.endsWith(want));
        assert.ok(hit, `no item ${want} in ${JSON.stringify(items.map((i) => i.label))}`);
        return hit!.value;
    });
}

describe('the run and session picker', () => {
    test('QTP-1: run, then session', async () => {
        answerPicks('default', 'Run default (default@default)');
        const c = await pickRunAndSession('q1', { title: 'Send prompt', preselect: { run: 'default' } });
        assert.deepEqual(c, { run: 'default' });
        assert.equal(shown[0].title, 'Send prompt — 1/2 run of q1');
        assert.deepEqual(shown[0].items.map((i: Json) => [i.label, !!i.active]), [['default', true]]);
        assert.equal(shown[1].title, 'Send prompt — 2/2 session in run default');
        const labels = shown[1].items.map((i: Json) => i.label);
        assert.ok(labels.includes('chat'), 'the free sessions of the run (this window: chat)');
        assert.ok(labels.some((l: string) => /Run default \(default@default\)/.test(l)));
        assert.ok(labels.some((l: string) => /New session…/.test(l)));
        assert.ok(shown[1].items.find((i: Json) => /Run default/.test(i.label)).active, 'Run default preselected');
        answerPicks('default', 'chat');
        assert.deepEqual(await pickRunAndSession('q1', { title: 'T', steps: ['2/3', '3/3'] }), { run: 'default', session: 'chat' });
        assert.equal(shown[0].title, 'T — 2/3 run of q1');
        // A session preselected in its run.
        answerPicks('default', 'chat');
        await pickRunAndSession('q1', { title: 'T', preselect: { run: 'default', session: 'chat' } });
        assert.ok(shown[1].items.find((i: Json) => i.label === 'chat').active);
    });

    test('QTP-2: a new session, and Escape', async () => {
        setNewSessionAskForTests(async () => 'helper');
        answerPicks('default', 'New session…');
        assert.deepEqual(await pickRunAndSession('q1', { title: 'T' }), { run: 'default', session: 'helper', newSession: true });
        setNewSessionAskForTests(async () => undefined);
        answerPicks('default', 'New session…');
        assert.equal(await pickRunAndSession('q1', { title: 'T' }), undefined, 'no name: nothing');
        answerPicks(undefined);
        assert.equal(await pickRunAndSession('q1', { title: 'T' }), undefined, 'Escape at the run');
        answerPicks('default', undefined);
        assert.equal(await pickRunAndSession('q1', { title: 'T' }), undefined, 'Escape at the session');
        setNewSessionAskForTests(undefined);
    });

    test('QTP-3: as a message carries it', () => {
        assert.deepEqual(parseRunSessionChoice({ run: 'r2', session: 'x@r2', newSession: true, other: 1 }), { run: 'r2', session: 'x@r2', newSession: true });
        assert.equal(parseRunSessionChoice({ session: 'x' }), undefined);
        assert.equal(parseRunSessionChoice('r2'), undefined);
        assert.equal(runSessionText({ run: 'r2', session: 'x@r2', newSession: true }), 'run r2, session x@r2 (new)');
        assert.equal(runSessionText({ run: 'default' }), 'run default, its default session');
    });

    test('QTP-4: an ask\'s prompt button carries the pick', async () => {
        const origin = (index: number): Json => (index === 0 ? { quest: 'q9', run: 'r4', label: 'Do the follow-up' } : undefined);
        const asked: Json[] = [];
        const response: Json = { type: 'answers', requestId: 'a1', answers: [], text: '', promptIndex: 0 };
        assert.equal(await withPromptTarget(response, origin, async (quest, run, title) => { asked.push([quest, run, title]); return { run: 'r5', session: 's@r5' }; }), true);
        assert.deepEqual(asked, [['q9', 'r4', 'Answer and queue "Do the follow-up"']]);
        assert.deepEqual(response.promptTarget, { run: 'r5', session: 's@r5' });
        const cancelled: Json = { type: 'answers', promptIndex: 0 };
        assert.equal(await withPromptTarget(cancelled, origin, async () => undefined), false, 'cancelled: nothing is sent');
        assert.equal(cancelled.promptTarget, undefined);
        const plain: Json = { type: 'answers', text: 'yes' };
        assert.equal(await withPromptTarget(plain, origin, async () => assert.fail('not asked')), true);
        assert.deepEqual(plain, { type: 'answers', text: 'yes' });
        const row = { quest: 'q7', run: 'r1', ask: { id: 'a', kind: 'question' as const, title: 't', data: { prompts: [{ label: 'Next', text: 'go on' }] } } };
        assert.deepEqual(rowPromptOrigin(row)(0), { quest: 'q7', run: 'r1', label: 'Next' });
        assert.deepEqual(rowPromptOrigin({ quest: '', run: '' })(3), { quest: 'q1', run: 'default', label: 'the prompt' });
    });

    test('QTP-5: the asking window queues where picked', async () => {
        const pending: Json = { requestId: 'a1', run: 'r1', questions: ['Go?'], prompts: [{ label: 'Next', text: 'go on' }] };
        const calls: Json[] = [];
        const deps: Json = { queuePrompt: async (_p: Json, prompt: Json, target: Json) => { calls.push([prompt.label, target]); return target ? { ok: true, where: `run ${target.run}, session ${target.session}` } : { ok: true }; } };
        const answer = await panelAnswer(deps, pending, { type: 'submit', text: 'yes', promptIndex: 0, promptTarget: { run: 'r5', session: 's@r5' } });
        assert.deepEqual(calls[0], ['Next', { run: 'r5', session: 's@r5' }]);
        assert.match(String(answer), /queued your prompt "Next": it runs after this turn, in run r5, session s@r5\./);
        const before = await panelAnswer(deps, pending, { type: 'submit', text: 'yes', promptIndex: 0 });
        assert.equal(calls[1][1], undefined, 'without a pick: as before');
        assert.match(String(before), /in this run and session\./);
    });
});
