/**
 * Processes: the definition (`<id>.process.yaml`), its validation, the state a
 * quest is in, the moves between states and what the system prompt is told
 * (src/utils/processDefinition.ts).
 *
 *   PD-1  a valid definition parses; gate and post-gate are steps of their phase, in that order
 *   PD-2  validation names every problem with its path: missing gate, duplicate ids,
 *         unknown keys, todos outside a post-gate, maxIterations without repeatable
 *   PD-3  choosing a process / phase / step starts at the first phase / step / sub-step, iteration 1
 *   PD-4  a new iteration of a repeatable phase or step restarts what is inside it; going back
 *         one iteration only corrects the number; a non-repeatable level stays at 1; maxIterations caps
 *   PD-5  the role of the current step: the sub-step's, else its step's
 *   PD-6  a state that no longer fits the definition is repaired to the nearest valid one
 *   PD-7  the chat-variable values and the system-prompt block; empty without a process
 *   PD-8  applying a change request (the tool's input): names checked, iterations set, errors reported
 *   PD-9  writing a definition and a state file reads back the same; a broken state file is the empty state
 *   PD-11 the role a move sets: the role the new step names; `default` when the process is cleared;
 *         nothing when the position did not change or the step names no role
 *   PD-12 the `prompt` field on phase, step, gate, post-gate and sub-step: accepted, written back,
 *         a process variable of its level
 *   PD-13 the moves offered at each position: proceed (runs it; on to the next position, or at a decision
 *         point to the decision after it), skip, back; at a decision "Decide…" and its options — go on
 *         (gate passed after a gate, finish the process at the end), gate failed, a repeat of every
 *         repeatable level ending there (capped by maxIterations) — then back; each with its target
 *   PD-18 the decision flag: written as `decision` and read back (an older file's `ran` reads as it),
 *         dropped by every move and every change of position, kept by a change that leaves the position
 *   PD-20 a gate's onFail: a failed gate goes back to that step of its phase, else the gate runs again;
 *         validated (a step of the phase, only on a gate), written back, in the schema; the context block
 *         says a decision is the user's
 *   PD-21 a step's iteration is remembered within its phase iteration: a failed gate going back enters its
 *         target at the next iteration, the steps after it too when they are re-entered, Back returns to the
 *         iteration a step was at; a non-repeatable step stays at 1; the record is dropped when the phase
 *         or its iteration changes, repaired with the state, and written to and read from the state file
 *   PD-23 the rule for working in a process is in the block only while a process runs (not with none, not when finished);
 *   PD-14 a finished process: the completed flag is written and read back, only "back" (reopen) is
 *         offered, and any other change clears it
 *   PD-15 a gate can always be run again: its iteration counts up although it is not marked repeatable
 *   PD-16 sessions: a phase, step or sub-step may name the session it runs in (a name, or a spec with
 *         its base, its lifetime — continue / per-prompt / per-iteration, fork-from-base read as per-prompt,
 *         none needing a base — and its profile); the innermost one applies; validation, write-back, the `session`
 *         process variable and the context block
 *   PD-22 the process itself may name a session (`session` at the top, the same spec with lifetime and
 *         profile): validated, written back, accepted by the schema; it applies where no phase, step or
 *         sub-step names one (sub-step > step > phase > process), reaches the `session` variable, the
 *         context block and the action's session; a `profile` the window does not have is refused when
 *         the process is checked against the window's profiles; Proceed creates a missing process-level
 *         per-prompt session with its profile (the profile's model stored)
 *   PD-17 a session name may hold the iteration of its phase, step or sub-step (`${step-iteration}` …):
 *         resolved for the position, so every iteration gets its own session; other placeholders refused
 *   PD-19 user actions: a step or sub-step flagged `userAction` is done by the user — accepted, written back,
 *         found at the current position; refused on a gate, on a step with sub-steps (flag those), with a
 *         prompt or a session (it runs nothing); Proceed reads "Confirm done" and is not offered again once
 *         confirmed at a decision point; the context block tells the agent it is the user's
 *   PD-10 the JSON schema (src/config/process.schema.json) accepts what the validator accepts and
 *         rejects the shape errors it rejects
 */

import test, { describe } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import Ajv2020 from 'ajv/dist/2020.js';
import { parse, stringify } from 'yaml';

import {
    EMPTY_PROCESS_STATE,
    applyProcessChange,
    changeIteration,
    currentRole,
    normalizeState,
    parseProcessYaml,
    phaseSteps,
    processContextBlock,
    PROCESS_FOLLOW_RULE,
    processVariableValues,
    selectPhase,
    selectProcess,
    selectStep,
    selectSubstep,
    validateProcessDefinition,
    stringifyProcessDefinition,
    yaml11ReadsAsNonString,
    decisionTargetIndex,
    decisionTargetLabel,
    jumpRecordText,
    phaseGraph,
    roleAfterMove,
    availableMoves,
    decisionAt,
    userActionAt,
    effectiveSession,
    parseProcessState,
    stringifyProcessState,
    trackStepIterations,
    isDeploymentProcess,
    isTodoWorkTypeProcess,
    PROCESS_CATEGORIES,
    type ProcessDefinition,
    type ProcessState,
} from '../processDefinition.js';

import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { actionSession } from '../processActionPrompt.js';
import { ensureSession, readSession } from '../../services/agentSdkSessionStore.js';
import { lookupProfile, type ProfileSection } from '../sessionSpecs.js';

const YAML = `
id: review_flow
name: Review flow
summary: Write, review, ship.
phases:
  - id: draft
    name: Draft
    repeatable: true
    maxIterations: 3
    description: Write the first version.
    prompt: Draft the document.
    steps:
      - id: write
        name: Write
        role: senior_developer
        description: Write it.
        prompt: Write the first version from the sources.
      - id: review
        name: Review
        repeatable: true
        role: code_reviewer
        substeps:
          - id: read
            name: Read
          - id: comment
            name: Comment
            role: default
            repeatable: true
            prompt: Comment on what you read.
    gate:
      id: gate
      name: Draft gate
      role: code_reviewer
      description: Is the draft complete?
      prompt: Run the draft gate checklist.
    postGate:
      id: tidy
      name: Tidy up
      todos:
        - title: Archive the review notes
          description: Move them to the quest folder.
      todoPrefix: phasetodosdraft
  - id: ship
    name: Ship
    steps:
      - id: release
        name: Release
    gate:
      id: gate
      name: Ship gate
`;

function definition(): ProcessDefinition {
    const parsed = parseProcessYaml(YAML);
    assert.deepEqual(parsed.errors, []);
    return parsed.definition!;
}

describe('process definitions', () => {
    test('PD-1: parsing', () => {
        const def = definition();
        assert.equal(def.id, 'review_flow');
        assert.deepEqual(def.phases.map((p) => p.id), ['draft', 'ship']);
        assert.deepEqual(phaseSteps(def.phases[0]).map((s) => `${s.kind}:${s.step.id}`),
            ['step:write', 'step:review', 'gate:gate', 'post-gate:tidy']);
        assert.deepEqual(phaseSteps(def.phases[1]).map((s) => s.kind), ['step', 'gate']);
        assert.equal(def.phases[0].postGate?.todos?.[0].title, 'Archive the review notes');
    });

    test('PD-2: validation', () => {
        const errors = (raw: unknown): string[] => validateProcessDefinition(raw).errors.map((e) => `${e.path}: ${e.message}`);
        assert.deepEqual(errors({ id: 'x', phases: [{ id: 'a', steps: [{ id: 's' }] }] }), [], 'a phase without a gate');
        assert.ok(errors({ id: 'x', phases: [{ id: 'a', steps: [{ id: 's' }, { id: 's' }], gate: { id: 'g' } }] })
            .includes('phases[0].steps[1].id: "s" is used twice in phase "a"'));
        assert.ok(errors({ id: 'x', phases: [{ id: 'a', steps: [{ id: 'g' }], gate: { id: 'g' } }] })
            .includes('phases[0].gate.id: "g" is used twice in phase "a"'), 'the gate shares the step namespace');
        assert.ok(errors({ id: 'x', phases: [{ id: 'a', steps: [{ id: 's', rol: 'x' }], gate: { id: 'g' } }] })
            .includes('phases[0].steps[0].rol: unknown key'));
        assert.ok(errors({ id: 'x', phases: [{ id: 'a', steps: [{ id: 's', todos: [] }], gate: { id: 'g' } }] })
            .includes('phases[0].steps[0].todos: unknown key'), 'todos only in a post-gate step');
        assert.ok(errors({ id: 'x', phases: [{ id: 'a', steps: [{ id: 's', maxIterations: 2 }], gate: { id: 'g' } }] })
            .includes('phases[0].steps[0].maxIterations: only a repeatable step has a maximum'));
        assert.ok(errors({ id: 'Bad Id!', phases: [] }).includes('id: letters, digits, "_" and "-" only, starting with a letter or digit'));
        assert.ok(errors({ id: 'x', phases: [] }).includes('phases: at least one phase'));
        assert.ok(errors({ id: 'x', phases: [{ id: 'a', steps: [{ id: 's', substeps: [] }], gate: { id: 'g' } }] })
            .includes('phases[0].steps[0].substeps: a step with sub-steps has at least one'));
        assert.ok(errors({ id: 'x', phases: [{ id: 'a', steps: [], gate: { id: 'g' }, postGate: { id: 'p', todos: [{ description: 'no title' }] } }] })
            .includes('phases[0].postGate.todos[0].title: required'));
        assert.deepEqual(parseProcessYaml('id: [unclosed').errors.map((e) => e.path), ['(yaml)']);
    });

    test('PD-2b: the category deployment (dpvsx1): a Tom Deploy process on a todo, never a todo work type', () => {
        const errors = (raw: unknown): string[] => validateProcessDefinition(raw).errors.map((e) => `${e.path}: ${e.message}`);
        const phases = [{ id: 'a', steps: [{ id: 's', prompt: 'S.' }] }];
        for (const category of ['deployment', 'x-deployment']) {
            assert.deepEqual(errors({ id: 'deploy_setup_fake-deployment', categories: [category], input: { kind: 'todo' }, phases }), [], category);
            assert.ok(errors({ id: 'd', categories: [category], input: { kind: 'group' }, phases })
                .includes(`input.kind: a ${category} process takes input todo; this one has group (categories[0])`), `${category} takes a todo`);
            assert.ok(errors({ id: 'd', categories: [category], phases })
                .includes(`input: a ${category} process takes input todo; this one has none (prompt) (categories[0])`), `${category} without input`);
        }
        assert.ok(PROCESS_CATEGORIES.includes('deployment'), 'the process editor offers it');
        const deploy = { id: 'd', categories: ['deployment'], input: { kind: 'todo' as const } };
        assert.equal(isDeploymentProcess(deploy), true);
        assert.equal(isDeploymentProcess({ categories: ['x-deployment'] }), true);
        assert.equal(isDeploymentProcess({ categories: ['todo-execution'] }), false);
        assert.equal(isDeploymentProcess(undefined), false);
        assert.equal(isTodoWorkTypeProcess(deploy), false, 'no choice of the work-type picker');
    });

    test('PD-3: choosing', () => {
        const def = definition();
        const s1 = selectProcess(def);
        assert.deepEqual(s1, { process: 'review_flow', phase: 'draft', phaseIteration: 1, step: 'write', stepIteration: 1, substep: '', substepIteration: 1, completed: false });
        const s2 = selectStep(s1, def, 'review');
        assert.deepEqual([s2.step, s2.substep, s2.substepIteration], ['review', 'read', 1], 'a step with sub-steps starts at its first');
        const s3 = selectSubstep(s2, def, 'comment');
        assert.equal(s3.substep, 'comment');
        const s4 = selectPhase(s3, def, 'ship');
        assert.deepEqual([s4.phase, s4.phaseIteration, s4.step, s4.substep], ['ship', 1, 'release', '']);
        assert.deepEqual(selectProcess(null), EMPTY_PROCESS_STATE);
        assert.throws(() => selectStep(s1, def, 'nope'), /no step "nope" in phase "draft"/);
    });

    test('PD-4: iterations', () => {
        const def = definition();
        let s = selectSubstep(selectStep(selectProcess(def), def, 'review'), def, 'comment');
        s = changeIteration(s, def, 'substep', 1);
        assert.equal(s.substepIteration, 2);
        s = changeIteration(s, def, 'step', 1);
        assert.deepEqual([s.stepIteration, s.substep, s.substepIteration], [2, 'read', 1], 'a new review round starts at its first sub-step');
        s = changeIteration(s, def, 'step', -1);
        assert.deepEqual([s.stepIteration, s.substep], [1, 'read'], 'going back only corrects the number');
        assert.throws(() => changeIteration(s, def, 'substep', 1), /sub-step "read" is not repeatable/);
        s = changeIteration(s, def, 'phase', 1);
        assert.deepEqual([s.phaseIteration, s.step, s.stepIteration], [2, 'write', 1], 'a new phase iteration restarts its steps');
        s = changeIteration(changeIteration(s, def, 'phase', 1), def, 'phase', 1);
        assert.equal(s.phaseIteration, 3, 'maxIterations 3 caps');
        s = changeIteration(changeIteration(s, def, 'phase', -1), def, 'phase', -1);
        assert.equal(changeIteration(s, def, 'phase', -1).phaseIteration, 1, 'never below 1');
    });

    test('PD-5: the current role', () => {
        const def = definition();
        const s = selectProcess(def);
        assert.equal(currentRole(def, s), 'senior_developer');
        const review = selectStep(s, def, 'review');
        assert.equal(currentRole(def, review), 'code_reviewer', 'a sub-step without a role takes its step\'s');
        assert.equal(currentRole(def, selectSubstep(review, def, 'comment')), 'default');
        assert.equal(currentRole(def, selectStep(s, def, 'tidy')), '', 'no role named');
    });

    test('PD-6: repairing a stale state', () => {
        const def = definition();
        const stale = { process: 'review_flow', phase: 'gone', phaseIteration: 4, step: 'x', stepIteration: 2, substep: 'y', substepIteration: 3, completed: false };
        assert.deepEqual(normalizeState(stale, def), selectProcess(def));
        const badStep = { ...selectProcess(def), step: 'gone', stepIteration: 3 };
        assert.deepEqual(normalizeState(badStep, def), selectProcess(def));
        const ok = selectSubstep(selectStep(selectProcess(def), def, 'review'), def, 'comment');
        assert.deepEqual(normalizeState(ok, def), ok);
        const tooMany = { ...selectProcess(def), phaseIteration: 9 };
        assert.equal(normalizeState(tooMany, def).phaseIteration, 3);
        const notRepeatable = { ...selectProcess(def), stepIteration: 2 };
        assert.equal(normalizeState(notRepeatable, def).stepIteration, 1);
    });

    test('PD-7: chat-variable values and the system-prompt block', () => {
        const def = definition();
        const s = selectStep(selectProcess(def), def, 'review');
        const v = processVariableValues(def, s, '# Review flow\n\nThe whole story.');
        /* eslint-disable @typescript-eslint/naming-convention -- the chat-variable names are hyphenated */
        assert.deepEqual(v, {
            process: 'review_flow', phase: 'draft', step: 'review', substep: 'read',
            'phase-iteration': '1', 'step-iteration': '1', 'substep-iteration': '1',
            'process-description': '# Review flow\n\nThe whole story.',
            'phase-description': 'Write the first version.',
            'step-description': '', 'substep-description': '',
            'phase-prompt': 'Draft the document.', 'step-prompt': '', 'substep-prompt': '', session: '',
        });
        /* eslint-enable @typescript-eslint/naming-convention */
        const block = processContextBlock(def, s, '# Review flow\n\nThe whole story.');
        assert.match(block, /Process: \*\*Review flow\*\* \(`review_flow`\)/);
        assert.match(block, /Phase: \*\*Draft\*\* \(`draft`, 1 of 2\), iteration 1 of at most 3/);
        assert.match(block, /Step: \*\*Review\*\* \(`review`, 2 of 4\), iteration 1 — role `code_reviewer`/);
        assert.match(block, /Sub-step: \*\*Read\*\* \(`read`, 1 of 2\), iteration 1/);
        assert.match(block, /Steps of this phase: `write` → \*\*`review`\*\* → `gate` \(gate\) → `tidy` \(post-gate\)/);
        assert.match(block, /tomAi_setProcessState/);
        const post = processContextBlock(def, selectStep(s, def, 'tidy'), '');
        assert.match(post, /- Archive the review notes — Move them to the quest folder\./);
        assert.match(post, /quest todos with the id prefix `phasetodosdraft`/);
        const none = processVariableValues(null, EMPTY_PROCESS_STATE, '');
        assert.ok(Object.values(none).every((x) => x === ''), 'no process: every value empty');
        assert.equal(processContextBlock(null, EMPTY_PROCESS_STATE, ''), '');
        // A prompt of a step a Proceed started: the step moves on by itself.
        const inRun = processContextBlock(def, s, '', true);
        assert.match(inRun, /moves on by itself once this prompt and every queue item it queues are done/);
        assert.doesNotMatch(inRun, /record it with `tomAi_setProcessState`/);
        assert.match(block, /record it with `tomAi_setProcessState`/, 'otherwise the agent records its moves');
        // PD-23: the rule for working in a process comes only with a running process (guideline sectioning D-25).
        assert.ok(block.includes(PROCESS_FOLLOW_RULE), 'a running process carries the rule');
        assert.ok(inRun.includes(PROCESS_FOLLOW_RULE), 'a Proceed run too');
        assert.ok(!processContextBlock(def, { ...s, completed: true }, '').includes(PROCESS_FOLLOW_RULE), 'a finished process does not');
        assert.ok(!processContextBlock(def, EMPTY_PROCESS_STATE, '').includes(PROCESS_FOLLOW_RULE), 'no process: no rule');
    });

    test('PD-8: applying a change request', () => {
        const def = definition();
        const defs = new Map([['review_flow', def]]);
        let r = applyProcessChange(EMPTY_PROCESS_STATE, defs, { process: 'review_flow', step: 'review', stepIteration: 2 });
        assert.equal(r.ok, true);
        assert.deepEqual(r.ok && [r.state.phase, r.state.step, r.state.stepIteration, r.state.substep], ['draft', 'review', 2, 'read']);
        r = applyProcessChange(r.ok ? r.state : EMPTY_PROCESS_STATE, defs, { phase: 'ship' });
        assert.deepEqual(r.ok && [r.state.phase, r.state.step], ['ship', 'release']);
        assert.deepEqual(applyProcessChange(EMPTY_PROCESS_STATE, defs, { process: 'nope' }),
            { ok: false, error: 'no process "nope"; known: review_flow' });
        assert.deepEqual(applyProcessChange(EMPTY_PROCESS_STATE, defs, { step: 'write' }),
            { ok: false, error: 'no process is set; pass `process` first' });
        const bad = applyProcessChange(selectProcess(def), defs, { stepIteration: 2 });
        assert.deepEqual(bad, { ok: false, error: 'step "write" is not repeatable' });
        const cleared = applyProcessChange(selectProcess(def), defs, { process: '' });
        assert.deepEqual(cleared, { ok: true, state: EMPTY_PROCESS_STATE });
    });

    test('PD-9: writing and reading back', () => {
        const def = definition();
        const text = stringifyProcessDefinition(def);
        const again = parseProcessYaml(text);
        assert.deepEqual(again.errors, []);
        assert.deepEqual(again.definition, def);
        assert.ok(text.indexOf('id: review_flow') < text.indexOf('phases:'), 'id first');
        const state = selectSubstep(selectStep(selectProcess(def), def, 'review'), def, 'comment');
        assert.deepEqual(parseProcessState(stringifyProcessState(state, '2026-10-19T10:00:00Z')), state);
        assert.deepEqual(parseProcessState(': not yaml ['), EMPTY_PROCESS_STATE);
        assert.deepEqual(parseProcessState('process: x\nphaseIteration: -2'), { ...EMPTY_PROCESS_STATE, process: 'x' });
    });

    test('PD-10: the JSON schema agrees', () => {
        const schema = JSON.parse(readFileSync(join(__dirname, '..', '..', '..', 'src', 'config', 'process.schema.json'), 'utf-8'));
        const validate = new Ajv2020({ allErrors: true, strict: false }).compile(schema);
        assert.equal(validate(parse(YAML)), true, JSON.stringify(validate.errors));
        const shapes: unknown[] = [
            { id: 'x', phases: [{ id: 'a', steps: [] }] },
            { id: 'x', phases: [{ id: 'a', steps: [{ id: 's' }], postGate: { id: 'p' } }] },
            { id: 'x', phases: [{ id: 'a', steps: [{ id: 's', rol: 'x' }], gate: { id: 'g' } }] },
            { id: 'x', phases: [{ id: 'a', steps: [{ id: 's', todos: [] }], gate: { id: 'g' } }] },
            { id: 'Bad Id!', phases: [{ id: 'a', steps: [], gate: { id: 'g' } }] },
            { id: 'x', phases: [] },
            { id: 'x', phases: [{ id: 'a', steps: [{ id: 's', substeps: [] }], gate: { id: 'g' } }] },
            { id: 'x', phases: [{ id: 'a', steps: [], gate: { id: 'g' }, postGate: { id: 'p', todos: [{ description: 'no title' }] } }] },
        ];
        for (const raw of shapes) {
            assert.notEqual(validateProcessDefinition(raw).errors.length, 0);
            assert.equal(validate(raw), false, `the schema accepts ${JSON.stringify(raw)}`);
        }
    });

    test('PD-11: the role a move sets', () => {
        const def = definition();
        const start = selectProcess(def);
        assert.equal(roleAfterMove(EMPTY_PROCESS_STATE, start, def), 'senior_developer', 'choosing the process: its first step\'s role');
        assert.equal(roleAfterMove(start, start, def), null, 'no move, no change');
        assert.equal(roleAfterMove(start, selectStep(start, def, 'tidy'), def), null, 'a step that names no role leaves the role');
        assert.equal(roleAfterMove(start, changeIteration(selectStep(start, def, 'review'), def, 'step', 1), def), 'code_reviewer');
        assert.equal(roleAfterMove(start, EMPTY_PROCESS_STATE, null), 'default', 'cleared: back to the default role');
        assert.equal(roleAfterMove(EMPTY_PROCESS_STATE, EMPTY_PROCESS_STATE, null), null, 'nothing set, nothing cleared');
    });
    test('PD-12: the prompt field', () => {
        const def = definition();
        assert.equal(def.phases[0].prompt, 'Draft the document.');
        assert.equal(def.phases[0].gate!.prompt, 'Run the draft gate checklist.');
        assert.equal(def.phases[0].steps[1].substeps![1].prompt, 'Comment on what you read.');
        const text = stringifyProcessDefinition(def);
        assert.ok(text.indexOf('description: Write it.') < text.indexOf('prompt: Write the first version'), 'prompt after description');
        assert.deepEqual(parseProcessYaml(text).definition, def);
        assert.deepEqual(validateProcessDefinition({ id: 'x', phases: [{ id: 'a', prompt: 3, steps: [], gate: { id: 'g' } }] }).errors,
            [{ path: 'phases[0].prompt', message: 'text expected' }]);
        const s = selectSubstep(selectStep(selectProcess(def), def, 'review'), def, 'comment');
        const v = processVariableValues(def, s, '');
        assert.deepEqual([v['phase-prompt'], v['step-prompt'], v['substep-prompt']], ['Draft the document.', '', 'Comment on what you read.']);
    });

    test('PD-13: the moves at each position', () => {
        const def = definition();
        const kinds = (s: ReturnType<typeof selectProcess>): string[] => availableMoves(def, s).map((m) => m.level ? `${m.kind}:${m.level}` : m.kind);
        const at = (m: { target: { phase: string; step: string; substep: string; phaseIteration: number; stepIteration: number; substepIteration: number; decision?: boolean; completed?: boolean } }): string =>
            `${m.target.phase}#${m.target.phaseIteration}/${m.target.step}#${m.target.stepIteration}/${m.target.substep}#${m.target.substepIteration}${m.target.decision ? ' (decision)' : ''}${m.target.completed ? ' (finished)' : ''}`;
        const move = (s: ReturnType<typeof selectProcess>, kind: string, level?: string) =>
            availableMoves(def, s).find((m) => m.kind === kind && (level === undefined || m.level === level))!;
        const options = (s: ReturnType<typeof selectProcess>): string[] =>
            availableMoves(def, s).filter((m) => m.branchOption).map((m) => `${m.level ? `${m.kind}:${m.level}` : m.kind} ${m.label}`);

        const start = selectProcess(def);
        assert.deepEqual(kinds(start), ['proceed', 'skip'], 'the very first step: nowhere back to');
        assert.equal(move(start, 'proceed').label, 'Proceed');
        assert.equal(at(move(start, 'proceed')), 'draft#1/review#1/read#1', 'runs this step, then moves on');
        assert.deepEqual(move(start, 'skip').target, move(start, 'proceed').target, 'skip moves on without running');

        const read = selectStep(start, def, 'review');
        assert.deepEqual(kinds(read), ['proceed', 'skip', 'back', 'phase-start'], 'no decision inside a step');
        assert.equal(at(move(read, 'phase-start')), 'draft#1/write#1/#1', 'the phase\'s first step: not run yet in this phase iteration, at 1');
        assert.equal(at(move(read, 'proceed')), 'draft#1/review#1/comment#1');
        assert.equal(at(move(read, 'back')), 'draft#1/write#1/#1');

        const comment = selectSubstep(read, def, 'comment');
        assert.deepEqual(kinds(comment), ['proceed', 'skip', 'back', 'phase-start'], 'a decision point decides nothing itself');
        const decision = move(comment, 'proceed').target;
        assert.equal(at(move(comment, 'proceed')), 'draft#1/review#1/comment#1 (decision)', 'on to the decision after it');
        assert.deepEqual(kinds(decision), ['proceed', 'finish', 'repeat:substep', 'repeat:step', 'phase-start', 'back', 'phase-start']);
        assert.equal(move(decision, 'proceed').label, 'Decide…');
        assert.deepEqual(options(decision), ['finish Go on to Draft gate', 'repeat:substep Repeat Comment', 'repeat:step Repeat the step Review', 'phase-start Back to the start of the current phase (Draft)']);
        assert.equal(at(move(decision, 'finish')), 'draft#1/gate#1/#1');
        assert.equal(at(move(decision, 'repeat', 'substep')), 'draft#1/review#1/comment#2');
        assert.equal(at(move(decision, 'repeat', 'step')), 'draft#1/review#2/read#1', 'a new step iteration starts at its first sub-step');
        assert.equal(at(move(decision, 'back')), 'draft#1/review#1/comment#1', 'back from the decision: the position itself');
        assert.equal(availableMoves(def, decision).find((m) => m.kind === 'skip'), undefined, 'a decision is decided, not skipped');

        const gate = selectStep(start, def, 'gate');
        assert.deepEqual(kinds(gate), ['proceed', 'skip', 'back', 'phase-start']);
        assert.equal(at(move(gate, 'back')), 'draft#1/review#1/comment#1 (decision)', 'back across a decision point: its decision');
        const verdict = move(gate, 'proceed').target;
        assert.deepEqual(options(verdict), ['gate-passed Gate passed — go on to Tidy up', 'gate-failed Gate failed — run Draft gate again', 'phase-start Gate failed — back to the start of the current phase (Draft)']);
        assert.equal(at(move(verdict, 'gate-passed')), 'draft#1/tidy#1/#1');
        assert.equal(at(move(verdict, 'gate-failed')), 'draft#1/gate#2/#1');

        const tidy = selectStep(start, def, 'tidy');
        const end = move(tidy, 'proceed').target;
        assert.equal(at({ target: end }), 'draft#1/tidy#1/#1 (decision)', 'the end of a phase is a decision point');
        assert.deepEqual(options(end), ['finish Go on to Ship › Release', 'repeat:phase Repeat the phase Draft', 'phase-start Back to the start of the current phase (Draft)']);
        assert.equal(at(move(end, 'repeat', 'phase')), 'draft#2/write#1/#1', 'a new phase iteration starts at its first step');
        assert.deepEqual(options({ ...end, phaseIteration: 3 }), ['finish Go on to Ship › Release', 'phase-start Back to the start of the current phase (Draft)'], 'maxIterations reached: no phase repeat');

        const release = selectPhase(start, def, 'ship');
        assert.equal(at(move(release, 'back')), 'draft#1/tidy#1/#1 (decision)', 'back across a phase boundary: the previous phase\'s end');
        const shipVerdict = move(selectStep(release, def, 'gate'), 'proceed').target;
        assert.deepEqual(options(shipVerdict), ['finish-process Gate passed — finish the process', 'gate-failed Gate failed — run Ship gate again', 'phase-start Gate failed — back to the start of the current phase (Ship)', 'back-phase Gate failed — back to the start of the previous phase (Draft)']);
        assert.equal(move(shipVerdict, 'finish-process').target.completed, true);
        assert.deepEqual(availableMoves(def, EMPTY_PROCESS_STATE), [], 'no process, no moves');
    });

    test('PD-18: the decision flag', () => {
        const def = definition();
        const defs = new Map([['review_flow', def]]);
        const gate = selectStep(selectProcess(def), def, 'gate');
        const decision = availableMoves(def, gate).find((m) => m.kind === 'proceed')!.target;
        assert.equal(decision.decision, true);
        assert.deepEqual(parseProcessState(stringifyProcessState(decision, 'x')), decision, 'written and read back');
        assert.match(stringifyProcessState(decision, 'x'), /decision: true/);
        // An older file: the one position at the top of the file, flagged `ran`.
        const olderFile = stringify({ ...(parse(stringifyProcessState(gate, 'x')) as { levels: object[] }).levels[0], ran: true, updated: 'x' });
        assert.deepEqual(parseProcessState(olderFile), decision, 'an older file\'s ran reads as a decision');
        assert.doesNotMatch(stringifyProcessState(gate, 'x'), /decision/, 'only a decision writes the flag');
        for (const m of availableMoves(def, decision).filter((x) => x.kind !== 'proceed')) {
            assert.equal(m.target.decision, undefined, `${m.kind} leads to a position`);
        }
        const moved = applyProcessChange(decision, defs, { step: 'review' });
        assert.equal(moved.ok && moved.state.decision, undefined, 'a change of position drops it');
        const same = applyProcessChange(decision, defs, { completed: false });
        assert.equal(same.ok && same.state.decision, true, 'a change that leaves the position keeps it');
        assert.equal(changeIteration(decision, def, 'step', 1).decision, undefined, 'a new iteration is a position');
    });

    test('PD-14: a finished process', () => {
        const def = definition();
        const defs = new Map([['review_flow', def]]);
        const last = selectStep(selectPhase(selectProcess(def), def, 'ship'), def, 'gate');
        const done = { ...last, completed: true };
        const moves = availableMoves(def, done);
        assert.deepEqual(moves.map((m) => [m.kind, m.label]), [['back', 'Reopen']]);
        assert.deepEqual(moves[0].target, last);
        assert.deepEqual(parseProcessState(stringifyProcessState(done, '2026-10-19T10:00:00Z')), done);
        assert.doesNotMatch(stringifyProcessState(last, 'x'), /completed/, 'only a finished state writes the flag');
        const r = applyProcessChange(done, defs, { step: 'release' });
        assert.equal(r.ok && r.state.completed, false, 'a change moves out of the finished state');
        const flagged = applyProcessChange(last, defs, { completed: true });
        assert.equal(flagged.ok && flagged.state.completed, true, 'the tool can finish a process');
    });

    test('PD-15: a gate can always be run again', () => {
        const def = definition();
        const gate = selectStep(selectProcess(def), def, 'gate');
        const again = changeIteration(gate, def, 'step', 1);
        assert.equal(again.stepIteration, 2);
        assert.equal(normalizeState(again, def).stepIteration, 2, 'the iteration of a gate survives normalisation');
        const defs = new Map([['review_flow', def]]);
        const r = applyProcessChange(gate, defs, { stepIteration: 3 });
        assert.equal(r.ok && r.state.stepIteration, 3);
    });
    test('PD-16: sessions', () => {
        const yaml = YAML
            .replace("    prompt: Draft the document.\n", "    prompt: Draft the document.\n    session: draft-work\n")
            .replace("            prompt: Comment on what you read.\n", "            prompt: Comment on what you read.\n            session:\n              name: per-comment\n              basedOn: draft-work\n              mode: fork-from-base\n");
        const parsed = parseProcessYaml(yaml);
        assert.deepEqual(parsed.errors, []);
        const def = parsed.definition!;
        const start = selectProcess(def);
        assert.deepEqual(effectiveSession(def, start), { name: 'draft-work' }, 'the phase\'s session, as a name');
        const comment = selectSubstep(selectStep(start, def, 'review'), def, 'comment');
        assert.deepEqual(effectiveSession(def, comment), { name: 'per-comment', basedOn: 'draft-work', mode: 'fork-from-base' }, 'the innermost wins');
        assert.equal(effectiveSession(def, selectPhase(start, def, 'ship')), null, 'none named');
        assert.equal(processVariableValues(def, comment, '').session, 'per-comment');
        assert.match(processContextBlock(def, comment, ''), /Session: `per-comment` \(from `draft-work` for every prompt\)/);
        assert.deepEqual(parseProcessYaml(stringifyProcessDefinition(def)).definition, def, 'written back');
        const schema = JSON.parse(readFileSync(join(__dirname, '..', '..', '..', 'src', 'config', 'process.schema.json'), 'utf-8'));
        const validate = new Ajv2020({ allErrors: true, strict: false }).compile(schema);
        assert.equal(validate(parse(yaml)), true, JSON.stringify(validate.errors));
        const phaseWith = (session: unknown): unknown => ({ id: 'x', phases: [{ id: 'a', session, steps: [], gate: { id: 'g' } }] });
        assert.equal(validate(phaseWith({ name: 'a', mode: 'per-prompt' })), true, 'a lifetime needs no base');
        assert.equal(validate(phaseWith({ name: 'a', mode: 'per-iteration', profile: 'opus-5-5-direct' })), true, JSON.stringify(validate.errors));
        assert.equal(validate(phaseWith({ name: 'a', mode: 'often' })), false, 'the schema too: an unknown lifetime');
        assert.equal(validate(phaseWith({ name: 'a', profile: '' })), false, 'the schema too: an empty profile');
        const iter = parseProcessYaml(YAML.replace("    prompt: Draft the document.\n",
            "    prompt: Draft the document.\n    session:\n      name: walk\n      mode: per-iteration\n      profile: opus-5-5-direct\n")).definition!;
        assert.deepEqual(effectiveSession(iter, selectProcess(iter)), { name: 'walk', mode: 'per-iteration', profile: 'opus-5-5-direct' });
        assert.match(processContextBlock(iter, selectProcess(iter), ''), /Session: `walk` \(fresh for every queue iteration\)/);
        const bad = (session: unknown): string[] => validateProcessDefinition({ id: 'x', phases: [{ id: 'a', session, steps: [], gate: { id: 'g' } }] })
            .errors.map((e) => `${e.path}: ${e.message}`);
        assert.deepEqual(bad('bad name'), ['phases[0].session: letters, digits, "_" and "-" only, starting with a letter or digit; ${phase-iteration}, ${step-iteration} and ${substep-iteration} are filled in']);
        assert.deepEqual(bad({ basedOn: 'x' }), ['phases[0].session.name: required']);
        assert.deepEqual(bad({ name: 'a', mode: 'often' }), ['phases[0].session.mode: "continue", "per-prompt" or "per-iteration"']);
        assert.deepEqual(bad({ name: 'a', mode: 'fork-from-base' }), [], 'the old name of per-prompt, without a base too');
        assert.deepEqual(bad({ name: 'a', mode: 'per-iteration', profile: 'p' }), []);
        assert.deepEqual(bad({ name: 'a', profile: '' }), ['phases[0].session.profile: an Anthropic profile id']);
        assert.deepEqual(bad({ name: 'a', other: 1 }), ['phases[0].session.other: unknown key']);
    });

    test('PD-17: iteration placeholders in session names', () => {
        const yaml = YAML
            .replace("    prompt: Draft the document.\n", "    prompt: Draft the document.\n    session: draft-p${phase-iteration}\n")
            .replace("            prompt: Comment on what you read.\n", "            prompt: Comment on what you read.\n            session:\n              name: comment-r${step-iteration}-${substep-iteration}\n              basedOn: prep-r${step-iteration}\n              mode: fork-from-base\n");
        const parsed = parseProcessYaml(yaml);
        assert.deepEqual(parsed.errors, []);
        const def = parsed.definition!;
        const start = selectProcess(def);
        assert.deepEqual(effectiveSession(def, start), { name: 'draft-p1' });
        const review = selectStep(start, def, 'review');
        const comment = { ...selectSubstep(review, def, 'comment'), stepIteration: 3 };
        assert.deepEqual(effectiveSession(def, comment), { name: 'comment-r3-1', basedOn: 'prep-r3', mode: 'fork-from-base' });
        assert.equal(processVariableValues(def, comment, '').session, 'comment-r3-1');
        assert.deepEqual(parseProcessYaml(stringifyProcessDefinition(def)).definition, def, 'written back unresolved');
        const schema = JSON.parse(readFileSync(join(__dirname, '..', '..', '..', 'src', 'config', 'process.schema.json'), 'utf-8'));
        const validate = new Ajv2020({ allErrors: true, strict: false }).compile(schema);
        assert.equal(validate(parse(yaml)), true, JSON.stringify(validate.errors));
        assert.equal(validate({ id: 'x', phases: [{ id: 'a', session: 'a-${quest}', steps: [], gate: { id: 'g' } }] }), false, 'the schema refuses other placeholders');
        const bad = (session: unknown): string[] => validateProcessDefinition({ id: 'x', phases: [{ id: 'a', session, steps: [], gate: { id: 'g' } }] })
            .errors.map((e) => `${e.path}: ${e.message}`);
        assert.equal(bad('a-${quest}').length, 1, 'only the three iteration placeholders');
        assert.equal(bad({ name: 'a', basedOn: 'b-${step}' }).length, 1);
        assert.deepEqual(bad('${step-iteration}-a'), [], 'a placeholder may start the name');
    });
});

describe('user actions', () => {
    const USER_YAML = `
id: review_flow
phases:
  - id: draft
    steps:
      - id: write
        prompt: Write it.
      - id: answer
        name: Answer the questions
        userAction: true
        description: Answer every question in the document.
      - id: rounds
        repeatable: true
        role: spec_author
        substeps:
          - id: ask
            prompt: Ask.
          - id: reply
            name: Reply
            userAction: true
    gate:
      id: gate
`;
    const userDef = (): ProcessDefinition => {
        const parsed = parseProcessYaml(USER_YAML);
        assert.deepEqual(parsed.errors, []);
        return parsed.definition!;
    };

    test('PD-19: user actions', () => {
        const def = userDef();
        assert.equal(def.phases[0].steps[1].userAction, true);
        assert.match(stringifyProcessDefinition(def), /userAction: true/, 'written back');

        const start = selectProcess(def);
        assert.equal(userActionAt(def, start), null, 'an agent step');
        const answer = selectStep(start, def, 'answer');
        assert.deepEqual((({ level, node }) => [level, node.id])(userActionAt(def, answer)!), ['step', 'answer']);
        const reply = selectSubstep(selectStep(start, def, 'rounds'), def, 'reply');
        assert.deepEqual((({ level, node }) => [level, node.id])(userActionAt(def, reply)!), ['substep', 'reply']);

        const proceed = (st: typeof start) => availableMoves(def, st).find((m) => m.kind === 'proceed');
        assert.equal(proceed(answer)!.label, 'Confirm done');
        assert.equal(proceed(answer)!.target.step, 'rounds', 'confirmed: the process moves on');
        assert.equal(proceed(reply)!.label, 'Confirm done', 'at the end of a repeatable step too');
        assert.equal(proceed(reply)!.target.decision, true, 'confirmed: on to the decision after it');
        assert.equal(proceed({ ...reply, decision: true })!.label, 'Decide…', 'then the user decides');

        const block = processContextBlock(def, answer, '');
        assert.match(block, /User action/);
        assert.match(block, /done by the user, not by an agent/);
        assert.doesNotMatch(processContextBlock(def, start, ''), /User action/);

        const errors = (raw: unknown): string[] => validateProcessDefinition(raw).errors.map((e) => `${e.path}: ${e.message}`);
        const phase = (over: Record<string, unknown>) => ({ id: 'x', phases: [{ id: 'a', steps: [{ id: 's', ...over }], gate: { id: 'g' } }] });
        assert.ok(errors(phase({ userAction: 'yes' })).includes('phases[0].steps[0].userAction: true or false'));
        assert.ok(errors(phase({ userAction: true, prompt: 'Do it.' })).some((e) => e.startsWith('phases[0].steps[0].prompt: a user action runs no prompt')));
        assert.ok(errors(phase({ userAction: true, session: 'x' })).some((e) => e.startsWith('phases[0].steps[0].session: a user action runs no prompt')));
        assert.ok(errors(phase({ userAction: true, substeps: [{ id: 'a' }] })).some((e) => e.startsWith('phases[0].steps[0].userAction: a step with sub-steps is a group')));
        assert.ok(errors({ id: 'x', phases: [{ id: 'a', steps: [], gate: { id: 'g', userAction: true } }] })
            .some((e) => e.startsWith('phases[0].gate.userAction: a gate is')));
        assert.deepEqual(errors(phase({ userAction: true, description: 'Read it.' })), []);
    });
});

describe('decisions', () => {
    test('PD-20: a gate\'s onFail and the decision in the system prompt', () => {
        const yaml = YAML.replace("      prompt: Run the draft gate checklist.\n", "      prompt: Run the draft gate checklist.\n      onFail: review\n");
        const parsed = parseProcessYaml(yaml);
        assert.deepEqual(parsed.errors, []);
        const def = parsed.definition!;
        assert.equal(def.phases[0].gate!.onFail, 'review');
        assert.match(stringifyProcessDefinition(def), /onFail: review/, 'written back');
        const gate = selectStep(selectProcess(def), def, 'gate');
        const decision = availableMoves(def, gate).find((m) => m.kind === 'proceed')!.target;
        const failed = availableMoves(def, decision).find((m) => m.kind === 'gate-failed')!;
        assert.equal(failed.label, 'Gate failed — back to Review');
        assert.deepEqual([failed.target.step, failed.target.substep, failed.target.decision], ['review', 'read', undefined], 'back to that step, at its start');

        const block = processContextBlock(def, decision, '');
        assert.match(block, /\*\*Decision\*\* — this position has run; the user decides here how the process goes on: Gate passed — go on to Tidy up; Gate failed — back to Review; Gate failed — back to the start of the current phase \(Draft\)\. An agent does not decide it/);
        assert.doesNotMatch(processContextBlock(def, gate, ''), /\*\*Decision\*\*/);

        const errors = (raw: unknown): string[] => validateProcessDefinition(raw).errors.map((e) => `${e.path}: ${e.message}`);
        assert.deepEqual(errors({ id: 'x', phases: [{ id: 'a', steps: [{ id: 's' }], gate: { id: 'g', onFail: 'nope' } }] }),
            ['phases[0].gate.onFail: the step a failed gate goes back to: one of "s", "g"']);
        assert.deepEqual(errors({ id: 'x', phases: [{ id: 'a', steps: [{ id: 's', onFail: 's' }], gate: { id: 'g' } }] }),
            ['phases[0].steps[0].onFail: unknown key'], 'only a gate has one');
        assert.deepEqual(errors({ id: 'x', phases: [{ id: 'a', steps: [{ id: 's' }], gate: { id: 'g', onFail: 'g' } }] }), [], 'the gate itself is allowed');

        const schema = JSON.parse(readFileSync(join(__dirname, '..', '..', '..', 'src', 'config', 'process.schema.json'), 'utf-8'));
        const validate = new Ajv2020({ allErrors: true, strict: false }).compile(schema);
        assert.equal(validate(parse(yaml)), true, JSON.stringify(validate.errors));
    });
});

describe('step iterations across a failed gate', () => {
    const FLOW = `
id: loop
phases:
  - id: p
    repeatable: true
    steps:
      - id: a
      - id: b
        repeatable: true
      - id: c
        repeatable: true
    gate:
      id: g
      onFail: b
  - id: q
    steps:
      - id: b
    gate:
      id: g
`;
    const def = parseProcessYaml(FLOW).definition!;
    /** A move as the store commits it: the step left is recorded. */
    const go = (before: ProcessState, after: ProcessState): ProcessState => trackStepIterations(before, after);
    const pick = (state: ProcessState, kind: string): ProcessState => {
        const decision = availableMoves(def, state).find((m) => m.kind === 'proceed')!.target;
        const s1 = go(state, decision);
        return go(s1, availableMoves(def, s1).find((m) => m.kind === kind)!.target);
    };
    const pos = (s: ProcessState): string => `${s.phase}#${s.phaseIteration}/${s.step}#${s.stepIteration}`;

    test('PD-21: a failed gate goes back to the next iteration', () => {
        let s = selectProcess(def);
        s = go(s, availableMoves(def, s).find((m) => m.kind === 'skip')!.target);       // a → b
        assert.equal(pos(s), 'p#1/b#1');
        s = pick(s, 'repeat');                                                            // b#2
        s = pick(s, 'repeat');                                                            // b#3
        assert.equal(pos(s), 'p#1/b#3');
        s = pick(s, 'finish');                                                            // → c#1
        assert.equal(pos(s), 'p#1/c#1');
        s = pick(s, 'finish');                                                            // → g#1
        assert.equal(pos(s), 'p#1/g#1');
        s = pick(s, 'gate-failed');
        assert.equal(pos(s), 'p#1/b#4', 'the onFail step at the iteration after its last');
        s = pick(s, 'finish');
        assert.equal(pos(s), 'p#1/c#2', 'a step after it, re-entered, at its next iteration too');
        const back = go(s, availableMoves(def, s).find((m) => m.kind === 'back')!.target);
        assert.equal(pos(back), 'p#1/b#4', 'Back returns to the iteration the step was at');
        s = pick(s, 'finish');
        assert.equal(pos(s), 'p#1/g#2', 'the gate, re-entered, runs its next iteration');

        // A non-repeatable target stays at 1.
        const flat = parseProcessYaml(FLOW.replace("      onFail: b\n", "      onFail: a\n")).definition!;
        let f = selectProcess(flat);
        f = trackStepIterations(f, selectStep(f, flat, 'g'));
        const decision = trackStepIterations(f, availableMoves(flat, f).find((m) => m.kind === 'proceed')!.target);
        assert.equal(pos(availableMoves(flat, decision).find((m) => m.kind === 'gate-failed')!.target), 'p#1/a#1');

        // Another phase, or another iteration of this one, starts with no record.
        const passed = pick(s, 'gate-passed');
        assert.equal(pos(passed), 'q#1/b#1', 'step b of the next phase is a different step');
        assert.equal(passed.stepIterations, undefined);
        const again = pick({ ...s, step: 'g', stepIteration: 2 }, 'repeat');
        assert.equal(pos(again), 'p#2/a#1');
        assert.equal(again.stepIterations, undefined, 'a new phase iteration starts afresh');

        // Repaired with the state, written and read back.
        assert.deepEqual(s.stepIterations, { phase: 'p', phaseIteration: 1, steps: { a: 1, b: 4, c: 2, g: 1 } });
        assert.deepEqual(parseProcessState(stringifyProcessState(s, 'now')).stepIterations, s.stepIterations);
        assert.deepEqual(normalizeState(s, def).stepIterations, s.stepIterations);
        assert.equal(normalizeState({ ...s, stepIterations: { phase: 'q', phaseIteration: 1, steps: { b: 3 } } }, def).stepIterations, undefined,
            'a record of another phase is dropped');
        assert.equal(parseProcessState(stringifyProcessState(selectProcess(def), 'now')).stepIterations, undefined, 'none written when there is none');
    });
});

describe('process-level session', () => {
    test('PD-22: one session for every prompt of the process', () => {
        const withProcessSession = YAML.replace('summary: Write, review, ship.\n',
            'summary: Write, review, ship.\nsession:\n  name: tomspecs\n  mode: per-prompt\n  profile: opus-agent\n');
        const parsed = parseProcessYaml(withProcessSession);
        assert.deepEqual(parsed.errors, []);
        const def = parsed.definition!;
        assert.deepEqual(parseProcessYaml(stringifyProcessDefinition(def)).definition, def, 'written back');
        assert.match(stringifyProcessDefinition(def), /^id: review_flow\nname: Review flow\nsummary: Write, review, ship\.\nsession:\n/, 'after the summary');
        const schema = JSON.parse(readFileSync(join(__dirname, '..', '..', '..', 'src', 'config', 'process.schema.json'), 'utf-8'));
        const validate = new Ajv2020({ allErrors: true, strict: false }).compile(schema);
        assert.equal(validate(parse(withProcessSession)), true, JSON.stringify(validate.errors));
        assert.equal(validate({ ...parse(withProcessSession), session: { name: 'x', mode: 'often' } }), false);

        // The process level applies where nothing inner names a session.
        const start = selectProcess(def);
        assert.deepEqual(effectiveSession(def, start), { name: 'tomspecs', mode: 'per-prompt', profile: 'opus-agent' });
        assert.equal(processVariableValues(def, start, '').session, 'tomspecs');
        assert.match(processContextBlock(def, start, ''), /Session: `tomspecs` \(fresh for every prompt\)/);
        assert.deepEqual(actionSession(def, start), { name: 'tomspecs', source: 'process', spec: { name: 'tomspecs', mode: 'per-prompt', profile: 'opus-agent' } });
        // Precedence: sub-step > step > phase > process.
        const layered = parseProcessYaml(withProcessSession
            .replace('    prompt: Draft the document.\n', '    prompt: Draft the document.\n    session: phase-s\n')).definition!;
        assert.equal(effectiveSession(layered, selectProcess(layered))?.name, 'phase-s', 'the phase wins over the process');
        assert.equal(effectiveSession(layered, selectPhase(selectProcess(layered), layered, 'ship'))?.name, 'tomspecs', 'another phase falls back to the process');

        // Checked against the window's profiles.
        assert.deepEqual(validateProcessDefinition(parse(withProcessSession), { profileIds: ['opus-agent'] }).errors, []);
        assert.deepEqual(validateProcessDefinition(parse(withProcessSession), { profileIds: ['haiku'] }).errors.map((e) => `${e.path}: ${e.message}`),
            ['session.profile: no Anthropic profile "opus-agent" in this window\'s configuration']);
        assert.deepEqual(validateProcessDefinition(parse(withProcessSession)).errors, [], 'without the window\'s profiles: the shape only');
        assert.deepEqual(validateProcessDefinition({ ...parse(withProcessSession), session: { name: 'x', extra: 1 } }).errors.map((e) => e.path), ['session.extra']);

        // Proceed: the action's spec creates the missing session with its profile.
        const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'process-session-'));
        const section: ProfileSection = { profiles: [{ id: 'opus-agent', configurationId: 'c' }], configurations: [{ id: 'c', model: 'claude-opus-5-5', transport: 'agentSdk' }] };
        const spec = actionSession(def, start).spec!;
        const made = ensureSession(dir, { name: spec.name, basedOn: spec.basedOn, mode: 'per-prompt', profile: spec.profile }, (id) => lookupProfile(section, id));
        assert.deepEqual(made, { ok: true, created: ['tomspecs'] });
        const record = readSession(dir, 'tomspecs')!;
        assert.deepEqual([record.mode, record.profileId, record.model], ['per-prompt', 'opus-agent', 'claude-opus-5-5']);
        const service = readFileSync(join(__dirname, '..', '..', '..', 'src', 'services', 'processActionService.ts'), 'utf-8');
        assert.match(service, /ensureSession\([\s\S]*?profile: spec\.profile \}/, 'Proceed passes the spec\'s profile');
        assert.match(service, /const error = ensureProcessSession\(store\.activeQuest, session\.spec\);/);
        const editor = readFileSync(join(__dirname, '..', '..', '..', 'src', 'handlers', 'processEditor-handler.ts'), 'utf-8');
        assert.match(editor, /validateProcessDefinition\(def, \{ profileIds(, processOf)?(, \.\.\.\(aspectSections [^)]*\))? \}\)/, 'the editor checks against the window\'s profiles');
        assert.match(editor, /const checked = validateInWindow\(msg\.definition\);[\s\S]*?errors: checked\.errors/, 'the validation the page gets is the window\'s');
        assert.equal((editor.match(/const refusal = windowRefusal\(msg\.definition\);/g) ?? []).length, 2, 'both saves refuse an unknown profile');
        assert.match(editor, /case 'pickSession':[\s\S]*?pickDefinitionSession\(/, 'the editor\'s picker edits the definition only');
    });
});

describe('writing over an existing file (vscimpb92)', () => {
    // Non-default key order (name before id, a phase's description after repeatable), comments,
    // quoted and unquoted strings, block scalars, a plain `yes` a YAML 1.1 reader takes for true.
    const FIXTURE = [
        '# The fixture process.',
        'name: \'Fixture flow\'',
        'id: fixture_flow',
        'summary: A process "kept as written".',
        'phases:',
        '  # The only phase.',
        '  - id: draft',
        '    name: Draft',
        '    repeatable: true',
        '    description: "Write it, then check it."',
        '    steps:',
        '      - id: write',
        '        name: Write',
        '        prompt: |',
        '          Write the first version.',
        '          Keep it short.',
        '      - id: deepen # optional',
        '        name: Deepen',
        '        when:',
        '          var: deepen',
        '          equals: yes',
        '        prompt: |-',
        '          Deepen every part.',
        '    gate:',
        '      id: g1',
        '      name: \'G1 — Draft done\'',
        '      prompt: >-',
        '        Run the checklist.',
        '',
    ].join('\n');

    const read = (text: string): ProcessDefinition => {
        const r = parseProcessYaml(text);
        assert.deepEqual(r.errors, []);
        return r.definition!;
    };

    test('WF-1: an unchanged definition keeps the file as it is, but for the 1.1 bool', () => {
        const out = stringifyProcessDefinition(read(FIXTURE), FIXTURE);
        assert.equal(out, FIXTURE.replace('equals: yes', 'equals: "yes"'));
    });

    test('WF-2: a single changed prompt changes only its lines', () => {
        const before = FIXTURE.replace('equals: yes', 'equals: "yes"');
        const def = read(before);
        def.phases[0].steps[0].prompt = 'Write the first version.\nKeep it short and plain.\n';
        const a = before.split('\n');
        const b = stringifyProcessDefinition(def, before).split('\n');
        assert.equal(b.length, a.length);
        const changed = a.map((line, i) => (line === b[i] ? -1 : i)).filter((i) => i >= 0);
        assert.deepEqual(changed, [a.indexOf('          Keep it short.')], 'only the prompt\'s changed line');
        assert.equal(b[changed[0]], '          Keep it short and plain.');
    });

    test('WF-3: added, removed and changed keys stay in place; comments stay', () => {
        const def = read(FIXTURE);
        def.phases[0].steps[0].role = 'senior_developer';
        def.phases[0].steps = [def.phases[0].steps[0]];
        def.summary = 'A shorter summary.';
        const out = stringifyProcessDefinition(def, FIXTURE);
        assert.deepEqual(read(out), def, 'reads back as the definition');
        assert.match(out, /^# The fixture process\.\nname: 'Fixture flow'\nid: fixture_flow\nsummary: A shorter summary\.\n/, 'the head keeps its order and quotes');
        assert.match(out, /  # The only phase\.\n/, 'the phase comment stays');
        assert.match(out, /repeatable: true\n    description: "Write it, then check it\."/, 'the phase keeps its key order and quotes');
        assert.match(out, /prompt: \|\n {10}Write the first version\.\n {10}Keep it short\.\n {8}role: senior_developer\n/, 'a new key after its predecessor in the documented order');
        assert.doesNotMatch(out, /deepen/, 'the removed step is gone');
        assert.match(out, /prompt: >-\n {8}Run the checklist\./, 'a folded block stays folded');
    });

    test('WF-4: strings a YAML 1.1 reader takes for bools, nulls or numbers are quoted', () => {
        for (const text of ['yes', 'No', 'on', 'OFF', 'y', 'n', '~', 'null', '1:30', '0b101', '1_000']) {
            assert.equal(yaml11ReadsAsNonString(text), true, text);
        }
        for (const text of ['yesterday', 'only', 'a: b', 'Draft', '', 'two\nlines']) {
            assert.equal(yaml11ReadsAsNonString(text), false, text);
        }
        const def = read(FIXTURE);
        def.phases[0].steps[1].name = 'off';
        const fresh = stringifyProcessDefinition(def);
        assert.match(fresh, /equals: "yes"/);
        assert.match(fresh, /name: "off"/);
        const as11 = parse(fresh, { version: '1.1' }) as { phases: Array<{ steps: Array<{ name: unknown; when?: { equals: unknown } }> }> };
        assert.equal(as11.phases[0].steps[1].when?.equals, 'yes', 'a YAML 1.1 reader reads a string');
        assert.equal(as11.phases[0].steps[1].name, 'off');
        assert.deepEqual(read(fresh), def);
    });

    test('WF-5: text that is not a readable mapping is written anew', () => {
        const def = read(FIXTURE);
        assert.equal(stringifyProcessDefinition(def, ': not [ yaml'), stringifyProcessDefinition(def));
        assert.equal(stringifyProcessDefinition(def, '- a list\n'), stringifyProcessDefinition(def));
    });
});

describe('the flow style of the file written over (03_cex4)', () => {
    test('PD-30: an unchanged flow list keeps its spacing, tight or padded', () => {
        const tight = 'id: f\nrunParameters: [idea, idea-document]\nphases:\n  - id: a\n    steps:\n      - id: s\n        prompt: x\n';
        const def = parseProcessYaml(tight).definition!;
        const added = stringifyProcessDefinition({ ...def, categories: ['user-process'] }, tight);
        assert.equal(added, 'id: f\ncategories:\n  - user-process\nrunParameters: [idea, idea-document]\nphases:\n  - id: a\n    steps:\n      - id: s\n        prompt: x\n', 'only the new key');
        const padded = tight.replace('[idea, idea-document]', '[ idea, idea-document ]');
        assert.match(stringifyProcessDefinition({ ...def, categories: ['user-process'] }, padded), /runParameters: \[ idea, idea-document \]/);
    });
});

describe('back to the start of the previous phase (vscimpb93)', () => {
    const at = (phase: string, step: string, extra: Partial<ReturnType<typeof selectProcess>> = {}): ReturnType<typeof selectProcess> =>
        normalizeState({ ...selectProcess(definition()), phase, step, ...extra }, definition());
    const backPhase = (state: ReturnType<typeof selectProcess>, def = definition()) => availableMoves(def, state).find((m) => m.kind === 'back-phase' && !m.branchOption);

    test('BP-1: beside Back in every phase but the first; the previous phase starts again, its iteration counted on', () => {
        assert.equal(backPhase(at('draft', 'review')), undefined, 'the first phase has no previous one');
        const ship = at('ship', 'release', { phaseIterations: { draft: 2 } });
        const moves = availableMoves(definition(), ship).map((m) => m.kind);
        assert.deepEqual(moves.slice(-2), ['back', 'back-phase'], 'after Back');
        const move = backPhase(ship)!;
        assert.equal(move.label, 'Back to the start of the previous phase (Draft)');
        assert.deepEqual([move.target.phase, move.target.phaseIteration, move.target.step, move.target.stepIteration, move.target.substep, move.target.completed],
            ['draft', 3, 'write', 1, '', false]);
        assert.equal(move.target.stepIterations, undefined, 'no step record of another phase iteration');
        assert.equal(backPhase(at('ship', 'release'))!.target.phaseIteration, 2, 'without a record the phase ran once');
        assert.equal(backPhase(at('ship', 'release', { phaseIterations: { draft: 3 } }))!.target.phaseIteration, 3, 'bounded by maxIterations');
        const plain = definition();
        plain.phases[0].repeatable = false;
        assert.equal(backPhase(at('ship', 'release', { phaseIterations: { draft: 1 } }), plain)!.target.phaseIteration, 1, 'a phase not marked repeatable stays at 1');
        assert.ok(backPhase(at('ship', 'release', { decision: true })), 'also at a decision');
    });

    test('BP-2: a choice of the decision after a failed gate', () => {
        const options = decisionAt(definition(), at('ship', 'gate', { decision: true, phaseIterations: { draft: 1 } }))!.options;
        const choice = options.find((o) => o.kind === 'back-phase')!;
        assert.equal(choice.label, 'Gate failed — back to the start of the previous phase (Draft)');
        assert.equal(choice.branchOption, true);
        assert.deepEqual([choice.target.phase, choice.target.phaseIteration, choice.target.step], ['draft', 2, 'write']);
        assert.equal(decisionAt(definition(), at('draft', 'gate', { decision: true }))!.options.some((o) => o.kind === 'back-phase'), false, 'not after the first phase\'s gate');
    });

    test('BP-3: each phase\'s last iteration is recorded on every move and kept in the state file', () => {
        const def = definition();
        const gate = at('draft', 'gate', { phaseIteration: 2 });
        const ship = trackStepIterations(gate, at('ship', 'release'));
        assert.deepEqual(ship.phaseIterations, { draft: 2 });
        const back = trackStepIterations(ship, backPhase(ship, def)!.target);
        assert.deepEqual([back.phase, back.phaseIteration, back.phaseIterations], ['draft', 3, { draft: 2, ship: 1 }]);
        const again = trackStepIterations(back, at('ship', 'release', { phaseIterations: back.phaseIterations }));
        assert.deepEqual(again.phaseIterations, { draft: 3, ship: 1 }, 'the highest iteration');
        assert.equal(trackStepIterations(again, { ...EMPTY_PROCESS_STATE, process: 'other', phase: 'a', step: 's' }).phaseIterations, undefined, 'another process starts without one');
        assert.deepEqual(parseProcessState(stringifyProcessState(again, '2026-11-14T10:00:00Z')).phaseIterations, { draft: 3, ship: 1 });
        assert.equal(parseProcessState('process: x\nphaseIterations: { a: 0, b: two }').phaseIterations, undefined, 'unreadable counts are dropped');
    });
});

describe('back to the start of the current phase (vscimpb94)', () => {
    const repeatableWrite = (): ProcessDefinition => {
        const def = definition();
        def.phases[0].steps[0].repeatable = true;
        return def;
    };
    const at = (def: ProcessDefinition, phase: string, step: string, extra: Partial<ReturnType<typeof selectProcess>> = {}): ReturnType<typeof selectProcess> =>
        normalizeState({ ...selectProcess(def), phase, step, ...extra }, def);
    const restart = (def: ProcessDefinition, state: ReturnType<typeof selectProcess>) => availableMoves(def, state).find((m) => m.kind === 'phase-start' && !m.branchOption);
    const pos = (s: ReturnType<typeof selectProcess>): string => `${s.phase}#${s.phaseIteration}/${s.step}#${s.stepIteration}/${s.substep}#${s.substepIteration}`;

    test('PS-1: beside Back; the first step again, its iteration counted on, the phase iteration kept', () => {
        const def = repeatableWrite();
        assert.equal(restart(def, selectProcess(def)), undefined, 'at the phase\'s very start: nowhere to go back to');
        const write = selectProcess(def);
        const review = trackStepIterations(write, at(def, 'draft', 'review', { phaseIteration: 1 }));
        assert.deepEqual(review.stepIterations?.steps, { write: 1 });
        const move = restart(def, review)!;
        assert.equal(move.label, 'Back to the start of the current phase (Draft)');
        assert.deepEqual(availableMoves(def, review).map((m) => m.kind).slice(-2), ['back', 'phase-start'], 'after Back (no previous phase here)');
        assert.equal(pos(move.target), 'draft#1/write#2/#1', 'write ran once in this phase iteration: its next iteration');
        // The steps after it count on as they come round again.
        const again = trackStepIterations(review, move.target);
        const on = availableMoves(def, again).find((m) => m.kind === 'proceed')!.target;
        assert.equal(on.decision, true, 'write is repeatable: its end is a decision');
        const goOn = decisionAt(def, on)!.options.find((o) => o.kind === 'finish')!.target;
        assert.equal(pos(goOn), 'draft#1/review#2/read#1', 'review counts on too');
        // A step that is not repeatable is entered again at 1; a phase that is not repeatable has the move too.
        assert.equal(pos(restart(definition(), review)!.target), 'draft#1/write#1/#1');
        const ship = at(definition(), 'ship', 'gate');
        assert.equal(pos(restart(definition(), ship)!.target), 'ship#1/release#1/#1');
        assert.deepEqual(availableMoves(definition(), ship).map((m) => m.kind).slice(-3), ['back', 'phase-start', 'back-phase'], 'the current phase before the previous one');
    });

    test('PS-2: a choice of every decision inside the phase, and after a gate', () => {
        const def = repeatableWrite();
        const afterWrite = { ...selectProcess(def), decision: true as const };
        const choice = decisionAt(def, afterWrite)!.options.find((o) => o.kind === 'phase-start')!;
        assert.equal(choice.label, 'Back to the start of the current phase (Draft)');
        assert.equal(pos(choice.target), 'draft#1/write#2/#1', 'at the first step\'s own decision: that step again, counted on');
        const gate = decisionAt(def, at(def, 'draft', 'gate', { decision: true }))!.options.find((o) => o.kind === 'phase-start')!;
        assert.equal(gate.label, 'Gate failed — back to the start of the current phase (Draft)');
        assert.equal(gate.target.phaseIteration, 1, 'not a phase repeat');
        assert.ok(restart(def, afterWrite), 'and in the action bar at a decision');
    });
});

describe('decision steps (vscimpb95)', () => {
    const BRANCHY = `
id: branchy
name: Branchy
phases:
  - id: p1
    name: P1
    repeatable: true
    steps:
      - id: draft
        name: Draft
        repeatable: true
      - id: route
        name: Route
        decision:
          mode: auto
          targets:
            - to: p3/ship
              label: Straight to shipping
              when: { var: fast, equals: "yes" }
            - to: p2
              label: To the review
              when: { var: fast, equals: "no" }
    gate: { id: g1, name: G1 }
  - id: p2
    name: P2
    repeatable: true
    steps:
      - id: review
        name: Review
      - id: choose
        name: Choose
        decision:
          targets:
            - to: p1/draft
              label: Redo the draft
            - to: p3
              label: Ship it
    gate: { id: g2, name: G2 }
  - id: p3
    name: P3
    steps:
      - id: prep
        name: Prep
        repeatable: true
      - id: ship
        name: Ship
      - id: judgeit
        name: Judge it
        decision:
          mode: judge
          targets:
            - to: prep
              label: Prepare again
              when: { judge: the build failed }
            - to: g3
    gate: { id: g3, name: G3 }
`;
    const def = (): ProcessDefinition => {
        const r = parseProcessYaml(BRANCHY);
        assert.deepEqual(r.errors, []);
        return r.definition!;
    };
    const opts = (vars: Record<string, string> = {}) => ({ lookup: (n: string) => vars[n], now: '2026-11-14T18:00:00.000Z' });
    const pos = (s: ReturnType<typeof selectProcess>): string => `${s.phase}#${s.phaseIteration}/${s.step}#${s.stepIteration}${s.decision ? ' (decision)' : ''}`;
    /** A move made the way the store commits it: the move's target, the iterations recorded. */
    const go = (d: ProcessDefinition, s: ReturnType<typeof selectProcess>, kind: string, vars: Record<string, string> = {}, key?: string) => {
        const all = [...availableMoves(d, s, opts(vars)), ...(decisionAt(d, s, opts(vars))?.options ?? [])];
        const m = all.find((x) => x.kind === kind && (key === undefined || x.key === key || x.label === key));
        assert.ok(m, `${kind} ${key ?? ''} at ${pos(s)}: ${all.map((x) => `${x.kind} ${x.label}`).join('; ')}`);
        return trackStepIterations(s, m!.target);
    };
    const at = (d: ProcessDefinition, phase: string, step: string): ReturnType<typeof selectProcess> =>
        normalizeState({ ...selectProcess(d), phase, step }, d);

    test('PRDE-1: validated — the targets exist, the step is no gate, no sub-steps; the schema agrees; written back', () => {
        const d = def();
        assert.deepEqual(parseProcessYaml(stringifyProcessDefinition(d)).definition, d, 'written and read back');
        const bad = (edit: (raw: any) => void): string[] => {
            const raw = parse(BRANCHY);
            edit(raw);
            return validateProcessDefinition(raw).errors.map((e) => `${e.path}: ${e.message}`);
        };
        assert.match(bad((r) => { r.phases[0].steps[1].decision.targets[0].to = 'p9/x'; }).join('\n'), /phases\[0\]\.steps\[1\]\.decision\.targets\[0\]\.to: no step or phase "p9\/x"/);
        assert.match(bad((r) => { r.phases[0].steps[1].decision.targets[0].to = 'nope'; }).join('\n'), /no step or phase "nope"/);
        assert.match(bad((r) => { r.phases[0].steps[1].decision.targets[0].to = 'route'; }).join('\n'), /cannot go to itself/);
        assert.match(bad((r) => { r.phases[0].gate.decision = { targets: [{ to: 'p2' }] }; }).join('\n'), /phases\[0\]\.gate\.decision: a gate is decided by Gate passed \/ failed/);
        assert.match(bad((r) => { r.phases[0].steps[1].decision.targets[0].when = { judge: 'x' }; }).join('\n'), /an automatic decision is taken from chat variables/);
        assert.match(bad((r) => { r.phases[0].steps[1].decision.mode = 'maybe'; }).join('\n'), /decision\.mode: "auto"/);
        assert.match(bad((r) => { r.phases[0].steps[1].decision.targets = []; }).join('\n'), /at least one target/);
        assert.match(bad((r) => { r.phases[0].steps[1].substeps = [{ id: 'a' }]; }).join('\n'), /a decision step has no sub-steps/);
        const schema = JSON.parse(readFileSync(join(__dirname, '..', '..', '..', 'src', 'config', 'process.schema.json'), 'utf-8'));
        const validate = new Ajv2020({ allErrors: true, strict: false }).compile(schema);
        assert.equal(validate(parse(BRANCHY)), true, JSON.stringify(validate.errors));
        const wrong = parse(BRANCHY);
        wrong.phases[0].steps[1].decision.targets[0].go = 'x';
        assert.equal(validate(wrong), false, 'the schema refuses an unknown key too');
    });

    test('PRDE-2: automatic — the first target whose condition holds, across phases; the user when none holds', () => {
        const d = def();
        const draft = selectProcess(d);
        const fast = go(d, draft, 'proceed', { fast: 'yes' });
        assert.equal(pos(fast), 'p1#1/draft#1 (decision)', 'draft is repeatable: its decision first');
        const shipped = go(d, fast, 'finish', { fast: 'yes' });
        assert.equal(pos(shipped), 'p3#1/ship#1', 'route decided on entry: straight to shipping');
        assert.deepEqual(shipped.jumps, [{
            from: { phase: 'p1', phaseIteration: 1, step: 'route', stepIteration: 1 }, to: { phase: 'p3', phaseIteration: 1, step: 'ship', stepIteration: 1 },
            label: 'Straight to shipping', reason: '`fast` is `yes` holds', by: 'condition', at: '2026-11-14T18:00:00.000Z',
        }]);
        assert.deepEqual(shipped.phaseIterations, { p1: 1 });
        assert.equal(pos(go(d, fast, 'finish', { fast: 'no' })), 'p2#1/review#1');
        // Nothing holds: the decision is the user's, with the targets.
        const open = go(d, fast, 'finish', {});
        assert.equal(pos(open), 'p1#1/route#1 (decision)');
        assert.deepEqual(decisionAt(d, open, opts())!.options.map((o) => `${o.kind} ${o.key} ${o.label}`), ['jump target:0 Straight to shipping', 'jump target:1 To the review']);
        assert.equal(pos(go(d, open, 'jump', {}, 'target:1')), 'p2#1/review#1');
        assert.equal(go(d, open, 'jump', {}, 'target:1').jumps![0].by, 'user');
        // At its own position (Back onto it) Proceed decides; Skip passes it by without a jump.
        const onRoute = at(d, 'p1', 'route');
        assert.equal(pos(go(d, onRoute, 'proceed', { fast: 'yes' })), 'p3#1/ship#1');
        assert.equal(pos(go(d, onRoute, 'skip', { fast: 'yes' })), 'p1#1/g1#1');
    });

    test('PRDE-3: the user decides — jumping back counts the target and every level after it on', () => {
        const d = def();
        let s = go(d, selectProcess(d), 'proceed', { fast: 'no' });
        s = go(d, s, 'finish', { fast: 'no' });
        assert.equal(pos(s), 'p2#1/review#1');
        s = go(d, s, 'proceed');
        assert.equal(pos(s), 'p2#1/choose#1 (decision)', 'a user decision step: its decision at once');
        assert.deepEqual(decisionAt(d, s, opts())!.options.map((o) => o.label), ['Redo the draft', 'Ship it']);
        s = go(d, s, 'jump', {}, 'Redo the draft');
        assert.equal(pos(s), 'p1#2/draft#1', 'P1 again at its next iteration');
        assert.deepEqual(s.phaseIterations, { p1: 1, p2: 1 });
        s = go(d, s, 'proceed', { fast: 'no' });
        s = go(d, s, 'finish', { fast: 'no' });
        assert.equal(pos(s), 'p2#2/review#1', 'P2 after it counts on too');
        assert.equal(s.jumps!.length, 3, 'route, choose, route again');
    });

    test('PRDE-4: the agent judges — its choice is taken at Proceed; without one the user decides', () => {
        const d = def();
        let s = go(d, at(d, 'p3', 'prep'), 'proceed');
        s = go(d, s, 'finish');
        s = go(d, s, 'proceed');
        assert.equal(pos(s), 'p3#1/judgeit#1', 'judge: Proceed runs the step');
        assert.equal(pos(go(d, s, 'proceed')), 'p3#1/judgeit#1 (decision)', 'no choice: the decision is the user\'s');
        assert.equal(decisionTargetIndex(d, 'p3', d.phases[2].steps[2].decision!, 'prepare AGAIN'), 0, 'by label, any case');
        assert.equal(decisionTargetIndex(d, 'p3', d.phases[2].steps[2].decision!, 'g3'), 1, 'by its to');
        assert.equal(decisionTargetIndex(d, 'p3', d.phases[2].steps[2].decision!, 'nowhere'), -1);
        assert.equal(decisionTargetLabel(d, 'p3', d.phases[2].steps[2].decision!.targets[1]), 'Go to G3', 'the default label');
        const chosen = go(d, { ...s, decide: { target: 0, reason: 'the build failed' } }, 'proceed');
        assert.equal(pos(chosen), 'p3#1/prep#2', 'prep ran once in this phase iteration: its next iteration');
        assert.deepEqual([chosen.jumps!.at(-1)!.by, chosen.jumps!.at(-1)!.reason, chosen.decide], ['agent', 'the build failed', undefined]);
        // The agent is told in the system prompt; at a user step it is told the decision is not its.
        const block = processContextBlock(d, s, '', true, opts());
        assert.match(block, /\*\*Decision step\*\* — this step chooses where the process goes next; you judge it\. Its targets:\n1\. Prepare again → `prep` \(the build failed\)\n2\. Go to G3 → `g3`\nChoose one: call `tomAi_setProcessState \{decide: "<label>", reason: "<why>"\}`/);
        assert.match(processContextBlock(d, at(d, 'p2', 'choose'), '', false, opts()), /\*\*Decision step\*\* — this step chooses where the process goes next \(the user decides in the PROCESS view\)[\s\S]*An agent does not decide it\./);
    });

    test('PRDE-5: the state file keeps the jumps and the agent\'s choice; Back is a correction', () => {
        const d = def();
        let s = go(d, selectProcess(d), 'proceed', { fast: 'yes' });
        s = go(d, s, 'finish', { fast: 'yes' });
        const withChoice = { ...s, decide: { target: 1, reason: 'why' } };
        const again = parseProcessState(stringifyProcessState(withChoice, '2026-11-14T18:00:00Z'));
        assert.deepEqual(again.jumps, s.jumps);
        assert.deepEqual(again.decide, { target: 1, reason: 'why' });
        assert.equal(jumpRecordText(s.jumps![0]), 'p1 #1 › route #1 → p3 #1 › ship #1: Straight to shipping (automatic, `fast` is `yes` holds)');
        // Back from P2's first step into P1 and on again: P2 is entered at the iteration it had.
        const review = trackStepIterations(at(d, 'p1', 'g1'), at(d, 'p2', 'review'));
        const back = go(d, review, 'back');
        assert.equal(back.phase, 'p1');
        assert.deepEqual(back.phaseIterations, { p1: 1 }, 'Back records nothing for the phase it corrects');
        assert.equal(back.correction, undefined, 'the mark is never kept');
    });
});

describe('non-linear processes (vscimpb96)', () => {
    const GRAPH = `
id: graph
name: Graph
phases:
  - id: start
    name: Start
    next:
      - { phase: alpha, label: The alpha way, when: { var: way, equals: alpha } }
      - { phase: beta, label: The beta way, when: { var: way, equals: beta } }
      - { phase: solo, label: Alone, when: { var: way, equals: solo } }
    steps: [{ id: s1, name: S1 }]
    gate: { id: g, name: Start gate }
  - id: alpha
    name: Alpha
    next: [join]
    steps: [{ id: a1, name: A1 }]
    gate: { id: g, name: Alpha gate }
  - id: beta
    name: Beta
    next: [join]
    steps: [{ id: b1, name: B1 }]
    gate: { id: g, name: Beta gate }
  - id: solo
    name: Solo
    next: []
    steps: [{ id: o1, name: O1 }]
    gate: { id: g, name: Solo gate }
  - id: join
    name: Join
    steps: [{ id: j1, name: J1 }]
    gate: { id: g, name: Join gate }
`;
    const def = (): ProcessDefinition => {
        const r = parseProcessYaml(GRAPH);
        assert.deepEqual(r.errors, []);
        return r.definition!;
    };
    const opts = (vars: Record<string, string> = {}) => ({ lookup: (n: string) => vars[n], now: '2026-11-14T19:30:00.000Z' });
    const pos = (s: ReturnType<typeof selectProcess>): string => `${s.phase}#${s.phaseIteration}/${s.step}#${s.stepIteration}${s.decision ? ' (decision)' : ''}${s.completed ? ' (finished)' : ''}`;
    const go = (d: ProcessDefinition, s: ReturnType<typeof selectProcess>, kind: string, vars: Record<string, string> = {}, label?: string) => {
        const all = [...availableMoves(d, s, opts(vars)), ...(decisionAt(d, s, opts(vars))?.options ?? [])];
        const m = all.find((x) => x.kind === kind && (label === undefined || x.label === label));
        assert.ok(m, `${kind} ${label ?? ''} at ${pos(s)}: ${all.map((x) => `${x.kind} ${x.label}`).join('; ')}`);
        return trackStepIterations(s, m!.target);
    };
    const options = (d: ProcessDefinition, s: ReturnType<typeof selectProcess>, vars: Record<string, string> = {}): string[] =>
        decisionAt(d, s, opts(vars))!.options.map((o) => `${o.kind} ${o.label}`);
    /** From a phase's first step to the decision after its gate. */
    const toGate = (d: ProcessDefinition, s: ReturnType<typeof selectProcess>, vars: Record<string, string> = {}) => go(d, go(d, s, 'proceed', vars), 'proceed', vars);
    const bad = (edit: (raw: any) => void): string => {
        const raw = parse(GRAPH);
        edit(raw);
        return validateProcessDefinition(raw).errors.map((e) => `${e.path}: ${e.message}`).join('\n');
    };

    test('NL-1: validated — every phase reached, every path ends; the schema agrees; written back as written', () => {
        const d = def();
        const graph = phaseGraph(d.phases);
        assert.deepEqual(Object.fromEntries(graph.edges), { start: ['alpha', 'beta', 'solo'], alpha: ['join'], beta: ['join'], solo: [], join: [] });
        assert.deepEqual(graph.ends, ['solo', 'join']);
        const text = stringifyProcessDefinition(d);
        assert.match(text, /next:\n\s+- join\n/, 'a plain entry stays a plain id');
        assert.match(text, /next: \[\]/);
        assert.deepEqual(parseProcessYaml(text).definition, d);
        assert.match(bad((r) => { r.phases[1].next = ['nowhere']; }), /phases\[1\]\.next\[0\]: no phase "nowhere"/);
        assert.match(bad((r) => { r.phases[1].next = ['alpha']; }), /a phase cannot follow itself/);
        assert.match(bad((r) => { r.phases[0].next = [{ phase: 'alpha', end: true }]; }), /exactly one of `phase: <id>` and `end: true`/);
        assert.match(bad((r) => { r.phases[0].next.pop(); }), /phases\[3\]: the phase "solo" is never reached/);
        assert.match(bad((r) => { r.phases[3].next = ['alpha']; r.phases[1].next = ['solo']; r.phases[2].next = ['solo']; }), /from the phase "alpha" the process never ends[\s\S]*from the phase "solo" the process never ends/);
        const schema = JSON.parse(readFileSync(join(__dirname, '..', '..', '..', 'src', 'config', 'process.schema.json'), 'utf-8'));
        const validate = new Ajv2020({ allErrors: true, strict: false }).compile(schema);
        assert.equal(validate(parse(GRAPH)), true, JSON.stringify(validate.errors));
        const wrong = parse(GRAPH);
        wrong.phases[0].next[0].go = 'x';
        assert.equal(validate(wrong), false);
    });

    test('NL-2: runs as decided — two branches meet at Join, one ends on its own; the path is recorded', () => {
        const d = def();
        const atStart = toGate(d, selectProcess(d), { way: 'alpha' });
        assert.equal(pos(atStart), 'start#1/g#1 (decision)');
        assert.deepEqual(options(d, atStart, { way: 'alpha' }).filter((o) => o.startsWith('gate-passed')), ['gate-passed Gate passed — go on to The alpha way'], 'only the branch whose condition holds');
        let s = go(d, atStart, 'gate-passed', { way: 'alpha' });
        assert.equal(pos(s), 'alpha#1/a1#1');
        s = toGate(d, s);
        assert.deepEqual(options(d, s).filter((o) => o.startsWith('gate-passed')), ['gate-passed Gate passed — go on to Join › J1']);
        s = go(d, s, 'gate-passed');
        assert.equal(pos(s), 'join#1/j1#1', 'the branches meet');
        s = toGate(d, s);
        assert.deepEqual(options(d, s)[0], 'finish-process Gate passed — finish the process');
        assert.deepEqual(s.phasePath!.map((e) => e.phase), ['start', 'alpha', 'join'], 'the path taken');
        // Nothing decided: you choose among all three; beta meets alpha's join, solo ends on its own.
        assert.deepEqual(options(d, atStart).filter((o) => o.startsWith('gate-passed')), ['gate-passed Gate passed — go on to The alpha way', 'gate-passed Gate passed — go on to The beta way', 'gate-passed Gate passed — go on to Alone']);
        let b = go(d, atStart, 'gate-passed', {}, 'Gate passed — go on to The beta way');
        b = go(d, toGate(d, b), 'gate-passed');
        assert.equal(pos(b), 'join#1/j1#1');
        let o = go(d, atStart, 'gate-passed', {}, 'Gate passed — go on to Alone');
        o = toGate(d, o);
        assert.deepEqual(options(d, o).filter((x) => !x.startsWith('gate-failed') && !x.startsWith('phase-start') && !x.startsWith('back-phase')), ['finish-process Gate passed — finish the process'], 'solo ends the process');
        assert.equal(go(d, o, 'finish-process').completed, true);
    });

    test('NL-3: the previous phase is the one the process came from', () => {
        const d = def();
        let s = go(d, toGate(d, selectProcess(d), { way: 'beta' }), 'gate-passed', { way: 'beta' });
        s = go(d, toGate(d, s), 'gate-passed');
        assert.equal(pos(s), 'join#1/j1#1');
        const back = availableMoves(d, s, opts()).find((m) => m.kind === 'back-phase')!;
        assert.equal(back.label, 'Back to the start of the previous phase (Beta)', 'not Solo, the phase before Join in the definition');
        assert.equal(pos(back.target), 'beta#1/b1#1', 'Beta is not repeatable: it stays at 1');
        // Back across the boundary is a correction: the path drops the phase it leaves.
        const corrected = go(d, s, 'back');
        assert.equal(corrected.phase, 'beta');
        assert.deepEqual(corrected.phasePath!.map((e) => e.phase), ['start', 'beta']);
        assert.deepEqual(parseProcessState(stringifyProcessState(s, '2026-11-14T19:30:00Z')).phasePath, s.phasePath, 'kept in the state file');
    });

    test('NL-4: a goto step passes the other alternative', () => {
        const yaml = [
            'id: alt', 'phases:',
            '  - id: p1', '    name: P1', '    steps:',
            '      - { id: a, name: A, when: { var: way, equals: a } }',
            '      - { id: toend, name: To the end, goto: p1/c }',
            '      - { id: b, name: B, when: { var: way, equals: b } }',
            '      - { id: c, name: C }',
            '    gate: { id: g }', '',
        ].join('\n');
        const r = parseProcessYaml(yaml);
        assert.deepEqual(r.errors, []);
        const d = r.definition!;
        const s = go(d, selectProcess(d), 'proceed', { way: 'a' });
        assert.equal(pos(s), 'p1#1/c#1', 'A ran; the goto passes B');
        assert.deepEqual([s.jumps![0].label, s.jumps![0].by], ['Go to C', 'condition']);
        assert.equal(pos(go(d, { ...selectProcess(d), step: 'toend' }, 'skip', { way: 'b' })), 'p1#1/b#1', 'Skip passes the goto itself by');
        const badGoto = (edit: (raw: any) => void): string => { const raw = parse(yaml); edit(raw); return validateProcessDefinition(raw).errors.map((e) => `${e.path}: ${e.message}`).join('\n'); };
        assert.match(badGoto((x) => { x.phases[0].steps[1].goto = 'p1/nope'; }), /steps\[1\]\.goto: no step or phase "p1\/nope"/);
        assert.match(badGoto((x) => { x.phases[0].steps[1].goto = 'toend'; }), /a goto step cannot go to itself/);
        assert.match(badGoto((x) => { x.phases[0].steps[1].decision = { targets: [{ to: 'c' }] }; }), /a step is a goto or a decision step, not both/);
        assert.match(badGoto((x) => { x.phases[0].gate.goto = 'c'; }), /gate\.goto: a gate is decided by Gate passed \/ failed/);
        assert.match(stringifyProcessDefinition(d), /goto: p1\/c/, 'written back');
    });
});
