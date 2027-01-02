/* eslint-disable @typescript-eslint/naming-convention -- the todo schema's YAML keys (snake_case) */
/**
 * The dependency tools (tools/release-dependency-tools.ts, release_cycles 09a_rcy1) on the release fixture, the
 * bundled tomspecs stubbed with fixture plans and the todo side the in-memory fakes of services/__tests__.
 *
 *   RDT-1 tomAi_fileDependencyChanges: `:spec-dep-update` with the release's PRM, `--quests-root`, the product's
 *         quest as `--owner-quest`, `--root`, its Blueprint and the product's other open PRMs, `--plan-out`; only
 *         `create` and `place` of the named entries applied; the created todos handed back with `--applied` (the
 *         record as the command reads it); `dryRun` answers the plan and applies nothing; a released release refused
 *   RDT-2 tomAi_syncDependencies: every part applied (update, messages too); the findings, proposals and derived of
 *         the run after `--applied`; a refusal of the command answered with its code
 *   RDT-3 tomAi_addDependencyChange in a release in work: the next DEP-<n> written into DEPCH (the todo fields beside
 *         `spec`, the form from the provider's kind, the change items qualified), as release change marks — the
 *         section's heading change id names the change item; then filed at once for that entry
 *   RDT-4 …outside a release in work (planned): written plain, no change item needed
 *   RDT-4b neededBy.release: a later release of the product written into the entry and read back by the runtime
 *         (`neededByRelease`); a release of another product, an earlier one or a malformed one refused
 *   RDT-4c neededBy.deferred (dependency-change 1.5): an entry naming only the Blueprint's deferred scope items
 *          (`DFSCP-…`) is written, `deferred` after `stages`, and read back by the runtime (`neededByDeferred`); a
 *          malformed id refused
 *   RDT-5 refused with nothing written: an unknown provider (the providers listed), no change item in a release in work, an unknown change item, a malformed phase,
 *         no todo description (the entry schema requires one)
 *   RDT-6 the tools registered, categorised, available, documented
 *   RDT-7 tomAi_syncDependencies with askProposals: each proposal of the final run put through the proposal ports
 *         (services/dependencyProposals.ts) and answered in `questions`, the update run again after an applied
 *         answer; without askProposals nothing is asked
 *   RDT-11 (depgroupflow1) five members the provider added to one entry's group, which the update could not attribute:
 *         one question listing them (askMembers), each member's answer applied; the same proposals in the next
 *         update of this window are not asked again
 *   RDT-8 the live entry writes: refile drops the deleted todo from `spec.generated`, markRefused sets `spec.state`,
 *         addToEntry records the added todo, newEntry writes the next DEP-<n> — in a release in work as release change
 *         marks; an interface subtree replaced by the provider's fragment
 *   RDT-9 (depadopt1) tomAi_addDependencyChange with `existing`: the entry written, the named todos recorded for it
 *         through `--applied` (no plan run, no todo created), each given the entry's source
 *         `tomspecs:<PRM relative to the root>#DEP-<n>`; an archived todo counts. Refused with nothing written: a
 *         malformed or repeated reference, an unknown or deleted todo, a todo with a source already (sourceTaken); a
 *         failed `--applied` run puts the sources back and removes the entry again (it would be filed twice otherwise)
 *   RDT-10 …with the bundled tomspecs: an entry for a completed provider todo ends `available`, its `generated` names the
 *         todo, and the double check reports nothing for it
 */

import { after, describe, test } from 'node:test';
import assert from 'node:assert/strict';
import * as fs from 'fs';
import * as path from 'path';

import { installVscodeStub } from './_vscode-stub.js';
installVscodeStub();

import { argOf, argsOf, releaseFixture } from './_releaseFixture.js';
import { loadDocument } from '../spec-tool-common.js';
import { SomModelService } from '../../services/som-model-service.js';
import { SpecDocument, specReleaseOfPrm } from 'tom_som_typescript_runtime';
import { withTiming } from './_timing.js';
import { fakesWithQuests, fullPlan } from '../../services/__tests__/_depApplyFakes.js';
import {
    RELEASE_DEPENDENCY_TOOLS, addDependencyChangeImpl, dependencyEntry, entriesAfter, fileDependencyChangesImpl, liveDependencyProposalPorts,
    adoptedFragmentJson, replaceSubtreeJson, syncDependenciesImpl, type DependencyToolDeps,
} from '../release-dependency-tools.js';
import { resolveRelease } from '../spec-release-tools.js';
import type { ProposalPorts } from '../../services/dependencyProposals.js';
import type { BinaryRun } from '../../services/dartBinariesStatus.js';
import type { SpecReleaseCommand } from '../../services/spec-checks.js';
import { AVAILABLE_LLM_TOOLS } from '../../utils/constants.js';
import { CATEGORY_MAP } from '../../utils/toolCategories.js';
import { runSpecRelease } from '../../services/spec-checks.js';
import { binaryFileName } from '../../services/dartBinariesStatus.js';
import { getCurrentPlatform } from '../../utils/executableResolver.js';
import { stringify as yamlStringify } from 'yaml';

type Json = Record<string, unknown>;
const EXT = path.join(__dirname, '..', '..', '..');
const CONFORMANCE_PRM = path.join(EXT, '..', '..', 'ai_build', 'tom_som_conformance', 'corpus', 'release', 'release.prm.tomspecs.yaml');

const fx = releaseFixture('09a_rcy1_deps');
after(() => fx.cleanup());

/** The conformance release document as `app@<version>` with `status`. */
function prm(version: string, status: string): string {
    return fs.readFileSync(CONFORMANCE_PRM, 'utf8')
        .replace(/tom_uam@1\.1\.0/g, `app@${version}`)
        .replace(/tom_uam/g, 'app')
        .replace(/version: \|2-\n {10}1\.1\.0/, `version: |2-\n          ${version}`)
        .replace(/status: \|2-\n {10}inWork/, `status: |2-\n          ${status}`);
}
fx.addRelease('1.2.0', { kind: 'minor', status: 'inWork', base: '1.1.0' });
fs.writeFileSync(path.join(fx.folder('1.2.0'), 'app.prm.tomspecs.yaml'), prm('1.2.0', 'inWork'));
fx.addRelease('1.3.0', { kind: 'minor', status: 'planned', base: '1.2.0' });
fs.writeFileSync(path.join(fx.folder('1.3.0'), 'app.prm.tomspecs.yaml'), prm('1.3.0', 'planned'));

/** The final plan the run after `--applied` answers: the proposals and findings a person reads. */
function finalPlan(): Json {
    return {
        ...fullPlan(), create: [], place: [],
        proposals: [{ kind: 'interfaceChanged', entry: 'DEP-1', todo: 'own/x', concerns: 'text', ours: 'a', theirs: 'b', options: ['adopt', 'keep'], detail: 'the provider edited the body' }],
        prmWrites: [{ entry: 'DEP-1', field: 'spec.state', old: 'to-file', new: 'filed' }],
        check: { outcome: 'findings', findings: [{ code: 'depDue', entry: 'DEP-2', detail: 'later than needed' }] },
    };
}

/** A runner answering `:spec-dep-update`: the plan on `--plan-out`, the final plan on `--applied` (the record kept). */
function depRunner(plan = fullPlan() as unknown as Json, final?: Json): { answer: (c: SpecReleaseCommand, a: string[]) => BinaryRun; applied: Json[] } {
    const applied: Json[] = [];
    return {
        applied,
        answer: (command, args) => {
            assert.equal(command, 'dep-update');
            const file = argOf(args, '--applied');
            if (file) { applied.push(JSON.parse(fs.readFileSync(file, 'utf8')) as Json); }
            return { exitCode: 0, stdout: `${JSON.stringify({ release: 'app@1.2.0', written: true, plan: file ? (final ?? finalPlan()) : plan })}\n`, stderr: '' };
        },
    };
}

function deps(answer: (c: SpecReleaseCommand, a: string[]) => BinaryRun): DependencyToolDeps & { fakes: ReturnType<typeof fakesWithQuests> } {
    const fakes = fakesWithQuests();
    return { ...fx.deps(answer), apply: fakes.ports, fakes };
}

describe('the dependency tools', () => {
    test('RDT-1: tomAi_fileDependencyChanges', async () => {
        fx.calls.length = 0;
        const runner = depRunner();
        const d = deps(runner.answer);
        const r = JSON.parse(await withTiming('tomAi_fileDependencyChanges:typical', () => fileDependencyChangesImpl(d, { release: 'app@1.2.0', entries: ['DEP-1'] }))) as Json;
        assert.equal(r.ok, true, JSON.stringify(r));
        assert.equal(fx.calls.length, 2, 'the plan, then --applied');
        const first = fx.calls[0].args;
        assert.equal(argOf(first, '--prm'), path.join(fx.folder('1.2.0'), 'app.prm.tomspecs.yaml'));
        assert.equal(argOf(first, '--quests-root'), path.join(fx.ws, '_ai', 'quests'));
        assert.equal(argOf(first, '--owner-quest'), 'q');
        assert.equal(argOf(first, '--root'), fx.ws);
        assert.equal(argOf(first, '--blueprint'), path.join(fx.folder('1.2.0'), 'documents', 'app.sbp.tomspecs.yaml'));
        assert.equal(argOf(first, '--integration'), undefined, 'no integration specification in the release');
        assert.deepEqual(argsOf(first, '--prm-set').sort(), [path.join(fx.folder('1.1.0'), 'app.prm.tomspecs.yaml'), path.join(fx.folder('1.3.0'), 'app.prm.tomspecs.yaml')].sort(), 'the other open PRMs, not the released 1.0.0');
        assert.ok(argOf(first, '--plan-out'));
        assert.equal(fx.calls[0].cwd, fx.specRoot);
        // Only DEP-1's create and place.
        assert.deepEqual((r.entries as Json[]).map((e) => e.entry), ['DEP-1']);
        assert.deepEqual(runner.applied, [{
            format: 'dependency-update-applied', formatVersion: '1.0',
            created: [{ key: 'DEP-1/candidate', entry: 'DEP-1', todo: 'own/appdep120_1_alpt-dep-1-candidate', flow: 'candidate@core', flowStatus: 'proposed', status: 'not-started' }],
        }]);
        assert.ok(fs.readdirSync(fx.folder('1.2.0')).every((n) => !n.startsWith('.dep-update-')), 'the scratch files removed');
        assert.deepEqual(r.prmWrites, finalPlan().prmWrites);
        // Every unfiled entry by default; entries not created again (the fakes' store is new each deps()).
        const all = JSON.parse(await fileDependencyChangesImpl(deps(depRunner().answer), { release: 'app@1.2.0' })) as Json;
        assert.deepEqual((all.entries as Json[]).map((e) => e.entry), ['DEP-1', 'DEP-2', 'DEP-3', 'DEP-4', 'DEP-5', 'DEP-6']);
        // dryRun: the plan answered, nothing applied, no --applied.
        fx.calls.length = 0;
        const dry = deps(depRunner().answer);
        const dr = JSON.parse(await fileDependencyChangesImpl(dry, { release: 'app@1.2.0', dryRun: true })) as Json;
        assert.equal(dr.dryRun, true);
        assert.equal((dr.plan as Json).format, 'dependency-update-plan');
        assert.equal(fx.calls.length, 1);
        assert.ok(fx.calls[0].args.includes('--dry-run'));
        assert.equal(dry.fakes.get('own', 'appdep120_1_alpt-dep-1-candidate'), undefined);
        // A released release, an entry that is none.
        const closed = JSON.parse(await fileDependencyChangesImpl(dry, { release: 'app@1.0.0' })) as Json;
        assert.equal(closed.code, 'releaseClosed');
        const bad = JSON.parse(await fileDependencyChangesImpl(deps(depRunner().answer), { release: 'app@1.2.0', entries: ['DEP-x'] })) as Json;
        assert.equal(bad.code, 'usageError');
    });

    test('RDT-2: tomAi_syncDependencies', async () => {
        const plan = fullPlan();
        plan.messages = [{ entry: 'DEP-1', to: 'questMaster', quest: 'partner', text: 'DEP-1 is withdrawn.' }];
        const runner = depRunner(plan as unknown as Json);
        const d = deps(runner.answer);
        const r = JSON.parse(await withTiming('tomAi_syncDependencies:typical', () => syncDependenciesImpl(d, { release: 'app@1.2.0' }))) as Json;
        assert.equal(r.ok, true, JSON.stringify(r).slice(0, 400));
        assert.deepEqual(r.proposals, finalPlan().proposals);
        assert.deepEqual(r.findings, (finalPlan().check as Json).findings);
        assert.deepEqual(r.derived, { features: [], stages: [] });
        assert.deepEqual(d.fakes.requests.map((q) => q.text).filter((t) => t === 'DEP-1 is withdrawn.'), ['DEP-1 is withdrawn.'], 'messages sent');
        assert.equal(runner.applied.length, 1);
        // The command refuses: its code answered.
        const refused = deps(() => ({ exitCode: 2, stdout: '{"refused":{"code":"revisionConflict","message":"moved"}}\n', stderr: 'refused: moved' }));
        const rr = JSON.parse(await syncDependenciesImpl(refused, { release: 'app@1.2.0' })) as Json;
        assert.deepEqual([rr.ok, rr.code], [false, 'revisionConflict']);
    });

    const input = (extra: Json = {}): Json => ({
        release: 'app@1.2.0', provider: 'Tom Core', interface: 'IIS/externalInterfaces/EIE-INTE-LST-4',
        neededBy: { features: ['FPE-ITEM-1'], byContract: 'phase4' }, changeItems: ['CHI-ITEM-1'],
        todo: { title: 'The audit export endpoint', description: 'The endpoint the audit export calls.', priority: 'high', due: '2027-04-01' }, ...extra,
    });
    const prmOf = (version: string): string => fs.readFileSync(path.join(fx.folder(version), 'app.prm.tomspecs.yaml'), 'utf8');

    test('RDT-3: tomAi_addDependencyChange in a release in work', async () => {
        fx.calls.length = 0;
        const d = deps(depRunner().answer);
        const r = JSON.parse(await withTiming('tomAi_addDependencyChange:typical', () => addDependencyChangeImpl(d, input() as never))) as Json;
        assert.equal(r.ok, true, JSON.stringify(r).slice(0, 600));
        assert.deepEqual([r.entry, r.provider, r.form, r.written], ['DEP-2', 'PRV-PROV-1', 'candidate', true], 'the next id, the form from the kind internalTomSpecs');
        assert.deepEqual(r.changeMarks, { release: '1.2.0', changeItems: ['CHI-ITEM-1'] });
        const text = prmOf('1.2.0');
        const entry = text.slice(text.indexOf('id: DEP-2'));
        for (const line of ['title: The audit export endpoint', 'priority: high', 'due: 2027-04-01', 'provider: PRV-PROV-1', 'form: candidate',
            'interface: IIS/externalInterfaces/EIE-INTE-LST-4', 'byContract: phase4', 'app@1.2.0#CHI-ITEM-1', '- dependency-change']) {
            assert.ok(entry.includes(line), `${line} in the entry`);
        }
        assert.match(text, /DEPCH dependencyChanges:\n {6}changes:\n {8}- CHI-ITEM-1\n {6}content:/, 'the section\'s heading change id names the change item');
        // Filed at once, for that entry only.
        assert.equal(fx.calls.length, 2);
        assert.deepEqual(((r.filed as Json).entries as Json[]).map((e) => e.entry), ['DEP-2'], 'the plan\'s other entries left alone');
        assert.ok(argOf(fx.calls[1].args, '--applied'), 'its todos handed back');
    });

    test('RDT-4: outside a release in work', async () => {
        const d = deps(depRunner().answer);
        const r = JSON.parse(await addDependencyChangeImpl(d, input({ release: 'app@1.3.0', changeItems: [], provider: 'PRV-PROV-1', form: 'change' }) as never)) as Json;
        assert.equal(r.ok, true, JSON.stringify(r).slice(0, 600));
        assert.deepEqual([r.entry, r.form, r.changeMarks], ['DEP-2', 'change', undefined]);
        const text = prmOf('1.3.0');
        assert.ok(text.includes('id: DEP-2'));
        assert.doesNotMatch(text, /DEPCH dependencyChanges:\n {6}changes:/, 'written plain: no heading change id');
    });

    test('RDT-4b: neededBy.release, a later release that needs the entry', async () => {
        const d = deps(depRunner().answer);
        const r = JSON.parse(await addDependencyChangeImpl(d, input({ release: 'app@1.3.0', changeItems: [], provider: 'PRV-PROV-1', form: 'change', neededBy: { features: ['FPE-ITEM-1'], release: 'app@1.4.0' } }) as never)) as Json;
        // Written; its filing is the fixture's stubbed plan's, which files only the entries it was made for.
        assert.equal(r.written, true, JSON.stringify(r).slice(0, 600));
        const text = prmOf('1.3.0');
        const entry = text.slice(text.indexOf(`id: ${r.entry}`));
        assert.ok(entry.includes('release: app@1.4.0'), 'the key in the entry');
        // The bundled runtime reads it back (dependency-change 1.3).
        const loaded = loadDocument(d, path.join(fx.folder('1.3.0'), 'app.prm.tomspecs.yaml'));
        const release = specReleaseOfPrm(d.service.model, loaded.document)!;
        assert.equal(release.dependencyChangesError ?? null, null);
        const dep = release.dependencyChanges.find((x) => x.id === r.entry)!;
        assert.equal(dep.neededByRelease, 'app@1.4.0');
        const run = async (release: string): Promise<Json> => JSON.parse(await addDependencyChangeImpl(d, input({ release: 'app@1.3.0', changeItems: [], provider: 'PRV-PROV-1', form: 'change', neededBy: { features: ['FPE-ITEM-1'], release } }) as never)) as Json;
        const before = prmOf('1.3.0');
        for (const [value, why] of [['core@1.4.0', /names a release of core, not of app/], ['1.3.0', /a release after 1\.3\.0/], ['1.2.9', /a release after 1\.3\.0/], ['next', /<version> or app@<version>/]] as const) {
            const refused = await run(value);
            assert.equal(refused.code, 'usageError', value);
            assert.match(String(refused.error), why);
        }
        assert.equal(prmOf('1.3.0'), before, 'nothing written by a refusal');
        assert.equal((await run('1.4.0')).written, true, 'a bare version names the product\'s own release (written; the fixture\'s plan files only its own entries)');
    });

    test('RDT-4c: neededBy.deferred, the deferred scope items that wait for the change', async () => {
        const entry = dependencyEntry(input({ neededBy: { byContract: 'phase3', deferred: ['DFSCP-SCOP-2'], stages: ['STAGE-PLAN-1'], features: ['FPE-ITEM-1'] } }) as never, 'DEP-9', 'PRV-PROV-1', 'change', []);
        assert.deepEqual(Object.keys((entry.spec as { neededBy: object }).neededBy), ['features', 'stages', 'deferred', 'byContract'], 'deferred right after stages');
        const d = deps(depRunner().answer);
        const r = JSON.parse(await addDependencyChangeImpl(d, input({ release: 'app@1.3.0', changeItems: [], provider: 'PRV-PROV-1', form: 'change', neededBy: { deferred: ['DFSCP-SCOP-1', 'DFSCP-SCOP-2'] } }) as never)) as Json;
        assert.equal(r.written, true, 'deferred alone is a need: ' + JSON.stringify(r).slice(0, 600));
        const loaded = loadDocument(d, path.join(fx.folder('1.3.0'), 'app.prm.tomspecs.yaml'));
        const release = specReleaseOfPrm(d.service.model, loaded.document)!;
        assert.equal(release.dependencyChangesError ?? null, null, 'the entry passes dependency-change 1.5');
        assert.deepEqual(release.dependencyChanges.find((x) => x.id === r.entry)!.neededByDeferred, ['DFSCP-SCOP-1', 'DFSCP-SCOP-2']);
        const before = prmOf('1.3.0');
        const refused = JSON.parse(await addDependencyChangeImpl(d, input({ release: 'app@1.3.0', changeItems: [], provider: 'PRV-PROV-1', form: 'change', neededBy: { deferred: ['SCOP-2'] } }) as never)) as Json;
        assert.equal(refused.code, 'usageError');
        assert.match(String(refused.error), /neededBy\.deferred` are the Blueprint's deferred scope items, DFSCP-…: SCOP-2/);
        const none = JSON.parse(await addDependencyChangeImpl(d, input({ release: 'app@1.3.0', changeItems: [], provider: 'PRV-PROV-1', form: 'change', neededBy: { deferred: [] } }) as never)) as Json;
        assert.match(String(none.error), /names nothing: give the change items, features, stages or deferred scope items/);
        assert.equal(prmOf('1.3.0'), before, 'nothing written by a refusal');
    });

    test('RDT-5: refusals', async () => {
        const before = prmOf('1.2.0');
        const d = deps(depRunner().answer);
        const run = async (extra: Json): Promise<Json> => JSON.parse(await addDependencyChangeImpl(d, input(extra) as never)) as Json;
        const unknown = await run({ provider: 'Nobody' });
        assert.equal(unknown.code, 'unknownProvider');
        assert.deepEqual(unknown.providers, ['PRV-PROV-1 (Tom Core)']);
        assert.equal((await run({ changeItems: [] })).code, 'noActiveChangeItem');
        assert.equal((await run({ changeItems: ['CHI-ITEM-9'] })).code, 'unknownChangeItem');
        assert.equal((await run({ neededBy: { byContract: 'phase9' } })).code, 'usageError');
        assert.equal((await run({ neededBy: {} })).code, 'usageError');
        const noDescription = await run({ todo: { title: 'The audit export endpoint' } });
        assert.deepEqual([noDescription.code, /todo\.description` is required/.test(String(noDescription.error))], ['usageError', true], 'the entry schema requires a description: refused before the write');
        assert.equal(prmOf('1.2.0'), before, 'nothing written');
    });

    test('RDT-7: askProposals', async () => {
        const asked: string[] = [];
        let reruns = 0;
        const d = deps(depRunner().answer);
        d.proposals = (_r, rerun) => ({
            facts: () => ({ features: [], changeItems: [] }),
            processRuns: () => true,
            nightMode: () => false,
            nightAskMinutes: () => 45,
            ask: async (p) => { asked.push(`${p.entry} ${p.kind}`); return { option: 'adopt' }; },
            apply: async () => ({ ok: true, detail: 'written' }),
            writeQuestion: async () => ({ ok: true, where: 'nowhere' }),
            rerun: async () => { reruns++; const a = JSON.parse(await rerun()) as Json; return { ok: a.ok === true, findings: (a.findings as unknown[]).length, proposals: (a.proposals as unknown[]).length }; },
        } satisfies ProposalPorts);
        const r = JSON.parse(await syncDependenciesImpl(d, { release: 'app@1.2.0', askProposals: true })) as Json;
        assert.deepEqual(asked, ['DEP-1 interfaceChanged']);
        assert.deepEqual((r.questions as Json[]).map((q) => [q.entry, q.outcome, q.option]), [['DEP-1', 'applied', 'adopt']]);
        assert.equal(reruns, 1);
        assert.deepEqual(r.rerun, { ok: true, findings: 1, proposals: 1 }, 'the update run again, its counts answered');
        const plain = JSON.parse(await syncDependenciesImpl(d, { release: 'app@1.2.0' })) as Json;
        assert.equal(plain.questions, undefined);
        assert.deepEqual(asked, ['DEP-1 interfaceChanged'], 'nothing asked without askProposals');
    });

    test('RDT-11: added members: one question per entry, asked once', async () => {
        const members = [1, 2, 3, 4, 5].map((n) => ({ kind: 'memberAdded', entry: 'DEP-1', todo: `core/m${n}`, group: 'own/grp', concerns: 'todo', ours: null, theirs: `core/m${n}`, options: ['newEntry', 'addToEntry', 'ignore'], detail: 'a member of the generated group own/grp that no entry lists' }));
        const final = { ...finalPlan(), proposals: members };
        const memory = new Map<string, string>();
        const asked: string[] = [];
        const applied: string[] = [];
        const d = deps(depRunner(fullPlan() as unknown as Json, final).answer);
        d.proposals = (_r, rerun) => ({
            facts: () => ({ features: [], changeItems: [] }),
            processRuns: () => true,
            nightMode: () => false,
            nightAskMinutes: () => 45,
            ask: async (p) => { asked.push(`one ${p.todo}`); return { option: 'ignore' }; },
            askMembers: async (ps, q) => { asked.push(`members ${q.members.length}`); return { options: Object.fromEntries(ps.map((p, i) => [p.todo, i === 2 ? 'ignore' : 'addToEntry'])) }; },
            answered: (k) => memory.get(k),
            remember: (k, a) => { memory.set(k, a); },
            apply: async (p, option) => { applied.push(`${p.todo} ${option}`); return { ok: true }; },
            writeQuestion: async () => ({ ok: true, where: 'nowhere' }),
            rerun: async () => { await rerun(); return { ok: true }; },
        } satisfies ProposalPorts);
        const r = JSON.parse(await syncDependenciesImpl(d, { release: 'app@1.2.0', askProposals: true })) as Json;
        assert.deepEqual(asked, ['members 5'], 'one question for the five members');
        assert.deepEqual(applied, ['core/m1 addToEntry', 'core/m2 addToEntry', 'core/m4 addToEntry', 'core/m5 addToEntry']);
        assert.deepEqual((r.questions as Json[]).map((q) => q.outcome), ['applied', 'applied', 'kept', 'applied', 'applied']);
        const again = JSON.parse(await syncDependenciesImpl(d, { release: 'app@1.2.0', askProposals: true })) as Json;
        assert.deepEqual(asked, ['members 5'], 'answered once: not asked again');
        assert.ok((again.questions as Json[]).every((q) => q.outcome === 'answered'));
    });

    test('RDT-8: the live entry writes', async () => {
        const list = [{ id: 'DEP-1', title: 'Export API', spec: { provider: 'PRV-PROV-1', form: 'candidate', interface: 'SBP/X', generated: [{ todo: 'core/a' }, { todo: 'core/b' }] } }];
        assert.deepEqual(entriesAfter(list, 'DEP-1', 'refile', 'core/a')![0].spec!.generated, [{ todo: 'core/b' }]);
        assert.equal(entriesAfter(list, 'DEP-1', 'markRefused', undefined)![0].spec!.state, 'refused');
        assert.deepEqual(entriesAfter(list, 'DEP-1', 'addToEntry', 'core/c')![0].spec!.generated, [{ todo: 'core/a' }, { todo: 'core/b' }, { todo: 'core/c' }]);
        const added = entriesAfter(list, 'DEP-1', 'newEntry', 'core/c', 'The added todo')!;
        assert.deepEqual([added[1].id, added[1].title, added[1].spec], ['DEP-2', 'The added todo', { provider: 'PRV-PROV-1', form: 'candidate', interface: 'SBP/X', generated: [{ todo: 'core/c' }] }]);
        assert.equal(entriesAfter(list, 'DEP-1', 'keep', undefined), undefined);
        assert.throws(() => entriesAfter(list, 'DEP-9', 'refile', 'core/a'), /no dependency change DEP-9/);
        const view = { content: { 'IIS/a/content': 'keep', 'IIS/x/content': 'old', 'IIS/x/y/content': 'old2' }, headlines: { 'IIS/x': 'Old' } };
        const fragment = { content: { 'IIS/x/content': 'new', 'IIS/other/content': 'not ours' }, headlines: { 'IIS/x': 'New' } };
        assert.deepEqual(replaceSubtreeJson(view, fragment, 'IIS/x'), { content: { 'IIS/a/content': 'keep', 'IIS/x/content': 'new' }, headlines: { 'IIS/x': 'New' } });
        // On the release in work: release change marks for the entry's change item.
        const d = deps(depRunner().answer);
        const r = resolveRelease(d, 'app@1.2.0');
        const live = liveDependencyProposalPorts(d, r, async () => '{}');
        const before = prmOf('1.2.0');
        const done = await live.apply({ kind: 'todoDeleted', entry: 'DEP-1', todo: 'tom_core/cand_algs-tenant-export', concerns: 'todo', ours: 'tom_core/cand_algs-tenant-export', theirs: null, options: ['refile', 'markRefused'] }, 'markRefused');
        assert.equal(done.ok, true, JSON.stringify(done));
        const after = prmOf('1.2.0');
        assert.notEqual(after, before);
        const release = specReleaseOfPrm(d.service.model, loadDocument(d, r.prm).document)!;
        assert.ok(release.dependencyChanges[0].entry.size > 0);
        assert.match(after, /\n {12}state: refused\n/, 'the entry marked refused');
        assert.match(after, /changes:\n\s+- CHI-ITEM-1\n/, 'as a release change of the entry\'s change item');
        assert.deepEqual(live.facts('DEP-1').features, ['FPE-ITEM-1']);
        fs.writeFileSync(r.prm, before);
    });

    test('RDT-6: registered and documented', () => {
        const names = RELEASE_DEPENDENCY_TOOLS.map((t) => t.name);
        assert.deepEqual(names, ['tomAi_addDependencyChange', 'tomAi_fileDependencyChanges', 'tomAi_syncDependencies']);
        const executors = fs.readFileSync(path.join(EXT, 'src', 'tools', 'tool-executors.ts'), 'utf8');
        assert.match(executors, /\.\.\.RELEASE_DEPENDENCY_TOOLS,/);
        const doc = fs.readFileSync(path.join(EXT, 'doc', 'llm_tools.md'), 'utf8');
        for (const n of names) {
            assert.ok((AVAILABLE_LLM_TOOLS as readonly string[]).includes(n), `${n} available`);
            assert.ok(Object.values(CATEGORY_MAP).some((list) => list.includes(n)), `${n} categorised`);
            assert.match(doc, new RegExp(`\\| \`${n}\` \\|`), `${n} in the tools' table`);
            assert.match(doc, new RegExp(`### \`${n}\``), `${n} has its section`);
        }
    });

    test('RDT-9: adopting a body whose section is a scalar list item taken before extracts kept its predecessors '
        + 'writes its text at the interface, never an empty value (tom_specs checksplit14)', () => {
        const model = SomModelService.instance.model;
        const tree = SomModelService.instance.metaTree('D07IntegrationInterfaceSpecification');
        const list = 'IIS/externalInterfaces/EIE-INTE-LST';
        const iis = new SpecDocument();
        iis.addListItem(list, 'EIE-INTE-OIDC-PROVIDER');
        const json = iis.addListItem(list, 'EIE-INTE-JSON-IMPORT');
        let at = '';
        for (let i = 1; i <= 4; i++) {
            at = iis.addListItem(`${json}/dataSpec/INDASP-VALI-LST`, `INDASP-VALI-JSON-${i}`);
            iis.setContent(at, i === 4 ? 'Rule 4 as we hold it.' : `Rule ${i}.`);
        }
        const theirs = [
            'version: 2',
            'document:',
            '  IIS D07IntegrationInterfaceSpecification:',
            '    EXIN externalInterfaces:',
            '      EIE-INTE-LST interfaces:',
            '        EIE-INTE-OIDC-PROVIDER: {}',
            '        EIE-INTE-JSON-IMPORT:',
            '          INDASP dataSpec:',
            '            INDASP-VALI-LST validationRules:',
            '              INDASP-VALI-JSON-4: Rule 4 as the provider wrote it.',
            '',
        ].join('\n');
        const after = new SpecDocument();
        after.loadJson(replaceSubtreeJson(iis.toJson() as Record<string, unknown>, adoptedFragmentJson(model, tree, theirs, iis, at), at));
        assert.equal(after.content(at), 'Rule 4 as the provider wrote it.');
        assert.equal(after.content(at.replace(/\d+$/, '1')), 'Rule 1.');
    });
    test('RDT-9: an entry for todos that exist already', async () => {
        const planned = fx.folder('1.3.0');
        const prmFile = path.join(planned, 'app.prm.tomspecs.yaml');
        const input = {
            release: 'app@1.3.0', provider: 'Tom Core', form: 'change', interface: 'SBP/EXTINT-ITEM-LST-1',
            neededBy: { changeItems: ['CHI-ITEM-3'], byImplementation: 'phase7' }, todo: { title: 'Tenant export in tom_core', description: 'The export endpoint the tenant export calls.' },
        };
        const refused = async (d: ReturnType<typeof deps>, existing: unknown, code: string): Promise<void> => {
            const before = fs.readFileSync(prmFile, 'utf8');
            const r = JSON.parse(await addDependencyChangeImpl(d, { ...input, existing } as never)) as Json;
            assert.equal(r.code, code, JSON.stringify(r));
            assert.equal(fs.readFileSync(prmFile, 'utf8'), before, `${code}: nothing written`);
        };
        fx.calls.length = 0;
        const runner = depRunner();
        const d = deps(runner.answer);
        d.fakes.put('core', 'todos-archived.core.todo.yaml', { id: 'core_old', title: 'old', description: 'old', status: 'completed' });
        d.fakes.put('core', 'todos.core.todo.yaml', { id: 'core_src', title: 's', description: 's', status: 'completed', source: 'tomspecs:x.prm.tomspecs.yaml#DEP-9' });
        d.fakes.put('core', 'todos-deleted.core.todo.yaml', { id: 'core_gone', title: 'g', description: 'g', status: 'cancelled' });
        await refused(d, ['core1', 'x'], 'usageError');
        await refused(d, ['core/core1', 'core/core1'], 'usageError');
        await refused(d, [], 'usageError');
        await refused(d, ['core/nope'], 'unknownTodo');
        await refused(d, ['core/core_gone'], 'unknownTodo');
        await refused(d, ['core/core_src'], 'sourceTaken');
        assert.equal(fx.calls.length, 0, 'nothing run');

        fx.calls.length = 0;
        const counted = (): number => [...d.fakes.files.values()].reduce((n, f) => n + [...f.values()].reduce((m, l) => m + l.length, 0), 0);
        const todosBefore = counted();
        const r = JSON.parse(await addDependencyChangeImpl(d, { ...input, existing: ['core/core1', 'core/core_old'] })) as Json;
        assert.equal(r.ok, true, JSON.stringify(r));
        assert.equal(r.filed, null, 'nothing filed');
        const entry = String(r.entry);
        const source = `tomspecs:${path.relative(fx.ws, prmFile).split(path.sep).join('/')}#${entry}`;
        assert.deepEqual((r.recorded as Json).todos, ['core/core1', 'core/core_old']);
        assert.equal((r.recorded as Json).source, source);
        assert.equal(d.fakes.get('core', 'core1')!.source, source, 'the source back to the entry');
        assert.equal(d.fakes.get('core', 'core_old')!.source, source, 'an archived todo too');
        assert.equal(counted(), todosBefore, 'no todo created');
        assert.equal(fx.calls.length, 1, 'no plan run: only --applied');
        assert.ok(argOf(fx.calls[0].args, '--applied') && !argOf(fx.calls[0].args, '--plan-out'));
        assert.deepEqual(runner.applied.at(-1), {
            format: 'dependency-update-applied', formatVersion: '1.0',
            created: [
                { key: `${entry}/existing-1`, entry, todo: 'core/core1', status: 'not-started' },
                { key: `${entry}/existing-2`, entry, todo: 'core/core_old', status: 'completed' },
            ],
        }, 'the record as --applied reads it');
        const written = specReleaseOfPrm(SomModelService.instance.model, loadDocument(d, prmFile).document)!;
        assert.ok(written.dependencyChanges.some((c) => c.id === entry), 'the entry written');

        // A failed --applied run puts the sources back and takes the entry out again: nothing is left to be filed twice.
        const prmBeforeFailure = fs.readFileSync(prmFile, 'utf8');
        const failing = deps(() => ({ exitCode: 2, stdout: '', stderr: 'usage' }));
        const f = JSON.parse(await addDependencyChangeImpl(failing, { ...input, existing: ['core/core1'] })) as Json;
        assert.deepEqual([f.ok, f.written, f.entryRemoved], [false, false, true]);
        assert.deepEqual((f.recorded as Json).sourcesPutBack, ['core/core1']);
        assert.equal(failing.fakes.get('core', 'core1')!.source, undefined, 'no source left behind');
        assert.equal(fs.readFileSync(prmFile, 'utf8'), prmBeforeFailure, 'the PRM as it was');
    });

    const tomspecs = path.join(EXT, 'bin', getCurrentPlatform(), binaryFileName('tomspecs'));
    const noBinary = fs.existsSync(tomspecs) ? false : `no tomspecs at ${tomspecs} (npm run codespecs:build)`;
    test('RDT-10: a completed provider todo, with the bundled tomspecs', { skip: noBinary }, async () => {
        const rel = releaseFixture('depadopt1_real');
        try {
            rel.addRelease('1.3.0', { kind: 'minor', status: 'planned', base: '1.1.0' });
            const prmFile = path.join(rel.folder('1.3.0'), 'app.prm.tomspecs.yaml');
            fs.writeFileSync(prmFile, prm('1.3.0', 'planned'));
            const fakes = fakesWithQuests();
            fakes.put('tom_core', 'todos.tom_core.todo.yaml', { id: 'cand_algs-tenant-export', title: 'Tenant export', description: 'x', status: 'completed' });
            fakes.put('tom_core', 'todos.tom_core.todo.yaml', { id: 'tcexport1_alfj-tenant-export-api', title: 'Tenant export API', description: 'The export endpoint, done before the release model.', status: 'completed' });
            // The todo side on disk, as :spec-dep-update reads it (--quests-root), written again after every update.
            const mirror = (): void => {
                for (const [q, files] of fakes.files) {
                    for (const [name, list] of files) {
                        const file = path.join(rel.ws, '_ai', 'quests', q, name);
                        fs.mkdirSync(path.dirname(file), { recursive: true });
                        fs.writeFileSync(file, yamlStringify({ todos: list }));
                    }
                }
            };
            const update = fakes.ports.todos.update;
            fakes.ports.todos.update = (q, id, fields) => { update(q, id, fields); mirror(); };
            mirror();
            const count = (): number => [...fakes.files.values()].reduce((n, f) => n + [...f.values()].reduce((m, l) => m + l.length, 0), 0);
            const todosBefore = count();
            const d: DependencyToolDeps = { ...rel.deps((command, args) => { throw new Error(`stubbed ${command} ${args.length}`); }), apply: fakes.ports };
            d.runRelease = (command, args, cwd) => runSpecRelease(command, args, { cwd, extensionRoot: EXT });
            const r = JSON.parse(await addDependencyChangeImpl(d, {
                release: 'app@1.3.0', provider: 'PRV-PROV-1', form: 'change', interface: 'SBP/EXTINT-ITEM-LST-1',
                neededBy: { changeItems: ['CHI-ITEM-3'], byImplementation: 'phase7' }, todo: { title: 'Tenant export API in tom_core', description: 'The export endpoint the tenant export calls, in tom_core.' },
                existing: ['tom_core/tcexport1_alfj-tenant-export-api'],
            })) as Json;
            assert.equal(r.ok, true, JSON.stringify(r));
            const entry = String(r.entry);
            const release = specReleaseOfPrm(SomModelService.instance.model, loadDocument(d, prmFile).document)!;
            const written = release.dependencyChanges.find((c) => c.id === entry)!;
            assert.ok(written, 'the entry in the PRM');
            assert.equal(written.state, 'available', 'a completed todo of a change: available');
            assert.deepEqual(written.generated.map((g) => [g.todo, g.status]), [['tom_core/tcexport1_alfj-tenant-export-api', 'completed']]);
            assert.equal(fakes.get('tom_core', 'tcexport1_alfj-tenant-export-api')!.source, (r.recorded as Json).source);
            const findings = ((r.recorded as Json).check as { findings: Json[] }).findings.filter((f) => f.entry === entry);
            assert.deepEqual(findings, [], 'the double check reports nothing for the entry');
            assert.equal(count(), todosBefore, 'no todo created, in any quest');
        } finally {
            rel.cleanup();
        }
    });
});
