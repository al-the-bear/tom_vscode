/**
 * @TOM MANAGEMENT › PRODUCT MANAGEMENT (handlers/productManagement-handler.ts, media/productManagement/, release_cycles
 * 01b_rcy3): the page in a JSDOM with the host stubbed, and the flows with a scripted dialog on a fixture `_ai`.
 *
 *   PM-1 the page: the quest picker, a product's facts (folder with repository and state, projects, releases,
 *        candidates, findings), the actions it posts (select, edit, projects, move, remove, openFolder), the linked
 *        actions only when their command exists, Remove disabled with its reason; "no products"; New product… and
 *        Restore product… post
 *   PM-2 New product…: id, name, description, projects (the listing, picked), the folder proposed beside the first
 *        project and created; the product selected
 *   PM-3 Edit and Projects… (preselected)
 *   PM-4 Move to quest… and Remove (allowed and refused), Restore product…
 *   PM-5 the manifest: the view in @TOM MANAGEMENT below QUEST MANAGEMENT, the command, the registration
 */

import test, { after, describe } from 'node:test';
import assert from 'node:assert/strict';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { JSDOM } from 'jsdom';

import { installVscodeStub } from '../../tools/__tests__/_vscode-stub.js';
const stubbed = installVscodeStub({ workspaceFolders: [os.tmpdir()] });

import {
    editProductFlow, moveFlow, newProductFlow, projectsFlow, removeFlow, restoreFlow,
    type ProductDialog, type ProductManagementState, type ProductPickItem,
} from '../productManagement-handler.js';
import { questProductInfos, type ProductToolsDeps } from '../../tools/product-tools.js';
import { readQuestProducts } from '../../utils/questProducts.js';

const EXT = path.resolve(__dirname, '..', '..', '..');
const ROOT = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'product-mgmt-')));
after(() => { stubbed.restore(); fs.rmSync(ROOT, { recursive: true, force: true }); });
const QUESTS = path.join(ROOT, '_ai', 'quests');

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Json = any;

const write = (rel: string, text: string): void => {
    const abs = path.join(ROOT, rel);
    fs.mkdirSync(path.dirname(abs), { recursive: true });
    fs.writeFileSync(abs, text);
};
write('_ai/quests/qa/quest.yaml', 'type: folder\nkey: QA\nrepositories:\n  - repo\nproducts:\n  - id: uam\n    name: Tom UAM\n    folder: repo/uam_specs\n');
write('_ai/quests/qb/quest.yaml', 'type: folder\nkey: QB\nrepositories:\n  - repo\n');
write('repo/uam_specs/releases/1.0.0/x.md', '');
write('repo/pkgs/core/pubspec.yaml', 'name: core\n');
write('repo/pkgs/web/package.json', '{}');

const transfers: Json[] = [];
const deps: ProductToolsDeps = {
    questsRoot: () => QUESTS,
    root: () => ROOT,
    windowQuest: () => 'qa',
    quests: () => ['qa', 'qb'],
    repositories: () => [{ path: '.', cloned: true }, { path: 'repo', cloned: true }],
    listProjects: async () => [
        { id: 'core', absolutePath: path.join(ROOT, 'repo/pkgs/core') },
        { id: 'web', absolutePath: path.join(ROOT, 'repo/pkgs/web') },
    ],
    questTodos: () => [],
    transferTodos: async (from, ids, to) => { transfers.push({ from, ids, to }); return { moved: ids, skipped: [] }; },
};

/** A dialog answering from a script, recording what it was asked. */
function scripted(answers: Array<string | string[] | boolean | undefined>): ProductDialog & { asked: Json[] } {
    const asked: Json[] = [];
    const next = (): Json => answers.shift();
    return {
        asked,
        pick: async (items: ProductPickItem[], title: string) => { asked.push({ pick: title, items: items.map((i) => i.label) }); return next(); },
        pickMany: async (items: ProductPickItem[], title: string) => { asked.push({ pickMany: title, items: items.map((i) => `${i.label}${i.picked ? '*' : ''}`) }); return next(); },
        input: async (o) => {
            const v = next();
            asked.push({ input: o.title, value: o.value, problem: typeof v === 'string' && o.validate ? o.validate(v) : undefined });
            return v;
        },
        confirm: async (message: string) => { asked.push({ confirm: message }); return next(); },
        pickFolder: async (title: string) => { asked.push({ pickFolder: title }); return next(); },
    };
}

function page(state: ProductManagementState): { w: Json; posted: Json[] } {
    const read = (f: string): string => fs.readFileSync(path.join(EXT, 'media', 'productManagement', f), 'utf8');
    const html = read('index.html').replace(/<script[\s\S]*?<\/script>/g, '').replace(/<link[^>]*>/g, '').replace(/\{\{[a-zA-Z]+\}\}/g, '');
    const w = new JSDOM(html, { runScripts: 'outside-only' }).window as Json;
    const posted: Json[] = [];
    w.acquireVsCodeApi = () => ({ postMessage: (m: Json) => posted.push(JSON.parse(JSON.stringify(m))), setState: () => undefined, getState: () => ({}) });
    w.__INIT__ = {};
    w.eval(read('main.js'));
    w.dispatchEvent(new w.MessageEvent('message', { data: { type: 'state', state } }));
    return { w, posted };
}

describe('PRODUCT MANAGEMENT', () => {
    test('PRMA-1: the page', async () => {
        const products = await questProductInfos(deps, 'qa');
        const blocked = { ...products[0], ref: 'busy@qa', name: 'Busy', removable: false, notRemovable: 'It cannot be removed: it has releases (1.0.0).' };
        const state: ProductManagementState = { quest: 'qa', quests: ['qa', 'qb'], products: [{ ...products[0], removable: true }, blocked], selected: 'uam@qa', commands: { todos: false, releasePlanning: false, startRelease: true } };
        const { w, posted } = page(state);
        const d = w.document;
        assert.deepEqual([...d.getElementById('quest').options].map((o: Json) => [o.value, o.selected]), [['qa', true], ['qb', false]]);
        const card = d.querySelector('.product[data-ref="uam@qa"]');
        assert.ok(card.classList.contains('selected'));
        const facts = [...card.querySelectorAll('dt')].map((dt: Json) => `${dt.textContent}: ${dt.nextElementSibling.textContent}`);
        assert.deepEqual(facts, ['Folder: repo/uam_specs (repo) release layout', 'Projects: none', 'Releases: 1.0.0', 'Candidates: 0']);
        const actions = [...card.querySelectorAll('.actions button')].map((b: Json) => b.dataset.action);
        assert.deepEqual(actions, ['edit', 'projects', 'openFolder', 'startRelease', 'move', 'remove'], 'Todos and Release planning only once their commands exist');
        for (const a of ['edit', 'projects', 'move', 'remove']) {
            card.querySelector(`.actions button[data-action="${a}"]`).click();
            assert.deepEqual(posted.at(-1), { type: a, ref: 'uam@qa' });
        }
        card.querySelector('.product-head').click();
        assert.deepEqual(posted.at(-1), { type: 'select', ref: 'uam@qa' });
        const remove = d.querySelector('.product[data-ref="busy@qa"] button[data-action="remove"]');
        assert.equal(remove.disabled, true);
        assert.equal(remove.title, 'It cannot be removed: it has releases (1.0.0).');
        const n = posted.length;
        remove.click();
        assert.equal(posted.length, n, 'a disabled Remove posts nothing');
        d.querySelector('#head button[data-action="newProduct"]').click();
        assert.deepEqual(posted.at(-1), { type: 'newProduct' });
        d.querySelector('#head button[data-action="restore"]').click();
        assert.deepEqual(posted.at(-1), { type: 'restore' });
        const sel = d.getElementById('quest');
        sel.value = 'qb';
        sel.dispatchEvent(new w.Event('change'));
        assert.deepEqual(posted.at(-1), { type: 'setQuest', quest: 'qb' });
        w.close();
        const empty = page({ quest: 'qb', quests: ['qa', 'qb'], products: [], commands: { todos: false, releasePlanning: false, startRelease: false } });
        assert.match(empty.w.document.querySelector('.no-products').textContent, /qb has no products\. New product… adds one\./);
        empty.w.close();
    });

    test('PRMA-2: New product…', async () => {
        const dialog = scripted(['web_app', 'Web app', 'The web front end.', ['web', 'core'], 'new', 'repo/pkgs/web_app_specs']);
        const r = await newProductFlow(deps, dialog, 'qa');
        assert.equal(r.error, undefined);
        assert.equal(r.select, 'web_app@qa');
        assert.match(r.message ?? '', /Created web_app@qa\. repo\/pkgs\/web_app_specs holds releases\/ and README\.md: commit it/);
        const folderAsk = dialog.asked.find((a) => a.pick);
        assert.deepEqual(folderAsk.items, ['New folder repo/pkgs/web_app_specs', 'A new folder elsewhere…', 'An existing folder…', 'No folder']);
        assert.deepEqual(dialog.asked.find((a) => a.pickMany).items, ['core', 'web'], 'the listing, nothing preselected');
        assert.equal(dialog.asked.at(-1).value, 'repo/pkgs/web_app_specs', 'the proposal is editable');
        assert.deepEqual(readQuestProducts(QUESTS, 'qa').find((p) => p.id === 'web_app'),
            { id: 'web_app', name: 'Web app', description: 'The web front end.', folder: 'repo/pkgs/web_app_specs', projects: ['web', 'core'] });
        assert.ok(fs.existsSync(path.join(ROOT, 'repo/pkgs/web_app_specs/releases')));
        // A taken id is refused in the input itself.
        const again = scripted(['uam', undefined]);
        assert.deepEqual(await newProductFlow(deps, again, 'qa'), {});
        assert.match(again.asked[0].problem, /has a product "uam" already/);
    });

    test('PRMA-3: Edit and Projects…', async () => {
        const [, info] = (await questProductInfos(deps, 'qa'));
        assert.equal(info.ref, 'web_app@qa');
        const edit = await editProductFlow(deps, scripted(['Web application', '', 'repo/pkgs/web_app_specs']), info);
        assert.equal(edit.select, 'web_app@qa');
        assert.equal(edit.error, undefined);
        const projects = scripted([['core']]);
        const r = await projectsFlow(deps, projects, info);
        assert.deepEqual(projects.asked[0].items, ['core*', 'web*'], 'preselected');
        assert.match(r.message ?? '', /1 project/);
        assert.deepEqual(readQuestProducts(QUESTS, 'qa').find((p) => p.id === 'web_app'),
            { id: 'web_app', name: 'Web application', folder: 'repo/pkgs/web_app_specs', projects: ['core'] });
    });

    test('PRMA-4: Move, Remove and Restore', async () => {
        const infos = await questProductInfos(deps, 'qa');
        const uam = infos.find((p) => p.id === 'uam')!;
        const refused = await removeFlow(deps, scripted([]), uam);
        assert.match(refused.error ?? '', /it has releases \(1\.0\.0\)/);
        const web = infos.find((p) => p.id === 'web_app')!;
        const confirm = scripted([true]);
        const removed = await removeFlow(deps, confirm, web);
        assert.match(confirm.asked[0].confirm, /Remove the product web_app@qa\?/);
        assert.match(removed.message ?? '', /Removed web_app@qa\. Its entry is in .*product-deleted\.yaml/);
        assert.ok(!readQuestProducts(QUESTS, 'qa').some((p) => p.id === 'web_app'));
        const restored = await restoreFlow(deps, scripted([path.join(ROOT, 'repo/pkgs/web_app_specs')]), 'qa');
        assert.equal(restored.select, 'web_app@qa');
        const kept = await removeFlow(deps, scripted([false]), web);
        assert.deepEqual(kept, { select: 'web_app@qa' }, 'not confirmed: nothing removed');

        const move = scripted(['qb']);
        const moved = await moveFlow(deps, move, uam);
        assert.deepEqual(move.asked[0].items, ['qb'], 'the other quests');
        assert.equal(moved.select, 'uam@qb');
        assert.match(moved.message ?? '', /Moved uam@qa to qb with 0 todo\(s\)\./);
        assert.ok(readQuestProducts(QUESTS, 'qb').some((p) => p.id === 'uam'));
    });

    test('PRMA-5: the manifest and the registration', () => {
        const pkg = JSON.parse(fs.readFileSync(path.join(EXT, 'package.json'), 'utf8'));
        assert.deepEqual(pkg.contributes.views['tomAi-management-sidebar'].map((v: Json) => [v.id, v.name, v.type]),
            [['tomAi.questManagement', 'QUEST MANAGEMENT', 'webview'], ['tomAi.productManagement', 'PRODUCT MANAGEMENT', 'webview'], ['tomAi.workspaces', 'WORKSPACES', 'webview']]);
        assert.equal(pkg.contributes.commands.find((c: Json) => c.command === 'tomAi.showProductManagement')?.title, '@T: Product Management');
        assert.match(fs.readFileSync(path.join(EXT, 'src', 'extension.ts'), 'utf8'), /registerProductManagementView\(context\)/);
    });
});
