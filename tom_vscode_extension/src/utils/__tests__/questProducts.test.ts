/**
 * The products of a quest and its key, in its record `quest.yaml` (utils/questProducts.ts).
 *
 *   QP-1 a record without products answers []; without a record too; the key or undefined
 *   QP-2 refs: `<product>@<quest>` and a bare `<product>` in the window's quest resolve (folder made absolute);
 *        the refusals malformedProductRef, unknownQuest, unknownProduct
 *   QP-3 productsOfProject: a project in two products of two quests
 *   QP-4 writeQuestProduct keeps comments and order, adds and updates; refuses a duplicate id (add), an invalid
 *        entry, a missing record and a file changed since expectedRevision (recordChanged)
 *   QP-5 the key rule: initials, extended by the last part while taken or too short, a digit past that;
 *        writeQuestKey adds it at the record's end (the rest of the text kept, comments included)
 *   QP-6 a new quest's record (the scaffold) has its key, free among the quests there, and no products
 */

import test, { describe } from 'node:test';
import assert from 'node:assert/strict';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';

import { createQuestScaffold } from '../questScaffold.js';
import {
    parseProductRef, productsOfProject, questKeyFor, readQuestKey, readQuestProducts, recordRevision, resolveProductRef,
    takenQuestKeys, writeQuestKey, writeQuestProduct,
} from '../questProducts.js';

const RECORD = [
    '# yaml-language-server: $schema=../../../.tom/json-schema/ai/quest.schema.json',
    '# The record of alpha.',
    'type: folder',
    'key: AL',
    'repositories:',
    '  - inhouse/alpha',
    '# The products below.',
    'products:',
    '  # the app',
    '  - id: alpha_app',
    '    name: Alpha App',
    '    folder: inhouse/alpha/specs',
    '    projects:',
    '      - alpha_core',
    '      - alpha_ui',
    '',
].join('\n');

function questsRoot(): string {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'quest-products-'));
    const write = (quest: string, text: string): void => {
        fs.mkdirSync(path.join(root, quest), { recursive: true });
        fs.writeFileSync(path.join(root, quest, 'quest.yaml'), text);
    };
    write('alpha', RECORD);
    write('beta', 'type: folder\nrepositories: []\nproducts:\n  - id: beta_tool\n    name: Beta Tool\n    projects: [alpha_core]\n');
    write('gamma', '# no products\ntype: folder\nrepositories: []\n');
    fs.mkdirSync(path.join(root, 'delta'));
    return root;
}

describe('quest products', () => {
    test('QUESTPRO-1: reading', () => {
        const root = questsRoot();
        assert.deepEqual(readQuestProducts(root, 'gamma'), []);
        assert.deepEqual(readQuestProducts(root, 'delta'), [], 'no record');
        assert.deepEqual(readQuestProducts(root, 'alpha'), [{ id: 'alpha_app', name: 'Alpha App', folder: 'inhouse/alpha/specs', projects: ['alpha_core', 'alpha_ui'] }]);
        assert.equal(readQuestKey(root, 'alpha'), 'AL');
        assert.equal(readQuestKey(root, 'gamma'), undefined);
        assert.deepEqual([...takenQuestKeys(root)], ['AL']);
        assert.deepEqual([...takenQuestKeys(root, 'alpha')], []);
    });

    test('QUESTPRO-2: references', () => {
        const root = questsRoot();
        assert.deepEqual(parseProductRef('alpha_app@alpha'), { product: 'alpha_app', quest: 'alpha' });
        assert.deepEqual(parseProductRef('alpha_app'), { product: 'alpha_app' });
        assert.equal(parseProductRef('Alpha@x'), undefined);
        const full = resolveProductRef('alpha_app@alpha', { questsRoot: root, root: '/r' });
        assert.deepEqual(full, { ok: true, quest: 'alpha', product: 'alpha_app', name: 'Alpha App', folder: 'inhouse/alpha/specs', absoluteFolder: path.join('/r', 'inhouse/alpha/specs'), projects: ['alpha_core', 'alpha_ui'] });
        const bare = resolveProductRef('beta_tool', { questsRoot: root, windowQuest: 'beta' });
        assert.deepEqual(bare, { ok: true, quest: 'beta', product: 'beta_tool', name: 'Beta Tool', projects: ['alpha_core'] }, 'no folder: none answered');
        const code = (r: ReturnType<typeof resolveProductRef>): string => (r.ok ? 'ok' : r.code);
        assert.equal(code(resolveProductRef('alpha_app@', { questsRoot: root })), 'malformedProductRef');
        assert.equal(code(resolveProductRef('x y', { questsRoot: root })), 'malformedProductRef');
        assert.equal(code(resolveProductRef('alpha_app@nowhere', { questsRoot: root })), 'unknownQuest');
        assert.equal(code(resolveProductRef('alpha_app', { questsRoot: root })), 'unknownQuest', 'a bare ref without a window quest');
        const unknown = resolveProductRef('other@alpha', { questsRoot: root });
        assert.equal(code(unknown), 'unknownProduct');
        assert.match(unknown.ok ? '' : unknown.error, /its products: alpha_app/);
        assert.match((resolveProductRef('x@gamma', { questsRoot: root }) as { error: string }).error, /it has no products/);
    });

    test('QUESTPRO-3: productsOfProject', () => {
        const root = questsRoot();
        assert.deepEqual(productsOfProject(root, 'alpha_core'), ['alpha_app@alpha', 'beta_tool@beta']);
        assert.deepEqual(productsOfProject(root, 'alpha_ui'), ['alpha_app@alpha']);
        assert.deepEqual(productsOfProject(root, 'nothing'), []);
    });

    test('QUESTPRO-4: writing one product', () => {
        const root = questsRoot();
        const file = path.join(root, 'alpha', 'quest.yaml');
        const before = fs.readFileSync(file, 'utf8');
        const added = writeQuestProduct(root, 'alpha', { id: 'alpha_lib', name: 'Alpha Lib', description: 'The library.' }, { expectedRevision: recordRevision(before), mode: 'add' });
        assert.equal(added.ok, true);
        assert.equal(added.ok && added.created, true);
        let text = fs.readFileSync(file, 'utf8');
        for (const kept of ['# The record of alpha.', '# The products below.', '  # the app', 'key: AL']) { assert.ok(text.includes(kept), `kept: ${kept}`); }
        assert.ok(text.indexOf('type: folder') < text.indexOf('repositories:') && text.indexOf('repositories:') < text.indexOf('products:'), 'the order stays');
        assert.deepEqual(readQuestProducts(root, 'alpha').map((p) => p.id), ['alpha_app', 'alpha_lib']);
        // Update keeps the entry's comment and place.
        const updated = writeQuestProduct(root, 'alpha', { id: 'alpha_app', name: 'Alpha App 2', folder: 'inhouse/alpha/specs', projects: ['alpha_core'] }, { mode: 'update' });
        assert.equal(updated.ok && updated.created, false);
        text = fs.readFileSync(file, 'utf8');
        assert.ok(text.includes('  # the app'));
        assert.deepEqual(readQuestProducts(root, 'alpha')[0], { id: 'alpha_app', name: 'Alpha App 2', folder: 'inhouse/alpha/specs', projects: ['alpha_core'] });
        // A record without products gets the list.
        assert.equal(writeQuestProduct(root, 'gamma', { id: 'gamma_one', name: 'Gamma One' }).ok, true);
        assert.ok(fs.readFileSync(path.join(root, 'gamma', 'quest.yaml'), 'utf8').startsWith('# no products\n'));
        assert.deepEqual(readQuestProducts(root, 'gamma'), [{ id: 'gamma_one', name: 'Gamma One' }]);
        // Refusals: nothing written.
        const now = fs.readFileSync(file, 'utf8');
        const refused = (r: ReturnType<typeof writeQuestProduct>): string => (r.ok ? 'ok' : r.code);
        assert.equal(refused(writeQuestProduct(root, 'alpha', { id: 'alpha_lib', name: 'Again' }, { mode: 'add' })), 'duplicateProduct');
        assert.equal(refused(writeQuestProduct(root, 'alpha', { id: 'Bad-Id', name: 'X' })), 'invalidProduct');
        assert.equal(refused(writeQuestProduct(root, 'alpha', { id: 'ok_id', name: '' })), 'invalidProduct');
        assert.equal(refused(writeQuestProduct(root, 'alpha', { id: 'ok_id', name: 'X', folder: '../outside' })), 'invalidProduct');
        assert.equal(refused(writeQuestProduct(root, 'alpha', { id: 'ok_id', name: 'X' }, { expectedRevision: recordRevision(before) })), 'recordChanged');
        assert.equal(refused(writeQuestProduct(root, 'delta', { id: 'ok_id', name: 'X' })), 'noRecord');
        assert.equal(fs.readFileSync(file, 'utf8'), now, 'refused: the file as it was');
    });

    test('QUESTPRO-5: the key', () => {
        assert.equal(questKeyFor('tom_core'), 'TC');
        assert.equal(questKeyFor('tom_core', new Set(['TC'])), 'TCO');
        assert.equal(questKeyFor('tom_core', new Set(['TC', 'TCO'])), 'TCOR');
        assert.equal(questKeyFor('default'), 'DE', 'one part: one more character');
        assert.equal(questKeyFor('c2dart'), 'C2');
        assert.equal(questKeyFor('vscode_extension'), 'VE');
        assert.equal(questKeyFor('a_b'), 'AB');
        assert.equal(questKeyFor('a_b', new Set(['AB'])), 'AB2', 'the last part used up: a digit');
        assert.equal(questKeyFor('2fast'), undefined, 'a key starts with a letter');
        const root = questsRoot();
        assert.equal(writeQuestKey(root, 'gamma', 'GA'), true);
        assert.equal(fs.readFileSync(path.join(root, 'gamma', 'quest.yaml'), 'utf8'), '# no products\ntype: folder\nrepositories: []\nkey: GA\n', 'added at the end, the rest kept');
        assert.equal(writeQuestKey(root, 'delta', 'DE'), false, 'no record');
    });
    test('QUESTPRO-6: the scaffold writes the key', () => {
        const root = fs.mkdtempSync(path.join(os.tmpdir(), 'quest-scaffold-key-'));
        fs.mkdirSync(path.join(root, 'tom_core'));
        fs.writeFileSync(path.join(root, 'tom_core', 'quest.yaml'), 'type: folder\nkey: TC\nrepositories: []\n');
        createQuestScaffold(root, 'tom_cli', 'Tom CLI', new Date(2026, 11, 7));
        const text = fs.readFileSync(path.join(root, 'tom_cli', 'quest.yaml'), 'utf8');
        assert.match(text, /\ntype: folder\nkey: TCL\nrepositories: \[\]\n/);
        assert.equal(readQuestKey(root, 'tom_cli'), 'TCL');
        assert.deepEqual(readQuestProducts(root, 'tom_cli'), [], 'a new quest has no products');
    });
});
