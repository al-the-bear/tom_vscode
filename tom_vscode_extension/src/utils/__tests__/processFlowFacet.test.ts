/**
 * The flow facet (release_cycles 02b_rcy1a: utils/processFlowFacet.ts), the entry helpers it extends
 * (utils/processItem.ts, utils/processStateYaml.ts) and the repository's state-only processes
 * (utils/processRepository.ts).
 *
 *   FF-1 a valid facet parses: statuses with their end flag, the default historyLimit, a reopen transition
 *   FF-2 every refusal: an undeclared start or transition status, an end status without a mapping, a mapping to no
 *        core status or of no end status, an end status with an outgoing transition not marked `reopen`, a `reopen`
 *        out of a status that is no end, an unknown actor, an unknown key, a bad historyLimit
 *   FF-3 transitions by actor: allowed, refused for the wrong actor (with the moves allowed), no such move, no such status
 *   FF-4 a reopen: allowed only as marked; the core status it gives is `in-progress`
 *   FF-5 the history cap: the oldest moves dropped beyond historyLimit; the note as a notes line
 *   FF-6 coreStatusFor: in-progress while any process is open; two processes ending in turn, the last one wins;
 *        a process with prompts ends at `completed: true`; the entry just moved wins
 *   FF-7 the entry helpers: unique by process and owner; a move recorded in the history; an entry read back
 *   FF-8 the repository: a folder with a facet and no `.process.yaml` is a process of kind `flow`; every process
 *        gets its facet; a facet of another id is an error; saveFlow writes a valid facet only
 *   FF-9 the bundled schema equals `_ai`'s
 */

import test, { after, describe } from 'node:test';
import assert from 'node:assert/strict';
import * as fs from 'fs';
import * as path from 'path';
import { parse } from 'yaml';

import {
    allowedTransition, applyTransition, coreStatusFor, parseFlowYaml, startEntry, validateFlowFacet, type FlowFacet,
} from '../processFlowFacet.js';
import { entryOf, entryWith, entryWithStatus, withEntry, withoutEntry } from '../processItem.js';
import { parseProcessEntry, withEntryHistory } from '../processStateYaml.js';
import { ProcessRepository } from '../processRepository.js';
import type { TodoProcessEntry } from '../todoReleaseModel.js';

const EXT_ROOT = path.resolve(__dirname, '..', '..', '..');

const NEGOTIATION_YAML = [
    'id: negotiation',
    'statuses:',
    '  - { id: drafted, label: Drafted }',
    '  - { id: sent, label: Sent }',
    '  - { id: agreed, label: Agreed, end: true }',
    '  - { id: refused, label: Refused, end: true }',
    '  - { id: modified, label: Modified, end: true }',
    'start: drafted',
    'transitions:',
    '  - { from: drafted, to: sent, by: [agent, user] }',
    '  - { from: sent, to: agreed, by: [user] }',
    '  - { from: sent, to: refused, by: [user, tool] }',
    '  - { from: sent, to: modified, by: [user] }',
    '  - { from: refused, to: drafted, by: [user], reopen: true }',
    'endMapping: { agreed: completed, refused: cancelled, modified: decision-needed }',
    'historyLimit: 3',
    '',
].join('\n');

const TRACKING_YAML = [
    'id: tracking',
    'statuses:',
    '  - { id: filed, label: Filed }',
    '  - { id: delivered, label: Delivered, end: true }',
    'start: filed',
    'transitions:',
    '  - { from: filed, to: delivered, by: [tool, agent] }',
    'endMapping: { delivered: completed }',
    '',
].join('\n');

const facet = (text: string): FlowFacet => {
    const r = parseFlowYaml(text);
    assert.deepEqual(r.errors, []);
    return r.facet!;
};
const NEG = facet(NEGOTIATION_YAML);
const TRK = facet(TRACKING_YAML);
const facets = new Map([['negotiation', NEG], ['tracking', TRK]]);
const facetOf = (id: string): FlowFacet | undefined => facets.get(id);

const tmp = fs.mkdtempSync(path.join(EXT_ROOT, '..', '..', '..', 'ztmp', 'vscode_extension_261209_02b_rcy1a_flow-'));
after(() => fs.rmSync(tmp, { recursive: true, force: true }));

describe('the flow facet', () => {
    test('FF-1: a valid facet parses', () => {
        assert.equal(NEG.id, 'negotiation');
        assert.deepEqual(NEG.statuses.map((s) => [s.id, s.end]), [['drafted', false], ['sent', false], ['agreed', true], ['refused', true], ['modified', true]]);
        assert.equal(NEG.historyLimit, 3);
        assert.equal(TRK.historyLimit, 10, 'the default');
        assert.deepEqual(NEG.transitions[4], { from: 'refused', to: 'drafted', by: ['user'], reopen: true });
        assert.equal(NEG.endMapping.modified, 'decision-needed');
    });

    test('FF-2: every refusal', () => {
        const base = parseFlowYamlRaw(NEGOTIATION_YAML);
        const refused = (raw: Record<string, unknown>, path: string, message: RegExp): void => {
            const r = validateFlowFacet(raw);
            assert.equal(r.facet, undefined, JSON.stringify(raw));
            assert.ok(r.errors.some((e) => e.path === path && message.test(e.message)), `${path} ${message}: ${JSON.stringify(r.errors)}`);
        };
        refused({ ...base, start: 'nowhere' }, 'start', /no declared status/);
        refused({ ...base, transitions: [{ from: 'drafted', to: 'gone', by: ['user'] }] }, 'transitions[0].to', /no declared status/);
        refused({ ...base, endMapping: { agreed: 'completed', refused: 'cancelled' } }, 'endMapping', /end status "modified" has no mapping/);
        refused({ ...base, endMapping: { ...(base.endMapping as object), agreed: 'done' } }, 'endMapping.agreed', /no core status/);
        refused({ ...base, endMapping: { ...(base.endMapping as object), sent: 'completed' } }, 'endMapping.sent', /no end status/);
        refused({ ...base, transitions: [{ from: 'agreed', to: 'sent', by: ['user'] }] }, 'transitions[0]', /must be marked `reopen: true`/);
        refused({ ...base, transitions: [{ from: 'drafted', to: 'sent', by: ['user'], reopen: true }] }, 'transitions[0].reopen', /no end status/);
        refused({ ...base, transitions: [{ from: 'drafted', to: 'sent', by: ['robot'] }] }, 'transitions[0].by', /no actor/);
        refused({ ...base, transitions: [{ from: 'drafted', to: 'sent', by: [] }] }, 'transitions[0].by', /who may make it/);
        refused({ ...base, reopen: true }, 'reopen', /no key/);
        refused({ ...base, historyLimit: 0 }, 'historyLimit', /at least 1/);
        refused({ ...base, statuses: [{ id: 'x', label: 'X' }, { id: 'x', label: 'Y' }] }, 'statuses[1].id', /declared twice/);
        refused({ ...base, id: undefined }, 'id', /required/);
        assert.match(parseFlowYaml('id: [').errors[0].message, /not YAML/);
        // The reopen marked: accepted.
        assert.ok(validateFlowFacet({ ...base, transitions: [{ from: 'agreed', to: 'sent', by: ['user'], reopen: true }] }).facet);
    });

    test('FF-3: transitions by actor', () => {
        assert.deepEqual(allowedTransition(NEG, 'drafted', 'sent', 'agent'), { ok: true, transition: NEG.transitions[0], reopen: false });
        const wrong = allowedTransition(NEG, 'sent', 'agreed', 'agent');
        assert.equal(wrong.ok, false);
        assert.match(!wrong.ok ? wrong.reason : '', /is made by user, not by an agent/);
        assert.deepEqual(!wrong.ok ? wrong.allowed : null, [], 'an agent has no move from sent');
        const tool = allowedTransition(NEG, 'sent', 'agreed', 'tool');
        assert.deepEqual(!tool.ok ? tool.allowed.map((t) => t.to) : null, ['refused']);
        assert.match((allowedTransition(NEG, 'drafted', 'agreed', 'user') as { reason: string }).reason, /no transition from "drafted" to "agreed"/);
        assert.match((allowedTransition(NEG, 'drafted', 'nowhere', 'user') as { reason: string }).reason, /"nowhere" is no status/);
        assert.throws(() => applyTransition(NEG, { process: 'negotiation', status: 'sent' }, 'agreed', 'agent', '2026-12-09T10:00:00+01:00'), /not by an agent/);
    });

    test('FF-4: a reopen and the core status it gives', () => {
        assert.equal(allowedTransition(NEG, 'refused', 'drafted', 'agent').ok, false, 'only the user may reopen');
        const ended: TodoProcessEntry = { process: 'negotiation', status: 'refused', history: [{ status: 'refused', at: '2026-12-09T09:00:00+01:00', by: 'user' }] };
        assert.equal(coreStatusFor([ended], facetOf), 'cancelled');
        const moved = applyTransition(NEG, ended, 'drafted', 'user', '2026-12-09T10:00:00+01:00');
        assert.equal(moved.reopen, true);
        assert.equal(moved.ended, false);
        assert.equal(coreStatusFor([moved.entry], facetOf), 'in-progress');
    });

    test('FF-5: the history cap and the note', () => {
        let entry = startEntry(NEG, 'negotiation', 'agent', '2026-12-09T09:00:00+01:00');
        assert.deepEqual(entry, { process: 'negotiation', status: 'drafted', history: [{ status: 'drafted', at: '2026-12-09T09:00:00+01:00', by: 'agent' }] });
        entry = applyTransition(NEG, entry, 'sent', 'agent', '2026-12-09T09:01:00+01:00').entry;
        entry = applyTransition(NEG, entry, 'refused', 'user', '2026-12-09T09:02:00+01:00').entry;
        const last = applyTransition(NEG, entry, 'drafted', 'user', '2026-12-09T09:03:00+01:00', '  They want a new draft. ');
        assert.deepEqual(last.entry.history!.map((h) => h.status), ['sent', 'refused', 'drafted'], 'historyLimit 3: the oldest dropped');
        assert.equal(last.noteLine, '[2026-12-09T09:03:00+01:00] negotiation: refused → drafted (user): They want a new draft.');
        assert.equal(applyTransition(NEG, last.entry, 'sent', 'agent', '2026-12-09T09:04:00+01:00').noteLine, undefined);
    });

    test('FF-6: coreStatusFor', () => {
        const neg = (status: string, at: string): TodoProcessEntry => ({ process: 'negotiation', status, history: [{ status, at, by: 'user' }] });
        const trk = (status: string, at: string): TodoProcessEntry => ({ process: 'tracking', status, history: [{ status, at, by: 'tool' }] });
        assert.equal(coreStatusFor([], facetOf), undefined);
        assert.equal(coreStatusFor([neg('sent', '2026-12-09T09:00:00+01:00'), trk('filed', '2026-12-09T09:00:00+01:00')], facetOf), 'in-progress');
        // The negotiation ends first (refused): the tracking is still open.
        assert.equal(coreStatusFor([neg('refused', '2026-12-09T10:00:00+01:00'), trk('filed', '2026-12-09T09:00:00+01:00')], facetOf), 'in-progress');
        // Then the tracking ends: the last one to end wins.
        assert.equal(coreStatusFor([neg('refused', '2026-12-09T10:00:00+01:00'), trk('delivered', '2026-12-09T11:00:00+01:00')], facetOf), 'completed');
        // In the other order the negotiation's mapping wins.
        assert.equal(coreStatusFor([neg('refused', '2026-12-09T12:00:00+01:00'), trk('delivered', '2026-12-09T11:00:00+01:00')], facetOf), 'cancelled');
        // The entry just moved wins over the times.
        assert.equal(coreStatusFor([neg('refused', '2026-12-09T12:00:00+01:00'), trk('delivered', '2026-12-09T11:00:00+01:00')], facetOf, { process: 'tracking' }), 'completed');
        // A process with prompts: open until its bottom level is completed, then `completed`.
        const prompts = (completed: boolean): TodoProcessEntry => ({ process: 'todo_main', position: { levels: [{ process: 'todo_main', phase: 'a', step: 's1', ...(completed ? { completed: true } : {}) }] } });
        assert.equal(coreStatusFor([prompts(false), neg('agreed', '2026-12-09T09:00:00+01:00')], facetOf), 'in-progress');
        assert.equal(coreStatusFor([prompts(true), trk('delivered', '2026-12-09T09:00:00+01:00')], facetOf), 'completed');
        assert.equal(coreStatusFor([neg('refused', '2026-12-09T09:00:00+01:00'), prompts(true)], facetOf), 'cancelled', 'an undated end counts before the dated ones');
        // A state-only entry without a facet cannot be judged.
        assert.equal(coreStatusFor([{ process: 'unknown', status: 'x' }], facetOf), undefined);
        // An entry with no status yet is at its start.
        assert.equal(coreStatusFor([{ process: 'tracking' }], facetOf), 'in-progress');
    });

    test('FF-7: the entry helpers', () => {
        const list: TodoProcessEntry[] = [{ process: 'negotiation', status: 'sent' }, { process: 'negotiation', owner: 'tom_core', status: 'drafted' }];
        assert.equal(entryOf(list, 'negotiation')!.status, 'sent');
        assert.equal(entryOf(list, 'negotiation', 'tom_core')!.status, 'drafted');
        const replaced = withEntry(list, { process: 'negotiation', owner: 'tom_core', status: 'sent' });
        assert.deepEqual(replaced.map((e) => e.status), ['sent', 'sent'], 'replaced in place, the other owner kept');
        assert.deepEqual(withoutEntry(list, 'negotiation', 'tom_core'), [list[0]]);
        const moved = entryWith({ process: 'todo_main' }, [{ process: 'todo_main', phase: 'a', step: 's1', phaseIteration: 1, stepIteration: 1, substep: '', substepIteration: 1 } as never], 'item-1', { at: '2026-12-09T09:00:00+01:00', by: 'tool', limit: 1 });
        assert.equal((moved.history![0].position as { queuedBy: string }).queuedBy, 'item-1');
        const status = entryWithStatus({ process: 'tracking', history: [{ status: 'filed', at: '2026-12-09' }] }, 'delivered', { at: '2026-12-10', by: 'tool', limit: 1 });
        assert.deepEqual(status, { process: 'tracking', status: 'delivered', history: [{ status: 'delivered', at: '2026-12-10', by: 'tool' }] });
        assert.equal(withEntryHistory(undefined, { status: 'a', at: '2026-12-09' }).length, 1);
        assert.deepEqual(parseProcessEntry({ process: 'negotiation', owner: 'tom_core', status: 'sent', history: [{ status: 'sent', at: '2026-12-09', by: 'user', extra: 1 }, { at: 'x' }], junk: 1 }),
            { process: 'negotiation', owner: 'tom_core', status: 'sent', history: [{ status: 'sent', at: '2026-12-09', by: 'user' }] });
        assert.equal(parseProcessEntry({ owner: 'x' }), undefined);
    });

    test('FF-8: the repository lists a flow-only process', () => {
        const processes = path.join(tmp, 'processes');
        const put = (rel: string, text: string): void => { fs.mkdirSync(path.dirname(path.join(processes, rel)), { recursive: true }); fs.writeFileSync(path.join(processes, rel), text); };
        put('negotiation/negotiation.flow.yaml', NEGOTIATION_YAML);
        put('negotiation/negotiation.md', '# Negotiation\n');
        put('todo_main/todo_main.process.yaml', 'id: todo_main\nphases:\n  - id: a\n    steps:\n      - id: s1\n        prompt: One.\n');
        put('todo_main/todo_main.flow.yaml', TRACKING_YAML.replace('id: tracking', 'id: todo_main'));
        put('wrong/wrong.flow.yaml', TRACKING_YAML);
        put('empty/readme.md', 'nothing\n');
        const repo = new ProcessRepository(processes, path.join(tmp, 'quests'));
        const list = repo.list();
        assert.deepEqual(list.map((e) => [e.id, e.kind]), [['negotiation', 'flow'], ['todo_main', 'process'], ['wrong', 'flow']]);
        const neg = list[0];
        assert.equal(neg.definition, undefined);
        assert.equal(neg.facet!.start, 'drafted');
        assert.equal(neg.description, '# Negotiation\n');
        assert.ok(list[1].definition && list[1].facet, 'a process with prompts gets its facet too');
        assert.match(list[2].flowErrors[0].message, /"tracking" differs from its folder "wrong"/);
        assert.deepEqual([...repo.facets().keys()], ['negotiation', 'todo_main']);
        assert.deepEqual([...repo.definitions().keys()], ['todo_main']);
        assert.equal(repo.saveFlow('tracking', TRACKING_YAML, '# Tracking\n').ok, true);
        assert.equal(repo.list().find((e) => e.id === 'tracking')!.kind, 'flow');
        assert.match((repo.saveFlow('other', TRACKING_YAML) as { error: string }).error, /differs from the process "other"/);
        assert.equal(fs.existsSync(path.join(processes, 'other')), false, 'nothing written');
        assert.equal(repo.saveFlow('bad', 'id: bad\n').ok, false);
    });

    test('FF-9: the bundled schema equals _ai\'s', (t) => {
        const ai = path.join(EXT_ROOT, '..', '..', '..', '_ai', 'schemas', 'yaml', 'flow-facet.schema.json');
        if (!fs.existsSync(ai)) { t.skip('no _ai beside the workspace'); return; }
        const bundled = path.join(EXT_ROOT, 'src', 'config', 'process-flow.schema.json');
        assert.equal(fs.readFileSync(bundled, 'utf8'), fs.readFileSync(ai, 'utf8'), 'copy _ai/schemas/yaml/flow-facet.schema.json to src/config/process-flow.schema.json');
    });
});

/** The YAML as a plain object (to break it in FF-2). */
function parseFlowYamlRaw(text: string): Record<string, unknown> {
    return parse(text) as Record<string, unknown>;
}
