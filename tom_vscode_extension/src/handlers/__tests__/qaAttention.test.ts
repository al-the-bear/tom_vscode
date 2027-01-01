/**
 * The Q&A editor's Needs attention tab (needattn1; handlers/qaAttention.ts wired in handlers/qaPanel-handler.ts), driven
 * through the vscode stub in a sandbox of its own (HOME there, so the store is `<sandbox>/home/.tom/attention`).
 *
 *   QAT-1 the tab: the open `notify` items of every source (a script's file, an agent's post), newest first, whatever
 *         the quest filter; each with its source, rendered text, action details and mode; the tab counts its new items, showing
 *         it marks them read (the store's own marker), a newer item is new again; the page title names them from
 *         another tab; USER NOTIFICATIONS' bar counts them (qaNewCounts)
 *   QAT-2 the actions: `answer` records only; `run` opens a terminal with the command in its folder; `copy` copies;
 *         `queueTodo` queues the todo `<quest>/<id>` where the user picks (attnqueue1): the item's source run preselected
 *         when the item comes from the todo's quest, another run picked goes there, cancelled nothing is queued or
 *         recorded and the item stays open; `sendPrompt` asks the run and session (needattn2) — the action's
 *         run, by default the item's source, preselected — and queues where picked; cancelled, nothing is queued or
 *         recorded and the item stays open; each click is recorded in `answers/<id>.json` with who clicked; a `notify` item is closed
 *         by its click, a `wait` item stays open (answered: it leaves the Questions tab) until its waiter closes it; a
 *         queue that refuses is a warning and records nothing
 *   QAT-3 Dismiss records `dismiss` and closes the item; a closed item's action is refused
 *   QAT-4 a new item written by a script while the window runs: one `attention` event in the notification log (a
 *         second window's notice adds none), and USER NOTIFICATIONS lists it
 *   QAT-5 a queue item waiting on a tomAi_needsAttention item: its indicator opens the Questions tab, where the waiting
 *         item is a question (needattn4)
 *   QAT-6 (needattn4) a `mode: wait` item is a question: listed open in the Questions tab (its quest's, or in every
 *         filter when it names none or a quest this workspace does not have), never in the Needs attention tab; its
 *         detail is its card — the source, the
 *         text, the actions — answered here; an action or Dismiss records the answer and the question leaves the tab;
 *         the window state puts the run it names into "waiting for user" and is rewritten when an item changes
 *   QAT-7 (qmtextarea1) Send to quest master on an item asks the user's instruction in the page's text area first: it
 *         stands above the prompt; empty sends the item alone; cancelled sends nothing; the item stays open
 */

import { describe, test, after } from 'node:test';
import assert from 'node:assert/strict';
import * as fs from 'fs';
import * as path from 'path';

const EXT = path.resolve(__dirname, '..', '..', '..');
const SANDBOX = fs.realpathSync(fs.mkdtempSync(path.join(EXT, '..', '..', '..', 'ztmp', 'vscode_extension_261215_needattn1_qa-')));
const WS = path.join(SANDBOX, 'ws');
const GS = path.join(SANDBOX, 'global-storage');
const QUEST = 'q1';
fs.mkdirSync(path.join(SANDBOX, '.tom'), { recursive: true });
fs.writeFileSync(path.join(SANDBOX, '.tom', 'tom_root.yaml'), 'root: true\n');
fs.mkdirSync(path.join(WS, '_ai', 'quests', QUEST), { recursive: true });
fs.mkdirSync(path.join(WS, '.tom'), { recursive: true });
fs.mkdirSync(GS, { recursive: true });
process.env.HOME = path.join(SANDBOX, 'home');
process.env.USERPROFILE = process.env.HOME;
fs.mkdirSync(process.env.HOME, { recursive: true });

import { installVscodeStub } from '../../tools/__tests__/_vscode-stub.js';

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Json = any;
const infos: string[] = [];
const warnings: string[] = [];
const vs = installVscodeStub({
    workspaceFolders: [WS],
    methodOverrides: {
        showInformationMessage: async (m: unknown) => { infos.push(String(m)); return undefined; },
        showWarningMessage: async (m: unknown) => { warnings.push(String(m)); return undefined; },
    },
});
const stub = vs.stub as Json;
stub.workspace.workspaceFile = { fsPath: path.join(WS, `${QUEST}.code-workspace`), scheme: 'file' };

import { setExtensionPath } from '../handler_shared.js';
import { configureAnswersStore } from '../../services/userAnswersStore.js';
import { configureNotificationLog, readNotificationEvents } from '../../services/notificationLog.js';
import { initQaPanel, showAnswers } from '../qaPanel-handler.js';
import { setAttentionActionTarget, type AttentionActionTarget } from '../qaAttention.js';
import * as store from '../../services/attentionStore.js';
import { noticeNewAttentionItems } from '../../services/attentionNotices.js';
import { qaNewCounts } from '../../services/qaPageData.js';
import { userNotificationRows } from '../../utils/userNotifications.js';
import { showInteractionOfItem } from '../userInteractionPanel.js';
import { runAsQueueItem, whileWaitingForUser } from '../../services/userWaits.js';
import { registerLiveHostPorts } from '../hostPortsLive.js';
registerLiveHostPorts();

setExtensionPath(EXT);
configureAnswersStore(GS, () => path.join(WS, '_ai'));
const LOG = path.join(GS, 'notifications.jsonl');
configureNotificationLog(LOG, { windowId: 'w-test', quest: () => QUEST, run: () => 'default', who: () => ({ kind: 'agent' }) } as never);
const context = { subscriptions: [] as Array<{ dispose(): void }>, extensionPath: EXT, globalStorageUri: { fsPath: GS } };
initQaPanel(context as never);
after(() => {
    setAttentionActionTarget(undefined);
    for (const s of context.subscriptions) { s.dispose(); }
    configureAnswersStore(undefined, undefined);
    configureNotificationLog(undefined, undefined);
    fs.rmSync(SANDBOX, { recursive: true, force: true });
});

const tick = (ms = 30): Promise<void> => new Promise((r) => setTimeout(r, ms));
const panels = (): Json[] => stub.window.__webviewPanels as Json[];
const page = (): Json => panels()[panels().length - 1];
const lastState = (): Json => [...page().webview.__posted].reverse().find((m: Json) => m.type === 'state');
const send = async (m: Json): Promise<void> => { page().webview.__receive(m); await tick(); };

/** The test's target: what each action did. */
const did: Json[] = [];
let refuseQueue = false;
/** needattn2: what the run/session pick was asked, and what it answers (undefined: the preselected run). */
const asked: Json[] = [];
let pickAnswer: { run: string; session?: string } | null | undefined;
/** attnqueue1: the queue todo flow cancelled, or the run it picked (undefined: the default preselected). */
let todoAnswer: 'cancel' | undefined;
let todoRun: string | undefined;
const target: AttentionActionTarget = {
    runInTerminal: (a) => { did.push(['run', a.command, a.cwd]); },
    copy: async (t) => { did.push(['copy', t]); },
    where: async (quest, run, title) => { asked.push([quest, run, title]); return pickAnswer === null ? undefined : pickAnswer ?? { run }; },
    queuePrompt: async (quest, choice, text) => { did.push(['prompt', quest, choice.run, text, ...(choice.session ? [choice.session] : [])]); return refuseQueue ? { ok: false, error: 'no window' } : { ok: true, where: `run ${choice.run}` }; },
    queueTodo: async (quest, id, run) => {
        did.push(['todo', quest, id, ...(run ? [run] : [])]);
        return todoAnswer === 'cancel' ? { cancelled: true } : { ok: true, where: `quest ${quest}, run ${todoRun ?? run ?? 'default'}` };
    },
    who: () => ({ window: 'w-test', host: 'mbp' }),
    windowQuest: () => QUEST,
};
setAttentionActionTarget(target);

/** A file as a script writes it, with no VS Code involved. */
function scriptItem(id: string, created: string, extra: Record<string, unknown> = {}): void {
    fs.mkdirSync(store.attentionItemsDir(), { recursive: true });
    fs.writeFileSync(path.join(store.attentionItemsDir(), `${id}.json`), JSON.stringify({
        version: 1, id, created, source: { host: 'bigbeast', quest: 'q9', run: 'ci', script: 'tom_ci', cwd: '/work' }, title: `Item ${id}`,
        text: 'The **lock** is stale.', mode: 'notify', actions: [], ...extra,
    }));
}
const row = (id: string): Json => (lastState().attention as Json[]).find((r) => r.id === id);

describe('the Needs attention tab', () => {
    test('QAT-1: the tab, its counter, the read marker', async () => {
        assert.equal(store.attentionRoot(), path.join(SANDBOX, 'home', '.tom', 'attention'));
        scriptItem('s1', '2026-12-15T09:00:00Z', { actions: [{ id: 'retry', label: 'Retry', kind: 'answer' }, { id: 'clear', label: 'Clear', kind: 'run', command: 'rm lock', cwd: '/work' }] });
        const posted = store.postAttentionItem({ title: 'From an agent', source: { host: 'mbp', quest: QUEST, run: 'r1', script: 'tomAi_needsAttention' } }, new Date('2026-12-15T10:00:00Z'));
        assert.ok(posted.ok);
        showAnswers({ tab: 'questions' });
        await send({ type: 'ready' });
        const s = lastState();
        assert.equal(s.counts.attention, 2, 'two new items');
        assert.equal(page().title, 'Q&A (2)', 'the tab counts the new items in short');
        assert.deepEqual(qaNewCounts([QUEST]).attention, 2, 'USER NOTIFICATIONS\' bar counts them');
        assert.deepEqual(s.attention.map((r: Json) => r.title), ['From an agent', 'Item s1'], 'newest first, any quest');
        const r = row('s1');
        assert.deepEqual([r.mode, r.source.host, r.source.script, r.source.quest, r.isNew], ['notify', 'bigbeast', 'tom_ci', 'q9', true]);
        assert.match(r.textHtml, /<strong>lock<\/strong>/);
        assert.deepEqual(r.actions.map((a: Json) => [a.id, a.kind]), [['retry', 'answer'], ['clear', 'run'], ['builtin-createTodo', 'suggestTodo'], ['builtin-questMaster', 'sendToQuestMaster']], 'the item\'s actions, then the editor\'s own (qaactions1; Create todo, rmcfollow8)');
        assert.match(r.actions[1].detail, /Runs in a terminal of this window in \/work: rm lock/);
        await send({ type: 'tab', tab: 'attention' });
        assert.equal(lastState().tab, 'attention');
        await send({ type: 'ready' });
        assert.equal(lastState().counts.attention, 0, 'shown: read');
        assert.equal(store.readAttentionSeen(), '2026-12-15T10:00:00.000Z');
        scriptItem('s2', '2026-12-15T11:00:00Z');
        await send({ type: 'tab', tab: 'questions' });
        assert.equal(lastState().counts.attention, 1, 'a newer item is new');
        assert.equal(page().title, 'Q&A (1)');
        await send({ type: 'search', query: 'agent' });
        assert.deepEqual(lastState().attention.map((x: Json) => x.title), ['From an agent'], 'the search narrows it');
        await send({ type: 'search', query: '' });
    });

    test('QAT-2: the actions', async () => {
        const p = (id: string, mode: 'notify' | 'wait', actions: unknown[], source: Record<string, unknown> = { host: 'mbp', quest: 'q2', run: 'r2' }): string => {
            const r = store.postAttentionItem({ id, title: id, mode, actions, source: source as never });
            assert.ok(r.ok, JSON.stringify(r));
            return id;
        };
        p('a-answer', 'wait', [{ id: 'go', label: 'Go on', kind: 'answer' }]);
        p('a-run', 'notify', [{ id: 'x', label: 'Run', kind: 'run', command: 'make clean', cwd: '/w' }]);
        p('a-copy', 'notify', [{ id: 'x', label: 'Copy', kind: 'copy', command: 'sudo reboot' }]);
        p('a-todo', 'notify', [{ id: 'x', label: 'Queue', kind: 'queueTodo', todo: 'q3/t1' }]);
        p('a-prompt', 'notify', [{ id: 'x', label: 'Ask', kind: 'sendPrompt', prompt: 'look at the lock' }]);
        p('a-prompt2', 'notify', [{ id: 'x', label: 'Ask', kind: 'sendPrompt', prompt: 'p2', quest: 'q4', run: 'r4' }], { host: 'mbp' });
        await send({ type: 'tab', tab: 'attention' });
        for (const id of ['a-answer', 'a-run', 'a-copy', 'a-todo', 'a-prompt', 'a-prompt2']) {
            await send({ type: 'attentionAction', id, action: id === 'a-answer' ? 'go' : 'x' });
        }
        assert.deepEqual(did, [
            ['run', 'make clean', '/w'], ['copy', 'sudo reboot'], ['todo', 'q3', 't1'], ['prompt', 'q2', 'r2', 'look at the lock'], ['prompt', 'q4', 'r4', 'p2'],
        ]);
        assert.deepEqual(asked, [['q2', 'r2', 'Send prompt: Ask'], ['q4', 'r4', 'Send prompt: Ask']], 'each sendPrompt asks first, its run preselected');
        for (const id of ['a-answer', 'a-run', 'a-copy', 'a-todo', 'a-prompt', 'a-prompt2']) {
            const a = store.readAttentionAnswer(id)!;
            assert.deepEqual([a.action, a.by], [id === 'a-answer' ? 'go' : 'x', { window: 'w-test', host: 'mbp' }], id);
        }
        assert.equal(store.readAttentionEntry('a-run')?.closed, true, 'a notify item is closed by its click');
        assert.equal(store.readAttentionEntry('a-answer')?.closed, false, 'a wait item stays until its waiter closes it');
        assert.equal(row('a-answer'), undefined, 'a wait item is never in the Needs attention tab');
        assert.equal(store.readAttentionAnswer('a-answer')?.action, 'go');
        assert.equal(row('a-run'), undefined);
        assert.ok(infos.some((m) => /Copied: sudo reboot/.test(m)));
        // A queue that refuses: a warning, nothing recorded, the item stays open.
        refuseQueue = true;
        p('a-refused', 'notify', [{ id: 'x', label: 'Ask', kind: 'sendPrompt', prompt: 'p' }]);
        await send({ type: 'attentionAction', id: 'a-refused', action: 'x' });
        assert.ok(warnings.some((m) => /The prompt was not queued: no window/.test(m)));
        assert.equal(store.readAttentionAnswer('a-refused'), undefined);
        assert.equal(store.readAttentionEntry('a-refused')?.closed, false);
        refuseQueue = false;
        // The pick: another run and session is where it goes; cancelled, nothing at all.
        pickAnswer = { run: 'r8', session: 'side@r8' };
        p('a-picked', 'notify', [{ id: 'x', label: 'Ask', kind: 'sendPrompt', prompt: 'p3' }]);
        await send({ type: 'attentionAction', id: 'a-picked', action: 'x' });
        assert.deepEqual(did[did.length - 1], ['prompt', 'q2', 'r8', 'p3', 'side@r8']);
        pickAnswer = null;
        const warned = warnings.length;
        p('a-cancel', 'notify', [{ id: 'x', label: 'Ask', kind: 'sendPrompt', prompt: 'p4' }]);
        await send({ type: 'attentionAction', id: 'a-cancel', action: 'x' });
        assert.equal(did[did.length - 1][3], 'p3', 'nothing queued');
        assert.equal(store.readAttentionAnswer('a-cancel'), undefined, 'nothing recorded');
        assert.equal(store.readAttentionEntry('a-cancel')?.closed, false, 'still open');
        assert.equal(warnings.length, warned, 'a cancelled pick is no warning');
        pickAnswer = undefined;
        store.closeAttentionItem('a-cancel');
        // queueTodo asks where (attnqueue1): the item's source run preselected when the item comes from the todo's quest.
        p('a-todo-r3', 'notify', [{ id: 'x', label: 'Queue', kind: 'queueTodo', todo: 'q3/t2' }], { host: 'mbp', quest: 'q3', run: 'r3' });
        await send({ type: 'attentionAction', id: 'a-todo-r3', action: 'x' });
        assert.deepEqual(did[did.length - 1], ['todo', 'q3', 't2', 'r3'], 'the default run passed to the flow');
        assert.ok(infos.some((m) => /Todo q3\/t2 queued: quest q3, run r3\./.test(m)));
        // Another run picked: where it went is the answer.
        todoRun = 'r5';
        p('a-todo-r5', 'notify', [{ id: 'x', label: 'Queue', kind: 'queueTodo', todo: 'q3/t3' }], { host: 'mbp', quest: 'q3', run: 'r3' });
        await send({ type: 'attentionAction', id: 'a-todo-r5', action: 'x' });
        assert.ok(infos.some((m) => /Todo q3\/t3 queued: quest q3, run r5\./.test(m)));
        assert.equal(store.readAttentionEntry('a-todo-r5')?.closed, true);
        todoRun = undefined;
        // Cancelled: nothing recorded, the item stays open, no warning.
        todoAnswer = 'cancel';
        const warnedTodo = warnings.length;
        p('a-todo-cancel', 'notify', [{ id: 'x', label: 'Queue', kind: 'queueTodo', todo: 'q3/t4' }]);
        await send({ type: 'attentionAction', id: 'a-todo-cancel', action: 'x' });
        assert.equal(store.readAttentionAnswer('a-todo-cancel'), undefined, 'nothing recorded');
        assert.equal(store.readAttentionEntry('a-todo-cancel')?.closed, false, 'still open');
        assert.equal(warnings.length, warnedTodo, 'a cancelled pick is no warning');
        todoAnswer = undefined;
        store.closeAttentionItem('a-todo-cancel');
    });

    test('QAT-7: Send to quest master asks the instruction in the text area', async () => {
        const requests: Json[] = [];
        let answer: string | undefined = 'File a todo for it\nand queue it next';
        target.askInstruction = async (req) => { requests.push(req); return answer; };
        try {
            scriptItem('a-master', '2026-12-15T11:00:00Z', { title: 'The lock is stale again', source: { host: 'bigbeast', quest: QUEST, run: 'ci', script: 'tom_ci', cwd: '/work' } });
            const before = did.length;
            await send({ type: 'attentionAction', id: 'a-master', action: 'builtin-questMaster' });
            assert.deepEqual([requests[0].multiline, requests[0].value], [true, ''], 'a text area, empty at first');
            assert.match(requests[0].title, /^Send to the quest master of q1: your instruction$/);
            const sent = did[did.length - 1];
            assert.deepEqual([sent[0], sent[1], sent[2]], ['prompt', QUEST, 'quest-master']);
            assert.match(sent[3], /^\*\*The user's instruction:\*\*\n\nFile a todo for it\nand queue it next\n\n---\n\nThe user forwards a Needs-attention item/);
            assert.match(sent[3], /\*\*The lock is stale again\*\*/);
            answer = '';
            await send({ type: 'attentionAction', id: 'a-master', action: 'builtin-questMaster' });
            assert.match(did[did.length - 1][3], /^The user forwards a Needs-attention item/, 'empty: the item alone');
            answer = undefined;
            const count = did.length;
            await send({ type: 'attentionAction', id: 'a-master', action: 'builtin-questMaster' });
            assert.equal(did.length, count, 'cancelled: nothing sent');
            assert.equal(did.length - before, 2);
            assert.notEqual(store.readAttentionEntry('a-master')?.closed, true, 'the item stays open');
        } finally {
            delete target.askInstruction;
        }
    });

    test('QAT-3: Dismiss', async () => {
        await send({ type: 'attentionDismiss', id: 'a-refused' });
        assert.equal(store.readAttentionAnswer('a-refused')?.action, 'dismiss');
        assert.equal(store.readAttentionEntry('a-refused')?.closed, true);
        assert.equal(row('a-refused'), undefined);
        await send({ type: 'attentionAction', id: 'a-refused', action: 'x' });
        assert.ok(warnings.some((m) => /no longer open/.test(m)));
    });

    test('QAT-4: a script\'s new item reaches USER NOTIFICATIONS once', async () => {
        const before = readNotificationEvents(LOG).filter((e) => e.type === 'attention').length;
        scriptItem('s-late', new Date().toISOString(), { title: 'The CI waits on a lock' });
        for (let i = 0; i < 50 && readNotificationEvents(LOG).filter((e) => e.type === 'attention').length === before; i++) { await tick(40); }
        const events = readNotificationEvents(LOG).filter((e) => e.type === 'attention');
        const mine = events.filter((e) => e.user?.key === 's-late');
        assert.equal(mine.length, 1, 'the watcher told it');
        assert.equal(mine[0].user?.title, 'Needs attention: The CI waits on a lock');
        assert.equal(noticeNewAttentionItems(() => assert.fail('a second window tells nothing')), 0);
        const rows = userNotificationRows(readNotificationEvents(LOG), new Set());
        assert.ok(rows.some((r) => r.type === 'attention' && r.key === 's-late'), 'USER NOTIFICATIONS lists it');
    });

    test('QAT-5: an item waiting on Needs attention opens the Questions tab', async () => {
        await send({ type: 'tab', tab: 'attention' });
        let release!: () => void;
        const waiting = runAsQueueItem('item-att', () => whileWaitingForUser('attention', () => new Promise<void>((r) => { release = r; })));
        await tick();
        assert.equal(showInteractionOfItem('item-att'), true);
        await tick();
        assert.equal(lastState().tab, 'questions');
        release();
        await waiting;
    });

    test('QAT-6: a waiting item is a question (needattn4)', async () => {
        const wait = (id: string, source: Record<string, unknown>): void => {
            const r = store.postAttentionItem({ id, title: `Waits ${id}`, text: 'The **CI** waits.', mode: 'wait', source: source as never, actions: [{ id: 'go', label: 'Go on', kind: 'answer' }, { id: 'cp', label: 'Copy it', kind: 'copy', command: 'sudo fix' }] });
            assert.ok(r.ok, JSON.stringify(r));
        };
        fs.mkdirSync(path.join(WS, '_ai', 'quests', 'q2'), { recursive: true });
        wait('w-mine', { host: 'mbp', quest: QUEST, run: 'default', script: 'tom_ci' });
        wait('w-none', { host: 'mbp', script: 'tom_attention' });
        wait('w-other', { host: 'mbp', quest: 'q2', run: 'ci', script: 'tom_ci' });
        wait('w-foreign', { host: 'mbp', quest: 'not-here', run: 'ci', script: 'tom_ci' });
        await send({ type: 'filter', filter: { scope: 'current', selected: [] } });
        await send({ type: 'tab', tab: 'questions' });
        const open = (): Json[] => (lastState().questions as Json[]).filter((q) => q.liveKind === 'attention');
        assert.deepEqual(open().map((q) => q.title).sort(), ['Waits w-foreign', 'Waits w-mine', 'Waits w-none'],
            'its quest\'s, the one naming none and the one naming a quest this workspace does not have; not another quest\'s');
        assert.ok(open().every((q) => q.open && !q.otherWindow), 'open, answered here');
        assert.equal((lastState().attention as Json[]).some((r) => r.id.startsWith('w-')), false, 'not in the Needs attention tab');
        await send({ type: 'filter', filter: { scope: 'all', selected: [] } });
        assert.ok(open().some((q) => q.title === 'Waits w-other'), 'every quest: the other one too');
        const key = open().find((q) => q.title === 'Waits w-mine').key;
        await send({ type: 'select', key });
        const d = lastState().selected;
        assert.equal(d.live.kind, 'attention');
        assert.equal(d.live.where, 'the Needs-attention store of this machine');
        assert.deepEqual([d.interaction.kind, d.interaction.id, d.interaction.run], ['attention', 'w-mine', 'default']);
        assert.deepEqual(d.interaction.data.actions.map((a: Json) => [a.id, a.kind]), [['go', 'answer'], ['cp', 'copy'], ['builtin-createTodo', 'suggestTodo'], ['builtin-questMaster', 'sendToQuestMaster']]);
        assert.match(d.interaction.data.textHtml, /<strong>CI<\/strong>/);
        assert.equal(d.interaction.data.source.script, 'tom_ci');
        await send({ type: 'attentionAction', id: 'w-mine', action: 'go' });
        assert.equal(store.readAttentionAnswer('w-mine')?.action, 'go', 'the answer the script reads');
        assert.equal(store.readAttentionEntry('w-mine')?.closed, false, 'its script closes it');
        assert.equal(open().some((q) => q.title === 'Waits w-mine'), false, 'answered: no longer a question');
        await send({ type: 'attentionDismiss', id: 'w-none' });
        assert.equal(store.readAttentionAnswer('w-none')?.action, 'dismiss');
        assert.equal(open().some((q) => q.title === 'Waits w-none'), false);
        store.closeAttentionItem('w-other');
        store.closeAttentionItem('w-foreign');
        await send({ type: 'ready' });
        assert.deepEqual(open(), [], 'closed: gone');
        // The run it names waits for the user (RUNS, tomAi_getQuestWindowStatus): the window state lists it among the run's asks.
        const wa = fs.readFileSync(path.join(EXT, 'src', 'handlers', 'windowActivity-handler.ts'), 'utf8');
        assert.match(wa, /attentionRunWaits\(listWaitingAttentionItems\(\), WsPaths\.getWorkspaceQuestId\(\), runs\.map\(\(r\) => r\.run\)\)/);
        assert.match(wa, /\[\.\.\.ownInteractions\(userInteractions\.list\(\)\), \.\.\.attentionWaits\]/);
        assert.match(wa, /watchAttentionFolders\(\(\) => soon\(\)\)/, 'rewritten when an item is posted, answered or closed');
        await send({ type: 'filter', filter: { scope: 'current', selected: [] } });
    });
});
