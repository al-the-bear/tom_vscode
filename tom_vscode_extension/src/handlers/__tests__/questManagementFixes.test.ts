/**
 * QUEST MANAGEMENT's `fixFlow` (handlers/questManagement-handler.ts) with a scripted dialog, on a fixture `_ai`.
 *
 *   QMF-1 Delete the folder of an untracked repo quest (a clone without a descriptor): the confirmation names
 *         the folder and its file count; declined: nothing deleted; confirmed: deleted
 *   QMF-2 Migrate to format version 11: the confirmation shows the migration's dry run; declined: nothing
 *         migrated; confirmed: migrated, no finding left; without the window's migration context refused
 *   QMF-3 a git-free fix goes through as before; a finding that is gone is refused; a git fix asked of
 *         questManagementAction is refused with where it is applied
 */

import test, { after, describe } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'child_process';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';

import { installVscodeStub } from '../../tools/__tests__/_vscode-stub.js';
const stubbed = installVscodeStub({ workspaceFolders: [os.tmpdir()] });

import { fixFlow, questManagementAction, questManagementState, type QuestDialog, type QuestManagementDeps } from '../questManagement-handler.js';
import { defaultGitRunner } from '../../utils/aiMergeDriverSetup.js';
import { defaultQuestRunners } from '../../utils/questCheckout.js';


const SANDBOX = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'quest-mgmt-fixes-')));
after(() => { stubbed.restore(); fs.rmSync(SANDBOX, { recursive: true, force: true }); });
const put = (file: string, text: string): void => { fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, text); };

const AI = path.join(SANDBOX, '_ai');
put(path.join(AI, '.gitignore'), 'queue/\n');
put(path.join(AI, 'quests', 'fq', 'overview.fq.md'), '# fq\n');
put(path.join(AI, 'quests', 'old', 'overview.old.md'), '# old\n');
put(path.join(AI, 'quests', 'old', 'quest-notes.old.md'), '# notes\n\nkeep me\n');
// An untracked repo quest: a clone, everything pushed, without a descriptor.
const git = (args: string[], cwd: string): string =>
    execFileSync('git', ['-c', 'user.name=Test', '-c', 'user.email=test@example.com', '-c', 'init.defaultBranch=main', ...args], { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
const STRAY_URL = path.join(SANDBOX, 'remotes', 'stray.git');
fs.mkdirSync(STRAY_URL, { recursive: true });
git(['init', '-q', '--bare'], STRAY_URL);
const STRAY = path.join(AI, 'quests', 'stray');
git(['clone', '-q', STRAY_URL, STRAY], SANDBOX);
put(path.join(STRAY, 'a.md'), 'a\n');
put(path.join(STRAY, 'b.md'), 'b\n');
put(path.join(STRAY, 'c', 'd.md'), 'd\n');
git(['add', '-A'], STRAY);
git(['commit', '-q', '-m', 'stray'], STRAY);
git(['push', '-q', 'origin', 'HEAD:main'], STRAY);

const deps: QuestManagementDeps = {
    aiRoot: () => AI, workspace: () => 'ws', workspaceRoot: () => SANDBOX, shortDescription: () => undefined,
    git: defaultGitRunner, runners: defaultQuestRunners,
    migration: () => ({ hostSlug: 'mbp', windowId: 'w-this', isAlive: (id) => id === 'w-this' }),
};

function scripted(answers: boolean[]): QuestDialog & { asked: Array<{ message: string; detail: string }> } {
    const queue = [...answers];
    const d = {
        asked: [] as Array<{ message: string; detail: string }>,
        pick: async () => undefined, pickMany: async () => undefined, input: async () => undefined,
        confirm: async (message: string, detail: string) => { d.asked.push({ message, detail }); return queue.shift() ?? false; },
        progress: <T>(_t: string, run: () => Promise<T>) => run(),
        info: async () => undefined, warn: () => undefined, openWindow: async () => undefined,
    };
    return d;
}

describe('QUEST MANAGEMENT: fixFlow', () => {
    test('QMF-1: Delete the folder', async () => {
        const declined = scripted([false]);
        assert.deepEqual(await fixFlow(deps, declined, { kind: 'unregisteredCheckout', quest: 'stray', fix: 'deleteFolder' }), {});
        assert.equal(declined.asked[0].message, 'Delete the folder quests/stray/?');
        assert.match(declined.asked[0].detail, /^It holds 3 files and has no descriptor\./);
        assert.ok(fs.existsSync(path.join(AI, 'quests', 'stray')), 'declined: kept');
        assert.deepEqual(await fixFlow(deps, scripted([true]), { kind: 'unregisteredCheckout', quest: 'stray', fix: 'deleteFolder' }), { message: 'Deleted quests/stray/ (3 files).' });
        assert.equal(fs.existsSync(path.join(AI, 'quests', 'stray')), false);
    });

    test('QMF-2: Migrate to format version 11', async () => {
        assert.ok(questManagementState(deps).findings.some((f) => f.kind === 'oldFormat' && f.quest === 'old' && f.fixLabels.some((l) => l.label === 'Migrate to format version 11…')));
        const declined = scripted([false]);
        assert.deepEqual(await fixFlow(deps, declined, { kind: 'oldFormat', quest: 'old', fix: 'migrateFormat' }), {});
        assert.equal(declined.asked[0].message, 'Migrate old to format version 11?');
        assert.match(declined.asked[0].detail, /^The migration's dry run for old:\nold · notes: /m);
        assert.ok(fs.existsSync(path.join(AI, 'quests', 'old', 'quest-notes.old.md')), 'declined: nothing migrated');
        assert.deepEqual(await fixFlow({ ...deps, migration: undefined }, scripted([]), { kind: 'oldFormat', quest: 'old', fix: 'migrateFormat' }),
            { error: 'The format migration needs this window: it is not available here.' });
        const r = await fixFlow(deps, scripted([true]), { kind: 'oldFormat', quest: 'old', fix: 'migrateFormat' });
        assert.match(r.message ?? '', /^Migrated old to format version 11/);
        assert.match(fs.readFileSync(path.join(AI, 'quests', 'old', 'notes', 'quest-notes.md'), 'utf8'), /keep me/);
        assert.equal(questManagementState(deps).findings.some((f) => f.kind === 'oldFormat'), false);
    });

    test('QMF-3: the other fixes', async () => {
        fs.writeFileSync(path.join(AI, '.gitignore'), 'queue/\n# >>> QUEST MANAGEMENT: the folders of the repo-based quests (generated from _ai/quest_repos/; do not edit)\nquests/gone/\n# <<< QUEST MANAGEMENT\n');
        assert.deepEqual(await fixFlow(deps, scripted([]), { kind: 'ignoreBlock', fix: 'rewriteIgnore' }), { message: 'Rewrote the generated block of _ai/.gitignore.' });
        put(path.join(AI, 'quests', 'late', 'x.md'), 'x\n');
        assert.deepEqual(await fixFlow(deps, scripted([]), { kind: 'unregisteredCheckout', quest: 'late', fix: 'deleteFolder' }),
            { error: 'That finding is gone or has no such fix any more: the check ran again.' }, 'a plain folder is a quest: nothing to delete');
        assert.deepEqual(questManagementAction(deps, { type: 'fix', kind: 'unregisteredCheckout', quest: 'late', fix: 'deleteFolder' }),
            { error: 'Delete the folder… runs git: fixFlow applies it.' });
    });
});
