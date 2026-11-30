/**
 * QUEST MANAGEMENT's New quest and Add quest flows (handlers/questManagement-handler.ts `newQuestFlow`,
 * `addQuestFlow`) with a scripted dialog, on fixture `_ai` folders with local bare repositories;
 * `git@github.com:` is mapped onto `<sandbox>/github/` and the fake `gh` creates repositories there.
 *
 *   QF-1 New quest › folder: the questions in order, the name defaulted, the quest made and registered; the
 *        quest window offered and opened
 *   QF-2 New quest › single-quest repo, an existing URL and a branch
 *   QF-3 New quest › single-quest repo, a new GitHub repository: the owner of _ai's remote offered, the name
 *        quest_<id>, the confirmation; declined: nothing made, no gh call
 *   QF-4 New quest › multi-quest repo: another repository (URL, its name), then the same one picked from
 *        quests.yaml
 *   QF-5 Add quest › single-quest repo: URL, branch, the id offered from the URL
 *   QF-6 Add quest › multi-quest repo: the quest/* branches not here listed, two picked and added
 *   QF-7 the id is checked as it is typed (an existing folder, a registered id); a cancel at any question makes
 *        nothing; a failing action comes back as the view's error
 *   QF-8 the page: New quest and Add quest post their messages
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
    OPEN_QUEST_WINDOW, addQuestFlow, newQuestFlow, questIdFromUrl,
    type QuestDialog, type QuestManagementDeps, type QuestPickItem,
} from '../questManagement-handler.js';
import { defaultGitRunner } from '../../utils/aiMergeDriverSetup.js';
import { commandRunner, newMultiQuest, type QuestRunners } from '../../utils/questCheckout.js';
import { questFolder, readQuestRegistry, writeQuestRegistry } from '../../utils/questRegistry.js';

const EXT = path.resolve(__dirname, '..', '..', '..');
const SANDBOX = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'quest-flows-')));
after(() => { stubbed.restore(); fs.rmSync(SANDBOX, { recursive: true, force: true }); });
const GITHUB = path.join(SANDBOX, 'github');

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Json = any;
const ENV: NodeJS.ProcessEnv = {
    ...process.env,
    GIT_AUTHOR_NAME: 'Test', GIT_AUTHOR_EMAIL: 'test@example.com', GIT_COMMITTER_NAME: 'Test', GIT_COMMITTER_EMAIL: 'test@example.com',
    GIT_CONFIG_COUNT: '2',
    GIT_CONFIG_KEY_0: `url.file://${GITHUB}/.insteadOf`, GIT_CONFIG_VALUE_0: 'git@github.com:',
    GIT_CONFIG_KEY_1: 'init.defaultBranch', GIT_CONFIG_VALUE_1: 'main',
};
const gitSync = (args: string[], cwd: string): string => execFileSync('git', args, { cwd, encoding: 'utf8', env: ENV, stdio: ['ignore', 'pipe', 'pipe'] });
const ghCalls: string[][] = [];
const runners: QuestRunners = {
    git: commandRunner('git', ENV),
    gh: async (args) => {
        ghCalls.push(args);
        if (args[0] === 'repo' && args[1] === 'create') {
            const bare = path.join(GITHUB, `${args[2]}.git`);
            fs.mkdirSync(bare, { recursive: true });
            gitSync(['init', '-q', '--bare', '-b', 'main'], bare);
        }
        return '';
    },
};
const put = (file: string, text: string): void => { fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, text); };

let n = 0;
/** A fresh fixture `_ai` (quest rules, a registry, `origin` of owner al-the-bear) and its deps. */
function fixture(): { ai: string; deps: QuestManagementDeps } {
    const ai = path.join(SANDBOX, `ai${++n}`, '_ai');
    put(path.join(ai, '.gitattributes'), 'quests/*/overview.*.md merge=ai-md-sections\n');
    put(path.join(ai, '.gitignore'), 'quests/*/quest_refresh.*.md\n');
    put(path.join(ai, 'quests', 'existing', 'overview.existing.md'), '# existing\n');
    gitSync(['init', '-q'], ai);
    gitSync(['remote', 'add', 'origin', 'git@github.com:al-the-bear/tom_agent_state.git'], ai);
    writeQuestRegistry(ai, { quests: [{ id: 'existing', type: 'folder' }], repos: {} });
    return { ai, deps: { aiRoot: () => ai, workspace: () => 'ws', workspaceRoot: () => path.dirname(ai), shortDescription: () => undefined, git: defaultGitRunner, runners } };
}
function remote(name: string): string {
    const bare = path.join(SANDBOX, 'remotes', `${name}.git`);
    fs.mkdirSync(bare, { recursive: true });
    gitSync(['init', '-q', '--bare', '-b', 'main'], bare);
    return bare;
}

/** Take the value an input box offers. */
const DEFAULT = Symbol('default');
type Answer = string | string[] | boolean | typeof DEFAULT | undefined;

/** A dialog answering from a script, in order; it records what was asked and checks every typed value. */
function scripted(answers: Answer[], infoAnswer?: string): QuestDialog & { asked: string[]; offered: QuestPickItem[][]; infos: Array<{ message: string; buttons: string[] }>; opened: string[] } {
    const queue = [...answers];
    const next = (what: string): Answer => {
        if (!queue.length) { throw new Error(`asked "${what}" with no answer left`); }
        return queue.shift();
    };
    const d = {
        asked: [] as string[], offered: [] as QuestPickItem[][], infos: [] as Array<{ message: string; buttons: string[] }>, opened: [] as string[],
        pick: async (items: QuestPickItem[], title: string) => { d.asked.push(title); d.offered.push(items); return next(title) as string | undefined; },
        pickMany: async (items: QuestPickItem[], title: string) => { d.asked.push(title); d.offered.push(items); return next(title) as string[] | undefined; },
        input: async (o: { title: string; value?: string; validate?: (v: string) => string | undefined }) => {
            d.asked.push(o.title);
            const a = next(o.title);
            const value = a === DEFAULT ? o.value ?? '' : a as string | undefined;
            if (value !== undefined && o.validate) {
                const problem = o.validate(value);
                if (problem) { throw new Error(`"${value}" refused by ${o.title}: ${problem}`); }
            }
            return value;
        },
        confirm: async (message: string) => { d.asked.push(message); return next(message) as boolean; },
        progress: <T>(_title: string, run: () => Promise<T>) => run(),
        info: async (message: string, buttons: string[]) => { d.infos.push({ message, buttons }); return infoAnswer; },
        warn: () => undefined,
        openWindow: async (file: string) => { d.opened.push(file); },
    };
    return d;
}
const tick = (): Promise<void> => new Promise((r) => setTimeout(r, 10));

describe('New quest and Add quest flows', () => {
    test('QF-1: New quest › folder', async () => {
        const { ai, deps } = fixture();
        const dialog = scripted(['folder', 'fresh', '', 'For testing.'], OPEN_QUEST_WINDOW);
        const r = await newQuestFlow(deps, dialog);
        assert.deepEqual(dialog.asked, ['New quest: its type', 'New quest: its id', 'New quest: its name', 'New quest: what it is for']);
        assert.match(r.message ?? '', /^Created the folder quest fresh/);
        assert.match(fs.readFileSync(path.join(ai, 'quests', 'fresh', 'overview.fresh.md'), 'utf8'), /# Quest Overview: Fresh\n/, 'the name defaulted from the id');
        assert.match(fs.readFileSync(path.join(ai, 'quests', 'fresh', 'short_description.fresh.md'), 'utf8'), /For testing\./);
        assert.deepEqual(readQuestRegistry(ai).registry.quests.map((q) => q.id), ['existing', 'fresh']);
        await tick();
        assert.deepEqual(dialog.infos[0].buttons, [OPEN_QUEST_WINDOW]);
        assert.deepEqual(dialog.opened, [path.join(ai, 'quests', 'fresh', 'fresh.code-workspace')]);
    });

    test('QF-2: New quest › single-quest repo, an existing URL', async () => {
        const { ai, deps } = fixture();
        const url = remote('quest_r');
        const dialog = scripted(['repo', 'rq', 'R Quest', '', 'url', url, 'work']);
        const r = await newQuestFlow(deps, dialog);
        assert.equal(r.error, undefined);
        assert.deepEqual(dialog.asked.slice(4), ['New quest: the repository', 'New quest: the repository\'s URL', 'New quest: the branch']);
        assert.deepEqual(readQuestRegistry(ai).registry.quests.find((q) => q.id === 'rq'), { id: 'rq', type: 'repo', url, branch: 'work' });
        assert.ok(gitSync(['ls-tree', '-r', '--name-only', 'work'], url).includes('overview.rq.md'));
    });

    test('QF-3: New quest › single-quest repo, a new GitHub repository', async () => {
        const { ai, deps } = fixture();
        ghCalls.length = 0;
        const declined = scripted(['repo', 'gq', DEFAULT, '', 'create', DEFAULT, DEFAULT, false]);
        assert.deepEqual(await newQuestFlow(deps, declined), {});
        assert.deepEqual(ghCalls, [], 'declined: nothing created');
        assert.equal(fs.existsSync(questFolder(ai, 'gq')), false);
        assert.equal(declined.asked.at(-1), 'Create the private GitHub repository al-the-bear/quest_gq?');

        const dialog = scripted(['repo', 'gq', DEFAULT, '', 'create', DEFAULT, DEFAULT, true, DEFAULT]);
        const r = await newQuestFlow(deps, dialog);
        assert.equal(r.error, undefined);
        assert.deepEqual((ghCalls as string[][]).map((c) => c.slice(0, 3)), [['repo', 'create', 'al-the-bear/quest_gq'], ['api', '-X', 'PUT']]);
        assert.deepEqual(readQuestRegistry(ai).registry.quests.find((q) => q.id === 'gq'), { id: 'gq', type: 'repo', url: 'git@github.com:al-the-bear/quest_gq.git', branch: 'main' });
    });

    test('QF-4: New quest › multi-quest repo', async () => {
        const { ai, deps } = fixture();
        const url = remote('team_quests');
        const first = scripted(['multi', 'm1', DEFAULT, '', 'url', url, DEFAULT]);
        assert.equal((await newQuestFlow(deps, first)).error, undefined);
        assert.deepEqual(first.offered.at(-1)!.map((i) => i.value), ['url', 'create'], 'no repository in quests.yaml yet');
        assert.deepEqual(readQuestRegistry(ai).registry.repos, { team_quests: { url } }, 'the name offered from the URL');
        const second = scripted(['multi', 'm2', DEFAULT, '', 'repo:team_quests']);
        assert.equal((await newQuestFlow(deps, second)).error, undefined);
        assert.deepEqual(second.offered.at(-1)!.map((i) => i.value), ['repo:team_quests', 'url', 'create']);
        assert.deepEqual(readQuestRegistry(ai).registry.quests.filter((q) => q.type === 'multi').map((q) => [q.id, q.repo]), [['m1', 'team_quests'], ['m2', 'team_quests']]);
        assert.ok(fs.existsSync(path.join(questFolder(ai, 'm2'), 'overview.m2.md')));
    });

    test('QF-5: Add quest › single-quest repo', async () => {
        const url = remote('quest_omega');
        const seed = path.join(SANDBOX, 'seed-omega');
        gitSync(['clone', '-q', url, seed], SANDBOX);
        put(path.join(seed, 'overview.omega.md'), '# omega\n');
        gitSync(['add', '-A'], seed);
        gitSync(['commit', '-q', '-m', 'omega'], seed);
        gitSync(['push', '-q', 'origin', 'main'], seed);
        assert.equal(questIdFromUrl(url), 'omega');
        assert.equal(questIdFromUrl('git@github.com:o/my-quest.git'), 'my_quest');
        const { ai, deps } = fixture();
        const dialog = scripted(['repo', url, DEFAULT, DEFAULT]);
        const r = await addQuestFlow(deps, dialog);
        assert.equal(r.error, undefined);
        assert.deepEqual(dialog.asked, ['Add an existing quest', 'Add quest: the repository\'s URL', 'Add quest: the branch', 'Add quest: its id here']);
        assert.ok(fs.existsSync(path.join(questFolder(ai, 'omega'), 'overview.omega.md')));
        assert.deepEqual(readQuestRegistry(ai).registry.quests.find((q) => q.id === 'omega'), { id: 'omega', type: 'repo', url, branch: 'main' });
    });

    test('QF-6: Add quest › multi-quest repo', async () => {
        const origin = fixture();
        const url = remote('shared_flow');
        for (const id of ['a1', 'a2', 'a3']) { await newMultiQuest(origin.ai, { id, name: id, repo: 'shared', url }, runners); }
        const { ai, deps } = fixture();
        put(path.join(ai, 'quests', 'a3', 'x.md'), 'here already\n');
        const dialog = scripted(['multi', 'url', url, 'shared', ['a1', 'a2']]);
        const r = await addQuestFlow(deps, dialog);
        assert.equal(r.error, undefined);
        assert.equal(r.message, 'Added a1, a2 from shared.');
        assert.deepEqual(dialog.offered.at(-1)!.map((i) => i.value), ['a1', 'a2'], 'a3 is here already: not offered');
        assert.deepEqual(dialog.offered[1].map((i) => i.value), ['url'], 'no new repository offered when adding');
        assert.deepEqual(readQuestRegistry(ai).registry.quests.filter((q) => q.type === 'multi').map((q) => q.id), ['a1', 'a2']);
        const none = scripted(['multi', 'repo:shared']);
        assert.equal((await addQuestFlow(deps, none)).message, 'shared has no quest/* branch that is not here already.');
    });

    test('QF-7: the id checked, a cancel, a failure', async () => {
        const { ai, deps } = fixture();
        await assert.rejects(newQuestFlow(deps, scripted(['folder', 'existing'])), /refused by New quest: its id: The quest "existing" exists already/);
        writeQuestRegistry(ai, { quests: [...readQuestRegistry(ai).registry.quests, { id: 'listed', type: 'folder' }], repos: {} });
        await assert.rejects(newQuestFlow(deps, scripted(['folder', 'listed'])), /listed is in quests\.yaml already/);
        await assert.rejects(newQuestFlow(deps, scripted(['folder', 'bad-id'])), /letters, digits and `_` only/);
        const before = fs.readFileSync(path.join(ai, 'quests.yaml'), 'utf8');
        for (const answers of [[undefined], ['folder', undefined], ['folder', 'c1', undefined], ['folder', 'c1', 'C', undefined], ['repo', 'c1', 'C', '', undefined], ['repo', 'c1', 'C', '', 'url', undefined], ['multi', 'c1', 'C', '', undefined]] as Answer[][]) {
            assert.deepEqual(await newQuestFlow(deps, scripted(answers)), {}, JSON.stringify(answers));
        }
        assert.deepEqual(await addQuestFlow(deps, scripted([undefined])), {});
        assert.equal(fs.existsSync(questFolder(ai, 'c1')), false);
        assert.equal(fs.readFileSync(path.join(ai, 'quests.yaml'), 'utf8'), before, 'a cancel changes nothing');
        const url = remote('quest_twice');
        await newQuestFlow(deps, scripted(['repo', 'once', DEFAULT, '', 'url', url, DEFAULT]));
        const r = await newQuestFlow(deps, scripted(['repo', 'twice', DEFAULT, '', 'url', url, DEFAULT]));
        assert.match(r.error ?? '', /^New quest twice: .* has a branch main already/);
        assert.equal(fs.existsSync(questFolder(ai, 'twice')), false);
        assert.deepEqual(await newQuestFlow({ ...deps, aiRoot: () => undefined }, scripted([])), { error: 'This window has no _ai folder.' });
    });

    test('QF-8: the page', () => {
        const read = (f: string): string => fs.readFileSync(path.join(EXT, 'media', 'questManagement', f), 'utf8');
        const html = read('index.html').replace(/<script[\s\S]*?<\/script>/g, '').replace(/\{\{[a-zA-Z]+\}\}/g, '');
        const w = new JSDOM(html, { runScripts: 'outside-only' }).window as Json;
        const posted: Json[] = [];
        w.acquireVsCodeApi = () => ({ postMessage: (m: Json) => posted.push(JSON.parse(JSON.stringify(m))), setState: () => undefined, getState: () => ({}) });
        w.__INIT__ = {};
        w.eval(read('main.js'));
        w.document.querySelector('button[data-action="newQuest"]').click();
        w.document.querySelector('button[data-action="addQuest"]').click();
        assert.deepEqual(posted.slice(-2), [{ type: 'newQuest' }, { type: 'addQuest' }]);
        assert.match(read('index.html'), /New quest: a folder quest, a single-quest repository/);
        w.close();
    });
});
