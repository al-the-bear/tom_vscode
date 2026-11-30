/**
 * QUEST MANAGEMENT's Status / Pull / Push, Set up this machine and Remove (handlers/questManagement-handler.ts
 * `syncFlow`, `setUpFlow`, `removeFlow`) with a scripted dialog, on a fixture `_ai` whose quests were made by a
 * second fixture `_ai` (local bare repositories).
 *
 *   QMS-1 Set up this machine: nothing missing said so; the missing quests named in the confirmation; declined:
 *         nothing made; accepted: each quest's outcome
 *   QMS-2 Status / Pull / Push: a summary line, each quest's outcome; a failure in the summary as the view's error;
 *         no selection refused
 *   QMS-3 Remove: from this workspace unpicks; from this machine asks first (declined: nothing), then removes or
 *         refuses per quest
 *   QMS-4 the view: each row carries its last outcome; the page shows it and its buttons post the selection
 */

/* eslint-disable @typescript-eslint/naming-convention -- environment variables */
import test, { after, describe } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'child_process';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { JSDOM } from 'jsdom';

import { installVscodeStub } from '../../tools/__tests__/_vscode-stub.js';
const stubbed = installVscodeStub({ workspaceFolders: [os.tmpdir()] });

import {
    questManagementState, removeFlow, setUpFlow, syncFlow, type QuestDialog, type QuestManagementDeps, type QuestPickItem,
} from '../questManagement-handler.js';
import { defaultGitRunner } from '../../utils/aiMergeDriverSetup.js';
import { commandRunner, newMultiQuest, newRepoQuest, type QuestRunners } from '../../utils/questCheckout.js';
import { questFolder, readQuestPicks, writeQuestRegistry } from '../../utils/questRegistry.js';

const EXT = path.resolve(__dirname, '..', '..', '..');
const SANDBOX = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'quest-mgmt-sync-')));
after(() => { stubbed.restore(); fs.rmSync(SANDBOX, { recursive: true, force: true }); });

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Json = any;
const ENV: NodeJS.ProcessEnv = {
    ...process.env,
    GIT_AUTHOR_NAME: 'Test', GIT_AUTHOR_EMAIL: 'test@example.com', GIT_COMMITTER_NAME: 'Test', GIT_COMMITTER_EMAIL: 'test@example.com',
    GIT_CONFIG_COUNT: '1', GIT_CONFIG_KEY_0: 'init.defaultBranch', GIT_CONFIG_VALUE_0: 'main',
};
const git = (args: string[], cwd: string): string => execFileSync('git', args, { cwd, encoding: 'utf8', env: ENV, stdio: ['ignore', 'pipe', 'pipe'] });
const runners: QuestRunners = { git: commandRunner('git', ENV), gh: async () => '' };
const put = (file: string, text: string): void => { fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, text); };

function machine(name: string): string {
    const ai = path.join(SANDBOX, name, '_ai');
    put(path.join(ai, '.gitignore'), 'quests/*/quest_refresh.*.md\n');
    put(path.join(ai, 'quests', 'fq', 'overview.fq.md'), '# fq\n');
    writeQuestRegistry(ai, { quests: [{ id: 'fq', type: 'folder' }], repos: {} });
    return ai;
}
function remote(name: string): string {
    const bare = path.join(SANDBOX, 'remotes', `${name}.git`);
    fs.mkdirSync(bare, { recursive: true });
    git(['init', '-q', '--bare', '-b', 'main'], bare);
    return bare;
}

const A = machine('a');
const B = machine('b');
const ready = (async () => {
    await newRepoQuest(A, { id: 'rq', name: 'RQ', url: remote('quest_rq') }, runners);
    await newMultiQuest(A, { id: 'mq', name: 'MQ', repo: 'team', url: remote('team') }, runners);
    fs.copyFileSync(path.join(A, 'quests.yaml'), path.join(B, 'quests.yaml'));
})();
const deps: QuestManagementDeps = { aiRoot: () => B, workspace: () => 'ws', workspaceRoot: () => path.dirname(B), shortDescription: () => undefined, git: defaultGitRunner, runners };

function scripted(answers: Array<string | boolean | undefined>): QuestDialog & { asked: string[]; details: string[] } {
    const queue = [...answers];
    const d = {
        asked: [] as string[], details: [] as string[],
        pick: async (_items: QuestPickItem[], title: string) => { d.asked.push(title); return queue.shift() as string | undefined; },
        pickMany: async () => undefined,
        input: async () => undefined,
        confirm: async (message: string, detail: string) => { d.asked.push(message); d.details.push(detail); return queue.shift() as boolean; },
        progress: <T>(_t: string, run: () => Promise<T>) => run(),
        info: async () => undefined,
        warn: () => undefined,
        openWindow: async () => undefined,
    };
    return d;
}

describe('QUEST MANAGEMENT: Status / Pull / Push, Set up, Remove', () => {
    test('QMS-1: Set up this machine', async () => {
        await ready;
        const declined = scripted([false]);
        assert.deepEqual(await setUpFlow(deps, declined), {});
        assert.deepEqual(declined.asked, ['Set up 2 quests on this machine?']);
        assert.equal(declined.details[0], 'Checked out here: mq (worktree of team), rq (clone).');
        assert.equal(fs.existsSync(questFolder(B, 'rq')), false, 'declined: nothing made');
        const r = await setUpFlow(deps, scripted([true]));
        assert.equal(r.message, 'Set up this machine: 2 of 2 quests done.');
        assert.deepEqual(r.outcomes?.map((o) => [o.id, o.ok]), [['mq', true], ['rq', true]]);
        assert.deepEqual(await setUpFlow(deps, scripted([])), { message: 'Set up this machine: every repo-based quest this workspace picks is checked out here.' });
    });

    test('QMS-2: Status / Pull / Push', async () => {
        await ready;
        put(path.join(questFolder(A, 'rq'), 'n.md'), 'new\n');
        git(['add', '-A'], questFolder(A, 'rq'));
        git(['commit', '-q', '-m', 'n'], questFolder(A, 'rq'));
        git(['push', '-q'], questFolder(A, 'rq'));
        const status = await syncFlow(deps, scripted([]), 'status', ['rq', 'mq']);
        assert.equal(status.message, 'Status: 2 of 2 quests done.');
        assert.equal(status.outcomes?.find((o) => o.id === 'rq')?.message, 'clean, ↑0 ↓1 against origin/main');
        const pull = await syncFlow(deps, scripted([]), 'pull', ['rq']);
        assert.equal(pull.message, 'Pull: 1 of 1 quest done.');
        assert.ok(fs.existsSync(path.join(questFolder(B, 'rq'), 'n.md')));
        const push = await syncFlow(deps, scripted([]), 'push', ['rq', 'fq']);
        assert.equal(push.error, 'Push: 1 of 2 quests done — fq: a folder quest: it goes with _ai');
        assert.deepEqual(await syncFlow(deps, scripted([]), 'status', []), { error: 'Select the quests first.' });
    });

    test('QMS-3: Remove', async () => {
        await ready;
        setQuestsPickedAll();
        const fromWs = await removeFlow(deps, scripted(['workspace']), ['mq']);
        assert.match(fromWs.message ?? '', /^Unpicked mq: ws picks 2 quests\.$/);
        assert.ok(!readQuestPicks(B, 'ws', []).picked.includes('mq'));
        assert.ok(fs.existsSync(questFolder(B, 'mq')), 'from the workspace: the checkout stays');

        const declined = scripted(['machine', false]);
        assert.deepEqual(await removeFlow(deps, declined, ['rq']), {});
        assert.equal(declined.asked[1], 'Remove rq from this machine?');
        assert.match(declined.details[0], /machine-local files .*Nothing is deleted in git/);
        assert.ok(fs.existsSync(questFolder(B, 'rq')));

        put(path.join(questFolder(B, 'mq'), 'untracked.md'), 'x\n');
        const r = await removeFlow(deps, scripted(['machine', true]), ['rq', 'mq']);
        assert.equal(r.error, 'Remove from this machine: 1 of 2 quests done — mq: not removed: it holds 1 uncommitted change or untracked file');
        assert.equal(fs.existsSync(questFolder(B, 'rq')), false);
        assert.ok(fs.existsSync(questFolder(B, 'mq')));
    });

    test('QMS-4: the outcomes in the view', async () => {
        await ready;
        const s = questManagementState(deps, 'Done.', undefined, new Map([['mq', { ok: false, message: 'not removed: x' }]]));
        assert.deepEqual(s.quests.find((q) => q.id === 'mq')?.outcome, { ok: false, message: 'not removed: x' });
        assert.equal(s.quests.find((q) => q.id === 'fq')?.outcome, undefined);
        const read = (f: string): string => fs.readFileSync(path.join(EXT, 'media', 'questManagement', f), 'utf8');
        const html = read('index.html').replace(/<script[\s\S]*?<\/script>/g, '').replace(/\{\{[a-zA-Z]+\}\}/g, '');
        const w = new JSDOM(html, { runScripts: 'outside-only' }).window as Json;
        const posted: Json[] = [];
        w.acquireVsCodeApi = () => ({ postMessage: (m: Json) => posted.push(JSON.parse(JSON.stringify(m))), setState: () => undefined, getState: () => ({}) });
        w.__INIT__ = {};
        w.eval(read('main.js'));
        w.dispatchEvent(new w.MessageEvent('message', { data: { type: 'state', state: s } }));
        const line = w.document.querySelector('.outcome[data-outcome="mq"]');
        assert.equal(line.className, 'outcome failed');
        assert.equal(line.textContent.trim(), 'not removed: x');
        const box = w.document.querySelector('.sel[data-id="mq"]');
        box.checked = true;
        box.dispatchEvent(new w.Event('change', { bubbles: true }));
        for (const action of ['status', 'pull', 'push', 'remove']) {
            w.document.querySelector(`button[data-action="${action}"]`).click();
            assert.deepEqual(posted.at(-1), { type: action, ids: ['mq'] });
        }
        w.document.querySelector('button[data-action="setUp"]').click();
        assert.deepEqual(posted.at(-1), { type: 'setUp' });
        w.close();
    });
});

/** Give workspace ws a pick list of every quest. */
function setQuestsPickedAll(): void {
    put(path.join(B, 'workspaces', 'ws.yaml'), 'quests:\n  - fq\n  - rq\n  - mq\n');
}
