/**
 * tomAi_specTextReferences (tools/spec-text-references-tools.ts): the identifiers a TomSpecs document set's texts name,
 * through the bundled `tomspecs :spec-text-references`. The fixture `fixtures/spec-text-references/` is a document whose
 * content names the business rule `BR-7` in a code span, with the spec root's `checks/text_references.yaml` naming
 * rules by the pattern `^BR-[0-9]+$`; no rule is declared.
 *
 *   STXR-1 the bundled binary: the report (values, identifiers, counts per warning) and the warning by code, document
 *          (the document of record, workspace-relative), path, field, id and message; the spec root found above the
 *          document (the folder holding `checks/`)
 *   STXR-2 `specRoot` passes through: another spec root (no patterns) reads no rule, so no warning
 *   STXR-3 a document dirty in an editor is read as its editor holds it (`readFromEditor`), with the spec root of the
 *          document of record
 *   STXR-4 the arguments and refusals: `--spec-root` and `--json` after the documents; no documents, both kinds, no YAML,
 *          a `specRoot` that is no folder; `limit` cuts the list, the counts stay; a binary without the command answers
 *          `binaryOutdated`
 *   STXR-5 the registration: read-only, selectable, catalogued, documented; the call table names :spec-text-references;
 *          the two validation codes for a dangling section id in a text are named by tomAi_specValidate,
 *          tomAi_specSyncReport and doc/llm_tools.md
 *   STXR-6 the typical call, timed (`tomAi_specTextReferences:typical`), with tomspecs' answer recorded
 */

import * as fs from 'fs';
import * as path from 'path';
import test, { after, describe } from 'node:test';
import assert from 'node:assert/strict';

import { installVscodeStub } from './_vscode-stub.js';
installVscodeStub({});

import { withTiming } from './_timing.js';
import { SomModelService } from '../../services/som-model-service.js';
import { SomDocumentStore, nodeSomDocumentIo } from '../../services/som-document-store.js';
import { binaryFileName, setDartBinariesExtensionRoot } from '../../services/dartBinariesStatus.js';
import { SPEC_COMMANDS } from '../../services/tomspecsCalls.js';
import { getCurrentPlatform } from '../../utils/executableResolver.js';
import { AVAILABLE_LLM_TOOLS } from '../../utils/constants.js';
import { CATEGORY_MAP } from '../../utils/toolCategories.js';
import { ALL_SHARED_TOOLS } from '../tool-executors.js';
import { PROSE_REFERENCE_CODES, SPEC_TEXT_REFERENCES_TOOL, specTextReferencesImpl, type SpecTextReferencesDeps } from '../spec-text-references-tools.js';

const EXT = path.join(__dirname, '..', '..', '..');
setDartBinariesExtensionRoot(EXT);
const FIXTURES = path.join(EXT, 'src', 'tools', '__tests__', 'fixtures', 'spec-text-references');
const REFS = path.join(FIXTURES, 'refs.sbp.tomspecs.yaml');
const OTHER_ROOT = path.join(EXT, 'src', 'tools', '__tests__', 'fixtures', 'spec-lint');
const BINARY = path.join(EXT, 'bin', getCurrentPlatform(), binaryFileName('tomspecs'));
const ws = fs.realpathSync(path.resolve(EXT, '..', '..', '..'));
const scratch = path.join(ws, 'ztmp');
/** A path as the tools answer it: workspace-relative, from the extension's own folder (a worktree `tom_ai/vscode@<name>/` too). */
const wsRel = (p: string): string => path.relative(ws, fs.realpathSync(p)).split(path.sep).join('/');
const REFS_REL = wsRel(REFS);
after(() => { for (const e of fs.existsSync(scratch) ? fs.readdirSync(scratch) : []) { if (e.startsWith('tom-spec-text-references-')) { fs.rmSync(path.join(scratch, e), { recursive: true, force: true }); } } });

const editorText = new Map<string, string>();
const deps = (over: Partial<SpecTextReferencesDeps> = {}): SpecTextReferencesDeps => ({
    wsRoot: ws,
    store: new SomDocumentStore(SomModelService.instance, {
        ...nodeSomDocumentIo,
        read: (p) => editorText.get(path.resolve(p)) ?? nodeSomDocumentIo.read(p),
        isDirty: (p) => editorText.has(path.resolve(p)),
    }),
    service: SomModelService.instance,
    ...over,
});
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Json = any;
const skip = fs.existsSync(BINARY) ? false : `no tomspecs at ${BINARY} (npm run codespecs:build)`;

const WARNING = {
    code: 'unknownIdentifier', document: REFS_REL, path: 'SBP/introductionAndScope/content', field: null, id: 'BR-7',
    message: '`BR-7` is written as rule (checks/text_references.yaml), but none of the business rules (BIRU: id, headline number, headline) declares it',
};

/** What `tomspecs :spec-text-references --json` answers for the fixture (STXR-1 checks the binary gives this). */
const recorded = (warnings = 1): Record<string, unknown> => ({
    format: 'spec-text-references', values: 1, identifiers: warnings,
    counts: { unknownSectionId: 0, unknownAttribute: 0, unknownEnumValue: 0, unknownIdentifier: warnings, unknownUseCase: 0, unknownExtension: 0, restShape: 0 },
    warnings: Array.from({ length: warnings }, () => ({ ...WARNING, document: 'refs.sbp.tomspecs.yaml' })),
});

describe('tomAi_specTextReferences (spchk2)', () => {
    test('STXR-1: the bundled :spec-text-references on the fixture', { skip }, async () => {
        const answer: Json = JSON.parse(await specTextReferencesImpl(deps(), { files: [REFS] }));
        assert.equal(answer.ok, true, JSON.stringify(answer));
        assert.deepEqual([answer.clean, answer.values, answer.identifiers, answer.warningCount], [false, 1, 1, 1]);
        assert.deepEqual(answer.counts, recorded().counts);
        assert.deepEqual(answer.warnings, [WARNING]);
        assert.equal(answer.specRoot, wsRel(FIXTURES), 'the folder holding checks/');
        assert.deepEqual([answer.documents, answer.readFromEditor, answer.truncated], [[REFS_REL], undefined, undefined]);
    });

    test('STXR-2: specRoot passes through', { skip }, async () => {
        const answer: Json = JSON.parse(await specTextReferencesImpl(deps(), { files: [REFS], specRoot: OTHER_ROOT }));
        assert.equal(answer.ok, true, JSON.stringify(answer));
        assert.deepEqual([answer.clean, answer.warningCount, answer.identifiers], [true, 0, 1], 'the code span is read, but no pattern there makes `BR-7` a rule');
    });

    test('STXR-3: a document dirty in an editor, as its editor holds it', { skip }, async () => {
        editorText.set(path.resolve(REFS), fs.readFileSync(REFS, 'utf8').replace('`BR-7`', '`BR-7` and `BR-8`'));
        try {
            const answer: Json = JSON.parse(await specTextReferencesImpl(deps(), { files: [REFS] }));
            assert.equal(answer.ok, true, JSON.stringify(answer));
            assert.deepEqual([answer.readFromEditor, answer.warningCount, answer.warnings.map((w: Json) => w.id)], [[REFS_REL], 2, ['BR-7', 'BR-8']], 'the editor\'s text, with the spec root of the document of record');
            assert.ok(answer.warnings.every((w: Json) => w.document === REFS_REL));
            assert.ok(!JSON.stringify(answer).includes('tom-spec-text-references-'), 'no scratch path in the answer');
        } finally { editorText.delete(path.resolve(REFS)); }
    });

    test('STXR-4: the arguments, refusals, limit and an outdated binary', async () => {
        let seen: string[] = [];
        const runner = (stdout: string, exitCode = 0, stderr = '') => ({ runTextReferences: async (args: string[]) => { seen = args; return { exitCode, stdout, stderr }; } });
        const call = async (input: Json, over: Partial<SpecTextReferencesDeps> = runner(JSON.stringify(recorded()))): Promise<Json> => JSON.parse(await specTextReferencesImpl(deps(over), input));
        await call({ files: [REFS], specRoot: OTHER_ROOT });
        assert.deepEqual(seen, [REFS, '--spec-root', OTHER_ROOT, '--json']);
        await call({ files: [REFS] });
        assert.deepEqual(seen, [REFS, '--spec-root', FIXTURES, '--json'], 'the spec root found above the document');
        assert.equal((await call({})).code, 'usageError');
        assert.equal((await call({ files: [REFS], release: 'app@1.0.0' })).code, 'usageError');
        assert.match((await call({ files: [REFS.replace('.yaml', '.md')] })).error, /no \*\.tomspecs\.yaml/);
        assert.equal((await call({ files: [REFS], specRoot: path.join(FIXTURES, 'no-such-root') })).code, 'usageError');
        const cut = await call({ files: [REFS], limit: 2 }, runner(JSON.stringify(recorded(3))));
        assert.deepEqual([cut.warningCount, cut.warnings.length, cut.truncated, cut.counts.unknownIdentifier], [3, 2, true, 3]);
        const outdated = await call({ files: [REFS] }, runner('', 2, 'Unknown command: :spec-text-references'));
        assert.deepEqual([outdated.ok, outdated.code], [false, 'binaryOutdated']);
    });

    test('STXR-5: the registration and the two codes', () => {
        assert.equal(SPEC_TEXT_REFERENCES_TOOL.readOnly, true);
        assert.ok(ALL_SHARED_TOOLS.some((t) => t.name === 'tomAi_specTextReferences'));
        assert.ok((AVAILABLE_LLM_TOOLS as readonly string[]).includes('tomAi_specTextReferences'));
        assert.ok(Object.values(CATEGORY_MAP).some((list) => list.includes('tomAi_specTextReferences')));
        assert.equal(SPEC_COMMANDS['text-references'], ':spec-text-references');
        const doc = fs.readFileSync(path.join(EXT, 'doc', 'llm_tools.md'), 'utf8');
        assert.match(doc, /\| `tomAi_specTextReferences` \|/);
        assert.match(doc, /### `tomAi_specTextReferences`/);
        const description = (name: string): string => ALL_SHARED_TOOLS.find((t) => t.name === name)!.description;
        assert.deepEqual(PROSE_REFERENCE_CODES, { instance: 'danglingProseReference', set: 'crossProseReferenceDangling' });
        assert.ok(description('tomAi_specValidate').includes(PROSE_REFERENCE_CODES.instance), 'the validation names the instance code');
        assert.ok(description('tomAi_specSyncReport').includes(PROSE_REFERENCE_CODES.set), 'the sync report names the set code');
        assert.ok(description('tomAi_specTextReferences').includes(PROSE_REFERENCE_CODES.instance) && description('tomAi_specTextReferences').includes(PROSE_REFERENCE_CODES.set));
        for (const code of Object.values(PROSE_REFERENCE_CODES)) { assert.ok(doc.includes(`\`${code}\``), `${code} in doc/llm_tools.md`); }
    });

    test('STXR-6: the typical call, timed, with tomspecs\' answer recorded', async () => {
        let calls = 0;
        const answer: Json = JSON.parse(await withTiming('tomAi_specTextReferences:typical', () => specTextReferencesImpl(deps({
            runTextReferences: async () => { calls++; return { exitCode: 0, stdout: JSON.stringify(recorded(), null, 2), stderr: '' }; },
        }), { files: [REFS] })));
        assert.equal(calls, 1);
        assert.equal(answer.ok, true, JSON.stringify(answer));
        assert.deepEqual(answer.warnings, [WARNING], 'the indented report the command prints is read');
    });
});
