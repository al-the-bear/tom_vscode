/**
 * tomAi_releaseReport (release_cycles 05a_rcy2, src/tools/spec-release-tools.ts): `:spec-release-report`.
 *
 *   RELREPORT-1 the arguments: `--release`, `--base` the base release's folder and `--base-ref` its tag, `--out
 *               <release>/change_report`, `--prm`; `--extracts` and `--ir` when the release has them (`ir: false`
 *               leaves the IR out), `--code` / `--tests` from workspace paths, `--overwrite`, `--dry-run`; the
 *               initial development `--from-empty`
 *   RELREPORT-2 refused before the run: the base not released yet (baseNotReleased), a released release
 *               (releaseClosed), the PRM dirty in an editor; the command's refusal answered with its code
 */

import test, { after, describe } from 'node:test';
import assert from 'node:assert/strict';
import * as fs from 'fs';
import * as path from 'path';

import { installVscodeStub } from './_vscode-stub.js';
installVscodeStub({});

import { withTiming } from './_timing.js';
import { argOf, argsOf, releaseFixture } from './_releaseFixture.js';
import { releaseReportImpl } from '../spec-release-tools.js';

const fx = releaseFixture('report');
after(() => fx.cleanup());
// eslint-disable-next-line @typescript-eslint/no-explicit-any
const parse = async (p: Promise<string>): Promise<any> => JSON.parse(await p);

describe('tomAi_releaseReport', () => {
    test('RELREPORT-1: the arguments', async () => {
        const folder = fx.folder('1.1.0');
        fs.mkdirSync(path.join(fx.ws, 'code', 'lib'), { recursive: true });
        fs.mkdirSync(path.join(fx.ws, 'code', 'test'), { recursive: true });
        const deps = fx.deps(() => ({ exitCode: 0, stdout: `${JSON.stringify({ index: path.join(folder, 'change_report', 'index.md') })}\n`, stderr: '' }));
        const answer = await withTiming('tomAi_releaseReport:typical', () => parse(releaseReportImpl(deps, { release: 'app@1.1.0', code: ['code/lib'], tests: 'code/test', overwrite: true, dryRun: true })));
        assert.equal(answer.ok, true, JSON.stringify(answer));
        const { command, args, cwd } = fx.calls.at(-1)!;
        assert.equal(command, 'release-report');
        assert.equal(cwd, fx.specRoot);
        assert.deepEqual(['--release', '--base', '--base-ref', '--out', '--prm'].map((f) => argOf(args, f)),
            [folder, fx.folder('1.0.0'), 'app-1.0.0', path.join(folder, 'change_report'), path.join(folder, 'app.prm.tomspecs.yaml')]);
        assert.deepEqual([argOf(args, '--extracts'), argOf(args, '--ir')], [undefined, undefined], 'before Phase 4: none');
        assert.deepEqual([argsOf(args, '--code'), argsOf(args, '--tests')], [[path.join(fx.ws, 'code', 'lib')], [path.join(fx.ws, 'code', 'test')]]);
        assert.ok(args.includes('--overwrite') && args.includes('--dry-run') && !args.includes('--from-empty'));
        assert.equal(answer.result.index, 'products/app/releases/1.1.0/change_report/index.md');
        assert.equal(answer.folder, 'products/app/releases/1.1.0/change_report');

        fs.mkdirSync(path.join(folder, 'generated-doc', 'codespecs_extracts'), { recursive: true });
        fs.mkdirSync(path.join(folder, 'irspecs'), { recursive: true });
        await parse(releaseReportImpl(fx.deps(), { release: 'app@1.1.0' }));
        let next = fx.calls.at(-1)!.args;
        assert.deepEqual([argOf(next, '--extracts'), argOf(next, '--ir')], [path.join(folder, 'generated-doc', 'codespecs_extracts'), path.join(folder, 'irspecs')]);
        await parse(releaseReportImpl(fx.deps(), { release: 'app@1.1.0', ir: false }));
        assert.equal(argOf(fx.calls.at(-1)!.args, '--ir'), undefined);

        fx.addRelease('2.0.0', { kind: 'initial', status: 'inWork' });
        await parse(releaseReportImpl(fx.deps(), { release: 'app@2.0.0' }));
        next = fx.calls.at(-1)!.args;
        assert.ok(next.includes('--from-empty'));
        assert.equal(argOf(next, '--base'), undefined);
    });

    test('RELREPORT-2: the refusals', async () => {
        const before = fx.calls.length;
        fx.addRelease('1.2.0', { kind: 'minor', status: 'inWork', base: '1.1.0' });
        const base = await parse(releaseReportImpl(fx.deps(), { release: 'app@1.2.0' }));
        assert.deepEqual([base.code, base.base, base.status], ['baseNotReleased', 'app@1.1.0', 'inWork']);
        assert.equal((await parse(releaseReportImpl(fx.deps(), { release: 'app@1.0.0' }))).code, 'releaseClosed');
        fx.dirty.add(path.join(fx.folder('1.1.0'), 'app.prm.tomspecs.yaml'));
        assert.equal((await parse(releaseReportImpl(fx.deps(), { release: 'app@1.1.0' }))).code, 'dirtyInEditor');
        fx.dirty.clear();
        assert.equal(fx.calls.length, before, 'nothing ran');
        const refused = await parse(releaseReportImpl(fx.deps(() => ({ exitCode: 2, stdout: '{"refused":{"code":"outNotEmpty"}}\n', stderr: 'refused' })), { release: 'app@1.1.0' }));
        assert.deepEqual([refused.ok, refused.code], [false, 'outNotEmpty']);
    });
});
