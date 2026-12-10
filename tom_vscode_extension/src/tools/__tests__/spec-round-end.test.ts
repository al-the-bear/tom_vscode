/**
 * tomAi_specRoundEnd (release_cycles 05a_rcy2, src/tools/spec-release-tools.ts): `:spec-round-end`.
 *
 *   RELROUND-1 the arguments from `<product>@<version>`: `--release` the release folder, `--from-commit`, `--out` the
 *              release's current step folder (or `stepFolder`, relative to the release), `--prm`, each document's
 *              revision as `--expected-revision <name>=<sha256>`, `--report-only`, `--dry-run`; the answer's paths as
 *              workspace paths
 *   RELROUND-2 refused before the run: a released release (releaseClosed), the initial development
 *              (initialDevelopment), a document dirty in an editor (dirtyInEditor), a revision moved since read
 *              (revisionConflict), a step folder outside the release, a release with no step folder, an unknown
 *              release naming the releases there are
 */

/* eslint-disable @typescript-eslint/naming-convention -- keys are section ids, item ids and file names */
import test, { after, describe } from 'node:test';
import assert from 'node:assert/strict';
import * as fs from 'fs';
import * as path from 'path';
import { createHash } from 'crypto';

import { installVscodeStub } from './_vscode-stub.js';
installVscodeStub({});

import { withTiming } from './_timing.js';
import { argOf, argsOf, releaseFixture } from './_releaseFixture.js';
import { releaseCurrentStepFolder, specRoundEndImpl } from '../spec-release-tools.js';

const fx = releaseFixture('roundend');
after(() => fx.cleanup());
// eslint-disable-next-line @typescript-eslint/no-explicit-any
const parse = async (p: Promise<string>): Promise<any> => JSON.parse(await p);
const sha = (file: string): string => createHash('sha256').update(fs.readFileSync(file, 'utf8'), 'utf8').digest('hex');

describe('tomAi_specRoundEnd', () => {
    test('RELROUND-1: the arguments', async () => {
        const folder = fx.folder('1.1.0');
        const step = path.join(folder, 'phase1_change', '02_Review');
        assert.equal(releaseCurrentStepFolder(folder), step, 'the last step folder of the last phase folder');
        const report = path.join(step, 'round-1.change-report.md');
        const deps = fx.deps(() => ({ exitCode: 0, stdout: `${JSON.stringify({ report, removed: 3 })}\n`, stderr: '' }));
        const answer = await withTiming('tomAi_specRoundEnd:typical', () => parse(specRoundEndImpl(deps, { release: 'app@1.1.0', fromCommit: 'abc123', reportOnly: true, dryRun: true })));
        assert.equal(answer.ok, true, JSON.stringify(answer));
        const { command, args, cwd } = fx.calls.at(-1)!;
        assert.equal(command, 'round-end');
        assert.equal(cwd, fx.specRoot);
        assert.equal(argOf(args, '--release'), folder);
        assert.equal(argOf(args, '--from-commit'), 'abc123');
        assert.equal(argOf(args, '--out'), step);
        assert.equal(argOf(args, '--prm'), path.join(folder, 'app.prm.tomspecs.yaml'));
        assert.deepEqual(argsOf(args, '--expected-revision'), [`app.sbp.tomspecs.yaml=${sha(path.join(folder, 'documents', 'app.sbp.tomspecs.yaml'))}`]);
        assert.ok(args.includes('--report-only') && args.includes('--dry-run'));
        assert.equal(answer.stepFolder, 'products/app/releases/1.1.0/phase1_change/02_Review');
        assert.equal(answer.result.report, 'products/app/releases/1.1.0/phase1_change/02_Review/round-1.change-report.md');

        await parse(specRoundEndImpl(fx.deps(), { release: '1.1.0', fromCommit: 'abc123', stepFolder: 'phase1_change/01_Initial Version' }));
        assert.equal(argOf(fx.calls.at(-1)!.args, '--out'), path.join(folder, 'phase1_change', '01_Initial Version'));
        assert.equal(fx.calls.at(-1)!.args.includes('--report-only'), false);
    });

    test('RELROUND-2: the refusals before the run', async () => {
        const before = fx.calls.length;
        const run = (input: Record<string, unknown>): Promise<Record<string, unknown>> =>
            parse(specRoundEndImpl(fx.deps(), { release: 'app@1.1.0', fromCommit: 'abc123', ...input } as never));
        fx.addRelease('1.0.1', { kind: 'patch', status: 'released', base: '1.0.0' });
        assert.equal((await run({ release: 'app@1.0.1' })).code, 'releaseClosed');
        fx.addRelease('1.0.2', { kind: 'patch', status: 'withdrawn', base: '1.0.0' });
        assert.equal((await run({ release: 'app@1.0.2' })).code, 'releaseClosed');
        fx.addRelease('2.0.0', { kind: 'initial', status: 'inWork' });
        assert.equal((await run({ release: 'app@2.0.0' })).code, 'initialDevelopment');
        fx.addRelease('1.2.0', { kind: 'minor', status: 'inWork', base: '1.1.0' });
        assert.equal((await run({ release: 'app@1.2.0' })).code, 'noStepFolder');
        assert.equal((await run({ stepFolder: '../1.0.0' })).code, 'usageError');
        const doc = path.join(fx.folder('1.1.0'), 'documents', 'app.sbp.tomspecs.yaml');
        fx.dirty.add(doc);
        assert.equal((await run({})).code, 'dirtyInEditor');
        fx.dirty.clear();
        const moved = await run({ expectedRevisions: { 'app.sbp.tomspecs.yaml': 'f'.repeat(64) } });
        assert.equal(moved.code, 'revisionConflict');
        assert.equal(moved.revision, sha(doc));
        const unknown = await run({ release: 'app@3.0.0' });
        assert.equal(unknown.code, 'unknownRelease');
        assert.ok((unknown.releases as string[]).includes('1.1.0'));
        assert.equal((await run({ release: 'app-1.1.0' })).code, 'malformedRelease');
        assert.equal(fx.calls.length, before, 'nothing ran');
    });
});
