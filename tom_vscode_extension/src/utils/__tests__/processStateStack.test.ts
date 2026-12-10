/**
 * The process state as a stack of levels (src/utils/processDefinition.ts,
 * ProcessStateStack; src/utils/processRepository.ts), and its conversion by the
 * `_ai` format migration (aiFormatMigration.ts, format version 2).
 *
 *   PS-1 an older, flat state file reads as a stack of its one level; the position is the same
 *   PS-2 a stack is written as `levels`; the top level is the position, and writing the position
 *        keeps the levels below it
 *   PS-3 the migration rewrites a flat file as a stack (its `updated` kept), leaves a stack alone, lists it
 *        in a dry run without writing, and stamps format version 2; a second run lists nothing. The file
 *        starts where a format version 10 `_ai` has it (the quest folder's top) and ends in `config/`
 *   PS-4 every reader sees the same position before and after the conversion (after it, in the todo the process
 *        moved to, format versions 9 and 14): the repository, the chat
 *        variables (processVariableValues) and the system prompt's *Current process* (processContextBlock)
 */

import test, { describe } from 'node:test';
import assert from 'node:assert/strict';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { parse, stringify } from 'yaml';

import { ProcessRepository } from '../processRepository.js';
import {
    parseProcessState,
    parseProcessStateStack,
    processContextBlock,
    processVariableValues,
    stringifyProcessDefinition,
    stringifyProcessStateStack,
    type ProcessDefinition,
    type ProcessState,
} from '../processDefinition.js';
import { migrateAiFormats } from '../aiFormatMigration.js';
import { positionFromYaml, positionToYaml } from '../processStateYaml.js';
import { AI_FORMAT_VERSION, readAiFormatStamp } from '../aiFormatVersion.js';

const FLAT = `process: demo
phase: phase1
phaseIteration: 2
step: work
stepIteration: 3
substep: ""
substepIteration: 1
decision: true
stepIterations:
  phase: phase1
  phaseIteration: 2
  steps:
    work: 2
updated: 2026-11-05T16:08:44.593Z
`;

const DEF: ProcessDefinition = {
    id: 'demo', name: 'Demo', summary: '',
    phases: [{ id: 'phase1', name: 'Phase 1', description: 'the phase', repeatable: true, steps: [{ id: 'work', name: 'Work', repeatable: true }], gate: { id: 'gate', name: 'Gate' } }],
};

function workspace() {
    const ai = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'process-stack-')), '_ai');
    fs.mkdirSync(path.join(ai, 'quests', 'qa', 'config'), { recursive: true });
    fs.mkdirSync(path.join(ai, 'processes', 'demo'), { recursive: true });
    fs.writeFileSync(path.join(ai, 'processes', 'demo', 'demo.process.yaml'), stringifyProcessDefinition(DEF));
    fs.writeFileSync(path.join(ai, 'processes', 'demo', 'demo.md'), 'Demo process');
    const file = path.join(ai, 'quests', 'qa', 'config', 'process-state.qa.yaml');
    // Where an `_ai` of format version 10 has it: the quest folder's top level.
    const v10File = path.join(ai, 'quests', 'qa', 'process-state.qa.yaml');
    const repo = new ProcessRepository(path.join(ai, 'processes'), path.join(ai, 'quests'));
    return { ai, file, v10File, repo };
}

const migrate = (ai: string, apply: boolean) =>
    migrateAiFormats({ aiRoot: ai, hostSlug: 'mbp', apply, merge: () => undefined, today: '2026-11-05' });

const EXPECTED: ProcessState = {
    process: 'demo', phase: 'phase1', phaseIteration: 2, step: 'work', stepIteration: 3, substep: '', substepIteration: 1,
    completed: false, decision: true, stepIterations: { phase: 'phase1', phaseIteration: 2, steps: { work: 2 } },
};

describe('process state stack', () => {
    test('PSS-1: a flat file is a stack of one level', () => {
        assert.deepEqual(parseProcessStateStack(FLAT), { levels: [EXPECTED] });
        assert.deepEqual(parseProcessState(FLAT), EXPECTED);
        assert.deepEqual(parseProcessState('levels: []\n'), parseProcessState(''), 'an empty stack is the empty state');
    });

    test('PSS-2: a state file\'s stack round-trips through a todo entry\'s position', () => {
        const below: ProcessState = { ...EXPECTED, process: 'outer', decision: undefined, stepIterations: undefined };
        delete below.decision; delete below.stepIterations;
        // The fixture state files (a flat one and a stack): what the old files held is what the entry keeps.
        for (const text of [FLAT, stringifyProcessStateStack({ levels: [below, EXPECTED] }, '2026-11-05T00:00:00.000Z')]) {
            const levels = parseProcessStateStack(text).levels;
            const position = positionToYaml(levels, { queuedBy: 'item-1' });
            const raw = parse(stringify({ processes: [{ process: 'demo', position }] })) as { processes: Array<{ position: unknown }> };
            assert.deepEqual(positionFromYaml(raw.processes[0].position), { levels, queuedBy: 'item-1' });
            assert.equal((position as { levels: unknown[] }).levels.length, levels.length, 'every level kept');
        }
    });

    test('PSS-3: the migration converts flat files', () => {
        const { ai, file, v10File } = workspace();
        fs.writeFileSync(v10File, FLAT);
        const dry = migrate(ai, false);
        assert.ok(dry.changes.some((c) => c.quest === 'qa' && c.step === 'process-state'));
        assert.ok(dry.changes.some((c) => c.quest === 'qa' && c.step === 'default-run'), 'the dry run lists the steps after the move');
        assert.equal(fs.readFileSync(v10File, 'utf8'), FLAT, 'a dry run writes nothing');
        migrate(ai, true);
        assert.equal(fs.existsSync(v10File), false, 'moved into config/');
        // Format version 9 then moves the process off `default` into a run named after it: the stack goes there,
        // and format version 14 keeps that file in config/migrated/ (its process in a todo).
        const raw = parse(fs.readFileSync(path.join(path.dirname(file), 'migrated', path.basename(file).replace(/\.yaml$/, '.demo.yaml')), 'utf8'));
        assert.equal(raw.levels.length, 1);
        assert.equal(raw.updated, '2026-11-05T16:08:44.593Z', 'the time the position was set stays');
        assert.equal(readAiFormatStamp(ai)?.version, AI_FORMAT_VERSION);
        assert.equal(AI_FORMAT_VERSION >= 2, true, 'the stack is format version 2');
        assert.deepEqual(migrate(ai, false).changes, [], 'nothing left to migrate');
    });

    test('PSS-4: every reader sees the same position', () => {
        const { ai, file, repo } = workspace();
        fs.writeFileSync(file, FLAT);
        const read = () => {
            // Before the migration the position is the `default` run's; after it, the run it moved to (format version 9).
            // After it, format version 14: the todo carrying the process (its `processes` entry).
            const todoFile = path.join(path.dirname(path.dirname(file)), 'todos.qa.todo.yaml');
            const todo = fs.existsSync(todoFile) ? parse(fs.readFileSync(todoFile, 'utf8')).todos.find((t: { migrated_from?: string }) => t.migrated_from) : undefined;
            const stack = todo ? positionFromYaml(todo.processes[0].position).levels : parseProcessStateStack(fs.readFileSync(file, 'utf8')).levels;
            const state = stack[stack.length - 1];
            const def = repo.list().find((e) => e.id === 'demo')!.definition!;
            return { state, vars: processVariableValues(def, state, 'Demo process'), context: processContextBlock(def, state, 'Demo process') };
        };
        const before = read();
        migrate(ai, true);
        const after = read();
        assert.deepEqual(after, before);
        assert.equal(after.vars.step, 'work');
        assert.match(after.context, /Work/);
    });
});
