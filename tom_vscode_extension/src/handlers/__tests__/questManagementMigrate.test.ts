/**
 * QUEST MANAGEMENT's Migrate… (handlers/questManagement-handler.ts `migrateFlow`) with a scripted dialog, on a
 * fixture `_ai` git repository and local bare repositories.
 *
 *   QMM-1 a single-quest repository each: the repository asked per quest, the confirmation naming the targets;
 *         declined: nothing migrated; confirmed: the outcomes
 *   QMM-2 one multi-quest repository (another repository by URL and name): migrated, registered with it
 *   QMM-3 a cancel at the first question makes nothing; no selection refused; the page's button posts the selection
 */

/* eslint-disable @typescript-eslint/naming-convention -- environment variables and file names */
import test, { after, describe } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'child_process';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { JSDOM } from 'jsdom';

import { installVscodeStub } from '../../tools/__tests__/_vscode-stub.js';
const stubbed = installVscodeStub({ workspaceFolders: [os.tmpdir()] });

import { migrateFlow, type QuestDialog, type QuestManagementDeps, type QuestPickItem } from '../questManagement-handler.js';
import { defaultGitRunner } from '../../utils/aiMergeDriverSetup.js';
import { commandRunner, type QuestRunners } from '../../utils/questCheckout.js';
import { readQuestRegistry } from '../../utils/questRegistry.js';

const EXT = path.resolve(__dirname, '..', '..', '..');
const SANDBOX = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'quest-mgmt-migrate-')));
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

const AI = path.join(SANDBOX, '_ai');
put(path.join(AI, '.gitignore'), 'quests/*/quest_refresh.*.md\n');
put(path.join(AI, 'quests.yaml'), 'quests:\n  - { id: qa, type: folder }\n  - { id: qb, type: folder }\n  - { id: qc, type: folder }\n');
for (const q of ['qa', 'qb', 'qc']) { put(path.join(AI, 'quests', q, `overview.${q}.md`), `# ${q}\n`); }
git(['init', '-q', '-b', 'main'], AI);
git(['add', '-A'], AI);
git(['commit', '-q', '-m', 'start'], AI);
function remote(name: string): string {
    const bare = path.join(SANDBOX, 'remotes', `${name}.git`);
    fs.mkdirSync(bare, { recursive: true });
    git(['init', '-q', '--bare', '-b', 'main'], bare);
    return bare;
}
const deps: QuestManagementDeps = {
    aiRoot: () => AI, workspace: () => 'ws', workspaceRoot: () => SANDBOX, shortDescription: () => undefined,
    git: defaultGitRunner, runners, scratchDir: () => path.join(SANDBOX, 'ztmp'),
};

function scripted(answers: Array<string | boolean | undefined>): QuestDialog & { asked: string[]; details: string[] } {
    const queue = [...answers];
    const d = {
        asked: [] as string[], details: [] as string[],
        pick: async (_items: QuestPickItem[], title: string) => { d.asked.push(title); return queue.shift() as string | undefined; },
        pickMany: async () => undefined,
        input: async (o: { title: string; value?: string }) => { d.asked.push(o.title); return queue.shift() as string | undefined; },
        confirm: async (message: string, detail: string) => { d.asked.push(message); d.details.push(detail); return queue.shift() as boolean; },
        progress: <T>(_t: string, run: () => Promise<T>) => run(),
        info: async () => undefined, warn: () => undefined, openWindow: async () => undefined,
    };
    return d;
}

describe('QUEST MANAGEMENT: Migrate…', () => {
    test('QMM-1: a single-quest repository each', async () => {
        const ua = remote('quest_qa');
        const declined = scripted(['repo', 'url', ua, false]);
        assert.deepEqual(await migrateFlow(deps, declined, ['qa']), {});
        assert.deepEqual(declined.asked, ['Migrate qa into', 'Migrate qa: its repository', 'Migrate qa: the repository\'s URL', 'Migrate 1 folder quest into repositories?']);
        assert.match(declined.details[0], new RegExp(`^qa → ${ua.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\.`));
        assert.match(declined.details[0], /git filter-repo/);
        assert.equal(readQuestRegistry(AI).registry.quests.find((q) => q.id === 'qa')?.type, 'folder', 'declined: nothing migrated');
        const r = await migrateFlow(deps, scripted(['repo', 'url', ua, true]), ['qa']);
        assert.equal(r.message, 'Migrate: 1 of 1 quest done.');
        assert.deepEqual(readQuestRegistry(AI).registry.quests.find((q) => q.id === 'qa'), { id: 'qa', type: 'repo', url: ua, branch: 'main' });
    });

    test('QMM-2: one multi-quest repository', async () => {
        const url = remote('team');
        const r = await migrateFlow(deps, scripted(['multi', 'url', url, 'team', true]), ['qb', 'qc']);
        assert.equal(r.message, 'Migrate: 2 of 2 quests done.');
        const reg = readQuestRegistry(AI).registry;
        assert.deepEqual(reg.repos, { team: { url } });
        assert.deepEqual(reg.quests.filter((q) => q.type === 'multi').map((q) => q.id), ['qb', 'qc']);
        assert.deepEqual(git(['for-each-ref', '--format=%(refname:short)', 'refs/heads'], url).trim().split('\n').sort(), ['main', 'quest/qb', 'quest/qc']);
    });

    test('QMM-3: cancels, no selection, the button', async () => {
        assert.deepEqual(await migrateFlow(deps, scripted([undefined]), ['qa']), {});
        assert.deepEqual(await migrateFlow(deps, scripted([]), []), { error: 'Select the folder quests first.' });
        const read = (f: string): string => fs.readFileSync(path.join(EXT, 'media', 'questManagement', f), 'utf8');
        const html = read('index.html').replace(/<script[\s\S]*?<\/script>/g, '').replace(/\{\{[a-zA-Z]+\}\}/g, '');
        const w = new JSDOM(html, { runScripts: 'outside-only' }).window as Json;
        const posted: Json[] = [];
        w.acquireVsCodeApi = () => ({ postMessage: (m: Json) => posted.push(JSON.parse(JSON.stringify(m))), setState: () => undefined, getState: () => ({ selected: ['qa'] }) });
        w.__INIT__ = {};
        w.eval(read('main.js'));
        w.dispatchEvent(new w.MessageEvent('message', { data: { type: 'state', state: { available: true, quests: [{ id: 'qa', type: 'folder', registered: true, picked: true, state: { kind: 'here' } }], findings: [] } } }));
        w.document.querySelector('button[data-action="migrate"]').click();
        assert.deepEqual(posted.at(-1), { type: 'migrate', ids: ['qa'] });
        w.close();
    });
});
