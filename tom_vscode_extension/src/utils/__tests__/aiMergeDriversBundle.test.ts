/**
 * The `_ai` merge drivers the extension carries (utils/aiMergeDriversBundle.ts, vscimpb152aaa): al_the_bear's
 * bundle `tom_binaries/merge_drivers/ai_merge_drivers.cjs`, copied into out/merge_drivers/ by `npm run compile`
 * (scripts/copy-merge-drivers.cjs). The drivers' own results are held to the retired Python drivers' by
 * al_the_bear's test of the bundle (.claude/skills/_lib/merge_drivers/ts/test/); here the extension finds, checks
 * and uses it.
 *
 *   MB-1 the build carries the bundle and its build stamp (API 1, from tom_binaries) in out/merge_drivers/; loaded,
 *        it has API 1, the six drivers with their titles, and merges (the migration's merger, mergeWith); run as
 *        a program it is the driver git calls
 *   MB-2 a missing bundle is refused saying where it comes from; a bundle of another API is refused
 *   MB-3 the copy step: the folders it looks in (TOM_MERGE_DRIVERS_DIR, TOM_BINARIES_LAYER's tom_binaries, the
 *        workspace's tom_binaries, create_layerbinaries_vsix's clone), the two files copied, a build without the
 *        bundle fails naming tom_binaries; `npm run compile` runs it; the VSIX check requires the file
 *   MB-4 the extension has no driver source of its own any more
 */

/* eslint-disable @typescript-eslint/naming-convention -- environment variables and the script's FILES */
import test, { after, describe } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'child_process';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';

import { AI_MERGE_DRIVERS_API, aiMergeDrivers, aiMergeDriversBundlePath, aiMergeDriverNames, makeBuiltinMerger } from '../aiMergeDriversBundle.js';

const EXT = path.resolve(__dirname, '..', '..', '..');
const SANDBOX = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'ai-merge-bundle-')));
after(() => fs.rmSync(SANDBOX, { recursive: true, force: true }));
// eslint-disable-next-line @typescript-eslint/no-require-imports
const copyStep = require(path.join(EXT, 'scripts', 'copy-merge-drivers.cjs')) as {
    candidates(env: Record<string, string | undefined>): string[];
    copyMergeDrivers(outDir: string, env: Record<string, string | undefined>): string;
    FILES: string[];
};

describe('the _ai merge drivers from tom_binaries', () => {
    test('MB-1: carried, loaded and used', () => {
        const file = aiMergeDriversBundlePath();
        assert.equal(file, path.join(EXT, 'out', 'merge_drivers', 'ai_merge_drivers.cjs'));
        assert.ok(fs.existsSync(file), 'npm run compile copied the bundle');
        const stamp = JSON.parse(fs.readFileSync(path.join(path.dirname(file), 'ai_merge_drivers.build.json'), 'utf8'));
        assert.equal(stamp.api, 1);
        assert.equal(stamp.file, 'ai_merge_drivers.cjs');
        assert.match(stamp.source, /merge_drivers\/ts$/, 'built from al_the_bear\'s source');
        const bundle = aiMergeDrivers();
        assert.equal(bundle.AI_MERGE_DRIVERS_API, AI_MERGE_DRIVERS_API);
        assert.deepEqual(aiMergeDriverNames(), ['ai-yaml-smart', 'ai-block-history', 'ai-trail', 'ai-history-json', 'ai-history-md', 'ai-md-sections']);
        assert.equal(bundle.AI_MERGE_DRIVER_TITLES['ai-yaml-smart'], 'AI state YAML smart merge');
        assert.equal(bundle.isAiMergeDriver('ai-md-sections'), true);
        assert.equal(bundle.isAiMergeDriver('ai-nope'), false);
        // The migration's merger: two live trails, one block each, sorted by time.
        const block = (ts: string, body: string): string => `\n## \u{1F680} PROMPT ${ts} x\n\n${body}\n`;
        const target = path.join(SANDBOX, 'target.md');
        const legacy = path.join(SANDBOX, 'legacy.md');
        fs.writeFileSync(target, `<!-- tom-ai live-trail -->\n${block('20261202_110000', 'later')}`);
        fs.writeFileSync(legacy, `<!-- tom-ai live-trail -->\n${block('20261202_100000', 'earlier')}`);
        const merged = makeBuiltinMerger()('ai-trail', target, legacy) ?? '';
        assert.ok(merged.indexOf('earlier') >= 0 && merged.indexOf('earlier') < merged.indexOf('later'), merged);
        // A todo file: both sides' todos kept.
        const out = bundle.mergeWith('ai-yaml-smart', { ancestor: 'todos:\n  - id: a\n', ours: 'todos:\n  - id: a\n  - id: b\n', theirs: 'todos:\n  - id: a\n  - id: c\n' });
        assert.equal(out.status, 'merged');
        for (const id of ['a', 'b', 'c']) { assert.match((out as { text: string }).text, new RegExp(`id: ${id}`)); }
        // Run as a program: git's call (%O %A %B %L %P), the result in %A.
        const [o, a, b] = ['o', 'a', 'b'].map((n) => path.join(SANDBOX, `${n}.yaml`));
        fs.writeFileSync(o, 'todos:\n  - id: a\n');
        fs.writeFileSync(a, 'todos:\n  - id: a\n  - id: b\n');
        fs.writeFileSync(b, 'todos:\n  - id: a\n  - id: c\n');
        execFileSync(process.execPath, [file, 'ai-yaml-smart', o, a, b, '7', 'quests/q/todos.q.todo.yaml']);
        assert.match(fs.readFileSync(a, 'utf8'), /id: b[\s\S]*id: c|id: c[\s\S]*id: b/);
    });

    test('MB-2: missing or of another API: refused', () => {
        assert.throws(() => aiMergeDrivers(path.join(SANDBOX, 'nope', 'ai_merge_drivers.cjs')), /are not in this build: .* is missing\. It comes from tom_binaries\/merge_drivers\/ai_merge_drivers\.cjs, which npm run compile copies into out\/merge_drivers\//);
        const other = path.join(SANDBOX, 'api2', 'ai_merge_drivers.cjs');
        fs.mkdirSync(path.dirname(other), { recursive: true });
        fs.writeFileSync(other, 'module.exports = { AI_MERGE_DRIVERS_API: 2 };\n');
        assert.throws(() => aiMergeDrivers(other), /have API 2; this extension reads API 1/);
    });

    test('MB-3: the copy step of the build', () => {
        assert.deepEqual(copyStep.candidates({ TOM_MERGE_DRIVERS_DIR: '/a/md', TOM_BINARIES_LAYER: '/b/tom_binaries/tom' }), [
            '/a/md', '/b/tom_binaries/merge_drivers', path.resolve(EXT, '..', '..', '..', 'tom_binaries', 'merge_drivers'), path.join(EXT, '.tom_binaries', 'merge_drivers'),
        ]);
        assert.equal(copyStep.candidates({ TOM_BINARIES_LAYER: '/b/clone' })[0], '/b/clone/merge_drivers', 'a layer given as the checkout itself');
        // From the given folder: both files.
        const from = path.join(SANDBOX, 'tb', 'merge_drivers');
        fs.mkdirSync(from, { recursive: true });
        for (const f of copyStep.FILES) { fs.copyFileSync(path.join(path.dirname(aiMergeDriversBundlePath()), f), path.join(from, f)); }
        const outDir = path.join(SANDBOX, 'out', 'merge_drivers');
        assert.equal(copyStep.copyMergeDrivers(outDir, { TOM_MERGE_DRIVERS_DIR: from }), from);
        assert.deepEqual(fs.readdirSync(outDir).sort(), ['ai_merge_drivers.build.json', 'ai_merge_drivers.cjs']);
        // Without it anywhere: the build fails and says where it comes from.
        const env = { TOM_MERGE_DRIVERS_DIR: path.join(SANDBOX, 'none') };
        const lookedIn = copyStep.candidates(env);
        if (!lookedIn.some((d) => fs.existsSync(path.join(d, 'ai_merge_drivers.cjs')))) {
            assert.throws(() => copyStep.copyMergeDrivers(path.join(SANDBOX, 'out2'), env), /The _ai merge drivers are missing[\s\S]*tom_binaries\/merge_drivers/);
        }
        const missing = path.join(SANDBOX, 'ext-copy', 'scripts');
        fs.mkdirSync(missing, { recursive: true });
        fs.copyFileSync(path.join(EXT, 'scripts', 'copy-merge-drivers.cjs'), path.join(missing, 'copy-merge-drivers.cjs'));
        let failed = '';
        try { execFileSync(process.execPath, [path.join(missing, 'copy-merge-drivers.cjs')], { env: { ...process.env, TOM_MERGE_DRIVERS_DIR: '', TOM_BINARIES_LAYER: '' }, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }); } catch (e) { failed = String((e as { stderr: string }).stderr); }
        assert.match(failed, /❌ The _ai merge drivers are missing[\s\S]*check out tom_binaries beside tom_ai/, 'a build without the bundle fails');
        // Wired into the build and the VSIX check.
        const pkg = JSON.parse(fs.readFileSync(path.join(EXT, 'package.json'), 'utf8'));
        assert.match(pkg.scripts['compile:steps'], /tsc -p \.\/ && .*node scripts\/copy-merge-drivers\.cjs/);
        assert.match(fs.readFileSync(path.join(EXT, 'scripts', 'check-vsix-contents.cjs'), 'utf8'), /'extension\/out\/merge_drivers\/ai_merge_drivers\.cjs'/);
    });

    test('MB-4: no driver source of its own', () => {
        assert.equal(fs.existsSync(path.join(EXT, 'src', 'utils', 'aiMergeDrivers')), false);
        assert.equal(fs.existsSync(path.join(EXT, 'src', 'utils', 'aiMergeDriverCli.ts')), false);
    });
});
