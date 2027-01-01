/* eslint-disable @typescript-eslint/naming-convention -- the todo files' YAML keys (snake_case) */
/**
 * The product tools (tools/product-tools.ts, release_cycles 01b_rcy3) on a fixture `_ai` of three quests: qa holds the
 * products, qb is where one moves, qc holds a reference entry to one of qa's todos. The todos are read and moved by the
 * real todo manager (the transfer of tomAi_transferTodos).
 *
 *   PT-1 tomAi_listProducts: folder, state, releases, candidates, release todos, findings, removable; "*" every quest;
 *        an unknown quest refused; a quest without products
 *   PT-2 tomAi_createProduct: written with createFolder (releases/, README.md, the note), findings answered; refused:
 *        a duplicate id, a bad id, a folder outside the quest's repositories, a folder another product has
 *   PT-3 tomAi_updateProduct: fields replaced, "" removes; refused: a record changed since expectedRevision, a new folder
 *        in use; an unknown product
 *   PT-4 tomAi_moveProduct: refused while a release is in work and when the target has the id; the move: the record
 *        entry, the product's todos (a todo, its candidates group, its release todo) and the reference entry in a third
 *        quest pointing at the new quest
 *   PT-5 remove and restore: refused with releases / candidates; a product without a folder removed; one with a folder
 *        removed into product-deleted.yaml and restored from it (the file goes)
 */

import test, { after, describe } from 'node:test';
import assert from 'node:assert/strict';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import * as yaml from 'yaml';

import { installVscodeStub } from './_vscode-stub.js';
import { withTiming } from './_timing.js';

const ROOT = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'product-tools-')));
installVscodeStub({ workspaceFolders: [ROOT] });

import * as questTodo from '../../managers/questTodoManager.js';
import {
    createProductImpl, listProductsImpl, liveProductToolsDeps, moveProductImpl, removeProductImpl, restoreProductImpl, updateProductImpl,
    type ProductToolsDeps,
} from '../product-tools.js';

after(() => fs.rmSync(ROOT, { recursive: true, force: true }));

const QUESTS = path.join(ROOT, '_ai', 'quests');
const write = (rel: string, text: string): void => {
    const abs = path.join(ROOT, rel);
    fs.mkdirSync(path.dirname(abs), { recursive: true });
    fs.writeFileSync(abs, text);
};
const todos = (quest: string, list: Array<Record<string, unknown>>): void => write(`_ai/quests/${quest}/todos.${quest}.todo.yaml`, yaml.stringify({ todos: list }));
const readTodos = (quest: string): Array<Record<string, unknown>> => (yaml.parse(fs.readFileSync(path.join(QUESTS, quest, `todos.${quest}.todo.yaml`), 'utf8')) as { todos: Array<Record<string, unknown>> }).todos;
const record = (quest: string): Record<string, unknown> => yaml.parse(fs.readFileSync(path.join(QUESTS, quest, 'quest.yaml'), 'utf8')) as Record<string, unknown>;

write('_ai/quests/qa/quest.yaml', [
    '# qa: the quest with the products',
    'type: folder',
    'key: QA',
    'repositories:',
    '  - repo',
    'products:',
    '  - id: uam',
    '    name: Tom UAM',
    '    folder: repo/uam_specs',
    '    projects: [core]',
    '  - id: free',
    '    name: Free',
    '  - id: busy',
    '    name: Busy',
    '',
].join('\n'));
write('_ai/quests/qb/quest.yaml', 'type: folder\nkey: QB\nrepositories:\n  - repo\n');
write('_ai/quests/qc/quest.yaml', 'type: folder\nkey: QC\n');
write('repo/uam_specs/documents/uam.sbp.tomspecs.yaml', 'x: 1\n');
write('repo/core/pubspec.yaml', 'name: core\n');
todos('qa', [
    { id: 't1', title: 'T1', description: 'A todo of uam.', status: 'not-started', product: 'uam' },
    { id: 'cand', title: 'Candidates', description: 'uam candidates.', status: 'group', group_kind: 'candidates', product: 'uam', comprised_of: ['t1'] },
    { id: 'rel1', title: 'Release', description: 'uam 1.0.0.', status: 'completed', group_kind: 'release', product: 'uam', release: 'uam@1.0.0', processes: [{ process: 'release_cycle', status: 'completed' }] },
    { id: 'rel2', title: 'Busy release', description: 'busy 2.0.0.', status: 'in-progress', group_kind: 'release', product: 'busy', release: 'busy@2.0.0', processes: [{ process: 'release_cycle', status: 'running' }] },
    { id: 't9', title: 'Quest todo', description: 'No product.', status: 'not-started' },
]);
todos('qb', [{ id: 'b1', title: 'B1', description: 'Here already.', status: 'not-started' }]);
todos('qc', [{ id: 't1', ref: 'qa/t1' }]);

const deps: ProductToolsDeps = {
    ...liveProductToolsDeps,
    questsRoot: () => QUESTS,
    root: () => ROOT,
    windowQuest: () => 'qa',
    quests: () => ['qa', 'qb', 'qc'],
    repositories: () => [{ path: '.', cloned: true }, { path: 'repo', cloned: true }],
    listProjects: async () => [{ id: 'core', absolutePath: path.join(ROOT, 'repo', 'core') }],
    now: () => new Date('2026-12-08T10:00:00.000Z'),
    onMutate: () => undefined,
};
// eslint-disable-next-line @typescript-eslint/no-explicit-any
const parse = (s: string): any => JSON.parse(s);

describe('the product tools', () => {
    test('PRTO-1: tomAi_listProducts', async () => {
        const r = parse(await withTiming('tomAi_listProducts:typical', () => listProductsImpl(deps, {})));
        assert.equal(r.ok, true);
        assert.deepEqual(r.products.map((p: { ref: string }) => p.ref), ['uam@qa', 'free@qa', 'busy@qa']);
        const uam = r.products[0];
        assert.equal(uam.folderState, 'oldLayout');
        assert.equal(uam.folderStateLabel, "today's layout, not migrated");
        assert.deepEqual(uam.repository, { path: 'repo', cloned: true });
        assert.deepEqual(uam.projects, ['core']);
        assert.deepEqual(uam.releases, []);
        assert.equal(uam.candidates, 1);
        assert.deepEqual(uam.releaseTodos, { total: 1, inWork: 0 });
        assert.deepEqual(uam.findings.map((f: { code: string }) => f.code), ['oldLayout']);
        assert.equal(uam.removable, false);
        assert.match(uam.notRemovable, /release todos name it \(rel1\)/);
        assert.equal(r.products[1].folderState, 'notSet');
        assert.equal(r.products[1].removable, true);
        assert.match(r.revision, /^[0-9a-f]{16}$/, 'the record\'s revision: tom_aiom_ts_api\'s content hash');
        const all = parse(await listProductsImpl(deps, { questId: '*' }));
        assert.deepEqual(all.quests, ['qa', 'qb', 'qc']);
        assert.equal(all.count, 3);
        assert.equal(parse(await listProductsImpl(deps, { questId: 'qb' })).count, 0, 'a quest without products');
        assert.equal(parse(await listProductsImpl(deps, { questId: 'nope' })).code, 'unknownQuest');
    });

    test('PRTO-2: tomAi_createProduct', async () => {
        const r = parse(await withTiming('tomAi_createProduct:typical', () => createProductImpl(deps, { id: 'core_spec', name: 'Core spec', folder: 'repo/core_spec', projects: ['core', 'ghost'], createFolder: true })));
        assert.equal(r.ok, true, r.error);
        assert.equal(r.product, 'core_spec@qa');
        assert.equal(r.createdFolder, 'repo/core_spec');
        assert.match(r.note, /commit it in its repository yourself/);
        assert.deepEqual(fs.readdirSync(path.join(ROOT, 'repo/core_spec')).sort(), ['README.md', 'releases']);
        assert.deepEqual(r.findings.map((f: { code: string }) => f.code), ['unknownProject']);
        const written = (record('qa').products as Array<Record<string, unknown>>).find((p) => p.id === 'core_spec');
        assert.deepEqual(written, { id: 'core_spec', name: 'Core spec', folder: 'repo/core_spec', projects: ['core', 'ghost'] });
        assert.match(fs.readFileSync(path.join(QUESTS, 'qa', 'quest.yaml'), 'utf8'), /^# qa: the quest with the products/, 'comments kept');
        // The folder holds code: a warning, allowed.
        const code = parse(await createProductImpl(deps, { id: 'in_code', name: 'In code', folder: 'repo' }));
        assert.equal(code.ok, true);
        assert.deepEqual(code.findings.map((f: { code: string }) => f.code), ['codeInFolder']);
        assert.equal(parse(await createProductImpl(deps, { id: 'uam', name: 'Again' })).code, 'duplicateProduct');
        assert.equal(parse(await createProductImpl(deps, { id: 'Bad-Id', name: 'X' })).code, 'invalidProduct');
        assert.equal(parse(await createProductImpl(deps, { id: 'out', name: 'Out', folder: 'elsewhere/x' })).code, 'outsideQuestRepositories');
        assert.equal(parse(await createProductImpl(deps, { questId: 'qb', id: 'twin', name: 'Twin', folder: 'repo/uam_specs' })).code, 'folderInUse');
    });

    test('PRTO-3: tomAi_updateProduct', async () => {
        const rev = parse(await listProductsImpl(deps, {})).revision;
        const r = parse(await withTiming('tomAi_updateProduct:typical', () => updateProductImpl(deps, { product: 'core_spec@qa', name: 'Core specification', description: 'The core.', projects: ['core'], expectedRevision: rev })));
        assert.equal(r.ok, true, r.error);
        const cleared = parse(await updateProductImpl(deps, { product: 'core_spec', description: '' }));
        assert.equal(cleared.ok, true);
        assert.deepEqual((record('qa').products as Array<Record<string, unknown>>).find((p) => p.id === 'core_spec'),
            { id: 'core_spec', name: 'Core specification', folder: 'repo/core_spec', projects: ['core'] });
        assert.equal(parse(await updateProductImpl(deps, { product: 'core_spec', name: 'X', expectedRevision: rev })).code, 'recordChanged');
        assert.equal(parse(await updateProductImpl(deps, { product: 'core_spec', folder: 'repo/uam_specs' })).code, 'folderInUse');
        assert.equal(parse(await updateProductImpl(deps, { product: 'nope@qa', name: 'X' })).code, 'unknownProduct');
    });

    test('PRTO-4: tomAi_moveProduct', async () => {
        const busy = parse(await moveProductImpl(deps, { product: 'busy@qa', toQuest: 'qb' }));
        assert.equal(busy.code, 'releaseInWork');
        assert.match(busy.error, /rel2/);
        write('_ai/quests/qb/quest.yaml', 'type: folder\nkey: QB\nrepositories:\n  - repo\nproducts:\n  - id: free\n    name: Other free\n');
        assert.equal(parse(await moveProductImpl(deps, { product: 'free@qa', toQuest: 'qb' })).code, 'duplicateProduct');
        assert.equal(parse(await moveProductImpl(deps, { product: 'uam@qa', toQuest: 'qa' })).code, 'sameQuest');

        const r = parse(await withTiming('tomAi_moveProduct:typical', () => moveProductImpl(deps, { product: 'uam@qa', toQuest: 'qb' })));
        assert.equal(r.ok, true, r.error);
        assert.equal(r.product, 'uam@qb');
        assert.deepEqual([...r.movedTodos].sort(), ['cand', 'rel1', 't1']);
        assert.ok(!(record('qa').products as Array<{ id: string }>).some((p) => p.id === 'uam'), 'gone from qa');
        assert.ok((record('qb').products as Array<{ id: string }>).some((p) => p.id === 'uam'), 'in qb');
        assert.deepEqual(readTodos('qa').map((t) => t.id).sort(), ['rel2', 't9']);
        assert.deepEqual(readTodos('qb').map((t) => t.id).sort(), ['b1', 'cand', 'rel1', 't1']);
        assert.deepEqual(readTodos('qb').find((t) => t.id === 'cand')?.comprised_of, ['t1'], 'the group keeps its member');
        assert.equal(readTodos('qc').find((t) => t.id === 't1')?.ref, 'qb/t1', 'the reference entry follows');
        assert.ok(questTodo.findTodoById('qb', 't1'));
    });

    test('PRTO-5: remove and restore', async () => {
        const refused = parse(await removeProductImpl(deps, { product: 'uam@qb' }));
        assert.equal(refused.code, 'notRemovable');
        assert.match(refused.error, /release todos name it/);
        const noFolder = parse(await removeProductImpl(deps, { product: 'free@qa' }));
        assert.equal(noFolder.ok, true);
        assert.match(noFolder.note, /no folder/);
        assert.ok(!(record('qa').products as Array<{ id: string }>).some((p) => p.id === 'free'));

        const removed = parse(await removeProductImpl(deps, { product: 'core_spec@qa' }));
        assert.equal(removed.ok, true, removed.error);
        assert.equal(removed.keptIn, path.join(ROOT, 'repo/core_spec/product-deleted.yaml'));
        assert.ok(!(record('qa').products as Array<{ id: string }>).some((p) => p.id === 'core_spec'));
        assert.ok(fs.existsSync(path.join(ROOT, 'repo/core_spec/README.md')), 'the folder stays');

        const restored = parse(await restoreProductImpl(deps, { folder: 'repo/core_spec' }));
        assert.equal(restored.ok, true, restored.error);
        assert.equal(restored.restored, 'core_spec@qa', 'into the quest it came from');
        assert.deepEqual((record('qa').products as Array<Record<string, unknown>>).find((p) => p.id === 'core_spec'),
            { id: 'core_spec', name: 'Core specification', folder: 'repo/core_spec', projects: ['core'] });
        assert.equal(fs.existsSync(path.join(ROOT, 'repo/core_spec/product-deleted.yaml')), false, 'the file goes');
        assert.equal(parse(await restoreProductImpl(deps, { folder: 'repo/core_spec' })).code, 'noDeletedProduct');
    });
});
