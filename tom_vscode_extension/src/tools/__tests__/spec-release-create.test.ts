/**
 * tomAi_createReleaseFolder (release_cycles 05a_rcy2, src/tools/spec-release-tools.ts): `:spec-release-create`.
 *
 *   RELCREATE-1 the arguments from a product and a version: `--to <spec root>/releases/<version>`, `--from` the base
 *               release's folder, `--releases`, `--product`, `--version`, `--kind`, `--line`, `--dry-run`, `--json`;
 *               the initial development without `--from`; run in the product folder; the answer's paths as
 *               workspace paths
 *   RELCREATE-2 a version alone names the quest's only product; several products refuse with productAmbiguous; an
 *               unknown product, a release that exists, an unknown base (naming the releases there are), a bad kind
 *               and a base missing for a non-initial release are refused before anything runs
 *   RELCREATE-3 the command's refusal is answered with its code; a missing binary answers binaryMissing with help
 *   RELCREATE-4 the five release tools are registered (served, selectable, in a category; tomAi_specDiff on the
 *               read-only floor, the writes with approval) and documented in doc/llm_tools.md
 */

import test, { after, describe } from 'node:test';
import assert from 'node:assert/strict';
import * as fs from 'fs';
import * as path from 'path';

import { installVscodeStub } from './_vscode-stub.js';
installVscodeStub({});

import { withTiming } from './_timing.js';
import { argOf, releaseFixture } from './_releaseFixture.js';
import { DartBinaryMissing } from '../../services/dartBinariesStatus.js';
import { SPEC_RELEASE_TOOLS, createReleaseFolderImpl } from '../spec-release-tools.js';
import { ALL_SHARED_TOOLS, READ_ONLY_TOOLS } from '../tool-executors.js';
import { AVAILABLE_LLM_TOOLS } from '../../utils/constants.js';
import { CATEGORY_MAP } from '../../utils/toolCategories.js';

const fx = releaseFixture('create');
after(() => fx.cleanup());
// eslint-disable-next-line @typescript-eslint/no-explicit-any
const parse = async (p: Promise<string>): Promise<any> => JSON.parse(await p);

describe('tomAi_createReleaseFolder', () => {
    test('RELCREATE-1: the arguments', async () => {
        const written = path.join(fx.folder('1.2.0'), 'app.prm.tomspecs.yaml');
        const deps = fx.deps(() => ({ exitCode: 0, stdout: `${JSON.stringify({ created: true, folder: fx.folder('1.2.0'), files: [written] })}\n`, stderr: '' }));
        const answer = await withTiming('tomAi_createReleaseFolder:typical', () => parse(createReleaseFolderImpl(deps, { product: 'app', version: '1.2.0', kind: 'minor', base: '1.1.0', line: '1.x', dryRun: true })));
        assert.equal(answer.ok, true);
        const { command, args, cwd } = fx.calls.at(-1)!;
        assert.equal(command, 'release-create');
        assert.equal(cwd, fx.specRoot);
        assert.equal(argOf(args, '--to'), fx.folder('1.2.0'));
        assert.equal(argOf(args, '--from'), fx.folder('1.1.0'));
        assert.equal(argOf(args, '--releases'), path.join(fx.specRoot, 'releases'));
        assert.deepEqual([argOf(args, '--product'), argOf(args, '--version'), argOf(args, '--kind'), argOf(args, '--line')], ['app', '1.2.0', 'minor', '1.x']);
        assert.ok(args.includes('--dry-run') && args.includes('--json'));
        assert.equal(answer.release, 'app@1.2.0');
        assert.equal(answer.folder, 'products/app/releases/1.2.0');
        assert.deepEqual(answer.result.files, ['products/app/releases/1.2.0/app.prm.tomspecs.yaml'], 'the written files as workspace paths');

        fx.setProducts(['app', 'other_app']);
        await parse(createReleaseFolderImpl(fx.deps(), { product: 'other_app', version: '1.0.0', kind: 'initial' }));
        const initial = fx.calls.at(-1)!.args;
        assert.equal(argOf(initial, '--from'), undefined, 'the initial development has no base');
        assert.equal(argOf(initial, '--product'), 'other_app');
        fx.setProducts(['app']);
    });

    test('RELCREATE-2: the refusals before the run', async () => {
        const before = fx.calls.length;
        assert.equal((await parse(createReleaseFolderImpl(fx.deps(), { version: '1.2.0', kind: 'minor', base: '1.1.0' }))).ok, true, 'a version alone: the only product');
        fx.setProducts(['app', 'web']);
        const ambiguous = await parse(createReleaseFolderImpl(fx.deps(), { version: '1.2.0', kind: 'minor', base: '1.1.0' }));
        assert.equal(ambiguous.code, 'productAmbiguous');
        assert.deepEqual(ambiguous.products, ['app', 'web']);
        fx.setProducts(['app']);
        assert.equal((await parse(createReleaseFolderImpl(fx.deps(), { product: 'nope', version: '1.2.0', kind: 'minor', base: '1.1.0' }))).code, 'unknownProduct');
        assert.equal((await parse(createReleaseFolderImpl(fx.deps(), { version: '1.1.0', kind: 'minor', base: '1.0.0' }))).code, 'releaseExists');
        const base = await parse(createReleaseFolderImpl(fx.deps(), { version: '1.2.0', kind: 'minor', base: '0.9.0' }));
        assert.equal(base.code, 'unknownRelease');
        assert.deepEqual(base.releases, ['1.0.0', '1.1.0']);
        assert.equal((await parse(createReleaseFolderImpl(fx.deps(), { version: '1.2.0', kind: 'huge' }))).code, 'usageError');
        assert.equal((await parse(createReleaseFolderImpl(fx.deps(), { version: '1.2.0', kind: 'minor' }))).code, 'usageError', 'a minor needs its base');
        assert.equal((await parse(createReleaseFolderImpl(fx.deps(undefined, null), { version: '1.2.0', kind: 'minor', base: '1.1.0' }))).code, 'noQuest');
        assert.equal(fx.calls.length, before + 1, 'only the first one ran');
    });

    test('RELCREATE-3: the command\'s refusal and a missing binary', async () => {
        const refused = await parse(createReleaseFolderImpl(fx.deps(() => ({ exitCode: 2, stdout: `${JSON.stringify({ refused: { code: 'baseNotReleased', folder: fx.folder('1.1.0') } })}\n`, stderr: 'refused: the base is not released' })), { version: '1.2.0', kind: 'minor', base: '1.1.0' }));
        assert.equal(refused.ok, false);
        assert.equal(refused.code, 'baseNotReleased');
        assert.equal(refused.refusal.folder, 'products/app/releases/1.1.0');
        const deps = fx.deps();
        deps.runRelease = async () => { throw new DartBinaryMissing('tomspecs', '/x/tomspecs'); };
        const missing = await parse(createReleaseFolderImpl(deps, { version: '1.2.0', kind: 'minor', base: '1.1.0' }));
        assert.equal(missing.code, 'binaryMissing');
        assert.ok(missing.help && missing.page);
    });

    test('RELCREATE-4: registered and documented', () => {
        const names = SPEC_RELEASE_TOOLS.map((t) => t.name);
        assert.deepEqual(names, ['tomAi_createReleaseFolder', 'tomAi_specRoundEnd', 'tomAi_specDiff', 'tomAi_releaseImpact', 'tomAi_releaseReport']);
        const doc = fs.readFileSync(path.join(__dirname, '..', '..', '..', 'doc', 'llm_tools.md'), 'utf8');
        const categorized = new Set(Object.values(CATEGORY_MAP).flat());
        for (const name of names) {
            assert.ok(ALL_SHARED_TOOLS.some((t) => t.name === name), `${name} served`);
            assert.ok((AVAILABLE_LLM_TOOLS as readonly string[]).includes(name), `${name} selectable`);
            assert.ok(categorized.has(name), `${name} in a category`);
            assert.ok(doc.includes(`| \`${name}\` |`) && doc.includes(`### \`${name}\``), `${name} documented (row and section)`);
        }
        assert.ok(READ_ONLY_TOOLS.some((t) => t.name === 'tomAi_specDiff'));
        for (const t of SPEC_RELEASE_TOOLS.filter((x) => x.name !== 'tomAi_specDiff')) { assert.equal(t.requiresApproval, true, t.name); }
    });
});
