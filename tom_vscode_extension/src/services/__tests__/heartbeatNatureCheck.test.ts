/**
 * The heartbeat's weekly nature check, its pure parts (services/heartbeatNatureCheck.ts; aog6).
 *
 *   HNC-1 due: never run, the interval passed; not due inside it; never with 0 days; the configured interval (default 7)
 *   HNC-2 the record of `buildkit :check --json`: a `.missing` finding with its `--fix` command is repairable, an
 *         `.unknown` one (or one without a fix) a decision; other rules' items left out
 *   HNC-3 the prompt's section: repairs with their commands and the commit, decisions as todos, no findings, a run
 *         that could not run, the last run and its next due date, off
 *   HNC-4 the repositories: inside the workspace folder checked (absolute), outside named; the buildkit arguments
 */

import test, { describe } from 'node:test';
import assert from 'node:assert/strict';

import {
    DEFAULT_NATURE_CHECK_DAYS, formatNatureCheck, natureCheckArgs, natureCheckDays, natureCheckDue, natureCheckPaths, natureCheckRecord,
    parseNatureCheckRecord, type NatureCheckRun,
} from '../heartbeatNatureCheck.js';

/** A `buildkit :check --json` record as the rule writes it (buildkit 1.129). */
const RECORD = JSON.stringify({
    formatVersion: 1,
    run: { id: 'r1', exitCode: 1 },
    items: [
        { kind: 'rule', id: 'natures.declared', scope: { kind: 'project', path: 'tom_ai/vscode/tom_vscode_scripting_api' }, status: 'fail', findings: [{
            ruleId: 'natures.declared', severity: 'error', code: 'natures.declared.missing',
            message: 'the catalogue expects the custom nature `tom-published` (…), but buildkit.yaml does not declare it: add it to `natures:`',
            location: { file: 'tom_ai/vscode/tom_vscode_scripting_api/buildkit.yaml' }, evidence: 'tom-published',
            repeat: 'cd tom_ai/vscode/tom_vscode_scripting_api && buildkit :check --scope "$PWD" --rule natures.declared --fix',
        }] },
        { kind: 'rule', id: 'natures.declared', scope: { kind: 'project', path: 'tom_ai/vscode/yaml_graph_core' }, status: 'fail', findings: [{
            ruleId: 'natures.declared', severity: 'error', code: 'natures.declared.unknown',
            message: 'buildkit.yaml declares the custom nature `tom-old`, which the catalogue does not know',
            location: { file: 'tom_ai/vscode/yaml_graph_core/buildkit.yaml' }, evidence: 'tom-old',
            repeat: 'cd tom_ai/vscode/yaml_graph_core && buildkit :check --scope "$PWD" --rule natures.declared',
        }] },
        { kind: 'rule', id: 'natures.declared', scope: { kind: 'project', path: 'tom_ai/vscode/tom_tac_service' }, status: 'pass', findings: [] },
        { kind: 'rule', id: 'docs.links', scope: { kind: 'project', path: 'x' }, status: 'fail', findings: [{ code: 'docs.links.dead', message: 'not ours' }] },
    ],
});

const NOW = new Date('2027-01-09T12:30:00Z');

describe('the heartbeat\'s nature check (aog6)', () => {
    test('HNC-1: due', () => {
        assert.equal(natureCheckDue(undefined, NOW, 7), true, 'never run');
        assert.equal(natureCheckDue({ at: '2027-01-02T12:30:00.000Z', findings: 0, repairable: 0, decisions: 0 }, NOW, 7), true, 'exactly 7 days');
        assert.equal(natureCheckDue({ at: '2027-01-03T09:00:00.000Z', findings: 0, repairable: 0, decisions: 0 }, NOW, 7), false, 'inside the week');
        assert.equal(natureCheckDue(undefined, NOW, 0), false, '0 days: off');
        assert.equal(natureCheckDue({ at: 'garbled', findings: 0, repairable: 0, decisions: 0 }, NOW, 7), true, 'an unreadable time is due');
        assert.deepEqual([natureCheckDays(undefined), natureCheckDays(3), natureCheckDays(0), natureCheckDays(-1), natureCheckDays('7')], [DEFAULT_NATURE_CHECK_DAYS, 3, 0, 7, 7]);
    });

    test('HNC-2: the record', () => {
        const findings = parseNatureCheckRecord(RECORD);
        assert.deepEqual(findings.map((f) => [f.kind, f.project, f.nature, f.code]), [
            ['repair', 'tom_ai/vscode/tom_vscode_scripting_api', 'tom-published', 'natures.declared.missing'],
            ['decide', 'tom_ai/vscode/yaml_graph_core', 'tom-old', 'natures.declared.unknown'],
        ], 'other rules left out');
        assert.match(findings[0].fix!, /--rule natures\.declared --fix$/);
        assert.equal(findings[1].fix, undefined, 'an unknown nature has no fix');
        const noFix = parseNatureCheckRecord(JSON.stringify({ items: [{ id: 'natures.declared', scope: { path: 'p' }, findings: [{ code: 'natures.declared.missing', message: 'm' }] }] }));
        assert.equal(noFix[0].kind, 'decide', 'a missing nature without its fix command is decided, not guessed');
        assert.deepEqual(natureCheckRecord({ ok: true, findings, checked: ['r'], outside: [] }, NOW), { at: NOW.toISOString(), findings: 2, repairable: 1, decisions: 1 });
        assert.deepEqual(natureCheckRecord({ ok: false, error: 'no buildkit', checked: [], outside: [] }, NOW), { at: NOW.toISOString(), findings: 0, repairable: 0, decisions: 0, error: 'no buildkit' });
    });

    test('HNC-3: the prompt\'s section', () => {
        const run: NatureCheckRun = { ok: true, findings: parseNatureCheckRecord(RECORD), checked: ['inhouse/x/tom_ai/vscode'], outside: ['.'] };
        const text = formatNatureCheck({ run, last: natureCheckRecord(run, NOW), intervalDays: 7 });
        assert.match(text, /^\*\*Nature check\*\* \(`buildkit :check --rule natures\.declared`[^)]*, every 7 days\): ran now: 2 finding\(s\), 1 to repair, 1 to decide\./);
        assert.match(text, /Checked: `inhouse\/x\/tom_ai\/vscode`\. Not checked \(outside this workspace folder\): `\.`\./);
        assert.match(text, /\*\*Repair in this heartbeat\*\* \(1;[\s\S]*Run each command from the Tom root \(its paths are relative to it\)[\s\S]*commit the changed `buildkit\.yaml` files with this heartbeat's work[\s\S]*- `tom_ai\/vscode\/tom_vscode_scripting_api` — `tom-published`: [\s\S]*\n {2}`cd tom_ai\/vscode\/tom_vscode_scripting_api && buildkit :check --scope "\$PWD" --rule natures\.declared --fix`/);
        assert.match(text, /\*\*Decide\*\* \(1\): file one decision todo in this quest for each \(`decision-needed`[\s\S]*- `tom_ai\/vscode\/yaml_graph_core` — `tom-old`/);
        assert.match(formatNatureCheck({ run: { ok: true, findings: [], checked: ['r'], outside: [] }, intervalDays: 7 }), /ran now: no findings\./);
        assert.match(formatNatureCheck({ run: { ok: false, error: 'buildkit not found', checked: ['r'], outside: [] }, intervalDays: 7 }), /ran now and could not run: buildkit not found[\s\S]*Say so in the report/);
        assert.match(formatNatureCheck({ last: { at: '2027-01-05T12:30:00.000Z', findings: 3, repairable: 3, decisions: 0 }, intervalDays: 7 }), /last run 2027-01-05T12:30:00\.000Z: 3 finding\(s\); next due 2027-01-12\./);
        assert.match(formatNatureCheck({ intervalDays: 0 }), /- off \(`questKeeperHeartbeat\.natureCheckDays` is 0\)\./);
        assert.match(formatNatureCheck({ intervalDays: 7 }), /not run yet on this host/);
        assert.match(formatNatureCheck({ run: { ok: true, findings: [], checked: [], outside: ['.'] }, intervalDays: 7 }), /No repository of the quest is in this workspace folder: nothing checked\. Not checked \(outside this workspace folder\): `\.`/);
    });

    test('HNC-4: the repositories and the arguments', () => {
        const split = natureCheckPaths('/root', '/root/inhouse/ws', ['inhouse/ws/tom_ai/vscode', '.', 'inhouse/other', 'inhouse/ws', 'inhouse/wsx/a/']);
        assert.deepEqual(split, {
            inside: [{ repo: 'inhouse/ws/tom_ai/vscode', abs: '/root/inhouse/ws/tom_ai/vscode' }, { repo: 'inhouse/ws', abs: '/root/inhouse/ws' }],
            outside: ['.', 'inhouse/other', 'inhouse/wsx/a/'],
        }, 'the root and a sibling with a common prefix are outside');
        assert.deepEqual(natureCheckArgs('/root/inhouse/ws', ['/a', '/b']), ['-R', '/root/inhouse/ws', ':check', '--rule', 'natures.declared', '--json', '--path', '/a', '--path', '/b']);
    });
});
