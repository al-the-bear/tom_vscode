/**
 * tomAi_specLint (tools/spec-lint-tools.ts): a TomSpecs document's Markdown values against the shared lint rules,
 * through the bundled `tomspecs :spec-lint` (mdblint1). The fixtures `fixtures/spec-lint/` are a document whose
 * content holds an image without alt text and a clean one.
 *
 *   SLINT-1 the bundled binary: a finding by its document path, field, line, column and rule; a clean document; the
 *           shared configuration found above the documents
 *   SLINT-2 a document dirty in an editor is linted as its editor holds it (`readFromEditor`)
 *   SLINT-3 the refusals: no documents, both kinds, no YAML; the shared configuration looked up; markdownlint-cli2 missing
 *           (npx not on the PATH, or the command refused); `limit` cuts the list, the count stays
 *   SLINT-4 the registration: read-only, selectable, catalogued, documented; the call table names :spec-lint
 *   SLINT-5 a rendition the extension writes turns off MD024 only
 *   SLINT-6 the typical call, timed (`tomAi_specLint:typical`): the tool with tomspecs' answer recorded (`runLint`), so the
 *           entry measures the tool, not the start-up of the bundled binary and markdownlint-cli2, which stretches
 *           under the full suite's load; SLINT-1 runs the binary itself, not timed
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
import { findSharedLintConfig, SPEC_LINT_TOOL, specLintImpl, type SpecLintDeps } from '../spec-lint-tools.js';

const EXT = path.join(__dirname, '..', '..', '..');
setDartBinariesExtensionRoot(EXT);
const FIXTURES = path.join(EXT, 'src', 'tools', '__tests__', 'fixtures', 'spec-lint');
const LINT = path.join(FIXTURES, 'lint.sbp.tomspecs.yaml');
const CLEAN = path.join(FIXTURES, 'clean.sbp.tomspecs.yaml');
const BINARY = path.join(EXT, 'bin', getCurrentPlatform(), binaryFileName('tomspecs'));
const ws = fs.realpathSync(path.resolve(EXT, '..', '..', '..'));
const scratch = path.join(ws, 'ztmp');
after(() => { for (const e of fs.existsSync(scratch) ? fs.readdirSync(scratch) : []) { if (e.startsWith('tom-spec-lint-')) { fs.rmSync(path.join(scratch, e), { recursive: true, force: true }); } } });

const editorText = new Map<string, string>();
const deps = (over: Partial<SpecLintDeps> = {}): SpecLintDeps => ({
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

describe('tomAi_specLint (mdblint1)', () => {
    test('SLINT-1: the bundled :spec-lint, a finding and a clean document', { skip }, async () => {
        // Not timed: the bundled binary and markdownlint-cli2 start here; SLINT-6 is the timed typical call.
        const answer: Json = JSON.parse(await specLintImpl(deps(), { files: [LINT, CLEAN] }));
        assert.equal(answer.ok, true, JSON.stringify(answer));
        assert.deepEqual([answer.clean, answer.findingCount, answer.config], [false, 1, '.markdownlint-cli2.yaml']);
        const [lint, clean] = answer.documents;
        assert.equal(lint.file, 'tom_ai/vscode/tom_vscode_extension/src/tools/__tests__/fixtures/spec-lint/lint.sbp.tomspecs.yaml');
        assert.deepEqual([lint.values, lint.findingCount], [1, 1]);
        assert.deepEqual(lint.findings, [{ path: 'SBP/introductionAndScope/content', field: null, line: 3, column: 1, rule: 'MD045/no-alt-text', description: 'Images should have alternate text (alt text)' }]);
        assert.deepEqual([clean.values, clean.findingCount, clean.findings, clean.readFromEditor], [1, 0, [], undefined]);
        const only: Json = JSON.parse(await specLintImpl(deps(), { files: [CLEAN] }));
        assert.deepEqual([only.ok, only.clean, only.findingCount], [true, true, 0], 'a clean document');
    });

    test('SLINT-2: a document dirty in an editor, as its editor holds it', { skip }, async () => {
        editorText.set(path.resolve(CLEAN), fs.readFileSync(LINT, 'utf8'));
        try {
            const answer: Json = JSON.parse(await specLintImpl(deps(), { files: [CLEAN] }));
            assert.equal(answer.ok, true, JSON.stringify(answer));
            const [doc] = answer.documents;
            assert.deepEqual([doc.file.endsWith('clean.sbp.tomspecs.yaml'), doc.readFromEditor, doc.findingCount, doc.findings[0].rule], [true, true, 1, 'MD045/no-alt-text']);
            assert.ok(!JSON.stringify(answer).includes('tom-spec-lint-'), 'no scratch path in the answer');
        } finally { editorText.delete(path.resolve(CLEAN)); }
    });

    test('SLINT-3: the refusals, markdownlint missing and the limit', async () => {
        const code = async (input: Json, over: Partial<SpecLintDeps> = {}): Promise<Json> => JSON.parse(await specLintImpl(deps(over), input));
        assert.equal((await code({})).code, 'usageError');
        assert.equal((await code({ files: [LINT], release: 'app@1.0.0' })).code, 'usageError');
        assert.match((await code({ files: [LINT.replace('.yaml', '.md')] })).error, /no \*\.tomspecs\.yaml/);
        assert.equal(findSharedLintConfig(FIXTURES), path.join(ws, '.markdownlint-cli2.yaml'), 'the nearest above the documents');
        assert.equal(findSharedLintConfig(path.parse(ws).root), undefined, 'none above: refused as noLintConfig');
        const noNpx = await code({ files: [LINT] }, { env: async () => ({ PATH: '/nonexistent' }) }); // eslint-disable-line @typescript-eslint/naming-convention
        assert.deepEqual([noNpx.ok, noNpx.code], [false, 'markdownlintMissing']);
        assert.match(noNpx.error, /npx is not on the PATH/);
        let argsSeen: string[] = [];
        const refused = await code({ files: [LINT] }, {
            runLint: async (args) => { argsSeen = args; return { exitCode: 2, stdout: '{"refused":{"code":"markdownlintMissing","command":["npx","--yes","markdownlint-cli2"]}}', stderr: 'refused: markdownlint-cli2 does not run (npx --yes markdownlint-cli2): No such file or directory' }; },
            env: async () => ({ PATH: '' }), // eslint-disable-line @typescript-eslint/naming-convention
        });
        assert.deepEqual([refused.code, refused.command], ['markdownlintMissing', 'npx --yes markdownlint-cli2']);
        assert.deepEqual(argsSeen.slice(-3), ['--config', path.join(ws, '.markdownlint-cli2.yaml'), '--json']);
        const many = { documents: [{ file: LINT, values: 2, findings: [1, 2, 3].map((n) => ({ path: 'SBP/x', field: null, line: n, column: 1, rule: 'MD045/no-alt-text', description: 'd' })) }] };
        const cut = await code({ files: [LINT], limit: 2 }, { runLint: async () => ({ exitCode: 1, stdout: JSON.stringify(many), stderr: '' }), env: async () => ({}) });
        assert.deepEqual([cut.findingCount, cut.documents[0].findingCount, cut.documents[0].findings.length, cut.documents[0].truncated], [3, 3, 2, true]);
    });

    test('SLINT-4: the registration', () => {
        assert.equal(SPEC_LINT_TOOL.readOnly, true);
        assert.ok(ALL_SHARED_TOOLS.some((t) => t.name === 'tomAi_specLint'));
        assert.ok((AVAILABLE_LLM_TOOLS as readonly string[]).includes('tomAi_specLint'));
        assert.ok(Object.values(CATEGORY_MAP).some((list) => list.includes('tomAi_specLint')));
        assert.equal(SPEC_COMMANDS.lint, ':spec-lint');
        const doc = fs.readFileSync(path.join(EXT, 'doc', 'llm_tools.md'), 'utf8');
        assert.match(doc, /\| `tomAi_specLint` \|/);
        assert.match(doc, /### `tomAi_specLint`/);
    });

    test('SLINT-5: a rendition turns off MD024 only', () => {
        const store = deps().store;
        const loaded = store.load(LINT);
        const markdown = store.renderInSet(loaded.document, loaded.root, LINT);
        assert.match(markdown, /^<!-- markdownlint-disable MD024 -->$/m);
        assert.doesNotMatch(markdown, /markdownlint-disable MD024 MD033/);
    });
    test('SLINT-6: the typical call, timed, with tomspecs\' answer recorded', async () => {
        // What `tomspecs :spec-lint --json` answers for the two fixtures (SLINT-1 checks the binary gives exactly this).
        const recorded = { documents: [
            { file: LINT, values: 1, findings: [{ path: 'SBP/introductionAndScope/content', field: null, line: 3, column: 1, rule: 'MD045/no-alt-text', description: 'Images should have alternate text (alt text)' }] },
            { file: CLEAN, values: 1, findings: [] },
        ] };
        let calls = 0;
        const answer: Json = JSON.parse(await withTiming('tomAi_specLint:typical', () => specLintImpl(deps({
            runLint: async () => { calls++; return { exitCode: 1, stdout: JSON.stringify(recorded), stderr: '' }; },
            env: async () => ({}),
        }), { files: [LINT, CLEAN] })));
        assert.equal(calls, 1, 'one :spec-lint run for both documents');
        assert.equal(answer.ok, true, JSON.stringify(answer));
        assert.deepEqual([answer.clean, answer.findingCount, answer.config], [false, 1, '.markdownlint-cli2.yaml']);
        const [lint, clean] = answer.documents;
        assert.equal(lint.file, 'tom_ai/vscode/tom_vscode_extension/src/tools/__tests__/fixtures/spec-lint/lint.sbp.tomspecs.yaml');
        assert.deepEqual([lint.values, lint.findingCount, lint.findings[0].rule], [1, 1, 'MD045/no-alt-text']);
        assert.deepEqual([clean.values, clean.findingCount, clean.findings], [1, 0, []]);
    });
});
