/**
 * tomAi_specImpactWalk (src/tools/spec-impact-tools.ts): the impact walk of the tom_specs change mode, in-process on
 * tom_som_typescript_runtime, over the Meridian sample (an SBP) and a minimal CLA document.
 *
 *   IW-1  `files`: every root of the model in model order, the given ones present, every other absent and walked over
 *         an empty document; the rows are the runtime's walk; `documents` maps each root type to its file
 *   IW-2  `specRoot`: the documents directly in `documents/` (the step folders and other files left alone), else in the
 *         older layout's phase folders; its files give the level (Project Idea, extracts, gate record, IR, gates)
 *   IW-3  `tests` and `code`: each folder reported present or absent, Phases 5 and 6 from the present ones; omitted:
 *         `null` (not given)
 *   IW-4  the filters: `roots` (type or section id; roots and rows narrowed, the level still every root; an unknown one
 *         refused), `filled` (true and false partition the rows), `routing`, `path` (at or below)
 *   IW-5  paging: `limit` (default 200) and `offset`; the pages joined are the whole list; `nextOffset` null at the end
 *   IW-6  `out`: the selected roots' whole table and § Level as specImpactWalkMarkdown renders it, whatever the filters
 *         and the page; folders created; an existing file rewritten; a file dirty in an editor refused
 *   IW-7  refusals: neither `specRoot` nor `files`, two documents of one root, an unknown routing, a missing folder
 *   IW-8  registration and documentation
 *   IW-9  the same rows and level as the bundled `tomspecs :spec-impact-walk --json` on the same documents
 */

import test, { after, before, describe } from 'node:test';
import assert from 'node:assert/strict';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';

import { installVscodeStub } from './_vscode-stub.js';
installVscodeStub({});

import { withTiming } from './_timing.js';
import { specImpactLevel, specImpactWalk, specImpactWalkMarkdown } from 'tom_som_typescript_runtime';
import type { SpecDocument } from 'tom_som_typescript_runtime';
import { SomModelService } from '../../services/som-model-service.js';
import { SomDocumentStore, nodeSomDocumentIo } from '../../services/som-document-store.js';
import { binaryFileName, runDartBinary, setDartBinariesExtensionRoot } from '../../services/dartBinariesStatus.js';
import { getCurrentPlatform } from '../../utils/executableResolver.js';
import { AVAILABLE_LLM_TOOLS } from '../../utils/constants.js';
import { CATEGORY_MAP } from '../../utils/toolCategories.js';
import type { SpecToolDeps } from '../spec-tool-common.js';
import { IMPACT_WALK_DEFAULT_LIMIT, SPEC_IMPACT_WALK_TOOL, specImpactWalkImpl, type SpecImpactWalkInput } from '../spec-impact-tools.js';
import { ALL_SHARED_TOOLS, READ_ONLY_TOOLS } from '../tool-executors.js';

const EXT = path.join(__dirname, '..', '..', '..');
setDartBinariesExtensionRoot(EXT);
const AI_BUILD = path.resolve(EXT, '..', '..', 'ai_build');
const MERIDIAN_YAML = fs.readFileSync(path.join(AI_BUILD, 'tom_som_dart_v0', 'documents', 'meridian_order_management.tomspecs.yaml'), 'utf8');
const CLA_YAML = 'version: 2\nmodelVersion: "1.13"\ndocument:\n  CLA D01CurrentLandscapeAssessment:\n    content: |2-\n      The landscape as it is.\n';
const BINARY = path.join(EXT, 'bin', getCurrentPlatform(), binaryFileName('tomspecs'));

const ws = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'spec-impact-')));
after(() => fs.rmSync(ws, { recursive: true, force: true }));
const put = (name: string, text: string): string => {
    fs.mkdirSync(path.dirname(path.join(ws, name)), { recursive: true });
    fs.writeFileSync(path.join(ws, name), text);
    return name;
};

const service = SomModelService.instance;
const dirty = new Set<string>();
const store = new SomDocumentStore(service, { ...nodeSomDocumentIo, isDirty: (f: string) => dirty.has(f) });
const deps: SpecToolDeps = { wsRoot: ws, store, service };
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Json = any;
const run = async (input: SpecImpactWalkInput): Promise<Json> => JSON.parse(await specImpactWalkImpl(deps, input));

/** The runtime's own walk of the given documents (keyed by root type), for comparison. */
function runtimeWalk(files: Record<string, string>) {
    const docs = new Map<string, SpecDocument>();
    for (const [type, file] of Object.entries(files)) { docs.set(type, store.load(path.join(ws, file)).document); }
    return specImpactWalk(service.model, docs);
}

describe('tomAi_specImpactWalk', () => {
    before(() => {
        put('spec/documents/meridian.sbp.tomspecs.yaml', MERIDIAN_YAML);
        put('spec/documents/meridian.cla.tomspecs.yaml', CLA_YAML);
        put('spec/documents/meridian.sbp.tomspecs.md', '# rendition, not walked\n');
        put('spec/documents/01_Initial Version/meridian.sbp.tomspecs.yaml', MERIDIAN_YAML);
        put('spec/phase1_project_idea/project_idea.meridian.md', '# Idea\n');
        put('spec/generated-doc/codespecs_extracts/CE-EN.extract.yaml', 'entries: []\n');
        put('spec/generated-doc/codespecs_extracts/CE-DB.extract.yaml', 'entries: []\n');
        put('spec/generated-doc/codespecs_extracts/gate.verdicts.yaml', 'verdicts: {}\n');
        put('spec/irspecs/CE-EN_entities.ir.yaml', 'ir: {}\n');
        put('spec/gates/G2.checklist.yaml', 'items: []\n');
        put('spec/.hidden/ignored.ir.yaml', 'x\n');
        put('old/phase2_solution_blueprint/meridian.sbp.tomspecs.yaml', MERIDIAN_YAML);
        put('old/phase2_solution_blueprint/02_Deepening/meridian.sbp.tomspecs.yaml', MERIDIAN_YAML);
        put('old/phase3_detailed_specifications/meridian.cla.tomspecs.yaml', CLA_YAML);
        fs.mkdirSync(path.join(ws, 'app', 'test'), { recursive: true });
    });

    test('IW-1: every root, the given ones present, the rows the runtime\'s', async () => {
        const r = await withTiming('tomAi_specImpactWalk:typical', () => run({ files: ['spec/documents/meridian.sbp.tomspecs.yaml'], roots: ['SBP'], limit: 5 }));
        assert.equal(r.ok, true, JSON.stringify(r));
        const all = await run({ files: ['spec/documents/meridian.sbp.tomspecs.yaml'] });
        const model = service.model;
        assert.deepEqual(all.documents, { D00SolutionBlueprint: 'spec/documents/meridian.sbp.tomspecs.yaml' });
        assert.deepEqual(all.roots.map((x: Json) => x.type), model.roots.map((x) => x.type), 'every root, in model order');
        assert.deepEqual(all.roots.filter((x: Json) => x.present).map((x: Json) => x.sectionId), ['SBP']);
        const walk = runtimeWalk({ D00SolutionBlueprint: 'spec/documents/meridian.sbp.tomspecs.yaml' });
        assert.deepEqual(all.roots.map((x: Json) => x.rows), walk.map((w) => w.rows.length));
        assert.deepEqual(all.roots.map((x: Json) => x.filled), walk.map((w) => w.rows.filter((row) => row.filled).length));
        const absent = all.roots.find((x: Json) => !x.present);
        assert.ok(absent.rows > 0 && absent.filled === 0, 'an absent root is walked over an empty document');
        assert.equal(all.total, walk.reduce((n, w) => n + w.rows.length, 0));
        assert.deepEqual(all.rows[0], walk[0].rows[0].toJson(), 'a row as the runtime writes it');
        assert.deepEqual(r.rows, walk[0].rows.slice(0, 5).map((row) => row.toJson()));
        assert.deepEqual(all.level.documents.filter((d: Json) => d.present).map((d: Json) => d.sectionId), ['SBP']);
        assert.deepEqual(all.level.phasesReached, [2], 'no spec root: only the documents count');
        assert.equal(all.level.tests, null);
        assert.equal(all.level.code, null);
        assert.equal(all.out, undefined);
    });

    test('IW-2: specRoot finds the documents and gives the level', async () => {
        const r = await run({ specRoot: 'spec' });
        assert.equal(r.ok, true, JSON.stringify(r));
        assert.deepEqual(r.documents, {
            D01CurrentLandscapeAssessment: 'spec/documents/meridian.cla.tomspecs.yaml',
            D00SolutionBlueprint: 'spec/documents/meridian.sbp.tomspecs.yaml',
        }, 'directly in documents/: no step folder copy, no rendition');
        assert.deepEqual(r.roots.filter((x: Json) => x.present).map((x: Json) => x.sectionId).sort(), ['CLA', 'SBP']);
        const level = r.level;
        assert.equal(level.projectIdea, true);
        assert.equal(level.extracts, 2);
        assert.equal(level.gateRecord, true);
        assert.equal(level.ir, 1, 'dot folders are not listed');
        assert.deepEqual(level.gates, ['gates/G2.checklist.yaml']);
        assert.deepEqual(level.phasesReached, [1, 2, 3, 4]);
        assert.deepEqual(level.phasesLeftOut, [5, 6]);

        const old = await run({ specRoot: 'old' });
        assert.deepEqual(old.documents, {
            D00SolutionBlueprint: 'old/phase2_solution_blueprint/meridian.sbp.tomspecs.yaml',
            D01CurrentLandscapeAssessment: 'old/phase3_detailed_specifications/meridian.cla.tomspecs.yaml',
        }, 'the older layout: directly in the phase folders');

        const none = await run({ specRoot: 'app' });
        assert.equal(none.ok, true, 'a spec root without documents: every root absent');
        assert.deepEqual(none.documents, {});
        assert.ok(none.roots.every((x: Json) => !x.present));
        assert.deepEqual(none.level.phasesReached, []);
    });

    test('IW-3: tests and code folders', async () => {
        const r = await run({ specRoot: 'spec', tests: ['app/test', 'app/missing'], code: 'app/lib', limit: 1 });
        assert.deepEqual(r.level.tests, [{ path: 'app/test', present: true }, { path: 'app/missing', present: false }]);
        assert.deepEqual(r.level.code, [{ path: 'app/lib', present: false }]);
        assert.deepEqual(r.level.phasesReached, [1, 2, 3, 4, 5]);
        assert.deepEqual(r.level.phasesLeftOut, [6]);
    });

    test('IW-4: the filters', async () => {
        const all = await run({ specRoot: 'spec', limit: 2000 });
        const sbp = await run({ specRoot: 'spec', roots: ['D00SolutionBlueprint'], limit: 2000 });
        assert.deepEqual(sbp.roots.map((x: Json) => x.sectionId), ['SBP']);
        assert.equal(sbp.total, sbp.roots[0].rows);
        assert.ok(sbp.rows.every((row: Json) => row.path === 'SBP' || row.path.startsWith('SBP/')));
        assert.deepEqual(sbp.level, all.level, 'the level still covers every root');
        const two = await run({ specRoot: 'spec', roots: ['CLA', 'SBP'] });
        assert.deepEqual(two.roots.map((x: Json) => x.sectionId).sort(), ['CLA', 'SBP'], 'section ids, in model order');

        const unknown = await run({ specRoot: 'spec', roots: ['SBP', 'NOPE'] });
        assert.equal(unknown.ok, false);
        assert.equal(unknown.code, 'unknownRoot');
        assert.match(unknown.error, /NOPE/);
        assert.ok(unknown.roots.includes('SBP (D00SolutionBlueprint)'), 'the roots named');

        const filled = await run({ specRoot: 'spec', roots: ['SBP'], filled: true, limit: 1 });
        const empty = await run({ specRoot: 'spec', roots: ['SBP'], filled: false, limit: 1 });
        assert.equal(filled.total, sbp.roots[0].filled);
        assert.equal(filled.total + empty.total, sbp.total);
        assert.ok(filled.total > 0 && empty.total > 0);

        const process = await run({ specRoot: 'spec', routing: 'feedsProcess', limit: 2000 });
        assert.ok(process.total > 0);
        assert.ok(process.rows.every((row: Json) => row.routing === 'feedsProcess'));
        const roots = await run({ specRoot: 'spec', routing: 'documentRoot' });
        assert.deepEqual(roots.rows.map((row: Json) => row.kind), roots.rows.map(() => 'root'));

        const under = sbp.rows.find((row: Json) => row.depth === 1 && row.kind !== 'list').path as string;
        const sub = await run({ specRoot: 'spec', path: `${under}/`, limit: 2000 });
        assert.ok(sub.total > 1);
        assert.ok(sub.rows.every((row: Json) => row.path === under || row.path.startsWith(`${under}/`)));
        assert.equal(sub.rows[0].path, under, 'the node itself and below');
    });

    test('IW-5: paging', async () => {
        const first = await run({ specRoot: 'spec' });
        assert.equal(first.rows.length, IMPACT_WALK_DEFAULT_LIMIT);
        assert.equal(first.nextOffset, IMPACT_WALK_DEFAULT_LIMIT);
        const rows: Json[] = [];
        let offset: number | null = 0;
        while (offset !== null) {
            const page: Json = await run({ specRoot: 'spec', roots: ['CLA'], limit: 50, offset });
            rows.push(...page.rows);
            offset = page.nextOffset;
        }
        const whole = await run({ specRoot: 'spec', roots: ['CLA'], limit: 2000 });
        assert.equal(whole.nextOffset, null);
        assert.deepEqual(rows, whole.rows, 'the pages joined');
        const past = await run({ specRoot: 'spec', offset: first.total + 5 });
        assert.deepEqual(past.rows, []);
        assert.equal(past.nextOffset, null);
    });

    test('IW-6: out writes the whole table of the selected roots and the level', async () => {
        const r = await run({ specRoot: 'spec', roots: ['SBP'], filled: true, limit: 3, out: 'round/walk/impact_walk.md' });
        assert.equal(r.ok, true, JSON.stringify(r));
        assert.equal(r.out, 'round/walk/impact_walk.md');
        const files = { D00SolutionBlueprint: 'spec/documents/meridian.sbp.tomspecs.yaml', D01CurrentLandscapeAssessment: 'spec/documents/meridian.cla.tomspecs.yaml' };
        const walk = runtimeWalk(files);
        const listing = ['phase1_project_idea/project_idea.meridian.md', 'generated-doc/codespecs_extracts/CE-EN.extract.yaml',
            'generated-doc/codespecs_extracts/CE-DB.extract.yaml', 'generated-doc/codespecs_extracts/gate.verdicts.yaml',
            'irspecs/CE-EN_entities.ir.yaml', 'gates/G2.checklist.yaml'];
        const level = specImpactLevel(service.model, walk, listing, null, null);
        const text = fs.readFileSync(path.join(ws, 'round/walk/impact_walk.md'), 'utf8');
        assert.equal(text, specImpactWalkMarkdown(walk.filter((w) => w.sectionId === 'SBP'), level), 'every SBP row, not the page');
        assert.match(text, /## Level/);
        assert.doesNotMatch(text, /## CLA/);

        const again = await run({ specRoot: 'spec', out: 'round/walk/impact_walk.md' });
        assert.equal(again.ok, true);
        assert.match(fs.readFileSync(path.join(ws, 'round/walk/impact_walk.md'), 'utf8'), /## CLA — D01CurrentLandscapeAssessment\n/, 'rewritten');
        const outAbs = path.join(ws, 'round/walk/impact_walk.md');
        dirty.add(outAbs);
        try {
            const refused = await run({ specRoot: 'spec', out: 'round/walk/impact_walk.md' });
            assert.equal(refused.code, 'dirtyInEditor');
        } finally { dirty.delete(outAbs); }
    });

    test('IW-7: refusals', async () => {
        assert.equal((await run({})).code, 'usageError');
        const two = await run({ files: ['spec/documents/meridian.sbp.tomspecs.yaml', 'old/phase2_solution_blueprint/meridian.sbp.tomspecs.yaml'] });
        assert.equal(two.ok, false);
        assert.equal(two.code, 'duplicateRoot');
        assert.match(two.error, /D00SolutionBlueprint/);
        assert.equal((await run({ specRoot: 'spec', routing: 'feedsEverything' })).code, 'usageError');
        assert.equal((await run({ specRoot: 'nowhere' })).code, 'usageError');
        assert.equal((await run({ files: ['spec/documents/none.tomspecs.yaml'] })).code, 'usageError');
        assert.equal((await run({ specRoot: '../outside' })).ok, false, 'outside the workspace');
    });

    test('IW-8: registration and documentation', () => {
        const tool = ALL_SHARED_TOOLS.find((t) => t.name === 'tomAi_specImpactWalk');
        assert.ok(tool, 'registered');
        assert.equal(tool, SPEC_IMPACT_WALK_TOOL);
        assert.equal(tool!.readOnly, true);
        assert.notEqual(tool!.requiresApproval, true);
        assert.ok(READ_ONLY_TOOLS.some((t) => t.name === 'tomAi_specImpactWalk'), 'on the read-only floor');
        assert.ok((AVAILABLE_LLM_TOOLS as readonly string[]).includes('tomAi_specImpactWalk'), 'selectable');
        assert.ok(CATEGORY_MAP['TomSpecs'].includes('tomAi_specImpactWalk'), 'in the TomSpecs picker category');
        const doc = fs.readFileSync(path.join(EXT, 'doc', 'llm_tools.md'), 'utf8');
        assert.match(doc, /\| `tomAi_specImpactWalk` \|/, 'a row in the tool table');
        assert.match(doc, /### `tomAi_specImpactWalk`/, 'a section of its own for tomAi_describeTool');
    });

    test('IW-9: the same walk and level as tomspecs :spec-impact-walk', { skip: !fs.existsSync(BINARY) ? `no tomspecs at ${BINARY}` : false }, async () => {
        const root = path.join(ws, 'spec');
        const docs = ['documents/meridian.cla.tomspecs.yaml', 'documents/meridian.sbp.tomspecs.yaml'];
        const cliOut = path.join(ws, 'cli.json');
        const cli = await runDartBinary('tomspecs',
            [':spec-impact-walk', '--spec-root', root, ...docs.flatMap((d) => ['--file', path.join(root, d)]), '--tests', path.join(ws, 'app/test'), '--json', '--out', cliOut],
            { timeoutMs: 120_000 });
        assert.equal(cli.exitCode, 0, cli.stderr);
        const expected = JSON.parse(fs.readFileSync(cliOut, 'utf8'));
        const r = await run({ specRoot: 'spec', tests: ['app/test'], limit: 2000 });
        assert.deepEqual(r.roots.map((x: Json) => [x.type, x.present, x.rows]),
            expected.walk.map((w: Json) => [w.type, w.present, w.rows.length]));
        const { tests: cliTests, ...cliLevel } = expected.level;
        const { tests, ...level } = r.level;
        assert.deepEqual(level, cliLevel);
        assert.deepEqual(tests.map((t: Json) => t.present), cliTests.map((t: Json) => t.present));
        const cliRows = expected.walk.flatMap((w: Json) => w.rows);
        assert.equal(r.total, cliRows.length);
        assert.deepEqual(r.rows, cliRows.slice(0, 2000), 'row by row');
    });
});
