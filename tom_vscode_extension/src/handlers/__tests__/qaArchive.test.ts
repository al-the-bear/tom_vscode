/**
 * The Q&A editor's NA Archive and TODO Archive (relevt2; utils/qaArchive.ts, services/attentionStore.ts,
 * managers/suggestedTodoStore.ts, services/qaArchiveReminders.ts, handlers/qaPanel-handler.ts), driven through the
 * vscode stub in a sandbox of its own (HOME there: the store is `<sandbox>/home/.tom/attention`; a quest `q1` with its
 * suggestion file).
 *
 *   QARH-1 Archive of a Needs attention item: the picker offers the reminders in the user's order; the one picked is
 *          the item's mark; it leaves Needs attention (and its new count) for the NA Archive; a cancelled picker
 *          changes nothing; a `wait` item is never archived
 *   QARH-2 the NA Archive's order: no reminder first, then the next reminder first; Change reminder sets a new one;
 *          Restore puts it back on Needs attention at once
 *   QARH-3 the reminder: due, the item is back on Needs attention, new again (the tab's counter), with one USER
 *          NOTIFICATIONS entry (a second look adds none); the timer's next look is the next reminder (between 1 s and
 *          15 min)
 *   QARH-4 Archive of a suggested todo: it leaves Suggested todos for the TODO Archive (its mark a note line of the
 *          store); Add todo would not carry the line; at its reminder it is back; an answer's suggested todo is refused
 *   QARH-5 an archived item stays past the store's 30 days; a remote page's archive picks in the page
 *
 * An archived entry keeps its own options (qaarcfull1):
 *
 *   QARH-6 the archived rows carry every field of the live ones (a Needs attention item: actions, taken-up todos,
 *          source, answer; a suggestion: reason, origin, actions), plus the archive mark
 *   QARH-7 an archived Needs attention item's actions, by the live tab's messages: its answer is recorded (the answer
 *          file a script reads) and closes it — out of the archive, no mark on the closed item, no reminder fires for
 *          it; the editor's Send to quest master leaves it open and archived; Dismiss closes it without its mark
 *   QARH-8 an archived suggestion: an entry action that does not end it (Copy) keeps it archived; added or dismissed,
 *          its archive line goes with it and no reminder brings it back
 *   (A waiting `mode: wait` item is never archived — QARH-1 — so no waiting call is answered from the archive.)
 *
 *   QARH-9 the window links (qawinlink1): a Needs attention row names the quest it comes from and the one its
 *          `queueTodo` action goes into, a suggestion's the quest that filed it and the one it is for; resolved, the
 *          live windows are linked, the same in the archive; a `bringToFront` naming a quest without a window opens
 *          its workspace file (a quest without one is told)
 */

import { describe, test, after } from 'node:test';
import assert from 'node:assert/strict';
import * as fs from 'fs';
import * as path from 'path';

const EXT = path.resolve(__dirname, '..', '..', '..');
const SANDBOX = fs.realpathSync(fs.mkdtempSync(path.join(EXT, '..', '..', '..', 'ztmp', 'vscode_extension_270101_relevt2_qa-')));
const WS = path.join(SANDBOX, 'ws');
const GS = path.join(SANDBOX, 'global-storage');
const QUEST = 'q1';
fs.mkdirSync(path.join(SANDBOX, '.tom'), { recursive: true });
fs.writeFileSync(path.join(SANDBOX, '.tom', 'tom_root.yaml'), 'root: true\n');
fs.mkdirSync(path.join(WS, '_ai', 'quests', QUEST), { recursive: true });
fs.writeFileSync(path.join(WS, '_ai', 'quests', QUEST, `overview.${QUEST}.md`), '# Q1\n');
fs.mkdirSync(path.join(WS, '.tom'), { recursive: true });
fs.mkdirSync(GS, { recursive: true });
process.env.HOME = path.join(SANDBOX, 'home');
process.env.USERPROFILE = process.env.HOME;
fs.mkdirSync(process.env.HOME, { recursive: true });

import { installVscodeStub } from '../../tools/__tests__/_vscode-stub.js';

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Json = any;
/** What the reminder picker was offered, and the label it answers (undefined: cancelled). */
const offered: string[][] = [];
let pickLabel: string | undefined;
const vs = installVscodeStub({
    workspaceFolders: [WS],
    methodOverrides: {
        showInformationMessage: async () => undefined,
        showWarningMessage: async () => undefined,
    },
});
const stub = vs.stub as Json;
stub.workspace.workspaceFile = { fsPath: path.join(WS, `${QUEST}.code-workspace`), scheme: 'file' };
stub.window.showQuickPick = async (items: Json): Promise<Json> => {
    const rows = (await items) as Json[];
    offered.push(rows.map((r) => r.label));
    return rows.find((r) => r.label === pickLabel);
};

import { setExtensionPath } from '../handler_shared.js';
import { configureAnswersStore } from '../../services/userAnswersStore.js';
import { configureNotificationLog } from '../../services/notificationLog.js';
import { archiveEntry, initQaPanel, runQaEntryAction, showAnswers, suggestedArchiveRows, suggestedRows, withWindowLinks } from '../qaPanel-handler.js';
import { handleBringToFrontMessage, openQuestWindow } from '../windowFront.js';
import { attentionArchiveRows, attentionRows, setAttentionActionTarget } from '../qaAttention.js';
import type { EntryActionPorts } from '../entryActionRunner.js';
import * as store from '../../services/attentionStore.js';
import { archiveSuggestedTodo, dismissSuggestedTodo, fileSuggestedTodo, listSuggestedTodos, addRecordOf, markSuggestionAdded } from '../../managers/suggestedTodoStore.js';
import { nextCheckDelay, releaseDueQaReminders, MAX_CHECK_MS, MIN_CHECK_MS } from '../../services/qaArchiveReminders.js';
import type { NotificationDraft } from '../../services/notificationLog.js';
import type { PageHost } from '../../utils/pageHost.js';
import { archiveMark, REMINDER_CHOICES } from '../../utils/qaArchive.js';
import { registerLiveHostPorts } from '../hostPortsLive.js';
registerLiveHostPorts();

setExtensionPath(EXT);
configureAnswersStore(GS, () => path.join(WS, '_ai'));
const LOG = path.join(GS, 'notifications.jsonl');
configureNotificationLog(LOG, { windowId: 'w-test', quest: () => QUEST, run: () => 'default', who: () => ({ kind: 'agent' }) } as never);
const context = { subscriptions: [] as Array<{ dispose(): void }>, extensionPath: EXT, globalStorageUri: { fsPath: GS } };
initQaPanel(context as never);
after(() => {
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

function scriptItem(id: string, created: string, extra: Record<string, unknown> = {}): void {
    fs.mkdirSync(store.attentionItemsDir(), { recursive: true });
    fs.writeFileSync(path.join(store.attentionItemsDir(), `${id}.json`), JSON.stringify({
        version: 1, id, created, source: { host: 'bigbeast', script: 'tom_ci' }, title: `Item ${id}`, text: 'Look.', mode: 'notify', actions: [], ...extra,
    }));
}
const ids = (rows: Json[]): string[] => rows.map((r) => r.id);
const item = (id: string): Json => JSON.parse(fs.readFileSync(path.join(store.attentionItemsDir(), `${id}.json`), 'utf8'));
const labels = REMINDER_CHOICES.map((c) => c.label);

describe('the NA Archive and the TODO Archive', () => {
    test('QARH-1: Archive of a Needs attention item', async () => {
        const now = Date.now();
        scriptItem('a1', new Date(now - 60_000).toISOString());
        scriptItem('w1', new Date(now - 30_000).toISOString(), { mode: 'wait' });
        showAnswers({ tab: 'attention' });
        await send({ type: 'ready' });
        assert.deepEqual(ids(lastState().attention), ['a1']);
        pickLabel = undefined;
        await send({ type: 'archiveAttention', id: 'a1' });
        assert.deepEqual(offered.pop(), labels, 'the reminders in the user\'s order');
        assert.equal(item('a1').archived, undefined, 'cancelled: nothing changed');
        pickLabel = '2 h';
        await send({ type: 'archiveAttention', id: 'a1' });
        const mark = item('a1').archived;
        assert.ok(mark?.remindAt, 'the mark with its reminder');
        assert.ok(Math.abs(Date.parse(mark.remindAt) - Date.parse(mark.at) - 2 * 3_600_000) < 1000, 'two hours on');
        const s = lastState();
        assert.deepEqual(ids(s.attention), [], 'off Needs attention');
        assert.deepEqual(ids(s.naArchive), ['a1'], 'in the NA Archive');
        assert.deepEqual([s.counts.attention, s.counts.naArchive], [0, 1]);
        assert.equal(await archiveEntry('attention', 'w1'), false, 'someone waits on it: never archived');
        assert.equal(item('w1').archived, undefined);
    });

    test('QARH-2: order, Change reminder, Restore', async () => {
        const now = Date.now();
        scriptItem('a2', new Date(now - 50_000).toISOString());
        scriptItem('a3', new Date(now - 40_000).toISOString());
        pickLabel = 'No reminder';
        await send({ type: 'archiveAttention', id: 'a2' });
        pickLabel = '1 h';
        await send({ type: 'archiveAttention', id: 'a3' });
        await send({ type: 'tab', tab: 'naArchive' });
        assert.deepEqual(ids(lastState().naArchive), ['a2', 'a3', 'a1'], 'no reminder, then 1 h, then 2 h');
        pickLabel = '4 weeks';
        await send({ type: 'changeReminder', tab: 'naArchive', key: 'a3' });
        assert.deepEqual(ids(lastState().naArchive), ['a2', 'a1', 'a3'], 'a3 now last');
        await send({ type: 'restoreArchived', tab: 'naArchive', key: 'a2' });
        assert.equal(item('a2').archived, undefined);
        assert.deepEqual(ids(lastState().naArchive), ['a1', 'a3']);
        assert.ok(ids(lastState().attention).includes('a2'), 'back on Needs attention');
    });

    test('QARH-3: the reminder', async () => {
        const drafts: NotificationDraft[] = [];
        const at = (ms: number) => ({ quests: () => [QUEST], now: () => new Date(Date.now() + ms), changed: () => undefined, emit: (d: NotificationDraft[]) => { drafts.push(...d); } });
        assert.equal(nextCheckDelay([item('a1').archived, item('a3').archived], new Date()), MAX_CHECK_MS, 'two hours away: looked at again in 15 min');
        const soonMark = { at: new Date().toISOString(), remindAt: new Date(Date.now() + 5 * 60_000).toISOString() };
        assert.ok(Math.abs(nextCheckDelay([soonMark], new Date()) - 5 * 60_000) < 1000, 'five minutes away: then');
        assert.equal(nextCheckDelay([item('a1').archived], new Date(Date.parse(item('a1').archived.remindAt) + 1)), MIN_CHECK_MS, 'due: at once');
        assert.equal(nextCheckDelay([], new Date()), MAX_CHECK_MS);
        assert.deepEqual(releaseDueQaReminders(at(60 * 60_000)), { attention: [], suggestions: [] }, 'not due after one hour');
        const r = releaseDueQaReminders(at(2 * 3_600_000 + 60_000));
        assert.deepEqual(r.attention, ['a1']);
        assert.equal(drafts.length, 1);
        assert.match(drafts[0].user!.title, /^Reminder — back in Needs attention: Item a1$/);
        assert.deepEqual(releaseDueQaReminders(at(2 * 3_600_000 + 120_000)).attention, [], 'once');
        const back = item('a1');
        assert.equal(back.archived, undefined);
        assert.ok(back.reminded);
        store.markAttentionSeen(new Date(Date.now() - 1000).toISOString());
        await send({ type: 'tab', tab: 'questions' });
        const s = lastState();
        assert.ok(ids(s.attention).includes('a1'));
        assert.ok(s.attention.find((x: Json) => x.id === 'a1').isNew, 'new again');
        assert.ok(s.counts.attention >= 1, 'counted');
        assert.equal(ids(s.attention)[0], 'a1', 'on top: it came to the tab last');
    });

    test('QARH-4: a suggested todo', async () => {
        const filed = fileSuggestedTodo(QUEST, { id: 'sug1_aaaa-do-it', title: 'Do it', description: 'It.\n\nDONE WHEN done.', status: 'not-started', priority: 'low' }, { quest: QUEST, run: 'default' }, 'useful');
        assert.ok(filed.ok);
        await send({ type: 'tab', tab: 'suggested' });
        assert.deepEqual(ids(lastState().suggested), ['sug1_aaaa-do-it']);
        pickLabel = 'Tomorrow 06:00';
        await send({ type: 'archiveSuggested', key: `s|${QUEST}|sug1_aaaa-do-it` });
        let s = lastState();
        assert.deepEqual(ids(s.suggested), [], 'off Suggested todos');
        assert.deepEqual(ids(s.todoArchive), ['sug1_aaaa-do-it'], 'in the TODO Archive');
        assert.equal(s.counts.todoArchive, 1);
        const stored = fs.readFileSync(path.join(WS, '_ai', 'quests', QUEST, `todos-suggested.${QUEST}.todo.yaml`), 'utf8');
        assert.match(stored, /\[qa-archive \S+ \S+\]/, 'the mark, a note line of the store');
        const e = listSuggestedTodos([QUEST], 'open')[0];
        assert.ok(e.archive?.remindAt);
        assert.doesNotMatch(JSON.stringify(addRecordOf(e)), /qa-archive/, 'Add todo would not carry it');
        const due = Date.parse(e.archive!.remindAt!) - Date.now() + 1000;
        const r = releaseDueQaReminders({ quests: () => [QUEST], now: () => new Date(Date.now() + due), changed: () => undefined, emit: () => undefined });
        assert.deepEqual(r.suggestions, [`${QUEST}/sug1_aaaa-do-it`]);
        await send({ type: 'tab', tab: 'todoArchive' });
        s = lastState();
        assert.deepEqual(ids(s.todoArchive), []);
        assert.deepEqual(ids(s.suggested), ['sug1_aaaa-do-it'], 'back');
        assert.equal(await archiveEntry('suggestion', 'a|answer-1|0'), false, 'an answer\'s suggested todo is refused');
    });

    test('QARH-5: kept past 30 days; a remote page picks in the page', async () => {
        scriptItem('old', new Date(Date.now() - 40 * 86_400_000).toISOString(), { archived: { at: new Date(Date.now() - 39 * 86_400_000).toISOString() } });
        scriptItem('old2', new Date(Date.now() - 40 * 86_400_000).toISOString());
        store.pruneAttentionStore();
        assert.ok(fs.existsSync(path.join(store.attentionItemsDir(), 'old.json')), 'archived: kept');
        assert.ok(!fs.existsSync(path.join(store.attentionItemsDir(), 'old2.json')), 'the other pruned');
        scriptItem('r1', new Date().toISOString());
        const picked: Json[] = [];
        const remote = {
            origin: { kind: 'remote', deviceName: 'phone' }, post: () => true, notify: () => undefined,
            pick: async (req: Json) => { picked.push(req.items.map((i: Json) => i.label)); return req.items.find((i: Json) => i.label === '3 days'); },
            input: async () => undefined, confirm: async () => false,
        } as unknown as PageHost;
        offered.length = 0;
        assert.equal(await archiveEntry('attention', 'r1', remote), true);
        assert.deepEqual(picked, [labels], 'the page\'s own picker');
        assert.equal(offered.length, 0, 'no VS Code quick pick');
        const m = item('r1').archived;
        assert.ok(Math.abs(Date.parse(m.remindAt) - Date.parse(m.at) - 3 * 86_400_000) < 2 * 3_600_000);
    });

    /** Stubbed entry-action ports: what an action asked for, recorded. */
    function stubPorts(done: string[]): EntryActionPorts {
        return {
            runInTerminal: (a) => { done.push(`run ${a.command}`); },
            copy: async (text) => { done.push(`copy ${text}`); },
            where: async (quest, run) => ({ quest, run } as never),
            queuePrompt: async (quest, _choice, text) => { done.push(`prompt ${quest}: ${text.split('\n')[0]}`); return { ok: true, where: `${quest}/quest-master` }; },
            queueTodo: async () => ({ ok: true, where: 'x' }),
            askInstruction: async () => 'Look at it.',
            who: () => ({ window: 'w-test', host: 'mbp' }),
            windowQuest: () => QUEST,
        };
    }
    const inTwoDays = (): Date => new Date(Date.now() + 2 * 86_400_000);
    const mark = (): ReturnType<typeof archiveMark> => archiveMark(REMINDER_CHOICES.find((c) => c.label === 'Tomorrow 06:00')!, new Date());
    const closed = (id: string): Json => JSON.parse(fs.readFileSync(path.join(store.attentionClosedDir(), `${id}.json`), 'utf8'));
    const noReminders = (): Json => releaseDueQaReminders({ quests: () => [QUEST], now: inTwoDays, changed: () => undefined, emit: () => undefined });

    test('QARH-6: the archived rows carry every live field', () => {
        const actions = [{ id: 'ok', label: 'OK', kind: 'answer' }, { id: 'c', label: 'Copy it', kind: 'copy', command: 'echo 1' }];
        scriptItem('f1', new Date().toISOString(), { source: { host: 'mbp', quest: QUEST, run: 'r2', script: 'tom_ci', cwd: '/x' }, actions, todos: ['t9'] });
        const live = attentionRows().find((r) => r.id === 'f1')!;
        assert.ok(live && live.actions.length >= 2 && live.todos?.length === 1);
        assert.ok(store.archiveAttentionItem('f1', mark()));
        const arc = attentionArchiveRows().find((r) => r.id === 'f1')! as unknown as Json;
        assert.deepEqual(Object.keys(arc).filter((k) => k !== 'archived').sort(), Object.keys(live).sort(), 'the same fields, plus its mark');
        for (const k of ['actions', 'todos', 'source', 'textHtml', 'title', 'mode']) { assert.deepEqual(arc[k], (live as Json)[k], k); }
        assert.ok(arc.archived?.at);
        const filed = fileSuggestedTodo(QUEST, { id: 'sug6_aaaa-rows', title: 'Rows', description: 'R.\n\nDONE WHEN r.', status: 'not-started', priority: 'low' }, { quest: QUEST, run: 'default', todo: 'origin1' }, 'a reason', new Date(), [{ id: 'cp', label: 'Copy', kind: 'copy', command: 'echo r' }] as never);
        assert.ok(filed.ok);
        const liveS = suggestedRows([QUEST]).find((r) => r.id === 'sug6_aaaa-rows')!;
        assert.ok(archiveSuggestedTodo(QUEST, 'sug6_aaaa-rows', mark()).ok);
        const arcS = suggestedArchiveRows([QUEST]).find((r) => r.id === 'sug6_aaaa-rows')!;
        assert.deepEqual(Object.keys(arcS).filter((k) => k !== 'archived').sort(), Object.keys(liveS).sort());
        for (const k of ['reason', 'origin', 'actions', 'descriptionHtml', 'source']) { assert.deepEqual(arcS[k], liveS[k], k); }
    });

    test('QARH-7: an archived Needs attention item\'s actions', async () => {
        const done: string[] = [];
        setAttentionActionTarget(stubPorts(done));
        try {
            scriptItem('g1', new Date().toISOString(), { source: { host: 'mbp', quest: QUEST }, actions: [{ id: 'ok', label: 'OK', kind: 'answer' }] });
            scriptItem('g2', new Date().toISOString(), { source: { host: 'mbp', quest: QUEST }, actions: [] });
            scriptItem('g3', new Date().toISOString(), { source: { host: 'mbp', quest: QUEST }, actions: [] });
            for (const id of ['g1', 'g2', 'g3']) { assert.ok(store.archiveAttentionItem(id, mark())); }
            await send({ type: 'tab', tab: 'naArchive' });
            assert.ok(ids(lastState().naArchive).includes('g1'));
            // Its answer, by the live tab's message: recorded for the script, the item closed and out of the archive.
            await send({ type: 'attentionAction', id: 'g1', action: 'ok' });
            assert.equal(JSON.parse(fs.readFileSync(path.join(store.attentionAnswersDir(), 'g1.json'), 'utf8')).action, 'ok', 'the answer a script reads');
            assert.ok(!fs.existsSync(path.join(store.attentionItemsDir(), 'g1.json')), 'closed');
            assert.equal(closed('g1').archived, undefined, 'its mark went with it');
            assert.ok(!ids(lastState().naArchive).includes('g1'), 'out of the archive');
            // The editor's Send to quest master does not end it: still open, still archived.
            const master = attentionArchiveRows().find((r) => r.id === 'g2')!.actions.find((a) => a.kind === 'sendToQuestMaster')!;
            await send({ type: 'attentionAction', id: 'g2', action: master.id });
            assert.ok(done.some((d) => d.startsWith(`prompt ${QUEST}:`)), `sent: ${done.join(' | ')}`);
            assert.ok(item('g2').archived, 'still archived');
            assert.ok(ids(lastState().naArchive).includes('g2'));
            // Dismiss from the archive: closed without its mark.
            await send({ type: 'attentionDismiss', id: 'g3' });
            assert.equal(closed('g3').archived, undefined);
            const r = noReminders();
            assert.ok(!r.attention.includes('g1') && !r.attention.includes('g3'), 'no reminder for the ended ones');
            assert.ok(r.attention.includes('g2'), 'the open one still comes back');
        } finally {
            setAttentionActionTarget(undefined);
        }
    });

    test('QARH-8: an archived suggestion', async () => {
        const done: string[] = [];
        setAttentionActionTarget(stubPorts(done));
        try {
            const file = (name: string): string => path.join(WS, '_ai', 'quests', QUEST, `${name}.${QUEST}.todo.yaml`);
            for (const id of ['sug8_aaaa-copy', 'sug8_aaab-add', 'sug8_aaac-dismiss']) {
                assert.ok(fileSuggestedTodo(QUEST, { id, title: id, description: 'S.\n\nDONE WHEN s.', status: 'not-started', priority: 'low' }, { quest: QUEST, run: 'default' }, undefined, new Date(), [{ id: 'cp', label: 'Copy', kind: 'copy', command: 'echo s' }] as never).ok);
                assert.ok(archiveSuggestedTodo(QUEST, id, mark()).ok);
            }
            const copied = await runQaEntryAction('suggested', `s|${QUEST}|sug8_aaaa-copy`, 'cp');
            assert.equal(copied.ok, true, copied.message);
            assert.deepEqual(done, ['copy echo s']);
            assert.ok(suggestedArchiveRows([QUEST]).some((r) => r.id === 'sug8_aaaa-copy'), 'Copy keeps it archived');
            assert.ok(markSuggestionAdded(QUEST, 'sug8_aaab-add', 'q1_added').ok);
            assert.ok(dismissSuggestedTodo(QUEST, 'sug8_aaac-dismiss', 'no').ok);
            const added = fs.readFileSync(file('todos-suggested-archived'), 'utf8');
            const dismissed = fs.readFileSync(file('todos-suggested-deleted'), 'utf8');
            const block = (text: string, id: string): string => {
                const from = text.indexOf(`id: ${id}`);
                const to = text.indexOf('- id:', from + 1);
                return text.slice(from, to < 0 ? undefined : to);
            };
            assert.doesNotMatch(block(added, 'sug8_aaab-add'), /qa-archive/, 'added: its archive line went');
            assert.doesNotMatch(block(dismissed, 'sug8_aaac-dismiss'), /qa-archive/, 'dismissed: its archive line went');
            const r = noReminders();
            assert.ok(!r.suggestions.includes(`${QUEST}/sug8_aaab-add`) && !r.suggestions.includes(`${QUEST}/sug8_aaac-dismiss`));
            assert.ok(r.suggestions.includes(`${QUEST}/sug8_aaaa-copy`), 'the one still archived comes back');
        } finally {
            setAttentionActionTarget(undefined);
        }
    });

    test('QARH-9: the window links', async () => {
        const live = new Date().toISOString();
        const ctx = {
            ownWindowId: 'w-test', ownQuest: QUEST, now: Date.now(),
            states: [{ windowId: 'w-test', activeQuest: QUEST, heartbeat: live }, { windowId: 'w-core', activeQuest: 'tom_core', heartbeat: live }, { windowId: 'w-build', activeQuest: 'build_tom', heartbeat: live }],
        };
        const links = withWindowLinks(ctx);
        scriptItem('wl1', new Date().toISOString(), { source: { host: 'mbp', quest: 'tom_core' }, actions: [{ id: 'q', label: 'Queue', kind: 'queueTodo', todo: 'build_tom/t1' }] });
        const row = attentionRows().find((r) => r.id === 'wl1')!;
        assert.deepEqual(row.windowSpec, { fromQuest: 'tom_core', concernsQuest: 'build_tom' });
        assert.deepEqual(links(row).windowLinks, [{ role: 'from', quest: 'tom_core', windowId: 'w-core' }, { role: 'concerns', quest: 'build_tom', windowId: 'w-build' }]);
        assert.ok(store.archiveAttentionItem('wl1', mark()));
        assert.deepEqual(links(attentionArchiveRows().find((r) => r.id === 'wl1')!).windowLinks.map((l) => l.windowId), ['w-core', 'w-build'], 'the same in the archive');
        assert.ok(fileSuggestedTodo(QUEST, { id: 'sug9_aaaa-links', title: 'Links', description: 'L.\n\nDONE WHEN l.', status: 'not-started', priority: 'low' }, { quest: 'tom_core', run: 'default' }).ok);
        const sug = suggestedRows([QUEST]).find((r) => r.id === 'sug9_aaaa-links')! as Json;
        assert.deepEqual(sug.windowSpec, { fromQuest: 'tom_core', concernsQuest: QUEST });
        assert.deepEqual(links(sug).windowLinks, [{ role: 'from', quest: 'tom_core', windowId: 'w-core' }], 'its own quest is this window: no concerns link');
        // The page state carries them.
        await send({ type: 'tab', tab: 'suggested' });
        assert.ok(Array.isArray(lastState().suggested.find((r: Json) => r.id === 'sug9_aaaa-links').windowLinks));

        // A quest without an open window: its workspace opened; none there, the user is told.
        const opened: string[] = [];
        const aiRoot = path.join(WS, '_ai');
        fs.mkdirSync(path.join(aiRoot, 'quests', 'tom_uam'), { recursive: true });
        fs.writeFileSync(path.join(aiRoot, 'quests', 'tom_uam', 'tom_uam.code-workspace'), '{}');
        assert.equal(await openQuestWindow('tom_uam', aiRoot, async (f) => { opened.push(f); }), true);
        assert.deepEqual(opened, [path.join(aiRoot, 'quests', 'tom_uam', 'tom_uam.code-workspace')]);
        assert.equal(await openQuestWindow('nope', aiRoot, async (f) => { opened.push(f); }), false);
        const asked: string[] = [];
        assert.equal(await handleBringToFrontMessage({ type: 'bringToFront', windowId: '', quest: 'tom_uam' }, async () => { asked.push('bring'); return true; }, async (q) => { asked.push(`open ${q}`); return true; }), true);
        assert.deepEqual(asked, ['open tom_uam'], 'no window: the quest\'s workspace');
        await handleBringToFrontMessage({ type: 'bringToFront', windowId: 'w-core' }, async (w) => { asked.push(`bring ${w}`); return true; }, async () => true);
        assert.equal(asked.pop(), 'bring w-core');
    });
});
