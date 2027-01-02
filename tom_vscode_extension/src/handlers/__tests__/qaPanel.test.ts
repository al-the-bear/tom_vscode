/**
 * The Q&A page's host (src/handlers/qaPanel-handler.ts), the Q&A journal's writers (src/services/questionsAndAnswers.ts) and
 * the live tomAi_answerUser, driven through the vscode stub in a sandbox workspace of its own.
 *
 *   QA-1 the live tool stores into this window's store (in global storage), writes an `answerGiven` block to this
 *        host's journal `qa.<host>.<quest>.md` and its file to the Q&A trail `question_and_answers/`, the `answer` event to the notification log, and the Q&A page opens
 *        on it without taking focus
 *   QA-13 (vscimpb191) an answer stored by tomAi_answerUser always brings the page forward on it, without the focus:
 *        with no page it is opened on it (preserveFocus), with the page hidden in a background tab or another group it is
 *        revealed in its own group (preserveFocus) and moved to it; in view it is updated (listed unread, the selection
 *        kept on what the user reads);
 *        USER NOTIFICATIONS is told even when the page fails, a page that fails to open is logged; every case is in
 *        Tom Tool Log; the tool's hook reaches the page's listener (one answer store)
 *   QA-2 the Answers tab's stored answer (an arriving answer opens the tab; unread first): rendered, its todo record as YAML; read once in view; select / mark
 *        unread / delete (off the store and the page; the journal keeps its entry) / delete all (asks first, Cancel keeps them)
 *   QA-14 Delete read and Delete all of the Questions tab: an answered question and a process decision are read from the
 *        start (never new), a question seen once the marker passed it; Delete read takes the read ones, Delete all (asked
 *        first) every one; an open ask always stays; the journals keep the blocks, the dismissals are beside the marker
 *   QA-15 the Decisions tab's Skip (off the list, the todo as it is; back once a queue is held on it, and it stays) and
 *        Delete todo (asked first; to the -deleted file, recoverable)
 *   QA-3 Add todo (the id box and the placement picker, sugtodos1) writes exactly the suggested record, filed by the
 *        answering agent; Copy queues nothing
 *   QA-4 past the limit the window offers the four cleanups, and the one picked is applied; at most once an hour
 *   QA-5 the writers: an ask's question written when asked and its answer block naming it (answered, timed out),
 *        a resolution without an asked block writes both; a process decision; nothing goes to `questions.<quest>.md`
 *        or `decisions.<quest>.md`
 *   QA-6 the Questions tab (no answers: they are counted apart; answered questions and process decisions never new): every host's journal, newest first with the host, a question
 *        neither answered nor open anywhere marked unanswered; the filter's All quests and the search; a `questions.<quest>.md` is not read; the filter
 *        (current, selected, workspace); the counters and marking read (the marker in global storage, not in `_ai`)
 *   QA-7 the Decisions tab (peqa1): one section per todo waiting for decisions in the live files (any quest of the
 *        filter), with title, description summary, options; an answer is written straight into that quest's todo and
 *        never changes the status (the last one neither); Reset todo / Answer done sets not-started, or group for a
 *        group todo, and the todo leaves the list; still writable after it, read-only once in progress; refusals
 *   QA-8b the tab title: `Q&A`, with the other tabs' new entries and the open suggestions as one short count `Q&A (13)`
 *   QA-8 the command (`@T: Questions and Answers`, `tomAi.showAnswers` its alias, not in the palette), its title, the Extension Tools entry and the entry points (USER NOTIFICATIONS' answer row and its
 *        Q&A link with the counts)
 *   QA-9 an answer's question blocks in the detail (a stored answer and one known only from another host's journal);
 *        Send prompt and Give me more details fill the store's templates (the built-in ones when the store has none)
 *        with the answer, the picks and the words and queue them into the answer's run of the answer's quest; an answer
 *        no longer listed queues nothing
 *   QA-17 (qasend1) a send's outcome posted to its card: `Sent to <run> / <session> at hh:mm (queue item <id>)`, Send
 *        prompt and Give me more details clearing the words and picks, a suggested prompt naming its button; the same
 *        text queued from the answer and not sent yet asks `This prompt is already queued (item <id>, <status>). Queue
 *        it again?` (declined: nothing queued), other words or a sent item ask nothing; a send that throws gives the
 *        buttons back
 *   QA-11 (peqa1) the old editors' commands: the Waiting-for-you panel's open the Questions tab on the ask (an approval
 *        too, answered by its card's message), the old Answers command the Answers tab
 *   QA-12 (pefix8) an ask of another quest's window while the filter shows this quest only: opened on it (USER
 *        NOTIFICATIONS' Answer), it is listed and selected — not the tab's first, answered entry — and stays listed while
 *        it is open; its card's answer and answerLiveAsk go to its window under its real id; a decision of another
 *        quest is written into that quest's todo file
 *   QA-10 (vscimpb186, peqa1) an ask open in another window: listed open first in the Questions tab with its quest and
 *        run, its card's own message answered through the request channel under its real id (carried out there by the window's
 *        own handler); an MD Browser ask's Show document sends `revealAsk` to its window; an ask no longer open is
 *        refused
 */

/* eslint-disable @typescript-eslint/naming-convention -- todo YAML keys */
import { describe, test, after } from 'node:test';
import assert from 'node:assert/strict';
import * as fs from 'fs';
import * as path from 'path';

const EXT = path.resolve(__dirname, '..', '..', '..');
const SANDBOX = fs.realpathSync(fs.mkdtempSync(path.join(EXT, '..', '..', '..', 'ztmp', 'vscode_extension_251125_01_aifmt-4_qa-')));
const WS = path.join(SANDBOX, 'ws');
const GS = path.join(SANDBOX, 'global-storage');
const QUEST = 'q1';
const QDIR = path.join(WS, '_ai', 'quests', QUEST);
// The sandbox is a root of its own, so nothing resolves to the real workspace.
fs.mkdirSync(path.join(SANDBOX, '.tom'), { recursive: true });
fs.writeFileSync(path.join(SANDBOX, '.tom', 'tom_root.yaml'), 'root: true\n');
fs.mkdirSync(QDIR, { recursive: true });
fs.mkdirSync(path.join(WS, '_ai', 'quests', 'q2'), { recursive: true });
fs.mkdirSync(path.join(WS, '.tom'), { recursive: true });
fs.mkdirSync(GS, { recursive: true });
process.env.HOME = path.join(SANDBOX, 'home');
process.env.USERPROFILE = process.env.HOME;
fs.mkdirSync(process.env.HOME, { recursive: true });

import { installVscodeStub } from '../../tools/__tests__/_vscode-stub.js';

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Json = any;
const warnings: Json[][] = [];
const errors: Json[][] = [];
let warningAnswer: string | undefined;
const vs = installVscodeStub({
    workspaceFolders: [WS],
    methodOverrides: {
        showWarningMessage: async (...args: unknown[]) => { warnings.push(args); return warningAnswer; },
        showErrorMessage: async (...args: unknown[]) => { errors.push(args); return undefined; },
    },
});
const stub = vs.stub as Json;
stub.workspace.workspaceFile = { fsPath: path.join(WS, `${QUEST}.code-workspace`), scheme: 'file' };
const clipboard: string[] = [];
stub.env.clipboard = { writeText: async (t: string) => { clipboard.push(t); } };

import { setExtensionPath } from '../handler_shared.js';
import { WsPaths } from '../../utils/workspacePaths.js';
import { hostSlugOf } from '../../utils/hostSlug.js';
import { configureAnswersStore, answersDir, qaDismissalsFile, qaReadMarkerFile } from '../../services/userAnswersStore.js';
import { configureNotificationLog, readNotificationEvents, notificationLogFile } from '../../services/notificationLog.js';
import { ANSWER_USER_TOOL } from '../../tools/chat-enhancement-tools.js';
import { qaPanelTitle, SHOW_ANSWERS_COMMAND, SHOW_QA_COMMAND, answerLiveAsk, liveAsksNow, answerNotificationDraft, showLiveAsk, initQaPanel, queueAnswerPrompt, releaseTodoDecisions, resetQaPage, writeTodoDecision, setAnswerPromptTarget, showAnswers, warnWhenOverLimit, deleteDecisionTodo, skipTodoDecisions, unskipHeldDecisions, resetQueuedFromAnswers, sentLine } from '../qaPanel-handler.js';
import { deleteAnswers, readAnswer, readAnswers, writeAnswer, type UserAnswer } from '../../utils/userAnswers.js';
import { userNotificationRows } from '../../utils/userNotifications.js';
import { findTodoById, readTodoFile, todoFileFormOf, updateTodoFromJson } from '../../managers/questTodoManager.js';
import { appendProcessDecision, appendQuestionAsked, appendQuestionLogEntry } from '../../services/questionsAndAnswers.js';
import { appendQaBlocks, parseQaJournal, qaJournalFileName } from '../../utils/qaJournalBlocks.js';
import { QA_TRAIL_FOLDER, readQaTrail } from '../../utils/qaTrailRecords.js';
import { askUserImpl, type AskUserDeps } from '../../tools/ask-user-tool.js';
import { AskUserRegistry } from '../../services/askUserRegistry.js';
import { processResetJournalEntry } from '../../utils/processReset.js';
import { qaNewCounts, readQaDismissals, setHeldDecisionsSource, setLiveAsksSource } from '../../services/qaPageData.js';
import { configureWindowRequests, publishInteractions, takeWindowRequests } from '../../services/windowRequests.js';
import { registerLiveHostPorts } from '../hostPortsLive.js';
import { userInteractions } from '../../services/userInteractions.js';
// The live services and tools reach the handlers through their ports (services/hostPorts.ts, tools/toolPorts.ts).
registerLiveHostPorts();

setExtensionPath(EXT);
assert.ok(fs.realpathSync(WsPaths.aiRoot ?? '/').startsWith(SANDBOX), `the _ai root is in the sandbox: ${WsPaths.aiRoot}`);
configureAnswersStore(GS, () => WsPaths.aiRoot);
configureNotificationLog(path.join(GS, 'notifications.jsonl'), { windowId: () => 'w-test', quest: () => QUEST, run: () => 'default', who: () => ({ kind: 'agent' }) } as never);
const context = { subscriptions: [] as Array<{ dispose(): void }>, extensionPath: EXT, globalStorageUri: { fsPath: GS } };
initQaPanel(context as never);
after(() => {
    for (const s of context.subscriptions) { s.dispose(); }
    configureAnswersStore(undefined, undefined);
    configureNotificationLog(undefined, undefined);
    fs.rmSync(SANDBOX, { recursive: true, force: true });
});

const HOST = hostSlugOf();
const JOURNAL = path.join(QDIR, qaJournalFileName(QUEST, HOST));
const blocks = (): Json[] => (fs.existsSync(JOURNAL) ? parseQaJournal(fs.readFileSync(JOURNAL, 'utf8')) : []);
const tick = (ms = 20): Promise<void> => new Promise((r) => setTimeout(r, ms));
/** The last state, after an awaited send (reads better inline). */
const lastStateAfter = (_sent: void): Json => lastState();
const panels = (): Json[] => stub.window.__webviewPanels as Json[];
const page = (): Json => panels()[panels().length - 1];
const lastState = (): Json => [...page().webview.__posted].reverse().find((m: Json) => m.type === 'state');
const send = async (m: Json): Promise<void> => { page().webview.__receive(m); await tick(); };
const answer = (input: Json): Promise<Json> => ANSWER_USER_TOOL.execute(input).then((raw) => JSON.parse(raw as string));
const keyOf = (title: string): string => [...(lastState().answers ?? []), ...lastState().questions].find((r: Json) => r.title === title).key;
const TODO = { id: 'x1_akss-follow-up', title: 'Follow up', description: 'Do the follow-up.\n\nDONE WHEN: done.', status: 'decision-needed', priority: 'high', tags: ['a', 'b'], decisions: [{ summary: 'Which way', decision_needed: 'Which way? (a) left (b) right' }] };

describe('the Q&A page', () => {
    test('QAPA-1: the live tool stores, journals, notifies and opens the page', async () => {
        const dir = answersDir()!;
        assert.ok(dir.startsWith(path.join(GS, 'answers')), 'the store is in global storage');
        const r = await answer({ title: 'Why is it slow?', answer: 'Because of **x**.\n\n## Detail\n\n```\ncode\n```', question: 'Why is the build slow?', suggestedPrompts: [{ label: 'Next', text: 'Do the next step' }], suggestedTodos: [{ todo: { ...TODO } }] });
        assert.equal(r.ok, true, JSON.stringify(r));
        assert.match(r.note, /Q&A editor \(@T: Questions and Answers, Answers tab\)/);
        const stored = readAnswer(dir, r.id)!;
        assert.equal(stored.quest, QUEST);
        assert.ok(stored.filedBy, 'the caller\'s filed_by is kept for an added todo');
        // The journal: this host's file, one answerGiven block naming the stored answer.
        assert.deepEqual(fs.readdirSync(QDIR).sort(), [qaJournalFileName(QUEST, HOST), QA_TRAIL_FOLDER].sort(), 'only the journal and the Q&A trail are written in the quest');
        // The trail (utils/qaTrailRecords.ts): the answer's own file.
        const trail = readQaTrail(QDIR);
        assert.deepEqual(trail.map((t) => [t.kind, t.status, t.title, t.text, t.host]), [['answer', 'given', 'Why is it slow?', 'Because of **x**.\n\n## Detail\n\n```\ncode\n```', HOST]]);
        assert.match(trail[0].file, /^\d{8}_\d{6}_Why-is-it-slow\.qa\.yaml$/);
        const [given] = blocks();
        assert.equal(given.kind, 'answerGiven');
        assert.equal(given.answerId, r.id);
        assert.equal(given.host, HOST);
        assert.equal(given.title, 'Why is it slow?');
        assert.equal(given.userQuestion, 'Why is the build slow?');
        assert.equal(given.answer, 'Because of **x**.\n\n## Detail\n\n```\ncode\n```');
        assert.deepEqual(given.suggestedPrompts, ['Next']);
        assert.deepEqual(given.suggestedTodos, ['x1_akss-follow-up — Follow up']);
        assert.equal(fs.existsSync(path.join(QDIR, `todos.${QUEST}.todo.yaml`)), false, 'the suggested todo is not created');
        // The event, and its row in USER NOTIFICATIONS.
        const events = readNotificationEvents(notificationLogFile()!).filter((e) => e.type === 'answer');
        assert.equal(events.length, 1);
        assert.equal(events[0].user?.key, r.id);
        const rows = userNotificationRows(events, new Set());
        assert.deepEqual(rows.map((x) => [x.type, x.state, x.key, x.title]), [['answer', 'notice', r.id, 'Why is it slow?']]);
        // The page: opened on the answer, beside what the user does.
        assert.equal(panels().length, 1);
        // The tab reads `Q&A` (macOS puts it first in the window title: the workspace name stays visible), at most with a short count.
        assert.match(page().title, /^Q&A( \(\d+\))?$/);
        assert.match(page().webview.html, /qaPanel/);
        // An incomplete suggestion: refused, nothing stored, nothing journalled.
        const bad = await answer({ title: 't', answer: 'a', suggestedTodos: [{ todo: { id: 'nodesc1' } }] });
        assert.equal(bad.ok, false);
        assert.equal(readAnswers(dir).length, 1);
        assert.equal(blocks().length, 1);
    });

    test('QAPA-2: the stored answer in the Answers tab and the store\'s actions', async () => {
        const dir = answersDir()!;
        const first = readAnswers(dir)[0];
        await send({ type: 'ready' });
        let s = lastState();
        assert.equal(s.tab, 'answers', 'an arriving answer opens the Answers tab');
        assert.deepEqual(s.quests, [QUEST]);
        assert.equal(s.total, 1);
        assert.deepEqual(s.answers.map((q: Json) => [q.kind, q.title, q.host, q.quest, q.stored]), [['answerGiven', 'Why is it slow?', HOST, QUEST, true]]);
        assert.deepEqual(s.questions, [], 'no answers in the Questions tab');
        assert.equal(s.selected.id, first.id);
        assert.match(s.selected.answerHtml, /<strong>x<\/strong>/);
        assert.equal(s.selected.question, 'Why is the build slow?');
        assert.deepEqual(s.selected.prompts, [{ label: 'Next', text: 'Do the next step' }]);
        assert.match(s.selected.todos[0].record, /^id: x1_akss-follow-up\ntitle: Follow up\n/);
        // The page has the focus (the stub's panel is active): the answer in view is read.
        assert.equal(readAnswer(dir, first.id)!.read, true);
        const second = await answer({ title: 'Second', answer: 'two' });
        await tick();
        s = lastState();
        assert.deepEqual(s.answers.map((q: Json) => [q.title, q.unread]), [['Second', true], ['Why is it slow?', false]], 'unread first, then newest');
        assert.equal(s.selected.id, first.id, 'the page stays on the entry the user reads');
        await send({ type: 'select', key: keyOf('Second') });
        assert.equal(lastState().selected.id, second.id);
        assert.equal(readAnswer(dir, second.id)!.read, true);
        await send({ type: 'markUnread', id: second.id });
        assert.equal(readAnswer(dir, second.id)!.read, false, 'unread again');
        await send({ type: 'ready' });
        assert.equal(readAnswer(dir, second.id)!.read, false, 'and stays unread while it is in view');
        await send({ type: 'select', key: keyOf('Why is it slow?') });
        const third = await answer({ title: 'Third', answer: 'three' });
        await send({ type: 'delete', id: third.id });
        assert.equal(readAnswer(dir, third.id), undefined);
        assert.equal(lastState().answers.find((q: Json) => q.title === 'Third'), undefined, 'deleted: off the page');
        assert.ok(blocks().some((b: Json) => b.title === 'Third'), 'the journal keeps the entry');
        // Delete all asks; Cancel keeps them.
        warningAnswer = undefined;
        await send({ type: 'deleteAll', tab: 'answers' });
        assert.match(String(warnings[warnings.length - 1][0]), /Delete all 2 answers listed\?/);
        assert.equal(readAnswers(dir).length, 2, 'cancelled: nothing deleted');
    });

    test('QAPA-3: Add todo and Copy', async () => {
        const dir = answersDir()!;
        const first = readAnswers(dir).find((a) => a.title === 'Why is it slow?')!;
        await send({ type: 'copyPrompt', id: first.id, index: 0 });
        assert.deepEqual(clipboard, ['Do the next step']);
        // Add todo runs the id box (the suggested id, Enter) and the placement picker (As it is; sugtodos1).
        const pickBefore = stub.window.showQuickPick;
        stub.window.showQuickPick = async (items: Json[]) => items.find((i: Json) => i.placement === 'asIs');
        await send({ type: 'addTodo', id: first.id, index: 0 });
        const box = stub.window.__inputBoxes[stub.window.__inputBoxes.length - 1];
        assert.equal(box.value, TODO.id, 'the id box offers the suggested id');
        box.__accept();
        await tick();
        stub.window.showQuickPick = pickBefore;
        const file = path.join(QDIR, `todos.${QUEST}.todo.yaml`);
        const todos = readTodoFile(file).map(todoFileFormOf) as Json[];
        assert.equal(todos.length, 1);
        for (const [k, v] of Object.entries(TODO)) { assert.deepEqual(todos[0][k], v, k); }
        assert.deepEqual(todos[0].filed_by, first.filedBy, 'filed by the answering agent');
        assert.equal(readAnswer(dir, first.id)!.suggestedTodos[0].addedId, TODO.id);
        await send({ type: 'select', key: keyOf('Why is it slow?') });
        assert.equal(lastState().selected.todos[0].addedId, TODO.id, 'the page shows it added');
        await send({ type: 'addTodo', id: first.id, index: 0 });
        assert.equal(readTodoFile(file).length, 1, 'a second click adds nothing');
        // Delete read: the read answer leaves the store and the page, the unread one stays.
        await send({ type: 'deleteRead', tab: 'answers' });
        assert.deepEqual(readAnswers(dir).map((a) => a.title), ['Second']);
        assert.deepEqual(lastState().answers.map((q: Json) => q.title), ['Second']);
        warningAnswer = 'Delete all';
        await send({ type: 'deleteAll', tab: 'answers' });
        assert.equal(readAnswers(dir).length, 0);
        assert.deepEqual(lastState().answers, [], 'read or not, every answer listed is gone from the page');
        assert.deepEqual(['Why is it slow?', 'Second', 'Third'].filter((t) => blocks().some((b: Json) => b.title === t)), ['Why is it slow?', 'Second', 'Third'], 'the journal keeps them');
        warningAnswer = undefined;
    });

    test('QAPA-4: past the limit', async () => {
        const dir = answersDir()!;
        const now = Date.parse('2026-11-19T10:00:00Z');
        for (let i = 0; i < 503; i++) {
            const a: UserAnswer = { id: `m${i}`, at: new Date(now - i * 3_600_000).toISOString(), windowId: 'w', quest: 'q9', run: 'default', title: `t${i}`, answer: 'a', suggestedPrompts: [], suggestedTodos: [], read: true };
            writeAnswer(dir, a);
        }
        const before = warnings.length;
        warningAnswer = 'Delete the 100 oldest';
        await warnWhenOverLimit(now + 2 * 3_600_000);
        assert.equal(warnings.length, before + 1);
        assert.deepEqual(warnings[before], ['503 answers are stored (more than 500). Delete old ones?', 'Delete the 100 oldest', 'Delete the 200 oldest', 'Older than 7 days', 'Older than 30 days']);
        assert.equal(readAnswers(dir).length, 403);
        await warnWhenOverLimit(now + 2.5 * 3_600_000);
        assert.equal(warnings.length, before + 1, 'under the limit: nothing asked');
        for (const a of readAnswers(dir)) { fs.rmSync(path.join(dir, `${a.id}.json`), { force: true }); }
        warningAnswer = undefined;
    });

    test('QAPA-5: the writers', async () => {
        const before = blocks().length;
        // An ask, as the live tools journal it: the question when asked, the answer naming it.
        let clock = Date.parse('2026-11-25T10:00:00Z');
        const registry = new AskUserRegistry({ setTimer: (_ms, cb) => { timers.push(cb); return 0 as never; }, clearTimer: () => undefined, genId: () => `ask-${++asks}`, now: () => clock });
        const timers: Array<() => void> = [];
        let asks = 0;
        const deps: AskUserDeps = {
            registry,
            loadConfig: () => ({ maxWaitMinutes: 5, fallbackPrompt: 'FALLBACK' }),
            onOpen: () => undefined,
            onResolve: () => undefined,
            log: (e) => appendQuestionLogEntry(e),
            logAsked: (e) => appendQuestionAsked(e),
            now: () => clock,
        };
        const call = askUserImpl(deps, { questions: ['Which way? {{choice:l}}'], title: 'Route', choices: [{ id: 'l', label: 'Left', kind: 'answer' }] });
        const asked = blocks().slice(before);
        assert.deepEqual(asked.map((b: Json) => [b.kind, b.id, b.title, b.questions, b.choices, b.run]), [['question', 'q-ask-1', 'Route', ['Which way? [Left]'], ['Left'], 'default']]);
        clock += 60_000;
        registry.submit('ask-1', '## Left\n\n```\nshort\n```', 'vscode');
        await call;
        const answered = blocks().slice(before + 1);
        assert.deepEqual(answered.map((b: Json) => [b.kind, b.questionId, b.source, b.answer, b.time]), [['answer', 'q-ask-1', 'vscode', '## Left\n\n```\nshort\n```', '2026-11-25T10:01:00.000Z']]);
        // Timed out: the fallback is the answer of record.
        const call2 = askUserImpl(deps, { questions: ['Anything?'] });
        timers[timers.length - 1]();
        await call2;
        const timedOut = blocks().slice(before + 2);
        assert.deepEqual(timedOut.map((b: Json) => [b.kind, b.source, b.answer]), [['question', undefined, undefined], ['answer', 'timeout', 'FALLBACK']]);
        // A resolution without an asked block (an intercepted AskUserQuestion): both blocks at once.
        appendQuestionLogEntry({ tool: 'AskUserQuestion', questions: ['Pick?'], answer: 'B', source: 'cancel', askedAt: clock, answeredAt: clock + 1000 });
        const both = blocks().slice(before + 4);
        assert.deepEqual(both.map((b: Json) => b.kind), ['question', 'answer']);
        assert.equal(both[1].questionId, both[0].id);
        // A process decision.
        appendProcessDecision(processResetJournalEntry({ mode: 'run', run: 'r2', process: 'des', position: 'p1 › work', processAfter: '', variables: [], nestedLevels: 0, markers: 0 } as never, new Date('2026-11-25T11:00:00Z')), { run: 'r2' });
        const decision = blocks().at(-1);
        assert.deepEqual([decision.kind, decision.title, decision.run, decision.time], ['decision', 'Reset Run: run r2', 'r2', '2026-11-25T11:00:00.000Z']);
        assert.match(decision.details, /- \*\*Was:\*\* des › p1 › work/);
        // Nothing to the old journals.
        assert.equal(fs.existsSync(path.join(QDIR, `questions.${QUEST}.md`)), false);
        assert.equal(fs.existsSync(path.join(QDIR, `decisions.${QUEST}.md`)), false);
    });

    test('QAPA-6: the Questions tab, the filter, the counters', async () => {
        // Another host's journal and a `questions.<quest>.md` (not read) of this quest; a journal of q2.
        appendQaBlocks(QDIR, QUEST, 'otherhost', [{ id: 'q-o1', kind: 'question', time: '2026-11-25T10:30:00.000Z', host: 'otherhost', title: 'From the other host', questions: ['There?'] }]);
        fs.writeFileSync(path.join(QDIR, `questions.${QUEST}.md`), '# Questions — q1\n\n## 2026-11-01T08:00:00.000Z — Old one\n\n- **Tool:** `tomAi_askUser`\n- **Run:** default\n- **Answered:** 2026-11-01T08:01:00.000Z via vscode, after 1m 0s\n\n### Answer\n\n> yes\n');
        appendQaBlocks(path.join(WS, '_ai', 'quests', 'q2'), 'q2', HOST, [{ id: 'd-q2', kind: 'decision', time: '2026-11-26T09:00:00.000Z', host: HOST, title: 'q2 decision', details: 'x' }]);
        fs.rmSync(qaReadMarkerFile()!, { force: true });
        resetQaPage();
        // Marked read only once the page shows them: here the counts first.
        assert.deepEqual(qaNewCounts([QUEST]).questions > 0, true);
        await send({ type: 'tab', tab: 'questions' });
        let s = lastState();
        const titles = s.questions.map((q: Json) => [q.title, q.host]);
        const times = s.questions.map((q: Json) => Date.parse(q.time));
        assert.deepEqual(times, [...times].sort((a: number, b: number) => b - a), 'newest first');
        assert.ok(titles.some((t: string[]) => t[0] === 'From the other host' && t[1] === 'otherhost'), 'the other host\'s journal, with its host');
        assert.ok(titles.some((t: string[]) => t[0] === 'Reset Run: run r2' && t[1] === HOST), 'the process decision');
        assert.ok(!titles.some((t: string[]) => t[0] === 'Old one'), 'a questions.<quest>.md is not read');
        const other = s.questions.find((q: Json) => q.title === 'From the other host');
        assert.deepEqual([other.open, other.unanswered], [false, true], 'no answer and no open ask anywhere: unanswered, not open');
        // Without a marker every entry is new — but an answered question and a process decision: they are read.
        const unanswered = (q: Json): boolean => q.kind === 'question' && (q.unanswered || q.open);
        assert.ok(s.questions.some(unanswered) && s.questions.some((q: Json) => !unanswered(q)), 'both kinds listed');
        assert.deepEqual(s.questions.map((q: Json) => [q.title, q.isNew]), s.questions.map((q: Json) => [q.title, unanswered(q)]));
        assert.equal(s.counts.questions, s.questions.filter(unanswered).length);
        assert.equal(s.counts.answers, s.answers.filter((q: Json) => q.isNew).length, 'the answers counted apart');
        assert.ok(s.questions.every((q: Json) => q.kind !== 'answerGiven'));
        // Shown: marked read; the marker is in global storage, nothing under _ai.
        const marker = qaReadMarkerFile()!;
        assert.ok(marker.startsWith(path.join(GS, 'qa-read')));
        assert.ok(fs.existsSync(marker));
        assert.equal(qaNewCounts([QUEST]).questions, 0);
        await send({ type: 'tab', tab: 'questions' });
        assert.equal(lastState().counts.questions, 0);
        // A new entry: counted, and new.
        // Newer than the read marker, which was set just now: dated after now, not on a fixed day.
        appendQaBlocks(QDIR, QUEST, 'otherhost', [{ id: 'q-o2', kind: 'question', time: new Date(Date.now() + 60_000).toISOString(), host: 'otherhost', title: 'Newer', questions: ['?'] }]);
        assert.equal(qaNewCounts([QUEST]).questions, 1);
        // The filter: selected quests, then the workspace's (every quest without a list).
        await send({ type: 'filter', filter: { scope: 'selected', selected: ['q2'] } });
        s = lastState();
        assert.deepEqual(s.quests, ['q2']);
        assert.deepEqual(s.questions.map((q: Json) => q.title), ['q2 decision']);
        await send({ type: 'filter', filter: { scope: 'workspace', selected: [] } });
        assert.deepEqual([...lastState().quests].sort(), ['q1', 'q2']);
        await send({ type: 'filter', filter: { scope: 'all', selected: [] } });
        assert.deepEqual([...lastState().quests].sort(), ['q1', 'q2'], 'all quests');
        // The search: in titles, texts, answers, quest, run, todo; any case.
        await send({ type: 'search', query: 'q2 DECISION' });
        assert.deepEqual(lastState().questions.map((q: Json) => q.title), ['q2 decision']);
        assert.equal(lastState().search, 'q2 DECISION');
        await send({ type: 'search', query: '' });
        await send({ type: 'filter', filter: { scope: 'current', selected: [] } });
        assert.deepEqual(lastState().quests, [QUEST]);
    });

    test('QAPA-7: the Decisions tab and answering in place', async () => {
        const file = path.join(QDIR, `todos.${QUEST}.todo.yaml`);
        fs.writeFileSync(file, [
            `quest: ${QUEST}`,
            'todos:',
            '  - id: d1_akss-two',
            '    title: Two decisions',
            '    description: Two.',
            '    status: decision-needed',
            '    updated: 2026-11-20',
            '    decisions:',
            '      - summary: First',
            '        decision_needed: "Pick: (a) one (b) two"',
            '      - summary: Second',
            '  - id: d2_akss-done',
            '    description: Done.',
            '    status: completed',
            '    completed_date: 2026-11-24',
            '    decisions:',
            '      - summary: Answered',
            '        decision: yes',
            '',
        ].join('\n'));
        fs.writeFileSync(path.join(QDIR, `todos-archived.${QUEST}.todo.yaml`), [
            `quest: ${QUEST}`, 'todos:', '  - id: d3_akss-old', '    description: Old.', '    status: completed', '    completed_date: 2026-11-25',
            '    decisions:', '      - summary: Archived one', '        decision: b', '',
        ].join('\n'));
        // A group todo of another quest waiting for a decision.
        fs.writeFileSync(path.join(WS, '_ai', 'quests', 'q2', 'todos.q2.todo.yaml'), [
            'quest: q2', 'todos:', '  - id: g1_akss-group', '    title: A group', '    description: Its members.', '    status: decision-needed',
            '    comprised_of:', '      - g1_akss-a', '    decisions:', '      - summary: Order', '        decision_needed: "Which first? (a) a (b) b"', '',
        ].join('\n'));
        await send({ type: 'filter', filter: { scope: 'all', selected: [] } });
        await send({ type: 'tab', tab: 'decisions' });
        let s = lastState();
        assert.equal(s.tab, 'decisions');
        // One section per todo waiting for decisions: the completed and the archived todo are not listed.
        assert.deepEqual(s.decisions.map((d: Json) => [d.quest, d.todoId, d.waiting, d.editable, d.isGroup]), [
            ['q1', 'd1_akss-two', true, true, false], ['q2', 'g1_akss-group', true, true, true],
        ]);
        const d1 = s.decisions[0];
        assert.equal(d1.title, 'Two decisions');
        assert.equal(d1.descriptionSummary, 'Two.');
        assert.deepEqual(d1.decisions.map((d: Json) => [d.index, d.summary, d.options]), [[0, 'First', ['a', 'b']], [1, 'Second', []]]);
        assert.match(d1.decisions[0].neededHtml, /Pick: \(a\) one \(b\) two/);
        // Writing an answer: straight into the decision, the status never changes (pefix1) — even the last one.
        await send({ type: 'writeDecision', quest: QUEST, todoId: 'd1_akss-two', index: 0, text: '(b) two, because' });
        await send({ type: 'writeDecision', quest: QUEST, todoId: 'd1_akss-two', index: 1, text: 'later' });
        let todo = findTodoById(QUEST, 'd1_akss-two')!;
        assert.deepEqual(todo.decisions!.map((d) => d.decision), ['(b) two, because', 'later']);
        assert.equal(todo.status, 'decision-needed', 'typing never changes the status');
        // Another quest's todo: written into that quest's file.
        await send({ type: 'writeDecision', quest: 'q2', todoId: 'g1_akss-group', index: 0, text: '(a)' });
        assert.equal(findTodoById('q2', 'g1_akss-group')!.decisions![0].decision, '(a)');
        // Clearing a field clears the answer.
        await send({ type: 'writeDecision', quest: QUEST, todoId: 'd1_akss-two', index: 1, text: '  ' });
        assert.equal(findTodoById(QUEST, 'd1_akss-two')!.decisions![1].decision, undefined);
        // Reset todo / Answer done: not-started, or group for a group todo.
        await send({ type: 'releaseDecisions', quest: QUEST, todoId: 'd1_akss-two' });
        assert.equal(findTodoById(QUEST, 'd1_akss-two')!.status, 'not-started');
        await send({ type: 'releaseDecisions', quest: 'q2', todoId: 'g1_akss-group' });
        assert.equal(findTodoById('q2', 'g1_akss-group')!.status, 'group');
        s = lastState();
        assert.deepEqual(s.decisions, [], 'both done: the list shows only what is left to answer');
        // Changed after Answer done: still written, the status stays.
        await send({ type: 'writeDecision', quest: QUEST, todoId: 'd1_akss-two', index: 1, text: 'tomorrow' });
        todo = findTodoById(QUEST, 'd1_akss-two')!;
        assert.deepEqual([todo.decisions![1].decision, todo.status], ['tomorrow', 'not-started']);
        // In progress: read-only, and not listed.
        updateTodoFromJson(QUEST, 'd1_akss-two', { status: 'in-progress' });
        assert.equal(lastStateAfter(await send({ type: 'ready' })).decisions.length, 0);
        assert.deepEqual(writeTodoDecision(QUEST, 'd1_akss-two', 0, 'x'), { ok: false, error: 'Todo d1_akss-two is in-progress: its decisions are read-only.' });
        assert.equal(findTodoById(QUEST, 'd1_akss-two')!.decisions![0].decision, '(b) two, because');
        // Refused: an unknown todo or decision.
        assert.equal(writeTodoDecision(QUEST, 'nope', 0, 'x').ok, false);
        assert.equal(writeTodoDecision('q2', 'g1_akss-group', 5, 'x').ok, false);
        assert.deepEqual(releaseTodoDecisions(QUEST, 'd2_akss-done'), { ok: true, status: 'completed', changed: false }, 'not waiting: left as it is');
        assert.equal(fs.existsSync(path.join(QDIR, `decisions.${QUEST}.md`)), false, 'no decisions file');
        await send({ type: 'filter', filter: { scope: 'current', selected: [] } });
        await send({ type: 'tab', tab: 'questions' });
    });

    test('QAPA-8b: the tab title — `Q&A` and at most a short count (rmcfollow11)', () => {
        const none = { questions: 0, answers: 0, decisions: 0, suggested: 0, attention: 0 };
        assert.equal(qaPanelTitle(none, 'questions'), 'Q&A');
        // The shown tab is read now: its own new entries are not counted.
        assert.equal(qaPanelTitle({ ...none, questions: 4 }, 'questions'), 'Q&A');
        // The other tabs' new entries and the open suggestions, summed.
        assert.equal(qaPanelTitle({ ...none, questions: 1, answers: 2, decisions: 3, attention: 4, suggested: 5 }, 'answers'), 'Q&A (13)');
        assert.equal(qaPanelTitle({ ...none, suggested: 1 }, 'questions'), 'Q&A (1)');
    });

    test('QAPA-8: the command and where the page opens from', () => {
        assert.equal(SHOW_QA_COMMAND, 'tomAi.showQuestionsAndAnswers');
        assert.equal(SHOW_ANSWERS_COMMAND, 'tomAi.showAnswers', 'the earlier id, kept as an alias');
        const pkg = JSON.parse(fs.readFileSync(path.join(EXT, 'package.json'), 'utf8'));
        assert.equal(pkg.contributes.commands.find((c: Json) => c.command === 'tomAi.showQuestionsAndAnswers')?.title, '@T: Questions and Answers');
        assert.equal(pkg.contributes.commands.find((c: Json) => c.command === 'tomAi.showAnswers')?.title, '@T: Q&A (alias of Questions and Answers)');
        assert.deepEqual(pkg.contributes.menus.commandPalette.find((m: Json) => m.command === 'tomAi.showAnswers'), { command: 'tomAi.showAnswers', when: 'false' }, 'the alias is not in the palette');
        const handlerSrc = fs.readFileSync(path.join(EXT, 'src', 'handlers', 'qaPanel-handler.ts'), 'utf8');
        assert.match(handlerSrc, /registerCommand\(SHOW_QA_COMMAND, show\)[\s\S]{0,500}registerCommand\(SHOW_ANSWERS_COMMAND, \(arg\?[^)]*\) => show\(\{ tab: 'answers', \.\.\.\(arg \?\? \{\}\) \}\)\)/, 'the old Answers command opens the Answers tab');
        assert.match(fs.readFileSync(path.join(EXT, 'src', 'utils', 'extensionToolsCatalog.ts'), 'utf8'), /label: 'Questions and Answers', group: 'quest', icon: 'comment', command: 'tomAi\.showQuestionsAndAnswers'/);
        const handler = fs.readFileSync(path.join(EXT, 'src', 'handlers', 'userNotifications-handler.ts'), 'utf8');
        assert.match(handler, /msg\.type === 'openAnswer'[\s\S]{0,400}executeCommand\(SHOW_ANSWERS_COMMAND, \{ id: row\.key \}\)/);
        assert.match(handler, /msg\.type === 'openQa'\) \{ await vscode\.commands\.executeCommand\(SHOW_ANSWERS_COMMAND, \{ tab: /);
        assert.match(handler, /qa: windowQaCounts \};/, 'the side bar\'s bar: the window quest\'s Q and A counts');
        assert.match(handler, /qa: env\.qa\(\)/);
        assert.match(fs.readFileSync(path.join(EXT, 'src', 'extension.ts'), 'utf8'), /configureAnswersStore\(context\.globalStorageUri\.fsPath, \(\) => WsPaths\.aiRoot\);\s*initQaPanel\(context\);/);
        const draft = answerNotificationDraft({ id: 'a1', at: '', windowId: 'w', quest: QUEST, run: 'r2', session: 's', queueItemId: 'item-1', title: 'T', answer: 'line', suggestedPrompts: [{ label: 'l', text: 't' }], suggestedTodos: [], read: false });
        assert.deepEqual(draft, { type: 'answer', run: 'r2', user: { kind: 'answer', key: 'a1', title: 'T', details: ['line', '1 suggested prompt(s)'], session: 's', queueItemId: 'item-1' } });
        showAnswers({ tab: 'decisions' });
        assert.equal(panels().length, 1, 'one Q&A page: shown again, not opened twice');
        assert.equal(lastState().tab, 'decisions');
    });
    test('QAPA-9: an answer\'s question blocks, Send prompt and Give me more details', async () => {
        const NIGHT = '> **❓ ND-akya-1 — cache key:** Which key?\n> - (a) the path\n> - **(b)** the hash\n> **Answer (night mode, agent):** (b) — took the hash';
        const r = await answer({ title: 'Night decision: cache', answer: `Done.\n\n${NIGHT}` });
        assert.equal(r.ok, true, JSON.stringify(r));
        await send({ type: 'tab', tab: 'answers' });
        await send({ type: 'filter', filter: { scope: 'current', selected: [] } });
        await send({ type: 'select', key: r.id });
        const sel = lastState().selected;
        assert.equal(sel.id, r.id);
        assert.deepEqual(sel.blocks.map((b: Json) => [b.id, b.letter, b.answeredBy, b.options.map((o: Json) => o.letter)]), [['ND-akya-1', 'b', 'night mode, agent', ['a', 'b']]]);
        const queued: Array<[string, string, string, string | undefined]> = [];
        const bodies: Record<string, string> = {};
        // needattn2: each button asks run and session first, the answer's run preselected; the pick is where it goes.
        const asked: Array<[string, string, string]> = [];
        let pickAnswer: { run: string; session?: string } | undefined;
        setAnswerPromptTarget({
            where: async (quest, run, title) => { asked.push([quest, run, title]); return pickAnswer ?? { run }; },
            queue: async (quest, choice, text) => { queued.push([quest, choice.run, text, choice.session]); return { ok: true, where: `run ${choice.run}` }; },
            template: (id) => bodies[id],
        });
        try {
            await send({ type: 'answerPrompt', kind: 'send', key: sel.key, picks: { 'ND-akya-1': { letter: 'a', text: 'renames are rare' } }, userText: 'go' });
            assert.equal(queued.length, 1);
            assert.deepEqual(asked[0], [QUEST, 'default', 'Send prompt'], 'asked first, the answer\'s run preselected');
            const [quest, run, text] = queued[0];
            assert.equal(quest, QUEST);
            assert.equal(run, 'default', 'the answer\'s run');
            assert.match(text, /^My response to your answer "Night decision: cache"/, 'the built-in answer-tool-template');
            assert.match(text, /- ND-akya-1 \(cache key\): \(a\) — changed from your \(b\); my words: renames are rare/);
            assert.match(text, /## My words\n\ngo\n/);
            // The store's template wins.
            bodies['answer-more-details'] = 'More on ${answerTitle} (${answerId}) in ${quest}';
            pickAnswer = { run: 'r3', session: 'helper@r3' };
            await send({ type: 'answerPrompt', kind: 'details', key: sel.key, picks: {}, userText: '' });
            assert.equal(queued[1][2], `More on Night decision: cache (${r.id}) in \${quest}`);
            assert.deepEqual([asked[1][2], queued[1][1], queued[1][3]], ['Give me more details', 'r3', 'helper@r3'], 'queued where picked');
            pickAnswer = undefined;
            // An answer known only from another quest's journal (given on another host): queued into that quest's run.
            appendQaBlocks(path.join(WS, '_ai', 'quests', 'q2'), 'q2', 'otherhost', [{ id: 'g-x9', kind: 'answerGiven', time: new Date().toISOString(), host: 'otherhost', run: 'r7', tool: 'tomAi_answerUser', title: 'Elsewhere', answerId: 'ans-x9', answer: NIGHT }]);
            await send({ type: 'filter', filter: { scope: 'selected', selected: ['q2'] } });
            const other = lastState().answers.find((q: Json) => q.title === 'Elsewhere');
            await send({ type: 'select', key: other.key });
            assert.deepEqual(lastState().selected.blocks.map((b: Json) => b.id), ['ND-akya-1'], 'blocks from the journal\'s text');
            await send({ type: 'answerPrompt', kind: 'send', key: other.key, picks: {}, userText: '' });
            assert.deepEqual(queued[2].slice(0, 2), ['q2', 'r7']);
            assert.match(queued[2][2], /- ND-akya-1 \(cache key\): \(b\) — kept, as you answered/);
            assert.deepEqual(asked[2].slice(0, 2), ['q2', 'r7'], 'the other quest\'s runs, its run preselected');
            // Cancelled at the pick: nothing queued, no error shown.
            const errorsBefore = errors.length;
            setAnswerPromptTarget({ where: async () => undefined, queue: async () => assert.fail('nothing is queued'), template: () => undefined });
            await send({ type: 'answerPrompt', kind: 'send', key: other.key, picks: {}, userText: '' });
            assert.equal(errors.length, errorsBefore, 'a cancelled pick is no error');
            const cancelled = await queueAnswerPrompt('send', other.key, {}, '');
            assert.deepEqual(cancelled, { ok: false, error: 'cancelled', cancelled: true });
            setAnswerPromptTarget({ where: async (_q, run) => ({ run }), queue: async (quest, choice, text) => { queued.push([quest, choice.run, text, choice.session]); return { ok: true, where: 'x' }; }, template: () => undefined });
            // Gone from the list: nothing queued.
            const gone = await queueAnswerPrompt('send', 'q9|nothing', {}, '');
            assert.deepEqual(gone, { ok: false, error: 'this answer is no longer listed.' });
            assert.equal(queued.length, 3);
        } finally {
            setAnswerPromptTarget(undefined);
            await send({ type: 'filter', filter: { scope: 'current', selected: [] } });
        }
    });
    test('QAPA-10: an ask open in another window, answered from the editor', async () => {
        const dir = path.join(SANDBOX, 'windows');
        // The asking window publishes its open asks (as a running window does).
        configureWindowRequests(dir, 'w2');
        publishInteractions([{ id: 'ask-77', kind: 'question', run: 'chg1', createdAt: Date.now() - 1000, title: 'Ship tonight?', data: { questions: ['Ship?'] } }, { id: 'md-5', kind: 'mdBrowser', run: 'chg1', createdAt: Date.now() - 2000, title: 'Review', data: {} }] as Json);
        configureWindowRequests(dir, 'me');
        setLiveAsksSource(() => [
            { windowId: 'w2', id: 'ask-77', kind: 'question', title: 'Ship tonight?', quest: QUEST, run: 'chg1', createdAt: Date.now() - 1000, data: { questions: ['Ship?'], choices: [], layout: [] } },
            { windowId: 'w2', id: 'md-5', kind: 'mdBrowser', title: 'Review', quest: QUEST, run: 'chg1', createdAt: Date.now() - 2000, data: { file: 'ideas/x/review.md' } },
        ]);
        try {
            await send({ type: 'tab', tab: 'questions' });
            const s = lastState();
            assert.deepEqual(s.questions.slice(0, 2).map((q: Json) => [q.title, q.open, q.otherWindow, q.run]), [['Ship tonight?', true, true, 'chg1'], ['Review', true, true, 'chg1']], 'open asks first');
            await send({ type: 'select', key: `${QUEST}|q-ask-77` });
            const sel = lastState().selected;
            // The window to bring to the front (vscimpb208): its own id, no live window of the quest replacing it here.
            assert.deepEqual(sel.live, { kind: 'question', windowId: 'w2', mine: false, where: `the window of ${QUEST}`, frontWindow: 'w2', quest: QUEST });
            assert.deepEqual([sel.interaction.id, sel.interaction.kind, sel.interaction.run], ['ask-77', 'question', 'chg1'], 'its card\'s interaction');
            // The card's own message, as the retired user-input panel posted it.
            await send({ type: 'submit', requestId: 'ask-77', text: 'Yes, tonight.' });
            // Carried out in that window, by its own handler.
            configureWindowRequests(dir, 'w2');
            const answered: Array<[string, Json]> = [];
            const revealed: string[] = [];
            assert.equal(takeWindowRequests({ answerAsk: (id, response) => { answered.push([id, response]); return true; }, resumeRun: () => false, revealAsk: (id) => { revealed.push(id); return true; } }), 1);
            assert.equal(answered[0][0], 'ask-77');
            assert.deepEqual([answered[0][1].type, answered[0][1].text, answered[0][1].requestId], ['submit', 'Yes, tonight.', 'ask-77'], 'under the real id');
            // The MD Browser ask: its window brings the document forward.
            configureWindowRequests(dir, 'me');
            await send({ type: 'reveal', id: 'md-5' });
            await tick(30);
            const shown = await showLiveAsk(`${QUEST}|q-md-5`);
            assert.equal(shown.ok, true);
            configureWindowRequests(dir, 'w2');
            takeWindowRequests({ answerAsk: () => false, resumeRun: () => false, revealAsk: (id) => { revealed.push(id); return true; } });
            assert.deepEqual(revealed, ['md-5', 'md-5'], 'by the card\'s Show it and by showLiveAsk');
            configureWindowRequests(dir, 'me');
            assert.deepEqual(answerLiveAsk(`${QUEST}|q-gone`, { type: 'submit', text: 'x' }), { ok: false, message: 'This ask is no longer open; your answer was not sent.' });
        } finally {
            setLiveAsksSource(liveAsksNow);
            configureWindowRequests(undefined, undefined);
        }
    });
    test('QAPA-12: an ask and a decision of another quest', async () => {
        const dir = path.join(SANDBOX, 'windows-12');
        configureWindowRequests(dir, 'w9');
        publishInteractions([{ id: 'ask-q2', kind: 'question', run: 'r9', createdAt: Date.now() - 500, title: 'Other quest asks', data: { requestId: 'ask-q2', questions: ['Go?'] } }] as Json);
        configureWindowRequests(dir, 'me');
        // The filter: this quest only; q1's own question, answered, is the tab's first entry.
        await send({ type: 'filter', filter: { scope: 'current', selected: [] } });
        setLiveAsksSource(() => [
            { windowId: 'w9', id: 'ask-q2', kind: 'question', title: 'Other quest asks', quest: 'q2', run: 'r9', createdAt: Date.now() - 500, data: { requestId: 'ask-q2', questions: ['Go?'], choices: [], layout: [] } },
        ]);
        try {
            await send({ type: 'tab', tab: 'questions' });
            assert.ok(!lastState().questions.some((q: Json) => q.title === 'Other quest asks'), 'outside the filter: not listed by itself');
            showAnswers({ askId: 'ask-q2' });
            await tick(30);
            let st = lastState();
            assert.equal(st.selected.title, 'Other quest asks', 'the ask opened on, not the tab\'s first entry');
            assert.deepEqual(st.selected.live, { kind: 'question', windowId: 'w9', mine: false, where: 'the window of q2', frontWindow: 'w9', quest: 'q2' });
            assert.ok(st.questions.some((q: Json) => q.title === 'Other quest asks' && q.open), 'listed');
            await send({ type: 'tab', tab: 'questions' });
            assert.ok(lastState().questions.some((q: Json) => q.title === 'Other quest asks'), 'still listed while open');
            // Its card's answer goes to its window.
            await send({ type: 'submit', requestId: 'ask-q2', text: 'Go.' });
            assert.deepEqual(answerLiveAsk('q2|q-ask-q2', { type: 'submit', text: 'Again.' }), { ok: true, message: 'Answer sent to its window (q2).' }, 'answerLiveAsk finds it whatever the filter');
            configureWindowRequests(dir, 'w9');
            const answered: Array<[string, Json]> = [];
            assert.equal(takeWindowRequests({ answerAsk: (id, response) => { answered.push([id, response]); return true; }, resumeRun: () => false }), 2);
            assert.deepEqual(answered.map(([id, r]) => [id, r.type, r.text, r.requestId]), [['ask-q2', 'submit', 'Go.', 'ask-q2'], ['ask-q2', 'submit', 'Again.', 'ask-q2']]);
            // Closed: it leaves the list.
            configureWindowRequests(dir, 'me');
            setLiveAsksSource(() => []);
            await send({ type: 'tab', tab: 'questions' });
            st = lastState();
            assert.ok(!st.questions.some((q: Json) => q.title === 'Other quest asks' && q.open), 'no longer open: not kept');
            // A decision of another quest: written into q2's todo file.
            const q2file = path.join(WS, '_ai', 'quests', 'q2', 'todos.q2.todo.yaml');
            fs.writeFileSync(q2file, ['quest: q2', 'todos:', '  - id: oq1_x', '    description: d', '    status: decision-needed', '    decisions:', '      - summary: Which', '        decision_needed: (a) or (b)', ''].join('\n'));
            assert.deepEqual(writeTodoDecision('q2', 'oq1_x', 0, '(b)'), { ok: true });
            assert.match(fs.readFileSync(q2file, 'utf8'), /decision: "?\(b\)"?/);
            assert.match(fs.readFileSync(q2file, 'utf8'), /status: decision-needed/, 'the status stays (pefix1)');
        } finally {
            setLiveAsksSource(liveAsksNow);
            configureWindowRequests(undefined, undefined);
        }
    });

    test('QAPA-11: the old editors\' commands open the matching tab', async () => {
        const { userInteractions } = await import('../../services/userInteractions.js');
        const { showUserInteractions, showInteractionOfItem, userInteractionPanelOpen } = await import('../userInteractionPanel.js');
        const got: Json[] = [];
        const remove = userInteractions.add({ id: 'ap-9', kind: 'approval', run: 'default', queueItemId: 'item-9', createdAt: Date.now(), title: 'Tool approval: tomAi_editFile', data: { toolName: 'tomAi_editFile', inputSummary: 'a.ts' }, respond: (r) => got.push(r) });
        try {
            await send({ type: 'tab', tab: 'answers' });
            // The Waiting-for-you panel's commands: the Questions tab, on the ask.
            showUserInteractions({ focusId: 'ap-9' });
            await tick();
            let s = lastState();
            assert.equal(s.tab, 'questions');
            assert.equal(s.selected.interaction.id, 'ap-9', 'on the ask');
            assert.equal(s.selected.interaction.kind, 'approval');
            assert.equal(userInteractionPanelOpen(), true, 'the panel is the Q&A editor');
            await send({ type: 'tab', tab: 'answers' });
            assert.equal(showInteractionOfItem('item-9'), true);
            await tick();
            assert.equal(lastState().tab, 'questions');
            // Its card answers it here.
            await send({ type: 'approval', id: 'ap-9', approved: true, approveAll: false });
            assert.deepEqual(got, [{ type: 'approval', id: 'ap-9', approved: true, approveAll: false }]);
            // The old Answers command: the Answers tab.
            showAnswers({ tab: 'answers' });
            s = lastState();
            assert.equal(s.tab, 'answers');
        } finally {
            remove();
            await send({ type: 'tab', tab: 'questions' });
        }
    });

    test('QAPA-13: an answer always brings the page forward on it', async () => {
        const { disposeToolLogChannel } = await import('../../utils/toolLog.js');
        const { showStoredAnswer } = await import('../qaPanel-handler.js');
        const lines: string[] = [];
        disposeToolLogChannel();
        const realChannel = stub.window.createOutputChannel;
        stub.window.createOutputChannel = (name: string) => ({ name, appendLine: (l: string) => lines.push(l), append: () => undefined, show: () => undefined, clear: () => undefined, dispose: () => undefined });
        const realCreate = stub.window.createWebviewPanel;
        const created: Json[] = [];
        stub.window.createWebviewPanel = (viewType: string, title: string, show: Json, opts: Json) => { created.push(show); const p = realCreate(viewType, title, show, opts); return p; };
        try {
            // No page: opened beside the user's work, on the answer.
            for (const p of panels()) { p.dispose(); }
            const r1 = await answer({ title: 'Opened', answer: 'One.' });
            await tick(30);
            assert.equal(created.length, 1, 'a page is opened');
            assert.equal(created[0].preserveFocus, true, 'without taking the focus');
            await send({ type: 'ready' });
            assert.equal(lastState().selected.id, r1.id, 'on the answer');
            assert.ok(lines.some((l) => l.includes(`answer stored (${r1.id}) → Answers page opened on it`)), lines.join('\n'));
            assert.ok(lines.some((l) => l.includes(`answer stored (${r1.id}) → USER NOTIFICATIONS told`)));
            // Hidden (a background tab, another group): revealed in its own group, without the focus, on the answer.
            const revealed: Json[] = [];
            page().reveal = (...args: Json[]) => { revealed.push(args); page().visible = true; };
            page().visible = false;
            const r2 = await answer({ title: 'Revealed', answer: 'Two.' });
            await tick(30);
            assert.equal(created.length, 1, 'no second page');
            assert.deepEqual(revealed, [[undefined, true]], 'its own group, preserveFocus');
            assert.equal(lastState().selected.id, r2.id);
            assert.ok(lines.some((l) => l.includes(`answer stored (${r2.id}) → Answers page revealed (it was hidden) on it`)));
            // In view: updated — the new answer listed unread at the top, the selection stays on what the user reads.
            const r3 = await answer({ title: 'Updated', answer: 'Three.' });
            await tick(30);
            assert.equal(lastState().selected.id, r2.id, 'the selection stays');
            assert.deepEqual(lastState().answers.slice(0, 1).map((q: Json) => [q.title, q.unread]), [['Updated', true]]);
            assert.ok(lines.some((l) => l.includes(`answer stored (${r3.id}) → Answers page updated (in view; listed unread)`)));
            // A page that cannot be shown is logged; USER NOTIFICATIONS is told all the same.
            for (const p of panels()) { p.dispose(); }
            stub.window.createWebviewPanel = () => { throw new Error('no editor group'); };
            const before = readNotificationEvents(notificationLogFile()!).filter((e) => e.type === 'answer').length;
            const shown = showStoredAnswer({ ...readAnswer(answersDir()!, r3.id)!, id: 'manual-1' });
            assert.equal(shown, 'failed');
            assert.ok(lines.some((l) => l.includes('answer stored (manual-1) → Answers page could not be shown: no editor group')));
            assert.equal(readNotificationEvents(notificationLogFile()!).filter((e) => e.type === 'answer').length, before + 1, 'the notification went out');
            deleteAnswers(answersDir()!, [r1.id, r2.id, r3.id]);
        } finally {
            stub.window.createWebviewPanel = realCreate;
            if (!panels().some((p: Json) => p.visible)) { showAnswers({ preserveFocus: true }); }
            stub.window.createOutputChannel = realChannel;
            disposeToolLogChannel();
        }
    });

    test('QAPA-14: Delete read and Delete all of the Questions tab', async () => {
        const Q2 = path.join(WS, '_ai', 'quests', 'q2');
        appendQaBlocks(Q2, 'q2', HOST, [
            { id: 'q-a1', kind: 'question', time: '2026-11-20T09:00:00.000Z', host: HOST, title: 'Answered one', questions: ['Left?'] },
            { id: 'q-a1-a', kind: 'answer', time: '2026-11-20T09:01:00.000Z', host: HOST, questionId: 'q-a1', answer: 'left' },
            { id: 'q-u1', kind: 'question', time: '2026-11-21T09:00:00.000Z', host: HOST, title: 'Seen, not answered', questions: ['Up?'] },
        ]);
        const open = { windowId: 'w-other', id: 'live-1', kind: 'question' as const, title: 'Open one', quest: 'q2', run: 'default', createdAt: Date.parse('2026-11-19T09:00:00.000Z'), data: { questions: ['Now?'] } };
        setLiveAsksSource(() => [open]);
        try {
            resetQaPage();
            await send({ type: 'filter', filter: { scope: 'selected', selected: ['q2'] } });
            // No marker: everything not answered is new.
            fs.rmSync(qaReadMarkerFile()!, { force: true });
            await send({ type: 'tab', tab: 'questions' });
            let s = lastState();
            assert.deepEqual(s.questions.map((q: Json) => [q.title, q.isNew]), [
                ['Open one', true], ['q2 decision', false], ['Seen, not answered', true], ['Answered one', false],
            ], 'open first; answered ones and process decisions are read from the start');
            // Newer than what the page showed: unread.
            appendQaBlocks(Q2, 'q2', HOST, [{ id: 'q-n1', kind: 'question', time: new Date(Date.now() + 60_000).toISOString(), host: HOST, title: 'Not seen yet', questions: ['?'] }]);
            // Delete read: the answered one, the process decision and the one seen go; the open ask and the unread one stay.
            await send({ type: 'deleteRead', tab: 'questions' });
            s = lastState();
            assert.deepEqual(s.questions.map((q: Json) => q.title), ['Open one', 'Not seen yet']);
            // Delete all asks first; the open ask stays whatever is chosen.
            warningAnswer = undefined;
            await send({ type: 'deleteAll', tab: 'questions' });
            assert.match(String(warnings[warnings.length - 1][0]), /Delete all 1 questions listed\?/);
            assert.equal(lastState().questions.length, 2, 'cancelled: nothing deleted');
            warningAnswer = 'Delete all';
            await send({ type: 'deleteAll', tab: 'questions' });
            assert.deepEqual(lastState().questions.map((q: Json) => q.title), ['Open one'], 'read or not, gone; the open ask stays');
            // The journal keeps every block; the page leaves them out on this machine (beside the read marker).
            const journal = parseQaJournal(fs.readFileSync(path.join(Q2, qaJournalFileName('q2', HOST)), 'utf8')).map((b: Json) => b.id);
            assert.deepEqual(['q-a1', 'q-u1', 'q-n1'].filter((id) => journal.includes(id)), ['q-a1', 'q-u1', 'q-n1']);
            assert.ok(fs.existsSync(qaDismissalsFile()!) && qaDismissalsFile()!.startsWith(path.join(GS, 'qa-read')));
            // The ask closes: nothing is listed.
            setLiveAsksSource(() => []);
            await send({ type: 'ready' });
            assert.deepEqual(lastState().questions, []);
        } finally {
            setLiveAsksSource(liveAsksNow);
            warningAnswer = undefined;
            await send({ type: 'filter', filter: { scope: 'current', selected: [] } });
        }
    });

    test('QAPA-15: Skip, a queue held on a skipped todo, and Delete todo in the Decisions tab', async () => {
        const file = path.join(WS, '_ai', 'quests', 'q2', 'todos.q2.todo.yaml');
        fs.writeFileSync(file, [
            'quest: q2', 'todos:',
            '  - id: s1_akss-skip', '    title: Skip me', '    status: decision-needed', '    updated: 2026-11-27', '    decisions:', '      - summary: Which', '        decision_needed: "(a) x (b) y"',
            '  - id: s2_akss-delete', '    title: Delete me', '    status: decision-needed', '    updated: 2026-11-26', '    decisions:', '      - summary: What',
            '',
        ].join('\n'));
        const ids = (): string[] => lastState().decisions.map((d: Json) => d.todoId);
        try {
            await send({ type: 'filter', filter: { scope: 'selected', selected: ['q2'] } });
            await send({ type: 'tab', tab: 'decisions' });
            assert.deepEqual(ids(), ['s1_akss-skip', 's2_akss-delete']);
            // Skip: off the list, the todo as it was.
            await send({ type: 'skipDecisions', quest: 'q2', todoId: 's1_akss-skip' });
            assert.deepEqual(ids(), ['s2_akss-delete']);
            assert.equal(findTodoById('q2', 's1_akss-skip')!.status, 'decision-needed', 'the todo stays as it is');
            assert.deepEqual(readQaDismissals().skipped, { 'q2|s1_akss-skip': readQaDismissals().skipped['q2|s1_akss-skip'] });
            // The queue stops at it: back on the list, and it stays there once the queue goes on.
            setHeldDecisionsSource(() => ['q2|s1_akss-skip']);
            await send({ type: 'ready' });
            assert.deepEqual(ids(), ['s1_akss-skip', 's2_akss-delete']);
            assert.deepEqual(unskipHeldDecisions(['q2|s1_akss-skip']), ['q2|s1_akss-skip']);
            setHeldDecisionsSource(() => []);
            await send({ type: 'ready' });
            assert.deepEqual(ids(), ['s1_akss-skip', 's2_akss-delete'], 'no longer skipped');
            assert.deepEqual(unskipHeldDecisions(['q2|s1_akss-skip']), [], 'nothing to bring back');
            // Delete todo asks first; Cancel keeps it.
            warningAnswer = undefined;
            await send({ type: 'deleteTodo', quest: 'q2', todoId: 's2_akss-delete' });
            assert.match(String(warnings[warnings.length - 1][0]), /Delete todo s2_akss-delete\?/);
            assert.ok(findTodoById('q2', 's2_akss-delete'), 'cancelled: kept');
            warningAnswer = 'Delete todo';
            await send({ type: 'deleteTodo', quest: 'q2', todoId: 's2_akss-delete' });
            assert.deepEqual(ids(), ['s1_akss-skip']);
            assert.deepEqual(readTodoFile(file).map((t: Json) => t.id), ['s1_akss-skip']);
            assert.deepEqual(readTodoFile(path.join(WS, '_ai', 'quests', 'q2', 'todos-deleted.q2.todo.yaml')).map((t: Json) => t.id), ['s2_akss-delete'], 'recoverable');
            assert.equal(deleteDecisionTodo('q2', 'nope').ok, false);
            assert.equal(skipTodoDecisions('q2', 'nope').ok, false);
        } finally {
            setHeldDecisionsSource(undefined);
            warningAnswer = undefined;
            await send({ type: 'filter', filter: { scope: 'current', selected: [] } });
            await send({ type: 'tab', tab: 'questions' });
        }
    });

    test('QAPA-16: a suggested prompt\'s Send… and an ask\'s prompt button ask the run and session (needattn2)', async () => {
        const asked: Json[] = [];
        const queued: Json[] = [];
        let pickAnswer: Json = { run: 'r6', session: 'side@r6' };
        setAnswerPromptTarget({
            where: async (quest, run, title) => { asked.push([quest, run, title]); return pickAnswer; },
            queue: async (quest, choice, text) => { queued.push([quest, choice, text]); return { ok: true, where: `run ${choice.run}` }; },
            template: () => undefined,
        });
        try {
            const r = await answer({ title: 'With a prompt', answer: 'Done.', suggestedPrompts: [{ label: 'Next step', text: 'Do the next step.' }] });
            assert.equal(r.ok, true, JSON.stringify(r));
            await send({ type: 'sendSuggestedPrompt', id: r.id, index: 0 });
            assert.deepEqual(asked[0], [QUEST, 'default', 'Send the suggested prompt "Next step"'], 'the answer\'s quest and run preselected');
            assert.deepEqual(queued[0], [QUEST, { run: 'r6', session: 'side@r6' }, 'Do the next step.']);
            // Another quest picked (sendwhere1): queued there.
            pickAnswer = { quest: 'q2', run: 'default' };
            await send({ type: 'sendSuggestedPrompt', id: r.id, index: 0 });
            assert.deepEqual(queued[1], ['q2', { quest: 'q2', run: 'default' }, 'Do the next step.'], 'the quest picked');
            queued.pop();
            // Cancelled: nothing queued.
            pickAnswer = undefined;
            await send({ type: 'sendSuggestedPrompt', id: r.id, index: 0 });
            assert.equal(queued.length, 1);
            // The suggested prompts show Send… beside Copy.
            await send({ type: 'tab', tab: 'answers' });
            await send({ type: 'select', key: r.id });
            assert.deepEqual(lastState().selected.prompts, [{ label: 'Next step', text: 'Do the next step.' }]);
            // An ask's prompt button (a card of this window): asked here, the pick carried to the ask as promptTarget.
            const got: Json[] = [];
            const close = userInteractions.add({
                id: 'ask-p1', kind: 'question', run: 'r2', createdAt: Date.now(), title: 'Go on?',
                data: { requestId: 'ask-p1', questions: ['Go on?'], prompts: [{ label: 'Then review', text: 'Review it.' }] },
                respond: (m: Json) => { got.push(m); },
            } as never);
            pickAnswer = { run: 'r2', session: 'rev@r2', newSession: true };
            await send({ type: 'answers', requestId: 'ask-p1', answers: [], text: 'yes', promptIndex: 0 });
            assert.deepEqual(asked[asked.length - 1], [QUEST, 'r2', 'Answer and queue "Then review"'], 'the ask\'s run preselected');
            assert.deepEqual(got[0].promptTarget, { quest: QUEST, run: 'r2', session: 'rev@r2', newSession: true });
            pickAnswer = undefined;
            await send({ type: 'answers', requestId: 'ask-p1', answers: [], text: 'yes', promptIndex: 0 });
            assert.equal(got.length, 1, 'cancelled at the pick: the ask is not answered');
            await send({ type: 'answers', requestId: 'ask-p1', answers: [], text: 'no prompt' });
            assert.equal(got[1].promptTarget, undefined, 'an answer without a prompt is not asked about');
            close();
        } finally {
            setAnswerPromptTarget(undefined);
        }
    });

    test('QAPA-17: a send shows it was sent, and a repeat of a pending prompt asks first (qasend1)', async () => {
        const queued: Json[] = [];
        const statuses: Record<string, string> = {};
        const confirms: string[] = [];
        let confirmAnswer = false;
        let n = 0;
        setAnswerPromptTarget({
            where: async (_q, run) => ({ run, session: 'chat@' + run }),
            queue: async (quest, choice, text) => { n += 1; queued.push([quest, choice.run, text]); statuses[`i${n}`] = 'pending'; return { ok: true, where: `run ${choice.run}`, itemId: `i${n}` }; },
            template: () => undefined,
            itemStatus: (id) => statuses[id],
            confirm: async (message) => { confirms.push(message); return confirmAnswer; },
        });
        resetQueuedFromAnswers();
        const results = (): Json[] => page().webview.__posted.filter((m: Json) => m.type === 'answerPromptResult');
        try {
            const r = await answer({ title: 'Sent state', answer: 'Done.', suggestedPrompts: [{ label: 'Next', text: 'Do the next step.' }] });
            assert.equal(r.ok, true, JSON.stringify(r));
            await send({ type: 'tab', tab: 'answers' });
            await send({ type: 'filter', filter: { scope: 'current', selected: [] } });
            await send({ type: 'select', key: r.id });
            const key = lastState().selected.key;
            // The result posted to the card: its line, and the words and picks cleared.
            await send({ type: 'answerPrompt', kind: 'send', key, picks: {}, userText: 'go' });
            assert.equal(queued.length, 1);
            const first = results().pop();
            assert.equal(first.requestKey, key);
            assert.equal(first.cardKey, key);
            assert.equal(first.ok, true);
            assert.equal(first.clear, true);
            assert.match(first.line, /^Sent to default \/ chat@default at \d\d:\d\d \(queue item i1\)$/);
            // The same text again while i1 is pending: asked with the exact message; declined, nothing is queued.
            await send({ type: 'answerPrompt', kind: 'send', key, picks: {}, userText: 'go' });
            assert.deepEqual(confirms, ['This prompt is already queued (item i1, pending). Queue it again?']);
            assert.equal(queued.length, 1, 'declined: nothing queued');
            assert.deepEqual([results().pop().ok, results().pop()?.line], [false, undefined], 'the buttons come back, no line');
            // Confirmed: queued again.
            confirmAnswer = true;
            await send({ type: 'answerPrompt', kind: 'send', key, picks: {}, userText: 'go' });
            assert.equal(queued.length, 2);
            // Other words: another prompt, nothing asked.
            await send({ type: 'answerPrompt', kind: 'send', key, picks: {}, userText: 'other words' });
            assert.equal(confirms.length, 2, 'asked only for the identical text');
            assert.equal(queued.length, 3);
            // Once sent, a repeat asks nothing.
            for (const id of Object.keys(statuses)) { statuses[id] = 'sent'; }
            await send({ type: 'answerPrompt', kind: 'send', key, picks: {}, userText: 'go' });
            assert.equal(confirms.length, 2, 'a sent prompt is no repeat');
            assert.equal(queued.length, 4);
            // The suggested prompt: its result names its button and its card, never clears; a pending repeat asks too.
            await send({ type: 'sendSuggestedPrompt', id: r.id, index: 0, key });
            const sug = results().pop();
            assert.deepEqual([sug.requestKey, sug.cardKey, sug.ok, sug.clear], [`suggested:${r.id}:0`, key, true, undefined]);
            assert.match(sug.line, /^Sent to default \/ chat@default at \d\d:\d\d \(queue item i5\)$/);
            confirmAnswer = false;
            await send({ type: 'sendSuggestedPrompt', id: r.id, index: 0, key });
            assert.equal(confirms[2], 'This prompt is already queued (item i5, pending). Queue it again?');
            assert.equal(queued.length, 5, 'declined: nothing queued');
            assert.equal(results().pop().ok, false);
            // A queue without an item (another quest's inbox): the line says where it went.
            assert.equal(sentLine({ run: 'r2' }, new Date(2026, 0, 1, 9, 5), undefined, 'the inbox of quest q2'), 'Sent to r2 / the run\'s queue session at 09:05 (the inbox of quest q2)');
            // A send that throws on the way still gives the card its buttons back.
            setAnswerPromptTarget({ where: async () => { throw new Error('boom'); }, queue: async () => assert.fail('not reached'), template: () => undefined });
            await send({ type: 'answerPrompt', kind: 'details', key, picks: {}, userText: '' });
            assert.deepEqual([results().pop().requestKey, results().pop().ok], [key, false]);
        } finally {
            setAnswerPromptTarget(undefined);
            resetQueuedFromAnswers();
        }
    });
});
