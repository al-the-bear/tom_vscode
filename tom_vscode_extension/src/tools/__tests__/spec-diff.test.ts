/**
 * tomAi_specDiff (release_cycles 05a_rcy2, src/tools/spec-release-tools.ts): `:spec-diff`, read-only.
 *
 *   RELDIFF-1 a release's documents in the working tree (`--from` / `--to` its documents/ folder); at a git ref and at
 *             the end commit of a round report (`--from-ref <commit>:releases/<version>/documents`, `--repo` the
 *             product folder); `--path`, `--marks`; `equal` from the exit code (0 equal, 1 different)
 *   RELDIFF-2 refused: an unknown round naming the rounds there are, a side with both `round` and `ref`, an unknown
 *             release, an unknown `marks`
 */

import test, { after, describe } from 'node:test';
import assert from 'node:assert/strict';
import * as fs from 'fs';
import * as path from 'path';

import { installVscodeStub } from './_vscode-stub.js';
installVscodeStub({});

import { withTiming } from './_timing.js';
import { argOf, releaseFixture } from './_releaseFixture.js';
import { roundReportsOf, specDiffImpl } from '../spec-release-tools.js';

const fx = releaseFixture('diff');
after(() => fx.cleanup());
// eslint-disable-next-line @typescript-eslint/no-explicit-any
const parse = async (p: Promise<string>): Promise<any> => JSON.parse(await p);

const report = (round: string, toCommit: string, kind = 'round'): string => [
    '<!-- docspec: change-report/1.0 -->', `# <!--[CHANGE-REPORT]--> Change Report ${round}: app 1.1.0`, '', '## <!--[REPORT]--> Report', '',
    `Kind: ${kind}`, 'Product: app', 'Version: 1.1.0', `Round: ${round}`, 'FromCommit: aaa', `ToCommit: ${toCommit}`, '',
].join('\n');

describe('tomAi_specDiff', () => {
    test('RELDIFF-1: the sides', async () => {
        const differ = fx.deps(() => ({ exitCode: 1, stdout: '{"changes":[{"path":"SBP/x"}]}\n', stderr: '' }));
        const answer = await withTiming('tomAi_specDiff:typical', () => parse(specDiffImpl(differ, { from: { release: 'app@1.0.0' }, to: { release: 'app@1.1.0' }, path: 'SBP/x', marks: 'keep' })));
        assert.equal(answer.ok, true);
        assert.equal(answer.equal, false);
        let { command, args } = fx.calls.at(-1)!;
        assert.equal(command, 'diff');
        assert.equal(argOf(args, '--from'), path.join(fx.folder('1.0.0'), 'documents'));
        assert.equal(argOf(args, '--to'), path.join(fx.folder('1.1.0'), 'documents'));
        assert.deepEqual([argOf(args, '--path'), argOf(args, '--marks'), argOf(args, '--repo')], ['SBP/x', 'keep', undefined]);

        const step = path.join(fx.folder('1.1.0'), 'phase1_change', '02_Review');
        fs.writeFileSync(path.join(step, 'round-2.change-report.md'), report('round-2', 'c0ffee2'));
        fs.writeFileSync(path.join(fx.folder('1.1.0'), 'phase1_change', '01_Initial Version', 'round-1.change-report.md'), report('round-1', 'c0ffee1'));
        fs.mkdirSync(path.join(fx.folder('1.1.0'), 'change_report'), { recursive: true });
        fs.writeFileSync(path.join(fx.folder('1.1.0'), 'change_report', 'release.change-report.md'), report('-', 'c0ffee9', 'release'));
        assert.deepEqual(roundReportsOf(fx.folder('1.1.0')).map((r) => [r.round, r.toCommit]), [['round-1', 'c0ffee1'], ['round-2', 'c0ffee2']], 'only round reports');
        const equal = await parse(specDiffImpl(fx.deps(() => ({ exitCode: 0, stdout: '{"changes":[]}\n', stderr: '' })), { from: { release: 'app@1.0.0', ref: 'app-1.0.0' }, to: { release: 'app@1.1.0', round: 2 } }));
        assert.equal(equal.equal, true);
        ({ args } = fx.calls.at(-1)!);
        assert.equal(argOf(args, '--from-ref'), 'app-1.0.0:releases/1.0.0/documents');
        assert.equal(argOf(args, '--to-ref'), 'c0ffee2:releases/1.1.0/documents');
        assert.equal(argOf(args, '--repo'), fx.specRoot);
        assert.equal(fx.calls.at(-1)!.cwd, fx.specRoot);
    });

    test('RELDIFF-2: the refusals', async () => {
        const before = fx.calls.length;
        const unknown = await parse(specDiffImpl(fx.deps(), { from: { release: 'app@1.1.0', round: 'round-7' }, to: { release: 'app@1.1.0' } }));
        assert.equal(unknown.code, 'unknownRound');
        assert.deepEqual(unknown.rounds, ['round-1', 'round-2']);
        assert.equal((await parse(specDiffImpl(fx.deps(), { from: { release: 'app@1.1.0', round: 1, ref: 'x' }, to: { release: 'app@1.1.0' } }))).code, 'usageError');
        assert.equal((await parse(specDiffImpl(fx.deps(), { from: { release: 'app@9.9.9' }, to: { release: 'app@1.1.0' } }))).code, 'unknownRelease');
        assert.equal((await parse(specDiffImpl(fx.deps(), { from: { release: 'app@1.0.0' }, to: { release: 'app@1.1.0' }, marks: 'all' as never }))).code, 'usageError');
        assert.equal(fx.calls.length, before, 'nothing ran');
    });
});
