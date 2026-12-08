/**
 * A process's general settings and its guidelines per process type (utils/processSettings.ts, collab_execution
 * 03_cex3), through the process validator (utils/processDefinition.ts) and the schema.
 *
 *   PS-1 every switch with its values accepted; each refused with a wrong value
 *   PS-2 an unknown switch; the revisioning mode, branch creation and the phase hold named as no setting
 *   PS-3 the what-changed switches equal the triggers of services/whatChanged.ts
 *   PS-4 guidelines: each process type with each form (a choice, a list, a `+` list, remove); an unknown process
 *        type; a malformed value; against the store: an unknown aspect, an unknown choice; an extension-set aspect
 *   PS-5 written back and read back; the schema agrees
 */

/* eslint-disable @typescript-eslint/naming-convention -- heartbeat entry times and YAML keys as keys */
import test, { describe } from 'node:test';
import assert from 'node:assert/strict';
import * as fs from 'fs';
import * as path from 'path';
import Ajv2020 from 'ajv/dist/2020';

import { PROCESS_SETTINGS, WHAT_CHANGED_SWITCHES, processGuidelinesProblems, processSettingsProblems } from '../processSettings.js';
import { WHAT_CHANGED_DEFAULTS } from '../../services/whatChanged.js';
import { parseProcessYaml, stringifyProcessDefinition, validateProcessDefinition } from '../processDefinition.js';
import type { AspectSection } from '../aspectGuidelines.js';

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Json = any;

const EXT = path.resolve(__dirname, '..', '..', '..');
const schema = JSON.parse(fs.readFileSync(path.join(EXT, 'src', 'config', 'process.schema.json'), 'utf8'));
const schemaValid = new Ajv2020({ allErrors: true, strict: false }).compile(schema);

const proc = (top: object): Json => ({ id: 'p', ...top, phases: [{ id: 'a', steps: [{ id: 's', prompt: 'x' }] }] });
const errors = (raw: unknown, sections?: AspectSection[]): string[] =>
    validateProcessDefinition(raw, sections ? { aspectSections: sections } : {}).errors.map((e) => `${e.path}: ${e.message}`);
const settings = (s: object): string[] => processSettingsProblems(s).map((p) => `${p.path}: ${p.message}`);

const section = (id: string, options: string[]): AspectSection => ({ id, name: id, label: id, placement: 'user', options: options.map((name) => ({ name, text: name })) });
const SECTIONS = [section('commit', ['per-todo', 'per-group', 'none']), section('language', ['dart', 'typescript', 'react'])];

describe('process settings and guidelines', () => {
    test('PS-1: every switch and value', () => {
        const full = {
            review: 'no_review', leases: 'off', branches: { autoMerge: false }, releaseMaster: { quietCheckMinutes: 0 },
            whatChanged: { enabled: true, finishedTodo: false, finishedGroup: true, releasePhaseFinished: true, releaseTagged: false, merge: true },
            heartbeat: { '12:30': true, '21:00': false },
        };
        assert.deepEqual(settings(full), []);
        assert.deepEqual(errors(proc({ settings: full })), []);
        assert.equal(schemaValid(proc({ settings: full })), true, JSON.stringify(schemaValid.errors));
        for (const v of ['review', 'no_review', 'default']) { assert.deepEqual(settings({ review: v }), [], v); }
        for (const v of ['on', 'off']) { assert.deepEqual(settings({ leases: v }), [], v); }
        assert.deepEqual(settings({ releaseMaster: { quietCheckMinutes: 15 } }), []);
        assert.deepEqual(settings({ review: 'maybe' }), ['settings.review: one of review, no_review, default']);
        assert.deepEqual(settings({ leases: true }), ['settings.leases: one of on, off']);
        assert.deepEqual(settings({ branches: { autoMerge: 'yes' } }), ['settings.branches.autoMerge: true or false']);
        assert.deepEqual(settings({ branches: true }), ['settings.branches: a map of autoMerge']);
        assert.deepEqual(settings({ releaseMaster: { quietCheckMinutes: -1 } }), ['settings.releaseMaster.quietCheckMinutes: a whole number of minutes, 0 off']);
        assert.deepEqual(settings({ releaseMaster: { quietCheckMinutes: 2.5 } }), ['settings.releaseMaster.quietCheckMinutes: a whole number of minutes, 0 off']);
        assert.deepEqual(settings({ whatChanged: { merge: 1 } }), ['settings.whatChanged.merge: true or false']);
        assert.deepEqual(settings({ heartbeat: { '25:00': true, '09:15': 'on' } }), ['settings.heartbeat.25:00: the key is an entry\'s time, HH:MM', 'settings.heartbeat.09:15: true or false']);
        assert.deepEqual(errors(proc({ settings: 'all' })), ['settings: a map of the switches review, leases, branches, releaseMaster, whatChanged, heartbeat']);
        assert.equal(schemaValid(proc({ settings: { review: 'maybe' } })), false);
    });

    test('PS-2: unknown switches and what has none', () => {
        assert.deepEqual(settings({ colour: 'blue' }), ['settings.colour: no switch "colour" (known: review, leases, branches, releaseMaster, whatChanged, heartbeat)']);
        assert.deepEqual(settings({ whatChanged: { pushed: true } }), ['settings.whatChanged.pushed: no switch "pushed" (known: enabled, finishedTodo, finishedGroup, releasePhaseFinished, releaseTagged, merge)']);
        assert.match(settings({ revisioning_mode: 'main' })[0], /^settings\.revisioning_mode: the revisioning mode is no setting/);
        assert.match(settings({ branches: { create: false } })[0], /^settings\.branches\.create: branch and worktree creation has no switch/);
        assert.match(settings({ phaseHold: false })[0], /^settings\.phaseHold: the phase hold has no switch/);
        assert.equal(schemaValid(proc({ settings: { colour: 'blue' } })), false);
    });

    test('PS-3: the what-changed switches are the triggers', () => {
        assert.deepEqual([...WHAT_CHANGED_SWITCHES].sort(), Object.keys(WHAT_CHANGED_DEFAULTS).sort());
        assert.deepEqual(Object.keys((PROCESS_SETTINGS.whatChanged as { keys: object }).keys), [...WHAT_CHANGED_SWITCHES]);
    });

    test('PS-4: guidelines per process type', () => {
        const forms = { release: { commit: 'per-group' }, group: { language: ['dart', 'typescript'] }, todo: { language: ['+react'] }, prompt: { commit: 'remove' } };
        assert.deepEqual(errors(proc({ guidelines: forms }), SECTIONS), []);
        assert.deepEqual(errors(proc({ guidelines: forms })), [], 'without the store: the form only');
        assert.equal(schemaValid(proc({ guidelines: forms })), true, JSON.stringify(schemaValid.errors));
        assert.deepEqual(errors(proc({ guidelines: { feature: { commit: 'none' } } })), ['guidelines.feature: no process type "feature" (release, group, todo, prompt)']);
        assert.equal(schemaValid(proc({ guidelines: { feature: { commit: 'none' } } })), false);
        assert.deepEqual(errors(proc({ guidelines: { todo: 'dart' } })), ['guidelines.todo: a map of aspect → a choice, a list of choices (all with "+" to add) or "remove"']);
        assert.deepEqual(errors(proc({ guidelines: { todo: { language: ['+dart', 'react'] } } })),
            ['guidelines.todo.language: an aspect name mapped to a choice, a list of choices (all with "+" to add) or "remove"'], 'a list mixing + and plain');
        assert.deepEqual(errors(proc({ guidelines: { todo: { styling: 'tailwind' } } }), SECTIONS),
            ['guidelines.todo.styling: "styling" is no guideline aspect (aspects: commit, language)']);
        assert.deepEqual(errors(proc({ guidelines: { group: { commit: 'per-release' } } }), SECTIONS),
            ['guidelines.group.commit: "per-release" is no choice of "commit" (choices: per-todo, per-group, none, remove)']);
        assert.deepEqual(processGuidelinesProblems({ todo: { commit: 'per-todo' } }, { sections: SECTIONS, extensionSet: (a) => a === 'commit' }).map((p) => `${p.path}: ${p.message}`),
            ['guidelines.todo.commit: the aspect "commit" is set by the extension, not by a process']);
    });

    test('PS-5: written back and read back', () => {
        const top = { settings: { review: 'no_review', heartbeat: { '12:30': false } }, guidelines: { todo: { commit: 'per-todo' } } };
        const def = validateProcessDefinition(proc(top)).definition!;
        const text = stringifyProcessDefinition(def);
        assert.match(text, /^id: p\nsettings:\n {2}review: no_review\n {2}heartbeat:\n {4}"12:30": false\nguidelines:\n {2}todo:\n {4}commit: per-todo\nphases:/);
        const back = parseProcessYaml(text);
        assert.deepEqual(back.errors, []);
        assert.deepEqual([back.definition!.settings, back.definition!.guidelines], [top.settings, top.guidelines]);
        assert.equal(parseProcessYaml(text.replace('review: no_review', 'review: off')).errors[0].path, 'settings.review');
    });
});
