/**
 * The run state files moved into todos (release_cycles 02b_rcy2): utils/processStateMigration.ts, the format step
 * `process-state-into-todos` (aiFormatMigration.ts) and the fill-in on another machine (services/processStateFillIn.ts).
 *
 *   PM-1  the real state files (copies of this workspace's `_ai/quests/<quest>/config/process-state.*.yaml` in
 *         fixtures/process-state-migration/): a file with a process gives one todo — title, `migrated_from`, status,
 *         a `processes` entry whose `position` is the file's stack unchanged — and moves to `config/migrated/`; a file
 *         without a process gives no todo and moves too
 *   PM-2  the variables: the declared run parameters from this machine's run variable file, the title from
 *         `process-subject`
 *   PM-3  the `default` file: the lane named after the process, the id `proc<n>_<code>-default`, accepted by the
 *         todo schema's id rule
 *   PM-4  queue items linked: by `process-run`, a marker and a process item of the run; another run's, a sent one and
 *         one already linked left alone; an item of the `default` file's process goes to its lane
 *   PM-5  once: a second run does nothing; a file a reconcile brought back moves without a todo
 *   PM-6  the fill-in on a second machine: its variables and its queue items; nothing missing, nothing written
 *   PM-7  the dry run lists every todo it would create (ids not repeated) and writes nothing; the format step lists it
 *   PM-8  an unparsable file stays and blocks nothing; a todo write that fails leaves the file in place, and the
 *         fill-in migrates it at the next start
 */

/* eslint-disable @typescript-eslint/naming-convention -- YAML keys and state file names */

import test, { describe } from 'node:test';
import assert from 'node:assert/strict';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { parse as parseYaml, stringify } from 'yaml';

import { migrateProcessStateFiles, type MigratedStateFile } from '../processStateMigration';
import { fillInMigratedProcesses } from '../../services/processStateFillIn';
import { migrateAiFormats } from '../aiFormatMigration';
import { parseProcessStateStack } from '../processDefinition';
import { positionFromYaml } from '../processStateYaml';
import { buildIdPrefix } from '../idPrefix';

type Json = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any

const FIXTURE = path.join(__dirname, '..', '..', '..', 'src', 'utils', '__tests__', 'fixtures', 'process-state-migration');
const NOW = new Date(2026, 11, 9, 15, 0, 0);
const CODE = buildIdPrefix(NOW);
const HOST = 'hosta';

function tempAi(): string {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'psm-'));
    const ai = path.join(root, '_ai');
    fs.mkdirSync(ai);
    return ai;
}

function copyDir(from: string, to: string): void {
    fs.mkdirSync(to, { recursive: true });
    for (const e of fs.readdirSync(from, { withFileTypes: true })) {
        const a = path.join(from, e.name);
        const b = path.join(to, e.name);
        if (e.isDirectory()) { copyDir(a, b); } else { fs.copyFileSync(a, b); }
    }
}

function write(file: string, text: string): void {
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, text, 'utf8');
}

function todosOf(ai: string, quest: string): Json[] {
    const doc = parseYaml(fs.readFileSync(path.join(ai, 'quests', quest, `todos.${quest}.todo.yaml`), 'utf8')) as Json;
    return doc.todos ?? [];
}

const STATE = (process: string, step = 'plan', completed = false): string => stringify({
    levels: [{ process, phase: 'p1', phaseIteration: 1, step, stepIteration: 2, substep: '', substepIteration: 1, ...(completed ? { completed: true } : {}) }],
    updated: '2026-12-01T10:00:00.000Z',
});

function quest(ai: string, q: string, files: Record<string, string>): void {
    write(path.join(ai, 'quests', q, `todos.${q}.todo.yaml`), `quest: "${q}"\ntodos: []\n`);
    for (const [name, text] of Object.entries(files)) { write(path.join(ai, 'quests', q, 'config', name), text); }
}

function definition(ai: string, id: string, runParameters: string[]): void {
    write(path.join(ai, 'processes', id, `${id}.process.yaml`), stringify({
        id, name: id, summary: '', runParameters,
        phases: [{ id: 'p1', name: 'P1', steps: [{ id: 'plan', name: 'Plan', prompt: 'Plan.' }], gate: { id: 'gate', name: 'Gate', prompt: 'Gate.' } }],
    }));
}

function queueItem(ai: string, name: string, meta: Json, main: Json): string {
    const file = path.join(ai, 'queue', `${HOST}_ws_${name}_q1.normal.entry.queue.yaml`);
    write(file, stringify({ meta: { quest: 'q1', id: name, ...meta }, 'prompt-queue': [{ type: 'main', text: 'x', ...main }] }));
    return file;
}

const migrate = (ai: string, q: string, extra: Partial<Parameters<typeof migrateProcessStateFiles>[0]> = {}): MigratedStateFile[] =>
    migrateProcessStateFiles({ aiRoot: ai, quest: q, hostSlug: HOST, apply: true, now: NOW, ...extra });

describe('the run state files moved into todos', () => {
    test('PSM-1: the real state files', () => {
        const ai = tempAi();
        copyDir(FIXTURE, ai);
        const quests = fs.readdirSync(path.join(ai, 'quests')).sort();
        let withProcess = 0;
        for (const q of quests) {
            const config = path.join(ai, 'quests', q, 'config');
            const before = Object.fromEntries(fs.readdirSync(config).filter((n) => n.endsWith('.yaml')).map((n) => [n, fs.readFileSync(path.join(config, n), 'utf8')]));
            const results = migrate(ai, q);
            const todos = todosOf(ai, q);
            for (const [name, text] of Object.entries(before)) {
                const rel = `config/${name}`;
                const raw = parseYaml(text) as Json;
                const process = raw.levels?.[0]?.process ?? '';
                assert.equal(fs.existsSync(path.join(config, name)), false, `${q}/${rel} left config/`);
                assert.equal(fs.readFileSync(path.join(config, 'migrated', name), 'utf8'), text, `${q}/${rel} kept in config/migrated/ unchanged`);
                const mine = todos.filter((t) => t.migrated_from === rel);
                if (!process) {
                    assert.equal(mine.length, 0, `${q}/${rel}: no process, no todo`);
                    assert.equal(results.find((r) => r.file === rel)?.outcome, 'noProcess');
                    continue;
                }
                withProcess++;
                assert.equal(mine.length, 1, `${q}/${rel}: one todo`);
                const todo = mine[0];
                const run = name === `process-state.${q}.yaml` ? 'default' : name.slice(`process-state.${q}.`.length, -'.yaml'.length);
                assert.match(todo.id, new RegExp(`^proc\\d+_${CODE}-`));
                assert.equal(todo.title, `${process} (run ${run})`);
                assert.equal(todo.status, raw.levels[0].completed === true ? 'completed' : 'in-progress');
                assert.match(todo.notes, /Migrated from config\/process-state\..*by the _ai format migration/);
                assert.equal(todo.processes.length, 1);
                const entry = todo.processes[0];
                assert.deepEqual([entry.process, entry.run], [process, run === 'default' ? process : run]);
                assert.deepEqual(entry.position.levels, raw.levels, `${q}/${rel}: the stack unchanged`);
                assert.deepEqual(positionFromYaml(entry.position).levels, parseProcessStateStack(text).levels);
            }
            if (results.some((r) => r.outcome === 'todo')) {
                assert.match(fs.readFileSync(path.join(ai, 'quests', q, `qa.${HOST}.${q}.md`), 'utf8'), /the run state files moved into todos/);
            }
        }
        assert.equal(withProcess, 7, 'the fixture holds seven runs with a process');
    });

    test('PSM-2: the variables and the title', () => {
        const ai = tempAi();
        definition(ai, 'flow', ['spec-root', 'mode']);
        quest(ai, 'q1', { 'process-state.q1.r1.yaml': STATE('flow') });
        write(path.join(ai, 'chat_variables', `q1.${HOST}.r1.chatvariable.yaml`), stringify({ run: 'r1', custom: { 'spec-root': 'tom_uam/tom_specs', 'process-subject': 'The UAM specification', other: 'x' } }));
        write(path.join(ai, 'chat_variables', `q1.hostb.r1.chatvariable.yaml`), stringify({ run: 'r1', custom: { mode: 'change' } }));
        const [r] = migrate(ai, 'q1');
        assert.deepEqual([r.outcome, r.todoId, r.title, r.variables], ['todo', `proc1_${CODE}-r1`, 'The UAM specification', ['spec-root']]);
        const todo = todosOf(ai, 'q1')[0];
        assert.deepEqual(todo.processes[0].variables, { 'spec-root': 'tom_uam/tom_specs' }, 'declared only, this machine\'s only');
    });

    test('PSM-3: the default file', () => {
        const ai = tempAi();
        write(path.join(ai, 'schemas', 'yaml', 'todo.schema.json'), JSON.stringify({ $defs: { todo: { properties: { id: { pattern: '^(?=.*[a-z])[a-z0-9][a-z0-9_-]*$', description: 'An id (lower case).' } } } } }));
        quest(ai, 'q1', { 'process-state.q1.yaml': STATE('idea_to_todos'), 'process-state.q1.My_Run.yaml': STATE('flow') });
        write(path.join(ai, 'chat_variables', `q1.${HOST}.chatvariable.yaml`), stringify({ custom: { 'process-subject': 'The idea' } }));
        const results = migrate(ai, 'q1');
        const byRun = Object.fromEntries(results.map((r) => [r.run, r]));
        assert.deepEqual([byRun.default.todoId, byRun.default.lane, byRun.default.title], [`proc2_${CODE}-default`, 'idea_to_todos', 'The idea']);
        assert.deepEqual([byRun.My_Run.todoId, byRun.My_Run.lane], [`proc1_${CODE}-my-run`, 'My_Run'], 'lower case, `-` kept');
    });

    test('PSM-4: queue items linked', () => {
        const ai = tempAi();
        quest(ai, 'q1', { 'process-state.q1.r1.yaml': STATE('flow'), 'process-state.q1.yaml': STATE('other') });
        const pr = (process: string, run?: string, extra: Json = {}) => ({ quest: 'q1', ...(run ? { run } : {}), state: { process, phase: 'p1', step: 'plan' }, ...extra });
        const proceed = queueItem(ai, 'a-proceed', { status: 'pending' }, { run: 'r1', 'process-run': pr('flow', 'r1', { proceedId: 'pp1' }) });
        const marker = queueItem(ai, 'b-marker', { status: 'staged' }, { run: 'r1', control: { kind: 'process-move', move: {} } });
        const walk = queueItem(ai, 'c-walk', { status: 'pending' }, { run: 'r1', 'process-item': true });
        queueItem(ai, 'd-other-run', { status: 'pending' }, { run: 'r2', 'process-run': pr('flow', 'r2') });
        queueItem(ai, 'e-sent', { status: 'sent' }, { run: 'r1', 'process-run': pr('flow', 'r1') });
        queueItem(ai, 'f-linked', { status: 'pending' }, { run: 'r1', 'process-run': pr('flow', 'r1', { todoId: 'x1' }) });
        queueItem(ai, 'g-plain', { status: 'pending' }, { run: 'default' });
        const def = queueItem(ai, 'h-default', { status: 'pending' }, { 'process-run': pr('other') });
        const results = migrate(ai, 'q1');
        const r1 = results.find((r) => r.run === 'r1')!;
        const d = results.find((r) => r.run === 'default')!;
        assert.deepEqual(r1.queueItems, ['a-proceed', 'b-marker', 'c-walk']);
        assert.deepEqual(d.queueItems, ['h-default'], 'the default lane\'s plain item stays');
        const main = (f: string): Json => (parseYaml(fs.readFileSync(f, 'utf8')) as Json)['prompt-queue'][0];
        assert.deepEqual([main(proceed)['process-run'].todoId, main(proceed)['process-run'].process, main(proceed)['process-run'].proceedId, main(proceed).run], [r1.todoId, 'flow', 'pp1', 'r1'], 'linked, its lane kept');
        assert.deepEqual([main(marker)['process-run'].todoId, main(marker)['process-run'].state.step, main(marker)['process-run'].run], [r1.todoId, 'plan', 'r1']);
        assert.equal(main(walk)['process-run'].todoId, r1.todoId);
        assert.deepEqual([main(def).run, main(def)['process-run'].run, main(def)['process-run'].todoId], ['other', 'other', d.todoId], 'to the process\'s lane');
    });

    test('PSM-5: once', () => {
        const ai = tempAi();
        quest(ai, 'q1', { 'process-state.q1.r1.yaml': STATE('flow') });
        const [first] = migrate(ai, 'q1');
        const todoFile = path.join(ai, 'quests', 'q1', 'todos.q1.todo.yaml');
        const text = fs.readFileSync(todoFile, 'utf8');
        assert.deepEqual(migrate(ai, 'q1'), [], 'a second run finds nothing');
        assert.equal(fs.readFileSync(todoFile, 'utf8'), text);
        // A reconcile brings the file back.
        write(path.join(ai, 'quests', 'q1', 'config', 'process-state.q1.r1.yaml'), STATE('flow'));
        const [again] = migrate(ai, 'q1');
        assert.deepEqual([again.outcome, again.detail], ['alreadyMigrated', first.todoId]);
        assert.equal(todosOf(ai, 'q1').length, 1, 'no second todo');
        assert.equal(fs.existsSync(path.join(ai, 'quests', 'q1', 'config', 'process-state.q1.r1.yaml')), false, 'moved');
        assert.deepEqual(fs.readdirSync(path.join(ai, 'quests', 'q1', 'config', 'migrated')), ['process-state.q1.r1.yaml'], 'the same text kept once');
    });

    test('PSM-6: the fill-in on a second machine', () => {
        const ai = tempAi();
        definition(ai, 'flow', ['spec-root', 'mode']);
        quest(ai, 'q1', { 'process-state.q1.r1.yaml': STATE('flow') });
        write(path.join(ai, 'chat_variables', `q1.${HOST}.r1.chatvariable.yaml`), stringify({ custom: { 'spec-root': 'a' } }));
        const [r] = migrate(ai, 'q1');
        // The second machine: its own run variables and queue file.
        write(path.join(ai, 'chat_variables', 'q1.hostb.r1.chatvariable.yaml'), stringify({ custom: { 'spec-root': 'b', mode: 'change' } }));
        const item = queueItem(ai, 'z-b', { status: 'pending' }, { run: 'r1', 'process-run': { quest: 'q1', run: 'r1', state: { process: 'flow', phase: 'p1', step: 'plan' } } });
        const filled = fillInMigratedProcesses({ aiRoot: ai, hostSlug: 'hostb', now: NOW });
        assert.deepEqual(filled.filled, [{ quest: 'q1', todoId: r.todoId, variables: ['mode'], queueItems: ['z-b'] }]);
        assert.deepEqual(todosOf(ai, 'q1')[0].processes[0].variables, { 'spec-root': 'a', mode: 'change' }, 'only what it lacked');
        assert.equal((parseYaml(fs.readFileSync(item, 'utf8')) as Json)['prompt-queue'][0]['process-run'].todoId, r.todoId);
        const text = fs.readFileSync(path.join(ai, 'quests', 'q1', 'todos.q1.todo.yaml'), 'utf8');
        assert.deepEqual(fillInMigratedProcesses({ aiRoot: ai, hostSlug: 'hostb', now: NOW }), { filled: [], migrated: [] }, 'nothing missing');
        assert.equal(fs.readFileSync(path.join(ai, 'quests', 'q1', 'todos.q1.todo.yaml'), 'utf8'), text, 'nothing written');
    });

    test('PSM-7: the dry run', () => {
        const ai = tempAi();
        quest(ai, 'q1', { 'process-state.q1.r1.yaml': STATE('flow'), 'process-state.q1.r2.yaml': STATE('flow'), 'process-state.q1.r3.yaml': STATE('') });
        const snapshot = (): string => JSON.stringify(walk(ai));
        const before = snapshot();
        const listed = migrate(ai, 'q1', { apply: false });
        assert.equal(snapshot(), before, 'nothing written');
        assert.deepEqual(listed.map((r) => [r.run, r.outcome, r.todoId ?? null]), [['r1', 'todo', `proc1_${CODE}-r1`], ['r2', 'todo', `proc2_${CODE}-r2`], ['r3', 'noProcess', null]]);
        const format = migrateAiFormats({ aiRoot: ai, hostSlug: HOST, apply: false, merge: () => undefined, root: path.dirname(ai), quests: ['q1'] });
        const step = format.changes.filter((c) => c.step === 'process-state-into-todos').map((c) => c.detail);
        assert.equal(step.length, 3);
        assert.match(step[0], new RegExp(`run r1 \\(flow\\) -> todo proc1_\\p{L}{4}-r1 "flow \\(run r1\\)", lane r1`, 'u'), 'the date code of the run');
        assert.equal(snapshot(), before, 'the format migration\'s dry run writes nothing either');
    });

    test('PSM-8: an unparsable file, a failed write', () => {
        const ai = tempAi();
        quest(ai, 'q1', { 'process-state.q1.bad.yaml': 'levels: [\n  - : :\n', 'process-state.q1.r1.yaml': STATE('flow') });
        const results = migrate(ai, 'q1');
        assert.deepEqual(results.map((r) => [r.run, r.outcome]), [['bad', 'unparsable'], ['r1', 'todo']], 'the unparsable file blocks nothing');
        assert.equal(fs.existsSync(path.join(ai, 'quests', 'q1', 'config', 'process-state.q1.bad.yaml')), true, 'left in place');
        // The format step reports it as a note: it does not stop the stamp.
        const format = migrateAiFormats({ aiRoot: ai, hostSlug: HOST, apply: false, merge: () => undefined, root: path.dirname(ai), quests: ['q1'] });
        assert.equal(format.problems.filter((p) => p.step === 'process-state-into-todos').length, 0);
        assert.equal(format.notes?.filter((p) => p.step === 'process-state-into-todos').length, 1);

        // A todo file that does not parse: the write fails, the state file stays; the next start migrates it.
        const ai2 = tempAi();
        quest(ai2, 'q2', { 'process-state.q2.r1.yaml': STATE('flow') });
        const todoFile = path.join(ai2, 'quests', 'q2', 'todos.q2.todo.yaml');
        fs.writeFileSync(todoFile, 'todos: [\n', 'utf8');
        const [failed] = migrateProcessStateFiles({ aiRoot: ai2, quest: 'q2', hostSlug: HOST, apply: true, now: NOW });
        assert.equal(failed.outcome, 'writeFailed');
        assert.equal(fs.existsSync(path.join(ai2, 'quests', 'q2', 'config', 'process-state.q2.r1.yaml')), true, 'left for the next start');
        fs.writeFileSync(todoFile, 'quest: q2\ntodos: []\n', 'utf8');
        const next = fillInMigratedProcesses({ aiRoot: ai2, hostSlug: HOST, now: NOW });
        assert.deepEqual(next.migrated.map((r) => [r.outcome, r.todoId]), [['todo', `proc1_${CODE}-r1`]]);
        assert.equal(fs.existsSync(path.join(ai2, 'quests', 'q2', 'config', 'migrated', 'process-state.q2.r1.yaml')), true);
    });
});

/** Every file below `dir` with its text. */
function walk(dir: string): Record<string, string> {
    const out: Record<string, string> = {};
    for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
        const p = path.join(dir, e.name);
        if (e.isDirectory()) { Object.assign(out, walk(p)); } else { out[p] = fs.readFileSync(p, 'utf8'); }
    }
    return out;
}
