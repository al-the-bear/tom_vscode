/**
 * Registering the `_ai` merge drivers the extension carries (the tom_binaries bundle in out/merge_drivers/) in git
 * and checking them (utils/aiMergeDriverSetup.ts, vscimpb142c, vscimpb152aaa), with a real git and a scratch global
 * config (GIT_CONFIG_GLOBAL).
 *
 *   MS-1 the command line: VS Code's own Node (ELECTRON_RUN_AS_NODE) or this Node, the bundle in out/merge_drivers/;
 *        states missing / current / shared (the same bundle from a tom_binaries/merge_drivers/ that is there, for
 *        the same driver: the fleet skills' registration) / outdated (another folder or Node, a former extension's
 *        aiMergeDriverCli.js, a tom_binaries bundle that is gone or names another driver) / other (another tool's)
 *   MS-2 a fresh `_ai`: no repository, nothing registered, nothing bound; registered for the repository and
 *        bound: all six drivers current (local), `_ai/.gitattributes` holds the rules, ok; registering again
 *        binds nothing twice
 *   MS-3 the upgrade check: a driver of an older install is outdated and offered for an update where it is set;
 *        the skills' registration from tom_binaries is the same drivers (ok, not offered); another tool's is not
 *        offered
 *   MS-4 git merges with them: two branches each add a live-trail entry and a todo; `git merge` keeps both
 *   MS-5 `_ai` a folder of a larger repository: the rules in `_ai/.gitattributes` apply (git check-attr)
 */

import test, { after, describe } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'child_process';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';

import {
    checkAiMergeDrivers, classifyDriverCommand, driverCommandLine, installAiMergeDrivers, nodeCommandForGit,
    outdatedDriverUpdate, setUpAiMergeDrivers,
} from '../aiMergeDriverSetup.js';
import { aiMergeDriverNames, aiMergeDriversBundlePath } from '../aiMergeDriversBundle.js';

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

const CLI = aiMergeDriversBundlePath();
const AI_MERGE_DRIVER_NAMES = aiMergeDriverNames();
const NODE = nodeCommandForGit(process.execPath, false);
const opts = { cli: CLI, node: NODE };
const git = (cwd: string, ...args: string[]): string => execFileSync('git', args, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });

describe('registering the _ai merge drivers', () => {
    test('MS-1: the command line and the states', () => {
        assert.equal(nodeCommandForGit('/Applications/Code.app/Helper', true), 'ELECTRON_RUN_AS_NODE=1 "/Applications/Code.app/Helper"');
        assert.equal(nodeCommandForGit('C:\\node\\node.exe', false), '"C:/node/node.exe"');
        assert.ok(CLI.endsWith(path.join('out', 'merge_drivers', 'ai_merge_drivers.cjs')), CLI);
        const line = driverCommandLine('ai-trail', '/ext/out/merge_drivers/ai_merge_drivers.cjs', '"/n"');
        assert.equal(line, '"/n" "/ext/out/merge_drivers/ai_merge_drivers.cjs" ai-trail %O %A %B %L %P');
        assert.equal(classifyDriverCommand(undefined, line), 'missing');
        assert.equal(classifyDriverCommand(line, line), 'current');
        assert.equal(classifyDriverCommand('"/n" "/old/out/merge_drivers/ai_merge_drivers.cjs" ai-trail %O %A %B %L %P', line), 'outdated', 'an older install');
        assert.equal(classifyDriverCommand('"/n" "/old/out/utils/aiMergeDriverCli.js" ai-trail %O %A %B %L %P', line), 'outdated', 'a former extension\'s own CLI');
        // The fleet skills' registration: the same bundle from tom_binaries, while it is there and for the same driver.
        const skills = '"/u/.nvm/node" "/ws/tom_binaries/merge_drivers/ai_merge_drivers.cjs" ai-trail %O %A %B %L %P';
        assert.equal(classifyDriverCommand(skills, line, () => true), 'shared');
        assert.equal(classifyDriverCommand(skills, line, () => false), 'outdated', 'its file is gone');
        assert.equal(classifyDriverCommand(skills.replace(' ai-trail ', ' ai-yaml-smart '), line, () => true), 'outdated', 'another driver');
        assert.equal(classifyDriverCommand('python3 "/x/ai_merge_trail.py" %O %A %B %L %P', line), 'other');
    });

    test('MS-2: a fresh _ai, registered and bound', () => {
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
        assert.deepEqual(setUpAiMergeDrivers(ai, 'local', opts).bound, [], 'nothing bound twice');
        assert.equal(fs.readFileSync(path.join(ai, '.gitattributes'), 'utf8'), attrs);
    });

    test('MS-3: the upgrade check', () => {
        const ai = path.join(SANDBOX, 'ws1', '_ai');
        git(ai, 'config', '--local', 'merge.ai-trail.driver', driverCommandLine('ai-trail', '/old/ext/out/utils/aiMergeDriverCli.js', NODE));
        let r = checkAiMergeDrivers(ai, opts);
        assert.equal(r.drivers.find((d) => d.driver === 'ai-trail')!.state, 'outdated');
        assert.equal(r.ok, false);
        assert.deepEqual(outdatedDriverUpdate(r), { scope: 'local', drivers: ['ai-trail'] });
        installAiMergeDrivers(ai, 'local', { ...opts, only: ['ai-trail'] });
        r = checkAiMergeDrivers(ai, opts);
        assert.equal(r.ok, true);
        assert.equal(outdatedDriverUpdate(r), undefined);
        // Set globally: another tool's command, an older install's, and the al_the_bear skills' bundle from tom_binaries.
        const other = path.join(SANDBOX, 'ws2', '_ai');
        fs.mkdirSync(other, { recursive: true });
        git(other, 'init', '-q');
        const tomBinaries = path.join(SANDBOX, 'tom_binaries', 'merge_drivers', 'ai_merge_drivers.cjs');
        fs.mkdirSync(path.dirname(tomBinaries), { recursive: true });
        fs.copyFileSync(CLI, tomBinaries);
        const skills = (d: string): string => `"/u/.nvm/node" "${tomBinaries}" ${d} %O %A %B %L %P`;
        for (const d of AI_MERGE_DRIVER_NAMES) { git(other, 'config', '--global', `merge.${d}.driver`, skills(d)); }
        git(other, 'config', '--global', 'merge.ai-trail.driver', 'python3 "/x/ai_merge_trail.py" %O %A %B %L %P');
        git(other, 'config', '--global', 'merge.ai-yaml-smart.driver', driverCommandLine('ai-yaml-smart', '/old/out/utils/aiMergeDriverCli.js', NODE));
        r = checkAiMergeDrivers(other, opts);
        assert.deepEqual(r.drivers.find((d) => d.driver === 'ai-trail'), { driver: 'ai-trail', state: 'other', command: 'python3 "/x/ai_merge_trail.py" %O %A %B %L %P', scope: 'global' });
        assert.deepEqual(r.drivers.find((d) => d.driver === 'ai-history-md'), { driver: 'ai-history-md', state: 'shared', command: skills('ai-history-md'), scope: 'global' }, 'the same drivers');
        assert.deepEqual(outdatedDriverUpdate(r), { scope: 'global', drivers: ['ai-yaml-smart'] }, 'the skills\' registration is left as it is');
        // Only the skills' registration (and the rules): ok, nothing to update.
        git(other, 'config', '--global', 'merge.ai-trail.driver', skills('ai-trail'));
        git(other, 'config', '--global', 'merge.ai-yaml-smart.driver', skills('ai-yaml-smart'));
        fs.writeFileSync(path.join(other, '.gitattributes'), AI_MERGE_DRIVER_NAMES.map((d) => `x/${d}  merge=${d}`).join('\n') + '\n');
        r = checkAiMergeDrivers(other, opts);
        assert.deepEqual(r.drivers.map((d) => d.state), AI_MERGE_DRIVER_NAMES.map(() => 'shared'));
        assert.equal(r.ok, true);
        assert.equal(outdatedDriverUpdate(r), undefined);
        for (const d of AI_MERGE_DRIVER_NAMES) { git(other, 'config', '--global', '--unset', `merge.${d}.driver`); }
    });

    test('MS-4: git merges with them', () => {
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

    test('MS-5: _ai a folder of a larger repository', () => {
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
});
