/* eslint-disable @typescript-eslint/naming-convention -- the todo schema's YAML keys (snake_case) */
/**
 * The release-wide tools (tools/release-wide-tools.ts, release_cycles 10_rcy1) on the release fixture, the bundled
 * tomspecs stubbed and the candidates write path the in-memory fakes of services/__tests__.
 *
 *   RWT-1  releases and products by name: a malformed or unknown release, an unknown product, a product folder whose
 *          repository is not cloned here, a missing binary — each refused with its code before or instead of a run
 *   RWT-2  tomAi_checkSyncPoints: per partner `:spec-sync-check` with the partner's release folder (from the PRM's
 *          points), `--agreed <release>/sync/<partner>/`, `--result results/sync-check.<partner>.json`, the quests; every
 *          verdict answered as the command gives it; a partner not on this machine `partnerUnavailable`
 *   RWT-3  …`fileCandidates`: the plan's entries filed through the candidates write path (in the partner's group with our
 *          quest as requester, in ours with the partner's), each carrying `spec`; the next check passes them as `--filed`
 *   RWT-4  …`agree`: `:spec-sync-agree` for a point whose sections are all equal, none for one that differs
 *   RWT-5  …the decide form: a side-by-side document per differing section in the step folder, the ask (Ours / Theirs /
 *          Merged text / Wait), `--decision` with the choice, both candidates updated; Wait decides nothing; outside a
 *          process step the call asks first (`declined`)
 *   RWT-6  tomAi_consolidate, tomAi_majorBaseline (baseline, worklist, check), tomAi_specTrace, tomAi_releaseNotes,
 *          tomAi_releaseView, tomAi_defectCheck, tomAi_defectRedGreen: the folders by convention, the results and the
 *          scratch folders where the tools put them
 *   RWT-7  the tools registered, categorised, available, documented
 *   RWT-8  tomAi_defectCheck `regression` (`:spec-regression`): the base release's folder as `--baseline` (the PRM's
 *          base; refused `baselineMissing` while the base has no frozen `quality/baseline/`), none for an initial
 *          development; a `--run` per project of the product; `--release`; `final` → `--final`; `freeze` → `--freeze`
 *          the release's own folder (outside a process step asked first, `declined`); the result in
 *          `results/regression.json`; no projects `noProjects`; the bundled tomspecs answers `:spec-regression --help`
 *   RWT-9  the live project lookup of a product's projects reads the tree listing (the Tom root and the workspaces
 *          nested below it, where buildkit's listing of the root skips a nested workspace's projects): by id, in the
 *          listing's order; a failed listing finds none
 */

import { after, describe, test } from 'node:test';
import assert from 'node:assert/strict';
import * as fs from 'fs';
import * as path from 'path';
import { parse as parseYaml } from 'yaml';

import { installVscodeStub } from './_vscode-stub.js';
installVscodeStub();

import { argOf, argsOf, prmText, releaseFixture } from './_releaseFixture.js';
import { withTiming } from './_timing.js';
import { depFakes } from '../../services/__tests__/_depApplyFakes.js';
import {
    RELEASE_WIDE_TOOLS, checkSyncPointsImpl, consolidateImpl, defectCheckImpl, defectRedGreenImpl, majorBaselineImpl, releaseNotesImpl,
    releaseViewImpl, specTraceImpl, type ReleaseWideDeps, type SyncPartner,
} from '../release-wide-tools.js';
import { DartBinaryMissing, type BinaryRun } from '../../services/dartBinariesStatus.js';
import type { SpecReleaseCommand } from '../../services/spec-checks.js';
import { AVAILABLE_LLM_TOOLS } from '../../utils/constants.js';
import { CATEGORY_MAP } from '../../utils/toolCategories.js';
import { spawnSync } from 'child_process';
import { projectFolders } from '../releaseWideLive.js';

type Json = Record<string, unknown>;
const EXT = path.join(__dirname, '..', '..', '..');

const fx = releaseFixture('10_rcy1_wide');
after(() => fx.cleanup());

// The partner product `core` of quest `core`, release 2.0.0.
const put = (rel: string, text: string): string => { const p = path.join(fx.ws, rel); fs.mkdirSync(path.dirname(p), { recursive: true }); fs.writeFileSync(p, text); return p; };
put('_ai/quests/core/quest.yaml', 'products:\n  - id: core\n    name: core\n    folder: products/core\n');
put('products/core/releases/2.0.0/core.prm.tomspecs.yaml', prmText({ product: 'core', version: '2.0.0', kind: 'minor', status: 'inWork', base: '1.0.0' }));
fx.addRelease('2.0.0', { kind: 'major', status: 'inWork', base: '1.1.0' });
fs.mkdirSync(path.join(fx.folder('2.0.0'), 'phase0_start', '01_Initial Version'), { recursive: true });
fx.setProducts(['app']);
fs.appendFileSync(path.join(fx.ws, '_ai/quests/q/quest.yaml'), '    projects: [app_server]\n');

const PARTNERS: SyncPartner[] = [
    { product: 'core', release: '2.0.0', points: [{ id: 'SYNPOI-SYNC-1', sections: ['SHSEC-SHAR-1', 'SHSEC-SHAR-2'] }, { id: 'SYNPOI-SYNC-2', sections: ['SHSEC-SHAR-3'] }] },
    { product: 'ghost', release: '1.0.0', points: [{ id: 'SYNPOI-SYNC-3', sections: ['SHSEC-SHAR-4'] }] },
];

const run = (j: unknown, exitCode = 0): BinaryRun => ({ exitCode, stdout: `${JSON.stringify(j)}\n`, stderr: '' });

/** The sync-check answer: `verdicts` per section, and a plan written to `--plan-out`. */
function syncAnswer(verdicts: Record<string, string>, plan: Json[] = []) {
    return (command: SpecReleaseCommand, args: string[]): BinaryRun => {
        if (command === 'sync-check') {
            const out = argOf(args, '--plan-out');
            if (out) { fs.writeFileSync(out, JSON.stringify({ create: plan })); }
            const sections = Object.entries(verdicts).map(([section, verdict]) => ({
                section, verdict, entries: verdict === 'equal' ? [] : [{ path: `SBP/x/${section}`, old: 'ours', new: 'theirs' }], ourChangeItems: ['CHI-ITEM-1'], partnerChangeItems: ['CHI-ITEM-9'],
            }));
            return run({ product: 'app', partnerProduct: 'core', partnerAvailable: true, sections }, Object.values(verdicts).every((v) => v === 'equal') ? 0 : 1);
        }
        if (command === 'sync-agree') { return run({ agreed: true, aim: { app: '1.1.0', core: '1.1.0' } }); }
        return run({ ok: true });
    };
}

function deps(answer?: (command: SpecReleaseCommand, args: string[]) => BinaryRun, extra: Partial<ReleaseWideDeps> = {}): ReleaseWideDeps {
    return {
        ...fx.deps(answer),
        quests: () => ['core', 'q'],
        syncPartners: () => PARTNERS,
        scratchRoot: () => path.join(fx.ws, 'ztmp'),
        inProcessStep: () => true,
        now: () => new Date(2026, 11, 17),
        releaseTodo: (quest, release) => (release === 'app@1.1.0' ? { id: 'rel1_aa-app', phase: 'phase5' } : undefined),
        ...extra,
    };
}

const parse = (s: string): Json => JSON.parse(s) as Json;

describe('release-wide tools (10_rcy1)', () => {
    test('RWT-1: releases and products by name, the refusals', async () => {
        assert.equal(parse(await specTraceImpl(deps(), { release: 'app@x', item: 'CHI-ITEM-1' })).code, 'malformedRelease');
        assert.equal(parse(await specTraceImpl(deps(), { release: 'app@9.9.9', item: 'CHI-ITEM-1' })).code, 'unknownRelease');
        assert.equal(parse(await consolidateImpl(deps(), { product: 'nope' })).code, 'unknownProduct');
        // A product whose folder is in a repository not cloned here.
        fx.setProducts(['app', 'away']);
        const away = deps(undefined, { repositoryOf: (abs) => (abs.includes(`${path.sep}away`) ? { path: 'products/away', cloned: false } : undefined) });
        const r = parse(await consolidateImpl(away, { product: 'away' }));
        assert.equal(r.code, 'repositoryNotCloned');
        assert.equal(parse(await releaseNotesImpl(away, { release: 'away@1.0.0' })).code, 'repositoryNotCloned');
        fx.setProducts(['app']);
        fs.appendFileSync(path.join(fx.ws, '_ai/quests/q/quest.yaml'), '    projects: [app_server]\n');
        // A missing binary.
        const missing = deps(() => { throw new DartBinaryMissing('tomspecs', '/x/tomspecs'); });
        const m = parse(await specTraceImpl(missing, { release: 'app@1.1.0', item: 'CHI-ITEM-1' }));
        assert.equal(m.code, 'binaryMissing');
        assert.ok(m.page, 'the help is named');
        assert.equal(parse(await specTraceImpl(deps(), { release: 'app@1.1.0' })).code, 'usageError');
    });

    test('RWT-2: checkSyncPoints, each verdict per partner', async () => {
        fx.calls.length = 0;
        const verdicts = { 'SHSEC-SHAR-1': 'equal', 'SHSEC-SHAR-2': 'changedHere', 'SHSEC-SHAR-3': 'conflict', 'SHSEC-SHAR-5': 'changedThere', 'SHSEC-SHAR-6': 'oneSided', 'SHSEC-SHAR-7': 'notComparable' };
        const r = parse(await withTiming('tomAi_checkSyncPoints:typical', () => checkSyncPointsImpl(deps(syncAnswer(verdicts)), { release: 'app@1.1.0' })));
        const partners = r.partners as Json[];
        assert.equal(partners.length, 2);
        const core = partners[0];
        assert.equal(core.outcome, 'findings');
        assert.deepEqual(((core.result as Json).sections as Json[]).map((s) => s.verdict), Object.values(verdicts));
        assert.deepEqual(partners[1], { partner: 'ghost', verdict: 'partnerUnavailable', reason: 'no quest record lists ghost with a folder' });
        assert.equal(core.partnerRelease, '2.0.0');
        const call = fx.calls.find((c) => c.command === 'sync-check')!;
        assert.equal(argOf(call.args, '--partner'), path.join(fx.ws, 'products/core/releases/2.0.0'));
        assert.equal(argOf(call.args, '--agreed'), path.join(fx.folder('1.1.0'), 'sync', 'core'));
        assert.equal(argOf(call.args, '--result'), path.join(fx.folder('1.1.0'), 'results', 'sync-check.core.json'));
        assert.equal(argOf(call.args, '--quest'), 'q');
        assert.equal(argOf(call.args, '--partner-quest'), 'core');
        assert.equal(fx.calls.filter((c) => c.command === 'sync-agree').length, 0, 'a plain check writes nothing');
        assert.equal(parse(await checkSyncPointsImpl(deps(syncAnswer(verdicts)), { release: 'app@1.1.0', partner: 'nobody' })).code, 'unknownPartner');
        assert.equal(parse(await checkSyncPointsImpl(deps(syncAnswer(verdicts)), { release: 'app@1.1.0', point: 'SYNPOI-SYNC-9' })).code, 'unknownPoint');
    });

    test('RWT-3: the candidate plan filed, then passed as filed', async () => {
        const f = depFakes();
        f.put('q', 'todos.q.todo.yaml', { id: 'seed', title: 'seed', description: 'seed', status: 'not-started' });
        f.put('core', 'todos.core.todo.yaml', { id: 'seed2', title: 'seed', description: 'seed', status: 'not-started' });
        f.products.set('q', ['app']);
        f.products.set('core', ['core']);
        const plan = [
            { quest: 'core', product: 'core', kind: 'candidate', category: 'aRequest', title: 'Follow SHSEC-SHAR-2', body: { section: 'ours' }, spec: 'tomspecs:app#SHSEC-SHAR-2', section: 'SHSEC-SHAR-2', verdict: 'changedHere', source: ['CHI-ITEM-1'] },
            { quest: 'q', product: 'app', kind: 'candidate', category: 'aRequest', title: 'Follow SHSEC-SHAR-5', body: { section: 'theirs' }, spec: 'tomspecs:app#SHSEC-SHAR-5', section: 'SHSEC-SHAR-5', verdict: 'changedThere', source: ['CHI-ITEM-9'] },
        ];
        fx.calls.length = 0;
        const d = deps(syncAnswer({ 'SHSEC-SHAR-2': 'changedHere', 'SHSEC-SHAR-5': 'changedThere' }, plan), { candidates: f.ports.todos });
        const r = parse(await checkSyncPointsImpl(d, { release: 'app@1.1.0', partner: 'core', fileCandidates: true }));
        const filed = (r.partners as Json[])[0].filed as Json[];
        assert.equal(filed.length, 2, JSON.stringify(filed));
        const [inCore, inOurs] = filed.map((x) => String(x.candidate).split('/'));
        assert.equal(inCore[0], 'core');
        const c = f.get('core', inCore[1])!;
        assert.equal((c.spec as Json).interface, 'tomspecs:app#SHSEC-SHAR-2');
        assert.equal(c.body_type, 'application/vnd.tom.tomspecs.fragment+yaml');
        assert.equal(inOurs[0], 'q');
        // The next check names them as filed.
        fx.calls.length = 0;
        await checkSyncPointsImpl(d, { release: 'app@1.1.0', partner: 'core' });
        const filedArg = argOf(fx.calls[0].args, '--filed')!;
        assert.ok(filedArg, '--filed passed');
    });

    test('RWT-4: agree a point whose sections are all equal', async () => {
        fx.calls.length = 0;
        const r = parse(await checkSyncPointsImpl(deps(syncAnswer({ 'SHSEC-SHAR-1': 'equal', 'SHSEC-SHAR-2': 'equal', 'SHSEC-SHAR-3': 'conflict' })), { release: 'app@1.1.0', partner: 'core', agree: true }));
        const agreed = (r.partners as Json[])[0].agreed as Json[];
        assert.equal(agreed[0].point, 'SYNPOI-SYNC-1');
        assert.equal(agreed[0].ok, true);
        assert.deepEqual(agreed[1], { point: 'SYNPOI-SYNC-2', agreed: false, reason: 'a section differs' });
        const agree = fx.calls.filter((c) => c.command === 'sync-agree');
        assert.equal(agree.length, 1);
        assert.equal(argOf(agree[0].args, '--point'), 'SYNPOI-SYNC-1');
        assert.ok(argOf(agree[0].args, '--stage-folder'), 'the write is staged');
    });

    test('RWT-5: the decide flow', async () => {
        const f = depFakes();
        f.put('q', 'todos.q.todo.yaml', { id: 'reqa', title: 'a', description: 'a', status: 'not-started', product: 'app', spec: { form: 'candidate', interface: 'tomspecs:app#SHSEC-SHAR-3', section: 'SHSEC-SHAR-3' } });
        f.put('core', 'todos.core.todo.yaml', { id: 'reqb', title: 'b', description: 'b', status: 'not-started', product: 'core', spec: { form: 'candidate', interface: 'tomspecs:app#SHSEC-SHAR-3', section: 'SHSEC-SHAR-3' } });
        const asked: string[] = [];
        let decision: unknown;
        const answer = (command: SpecReleaseCommand, args: string[]): BinaryRun => {
            if (command === 'sync-agree') { decision = parseYaml(fs.readFileSync(argOf(args, '--decision')!, 'utf8')); }
            return syncAnswer({ 'SHSEC-SHAR-3': 'conflict' })(command, args);
        };
        const d = deps(answer, { candidates: f.ports.todos, askMd: async (abs, buttons) => { asked.push(abs); assert.deepEqual(buttons.map((b) => b.label), ['Ours', 'Theirs', 'Merged text', 'Wait']); return 'theirs'; } });
        const r = parse(await checkSyncPointsImpl(d, { release: 'app@1.1.0', point: 'SYNPOI-SYNC-2', decide: true }));
        const result = (r.partners as Json[])[0].decision as Json;
        assert.equal(result.ok, true, JSON.stringify(result));
        assert.equal(asked.length, 1);
        assert.ok(asked[0].startsWith(path.join(fx.folder('1.1.0'), 'phase1_change', '02_Review')), 'the document is in the step folder');
        assert.match(fs.readFileSync(asked[0], 'utf8'), /\| Place \| Ours \| Theirs \|/);
        assert.deepEqual((decision as Json).sections, { 'SHSEC-SHAR-3': 'theirs' });
        assert.deepEqual((result.candidatesUpdated as string[]).sort(), ['core/reqb', 'q/reqa']);
        assert.match(String(f.get('core', 'reqb')!.notes), /SYNPOI-SYNC-2 decided: "theirs"/);
        // Wait: nothing decided.
        fx.calls.length = 0;
        const w = parse(await checkSyncPointsImpl(deps(answer, { candidates: f.ports.todos, askMd: async () => 'wait' }), { release: 'app@1.1.0', point: 'SYNPOI-SYNC-2', decide: true }));
        assert.equal(((w.partners as Json[])[0].decision as Json).waiting, 'SHSEC-SHAR-3');
        assert.equal(fx.calls.filter((c) => c.command === 'sync-agree').length, 0);
        // Outside a process step: an ask.
        const no = parse(await checkSyncPointsImpl(deps(answer, { inProcessStep: () => false, confirmWrite: async () => false }), { release: 'app@1.1.0', point: 'SYNPOI-SYNC-2', decide: true }));
        assert.equal(no.code, 'declined');
        assert.equal(parse(await checkSyncPointsImpl(deps(answer), { release: 'app@1.1.0', decide: true })).code, 'usageError');
    });

    test('RWT-6: the other commands, their folders by convention', async () => {
        fx.calls.length = 0;
        const c = parse(await withTiming('tomAi_consolidate:typical', () => consolidateImpl(deps(), { product: 'app@q' })));
        assert.equal(c.ok, true, JSON.stringify(c));
        assert.equal(c.major, 1);
        const cons = fx.calls[0];
        assert.deepEqual(argsOf(cons.args, '--releases'), [fx.folder('1.0.0')], 'the released folders of the major');
        assert.equal(argOf(cons.args, '--out'), path.join(fx.specRoot, 'consolidation', 'major-1.md'));

        fx.calls.length = 0;
        fs.writeFileSync(path.join(fx.specRoot, 'consolidation', 'major-1.md'), '# c');
        // 1.1.0 is not released: the previous major's newest released release is 1.0.0.
        const b = parse(await withTiming('tomAi_majorBaseline:typical', () => majorBaselineImpl(deps(), { release: 'app@2.0.0' })));
        assert.equal(b.ok, true, JSON.stringify(b));
        assert.equal(argOf(fx.calls[0].args, '--previous'), fx.folder('1.0.0'));
        assert.equal(argOf(fx.calls[0].args, '--consolidation'), path.join(fx.specRoot, 'consolidation', 'major-1.md'));
        assert.ok(argOf(fx.calls[0].args, '--stage-folder'));
        fx.calls.length = 0;
        const opened: string[] = [];
        await majorBaselineImpl(deps(undefined, { openMd: async (abs) => { opened.push(abs); } }), { release: 'app@2.0.0', clarifications: true });
        assert.equal(argOf(fx.calls[0].args, '--clarifications'), path.join(fx.folder('2.0.0'), 'phase0_start', '01_Initial Version', 'clarifications.md'));
        assert.equal(parse(await majorBaselineImpl(deps(), { release: 'app@2.0.0', checkClarifications: true })).code, 'noWorklist');
        assert.equal(parse(await majorBaselineImpl(deps(), { release: 'app@1.1.0' })).code, 'noPreviousMajor');

        fx.calls.length = 0;
        fs.mkdirSync(path.join(fx.folder('1.1.0'), 'impact'), { recursive: true });
        fs.writeFileSync(path.join(fx.folder('1.1.0'), 'impact', 'backlinks.json'), '{}');
        fs.mkdirSync(path.join(fx.folder('1.1.0'), 'generated-doc', 'codespecs_extracts'), { recursive: true });
        await withTiming('tomAi_specTrace:typical', () => specTraceImpl(deps(), { release: 'app@1.1.0', item: 'CHI-ITEM-2' }));
        const t = fx.calls[0].args;
        assert.equal(argOf(t, '--item'), 'CHI-ITEM-2');
        assert.equal(argOf(t, '--extracts'), path.join(fx.folder('1.1.0'), 'generated-doc', 'codespecs_extracts'));
        assert.equal(argOf(t, '--backlinks'), path.join(fx.folder('1.1.0'), 'impact', 'backlinks.json'));
        assert.equal(argOf(t, '--phase'), '5', 'the phase from the release todo');

        fx.calls.length = 0;
        opened.length = 0;
        const answer = (command: SpecReleaseCommand, args: string[]): BinaryRun => { const out = argOf(args, '--out'); if (out) { fs.writeFileSync(out, '# x'); } return run({ ok: true }); };
        const n = parse(await withTiming('tomAi_releaseNotes:typical', () => releaseNotesImpl(deps(answer, { openMd: async (abs) => { opened.push(abs); } }), { release: 'app@1.1.0' })));
        assert.equal(argOf(fx.calls[0].args, '--base'), fx.folder('1.0.0'));
        assert.match(String(n.file), /ztmp\/q_261217_rel1_aa-app_release-notes\/release-notes-1\.1\.0\.md$/);
        await withTiming('tomAi_releaseView:typical', () => releaseViewImpl(deps(answer, { openMd: async (abs) => { opened.push(abs); } }), { release: 'app@1.1.0', later: 'omitted' }));
        assert.equal(argOf(fx.calls[1].args, '--later'), 'omitted');
        assert.match(argOf(fx.calls[1].args, '--out')!, /q_261217_rel1_aa-app_release-view/);
        assert.equal(opened.length, 2, 'both opened in the MD Browser');

        fx.calls.length = 0;
        const code = path.join(fx.ws, 'code', 'app_server');
        fs.mkdirSync(code, { recursive: true });
        const projects = { projectFolders: async (ids: string[]) => (ids.includes('app_server') ? [code] : []), gitTop: () => path.join(fx.ws, 'code') };
        const dc = parse(await withTiming('tomAi_defectCheck:typical', () => defectCheckImpl(deps(undefined, projects), { release: 'app@1.1.0', check: 'suite' })));
        assert.equal(dc.ok, true, JSON.stringify(dc));
        assert.deepEqual(argsOf(fx.calls[0].args, '--suite'), [code]);
        assert.equal(argOf(fx.calls[0].args, '--result'), path.join(fx.folder('1.1.0'), 'results', 'suite-check.json'));
        await defectCheckImpl(deps(undefined, projects), { release: 'app@1.1.0', check: 'derivation' });
        assert.equal(fx.calls[1].command, 'derivation-check');
        assert.equal(parse(await defectCheckImpl(deps(), { release: 'app@1.0.0', check: 'derivation' })).code, 'backlinksMissing');

        fx.calls.length = 0;
        const rg = parse(await withTiming('tomAi_defectRedGreen:typical', () => defectRedGreenImpl(deps(undefined, projects), { release: 'app@1.1.0', item: 'CHI-ITEM-2', repeat: 2 })));
        assert.equal(rg.ok, true, JSON.stringify(rg));
        const a = fx.calls[0].args;
        assert.equal(argOf(a, '--repo'), path.join(fx.ws, 'code'));
        assert.equal(argOf(a, '--package'), 'app_server');
        assert.equal(argOf(a, '--base-ref'), 'app-1.0.0', 'the base release\'s tag from its PRM');
        assert.equal(argOf(a, '--repeat'), '2');
        assert.equal(parse(await defectRedGreenImpl(deps(undefined, projects), { release: 'app@1.1.0', item: 'X' })).code, 'usageError');
        assert.equal(parse(await defectRedGreenImpl(deps(), { release: 'app@1.1.0', item: 'CHI-ITEM-2' })).code, 'noProjects');
    });

    test('RWT-7: registered, categorised, available, documented', () => {
        const names = RELEASE_WIDE_TOOLS.map((t) => t.name);
        assert.deepEqual(names, ['tomAi_checkSyncPoints', 'tomAi_consolidate', 'tomAi_majorBaseline', 'tomAi_specTrace', 'tomAi_releaseNotes', 'tomAi_releaseView', 'tomAi_defectCheck', 'tomAi_defectRedGreen', 'tomAi_migrateSpecRoot']);
        const executors = fs.readFileSync(path.join(EXT, 'src', 'tools', 'tool-executors.ts'), 'utf8');
        assert.match(executors, /\.\.\.RELEASE_WIDE_TOOLS,/);
        const doc = fs.readFileSync(path.join(EXT, 'doc', 'llm_tools.md'), 'utf8');
        for (const n of names) {
            assert.ok((AVAILABLE_LLM_TOOLS as readonly string[]).includes(n), `${n} available`);
            assert.ok(Object.values(CATEGORY_MAP).some((list) => list.includes(n)), `${n} categorised`);
            assert.match(doc, new RegExp(`\\| \`${n}\` \\|`), `${n} in the tools' table`);
            assert.match(doc, new RegExp(`### \`${n}\``), `${n} has its section`);
        }
    });

    test('RWT-8: the regression against the base release\'s frozen baseline', async () => {
        const code = path.join(fx.ws, 'code', 'app_server');
        fs.mkdirSync(code, { recursive: true });
        const projects = { projectFolders: async (ids: string[]) => (ids.includes('app_server') ? [code] : []) };
        const baseBaseline = path.join(fx.folder('1.0.0'), 'quality', 'baseline');
        fs.rmSync(baseBaseline, { recursive: true, force: true });
        fx.calls.length = 0;
        const missing = parse(await defectCheckImpl(deps(undefined, projects), { release: 'app@1.1.0', check: 'regression' }));
        assert.equal(missing.code, 'baselineMissing', JSON.stringify(missing));
        assert.equal(fx.calls.length, 0, 'nothing run');

        fs.mkdirSync(baseBaseline, { recursive: true });
        const reg = parse(await withTiming('tomAi_defectCheck:regression', () => defectCheckImpl(deps(undefined, projects), { release: 'app@1.1.0', check: 'regression' })));
        assert.equal(reg.ok, true, JSON.stringify(reg));
        assert.equal(reg.base, 'app@1.0.0');
        const a = fx.calls[0];
        assert.equal(a.command, 'regression');
        assert.equal(argOf(a.args, '--baseline'), fx.folder('1.0.0'), 'the base release\'s folder (its quality/baseline/)');
        assert.deepEqual(argsOf(a.args, '--run'), [code], 'a run per project of the product');
        assert.equal(argOf(a.args, '--release'), fx.folder('1.1.0'));
        assert.equal(argOf(a.args, '--result'), path.join(fx.folder('1.1.0'), 'results', 'regression.json'));
        assert.ok(!a.args.includes('--final') && !a.args.includes('--freeze'));

        fx.calls.length = 0;
        await defectCheckImpl(deps(undefined, projects), { release: 'app@1.1.0', check: 'regression', final: true, freeze: true });
        assert.ok(fx.calls[0].args.includes('--final'));
        assert.equal(argOf(fx.calls[0].args, '--freeze'), fx.folder('1.1.0'), 'the release\'s own frozen baseline');

        fx.calls.length = 0;
        const declined = parse(await defectCheckImpl(deps(undefined, { ...projects, inProcessStep: () => false, confirmWrite: async () => false }), { release: 'app@1.1.0', check: 'regression', freeze: true }));
        assert.equal(declined.code, 'declined');
        assert.equal(fx.calls.length, 0, 'freeze outside a process step: asked, declined, not run');

        // An initial development has no base: no --baseline, every test of the run must pass.
        const initial = parse(await defectCheckImpl(deps(undefined, projects), { release: 'app@1.0.0', check: 'regression' }));
        assert.equal(initial.ok, true, JSON.stringify(initial));
        assert.equal(initial.base, null);
        assert.equal(argOf(fx.calls[0].args, '--baseline'), undefined);
        assert.equal(parse(await defectCheckImpl(deps(), { release: 'app@1.1.0', check: 'regression' })).code, 'noProjects');

        // The bundled tomspecs knows the command.
        const bin = path.join(EXT, 'bin', `${process.platform}-${process.arch}`, process.platform === 'win32' ? 'tomspecs.exe' : 'tomspecs');
        if (fs.existsSync(bin)) {
            const help = spawnSync(bin, [':spec-regression', '--help'], { encoding: 'utf8' });
            assert.match(`${help.stdout}${help.stderr}`, /Compare today's test run with the base release's frozen baseline/);
            assert.match(help.stdout, /--freeze=<release folder>/);
        }
    });

    test('RWT-9: a product\'s projects found in the nested workspaces too', async () => {
        const listed: string[] = [];
        const tree = async (root: string) => {
            listed.push(root);
            return { ok: true, projects: [
                { id: 'ROOTP', absolutePath: '/r/rootp' },
                { id: 'VSAPI', absolutePath: '/r/ws/tom_ai/vscode/tom_vscode_scripting_api' },
            ] };
        };
        assert.deepEqual(await projectFolders('/r', ['VSAPI', 'NONE'], tree), ['/r/ws/tom_ai/vscode/tom_vscode_scripting_api']);
        assert.deepEqual(listed, ['/r'], 'the tree of the Tom root listed once');
        assert.deepEqual(await projectFolders('/r', ['VSAPI'], async () => ({ ok: false })), []);
    });
});
