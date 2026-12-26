/**
 * The quest → run → session picker every send-prompt button shares (needattn2, sendwhere1;
 * handlers/queueTargetPicker.ts), and how an ask's prompt button carries the pick to the asking window
 * (handlers/qaPanel-handler.ts withPromptTarget, handlers/userNotifications-handler.ts rowPromptOrigin,
 * tools/ask-user-tool.ts panelAnswer, handlers/askUser-handler.ts liveQueuePrompt).
 *
 *   QTP-1 the picks: the quest's runs (`default` first) with the preselected run active, then the run's free sessions,
 *         Run default (preselected) and New session…; the titles name the steps; the answer is the run and session
 *   QTP-2 New session… asks a name and answers `<name>@<run>` (a run other than default) as new; Escape at any step
 *         answers nothing
 *   QTP-3 a choice as messages carry it, and its text
 *   QTP-4 an ask's answer with a prompt button: where it goes is asked (the ask's quest and run, the prompt's label in
 *         the title) and added as `promptTarget` with its quest (the ask's, or the one picked); cancelled: false
 *         (nothing is sent); an answer without a prompt is left alone; USER NOTIFICATIONS' row names the ask's quest,
 *         run and prompt
 *   QTP-5 the asking window queues into `promptTarget` and the agent is told where; without it, as before; a target
 *         in another quest goes there (liveQueuePrompt)
 *   QTP-6 pickPromptTarget (sendwhere1): 1/3 quest with Send to default first and preselected — Enter answers the
 *         default with no further step —; the default quest: its run and session preselected in 2/3 and 3/3; another
 *         quest: its runs, Run default preselected; Escape at any step answers nothing
 *   QTP-7 the defaults per button kind: the Q&A editor's Send prompt / Give me more details / suggested prompt (the
 *         answer's quest and run), the Needs-attention sendPrompt action (its quest and run), an ask's prompt button
 *         in the Q&A editor and USER NOTIFICATIONS and in the queue editor's ask panel (the ask's quest, run and the
 *         asking item's session; the queue editor's handler asks before it answers)
 *   QTP-8 another quest's target goes to its inbox (no window open: the item waits there), with its run and session;
 *         cancel queues nothing
 *   QTP-9 the queue place (qaactions1): with `askPosition` a fourth step (the preset place preselected, end by default);
 *         Send to default takes the preset place; Escape there answers nothing; another quest's inbox item carries it
 */

import test, { after, describe } from 'node:test';
import assert from 'node:assert/strict';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';

const SANDBOX = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'queue-target-picker-')));
const WS = path.join(SANDBOX, 'ws');
for (const q of ['q1', 'q2', 'q3']) { fs.mkdirSync(path.join(WS, '_ai', 'quests', q), { recursive: true }); }
after(() => fs.rmSync(SANDBOX, { recursive: true, force: true }));

import { installVscodeStub } from '../../tools/__tests__/_vscode-stub.js';
const vs = installVscodeStub({ workspaceFolders: [WS] });
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Json = any;
(vs.stub as Json).workspace.workspaceFile = { fsPath: path.join(WS, 'q1.code-workspace'), scheme: 'file' };

import { parseRunSessionChoice, pickPromptTarget, pickRunAndSession, queuePromptInQuest, runSessionText, setNewSessionAskForTests, setPromptQueuerForTests, setQueueTargetPickForTests } from '../queueTargetPicker.js';
import { liveAnswerPromptTarget, withAskPromptTarget, withPromptTarget } from '../qaPanel-handler.js';
import { liveEntryActionPorts } from '../entryActionRunner.js';
import { liveQueuePrompt } from '../askUser-handler.js';
import { userInteractions } from '../../services/userInteractions.js';
import { registerToolPorts } from '../../tools/toolPorts.js';
import { rowPromptOrigin } from '../userNotifications-handler.js';
import { panelAnswer } from '../../tools/ask-user-tool.js';

after(() => { setQueueTargetPickForTests(undefined); setNewSessionAskForTests(undefined); setPromptQueuerForTests(undefined); });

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
        assert.deepEqual(parseRunSessionChoice({ quest: 'q2', run: 'r2' }), { quest: 'q2', run: 'r2' });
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
        assert.deepEqual(response.promptTarget, { quest: 'q9', run: 'r5', session: 's@r5' }, 'the ask\'s quest when none was picked');
        const elsewhere: Json = { type: 'answers', promptIndex: 0 };
        assert.equal(await withPromptTarget(elsewhere, origin, async () => ({ quest: 'q2', run: 'r1' })), true);
        assert.deepEqual(elsewhere.promptTarget, { quest: 'q2', run: 'r1' }, 'the quest picked');
        const cancelled: Json = { type: 'answers', promptIndex: 0 };
        assert.equal(await withPromptTarget(cancelled, origin, async () => undefined), false, 'cancelled: nothing is sent');
        assert.equal(cancelled.promptTarget, undefined);
        const plain: Json = { type: 'answers', text: 'yes' };
        assert.equal(await withPromptTarget(plain, origin, async () => assert.fail('not asked')), true);
        assert.deepEqual(plain, { type: 'answers', text: 'yes' });
        const row = { quest: 'q7', run: 'r1', ask: { id: 'a', kind: 'question' as const, title: 't', data: { prompts: [{ label: 'Next', text: 'go on' }] } } };
        assert.deepEqual(rowPromptOrigin(row)(0), { quest: 'q7', run: 'r1', label: 'Next' });
        assert.deepEqual(rowPromptOrigin({ quest: '', run: '' })(3), { quest: 'q1', run: 'default', label: 'the prompt' });
        const withSession = { quest: 'q7', run: 'r1', ask: { id: 'a', kind: 'question' as const, title: 't', data: { prompts: [{ label: 'Next', text: 'go on' }], session: 'w@r1' } } };
        assert.deepEqual(rowPromptOrigin(withSession)(0), { quest: 'q7', run: 'r1', session: 'w@r1', label: 'Next' }, 'the asking item\'s session (sendwhere1)');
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

    test('QTP-6: quest, run and session (sendwhere1)', async () => {
        // Enter at the quest step: the default, nothing more asked.
        answerPicks('Send to default: q1 / r4 / run default');
        assert.deepEqual(await pickPromptTarget({ quest: 'q1', run: 'r4' }, 'Send prompt'), { quest: 'q1', run: 'r4' });
        assert.equal(shown.length, 1, 'no run or session step');
        assert.equal(shown[0].title, 'Send prompt — 1/3 quest');
        assert.equal(shown[0].items.find((i: Json) => i.active).label, '$(check) Send to default: q1 / r4 / run default', 'Send to default preselected');
        const quests = shown[0].items.filter((i: Json) => !i.separator).slice(1).map((i: Json) => i.label);
        assert.deepEqual(quests, ['q1', 'q2', 'q3'], 'the default quest first, then every other quest');
        // A default with a session: Enter takes it too.
        answerPicks('Send to default: q1 / default / chat');
        assert.deepEqual(await pickPromptTarget({ quest: 'q1', session: 'chat' }, 'T'), { quest: 'q1', run: 'default', session: 'chat' });
        // The default quest picked: its run and session preselected.
        answerPicks('q1', 'default', 'chat');
        assert.deepEqual(await pickPromptTarget({ quest: 'q1', run: 'default', session: 'chat' }, 'T'), { quest: 'q1', run: 'default', session: 'chat' });
        assert.equal(shown[1].title, 'T — 2/3 run of q1');
        assert.equal(shown[1].items.find((i: Json) => i.active).label, 'default');
        assert.equal(shown[2].title, 'T — 3/3 session in run default');
        assert.equal(shown[2].items.find((i: Json) => i.active).label, 'chat', 'the default\'s session preselected');
        // Another quest: its runs, the run's default session preselected.
        answerPicks('q2', 'default', 'Run default (default@default)');
        assert.deepEqual(await pickPromptTarget({ quest: 'q1', run: 'r4' }, 'T'), { quest: 'q2', run: 'default' });
        assert.equal(shown[1].title, 'T — 2/3 run of q2');
        assert.match(shown[2].items.find((i: Json) => i.active).label, /Run default/);
        // A new session in another quest.
        setNewSessionAskForTests(async () => 'side');
        answerPicks('q3', 'default', 'New session…');
        assert.deepEqual(await pickPromptTarget({ quest: 'q1' }, 'T'), { quest: 'q3', run: 'default', session: 'side', newSession: true });
        setNewSessionAskForTests(undefined);
        // Escape at each step.
        for (const steps of [[undefined], ['q2', undefined], ['q2', 'default', undefined]]) {
            answerPicks(...steps);
            assert.equal(await pickPromptTarget({ quest: 'q1' }, 'T'), undefined, `Escape after ${steps.length - 1} steps`);
        }
    });

    test('QTP-7: the defaults per button kind', async () => {
        const firstLabel = (): string => shown[0].items[0].label;
        // The Q&A editor's buttons (Send prompt, Give me more details, a suggested prompt): the answer's quest and run.
        answerPicks('Send to default: q2 / r6 / run default');
        assert.deepEqual(await liveAnswerPromptTarget.where('q2', 'r6', 'Send prompt'), { quest: 'q2', run: 'r6' });
        // Without a quest of its own: the window's.
        answerPicks('Send to default: q1 / default / run default');
        assert.deepEqual(await liveAnswerPromptTarget.where('', 'default', 'Give me more details'), { quest: 'q1', run: 'default' });
        // The Needs-attention sendPrompt action: its quest and run.
        answerPicks('Send to default: q3 / r1 / run default');
        assert.deepEqual(await liveEntryActionPorts(() => 'w1').where('q3', 'r1', 'Send prompt: Go'), { quest: 'q3', run: 'r1' });
        assert.equal(firstLabel(), '$(check) Send to default: q3 / r1 / run default');
        // An ask's prompt button (Q&A editor, USER NOTIFICATIONS: withPromptTarget; the queue editor: withAskPromptTarget).
        const close = userInteractions.add({
            id: 'ask-qtp7', kind: 'question', run: 'r9', queueItemId: 'item-1', createdAt: Date.now(), title: 'Go on?',
            data: { requestId: 'ask-qtp7', questions: ['Go on?'], prompts: [{ label: 'Then review', text: 'Review it.' }], session: 'rev@r9' },
            respond: () => undefined,
        } as never);
        try {
            answerPicks('Send to default: q1 / r9 / rev@r9');
            const response: Json = { type: 'answers', requestId: 'ask-qtp7', answers: [], text: 'yes', promptIndex: 0 };
            assert.equal(await withAskPromptTarget(response, 'ask-qtp7'), true);
            assert.equal(shown[0].title, 'Answer and queue "Then review" — 1/3 quest');
            assert.deepEqual(response.promptTarget, { quest: 'q1', run: 'r9', session: 'rev@r9' }, 'the ask\'s quest, run and session (the asking item\'s)');
            answerPicks(undefined);
            const cancelled: Json = { type: 'answers', requestId: 'ask-qtp7', answers: [], text: 'yes', promptIndex: 0 };
            assert.equal(await withAskPromptTarget(cancelled, 'ask-qtp7'), false, 'cancelled: the ask is not answered');
            assert.equal(cancelled.promptTarget, undefined);
        } finally {
            close();
        }
        // The queue editor's ask panel asks before it answers, and a cancel answers nothing.
        const editor = fs.readFileSync(path.join(__dirname, '..', '..', '..', 'src', 'handlers', 'queueEditor-handler.ts'), 'utf8');
        assert.match(editor, /case 'answerItemAsk': \{[\s\S]{0,700}if \(typeof response\.promptIndex === 'number' && !\(await withAskPromptTarget\(response, String\(msg\.askId \?\? ''\)\)\)\) \{ return true; \}\s+const r = answerItemAsk\(/);
    });

    test('QTP-8: another quest\'s inbox; another run and session; cancel queues nothing', async () => {
        // The live delivery: q2 has no window open — its inbox holds the item until one opens.
        registerToolPorts({ windowStates: () => [] });
        const r = await queuePromptInQuest('q2', { run: 'default', session: 'side', newSession: true }, 'Look at the build.');
        assert.equal(r.ok, true, JSON.stringify(r));
        assert.match(r.ok ? r.where : '', /^the inbox of quest q2, run default, session side \(new\) — queued in the inbox of q2; it runs when a window of q2 is opened — no window is open now$/);
        const inbox: string[] = [];
        const walk = (dir: string): void => { for (const e of fs.readdirSync(dir, { withFileTypes: true })) { const f = path.join(dir, e.name); if (e.isDirectory()) { walk(f); } else if (/inbox/.test(e.name)) { inbox.push(f); } } };
        walk(WS);
        assert.equal(inbox.length, 1, 'one inbox file');
        const body = fs.readFileSync(inbox[0], 'utf8');
        assert.match(body, /Look at the build\./);
        assert.match(body, /side/, 'its new session named');
        // The buttons queue where picked: the quest, run and session of the pick; Escape: nothing.
        const queued: Json[] = [];
        setPromptQueuerForTests(async (quest, choice, text) => { queued.push([quest, choice, text]); return { ok: true, where: `${quest}/${choice.run}` }; });
        try {
            const pending: Json = { requestId: 'a1', run: 'r1', questions: ['Go?'], prompts: [{ label: 'Next', text: 'go on' }] };
            assert.deepEqual(await liveQueuePrompt(pending, pending.prompts[0], { quest: 'q3', run: 'r2', session: 'rev@r2' }), { ok: true, where: 'q3/r2' });
            assert.deepEqual(queued[0], ['q3', { quest: 'q3', run: 'r2', session: 'rev@r2' }, 'go on'], 'an ask\'s prompt in the quest, run and session picked');
            const t = liveEntryActionPorts(() => 'w1');
            answerPicks('q2', 'default', 'Run default (default@default)');
            const choice = await t.where('q1', 'r4', 'Send prompt: Go');
            assert.deepEqual(choice, { quest: 'q2', run: 'default' });
            await t.queuePrompt(choice!.quest!, choice!, 'go');
            assert.deepEqual(queued[1], ['q2', { quest: 'q2', run: 'default' }, 'go'], 'a Needs-attention prompt in the quest picked');
            answerPicks(undefined);
            assert.equal(await t.where('q1', 'r4', 'Send prompt: Go'), undefined);
            assert.equal(queued.length, 2, 'cancel queues nothing');
        } finally {
            setPromptQueuerForTests(undefined);
        }
    });

    test('QTP-9: the queue place (qaactions1): a fourth step; Send to default takes the preset place; it goes with the item', async () => {
        answerPicks('Send to default: q1 / quest-master / run default');
        assert.deepEqual(await pickPromptTarget({ quest: 'q1', run: 'quest-master' }, 'T', { askPosition: true, position: 'top' }), { quest: 'q1', run: 'quest-master', position: 'top' });
        assert.equal(shown.length, 1, 'Enter: nothing more asked');
        assert.equal(shown[0].title, 'T — 1/4 quest');
        answerPicks('q2', 'default', 'Run default (default@default)', 'Next');
        assert.deepEqual(await pickPromptTarget({ quest: 'q1' }, 'T', { askPosition: true }), { quest: 'q2', run: 'default', position: 'next' });
        assert.deepEqual([shown[1].title, shown[2].title, shown[3].title], ['T — 2/4 run of q2', 'T — 3/4 session in run default', 'T — 4/4 place in run default']);
        assert.match(shown[3].items.find((i: Json) => i.active).label, /End of the queue/, 'the end preselected');
        answerPicks('q2', 'default', 'Run default (default@default)', 'End of the queue');
        assert.deepEqual(await pickPromptTarget({ quest: 'q1' }, 'T', { askPosition: true, position: 'next' }), { quest: 'q2', run: 'default' }, 'the end: no position');
        assert.match(shown[3].items.find((i: Json) => i.active).label, /Next/, 'the preset place preselected');
        answerPicks('q2', 'default', 'Run default (default@default)', undefined);
        assert.equal(await pickPromptTarget({ quest: 'q1' }, 'T', { askPosition: true }), undefined, 'Escape at the place step');
        assert.deepEqual(parseRunSessionChoice({ run: 'r', position: 'top' }), { run: 'r', position: 'top' });
        assert.equal(runSessionText({ run: 'r', position: 'next' }), 'run r, its default session, next to send');
        // Another quest's inbox gets the place.
        registerToolPorts({ windowStates: () => [] });
        const r = await queuePromptInQuest('q3', { run: 'default', position: 'top' }, 'Top it.');
        assert.equal(r.ok, true, JSON.stringify(r));
        const inbox: string[] = [];
        const walk = (dir: string): void => { for (const e of fs.readdirSync(dir, { withFileTypes: true })) { const f = path.join(dir, e.name); if (e.isDirectory()) { walk(f); } else if (/inbox/.test(e.name)) { inbox.push(f); } } };
        walk(WS);
        const body = inbox.map((f) => fs.readFileSync(f, 'utf8')).find((b) => /Top it\./.test(b)) ?? '';
        assert.match(body, /position: top/);
    });
});

