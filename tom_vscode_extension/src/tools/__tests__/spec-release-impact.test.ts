/**
 * tomAi_releaseImpact (release_cycles 05a_rcy2, src/tools/spec-release-tools.ts): the impact set of a release.
 *
 *   RELIMPACT-1 without `write`: `impact/impact_set.yaml` read and answered as data (`exists: false` before it is
 *               written); nothing runs
 *   RELIMPACT-2 `write`: `impact/walk.json` written first by `:spec-impact-walk --documents <release>/documents --json
 *               --out` when missing (and again with `rewalk`), then `:spec-impact-set --walk --verdicts --documents
 *               --out impact/impact_set.yaml --evaluation impact/evaluation.md --prm`, with `--extracts`,
 *               `--backlinks`, `--tests-map` only when the release has them; `code` / `tests` pass the folders
 *               of the base's tag to the walk and write it again
 *   RELIMPACT-3 refused on write: a released release, no verdicts, the PRM dirty in an editor; the command's
 *               findings (exit 1, nothing written) are answered as such
 *   RELIMPACT-4 tomAi_specImpactWalk with `release`: the release's own documents walked, its folder giving the level;
 *               `release` with `specRoot` or `files` refused
 */

/* eslint-disable @typescript-eslint/naming-convention -- keys are section ids, item ids and file names */
import test, { after, describe } from 'node:test';
import assert from 'node:assert/strict';
import * as fs from 'fs';
import * as path from 'path';

import { installVscodeStub } from './_vscode-stub.js';
installVscodeStub({});

import { withTiming } from './_timing.js';
import { argOf, releaseFixture } from './_releaseFixture.js';
import { releaseImpactImpl } from '../spec-release-tools.js';
import { specImpactWalkImpl } from '../spec-impact-tools.js';

const fx = releaseFixture('impact');
after(() => fx.cleanup());
// eslint-disable-next-line @typescript-eslint/no-explicit-any
const parse = async (p: Promise<string>): Promise<any> => JSON.parse(await p);
const folder = fx.folder('1.1.0');
const at = (rel: string): string => path.join(folder, rel);

/** A runner whose impact walk writes the walk file it is given. */
const writingWalk = () => fx.deps((command, args) => {
    if (command === 'impact-walk') { fs.writeFileSync(argOf(args, '--out')!, '{"walk":[]}\n'); return { exitCode: 0, stdout: '', stderr: '' }; }
    return { exitCode: 0, stdout: `${JSON.stringify({ written: true, out: argOf(args, '--out') })}\n`, stderr: '' };
});

describe('tomAi_releaseImpact', () => {
    test('RELIMPACT-1: read', async () => {
        const before = fx.calls.length;
        const none = await parse(releaseImpactImpl(fx.deps(), { release: 'app@1.1.0' }));
        assert.deepEqual([none.ok, none.exists, none.file], [true, false, 'products/app/releases/1.1.0/impact/impact_set.yaml']);
        fs.mkdirSync(at('impact'), { recursive: true });
        fs.writeFileSync(at('impact/impact_set.yaml'), 'items:\n  CHI-ITEM-1:\n    written: [SBP/x]\n');
        const read = await withTiming('tomAi_releaseImpact:typical', () => parse(releaseImpactImpl(fx.deps(), { release: 'app@1.1.0' })));
        assert.deepEqual(read.impactSet, { items: { 'CHI-ITEM-1': { written: ['SBP/x'] } } });
        assert.match(read.revision, /^[0-9a-f]{64}$/);
        assert.equal(fx.calls.length, before, 'reading runs nothing');
    });

    test('RELIMPACT-2: write', async () => {
        fs.writeFileSync(at('impact/verdicts.yaml'), 'verdicts:\n  SBP: affected\n');
        const answer = await parse(releaseImpactImpl(writingWalk(), { release: 'app@1.1.0', write: true, dryRun: true }));
        assert.equal(answer.ok, true, JSON.stringify(answer));
        assert.equal(answer.walkWritten, true);
        const [walk, set] = fx.calls.slice(-2);
        assert.equal(walk.command, 'impact-walk');
        assert.deepEqual([argOf(walk.args, '--documents'), argOf(walk.args, '--out')], [at('documents'), at('impact/walk.json')]);
        assert.equal(set.command, 'impact-set');
        assert.deepEqual(
            ['--walk', '--verdicts', '--documents', '--out', '--evaluation', '--prm'].map((f) => argOf(set.args, f)),
            [at('impact/walk.json'), at('impact/verdicts.yaml'), at('documents'), at('impact/impact_set.yaml'), at('impact/evaluation.md'), at('app.prm.tomspecs.yaml')]);
        assert.deepEqual(['--extracts', '--backlinks', '--tests-map'].map((f) => argOf(set.args, f)), [undefined, undefined, undefined], 'before Phase 4: none');
        assert.ok(set.args.includes('--dry-run'));
        assert.equal(answer.result.out, 'products/app/releases/1.1.0/impact/impact_set.yaml');

        fs.mkdirSync(at('generated-doc/codespecs_extracts'), { recursive: true });
        fs.writeFileSync(at('impact/backlinks.json'), '{}\n');
        fs.mkdirSync(at('quality'), { recursive: true });
        fs.writeFileSync(at('quality/tests_map.yaml'), 'tests: []\n');
        const calls = fx.calls.length;
        await parse(releaseImpactImpl(writingWalk(), { release: 'app@1.1.0', write: true }));
        assert.equal(fx.calls.length, calls + 1, 'the walk exists: only the impact set runs');
        const args = fx.calls.at(-1)!.args;
        assert.deepEqual(['--extracts', '--backlinks', '--tests-map'].map((f) => argOf(args, f)),
            [at('generated-doc/codespecs_extracts'), at('impact/backlinks.json'), at('quality/tests_map.yaml')]);
        await parse(releaseImpactImpl(writingWalk(), { release: 'app@1.1.0', write: true, rewalk: true }));
        assert.equal(fx.calls.at(-2)!.command, 'impact-walk', 'rewalk writes the walk again');
        fs.mkdirSync(at('../../code/lib'), { recursive: true });
        fs.mkdirSync(at('../../code/test'), { recursive: true });
        await parse(releaseImpactImpl(writingWalk(), { release: 'app@1.1.0', write: true, code: [at('../../code/lib')], tests: at('../../code/test') }));
        const walked = fx.calls.at(-2)!;
        assert.equal(walked.command, 'impact-walk', 'code and tests write the walk again');
        assert.deepEqual([argOf(walked.args, '--code'), argOf(walked.args, '--tests')], [path.resolve(at('../../code/lib')), path.resolve(at('../../code/test'))]);
    });

    test('RELIMPACT-3: the refusals', async () => {
        const before = fx.calls.length;
        assert.equal((await parse(releaseImpactImpl(fx.deps(), { release: 'app@1.0.0', write: true }))).code, 'releaseClosed');
        fx.addRelease('1.2.0', { kind: 'minor', status: 'inWork', base: '1.1.0' });
        assert.equal((await parse(releaseImpactImpl(fx.deps(), { release: 'app@1.2.0', write: true }))).code, 'verdictsMissing');
        fx.dirty.add(at('app.prm.tomspecs.yaml'));
        assert.equal((await parse(releaseImpactImpl(fx.deps(), { release: 'app@1.1.0', write: true }))).code, 'dirtyInEditor');
        fx.dirty.clear();
        assert.equal(fx.calls.length, before, 'nothing ran');
        const findings = await parse(releaseImpactImpl(fx.deps(() => ({ exitCode: 1, stdout: '{"findings":[{"code":"missingVerdict","path":"SBP/y"}]}\n', stderr: '' })), { release: 'app@1.1.0', write: true }));
        assert.deepEqual([findings.ok, findings.outcome, findings.result.findings[0].code], [true, 'findings', 'missingVerdict']);
    });

    test('RELIMPACT-4: the impact walk of a release', async () => {
        const walk = await parse(specImpactWalkImpl(fx.deps(), { release: 'app@1.1.0', roots: ['SBP'], limit: 1 }));
        assert.equal(walk.ok, true, JSON.stringify(walk));
        assert.deepEqual(walk.documents, { D00SolutionBlueprint: 'products/app/releases/1.1.0/documents/app.sbp.tomspecs.yaml' });
        assert.equal((await parse(specImpactWalkImpl(fx.deps(), { release: 'app@1.1.0', specRoot: 'products/app' }))).code, 'usageError');
        assert.equal((await parse(specImpactWalkImpl(fx.deps(), { release: 'app@7.0.0' }))).code, 'unknownRelease');
    });
});
