/**
 * The TomSpecs process-check tools (src/tools/spec-checks-tools.ts) over the bundled tomspecs binary (`:spec-*`)
 * (src/services/spec-checks.ts), and its lines read back as structure.
 *
 *   SK-1 the reading: each check's lines as tom_specs_clitool prints them — findings by tag, the summary counts,
 *        the exit verdict (0 clean, 1 findings, 2 usage error, 2 with REFUSED lines a refused import)
 *   SK-2 the read-only checks with the real binary on the Meridian Blueprint (tom_som_dart_v0's shipped document,
 *        copied into a spec root of its own): required fields, the feature register, the Blueprint coverage, the question register with the
 *        project's checks/question_register.yaml, authorization without its role model (a usage error naming
 *        checks/authorization_cross_check.yaml), coverage without its rows (the same), a path outside the workspace
 *   SK-3 the answer import with the real binary: an answer typed into the rendition is written into the YAML and the
 *        rendition regenerated, both through the store; `dryRun` answers the diffs and writes nothing; a YAML dirty in
 *        an editor or past `expectedRevision` is refused and nothing is written; a rendition edited beyond its
 *        answers is refused (exit 2). The dry run and the refusal equal what the binary printed: the run the tool
 *        made, on staged copies of the two files, recorded by a runner around the real one
 *   SK-4 the question register's `write`: the counts rewritten in the index through the store (a runner standing in)
 *   SK-5 no binary for the platform: `binaryMissing` with the expected path, `help` and `page`
 *   SK-6 Tom UAM, when the workspace holds it: each read-only check's verdict and finding count, and the coverage
 *        table, equal what the real binary printed. The binary's run is the one the tool made (recorded), checked to
 *        name the files a direct call names: each check starts the binary once, not twice. The answer import is
 *        compared in SK-3: on the Blueprint it renders the whole document again (about 38 s)
 *   SK-7 registration, the tool descriptions and doc/llm_tools.md
 *   SK-8 FREM from git (a runner standing in): the document where it is, `--dry-run` or `--rendition` (given, or the
 *        `.md` beside it), a document or rendition dirty in an editor and a document past `expectedRevision` refused
 *        before the run, `files` naming what the run wrote
 *   SK-9 FREM from git with the real binary: the Meridian Blueprint with a revision list, committed to a git
 *        repository of its own; the dry run writes nothing, the run fills every FREM and writes the rendition
 *   SK-10 the status matrix (a runner standing in): `--dry-run` on the spec root, the answer's phases, documents
 *         with their counts and summary; a folder that is no spec root, a missing folder, a failed run
 *   SK-11 the status matrix with the real binary: the Meridian Blueprint in a spec root of its own; nothing written
 *   SK-12 the authorization check over a document set (tomspecs 0.46.0): `file` and `files` passed as documents,
 *         `specRoot` alone passed as `--spec-root` with no document, neither refused before a run; `nothingToCheck`
 *         (exit 2) answered as a refusal with its code, never clean. With the real binary on Tom UAM 1.0.0: the
 *         Phase 3 set (IFM, XDS, ISC, SAS) and the release folder alone each name every list's source document and
 *         count check J; an empty spec root and a document holding none of the lists answer `nothingToCheck`
 *
 * SK-2, SK-3, SK-6, SK-9, SK-11 and SK-12's second half need the binary in bin/<platform>/ (npm run codespecs:build) and the ai_build checkout;
 * they are skipped, saying why, without them.
 */

import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { execFileSync } from 'child_process';
import test, { after, describe } from 'node:test';
import assert from 'node:assert/strict';

import { installVscodeStub } from './_vscode-stub.js';
installVscodeStub({});

import { withTiming } from './_timing.js';
import { SomModelService } from '../../services/som-model-service.js';
import { SomDocumentStore, nodeSomDocumentIo } from '../../services/som-document-store.js';
import { DartBinaryMissing, binaryFileName, setDartBinariesExtensionRoot } from '../../services/dartBinariesStatus.js';
import { importWentThrough, readSpecCheckRun, runSpecChecks, type SpecCheck } from '../../services/spec-checks.js';
import { getCurrentPlatform } from '../../utils/executableResolver.js';
import {
    SPEC_CHECKS_TOOLS, specAuthorizationCheckImpl, specBlueprintCoverageImpl, specCoverageImpl, specFeatureRegisterImpl, specFillFremImpl,
    specImportAnswersImpl, specProjectIdeaCoverageImpl, specStatusImpl, specQuestionRegisterImpl, specRequiredFieldsImpl, type SpecChecksDeps,
} from '../spec-checks-tools.js';

const EXT = path.join(__dirname, '..', '..', '..');
setDartBinariesExtensionRoot(EXT);
const WORKSPACE = path.resolve(EXT, '..', '..', '..');
const AI_BUILD = path.resolve(EXT, '..', '..', 'ai_build');
const MERIDIAN = path.join(AI_BUILD, 'tom_som_dart_v0', 'documents', 'meridian_order_management.tomspecs.yaml');
const ANSWER_FIXTURE = path.join(AI_BUILD, 'tom_specs_clitool', 'test', 'spec_checks', 'sbp_fixture.dart');
const BINARY = path.join(EXT, 'bin', getCurrentPlatform(), binaryFileName('tomspecs'));
/** Tom UAM's release 1.0.0: its own `checks/`, `documents/` and phase folders (the release layout). */
const UAM_REL = 'tom_uam/tom_specs/releases/1.0.0';
const UAM = path.join(WORKSPACE, UAM_REL);

/** Why the real-binary tests cannot run here, or '' when they can. */
function cannotRun(...files: string[]): string {
    if (!fs.existsSync(BINARY)) { return `no tomspecs at ${BINARY} (npm run codespecs:build)`; }
    const missing = files.find((f) => !fs.existsSync(f));
    return missing ? `no ${missing}` : '';
}

const ws = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'spec-checks-')));
after(() => fs.rmSync(ws, { recursive: true, force: true }));
const dirty = new Set<string>();
const deps = (over: Partial<SpecChecksDeps> = {}): SpecChecksDeps => ({
    wsRoot: ws,
    store: new SomDocumentStore(SomModelService.instance, { ...nodeSomDocumentIo, isDirty: (p) => dirty.has(path.resolve(p)) }),
    service: SomModelService.instance,
    ...over,
});
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Json = any;
const parse = async (p: Promise<string>): Promise<Json> => JSON.parse(await p);
const read = (rel: string): string => fs.readFileSync(path.join(ws, rel), 'utf8');
const run = (check: SpecCheck, out: string, err = '', exitCode = 0) => readSpecCheckRun(check, { exitCode, stdout: out, stderr: err });

interface RecordedRun { check: SpecCheck; args: string[]; stdout: string; exitCode: number }
/**
 * The real binary, run by the tools, each run recorded: a test compares a tool's answer with the run the tool read
 * instead of starting the binary a second time.
 */
function recordingRunner(): { ran: RecordedRun[]; runChecks: SpecChecksDeps['runChecks'] } {
    const ran: RecordedRun[] = [];
    return {
        ran,
        runChecks: async (check, args, options) => {
            const r = await runSpecChecks(check, args, options);
            ran.push({ check, args, stdout: r.stdout, exitCode: r.exitCode });
            return r;
        },
    };
}

describe('TomSpecs process checks', () => {
    test('SCT-1: the lines read back', () => {
        const req = run('required-fields', 'MISSING   SBP/A/form: owner\nTYPE      SBP/B/form: priority is not an int\nISO25010  SBP/Q/iso25010Coverage/characteristics: reliability has no entry\nforms checked 12 missing 1 bad types 1 iso25010 1\n', '', 1);
        assert.equal(req.outcome, 'findings');
        assert.deepEqual(req.findings, [
            { kind: 'MISSING', text: 'SBP/A/form: owner' },
            { kind: 'TYPE', text: 'SBP/B/form: priority is not an int' },
            { kind: 'ISO25010', text: 'SBP/Q/iso25010Coverage/characteristics: reliability has no entry' },
        ]);
        assert.deepEqual(req.summary, { forms: 12, missing: 1, badTypes: 1, iso25010: 1 });
        const feat = run('feature-register', 'features  30 features, 102 functional requirements, 7 prototype features — 0 finding(s)\n');
        assert.deepEqual([feat.outcome, feat.summary], ['clean', { features: 30, functionalRequirements: 102, prototypeFeatures: 7, findings: 0 }]);
        const bpc = run('blueprint-coverage', [
            'COVERAGE  scopeUnassigned [FRE-REQU-EXPORT] — no in-scope item names it',
            'COVERAGE  callerScreenMissing [SVOCT-OPER-LOCK] — names screen SCR-USERS among its caller screens; no action of that screen names it',
            'lists     102 requirements in 14 in-scope items, 3 access handlers, 295 operations, 412 screen actions — 2 finding(s)',
        ].join('\n'), '', 1);
        assert.equal(bpc.outcome, 'findings');
        assert.deepEqual(bpc.findings, [
            { kind: 'COVERAGE', text: 'scopeUnassigned [FRE-REQU-EXPORT] — no in-scope item names it' },
            { kind: 'COVERAGE', text: 'callerScreenMissing [SVOCT-OPER-LOCK] — names screen SCR-USERS among its caller screens; no action of that screen names it' },
        ]);
        assert.deepEqual(bpc.summary, { requirements: 102, inScopeItems: 14, handlers: 3, operations: 295, screenActions: 412, findings: 2 });
        assert.deepEqual(bpc.lines, []);
        const reg = run('question-register', 'counts    rewritten\nREGISTER  BQ-7 is open but has no block\nanswered in the Blueprint, not yet applied: BQ-3, BQ-4\nregister  573 index rows, 2 blocks in the Blueprint, 1 waiting (1 ★) — 1 finding(s)\n', '', 1);
        assert.deepEqual(reg.findings, [{ kind: 'REGISTER', text: 'BQ-7 is open but has no block' }]);
        assert.deepEqual(reg.summary, { countsRewritten: true, answeredNotApplied: ['BQ-3', 'BQ-4'], indexRows: 573, blocks: 2, waiting: 1, waitingStarred: 1, findings: 1 });
        const pic = run('project-idea-coverage', [
            'covered   C1.1   capability  FRE-REQU-ITEM-SHARING, SECRQ-REQU-TENANT-ISOLATION',
            'uncovered N-4    expectation ',
            'UNKNOWN   D-9 — in the exclusion list, not in the Project Idea',
            'ids       362 (150 capability, 12 expectation, 8 constraint, 192 decision); 147 requirements read',
            'coverage  covered 342, area 9, via 2, excluded 9, uncovered 1',
        ].join('\n'), '', 1);
        assert.deepEqual(pic.findings, [{ kind: 'uncovered', text: 'N-4 expectation' }, { kind: 'UNKNOWN', text: 'D-9 — in the exclusion list, not in the Project Idea' }]);
        assert.equal(pic.summary.ids, 362);
        assert.deepEqual(pic.summary.idKinds, { capability: 150, expectation: 12, constraint: 8, decision: 192 });
        assert.deepEqual(pic.summary.classes, { covered: 342, area: 9, via: 2, excluded: 9, uncovered: 1 });
        assert.deepEqual((pic.summary.entries as Json[])[0], { class: 'covered', id: 'C1.1', kind: 'capability', detail: 'FRE-REQU-ITEM-SHARING, SECRQ-REQU-TENANT-ISOLATION' });
        const authz = run('authorization', [
            '## A operations reachable: 1 finding(s)', '  - liftLockout: no role reaches it',
            '## B screen actions: 0 finding(s)',
            '## C use cases — steps performed by another actor than the primary one (consistent): 1', '  - UC-04 step: by another actor',
            'SUMMARY {A operations reachable: 1, B screen actions: 0} operations 295 screens 58 use cases 77',
        ].join('\n'), '', 1);
        assert.deepEqual(authz.findings, [{ kind: 'A operations reachable', text: 'liftLockout: no role reaches it' }]);
        assert.deepEqual(authz.summary.checks, { 'A operations reachable': 1, 'B screen actions': 0 }); // eslint-disable-line @typescript-eslint/naming-convention -- the check's own section names
        assert.deepEqual(authz.summary.notes, [{ name: 'C use cases — steps performed by another actor than the primary one (consistent)', count: 1, items: ['UC-04 step: by another actor'] }]);
        assert.deepEqual([authz.summary.operations, authz.summary.screens, authz.summary.useCases], [295, 58, 77]);
        const imp = run('import-answers', 'decode    OK\nPR-901  SBP > DOCTL > content  "(a)"\nBQ-902  SBP > X > form  (cleared)\nVALUE  SBP > INSC > SYDSC > content\nimport    1 answer(s), 1 other value(s)\nwritten   a.yaml\nrendition a.md\nschema    1 finding(s)\ninstance  0 finding(s)\n', 'SCHEMA   line 19: missing\n', 1);
        assert.deepEqual(imp.summary.imported, [{ questionId: 'PR-901', path: 'SBP > DOCTL > content', answer: '"(a)"' }, { questionId: 'BQ-902', path: 'SBP > X > form', answer: '(cleared)' }]);
        assert.deepEqual([imp.summary.values, imp.summary.answers, imp.summary.schema, imp.summary.decode], [['SBP > INSC > SYDSC > content'], 1, 1, 'OK']);
        assert.deepEqual(imp.findings, [{ kind: 'SCHEMA', text: 'line 19: missing' }]);
        assert.deepEqual(imp.lines, ['written   a.yaml', 'rendition a.md']);
        assert.equal(run('import-answers', 'decode    OK\n', 'REFUSED   the rendition differs beyond answers\n', 2).outcome, 'refused');
        const sec = run('import-answers', 'decode    OK\nEDIT      forms QAP/acceptanceCriteria/DACEN-ITEM-LST@X/content category\nEDIT      lists QAP/acceptanceCriteria/DACEN-ITEM-LST\nimport    2 value(s) of section `QAP/acceptanceCriteria`\nwritten   a.yaml\nrendition a.md\n', 'INSTANCE  line 3: old\n', 1);
        assert.deepEqual([sec.summary.section, sec.summary.sectionValues, sec.summary.sectionEdits], ['QAP/acceptanceCriteria', 2, ['forms QAP/acceptanceCriteria/DACEN-ITEM-LST@X/content category', 'lists QAP/acceptanceCriteria/DACEN-ITEM-LST']]);
        assert.equal(importWentThrough(sec), true, 'exit 1 after the rendition: the document\'s own findings');
        assert.equal(importWentThrough(run('import-answers', 'decode    OK\n', 'VERIFY    x — nothing written\n', 1)), false);
        assert.equal(importWentThrough(run('import-answers', 'decode    OK\nimport    1 value(s) of section `S`\ndry run   nothing written\n', '', 1)), false, 'a dry run wrote no rendition');
        const frem = run('fill-frem', [
            'FREM      FRE-REQU-A  0.33 2026-12-02 Product owner (agent, Phase 3) (RVENT-REVS-CLEAN, ae5dbd8c)',
            'same      FRE-REQU-B  0.1 2026-10-11 Product owner (RVENT-REVS-INITIAL, 0123abcd)',
            'REVISION  b48fb0ba changed the document without a revision entry of its own; its changes are attributed to RVENT-REVS-CLEAN',
            'NOREVISION FRE-REQU-C last changed in da0a47a7, which has no revision list; FREM left as it is',
            'fill-frem 689 version(s), 2 requirement(s), 1 to change (in place) — 2 finding(s)',
            'written   a.yaml',
            'rendition a.md',
        ].join('\n'), '', 1);
        assert.equal(frem.outcome, 'findings');
        assert.deepEqual(frem.findings.map((f) => f.kind), ['REVISION', 'NOREVISION']);
        assert.deepEqual(frem.summary, {
            versions: 689, requirements: 2, toChange: 1, rewrite: 'in place', findings: 2,
            fills: [
                { id: 'FRE-REQU-A', changes: true, version: '0.33', date: '2026-12-02', author: 'Product owner (agent, Phase 3)', revisionEntry: 'RVENT-REVS-CLEAN', commit: 'ae5dbd8c' },
                { id: 'FRE-REQU-B', changes: false, version: '0.1', date: '2026-10-11', author: 'Product owner', revisionEntry: 'RVENT-REVS-INITIAL', commit: '0123abcd' },
            ],
        });
        assert.deepEqual(frem.lines, ['written   a.yaml', 'rendition a.md']);
        const fremDry = run('fill-frem', 'fill-frem 1 version(s), 0 requirement(s), 0 to change — 0 finding(s)\ndry run   nothing written\n');
        assert.deepEqual([fremDry.outcome, fremDry.summary.dryRun, fremDry.summary.rewrite, fremDry.lines], ['clean', true, undefined, []]);
        assert.deepEqual(run('fill-frem', '', 'VERIFY    the written document does not read back\n', 1).findings, [{ kind: 'VERIFY', text: 'the written document does not read back' }]);
        const set = run('authorization', [
            'LISTS operations from IFM, screens from XDS, use cases from ISC, roles from SAS, entitlements from SAS, role matrix from SAS',
            '## A operations reachable: 0 finding(s)',
            '## J screen access: 1 finding(s)', '  - grantRole: no caller screen admits uam.admin',
            '## G role lists: 1 warning(s)', '  - auditor: in the matrix, not in the role list',
            '## I process roles: 0 warning(s)',
            '## C use cases — steps whose actor waits for an open question (stated in the step): 0',
            'SUMMARY {A operations reachable: 0, J screen access: 1} warnings {G role lists: 1, I process roles: 0} operations 40 screens 12 use cases 9',
        ].join('\n'), '', 1);
        assert.deepEqual(set.summary.sources, { operations: 'IFM', screens: 'XDS', 'use cases': 'ISC', roles: 'SAS', entitlements: 'SAS', 'role matrix': 'SAS' }); // eslint-disable-line @typescript-eslint/naming-convention -- the check's list names
        assert.deepEqual(set.summary.checks, { 'A operations reachable': 0, 'J screen access': 1 }); // eslint-disable-line @typescript-eslint/naming-convention -- the check's own section names
        assert.deepEqual(set.findings, [{ kind: 'J screen access', text: 'grantRole: no caller screen admits uam.admin' }], 'a warning is no finding');
        assert.deepEqual(set.summary.warnings, [{ name: 'G role lists', count: 1, items: ['auditor: in the matrix, not in the role list'] }, { name: 'I process roles', count: 0, items: [] }]);
        assert.deepEqual([set.summary.operations, set.summary.screens, set.summary.useCases, set.lines], [40, 12, 9, []]);
        const nothing = run('authorization', '', 'nothingToCheck: the input holds none of the lists the checks read (operations, screens, use cases, roles, entitlements, the role matrix)\n', 2);
        assert.deepEqual([nothing.outcome, nothing.code], ['refused', 'nothingToCheck']);
        const usage = run('authorization', '', 'usage: tomspecs :spec-authorization <sbp.tomspecs.yaml> — operations, role matrix, screens and use cases agree (checks/authorization_cross_check.yaml)\nthe role model is the project\'s: x/checks/authorization_cross_check.yaml\n', 2);
        assert.equal(usage.outcome, 'usageError');
        assert.equal(usage.code, undefined);
        assert.equal(usage.stderr.length, 2);
    });

    test('SCT-2: the read-only checks on the Meridian Blueprint', async (t) => {
        const why = cannotRun(MERIDIAN);
        if (why) { t.skip(why); return; }
        fs.mkdirSync(path.join(ws, 'mer', 'phase2'), { recursive: true });
        fs.copyFileSync(MERIDIAN, path.join(ws, 'mer', 'phase2', 'sbp.tomspecs.yaml'));
        const doc = 'mer/phase2/sbp.tomspecs.yaml';
        const req = await withTiming('tomAi_specRequiredFields:typical', () => parse(specRequiredFieldsImpl(deps(), { file: doc })));
        assert.equal(req.ok, true);
        assert.equal(req.check, 'required-fields');
        assert.ok(req.summary.forms > 0, 'forms counted');
        assert.equal(req.outcome, req.findingCount === 0 ? 'clean' : 'findings');
        const feat = await withTiming('tomAi_specFeatureRegister:typical', () => parse(specFeatureRegisterImpl(deps(), { file: doc })));
        assert.equal(feat.ok, true);
        assert.ok(feat.summary.functionalRequirements > 0);
        assert.equal(feat.findingCount, feat.summary.findings);
        const bpc = await withTiming('tomAi_specBlueprintCoverage:typical', () => parse(specBlueprintCoverageImpl(deps(), { file: doc })));
        assert.equal(bpc.ok, true);
        assert.equal(bpc.check, 'blueprint-coverage');
        assert.ok(bpc.summary.requirements > 0, 'requirements counted');
        assert.equal(bpc.outcome, bpc.findingCount === 0 ? 'clean' : 'findings');
        fs.writeFileSync(path.join(ws, 'mer', 'phase2', 'index.md'), '# Questions\n');
        fs.mkdirSync(path.join(ws, 'mer', 'checks'));
        fs.writeFileSync(path.join(ws, 'mer', 'checks', 'question_register.yaml'),
            'prefixes: [ZZ]\ngroups:\n  - {key: z, label: "ZZ-01 to ZZ-{max}", prefix: ZZ}\nstatuses:\n  - {key: open, label: open, waiting: true}\n');
        const reg = await withTiming('tomAi_specQuestionRegister:typical', () => parse(specQuestionRegisterImpl(deps(), { file: doc, index: 'mer/phase2/index.md' })));
        assert.equal(reg.ok, true);
        assert.equal(reg.summary.blocks, 0, 'with checks/question_register.yaml naming ZZ only, no block counts');
        const authz = await withTiming('tomAi_specAuthorizationCheck:typical', () => parse(specAuthorizationCheckImpl(deps(), { file: doc })));
        assert.deepEqual([authz.ok, authz.outcome, authz.exitCode], [false, 'usageError', 2]);
        assert.match(authz.error, /mer\/checks\/authorization_cross_check\.yaml/);
        const cov = await withTiming('tomAi_specCoverage:typical', () => parse(specCoverageImpl(deps(), { sample: doc, file: doc, tsv: true })));
        assert.deepEqual([cov.ok, cov.outcome], [false, 'usageError']);
        assert.match(cov.error, /coverage_rows\.yaml/);
        fs.writeFileSync(path.join(ws, 'mer', 'idea.md'), '# Project Idea\n');
        const pic = await withTiming('tomAi_specProjectIdeaCoverage:typical', () => parse(specProjectIdeaCoverageImpl(deps(), { projectIdea: 'mer/idea.md', file: doc })));
        assert.equal(pic.ok, true);
        assert.equal(pic.summary.ids, 0, 'an idea without ids');
        assert.match((await parse(specRequiredFieldsImpl(deps(), { file: '../outside.tomspecs.yaml' }))).error, /outside the workspace/);
    });

    test('SCT-3: the answer import', async (t) => {
        const why = cannotRun(ANSWER_FIXTURE);
        if (why) { t.skip(why); return; }
        const yamlText = /const String fixtureYaml = '''([\s\S]*?)''';/.exec(fs.readFileSync(ANSWER_FIXTURE, 'utf8'))![1];
        fs.mkdirSync(path.join(ws, 'imp'), { recursive: true });
        const yaml = 'imp/sbp.tomspecs.yaml';
        const md = 'imp/sbp.md';
        fs.writeFileSync(path.join(ws, yaml), yamlText);
        // The rendition, as `tomspecs :spec-render` writes it (exit 1: the fixture is not complete enough for the schema tier).
        try { execFileSync(BINARY, [':spec-render', path.join(ws, yaml), path.join(ws, md)], { stdio: 'ignore' }); } catch { /* findings, not a failure */ }
        const rendition = read(md);
        assert.match(rendition, /> \*\*Answer:\*\*\n/);
        fs.writeFileSync(path.join(ws, md), rendition.replace('> **Answer:**\n', '> **Answer:** (a)\n'));
        const yamlBefore = read(yaml);
        const mdBefore = read(md);
        // Dry run: diffs, nothing written.
        const recorder = recordingRunner();
        const yamlTime = fs.statSync(path.join(ws, yaml)).mtimeMs;
        const dry = await withTiming('tomAi_specImportAnswers:typical', () => parse(specImportAnswersImpl(deps({ runChecks: recorder.runChecks }), { file: yaml, rendition: md, dryRun: true })));
        assert.equal(dry.ok, true, JSON.stringify(dry));
        // What the binary reported: a dry run runs it on staged copies of the two files (spec-staging.ts) and copies
        // nothing back, which is what a direct `--dry-run` on them reports.
        const importRun = recorder.ran.find((x) => x.check === 'import-answers');
        assert.ok(importRun, 'the import ran the binary');
        assert.deepEqual(importRun.args.slice(-2).map((a) => path.basename(a)), ['sbp.tomspecs.yaml', 'sbp.md'], importRun.args.join(' '));
        assert.equal(dry.exitCode, importRun.exitCode);
        const counts = /import\s+(\d+) answer\(s\), (\d+) other value\(s\)/.exec(importRun.stdout);
        assert.ok(counts, importRun.stdout);
        assert.deepEqual([dry.summary.answers, dry.summary.otherValues], [Number(counts[1]), Number(counts[2])]);
        assert.equal(fs.statSync(path.join(ws, yaml)).mtimeMs, yamlTime, 'a dry run writes nothing');
        assert.equal(dry.summary.answers, 1);
        assert.equal(dry.summary.imported[0].questionId, 'PR-901');
        assert.equal(dry.files[0].file, yaml);
        assert.equal(dry.files[0].changed, true);
        assert.equal(dry.files[0].written, false);
        assert.match(dry.files[0].diff, /\(a\)/);
        assert.deepEqual([read(yaml), read(md)], [yamlBefore, mdBefore], 'nothing written');
        assert.ok(!JSON.stringify(dry).includes('tom-spec-checks-'), 'the copies\' paths never show');
        assert.deepEqual(fs.readdirSync(path.join(ws, 'ztmp')), [], 'the copies are gone');
        // Dirty in an editor, or past expectedRevision: refused, nothing written.
        dirty.add(path.join(ws, yaml));
        assert.equal((await parse(specImportAnswersImpl(deps(), { file: yaml, rendition: md }))).code, 'dirtyInEditor');
        dirty.clear();
        assert.equal((await parse(specImportAnswersImpl(deps(), { file: yaml, rendition: md, expectedRevision: 'f'.repeat(64) }))).code, 'revisionConflict');
        assert.equal(read(yaml), yamlBefore);
        // The import.
        const done = await parse(specImportAnswersImpl(deps(), { file: yaml, rendition: md }));
        assert.equal(done.ok, true, JSON.stringify(done));
        // The YAML takes the answer; the regenerated rendition reads as the one the answer was typed into, so it is left as it is.
        assert.deepEqual(done.files.map((f: Json) => [f.file, f.changed, f.written]), [[yaml, true, true], [md, false, undefined]]);
        assert.notEqual(read(yaml), yamlBefore);
        assert.match(read(yaml), /> \*\*Answer:\*\* \(a\)/);
        assert.match(read(md), /> \*\*Answer:\*\* \(a\)/);
        // A rendition changed beyond its answers is refused.
        fs.writeFileSync(path.join(ws, md), read(md).replace('Fixture Blueprint for the answer import.', 'Edited narrative.'));
        const refusedRecorder = recordingRunner();
        const refused = await parse(specImportAnswersImpl(deps({ runChecks: refusedRecorder.runChecks }), { file: yaml, rendition: md }));
        assert.deepEqual([refused.ok, refused.outcome, refused.exitCode], [false, 'refused', 2]);
        assert.equal(refused.exitCode, refusedRecorder.ran.find((x) => x.check === 'import-answers')?.exitCode, 'the binary\'s own exit');
        assert.ok(refused.findings.some((f: Json) => f.kind === 'REFUSED'));
        assert.deepEqual(refused.files, []);
    });

    test('SCT-4: the question register\'s write', async () => {
        fs.mkdirSync(path.join(ws, 'reg'), { recursive: true });
        fs.writeFileSync(path.join(ws, 'reg', 'doc.tomspecs.yaml'), 'document:\n');
        fs.writeFileSync(path.join(ws, 'reg', 'index.md'), '# Questions\n\nopen 1\n');
        const calls: Array<{ check: string; args: string[] }> = [];
        const runner: SpecChecksDeps['runChecks'] = async (check, args) => {
            calls.push({ check, args });
            const index = args[1];
            fs.writeFileSync(index, fs.readFileSync(index, 'utf8').replace('open 1', 'open 0'));
            return { exitCode: 0, stdout: `counts    rewritten\nregister  1 index rows, 0 blocks in the Blueprint, 0 waiting (0 ★) — 0 finding(s)\n`, stderr: '' };
        };
        const dry = await parse(specQuestionRegisterImpl(deps({ runChecks: runner }), { file: 'reg/doc.tomspecs.yaml', index: 'reg/index.md', write: true, dryRun: true }));
        assert.equal(dry.ok, true);
        assert.equal(dry.summary.countsRewritten, true);
        assert.match(dry.files[0].diff, /\+open 0/);
        assert.equal(read('reg/index.md'), '# Questions\n\nopen 1\n');
        assert.equal(calls[0].args[0], path.join(ws, 'reg', 'doc.tomspecs.yaml'), 'the document where it is (its spec root)');
        assert.notEqual(calls[0].args[1], path.join(ws, 'reg', 'index.md'), 'the index is a copy');
        assert.equal(calls[0].args[2], '--write');
        const written = await parse(specQuestionRegisterImpl(deps({ runChecks: runner }), { file: 'reg/doc.tomspecs.yaml', index: 'reg/index.md', write: true }));
        assert.equal(written.files[0].written, true);
        assert.equal(read('reg/index.md'), '# Questions\n\nopen 0\n');
    });

    test('SCT-5: no binary for the platform', async () => {
        const missing: SpecChecksDeps['runChecks'] = async () => { throw new DartBinaryMissing('tomspecs', '/ext/bin/x/tomspecs', 'x'); };
        const r = await parse(specFeatureRegisterImpl(deps({ runChecks: missing }), { file: 'reg/doc.tomspecs.yaml' }));
        assert.deepEqual([r.ok, r.outcome, r.expected], [false, 'binaryMissing', '/ext/bin/x/tomspecs']);
        assert.match(r.error, /tomspecs \(TomSpecs process checks, CodeSpecs validation and mapping\) is not available on x/);
        assert.match(r.help, /tomAi\.showDartBinariesHelp/);
        assert.ok(r.page);
    });

    test('SCT-6: Tom UAM gives what the binary gives', async (t) => {
        const why = cannotRun(path.join(UAM, 'checks'));
        if (why) { t.skip(why); return; }
        const B = `${UAM_REL}/documents`;
        const P2 = `${UAM_REL}/phase2_solution_blueprint`;
        // Recorded, so the test compares with the run the tool read instead of starting the binary a second time on
        // the 21 MB Blueprint.
        const { ran, runChecks: recording } = recordingRunner();
        /** The binary run the tool made for `check`, checked to name every file a direct call names. */
        const runOf = (check: SpecCheck, files: string[]): { stdout: string; exitCode: number } => {
            const r = ran.find((x) => x.check === check);
            assert.ok(r, `${check}: the tool ran the binary`);
            for (const f of files) { assert.ok(r.args.includes(f), `${check}: the binary was given ${f} (${r.args.join(' ')})`); }
            return r;
        };
        const live = deps({ wsRoot: WORKSPACE, runChecks: recording });
        const cases: Array<[string, Promise<string>, string[]]> = [
            ['required-fields', specRequiredFieldsImpl(live, { file: `${B}/tom_uam.sbp.tomspecs.yaml` }), [`${B}/tom_uam.sbp.tomspecs.yaml`]],
            ['feature-register', specFeatureRegisterImpl(live, { file: `${B}/tom_uam.sbp.tomspecs.yaml` }), [`${B}/tom_uam.sbp.tomspecs.yaml`]],
            ['blueprint-coverage', specBlueprintCoverageImpl(live, { file: `${B}/tom_uam.sbp.tomspecs.yaml` }), [`${B}/tom_uam.sbp.tomspecs.yaml`]],
            ['authorization', specAuthorizationCheckImpl(live, { file: `${B}/tom_uam.sbp.tomspecs.yaml` }), [`${B}/tom_uam.sbp.tomspecs.yaml`]],
            ['question-register', specQuestionRegisterImpl(live, { file: `${B}/tom_uam.sbp.tomspecs.yaml`, index: `${P2}/clarifications.sbp.md` }), [`${B}/tom_uam.sbp.tomspecs.yaml`, `${P2}/clarifications.sbp.md`]],
            ['project-idea-coverage', specProjectIdeaCoverageImpl(live, { projectIdea: `${UAM_REL}/phase1_project_idea/project_idea.tom_uam.md`, file: `${B}/tom_uam.sbp.tomspecs.yaml` }),
                [`${UAM_REL}/phase1_project_idea/project_idea.tom_uam.md`, `${B}/tom_uam.sbp.tomspecs.yaml`]],
        ];
        for (const [check, call, args] of cases) {
            const tool = JSON.parse(await call);
            const { stdout, exitCode } = runOf(check as SpecCheck, args.map((a) => path.join(WORKSPACE, a)));
            assert.equal(tool.exitCode, exitCode, check);
            const findingLines = stdout.split('\n').filter((l) => /^(MISSING|TYPE|FEATURES|COVERAGE|REGISTER|UNKNOWN|uncovered)\s/.test(l)).length;
            if (check !== 'authorization') { assert.equal(tool.findingCount, findingLines, check); }
            if (check === 'authorization') { assert.equal(tool.findingCount, Object.values(tool.summary.checks as Record<string, number>).reduce((a, b) => a + b, 0)); }
        }
        // Coverage: the table is the binary's report, line for line.
        const sample = path.join(AI_BUILD, 'tom_som_conformance', 'samples', 'exercise_full_model.tomspecs.yaml');
        if (fs.existsSync(sample)) {
            const cov = JSON.parse(await specCoverageImpl(live, { sample: path.relative(WORKSPACE, sample), file: `${B}/tom_uam.sbp.tomspecs.yaml` }));
            const out = runOf('coverage', [sample, path.join(WORKSPACE, B, 'tom_uam.sbp.tomspecs.yaml')]).stdout;
            assert.deepEqual(cov.summary.table, out.split(/\r?\n/).filter((l) => l.trim() !== ''));
        }
    });

    test('SCT-8: FREM from git, the checks and the arguments', async () => {
        fs.mkdirSync(path.join(ws, 'frem'), { recursive: true });
        const yaml = 'frem/doc.tomspecs.yaml';
        const md = 'frem/doc.tomspecs.md';
        fs.writeFileSync(path.join(ws, yaml), 'document:\n');
        fs.writeFileSync(path.join(ws, md), '# Doc\n');
        const calls: string[][] = [];
        const runner: SpecChecksDeps['runChecks'] = async (check, args) => {
            assert.equal(check, 'fill-frem');
            calls.push(args);
            if (args.includes('--dry-run')) {
                return { exitCode: 0, stdout: 'FREM      FRE-REQU-A  1.0 2026-05-18 Team (RVENT-REVS-FIRST, c34a84cb)\nfill-frem 1 version(s), 1 requirement(s), 1 to change (re-encoded) — 0 finding(s)\ndry run   nothing written\n', stderr: '' };
            }
            fs.appendFileSync(args[0], '# filled\n');
            const rendition = args[args.indexOf('--rendition') + 1];
            if (args.includes('--rendition')) { fs.appendFileSync(rendition, 'filled\n'); }
            return { exitCode: 0, stdout: `FREM      FRE-REQU-A  1.0 2026-05-18 Team (RVENT-REVS-FIRST, c34a84cb)\nfill-frem 1 version(s), 1 requirement(s), 1 to change (re-encoded) — 0 finding(s)\nwritten   ${args[0]}\n${args.includes('--rendition') ? `rendition ${rendition}\n` : ''}`, stderr: '' };
        };
        const d = deps({ runChecks: runner });
        const dry = await parse(specFillFremImpl(d, { file: yaml, dryRun: true }));
        assert.deepEqual(calls.pop(), [path.join(ws, yaml), '--dry-run'], 'the document where it is: its git history');
        assert.deepEqual([dry.ok, dry.outcome, dry.summary.dryRun, dry.summary.fills[0].id, dry.files], [true, 'clean', true, 'FRE-REQU-A', []]);
        assert.equal(read(yaml), 'document:\n');
        // Refused before the run: dirty in an editor (the document or its rendition), past expectedRevision.
        dirty.add(path.join(ws, yaml));
        assert.equal((await parse(specFillFremImpl(d, { file: yaml }))).code, 'dirtyInEditor');
        dirty.clear();
        dirty.add(path.join(ws, md));
        assert.equal((await parse(specFillFremImpl(d, { file: yaml }))).code, 'dirtyInEditor', 'the rendition written with it');
        dirty.clear();
        assert.equal((await parse(specFillFremImpl(d, { file: yaml, expectedRevision: 'f'.repeat(64) }))).code, 'revisionConflict');
        assert.equal(calls.length, 0, 'a refused call runs nothing');
        assert.equal((await parse(specFillFremImpl(d, { file: 'frem/none.tomspecs.yaml' }))).code, 'notFound');
        // The run: the rendition beside it by default, both named in `files`, the paths workspace-relative.
        const revision = d.store.readText(path.join(ws, yaml)).revision;
        const done = await parse(specFillFremImpl(d, { file: yaml, expectedRevision: revision }));
        assert.deepEqual(calls.pop(), [path.join(ws, yaml), '--rendition', path.join(ws, md)]);
        assert.equal(done.ok, true, JSON.stringify(done));
        assert.deepEqual(done.files.map((f: Json) => [f.file, f.written]), [[yaml, true], [md, true]]);
        assert.notEqual(done.files[0].revision, revision);
        assert.ok(!JSON.stringify(done).includes(ws), 'no absolute path in the answer');
        // A given rendition; none beside it and none given: the document alone.
        fs.writeFileSync(path.join(ws, 'frem/other.md'), '# Other\n');
        await parse(specFillFremImpl(d, { file: yaml, rendition: 'frem/other.md' }));
        assert.deepEqual(calls.pop(), [path.join(ws, yaml), '--rendition', path.join(ws, 'frem/other.md')]);
        fs.rmSync(path.join(ws, md));
        const alone = await parse(specFillFremImpl(d, { file: yaml }));
        assert.deepEqual(calls.pop(), [path.join(ws, yaml)]);
        assert.deepEqual(alone.files.map((f: Json) => f.file), [yaml]);
    });

    test('SCT-9: FREM from git with the real binary', async (t) => {
        const why = cannotRun(MERIDIAN);
        if (why) { t.skip(why); return; }
        const repo = path.join(ws, 'fremgit');
        fs.mkdirSync(repo, { recursive: true });
        const anchor = '        the 2025 "Order Platform Vision" one-pager.\n';
        const source = fs.readFileSync(MERIDIAN, 'utf8');
        assert.ok(source.includes(anchor));
        fs.writeFileSync(path.join(repo, 'sbp.tomspecs.yaml'), source.replace(anchor, `${anchor}      RVENT-REVS-LST revisionHistory:
        RVENT-REVS-FIRST:
          content:
            version: |2-
              1.0
            date: |2-
              2026-05-18
            author: |2-
              Solution Architecture chapter
            summary: |2-
              First version.
`));
        try { execFileSync(BINARY, [':spec-render', path.join(repo, 'sbp.tomspecs.yaml'), path.join(repo, 'sbp.tomspecs.md')], { stdio: 'ignore' }); } catch { /* findings, not a failure */ }
        const git = (...args: string[]): void => { execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t', ...args], { cwd: repo, stdio: 'ignore' }); };
        git('init', '-q');
        git('add', '.');
        git('commit', '-qm', 'first');
        const yaml = 'fremgit/sbp.tomspecs.yaml';
        const before = [read(yaml), read('fremgit/sbp.tomspecs.md')];
        const dry = await withTiming('tomAi_specFillFrem:typical', () => parse(specFillFremImpl(deps(), { file: yaml, dryRun: true })));
        assert.deepEqual([dry.ok, dry.outcome, dry.findingCount], [true, 'clean', 0], JSON.stringify(dry));
        assert.equal(dry.summary.requirements, dry.summary.fills.length);
        assert.ok(dry.summary.fills.length > 0);
        assert.ok(dry.summary.fills.every((f: Json) => f.changes && f.version === '1.0' && f.revisionEntry === 'RVENT-REVS-FIRST'));
        assert.deepEqual([read(yaml), read('fremgit/sbp.tomspecs.md')], before, 'a dry run writes nothing');
        const done = await parse(specFillFremImpl(deps(), { file: yaml }));
        assert.equal(done.ok, true, JSON.stringify(done));
        assert.deepEqual(done.files.map((f: Json) => f.file), [yaml, 'fremgit/sbp.tomspecs.md']);
        assert.match(read(yaml), /FREM metadata:\n\s+version: \|2-\n\s+1\.0/);
        assert.notEqual(read('fremgit/sbp.tomspecs.md'), before[1]);
    });

    test('SCT-10: the status matrix, the arguments and the answer', async () => {
        const root = path.join(ws, 'stat');
        fs.mkdirSync(path.join(root, 'documents'), { recursive: true });
        fs.mkdirSync(path.join(root, 'quality'), { recursive: true });
        fs.writeFileSync(path.join(root, 'documents', 'p.sbp.tomspecs.yaml'), 'document:\n');
        const calls: Array<{ check: string; args: string[] }> = [];
        const matrix = [
            '# Specification status — stat', '', '## Phase 2', '', '0 of 1 document(s) accepted. No gate of this phase has run.', '',
            '| Document | Status | Draft | Review | Verify | Accepted | Notes |', '| --- | --- | --- | --- | --- | --- | --- |',
            '| SBP | REVIEW | ✅ | 🔄 | — | — | 3 mark(s) |', '',
            '| Document | Questions | Comments | Marks | Schema | Instance | Set | Last review round | Gate |', '| --- | --- | --- | --- | --- | --- | --- | --- | --- |',
            '| [SBP](../documents/p.sbp.tomspecs.yaml) | 1 | 2 | 3 | 0 | 0 | 4 | — | G2 — |', '',
            '## Summary', '', '```text', 'Phase 2: 0/1 accepted (REVIEW 1); gates: none run', '```', '',
        ].join('\n');
        const runner: SpecChecksDeps['runChecks'] = async (check, args) => { calls.push({ check, args }); return { exitCode: 0, stdout: matrix, stderr: '' }; };
        const r = await withTiming('tomAi_specStatus:typical', () => parse(specStatusImpl(deps({ runChecks: runner }), { specRoot: 'stat' })));
        assert.deepEqual(calls, [{ check: 'status', args: [root, '--dry-run'] }], 'a dry run: nothing written');
        assert.equal(r.ok, true, JSON.stringify(r));
        assert.deepEqual([r.specRoot, r.file], ['stat', 'stat/quality/status.md']);
        assert.deepEqual(r.summary, ['Phase 2: 0/1 accepted (REVIEW 1); gates: none run']);
        assert.deepEqual(r.phases[0].documents[0], {
            id: 'SBP', status: 'REVIEW', draft: '✅', review: '🔄', verify: '—', accepted: '—', notes: '3 mark(s)',
            questions: '1', comments: '2', marks: '3', schemaFindings: '0', instanceFindings: '0', setFindings: '4', lastRound: '—', gate: 'G2 —',
        });
        assert.equal(r.phases[0].sentence, '0 of 1 document(s) accepted. No gate of this phase has run.');
        fs.mkdirSync(path.join(ws, 'nospec', 'documents'), { recursive: true });
        assert.equal((await parse(specStatusImpl(deps({ runChecks: runner }), { specRoot: 'nospec' }))).code, 'noSpecRoot');
        assert.equal((await parse(specStatusImpl(deps({ runChecks: runner }), { specRoot: 'gone' }))).code, 'notFound');
        const failing: SpecChecksDeps['runChecks'] = async () => ({ exitCode: 2, stdout: '', stderr: 'spec-status: no such folder' });
        const f = await parse(specStatusImpl(deps({ runChecks: failing }), { specRoot: 'stat' }));
        assert.deepEqual([f.ok, f.outcome, f.error], [false, 'usageError', 'spec-status: no such folder']);
        assert.equal(calls.length, 1, 'refused inputs run nothing');
    });

    test('SCT-11: the status matrix with the real binary', async (t) => {
        const why = cannotRun(MERIDIAN);
        if (why) { t.skip(why); return; }
        const root = path.join(ws, 'merstat');
        fs.mkdirSync(path.join(root, 'documents'), { recursive: true });
        fs.mkdirSync(path.join(root, 'phase2_solution_blueprint'), { recursive: true });
        fs.copyFileSync(MERIDIAN, path.join(root, 'documents', 'mom.sbp.tomspecs.yaml'));
        // Not the timing of record (SCT-10 is): the real binary validates the document set, which takes seconds.
        const r = await parse(specStatusImpl(deps(), { specRoot: 'merstat' }));
        assert.equal(r.ok, true, JSON.stringify(r));
        assert.ok(r.summary.length > 0, 'a summary line per phase');
        const docs = r.phases.flatMap((p: Json) => p.documents);
        assert.equal(docs.length, 1);
        assert.match(docs[0].status, /^(DRAFT|REVIEW|VERIFY|ACCEPTED)$/);
        assert.equal(fs.existsSync(path.join(root, 'quality', 'status.md')), false, 'the tool writes nothing');
    });

    test('SCT-12: the authorization check over a document set', async (t) => {
        // A runner standing in: what the tool passes, and how it answers a refusal over nothing.
        const calls: Array<{ args: string[]; specRoot?: string }> = [];
        let reply = { exitCode: 0, stdout: 'LISTS operations from IFM\n## J screen access: 0 finding(s)\n', stderr: '' };
        const stand = deps({ runChecks: async (_check, args, options) => { calls.push({ args, specRoot: options.specRoot }); return reply; } });
        const a = await parse(specAuthorizationCheckImpl(stand, { file: 'a.tomspecs.yaml', files: ['b.tomspecs.yaml', 'c.tomspecs.yaml'] }));
        assert.deepEqual(calls.pop(), { args: ['a', 'b', 'c'].map((n) => path.join(ws, `${n}.tomspecs.yaml`)), specRoot: undefined });
        assert.deepEqual([a.ok, a.outcome, a.summary.sources, a.summary.checks], [true, 'clean', { operations: 'IFM' }, { 'J screen access': 0 }]); // eslint-disable-line @typescript-eslint/naming-convention -- the check's own section name
        await parse(specAuthorizationCheckImpl(stand, { specRoot: 'spec' }));
        assert.deepEqual(calls.pop(), { args: [], specRoot: path.join(ws, 'spec') }, 'specRoot alone: --spec-root, no document');
        const none = await parse(specAuthorizationCheckImpl(stand, {}));
        assert.deepEqual([none.ok, none.code, calls.length], [false, 'usageError', 0], 'neither: refused before a run');
        reply = { exitCode: 2, stdout: '', stderr: 'nothingToCheck: spec/documents holds no *.tomspecs.yaml\n' };
        const empty = await parse(specAuthorizationCheckImpl(stand, { specRoot: 'spec' }));
        assert.deepEqual([empty.ok, empty.code, empty.outcome, empty.error], [false, 'nothingToCheck', 'refused', 'nothingToCheck: spec/documents holds no *.tomspecs.yaml']);

        // The real binary on Tom UAM 1.0.0.
        const why = cannotRun(path.join(UAM, 'checks', 'authorization_cross_check.yaml'), path.join(UAM, 'documents', 'tom_uam.ifm.tomspecs.yaml'));
        if (why) { t.skip(why); return; }
        const live = deps({ wsRoot: WORKSPACE });
        const SOURCES = { operations: 'IFM', screens: 'XDS', 'use cases': 'ISC', roles: 'SAS', entitlements: 'SAS', 'role matrix': 'SAS' }; // eslint-disable-line @typescript-eslint/naming-convention -- the check's list names
        const phase3 = await parse(specAuthorizationCheckImpl(live, { files: ['ifm', 'xds', 'isc', 'sas'].map((d) => `${UAM_REL}/documents/tom_uam.${d}.tomspecs.yaml`) }));
        assert.equal(phase3.ok, true, JSON.stringify(phase3).slice(0, 400));
        assert.deepEqual(phase3.summary.sources, SOURCES, 'each list from the document that holds it');
        assert.ok('J screen access' in phase3.summary.checks, 'check J counted');
        const whole = await parse(specAuthorizationCheckImpl(live, { specRoot: UAM_REL }));
        assert.equal(whole.ok, true, JSON.stringify(whole).slice(0, 400));
        assert.deepEqual(whole.summary.sources, SOURCES, 'the release folder alone: its documents/');
        assert.ok('J screen access' in whole.summary.checks);
        const listless = await parse(specAuthorizationCheckImpl(live, { file: `${UAM_REL}/documents/tom_uam.qap.tomspecs.yaml` }));
        assert.deepEqual([listless.ok, listless.code], [false, 'nothingToCheck'], 'a document holding none of the lists');
        const emptyRoot = path.join(ws, 'authz-empty');
        fs.mkdirSync(path.join(emptyRoot, 'documents'), { recursive: true });
        fs.mkdirSync(path.join(emptyRoot, 'checks'), { recursive: true });
        fs.copyFileSync(path.join(UAM, 'checks', 'authorization_cross_check.yaml'), path.join(emptyRoot, 'checks', 'authorization_cross_check.yaml'));
        const emptyRun = await parse(specAuthorizationCheckImpl(deps(), { specRoot: 'authz-empty' }));
        assert.deepEqual([emptyRun.ok, emptyRun.code, emptyRun.outcome], [false, 'nothingToCheck', 'refused'], 'an empty spec root');
    });

    test('SCT-7: registration and documentation', () => {
        const names = SPEC_CHECKS_TOOLS.map((t) => t.name);
        assert.deepEqual(names, ['tomAi_specImportAnswers', 'tomAi_specRequiredFields', 'tomAi_specQuestionRegister', 'tomAi_specFeatureRegister',
            'tomAi_specBlueprintCoverage', 'tomAi_specProjectIdeaCoverage', 'tomAi_specAuthorizationCheck', 'tomAi_specCoverage', 'tomAi_specFillFrem', 'tomAi_specStatus']);
        assert.deepEqual(SPEC_CHECKS_TOOLS.filter((t) => !t.readOnly).map((t) => t.name), ['tomAi_specImportAnswers', 'tomAi_specQuestionRegister', 'tomAi_specFillFrem']);
        assert.ok(SPEC_CHECKS_TOOLS.filter((t) => !t.readOnly).every((t) => t.requiresApproval));
        const executors = fs.readFileSync(path.join(EXT, 'src', 'tools', 'tool-executors.ts'), 'utf8');
        assert.match(executors, /\.\.\.SPEC_CHECKS_TOOLS,/);
        const doc = fs.readFileSync(path.join(EXT, 'doc', 'llm_tools.md'), 'utf8');
        for (const name of names) { assert.ok(doc.includes(`\`${name}\``), `${name} in doc/llm_tools.md`); }
    });
});
