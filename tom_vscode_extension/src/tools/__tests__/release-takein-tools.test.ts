/**
 * tomAi_takeIn and tomAi_replay (release_cycles 08a_rcy6; tools/release-takein-tools.ts) on the release tools' fixture
 * (`app`: 1.0.0 released, 1.1.0 in work on 1.0.0) with another line's 2.0.0 released on 1.0.0; the commands stubbed.
 *
 *   TKI-1 take-in: the folders, the common base from the base chains, the impact set, the phase from the release
 *         todo; the overlap report's path; the command's answer
 *   TKI-2 take-in refusals: past Phase 3 (naming tomAi_replay), the release not in work, the other not released, no
 *         common base; the ask outside a release's lane (declined: nothing run), none inside
 *   TKI-3 replay: the owed replay into a release in work; the next free patch version; each replayed item a todo in
 *         the new release's change set with its change item, named in the PRM; refusals
 *   TKI-4 the tools' answers and timings
 */

import test, { describe } from 'node:test';
import assert from 'node:assert/strict';
import * as fs from 'fs';
import * as path from 'path';

import { installVscodeStub } from './_vscode-stub.js';
installVscodeStub({});

import { REPLAY_TOOL, TAKE_IN_TOOL, commonBase, nextPatchVersion, phaseNumber, replayImpl, takeInImpl, type TakeInDeps } from '../release-takein-tools';
import { resolveRelease, type SpecReleaseDeps } from '../spec-release-tools';
import type { SpecReleaseCommand } from '../../services/spec-checks';
import { argOf, prmText, releaseFixture, type ReleaseFixture } from './_releaseFixture';
import { world } from '../../services/__tests__/_candidatesWorld';
import { withTiming } from './_timing.js';

interface Setup {
    fx: ReleaseFixture;
    deps: TakeInDeps;
    phase: { id?: string };
    asks: string[];
    fields: Array<[string, string, string, string]>;
    w: ReturnType<typeof world>;
}

function setup(name: string, answer?: (command: SpecReleaseCommand, args: string[]) => { exitCode: number; stdout: string; stderr: string }, opts: { lane?: boolean; confirm?: boolean } = {}): Setup {
    const fx = releaseFixture(name);
    fx.addRelease('2.0.0', { kind: 'major', status: 'released', base: '1.0.0', tag: 'app-2.0.0' });
    const phase: { id?: string } = { id: 'phase2' };
    const asks: string[] = [];
    const fields: Setup['fields'] = [];
    const w = world({ q: {} }, { q: ['app'] });
    const base = fx.deps(answer);
    const deps: TakeInDeps = {
        ...base,
        releasePhase: () => phase.id,
        candidates: w.ports,
        setFormField: async (file, formPath, field, value) => { fields.push([path.basename(file), formPath, field, value]); return { ok: true }; },
        inReleaseLane: () => opts.lane !== false,
        confirmWrite: async (summary) => { asks.push(summary); return opts.confirm !== false; },
    };
    return { fx, deps, phase, asks, fields, w };
}

const ok = (json: unknown) => ({ exitCode: 0, stdout: `${JSON.stringify(json)}\n`, stderr: '' });

describe('TKI tomAi_takeIn and tomAi_replay', () => {
    test('TKI-1: the take-in\'s folders, base, impact, phase', async () => {
        const s = setup('takein1', () => ok({ version: '2.0.0', alreadyTakenIn: false, changed: ['SBP'], marks: [], conflicts: 1, checks: [], overlap: { impactChecked: true, changedPaths: [], overlaps: [] } }));
        try {
            const r = resolveRelease(s.deps as SpecReleaseDeps, 'app@1.1.0');
            const f = resolveRelease(s.deps as SpecReleaseDeps, 'app@2.0.0');
            assert.equal(commonBase(s.deps, r, f), '1.0.0');
            fs.mkdirSync(path.join(s.fx.folder('1.1.0'), 'impact'), { recursive: true });
            fs.writeFileSync(path.join(s.fx.folder('1.1.0'), 'impact', 'impact_set.yaml'), 'sections: []\n');
            const answer = JSON.parse(await takeInImpl(s.deps, { release: 'app@1.1.0', from: 'app@2.0.0' }));
            assert.deepEqual([answer.ok, answer.base, answer.phase, answer.result.conflicts], [true, 'app@1.0.0', 'phase2', 1]);
            const call = s.fx.calls.at(-1)!;
            assert.equal(call.command, 'take-in');
            assert.equal(argOf(call.args, '--release'), s.fx.folder('1.1.0'));
            assert.equal(argOf(call.args, '--from'), s.fx.folder('2.0.0'));
            assert.equal(argOf(call.args, '--base'), s.fx.folder('1.0.0'));
            assert.equal(argOf(call.args, '--impact'), path.join(s.fx.folder('1.1.0'), 'impact', 'impact_set.yaml'));
            assert.equal(argOf(call.args, '--phase'), '2');
            assert.equal(argOf(call.args, '--releases'), path.join(s.fx.specRoot, 'releases'));
            assert.equal(argOf(call.args, '--report'), path.join(s.fx.folder('1.1.0'), 'impact', 'take_in_2.0.0.md'));
            assert.equal(call.cwd, s.fx.specRoot);
            // Without an impact set no --impact; before the release starts, Phase 0.
            fs.rmSync(path.join(s.fx.folder('1.1.0'), 'impact', 'impact_set.yaml'));
            s.phase.id = undefined;
            await takeInImpl(s.deps, { release: 'app@1.1.0', from: 'app@2.0.0', dryRun: true });
            assert.equal(argOf(s.fx.calls.at(-1)!.args, '--impact'), undefined);
            assert.equal(argOf(s.fx.calls.at(-1)!.args, '--phase'), '0');
            assert.ok(s.fx.calls.at(-1)!.args.includes('--dry-run'));
        } finally { s.fx.cleanup(); }
    });

    test('TKI-2: the take-in\'s refusals and its ask', async () => {
        const s = setup('takein2', () => ok({ version: '2.0.0' }));
        try {
            const code = async (input: { release: string; from: string }): Promise<string> => JSON.parse(await takeInImpl(s.deps, input)).code;
            s.phase.id = 'phase4';
            const past = JSON.parse(await takeInImpl(s.deps, { release: 'app@1.1.0', from: 'app@2.0.0' }));
            assert.equal(past.code, 'pastPhase3');
            assert.match(past.error, /tomAi_replay/);
            s.phase.id = 'phaser';
            assert.equal(await code({ release: 'app@1.1.0', from: 'app@2.0.0' }), 'pastPhase3', 'the release phase');
            s.phase.id = 'phase3-2';
            assert.equal(await code({ release: 'app@1.1.0', from: 'app@2.0.0' }), undefined, 'Phase 3.2 is still Phase 3');
            assert.equal(await code({ release: 'app@2.0.0', from: 'app@1.0.0' }), 'releaseClosed');
            assert.equal(await code({ release: 'app@2.0.0', from: 'app@1.1.0' }), 'releaseClosed');
            s.fx.addRelease('3.0.0', { kind: 'major', status: 'inWork', base: '2.0.0' });
            assert.equal(await code({ release: 'app@3.0.0', from: 'app@1.1.0' }), 'notReleased');
            s.fx.addRelease('5.0.0', { kind: 'initial', status: 'released' });
            assert.equal(await code({ release: 'app@1.1.0', from: 'app@5.0.0' }), 'noCommonBase');
            assert.equal(await code({ release: 'app@9.9.9', from: 'app@2.0.0' }), 'unknownRelease');
            const calls = s.fx.calls.length;
            const outside = setup('takein2b', () => ok({}), { lane: false, confirm: false });
            try {
                assert.equal(JSON.parse(await takeInImpl(outside.deps, { release: 'app@1.1.0', from: 'app@2.0.0' })).code, 'declined');
                assert.deepEqual(outside.asks, ['take app@2.0.0 into app@1.1.0']);
                assert.equal(outside.fx.calls.length, 0, 'nothing run');
            } finally { outside.fx.cleanup(); }
            assert.equal(s.asks.length, 0, 'no ask in a release\'s lane');
            assert.ok(s.fx.calls.length >= calls);
        } finally { s.fx.cleanup(); }
    });

    test('TKI-3: replay and owe', async () => {
        const replayed = { folder: {}, replayed: '2.0.0', items: [{ item: 'CHI-ITEM-1', replaces: '2.0.0:CHI-ITEM-3', title: 'Tenant export', category: 'dFix' }] };
        let s: Setup | undefined;
        const answer = (command: SpecReleaseCommand, args: string[]) => {
            if (args.includes('--owe')) { return ok({ version: '2.0.0', entry: 'OWE-1', alreadyOwed: false }); }
            // The command writes the new release folder with its PRM.
            const to = argOf(args, '--to')!;
            fs.mkdirSync(to, { recursive: true });
            fs.writeFileSync(path.join(to, 'app.prm.tomspecs.yaml'), `${prmText({ version: argOf(args, '--version')!, kind: 'patch', status: 'planned', base: '1.0.0' })}    CHI-ITEM-LST changeSet:\n      CHI-ITEM-1:\n        headline: |2-\n          Tenant export\n        content:\n          category: |2-\n            dFix\n          status: |2-\n            proposed\n`);
            return ok(replayed);
        };
        s = setup('replay', answer);
        try {
            // Owed into the release in work.
            const owed = JSON.parse(await replayImpl(s.deps, { items: 'app@2.0.0', onto: 'app@1.1.0', owe: true }));
            assert.deepEqual([owed.ok, owed.owed, owed.result.entry], [true, true, 'OWE-1']);
            const oweCall = s.fx.calls.at(-1)!;
            assert.deepEqual([oweCall.command, argOf(oweCall.args, '--items'), argOf(oweCall.args, '--release')], ['replay', s.fx.folder('2.0.0'), s.fx.folder('1.1.0')]);
            assert.equal(JSON.parse(await replayImpl(s.deps, { items: 'app@2.0.0', onto: 'app@1.0.0', owe: true })).code, 'notInWork');
            // The next free patch version on 1.0.0's line; each item filed and named in the PRM.
            fs.mkdirSync(s.fx.folder('1.0.1'), { recursive: true });
            assert.equal(nextPatchVersion('1.0.0', path.join(s.fx.specRoot, 'releases')), '1.0.2');
            const r = JSON.parse(await replayImpl(s.deps, { items: 'app@2.0.0', onto: 'app@1.0.0', select: ['CHI-ITEM-3'] }));
            assert.equal(r.ok, true, JSON.stringify(r));
            assert.equal(r.release, 'app@1.0.2');
            const call = s.fx.calls.at(-1)!;
            assert.deepEqual([argOf(call.args, '--to'), argOf(call.args, '--version'), argOf(call.args, '--select')], [s.fx.folder('1.0.2'), '1.0.2', 'CHI-ITEM-3']);
            assert.equal(r.todos.length, 1);
            const todo = r.todos[0];
            assert.deepEqual([todo.item, todo.changeItem, todo.prmTodo], ['CHI-ITEM-1', 'app@1.0.2#CHI-ITEM-1', undefined]);
            const [quest, id] = String(todo.todo).split('/');
            const filed = s.w.files[quest]['candidates.q.todo.yaml'].find((t) => t.id === id)!;
            assert.deepEqual([filed.change_item, filed.product, filed.title], ['app@1.0.2#CHI-ITEM-1', 'app', 'Tenant export']);
            const chs = s.w.files[quest]['candidates.q.todo.yaml'].find((t) => t.group_kind === 'change_set')!;
            assert.deepEqual([chs.release, chs.comprised_of], ['app@1.0.2', [id]]);
            assert.deepEqual(s.fields, [['app.prm.tomspecs.yaml', 'PRM/CHI-ITEM-LST-1/content', 'todo', `q/${id}`]]);
            // Refusals.
            assert.equal(JSON.parse(await replayImpl(s.deps, { items: 'app@1.1.0', onto: 'app@1.0.0' })).code, 'notReleased');
            assert.equal(JSON.parse(await replayImpl(s.deps, { items: 'app@2.0.0', onto: 'app@1.1.0' })).code, 'notReleased', 'onto in work: owe instead');
        } finally { s.fx.cleanup(); }
    });

    test('TKI-4: the tools', async () => {
        assert.deepEqual([TAKE_IN_TOOL.name, REPLAY_TOOL.name, TAKE_IN_TOOL.readOnly, REPLAY_TOOL.readOnly], ['tomAi_takeIn', 'tomAi_replay', false, false]);
        assert.deepEqual(['phase0', 'phase3', 'phase3-2', 'phase4', 'phases', 'phaser', 'phasee', undefined].map(phaseNumber), [0, 3, 3, 4, 2, 9, 9, 0]);
        const s = setup('tools', (command, args) => (args.includes('--owe') ? ok({ version: '2.0.0', entry: 'OWE-1', alreadyOwed: true }) : ok({ version: '2.0.0', conflicts: 0 })));
        try {
            const t = JSON.parse(await withTiming('tomAi_takeIn:typical', () => takeInImpl(s.deps, { release: 'app@1.1.0', from: 'app@2.0.0' })));
            assert.equal(t.ok, true);
            const r = JSON.parse(await withTiming('tomAi_replay:typical', () => replayImpl(s.deps, { items: 'app@2.0.0', onto: 'app@1.1.0', owe: true })));
            assert.equal(r.result.alreadyOwed, true);
        } finally { s.fx.cleanup(); }
    });
});
