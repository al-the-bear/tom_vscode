/**
 * Saving the todo detail form (src/utils/todoFormSave.ts): the save is skipped only when nothing the
 * form sends differs from the todo on disk.
 *
 *   TFS-1 an untouched form is no change
 *   TFS-2 unticking (or ticking) "Your to do" alone is a change — it was skipped, so the mark could not be
 *         cleared; so is a changed Created date
 *   TFS-3 every other field the form sends counts too; absent and empty agree
 *   TFS-4 a group todo's members (`comprised_of`): a member removed, added or moved alone is a change — it was
 *         skipped, so a removed member came back; a form without members (undefined) on a todo without any is none
 *   TFS-5 (tododetail1) every field the form sends counts, not only a fixed list: `due`, `role`, `profile`, the release
 *         fields and the new fields (`blocked_until`, `remind_target`, `remind_prompt`, `claim_hold`, `claim_free`,
 *         `estimate`) — a change of one alone is written; the flags agree with absent when false; a form without a
 *         section (undefined) changes nothing
 *   TFS-6 (tododetail1) the schema checks of the new fields: blocked_until's pattern, an ISO-8601 estimate,
 *         remind_target `<quest>/<run>`, text and flags; empty values pass (they remove the field)
 *   TFS-7 (tododetail1) the record as All fields (YAML) shows it: every field, the unnamed ones (`_extra`) among
 *         them, the reader's bookkeeping left out
 *   TFS-8 (rmcfollow23) a group todo's `leases` and `ordered`: each alone is a change; `ordered` false agrees with
 *         absent, `leases` '' with absent; a form without them (not a group) changes nothing; the checks take
 *         `whole-group` / `per-member` / empty and true / false, and name anything else
 */

/* eslint-disable @typescript-eslint/naming-convention -- field names are the todo schema's YAML keys (snake_case) */
import test, { describe } from 'node:test';
import assert from 'node:assert/strict';

import { todoFormFieldError, todoFormUnchanged, todoRecordYaml } from '../todoFormSave.js';

const CURRENT = {
    title: 'T', status: 'not-started', priority: 'high', description: 'D', tags: ['a'], dependencies: undefined,
    blocked_by: undefined, notes: undefined, scope: undefined, references: undefined, decisions: undefined,
    created: '2026-11-01', completed_date: undefined, completed_by: undefined, user_action: true,
};
const FORM = { ...CURRENT };

describe('todo form save', () => {
    test('TFS-1: untouched', () => {
        assert.equal(todoFormUnchanged(CURRENT, FORM), true);
    });

    test('TFS-2: Your to do and Created', () => {
        assert.equal(todoFormUnchanged(CURRENT, { ...FORM, user_action: false }), false, 'unticked');
        assert.equal(todoFormUnchanged({ ...CURRENT, user_action: undefined }, { ...FORM, user_action: true }), false, 'ticked');
        assert.equal(todoFormUnchanged({ ...CURRENT, user_action: undefined }, { ...FORM, user_action: false }), true, 'absent = false');
        assert.equal(todoFormUnchanged(CURRENT, { ...FORM, user_action: undefined }), true, 'a form without the box changes nothing');
        assert.equal(todoFormUnchanged(CURRENT, { ...FORM, created: '2026-11-02' }), false);
    });

    test('TFS-3: the other fields', () => {
        for (const [key, value] of Object.entries({
            title: 'U', status: 'completed', priority: 'low', description: 'E', tags: ['b'], dependencies: ['x'],
            blocked_by: ['y'], notes: 'n', scope: { area: 'a' }, references: [{ path: 'p' }],
            decisions: [{ summary: 's', decision_needed: 'd' }], completed_date: '2026-11-06', completed_by: 'me',
        })) {
            assert.equal(todoFormUnchanged(CURRENT, { ...FORM, [key]: value }), false, key);
        }
        assert.equal(todoFormUnchanged({ ...CURRENT, notes: '' }, { ...FORM, notes: undefined }), true, 'empty and absent agree');
    });

    test('TFS-4: a group todo\'s members', () => {
        const group = { ...CURRENT, status: 'group', comprised_of: ['a1', 'a2'] };
        assert.equal(todoFormUnchanged(group, { ...group }), true, 'untouched');
        assert.equal(todoFormUnchanged(group, { ...group, comprised_of: ['a1'] }), false, 'a member removed');
        assert.equal(todoFormUnchanged(group, { ...group, comprised_of: [] }), false, 'the last members removed');
        assert.equal(todoFormUnchanged(group, { ...group, comprised_of: ['a1', 'a2', 'a3'] }), false, 'a member added');
        assert.equal(todoFormUnchanged(group, { ...group, comprised_of: ['a2', 'a1'] }), false, 'the order changed');
        assert.equal(todoFormUnchanged(CURRENT, { ...FORM, comprised_of: undefined }), true, 'no members, none sent');
        assert.equal(todoFormUnchanged({ ...CURRENT, status: 'group' }, { ...FORM, status: 'group', comprised_of: [] }), true, 'an empty group, [] sent');
    });

    test('TFS-5: every field the form sends', () => {
        for (const [key, value] of Object.entries({
            due: '2026-12-20', role: 'software_engineer', profile: 'sdk', work_analysis: 'How.', product: 'tom_uam', review: 'review',
            blocked_until: ['tom_build_base >= 2.4.0'], remind_target: 'q1/default', remind_prompt: 'p', claim_hold: true, claim_free: true, estimate: 'PT2H',
        })) {
            assert.equal(todoFormUnchanged(CURRENT, { ...FORM, [key]: value }), false, key);
        }
        const flagged = { ...CURRENT, claim_hold: true };
        assert.equal(todoFormUnchanged(flagged, { ...FORM, claim_hold: false }), false, 'unticked');
        assert.equal(todoFormUnchanged(CURRENT, { ...FORM, claim_hold: false, claim_free: false }), true, 'false = absent');
        const set = { ...CURRENT, estimate: 'PT2H', blocked_until: ['a >= 1.0.0'], remind_target: 'q/r' };
        assert.equal(todoFormUnchanged(set, { ...set }), true, 'untouched');
        assert.equal(todoFormUnchanged(set, { ...FORM, estimate: undefined, blocked_until: undefined, remind_target: undefined }), true, 'no such section: nothing changes');
        assert.equal(todoFormUnchanged(set, { ...set, estimate: '', blocked_until: null, remind_target: '' }), false, 'emptied: a change (removed)');
    });

    test('TFS-6: the schema checks', () => {
        assert.equal(todoFormFieldError({ blocked_until: ['tom_build_base >= 2.4.0', 'x > 1.0.0'], estimate: 'PT1H30M', remind_target: 'tom_uam/default', remind_prompt: 'p', claim_hold: true, claim_free: false }), undefined);
        assert.equal(todoFormFieldError({ blocked_until: null, estimate: '', remind_target: '', remind_prompt: '' }), undefined, 'empty removes');
        for (const ok of ['P1D', 'PT2H', 'P2W', 'P1Y2M3DT4H5M6S', 'PT0.5S']) { assert.equal(todoFormFieldError({ estimate: ok }), undefined, ok); }
        for (const bad of ['2h', 'P', 'PT', 'P1H', 'pt2h']) { assert.match(todoFormFieldError({ estimate: bad }) ?? '', /estimate: .* no ISO-8601 duration/, bad); }
        assert.match(todoFormFieldError({ blocked_until: ['tom_build_base 2.4'] }) ?? '', /blocked_until: "tom_build_base 2.4"/);
        assert.match(todoFormFieldError({ blocked_until: 'x >= 1.0.0' }) ?? '', /a list/);
        assert.match(todoFormFieldError({ remind_target: 'tom_uam' }) ?? '', /<quest>\/<run>/);
        assert.match(todoFormFieldError({ claim_hold: 'yes' }) ?? '', /claim_hold: true or false/);
        assert.match(todoFormFieldError({ remind_prompt: 3 }) ?? '', /remind_prompt: text/);
    });

    test('TFS-8: a group todo\'s leases and ordered', () => {
        const group = { id: 'g', title: 'G', status: 'group', comprised_of: ['a'] };
        assert.equal(todoFormUnchanged(group, { ...group, leases: 'whole-group' }), false, 'leases set');
        assert.equal(todoFormUnchanged(group, { ...group, ordered: true }), false, 'ordered ticked');
        assert.equal(todoFormUnchanged(group, { ...group, leases: '', ordered: false }), true, 'empty and false = absent');
        assert.equal(todoFormUnchanged({ ...group, leases: 'whole-group', ordered: true }, { ...group, leases: '', ordered: false }), false, 'both cleared');
        assert.equal(todoFormUnchanged({ ...group, leases: 'whole-group', ordered: true }, { ...group }), true, 'a form without them changes nothing');
        assert.equal(todoFormFieldError({ leases: 'whole-group', ordered: true }), undefined);
        assert.equal(todoFormFieldError({ leases: 'per-member', ordered: false }), undefined);
        assert.equal(todoFormFieldError({ leases: '', ordered: null }), undefined, 'empty removes them');
        assert.match(todoFormFieldError({ leases: 'all' }) ?? '', /leases: "all" — whole-group/);
        assert.match(todoFormFieldError({ ordered: 'yes' }) ?? '', /ordered: true or false/);
    });

    test('TFS-7: the record as YAML', () => {
        const yaml = todoRecordYaml({ id: 'r1', status: 'not-started', estimate: 'PT2H', _sourceFile: 'todos.q.todo.yaml', _extra: { migrated_from: 'old/r1', execution_role: 'dev' } });
        assert.equal(yaml, 'id: r1\nstatus: not-started\nestimate: PT2H\nmigrated_from: old/r1\nexecution_role: dev\n');
    });
});
