/* eslint-disable @typescript-eslint/naming-convention -- the todo schema's YAML keys (snake_case) */
/**
 * Add todo of a suggested todo (sugtodos1; handlers/todoAddFlow.ts, handlers/todoPlacement.ts, the Q&A handler's
 * Suggested todos tab), with the vscode stub's QuickPick and input boxes answered as a person would.
 *
 *   SGA-1 the id box: the suggested id prefilled; an id the quest has (archived included) is refused and the box
 *         stays; the button puts in a fresh date code; hiding it cancels, nothing written
 *   SGA-2 as it is: filed under the chosen id in the quest's file, `filed_by` kept, `[suggested by <origin>]` in its
 *         notes; the origin todo's notes name it
 *   SGA-3 into an id group: numbered after the group's last todo below 999, placed before its finalizer
 *   SGA-4 into a group todo: a member of the picked one (only offered when the quest has group todos)
 *   SGA-5 into a new group todo: its id (date code appended) and title asked; created with the todo as its member
 *   SGA-6 under a new prefix: the prefix asked, numbered from 1; the first id keeps no rename stub (never committed)
 *   SGA-7 the Q&A tab: the suggestion is listed (with origin and description), Add todo marks it added with the final
 *         id; Dismiss asks a reason and moves it to the -deleted sibling; an answer's suggested todo is listed and added
 *         through the same sequence, marked added in the answer
 *   SGA-8 (sugcheck1) every accepted suggestion can be added: the qtnewform1 record (refused by Add todo on 2026-12-16:
 *         its references read back with an undefined `type`) is added; a stored suggestion carrying every field the
 *         store and the reader own (filed_by, created, updated, deleted, archived, _extra, the note lines, a timestamp
 *         due) is added, none of them in the todo
 *   SGA-9 (sugcheck1) a stored suggestion Add todo cannot create (one stored before the check): the tab marks it with the
 *         reason; Add todo opens its file at the record with the reason instead of the pickers, nothing written; the
 *         same for an answer's suggested todo (its answer file)
 */

import test, { describe, after } from 'node:test';
import assert from 'node:assert/strict';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';

import { parseDocument, type YAMLSeq } from 'yaml';

import { installVscodeStub } from '../../tools/__tests__/_vscode-stub.js';

const SANDBOX = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'suggested-add-')));
const WS = path.join(SANDBOX, 'ws');
const GS = path.join(SANDBOX, 'global-storage');
const Q = 'qa';
const O = 'qb';
fs.mkdirSync(path.join(SANDBOX, '.tom'), { recursive: true });
fs.writeFileSync(path.join(SANDBOX, '.tom', 'tom_root.yaml'), 'root: true\n');
fs.mkdirSync(path.join(WS, '.tom'), { recursive: true });
fs.mkdirSync(GS, { recursive: true });

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Json = any;
const inputs: Array<string | undefined> = [];
const vs = installVscodeStub({ workspaceFolders: [WS] });
const stub = vs.stub as Json;
stub.window.showInputBox = async () => inputs.shift();
stub.workspace.workspaceFile = { fsPath: path.join(WS, `${Q}.code-workspace`), scheme: 'file' };

import * as questTodo from '../../managers/questTodoManager.js';
import { addTodoWithPickers, type AddTodoResult } from '../todoAddFlow.js';
import { fileSuggestedTodo, listSuggestedTodos, suggestionFilePath } from '../../managers/suggestedTodoStore.js';
import { addSuggestedTodoOfQuest, addTodoOfAnswer, dismissSuggestion, suggestedRows } from '../qaPanel-handler.js';
import { configureAnswersStore, answersDir } from '../../services/userAnswersStore.js';
import { WsPaths } from '../../utils/workspacePaths.js';
import { answerFilePath, readAnswer, writeAnswer, type UserAnswer } from '../../utils/userAnswers.js';
import { buildIdPrefix } from '../../tools/id-prefix-tools.js';
import { registerLiveHostPorts } from '../hostPortsLive.js';

// The live services and tools reach the handlers through their ports (a todo written refreshes the panels).
registerLiveHostPorts();

const QFILE = path.join(WS, '_ai', 'quests', Q, `todos.${Q}.todo.yaml`);
const seed = (file: string, id: string, extra: Record<string, unknown> = {}): void => {
    questTodo.createTodoFromJsonInFile(file, { id, title: `T ${id}`, description: 'x', status: 'not-started', ...extra } as never);
};
seed(QFILE, 'grp1_alaa-one');
seed(QFILE, 'grp2_alaa-two');
seed(QFILE, 'grp999_alaa-final');
seed(QFILE, 'gtodo_alaa', { status: 'group', comprised_of: ['grp1_alaa-one'] });
seed(path.join(WS, '_ai', 'quests', Q, `todos-archived.${Q}.todo.yaml`), 'old_alaa-archived', { status: 'completed' });
seed(path.join(WS, '_ai', 'quests', O, `todos.${O}.todo.yaml`), 'qb1_alaa-origin');
configureAnswersStore(GS, () => WsPaths.aiRoot);
after(() => { configureAnswersStore(undefined, undefined); fs.rmSync(SANDBOX, { recursive: true, force: true }); });

const ORIGIN = { quest: O, run: 'r1', todo: 'qb1_alaa-origin', at: '2026-12-14T20:00+01:00' };
const tick = (ms = 10): Promise<void> => new Promise((r) => setTimeout(r, ms));
const boxes = (): Json[] => stub.window.__inputBoxes as Json[];
const lastBox = (): Json => boxes()[boxes().length - 1];

/** Answer the placement picker with the item whose `placement` is `kind`, then each later QuickPick with `later`. */
function picks(kind: string, ...later: Array<(items: Json[]) => Json>): void {
    const queue = [(items: Json[]) => items.find((i) => i.placement === kind), ...later];
    stub.window.showQuickPick = async (items: Json[]) => (queue.shift() ?? (() => undefined))(await items);
}

/** Run the sequence for `todo`, accepting the id box with `id` (default the suggested one). */
async function add(todo: Record<string, unknown>, id?: string): Promise<AddTodoResult> {
    const running = addTodoWithPickers({ quest: Q, todo, filedBy: ORIGIN });
    await tick();
    lastBox().__accept(id);
    return running;
}

/** Write `raw` into the open suggestion file as it is (a suggestion stored before the check, or by hand). */
function storeRaw(raw: Record<string, unknown>): void {
    const doc = parseDocument(fs.readFileSync(suggestionFilePath(Q), 'utf8'));
    (doc.get('todos', true) as YAMLSeq).add(doc.createNode(raw));
    fs.writeFileSync(suggestionFilePath(Q), doc.toString());
}

const record = (id: string): Record<string, unknown> => ({ id, title: `Do ${id}`, description: `The **${id}** work.`, notes: 'from a walk' });

describe('Add todo of a suggested todo', () => {
    test('SGA-1: the id box', async () => {
        picks('asIs');
        const running = addTodoWithPickers({ quest: Q, todo: record('sug1_alaa-x'), filedBy: ORIGIN });
        await tick();
        const box = lastBox();
        assert.equal(box.value, 'sug1_alaa-x');
        assert.equal(box.buttons.length, 1, 'the fresh date code button');
        box.__accept('old_alaa-archived');
        await tick();
        assert.match(String(box.validationMessage), /already has a todo old_alaa-archived/);
        assert.equal(box.visible, true, 'an id the quest has keeps the box open');
        box.value = 'sug1_alaa-x';
        box.__button();
        assert.equal(box.value, `sug1_${buildIdPrefix(new Date())}-x`, 'a fresh date code');
        box.hide();
        assert.deepEqual(await running, { ok: false, cancelled: true });
        assert.equal(questTodo.findTodoById(Q, 'sug1_alaa-x'), undefined, 'nothing written');
    });

    test('SGA-2: as it is', async () => {
        picks('asIs');
        const r = await add(record('sug2_alaa-x'), 'sug2_alnv-x');
        assert.equal(r.ok, true, JSON.stringify(r));
        const t = questTodo.findTodoById(Q, 'sug2_alnv-x')!;
        assert.equal(t.sourceFile, `todos.${Q}.todo.yaml`);
        assert.deepEqual(questTodo.todoFileFormOf(t).filed_by, ORIGIN);
        assert.equal(t.notes, 'from a walk\n[suggested by qb/qb1_alaa-origin]');
        assert.match(String(questTodo.findTodoById(O, 'qb1_alaa-origin')!.notes), /\[suggested todo added to qa as sug2_alnv-x\]/);
    });

    test('SGA-3: into an id group', async () => {
        picks('idGroup', (items) => items.find((i) => i.option?.prefix === 'grp'));
        const r = await add(record('sug3_alaa-group'));
        assert.equal(r.ok, true, JSON.stringify(r));
        assert.equal((r as { todoId: string }).todoId, 'grp3_alaa-group');
        const ids = questTodo.readTodoFile(QFILE).map((t) => t.id);
        assert.ok(ids.indexOf('grp3_alaa-group') === ids.indexOf('grp999_alaa-final') - 1, `before the finalizer: ${ids.join(', ')}`);
    });

    test('SGA-4: into a group todo', async () => {
        picks('groupTodo', (items) => items.find((i) => i.groupId === 'gtodo_alaa'));
        const r = await add(record('sug4_alaa-member'));
        assert.equal(r.ok, true, JSON.stringify(r));
        assert.deepEqual(questTodo.findTodoById(Q, 'gtodo_alaa')!.comprisedOf, ['grp1_alaa-one', 'sug4_alaa-member']);
    });

    test('SGA-5: into a new group todo', async () => {
        picks('newGroupTodo');
        inputs.push('newgrp', 'The new group');
        const r = await add(record('sug5_alaa-first'));
        assert.equal(r.ok, true, JSON.stringify(r));
        const group = questTodo.readAllTodos(Q).find((t) => t.id.startsWith('newgrp_'))!;
        assert.equal(group.id, `newgrp_${buildIdPrefix(new Date())}`);
        assert.equal(group.title, 'The new group');
        assert.deepEqual(group.comprisedOf, ['sug5_alaa-first']);
    });

    test('SGA-6: under a new prefix', async () => {
        picks('newPrefix');
        inputs.push('fresh');
        const r = await add(record('sug6_alaa-prefixed'));
        assert.equal(r.ok, true, JSON.stringify(r));
        assert.equal((r as { todoId: string }).todoId, 'fresh1_alaa-prefixed');
        assert.ok(questTodo.findTodoById(Q, 'fresh1_alaa-prefixed'));
        assert.equal(questTodo.findTodoById(Q, 'sug6_alaa-prefixed'), undefined, 'no rename stub for an id never committed');
    });

    test('SGA-7: the Q&A tab', async () => {
        assert.equal(fileSuggestedTodo(Q, record('sug7_alaa-tab'), ORIGIN, 'seen in qb').ok, true);
        assert.equal(fileSuggestedTodo(Q, record('sug8_alaa-gone'), ORIGIN).ok, true);
        const answer: UserAnswer = {
            id: 'ans1', at: '2026-12-14T21:00:00.000Z', windowId: 'w', quest: O, run: 'r1', title: 'An answer', answer: 'x',
            suggestedPrompts: [], suggestedTodos: [{ quest: Q, todo: record('sug9_alaa-answer') }], read: false, filedBy: { quest: O, run: 'r1' },
        } as unknown as UserAnswer;
        writeAnswer(answersDir()!, answer);
        const rows = suggestedRows([Q]);
        const row = rows.find((r) => r.id === 'sug7_alaa-tab')!;
        assert.deepEqual([row.key, row.source, row.quest, row.title, row.reason], [`s|${Q}|sug7_alaa-tab`, 'suggestion', Q, 'Do sug7_alaa-tab', 'seen in qb']);
        assert.deepEqual(row.origin, { quest: O, run: 'r1', todo: 'qb1_alaa-origin' });
        assert.match(String(row.descriptionHtml), /<strong>sug7_alaa-tab<\/strong>/);
        const fromAnswer = rows.find((r) => r.id === 'sug9_alaa-answer')!;
        assert.deepEqual([fromAnswer.key, fromAnswer.source, fromAnswer.answerId], ['a|ans1|0', 'answer', 'ans1']);
        assert.deepEqual(suggestedRows([Q], 'gone').map((r) => r.id), ['sug8_alaa-gone'], 'the search narrows them');
        // Add todo of the suggestion: marked added with the final id.
        picks('asIs');
        const adding = addSuggestedTodoOfQuest(Q, 'sug7_alaa-tab');
        await tick();
        lastBox().__accept();
        assert.equal((await adding)?.ok, true);
        assert.ok(questTodo.findTodoById(Q, 'sug7_alaa-tab'));
        assert.deepEqual(listSuggestedTodos([Q], 'added').map((e) => [e.todo.id, e.addedAs]), [['sug7_alaa-tab', 'sug7_alaa-tab']]);
        // Dismiss with a reason.
        inputs.push('not needed');
        assert.equal(await dismissSuggestion(`s|${Q}|sug8_alaa-gone`), true);
        assert.deepEqual(listSuggestedTodos([Q], 'dismissed').map((e) => [e.todo.id, e.dismissedReason]), [['sug8_alaa-gone', 'not needed']]);
        // An answer's suggested todo through the same sequence.
        picks('asIs');
        const fromAnswerAdd = addTodoOfAnswer('ans1', 0);
        await tick();
        lastBox().__accept();
        assert.equal((await fromAnswerAdd)?.ok, true);
        assert.equal(readAnswer(answersDir()!, 'ans1')!.suggestedTodos[0].addedId, 'sug9_alaa-answer');
        assert.deepEqual(suggestedRows([Q]).map((r) => r.id), [], 'nothing left to review');
    });

    test('SGA-8: every accepted suggestion can be added', async () => {
        const qtnewform1 = {
            id: 'qtnewform1_alph-new-todo-form-leaks-previous-todo', title: 'TODOS panel: the new-todo form leaks', priority: 'high', tags: ['todo-panel', 'bug'],
            description: 'WHAT HAPPENS: the form copies the shown todo.', references: [{ path: 'tom_ai/vscode/tom_vscode_extension/media/questTodoPanel/main.js' }],
        };
        assert.equal(fileSuggestedTodo(Q, qtnewform1, ORIGIN, 'The form still leaks.').ok, true);
        picks('asIs');
        const adding = addSuggestedTodoOfQuest(Q, qtnewform1.id);
        await tick();
        lastBox().__accept();
        const r = await adding;
        assert.equal(r?.ok, true, JSON.stringify(r));
        assert.deepEqual(questTodo.todoFileFormOf(questTodo.findTodoById(Q, qtnewform1.id))!.references, [{ path: qtnewform1.references[0].path }], 'as the file holds it: the path, no key without a value');
        // Stored with every field the store and the reader own (as a suggestion stored, dismissed and restored would be).
        storeRaw({
            id: 'sug10_alaa-owned', description: 'Owned fields.', status: 'not-started', due: '2026-12-20T09:00:00+01:00',
            created: '2026-12-01', updated: '2026-12-02', deleted: '2026-12-03', archived: '2026-12-04',
            notes: 'Kept.\n[suggestion] why\n[dismissed 2026-12-03] later', references: [{ path: 'a.md' }],
            filed_by: { quest: 'qb', todo: 'qb1_alaa-origin' },
        });
        const row = suggestedRows([Q]).find((x) => x.id === 'sug10_alaa-owned')!;
        assert.equal(row.addProblem, undefined, 'nothing to mark');
        picks('asIs');
        const owned = addSuggestedTodoOfQuest(Q, 'sug10_alaa-owned');
        await tick();
        lastBox().__accept();
        assert.equal((await owned)?.ok, true);
        const t = questTodo.todoFileFormOf(questTodo.findTodoById(Q, 'sug10_alaa-owned')) as Record<string, unknown>;
        assert.equal(t.due, '2026-12-20');
        assert.equal(t.notes, 'Kept.\n[suggested by qb/qb1_alaa-origin]');
        assert.notEqual(t.created, '2026-12-01', 'its own creation date');
        assert.equal((t._extra as Record<string, unknown> | undefined)?.deleted, undefined);
        assert.equal((t._extra as Record<string, unknown> | undefined)?.archived, undefined);
    });

    test('SGA-9: a stored suggestion that cannot be added', async () => {
        storeRaw({ id: 'sug11_alaa-bad', title: 'Bad one', description: 'Stored before the check.', status: 'not-started', blocked_until: ['tom_core 1.0'] });
        const row = suggestedRows([Q]).find((x) => x.id === 'sug11_alaa-bad')!;
        assert.match(String(row.addProblem), /blocked_until/);
        vs.spies.clear();
        let picked = 0;
        stub.window.showQuickPick = async () => { picked++; return undefined; };
        const boxesBefore = boxes().length;
        const r = await addSuggestedTodoOfQuest(Q, 'sug11_alaa-bad');
        assert.equal(r?.ok, false);
        assert.equal(picked + boxes().length - boxesBefore, 0, 'no picker opened');
        assert.equal(questTodo.findTodoById(Q, 'sug11_alaa-bad'), undefined, 'nothing written');
        const warned = vs.spies.byMethod('window.showWarningMessage').map((c) => String(c.args[0]));
        assert.ok(warned.some((m) => m.includes('sug11_alaa-bad cannot be added as it is') && m.includes('blocked_until')), JSON.stringify(warned));
        const shown = vs.spies.byMethod('window.showTextDocument');
        assert.equal(shown.length, 1, 'its file opened');
        assert.equal((shown[0].args[0] as Json).uri?.fsPath ?? (shown[0].args[0] as Json).fileName, suggestionFilePath(Q));
        // An answer's suggested todo: its answer file.
        const answer = {
            id: 'ans2', at: '2026-12-16T09:00:00.000Z', windowId: 'w', quest: O, run: 'r1', title: 'Bad suggestion', answer: 'x',
            suggestedPrompts: [], suggestedTodos: [{ quest: Q, todo: { id: 'sug12_alaa-bad', description: 'x', blocked_until: ['nope'] } }], read: false,
        } as unknown as UserAnswer;
        writeAnswer(answersDir()!, answer);
        assert.match(String(suggestedRows([Q]).find((x) => x.id === 'sug12_alaa-bad')!.addProblem), /blocked_until/);
        vs.spies.clear();
        assert.equal((await addTodoOfAnswer('ans2', 0))?.ok, false);
        const opened = vs.spies.byMethod('window.showTextDocument');
        assert.equal((opened[0].args[0] as Json).uri?.fsPath ?? (opened[0].args[0] as Json).fileName, answerFilePath(answersDir()!, 'ans2'));
        assert.equal(readAnswer(answersDir()!, 'ans2')!.suggestedTodos[0].addedId, undefined);
    });
});
