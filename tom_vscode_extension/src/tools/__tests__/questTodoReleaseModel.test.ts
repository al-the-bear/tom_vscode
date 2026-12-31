/* eslint-disable @typescript-eslint/naming-convention -- the todo schema's YAML keys (snake_case) */
/**
 * The todo tools with the release model's keys (tom_todo_model 7, collab_execution 01a_cex5), over the real todo
 * manager in a scratch workspace.
 *
 *   TRM-1 create and update take every key the general tools own, and get / list return them: review, resources (an
 *         older form written in the notation, with a warning), work_analysis, revisioning_mode, guidelines_text,
 *         on_done.finished_prompt, the correlation and reminder fields, product, work_type, on_event, spec, body and
 *         body_type, the status failed, phases on an ordinary group; null / "" removes them
 *   TRM-2 the keys other tools own are refused, naming those tools: group_kind release / release_phase / candidates,
 *         release, release_phase, change_item, processes, ref on update; nothing written
 *   TRM-3 shapes refused: review, revisioning_mode (the old featurebranch values), a short or globbed resource, empty
 *         phases, body without body_type, a malformed on_event, spec.form, a change item not naming a PRM item id
 *         (todo schema 1.1: `tom_uam@1.1.0#CHI-ITEM-12` taken, `tom_uam@1.1.0#3` refused)
 *   TRM-4 get returns what the release-todo and process tools wrote: processes, release_phase, release, change_item
 *   TRM-5 a reference entry: created with id and ref only (refused with other fields, to a missing record, to a
 *         pointer, an id other than the record's); get and list answer the record's fields marked with its quest;
 *         an update of the entry is refused naming the record; a pointer to a deleted record says so
 *   TRM-6 every write raises the todo's events through the writer's one point: a tool update to `failed` routes the
 *         failure and raises its `status` event
 *   TRM-7 a rename rewrites `phases` like `comprised_of`, and the reference entries to the renamed record in every
 *         quest (their ref and id, and what names them in their quest); a transfer of a record to another quest
 *         points its reference entries there
 */

import { describe, test, after } from 'node:test';
import assert from 'node:assert/strict';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import * as yaml from 'yaml';

import { installVscodeStub } from './_vscode-stub.js';

const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'todo-release-model-'));
installVscodeStub({ workspaceFolders: [tmpRoot] });

import * as questTodo from '../../managers/questTodoManager.js';
import { TodoResolver } from '../../utils/todoResolver.js';
import { liveTodoSource } from '../../services/todoResolverLive.js';
import { raiseTodoEvents, setTodoEventPorts } from '../../services/todoEventRunner.js';
import {
    createQuestTodoImpl, getQuestTodoImpl, listQuestTodosImpl, updateQuestTodoImpl,
    type QuestTodoFull, type QuestTodoToolsDeps,
} from '../quest-todo-tools.js';

const questsRoot = path.join(tmpRoot, '_ai', 'quests');
for (const q of ['tom_uam', 'tom_core']) { fs.mkdirSync(path.join(questsRoot, q), { recursive: true }); }

/** As the live store answers a todo (chat-enhancement-tools `toFull`): the record's file form with its source file. */
function full(t: questTodo.QuestTodoRecord): QuestTodoFull {
    return { ...(questTodo.todoJsonOf(t) as Omit<QuestTodoFull, 'sourceFile'>), ...(t.recordQuest ? { recordQuest: t.recordQuest } : {}), sourceFile: t.sourceFile };
}

const deps: QuestTodoToolsDeps = {
    store: {
        listFiles: (q) => questTodo.listTodoFiles(q),
        listTodos: (q) => questTodo.readAllTodos(q).map((t) => ({
            id: t.id, title: t.title, description: t.description, status: t.status as QuestTodoFull['status'],
            ...(t.product ? { product: t.product } : {}), ...(t.ref ? { ref: t.ref } : {}), sourceFile: t.sourceFile,
        })),
        findById: (q, id) => { const t = questTodo.findTodoById(q, id); return t ? full(t) : undefined; },
        create: (q, todo, file) => full(questTodo.createTodoFromJson(q, todo as questTodo.TodoJson, file)),
        update: (q, id, updates) => { const t = questTodo.updateTodoFromJson(q, id, updates as questTodo.TodoJsonUpdates); return t ? full(t) : undefined; },
        move: () => undefined,
        delete: () => false,
    },
    resolvePointer: (q, id) => {
        const res = new TodoResolver(liveTodoSource(questsRoot)).resolve(q, id);
        const findings = res.findings.map((f) => `${f.code}: ${f.message}`);
        if (!res.record) { return { findings }; }
        const record = questTodo.readTodoFile(path.join(questsRoot, res.record.quest, res.record.fileName)).find((t) => t.id === String(res.record!.entry.id));
        return { record: record ? full(record) : undefined, recordQuest: res.record.quest, findings };
    },
};

const parse = (s: string): Record<string, unknown> => JSON.parse(s);
const create = async (quest: string, todo: Record<string, unknown>): Promise<Record<string, unknown>> => parse(await createQuestTodoImpl(deps, { questId: quest, todo: todo as never }));
const update = async (quest: string, id: string, updates: Record<string, unknown>): Promise<Record<string, unknown>> => parse(await updateQuestTodoImpl(deps, { questId: quest, todoId: id, updates: updates as never }));
const get = async (quest: string, id: string): Promise<Record<string, unknown>> => parse(await getQuestTodoImpl(deps, { questId: quest, todoId: id }));
const onDisk = (quest: string, id: string): Record<string, unknown> | undefined => {
    const doc = yaml.parse(fs.readFileSync(path.join(questsRoot, quest, `todos.${quest}.todo.yaml`), 'utf-8')) as { todos: Array<Record<string, unknown>> };
    return doc.todos.find((t) => t.id === id);
};

after(() => fs.rmSync(tmpRoot, { recursive: true, force: true }));

describe('the todo tools with the release model', () => {
    test('TRM-1: every key the general tools own, written and read', async () => {
        const taken = {
            review: 'no_review', work_analysis: 'Extend the handler.', revisioning_mode: 'releasebranch-free',
            guidelines_text: 'Keep the API stable.', origin_correlation_id: 'UAM-alghAb', internal_correlation_id: 'corr-1',
            remind_target: 'tom_uam/default', remind_prompt: 'Look at it.', product: 'tom_uam', work_type: 'none',
            on_event: [{ when: 'status', to: 'failed', action: ['notify'] }],
            spec: { provider: 'tom_core', form: 'negotiation', changeItems: ['tom_core@2.0.0#CHI-ITEM-1'], later: 'kept' },
            body_type: 'text/markdown', body: '# Body\n\nText.',
            on_done: { instructions: 'Report.', finished_prompt: 'Finished.' },
        };
        const created = await create('tom_uam', {
            id: 'w1', description: 'A todo. DONE WHEN done.', status: 'failed', ...taken,
            resources: ['al-the-bear/tom_uam#lib/**', 'named://release/tom_uam@1.1'],
        });
        assert.equal(created.ok, true, String(created.error));
        assert.match(String(created.warning), /al-the-bear\/tom_uam#lib\/\*\* → git:\/\/github\.com\/al-the-bear\/tom_uam#lib\//);
        const read = (await get('tom_uam', 'w1')).todo as Record<string, unknown>;
        for (const [k, v] of Object.entries(taken)) { assert.deepEqual(read[k], v, k); }
        assert.equal(read.status, 'failed');
        assert.deepEqual(read.resources, ['git://github.com/al-the-bear/tom_uam#lib/', 'named://release/tom_uam@1.1']);
        assert.deepEqual(onDisk('tom_uam', 'w1')!.resources, read.resources);
        // phases on an ordinary group
        assert.equal((await create('tom_uam', { id: 'g1', description: 'A group. DONE WHEN done.', status: 'group', comprised_of: ['w1', 'w2'], phases: [['w1'], ['w2']] })).ok, true);
        assert.deepEqual(((await get('tom_uam', 'g1')).todo as Record<string, unknown>).phases, [['w1'], ['w2']]);
        // update, then remove
        const changed = await update('tom_uam', 'w1', { review: 'review', resources: [], work_analysis: '', spec: null, on_event: null });
        assert.equal(changed.ok, true, String(changed.error));
        const after = onDisk('tom_uam', 'w1')!;
        assert.equal(after.review, 'review');
        assert.deepEqual(after.resources, [], 'resources: [] claims nothing and is kept');
        for (const k of ['work_analysis', 'spec', 'on_event']) { assert.equal(k in after, false, k); }
        // listed with its product
        const list = parse(await listQuestTodosImpl(deps, { questId: 'tom_uam' }));
        assert.equal((list.items as Array<Record<string, unknown>>).find((t) => t.id === 'w1')!.product, 'tom_uam');
    });

    test('TRM-2: the keys other tools own are refused, naming them', async () => {
        const cases: Array<[Record<string, unknown>, RegExp]> = [
            [{ group_kind: 'release' }, /tomAi_createReleaseTodo/],
            [{ group_kind: 'release_phase' }, /tomAi_createReleaseTodo/],
            [{ group_kind: 'candidates' }, /candidates tools/],
            [{ release: 'tom_uam@1.1.0' }, /release-todo tools/],
            [{ release_phase: 'gate2' }, /release-todo tools/],
            [{ change_item: 'tom_uam@1.1.0#CHI-ITEM-1' }, /planning tools/],
            [{ processes: [{ process: 'negotiation', status: 'sent' }] }, /tomAi_startProcess.*tomAi_setProcessState.*tomAi_setFlowStatus/],
        ];
        for (const [fields, named] of cases) {
            const c = await create('tom_uam', { id: `x-${Object.keys(fields)[0]}`, description: 'x', ...fields });
            assert.equal(c.ok, false, JSON.stringify(fields));
            assert.match(String(c.error), named);
            const u = await update('tom_uam', 'w1', fields);
            assert.equal(u.ok, false);
            assert.match(String(u.error), named);
        }
        assert.match(String((await update('tom_uam', 'w1', { ref: 'tom_core/k1' })).error), /`ref` is written only when a reference entry is created/);
        assert.equal(onDisk('tom_uam', 'x-group_kind'), undefined, 'nothing written');
    });

    test('TRM-3: shapes refused', async () => {
        const cases: Array<[Record<string, unknown>, RegExp]> = [
            [{ review: 'yes' }, /`review` must be one of review, no_review, default/],
            [{ revisioning_mode: 'featurebranch-strict' }, /releasebranch-strict/],
            [{ resources: ['tom_core'] }, /short form/],
            [{ resources: ['git://github.com/o/r#lib/*.dart'] }, /no globs/],
            [{ phases: [[]] }, /non-empty lists/],
            [{ body: 'x' }, /needs its `body_type`/],
            [{ on_event: [{ when: 'later', action: ['notify'] }] }, /`when` must be one of status, flow, member_added/],
            [{ on_event: [{ when: 'status' }] }, /needs an `action` or `instructions`/],
            [{ spec: { form: 'wish' } }, /spec\.form/],
            [{ spec: { changeItems: ['tom_uam@1.1.0#3'] } }, /spec\.changeItems.*<product>@<version>#<change item id>/],
            [{ spec: { changeItems: ['tom_uam@1.1.0#chi-item-3'] } }, /spec\.changeItems/],
            [{ product: 'Tom UAM' }, /product id/],
        ];
        for (const [fields, why] of cases) {
            const u = await update('tom_uam', 'w1', fields);
            assert.equal(u.ok, false, JSON.stringify(fields));
            assert.match(String(u.error), why);
        }
        // A change item names the PRM's item id (todo schema 1.1).
        const taken = await update('tom_uam', 'w1', { spec: { changeItems: ['tom_uam@1.1.0#CHI-ITEM-12'] } });
        assert.equal(taken.ok, true, String(taken.error));
        assert.deepEqual((onDisk('tom_uam', 'w1')!.spec as Record<string, unknown>).changeItems, ['tom_uam@1.1.0#CHI-ITEM-12']);
        assert.equal((await update('tom_uam', 'w1', { spec: null })).ok, true);
    });

    test('TRM-4: get returns what the release-todo and process tools wrote', async () => {
        const file = path.join(questsRoot, 'tom_uam', 'todos.tom_uam.todo.yaml');
        const doc = yaml.parse(fs.readFileSync(file, 'utf-8'));
        doc.todos.push(
            { id: 'rel', title: 'rel', description: 'x', status: 'group', group_kind: 'release', release: 'tom_uam@1.1.0', product: 'tom_uam', comprised_of: ['ph'],
                processes: [{ process: 'release_cycle', run: 'rel', position: { levels: [{ process: 'release_cycle', phase: 'plan' }] }, history: [{ position: 'plan', at: '2026-12-08' }] }] },
            { id: 'ph', title: 'ph', description: 'x', status: 'group', group_kind: 'release_phase', release_phase: 'gate2', comprised_of: ['c1'] },
            { id: 'c1', title: 'c1', description: 'x', status: 'not-started', change_item: 'tom_uam@1.1.0#CHI-ITEM-3' },
        );
        fs.writeFileSync(file, yaml.stringify(doc));
        questTodo.clearTodoFileCache();
        const rel = (await get('tom_uam', 'rel')).todo as Record<string, unknown>;
        assert.equal(rel.release, 'tom_uam@1.1.0');
        assert.equal(rel.group_kind, 'release');
        assert.equal((rel.processes as Array<Record<string, unknown>>)[0].process, 'release_cycle');
        assert.equal(((await get('tom_uam', 'ph')).todo as Record<string, unknown>).release_phase, 'gate2');
        assert.equal(((await get('tom_uam', 'c1')).todo as Record<string, unknown>).change_item, 'tom_uam@1.1.0#CHI-ITEM-3');
        // A write of other fields keeps them.
        assert.equal((await update('tom_uam', 'c1', { notes: 'n' })).ok, true);
        assert.equal(onDisk('tom_uam', 'c1')!.change_item, 'tom_uam@1.1.0#CHI-ITEM-3');
    });

    test('TRM-5: reference entries', async () => {
        assert.equal((await create('tom_core', { id: 'k1', title: 'The core API', description: 'Core. DONE WHEN done.', status: 'in-progress', product: 'tom_core' })).ok, true);
        const refused: Array<[Record<string, unknown>, RegExp]> = [
            [{ id: 'k1', ref: 'tom_core/k1', status: 'completed' }, /exactly `id` and `ref`; status belong in the record/],
            [{ id: 'other', ref: 'tom_core/k1' }, /id is its record's: write `id: k1`/],
            [{ id: 'nothing', ref: 'tom_core/nothing' }, /does not exist/],
            [{ id: 'k1', ref: 'core' }, /must read `<quest>\/<id>`/],
        ];
        for (const [todo, why] of refused) {
            const c = await create('tom_uam', todo);
            assert.equal(c.ok, false, JSON.stringify(todo));
            assert.match(String(c.error), why);
        }
        const made = await create('tom_uam', { id: 'k1', ref: 'tom_core/k1' });
        assert.equal(made.ok, true, String(made.error));
        assert.deepEqual(onDisk('tom_uam', 'k1'), { id: 'k1', ref: 'tom_core/k1' }, 'exactly id and ref on disk');
        // to a pointer
        assert.match(String((await create('tom_core', { id: 'k1x', ref: 'tom_uam/k1x' })).error), /does not exist/);
        const got = (await get('tom_uam', 'k1')).todo as Record<string, unknown>;
        assert.equal(got.title, 'The core API');
        assert.equal(got.status, 'in-progress');
        assert.equal(got.ref, 'tom_core/k1');
        assert.equal(got.recordQuest, 'tom_core');
        const listed = (parse(await listQuestTodosImpl(deps, { questId: 'tom_uam' })).items as Array<Record<string, unknown>>).find((t) => t.id === 'k1')!;
        assert.deepEqual([listed.title, listed.status, listed.product, listed.recordQuest], ['The core API', 'in-progress', 'tom_core', 'tom_core']);
        const refusedWrite = await update('tom_uam', 'k1', { notes: 'x' });
        assert.equal(refusedWrite.ok, false);
        assert.match(String(refusedWrite.error), /reference entry to tom_core\/k1: write the record instead \(tomAi_updateQuestTodo with questId "tom_core" and todoId "k1"\)/);
        // The record moved to the -deleted sibling: the pointer says so.
        const coreFile = path.join(questsRoot, 'tom_core', 'todos.tom_core.todo.yaml');
        const core = yaml.parse(fs.readFileSync(coreFile, 'utf-8'));
        const gone = core.todos.find((t: { id: string }) => t.id === 'k1');
        core.todos = core.todos.filter((t: { id: string }) => t.id !== 'k1');
        fs.writeFileSync(coreFile, yaml.stringify(core));
        fs.writeFileSync(path.join(questsRoot, 'tom_core', 'todos-deleted.tom_core.todo.yaml'), yaml.stringify({ todos: [{ ...gone, status: 'cancelled' }] }));
        questTodo.clearTodoFileCache();
        const deleted = (await get('tom_uam', 'k1')).todo as Record<string, unknown>;
        assert.match(String((deleted.refFindings as string[])[0]), /^refDeleted: /);
        assert.equal(deleted.status, 'cancelled');
    });

    test('TRM-6: a write raises the todo\'s events', async () => {
        const sent: string[] = [];
        const routed: string[] = [];
        setTodoEventPorts({
            currentRun: () => 'default', unblock: () => undefined, send: (q, r, t) => { sent.push(`${q}/${r}: ${t.split('\n')[0]}`); },
            route: (q, id) => { routed.push(`${q}/${id}`); return [{ quest: q, run: 'quest-master', role: 'quest_master', category: 'quest-master' }]; },
            sendEvent: (t, text) => { sent.push(`${t.quest}/${t.run}: ${text.split('\n')[2]}`); }, log: () => undefined,
        });
        questTodo.setTodoEventHook((q, before, after) => { raiseTodoEvents(q, questTodo.todoFileFormOf(before), questTodo.todoFileFormOf(after)); });
        try {
            assert.equal((await create('tom_uam', { id: 'ev1', description: 'x', on_event: [{ when: 'status', to: 'failed', instructions: 'Replan ev1.' }] })).ok, true);
            assert.equal((await update('tom_uam', 'ev1', { status: 'failed' })).ok, true);
            assert.deepEqual(routed, ['tom_uam/ev1', 'tom_uam/ev1'], 'the failure and the event naming no target');
            assert.deepEqual(sent, [
                'tom_uam/quest-master: An event of the todo `tom_uam/ev1` was raised (status not-started → failed).',
                'tom_uam/quest-master: An event of the todo `tom_uam/ev1` was raised (status not-started → failed).',
            ], 'both routed: no release, the quest master');
        } finally {
            questTodo.setTodoEventHook(undefined);
            setTodoEventPorts(undefined);
        }
    });

    test('TRM-7: rename and transfer rewrite phases and pointers', async () => {
        fs.mkdirSync(path.join(questsRoot, 'tom_specs'), { recursive: true });
        assert.equal((await create('tom_core', { id: 'r1', title: 'the record', description: 'x' })).ok, true);
        assert.equal((await create('tom_uam', { id: 'r1', ref: 'tom_core/r1' })).ok, true);
        assert.equal((await create('tom_uam', { id: 'm1', description: 'x' })).ok, true);
        assert.equal((await create('tom_uam', { id: 'gr', description: 'x', status: 'group', comprised_of: ['r1', 'm1'], phases: [['r1'], ['m1']] })).ok, true);
        // the record renamed in its quest: the pointer and the holder's group follow
        const renamed = questTodo.renameQuestTodo('tom_core', 'r1', 'r2', { committed: new Set() });
        assert.equal(renamed.ok, true, JSON.stringify(renamed));
        assert.deepEqual(onDisk('tom_uam', 'r2'), { id: 'r2', ref: 'tom_core/r2' });
        assert.equal(onDisk('tom_uam', 'r1'), undefined);
        assert.deepEqual([onDisk('tom_uam', 'gr')!.comprised_of, onDisk('tom_uam', 'gr')!.phases], [['r2', 'm1'], [['r2'], ['m1']]]);
        // a member renamed in its own quest: phases follow
        assert.equal(questTodo.renameQuestTodo('tom_uam', 'm1', 'm2', { committed: new Set() }).ok, true);
        assert.deepEqual(onDisk('tom_uam', 'gr')!.phases, [['r2'], ['m2']]);
        // the record transferred to another quest: the pointer points there
        const source = questTodo.questTodoSourcePath('tom_core', 'r2')!;
        const moved = questTodo.moveTodoToDestination(source, 'r2', { kind: 'quest', questId: 'tom_specs' }, 'quest: tom_core');
        assert.equal(moved.ok, true, JSON.stringify(moved));
        assert.deepEqual(onDisk('tom_uam', 'r2'), { id: 'r2', ref: 'tom_specs/r2' });
        assert.equal(((await get('tom_uam', 'r2')).todo as Record<string, unknown>).recordQuest, 'tom_specs');
    });
});
