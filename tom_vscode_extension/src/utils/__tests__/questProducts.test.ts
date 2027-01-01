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
 *   QP-7 (qrecfmt1) an edit keeps the user's text: an update changes only the changed fields, the comments on the
 *        other fields (and on a changed one) stay; each list keeps its own indentation (a flat `repositories:` does
 *        not flatten an indented `products:`, nor the other way round), also when the key is written; every line
 *        outside the edited one stays as it was; removing the last product removes `products` with the comment
 *        directly above it (qrecfmt2). On vscode_api_migration the record is written by tom_aiom_ts_api: a new key
 *        goes to the record's end, and the fixture's last key is one the quest schema knows (`branch`), since the API
 *        refuses every write to a record the schema refuses
 *   QP-8 (qrecfmt2) a removed product takes the comment lines directly above it; a comment separated from it by a blank
 *        line stays (with the next entry, or where the list was); the last one removes `products` with the comment
 *        lines directly above the key; the file's leading comment block and a trailing comment after the list stay
 *        On vscode_api_migration the header case's record has its `type:` (the API refuses a record the schema refuses).
 */

import test, { describe } from 'node:test';
import assert from 'node:assert/strict';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';

import { createQuestScaffold } from '../questScaffold.js';
import {
    parseProductRef, productsOfProject, questKeyFor, readQuestKey, readQuestProducts, recordRevision, resolveProductRef,
    removeQuestProduct, takenQuestKeys, writeQuestKey, writeQuestProduct,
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
    test('QUESTPRO-7: an edit keeps the user\'s text', () => {
        const root = fs.mkdtempSync(path.join(os.tmpdir(), 'quest-products-fmt-'));
        const file = path.join(root, 'q', 'quest.yaml');
        fs.mkdirSync(path.dirname(file), { recursive: true });
        const original = [
            '# The record.',
            'type: folder',
            'repositories:',
            '- inhouse/qa',
            '- inhouse/qb',
            '# The products below.',
            'products:',
            '  # the first',
            '  - id: qa_app # inline',
            '    name: QA App',
            '    folder: inhouse/qb # specs',
            '    projects:',
            '      - qa_core # core',
            '  - id: qb_app',
            '    name: QB App',
            '# after the products',
            'branch: main',
            '',
        ].join('\n');
        fs.writeFileSync(file, original);

        // 1. An update writes the changed field into the entry: the field comments stay.
        assert.equal(writeQuestProduct(root, 'q', { id: 'qa_app', name: 'QA App 2', folder: 'inhouse/qb', projects: ['qa_core'] }, { mode: 'update' }).ok, true);
        assert.equal(fs.readFileSync(file, 'utf8'), original.replace('    name: QA App\n', '    name: QA App 2\n'), 'only the changed line differs');
        assert.equal(writeQuestProduct(root, 'q', { id: 'qa_app', name: 'QA App 2', folder: 'inhouse/qc', projects: ['qa_core'] }, { mode: 'upsert' }).ok, true);
        assert.ok(fs.readFileSync(file, 'utf8').includes('    folder: inhouse/qc # specs\n'), 'a changed field keeps its comment');
        fs.writeFileSync(file, original);

        // 2. Each list keeps its own indentation: the flat repositories and the indented products.
        assert.equal(writeQuestProduct(root, 'q', { id: 'qc_app', name: 'QC App' }, { mode: 'add' }).ok, true);
        assert.equal(fs.readFileSync(file, 'utf8'), original.replace('    name: QB App\n', '    name: QB App\n  - id: qc_app\n    name: QC App\n'), 'the new entry indented like its list; the flat list as it was');
        const flatProducts = 'type: folder\nrepositories:\n  - inhouse/qa\nproducts:\n- id: qa_app\n  name: QA App\n';
        fs.writeFileSync(file, flatProducts);
        assert.equal(writeQuestProduct(root, 'q', { id: 'qb_app', name: 'QB App' }, { mode: 'add' }).ok, true);
        assert.equal(fs.readFileSync(file, 'utf8'), `${flatProducts}- id: qb_app\n  name: QB App\n`, 'a flat products list stays flat, the indented one indented');
        fs.writeFileSync(file, original);
        // The key as tom_aiom_ts_api places it on vscode_api_migration: a new key appended at the record's end (as
        // QUESTPRO-5 and QPM-1 pin it), a changed key in its line.
        assert.equal(writeQuestKey(root, 'q', 'QX'), true);
        assert.equal(fs.readFileSync(file, 'utf8'), `${original}key: QX\n`, 'the key: one line added, nothing else');
        assert.equal(writeQuestKey(root, 'q', 'QY'), true);
        assert.equal(fs.readFileSync(file, 'utf8'), `${original}key: QY\n`, 'a key changed in its line');
        fs.writeFileSync(file, original);

        // 3. Removing the last product removes `products` with the comment directly above it (qrecfmt2).
        assert.equal(removeQuestProduct(root, 'q', 'qb_app').ok, true);
        assert.equal(removeQuestProduct(root, 'q', 'qa_app').ok, true);
        assert.equal(fs.readFileSync(file, 'utf8'), [
            '# The record.', 'type: folder', 'repositories:', '- inhouse/qa', '- inhouse/qb',
            '# after the products', 'branch: main', '',
        ].join('\n'), 'products gone with its comment; the comment after the list, the header and the flat list stay');
        assert.deepEqual(readQuestProducts(root, 'q'), []);
    });

    test('QUESTPRO-8: a removed product takes its comments', () => {
        const root = fs.mkdtempSync(path.join(os.tmpdir(), 'quest-products-rm-'));
        const file = path.join(root, 'q5', 'quest.yaml');
        fs.mkdirSync(path.dirname(file), { recursive: true });
        const lines = (...l: string[]): string => `${l.join('\n')}\n`;
        const read = (): string => fs.readFileSync(file, 'utf8');
        // As QRCH-5 on vscode_api_migration: the attached comment goes with its entry, then `products` with its own.
        fs.writeFileSync(file, lines('type: folder', '# The products below.', 'products:', '  - id: q5_a', '    name: Q5 A', '  # the second', '  - id: q5_b', '    name: Q5 B', '    projects:', '      - Q5B', 'key: Q5'));
        assert.equal(removeQuestProduct(root, 'q5', 'q5_b').ok, true);
        assert.equal(read(), lines('type: folder', '# The products below.', 'products:', '  - id: q5_a', '    name: Q5 A', 'key: Q5'), 'the middle entry with its comment');
        assert.equal(removeQuestProduct(root, 'q5', 'q5_a').ok, true);
        assert.equal(read(), lines('type: folder', 'key: Q5'), 'the last one: `products` with the comment above it');
        // A comment separated by a blank line stays, with the entry after it.
        fs.writeFileSync(file, lines('type: folder', 'products:', '  - id: q5_a', '    name: Q5 A', '  # about the rest', '', '  # the second', '  - id: q5_b', '    name: Q5 B', '  - id: q5_c', '    name: Q5 C'));
        assert.equal(removeQuestProduct(root, 'q5', 'q5_b').ok, true);
        assert.equal(read(), lines('type: folder', 'products:', '  - id: q5_a', '    name: Q5 A', '  # about the rest', '', '  - id: q5_c', '    name: Q5 C'));
        // The last entry with a separated comment above it: the comment stays after the entries; the only entry: where the list was.
        fs.writeFileSync(file, lines('type: folder', 'products:', '  - id: q5_a', '    name: Q5 A', '  # about the last', '', '  - id: q5_b', '    name: Q5 B', 'key: Q5'));
        assert.equal(removeQuestProduct(root, 'q5', 'q5_b').ok, true);
        assert.equal(read(), lines('type: folder', 'products:', '  - id: q5_a', '    name: Q5 A', '  # about the last', '', 'key: Q5'));
        fs.writeFileSync(file, lines('type: folder', 'products:', '  # stays', '', '  - id: q5_a', '    name: Q5 A', 'key: Q5'));
        assert.equal(removeQuestProduct(root, 'q5', 'q5_a').ok, true);
        assert.equal(read(), lines('type: folder', '# stays', '', 'key: Q5'));
        // The first entry: its comment goes, a separated one stays.
        fs.writeFileSync(file, lines('type: folder', 'products:', '  # the list', '', '  # the first', '  - id: q5_a', '    name: Q5 A', '  - id: q5_b', '    name: Q5 B'));
        assert.equal(removeQuestProduct(root, 'q5', 'q5_a').ok, true);
        assert.equal(read(), lines('type: folder', 'products:', '  # the list', '', '  - id: q5_b', '    name: Q5 B'));
        // The leading comment block and a comment after a blank line above the key stay; a trailing comment on the line before too.
        // With its `type:` (vscode_api_migration: tom_aiom_ts_api refuses a write to a record the quest schema refuses).
        fs.writeFileSync(file, lines('# yaml-language-server: $schema=x', '# The record.', 'type: folder', 'products:', '  - id: q5_a', '    name: Q5 A'));
        assert.equal(removeQuestProduct(root, 'q5', 'q5_a').ok, true);
        assert.equal(read(), lines('# yaml-language-server: $schema=x', '# The record.', 'type: folder'), 'the header is no comment of products');
        fs.writeFileSync(file, lines('type: folder # the type', '# kept', '', '# of products', 'products:', '  - id: q5_a', '    name: Q5 A', 'key: Q5'));
        assert.equal(removeQuestProduct(root, 'q5', 'q5_a').ok, true);
        assert.equal(read(), lines('type: folder # the type', '# kept', '', 'key: Q5'));
        assert.deepEqual(readQuestProducts(root, 'q5'), []);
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
