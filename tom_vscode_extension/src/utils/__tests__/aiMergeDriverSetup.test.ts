/**
 * Registering buildkit's `_ai` merge drivers in git and checking them (utils/aiMergeDriverSetup.ts, vscimpb142c,
 * mergedrv1), and the drivers themselves (utils/aiMergeDrivers.ts), with a real git, the real buildkit (the build
 * tools' lookup, 1.103.0 or later) and a scratch global config (GIT_CONFIG_GLOBAL).
 *
 *   MS-1 the command line `"<buildkit>" :merge-driver <driver> %O %A %B %L %P`; states missing / current (this
 *        buildkit's line) / shared (another buildkit's line for the same driver while its file is there — the fleet
 *        skills' registration —, the fleet's Node bundle from a tom_binaries/merge_drivers/ that is there) / outdated
 *        (a buildkit or bundle that is gone or names another driver, the bundle the extension used to carry in
 *        out/merge_drivers/, a former extension's aiMergeDriverCli.js) / other (another tool's)
 *   MS-2 a fresh `_ai`: no repository, nothing registered, nothing bound; registered for the repository and
 *        bound: all six drivers current (local), `_ai/.gitattributes` holds the rules, ok; registering again
 *        registers and binds nothing twice
 *   MS-3 the upgrade check: a driver of an older install is outdated and offered for an update where it is set;
 *        another buildkit's registration and the skills' bundle from tom_binaries are the same drivers (ok, not
 *        offered, not replaced by the setup); another tool's is not offered
 *   MS-4 git merges with them: two branches each add a live-trail entry and a todo; `git merge` keeps both
 *   MS-5 `_ai` a folder of a larger repository: the rules in `_ai/.gitattributes` apply (git check-attr)
 *   MS-6 the global setup registers with `buildkit :merge-drivers --register --drivers <the drivers not yet
 *        buildkit's>` (recorded; none when all are) and, run for real, writes the six lines into the global config,
 *        each then current
 *   MS-7 the buildkit lookup: one before 1.103.0 is passed over for the extension's bundled copy, none fitting
 *        answers undefined (the setup refuses, the report says so); the migration's merger runs
 *        `buildkit :merge-driver` (two trails merged and sorted, a todo file's todos kept, undefined on a driver
 *        failure)
 */

import test, { after, describe } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'child_process';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';

import {
    aiMergeDriverSummary, checkAiMergeDrivers, classifyDriverCommand, driverCommandLine, installAiMergeDrivers,
    outdatedDriverUpdate, setUpAiMergeDrivers,
} from '../aiMergeDriverSetup.js';
import {
    AI_MERGE_DRIVER_TITLES, aiMergeDriverNames, makeBuiltinMerger, MIN_MERGE_DRIVER_BUILDKIT, resolveMergeDriverBuildkit, versionAtLeast,
} from '../aiMergeDrivers.js';
import { getCurrentPlatform } from '../executableResolver.js';

const SANDBOX = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'ai-merge-setup-')));
const GLOBAL = path.join(SANDBOX, 'gitconfig');
fs.writeFileSync(GLOBAL, '[user]\n\tname = probe\n\temail = probe@example.invalid\n[init]\n\tdefaultBranch = main\n[core]\n\tautocrlf = false\n');
const envBefore = { g: process.env.GIT_CONFIG_GLOBAL, s: process.env.GIT_CONFIG_NOSYSTEM };
process.env.GIT_CONFIG_GLOBAL = GLOBAL;
process.env.GIT_CONFIG_NOSYSTEM = '1';
after(() => {
    if (envBefore.g === undefined) { delete process.env.GIT_CONFIG_GLOBAL; } else { process.env.GIT_CONFIG_GLOBAL = envBefore.g; }
    if (envBefore.s === undefined) { delete process.env.GIT_CONFIG_NOSYSTEM; } else { process.env.GIT_CONFIG_NOSYSTEM = envBefore.s; }
    fs.rmSync(SANDBOX, { recursive: true, force: true });
});

const EXT = path.join(__dirname, '..', '..', '..');
/** The real buildkit: the workspace's binaries layer, the PATH, or the extension's bundled copy. */
const BUILDKIT = resolveMergeDriverBuildkit({ workspaceRoot: path.resolve(EXT, '..', '..', '..'), extensionRoot: EXT }).binary;
const skip = BUILDKIT ? false : `no buildkit ${MIN_MERGE_DRIVER_BUILDKIT} or later (the binaries layer, the PATH, bin/)`;
const AI_MERGE_DRIVER_NAMES = aiMergeDriverNames();
const opts = { buildkit: BUILDKIT };
const git = (cwd: string, ...args: string[]): string => execFileSync('git', args, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });

describe('registering the _ai merge drivers', () => {
    test('MS-1: the command line and the states', () => {
        const line = driverCommandLine('ai-trail', '/ws/tom_binaries/tom/darwin-arm64/buildkit');
        assert.equal(line, '"/ws/tom_binaries/tom/darwin-arm64/buildkit" :merge-driver ai-trail %O %A %B %L %P');
        assert.equal(driverCommandLine('ai-trail', 'C:\\tom\\buildkit.exe'), '"C:/tom/buildkit.exe" :merge-driver ai-trail %O %A %B %L %P');
        assert.equal(classifyDriverCommand(undefined, 'ai-trail', line), 'missing');
        assert.equal(classifyDriverCommand(line, 'ai-trail', line), 'current');
        // Another buildkit's line (the fleet skills' `buildkit :merge-drivers --register` on this host): the same drivers.
        const other = '"/Users/u/repos/ws/tom_binaries/tom/darwin-arm64/buildkit" :merge-driver ai-trail %O %A %B %L %P';
        assert.equal(classifyDriverCommand(other, 'ai-trail', line, () => true), 'shared');
        assert.equal(classifyDriverCommand(other, 'ai-trail', undefined, () => true), 'shared', 'shared also when no buildkit fits here');
        assert.equal(classifyDriverCommand(other, 'ai-trail', line, () => false), 'outdated', 'its buildkit is gone');
        assert.equal(classifyDriverCommand(other, 'ai-yaml-smart', line, () => true), 'outdated', 'another driver');
        assert.equal(classifyDriverCommand('"C:/tom/buildkit.exe" :merge-driver ai-trail %O %A %B %L %P', 'ai-trail', line, () => true), 'shared', 'buildkit.exe');
        assert.equal(classifyDriverCommand('/opt/tom/buildkit :merge-driver ai-trail %O %A %B %L %P', 'ai-trail', line, () => true), 'shared', 'unquoted');
        assert.equal(classifyDriverCommand('"/x/notbuildkit" :merge-driver ai-trail %O %A %B %L %P', 'ai-trail', line, () => true), 'other', 'not a buildkit');
        // The fleet's Node bundle from tom_binaries (a host whose buildkit predates the drivers).
        const skills = '"/u/.nvm/node" "/ws/tom_binaries/merge_drivers/ai_merge_drivers.cjs" ai-trail %O %A %B %L %P';
        assert.equal(classifyDriverCommand(skills, 'ai-trail', line, () => true), 'shared');
        assert.equal(classifyDriverCommand(skills, 'ai-trail', line, () => false), 'outdated', 'its file is gone');
        assert.equal(classifyDriverCommand(skills, 'ai-yaml-smart', line, () => true), 'outdated', 'another driver');
        // What an older extension registered: its own copy of the bundle, its former CLI.
        assert.equal(classifyDriverCommand('ELECTRON_RUN_AS_NODE=1 "/c/Helper" "/ext/out/merge_drivers/ai_merge_drivers.cjs" ai-trail %O %A %B %L %P', 'ai-trail', line, () => true), 'outdated');
        assert.equal(classifyDriverCommand('"/n" "/old/out/utils/aiMergeDriverCli.js" ai-trail %O %A %B %L %P', 'ai-trail', line), 'outdated');
        assert.equal(classifyDriverCommand('python3 "/x/ai_merge_trail.py" %O %A %B %L %P', 'ai-trail', line), 'other');
    });

    test('MS-2: a fresh _ai, registered and bound', { skip }, () => {
        const ai = path.join(SANDBOX, 'ws1', '_ai');
        fs.mkdirSync(path.join(ai, 'quests'), { recursive: true });
        let r = checkAiMergeDrivers(ai, opts);
        assert.equal(r.repoRoot, undefined);
        assert.equal(AI_MERGE_DRIVER_NAMES.length, 6);
        assert.deepEqual(r.drivers.map((d) => d.state), AI_MERGE_DRIVER_NAMES.map(() => 'missing'));
        assert.deepEqual(r.unboundDrivers, AI_MERGE_DRIVER_NAMES);
        assert.throws(() => installAiMergeDrivers(ai, 'local', opts), /in no git repository/);
        git(ai, 'init', '-q');
        const done = setUpAiMergeDrivers(ai, 'local', opts);
        assert.deepEqual(done.drivers, AI_MERGE_DRIVER_NAMES);
        assert.equal(done.bound.length, 19);
        r = checkAiMergeDrivers(ai, opts);
        assert.equal(r.repoRoot && fs.realpathSync(r.repoRoot), fs.realpathSync(ai));
        assert.deepEqual(r.drivers.map((d) => [d.state, d.scope]), AI_MERGE_DRIVER_NAMES.map(() => ['current', 'local']));
        assert.deepEqual(r.unboundDrivers, []);
        assert.equal(r.ok, true);
        const attrs = fs.readFileSync(path.join(ai, '.gitattributes'), 'utf8');
        assert.match(attrs, /^quests\/\*\/history\/sessions\/\*\/live-trail\.md {2}merge=ai-trail$/m);
        assert.match(attrs, /^quests\/\*\/todos\*\.todo\.yaml {2}merge=ai-yaml-smart$/m);
        assert.match(attrs, /^quests\/\*\/overview\.\*\.md {2}merge=ai-md-sections$/m);
        assert.equal(git(ai, 'config', '--local', '--get', 'merge.ai-yaml-smart.name').trim(), 'AI state YAML smart merge');
        assert.deepEqual(setUpAiMergeDrivers(ai, 'local', opts), { drivers: [], bound: [] }, 'nothing registered or bound twice');
        assert.equal(fs.readFileSync(path.join(ai, '.gitattributes'), 'utf8'), attrs);
    });

    test('MS-3: the upgrade check', { skip }, () => {
        const ai = path.join(SANDBOX, 'ws1', '_ai');
        git(ai, 'config', '--local', 'merge.ai-trail.driver', 'ELECTRON_RUN_AS_NODE=1 "/c/Helper" "/old/ext/out/merge_drivers/ai_merge_drivers.cjs" ai-trail %O %A %B %L %P');
        let r = checkAiMergeDrivers(ai, opts);
        assert.equal(r.drivers.find((d) => d.driver === 'ai-trail')!.state, 'outdated');
        assert.equal(r.ok, false);
        assert.deepEqual(outdatedDriverUpdate(r), { scope: 'local', drivers: ['ai-trail'] });
        installAiMergeDrivers(ai, 'local', { ...opts, only: ['ai-trail'] });
        r = checkAiMergeDrivers(ai, opts);
        assert.equal(r.ok, true);
        assert.equal(outdatedDriverUpdate(r), undefined);
        // Set globally: another tool's command, an older install's, another buildkit's and the skills' bundle from tom_binaries.
        const other = path.join(SANDBOX, 'ws2', '_ai');
        fs.mkdirSync(other, { recursive: true });
        git(other, 'init', '-q');
        const otherBuildkit = path.join(SANDBOX, 'other', 'tom_binaries', 'tom', getCurrentPlatform(), 'buildkit');
        fs.mkdirSync(path.dirname(otherBuildkit), { recursive: true });
        fs.writeFileSync(otherBuildkit, '#!/bin/sh\n', { mode: 0o755 });
        const tomBinaries = path.join(SANDBOX, 'tom_binaries', 'merge_drivers', 'ai_merge_drivers.cjs');
        fs.mkdirSync(path.dirname(tomBinaries), { recursive: true });
        fs.writeFileSync(tomBinaries, '// the fleet\'s bundle\n');
        const fleet = (d: string): string => driverCommandLine(d as never, otherBuildkit);
        const skills = (d: string): string => `"/u/.nvm/node" "${tomBinaries}" ${d} %O %A %B %L %P`;
        for (const d of AI_MERGE_DRIVER_NAMES) { git(other, 'config', '--global', `merge.${d}.driver`, fleet(d)); }
        git(other, 'config', '--global', 'merge.ai-history-md.driver', skills('ai-history-md'));
        git(other, 'config', '--global', 'merge.ai-trail.driver', 'python3 "/x/ai_merge_trail.py" %O %A %B %L %P');
        git(other, 'config', '--global', 'merge.ai-yaml-smart.driver', '"/n" "/old/out/utils/aiMergeDriverCli.js" ai-yaml-smart %O %A %B %L %P');
        r = checkAiMergeDrivers(other, opts);
        assert.deepEqual(r.drivers.find((d) => d.driver === 'ai-trail'), { driver: 'ai-trail', state: 'other', command: 'python3 "/x/ai_merge_trail.py" %O %A %B %L %P', scope: 'global' });
        assert.deepEqual(r.drivers.find((d) => d.driver === 'ai-history-md'), { driver: 'ai-history-md', state: 'shared', command: skills('ai-history-md'), scope: 'global' }, 'the bundle from tom_binaries');
        assert.deepEqual(r.drivers.find((d) => d.driver === 'ai-md-sections'), { driver: 'ai-md-sections', state: 'shared', command: fleet('ai-md-sections'), scope: 'global' }, 'another buildkit');
        assert.deepEqual(outdatedDriverUpdate(r), { scope: 'global', drivers: ['ai-yaml-smart'] }, 'the fleet\'s registrations are left as they are');
        // Only the fleet's registrations (and the rules): ok, nothing to update, and the setup replaces none of them.
        git(other, 'config', '--global', 'merge.ai-trail.driver', fleet('ai-trail'));
        git(other, 'config', '--global', 'merge.ai-yaml-smart.driver', fleet('ai-yaml-smart'));
        fs.writeFileSync(path.join(other, '.gitattributes'), AI_MERGE_DRIVER_NAMES.map((d) => `x/${d}  merge=${d}`).join('\n') + '\n');
        r = checkAiMergeDrivers(other, opts);
        assert.deepEqual(r.drivers.map((d) => d.state), AI_MERGE_DRIVER_NAMES.map(() => 'shared'));
        assert.equal(r.ok, true);
        assert.equal(outdatedDriverUpdate(r), undefined);
        const ran: string[][] = [];
        assert.deepEqual(setUpAiMergeDrivers(other, 'global', { ...opts, runBuildkit: (_b, args) => { ran.push(args); } }), { drivers: [], bound: [] });
        assert.deepEqual(ran, [], 'nothing registered over the fleet\'s drivers');
        for (const d of AI_MERGE_DRIVER_NAMES) { git(other, 'config', '--global', '--unset', `merge.${d}.driver`); }
    });

    test('MS-4: git merges with them', { skip }, () => {
        const ai = path.join(SANDBOX, 'ws1', '_ai');
        const trailFile = path.join(ai, 'quests', 'q1', 'history', 'sessions', 'default', 'live-trail.md');
        const todoFile = path.join(ai, 'quests', 'q1', 'todos.q1.todo.yaml');
        fs.mkdirSync(path.dirname(trailFile), { recursive: true });
        const entry = (ts: string, b: string): string => `\n## \u{1F680} PROMPT ${ts} x\n\n${b}\n`;
        fs.writeFileSync(trailFile, '<!-- tom-ai live-trail -->\n' + entry('20261117_100000', 'base'));
        fs.writeFileSync(todoFile, 'todos:\n  - id: base\n    title: base\n');
        git(ai, 'add', '-A');
        git(ai, 'commit', '-qm', 'base');
        git(ai, 'checkout', '-qb', 'other');
        fs.appendFileSync(trailFile, entry('20261117_120000', 'theirsentry'));
        fs.appendFileSync(todoFile, '  - id: theirsentry\n    title: theirs\n');
        git(ai, 'commit', '-qam', 'theirs');
        git(ai, 'checkout', '-q', 'main');
        fs.appendFileSync(trailFile, entry('20261117_110000', 'oursentry'));
        fs.appendFileSync(todoFile, '  - id: oursentry\n    title: ours\n');
        git(ai, 'commit', '-qam', 'ours');
        git(ai, 'merge', '-q', '--no-edit', 'other');
        const trail = fs.readFileSync(trailFile, 'utf8');
        assert.ok(trail.indexOf('base') < trail.indexOf('oursentry') && trail.indexOf('oursentry') < trail.indexOf('theirsentry'), trail);
        assert.ok(!trail.includes('<<<<<<<'));
        const todos = fs.readFileSync(todoFile, 'utf8');
        for (const id of ['base', 'oursentry', 'theirsentry']) { assert.match(todos, new RegExp(`id: ${id}`)); }
    });

    test('MS-5: _ai a folder of a larger repository', { skip }, () => {
        const ws = path.join(SANDBOX, 'ws3');
        const ai = path.join(ws, '_ai');
        fs.mkdirSync(ai, { recursive: true });
        git(ws, 'init', '-q');
        const done = setUpAiMergeDrivers(ai, 'local', opts);
        assert.equal(done.bound.length, 19);
        assert.equal(fs.existsSync(path.join(ws, '.gitattributes')), false, 'the rules go to _ai/.gitattributes');
        assert.match(git(ws, 'check-attr', 'merge', '--', '_ai/quests/q/live-trail.md'), /merge: ai-trail/);
        assert.equal(checkAiMergeDrivers(ai, opts).ok, true);
    });

    test('MS-6: the global setup registers through buildkit', { skip }, () => {
        const ai = path.join(SANDBOX, 'ws4', '_ai');
        fs.mkdirSync(ai, { recursive: true });
        git(ai, 'init', '-q');
        const ran: Array<{ buildkit: string; args: string[] }> = [];
        const recorded = setUpAiMergeDrivers(ai, 'global', { ...opts, runBuildkit: (buildkit, args) => { ran.push({ buildkit, args }); } });
        assert.deepEqual(recorded.drivers, AI_MERGE_DRIVER_NAMES);
        assert.deepEqual(ran, [{ buildkit: BUILDKIT, args: [':merge-drivers', '--register', '--drivers', AI_MERGE_DRIVER_NAMES.join(',')] }]);
        // For real: buildkit writes the six lines into the global config (GIT_CONFIG_GLOBAL), each then this buildkit's.
        installAiMergeDrivers(ai, 'global', opts);
        const r = checkAiMergeDrivers(ai, opts);
        assert.deepEqual(r.drivers.map((d) => [d.state, d.scope]), AI_MERGE_DRIVER_NAMES.map(() => ['current', 'global']));
        assert.equal(r.ok, true);
        assert.equal(git(ai, 'config', '--global', '--get', 'merge.ai-trail.name').trim(), AI_MERGE_DRIVER_TITLES['ai-trail']);
        for (const d of AI_MERGE_DRIVER_NAMES) { git(ai, 'config', '--global', '--remove-section', `merge.${d}`); }
    });

    test('MS-7: the buildkit lookup and the migration merger', { skip }, () => {
        assert.deepEqual([versionAtLeast('1.103.0', '1.103.0'), versionAtLeast('1.110.2', '1.103.0'), versionAtLeast('1.102.9', '1.103.0'), versionAtLeast('2.0.0', '1.103.0')], [true, true, false, true]);
        // A workspace whose binaries layer holds an old buildkit: passed over for the extension's bundled copy.
        const platform = getCurrentPlatform();
        const ws = path.join(SANDBOX, 'lookup');
        const layer = path.join(ws, 'tom_binaries', 'tom', platform, 'buildkit');
        const ext = path.join(SANDBOX, 'ext');
        const bundled = path.join(ext, 'bin', platform, 'buildkit');
        for (const f of [layer, bundled]) { fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, '#!/bin/sh\n', { mode: 0o755 }); }
        const env = { PATH: '' }; // eslint-disable-line @typescript-eslint/naming-convention
        const version = (v: Record<string, string>) => (b: string): string | undefined => v[b];
        let found = resolveMergeDriverBuildkit({ workspaceRoot: ws, extensionRoot: ext, env, version: version({ [layer]: '1.102.0', [bundled]: '1.106.0' }) });
        assert.equal(found.binary, bundled);
        assert.match(found.searched.join('\n'), /BuildKit 1\.102\.0, before 1\.103\.0/);
        found = resolveMergeDriverBuildkit({ workspaceRoot: ws, extensionRoot: ext, env, version: version({ [layer]: '1.107.0', [bundled]: '1.106.0' }) });
        assert.equal(found.binary, layer, 'the workspace\'s own first');
        found = resolveMergeDriverBuildkit({ workspaceRoot: ws, extensionRoot: ext, env, version: version({}) });
        assert.equal(found.binary, undefined);
        // No buildkit fits: the setup refuses, the report says so (an existing registration is still read).
        const ai = path.join(SANDBOX, 'ws1', '_ai');
        assert.throws(() => installAiMergeDrivers(ai, 'local', { buildkit: '' }), /no buildkit 1\.103\.0 or later was found/);
        const none = checkAiMergeDrivers(ai, { buildkit: '' });
        assert.equal(none.buildkit, undefined);
        assert.ok(aiMergeDriverSummary(none).some((l) => /No buildkit 1\.103\.0 or later/.test(l)));
        // The migration's merger: two live trails, one block each, sorted by time.
        const block = (ts: string, body: string): string => `\n## \u{1F680} PROMPT ${ts} x\n\n${body}\n`;
        const target = path.join(SANDBOX, 'target.md');
        const legacy = path.join(SANDBOX, 'legacy.md');
        fs.writeFileSync(target, `<!-- tom-ai live-trail -->\n${block('20261202_110000', 'later')}`);
        fs.writeFileSync(legacy, `<!-- tom-ai live-trail -->\n${block('20261202_100000', 'earlier')}`);
        const merge = makeBuiltinMerger(BUILDKIT);
        const merged = merge('ai-trail', target, legacy) ?? '';
        assert.ok(merged.indexOf('earlier') >= 0 && merged.indexOf('earlier') < merged.indexOf('later'), merged);
        assert.match(fs.readFileSync(target, 'utf8'), /later/, 'the target is not written');
        assert.doesNotMatch(fs.readFileSync(target, 'utf8'), /earlier/);
        // A todo file: both sides' todos kept.
        const ours = path.join(SANDBOX, 'ours.todo.yaml');
        const theirs = path.join(SANDBOX, 'theirs.todo.yaml');
        fs.writeFileSync(ours, 'todos:\n  - id: a\n  - id: b\n');
        fs.writeFileSync(theirs, 'todos:\n  - id: a\n  - id: c\n');
        const todos = merge('ai-yaml-smart', ours, theirs) ?? '';
        for (const id of ['a', 'b', 'c']) { assert.match(todos, new RegExp(`id: ${id}`), todos); }
        // A side the driver cannot read: undefined (git would keep its markers).
        fs.writeFileSync(theirs, 'todos: [unclosed\n  - : :\n');
        assert.equal(merge('ai-yaml-smart', ours, theirs), undefined);
    });
});
