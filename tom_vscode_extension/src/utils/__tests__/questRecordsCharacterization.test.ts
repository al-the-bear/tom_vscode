/**
 * Characterization of utils/questProducts.ts and utils/questRegistry.ts as they behave today (idea agentkit_and_om,
 * DP-part-extension-migration-3): the quest record `quest.yaml`, its products, and the repo-based quests' stubs
 * (descriptors `_ai/quest_repos/<id>.quest.yaml`), byte for byte where the code writes, so their replacement by the
 * TypeScript API's quest-records module has something to pass. questProducts.test.ts (QP) and questRegistry.test.ts
 * (QR) cover the refs, the key, the scaffold, git checkouts, the ignore block and the picks; these tests pin down the
 * reads of odd records and the exact text of every edit.
 *
 *   QRCH-1 reading products: an entry without id or name is skipped, non-text projects dropped, empty optional
 *          fields left out; a record that is no mapping or does not parse reads as no products and no key
 *   QRCH-2 adding and updating, the exact text: comments and key order kept, the new entry's keys in the schema's
 *          order with empty ones left out, appended last; an update replaces the entry in place (its own comment
 *          and the comment on its id line kept, a kept field's inline comment kept, a dropped field's comment gone
 *          with it); `created`, and the revision is the new text's
 *   QRCH-3 a record without products gets `products:` at its end; each list keeps its own style (a flat list
 *          `key:\n- x` elsewhere in the file does not flatten the others, nor an indented one a flat `products:`)
 *   QRCH-4 refusals write nothing: update of an unknown id (also without products), products that is no list, a
 *          record that does not parse, an invalid product (each problem's message), a stale revision, no record
 *   QRCH-5 removing: the entry answered, the text otherwise kept; the last one removes `products` with the comment
 *          above it; an unknown id, a stale revision and no record refused, and so is a record the quest schema
 *          refuses (a key it does not know), nothing written
 *   QRCH-6 the stubs: the ids of `*.quest.yaml` files, sorted; the quest folders (hidden folders and files left
 *          out); a folder with a stub is the stub's quest; the recorded repositories from the stub, else the
 *          checkout's `quest.yaml`
 *   QRCH-7 the stub text, exact, for repo and multi (a URL with `@` and `:` kept); rewriting a hand-written stub
 *          drops its comments and keeps its repositories, an unchanged one is not written again
 *   QRCH-8 whether an id can become a quest: free, a quest already, a stub with problems
 */

import test, { after, describe } from 'node:test';
import assert from 'node:assert/strict';
import * as fs from 'fs';
import * as path from 'path';

import { mkQuestFolder } from '../../tools/__tests__/_fixtures.js';
import {
    productProblems, questRecordRevision, readQuestKey, readQuestProducts, recordRevision, removeQuestProduct, writeQuestProduct,
} from '../questProducts.js';
import {
    QUEST_DESCRIPTOR_SCHEMA_LINE, questDescriptorIds, questDescriptorText, questFolderIds, questRegistrationProblem, readQuestRegistry,
    recordedQuestRepositories, writeQuestRegistry,
} from '../questRegistry.js';

const fixture = mkQuestFolder('qrcha', { exchangesPerSubsystem: 0 });
after(() => fixture.cleanup());
const AI = path.join(fixture.root, '_ai');
const QUESTS = path.join(AI, 'quests');

/** Write quest `quest`'s record and answer its path. */
function record(quest: string, text: string): string {
    const file = path.join(QUESTS, quest, 'quest.yaml');
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, text);
    return file;
}
const lines = (...l: string[]): string => `${l.join('\n')}\n`;
const read = (file: string): string => fs.readFileSync(file, 'utf8');

describe('quest records and products (characterization)', () => {
    test('QRCH-1 reading products', () => {
        record('qrch1', lines(
            'type: folder',
            'key: "  "',
            'products:',
            '  - id: ok_one',
            '    name: OK One',
            '    description: ""',
            '    projects: [A, 1, B]',
            '  - id: no_name',
            '  - name: No Id',
            '  - just a string',
        ));
        assert.deepEqual(readQuestProducts(QUESTS, 'qrch1'), [{ id: 'ok_one', name: 'OK One', projects: ['A', 'B'] }]);
        assert.equal(readQuestKey(QUESTS, 'qrch1'), undefined, 'a blank key is none');

        record('qrch1b', '- a list\n- not a mapping\n');
        assert.deepEqual(readQuestProducts(QUESTS, 'qrch1b'), []);
        record('qrch1c', 'type: folder\nproducts: [\n');
        assert.deepEqual(readQuestProducts(QUESTS, 'qrch1c'), []);
        assert.equal(readQuestKey(QUESTS, 'qrch1c'), undefined);
    });

    test('QRCH-2 adding and updating: the exact text', () => {
        const file = record('qrch2', lines(
            '# The record of qrch2.',
            'type: folder',
            'repositories:',
            '  - inhouse/qrch2',
            'products:',
            '  # the app',
            '  - id: qb_app # inline',
            '    name: QB App',
            '    folder: inhouse/qb # specs',
        ));
        const added = writeQuestProduct(QUESTS, 'qrch2', { id: 'qb_cli', name: 'QB CLI', description: '', folder: 'inhouse/qb/cli', projects: [] });
        assert.equal(added.ok && added.created, true);
        const afterAdd = lines(
            '# The record of qrch2.',
            'type: folder',
            'repositories:',
            '  - inhouse/qrch2',
            'products:',
            '  # the app',
            '  - id: qb_app # inline',
            '    name: QB App',
            '    folder: inhouse/qb # specs',
            '  - id: qb_cli',
            '    name: QB CLI',
            '    folder: inhouse/qb/cli',
        );
        assert.equal(read(file), afterAdd);
        assert.equal(added.ok && added.revision, recordRevision(afterAdd));
        assert.equal(questRecordRevision(QUESTS, 'qrch2'), recordRevision(afterAdd));

        // An update that keeps a field keeps that field's inline comment: only the changed line differs.
        assert.equal(writeQuestProduct(QUESTS, 'qrch2', { id: 'qb_app', name: 'QB App 1', folder: 'inhouse/qb' }, { mode: 'update' }).ok, true);
        assert.equal(read(file), afterAdd.replace('    name: QB App\n', '    name: QB App 1\n'), 'the kept field\'s comment (`folder: inhouse/qb # specs`) stays');

        const updated = writeQuestProduct(QUESTS, 'qrch2', { id: 'qb_app', name: 'QB App 2', projects: ['QBAPP'], description: 'The app.' }, { mode: 'update' });
        assert.equal(updated.ok && updated.created, false);
        assert.equal(read(file), lines(
            '# The record of qrch2.',
            'type: folder',
            'repositories:',
            '  - inhouse/qrch2',
            'products:',
            '  # the app',
            '  - id: qb_app # inline',
            '    name: QB App 2',
            '    description: The app.',
            '    projects:',
            '      - QBAPP',
            '  - id: qb_cli',
            '    name: QB CLI',
            '    folder: inhouse/qb/cli',
        ), 'replaced in place: the entry\'s comment and its id line\'s kept, the dropped folder\'s comment gone with it');
    });

    test('QRCH-3 a record without products; each list keeps its style', () => {
        const file = record('qrch3', lines('# no products yet', 'type: folder', 'key: QR'));
        assert.equal(writeQuestProduct(QUESTS, 'qrch3', { id: 'qr_app', name: 'QR App' }).ok, true);
        assert.equal(read(file), lines('# no products yet', 'type: folder', 'key: QR', 'products:', '  - id: qr_app', '    name: QR App'));

        const flat = record('qrch3b', lines(
            'type: folder',
            'repositories:',
            '- inhouse/qrch3b',
            'products:',
            '  - id: qf_app',
            '    name: QF App',
            '    projects:',
            '      - QF',
        ));
        assert.equal(writeQuestProduct(QUESTS, 'qrch3b', { id: 'qf_lib', name: 'QF Lib' }).ok, true);
        assert.equal(read(flat), lines(
            'type: folder',
            'repositories:',
            '- inhouse/qrch3b',
            'products:',
            '  - id: qf_app',
            '    name: QF App',
            '    projects:',
            '      - QF',
            '  - id: qf_lib',
            '    name: QF Lib',
        ), 'the flat list stays flat, the indented ones stay indented');

        // The reverse: a flat products list beside an indented one.
        const flatProducts = record('qrch3c', lines(
            'type: folder',
            'repositories:',
            '  - inhouse/qrch3c',
            'products:',
            '- id: qg_app',
            '  name: QG App',
        ));
        assert.equal(writeQuestProduct(QUESTS, 'qrch3c', { id: 'qg_lib', name: 'QG Lib' }).ok, true);
        assert.equal(read(flatProducts), lines(
            'type: folder',
            'repositories:',
            '  - inhouse/qrch3c',
            'products:',
            '- id: qg_app',
            '  name: QG App',
            '- id: qg_lib',
            '  name: QG Lib',
        ), 'a flat products list stays flat, the indented repositories indented');
    });

    test('QRCH-4 refusals write nothing', () => {
        const file = record('qrch4', lines('type: folder', 'products:', '  - id: q4_app', '    name: Q4 App'));
        const before = read(file);
        const refused = (r: ReturnType<typeof writeQuestProduct>, code: string, error: RegExp): void => {
            assert.equal(r.ok, false);
            assert.equal((r as { code: string }).code, code);
            assert.match((r as { error: string }).error, error);
        };
        refused(writeQuestProduct(QUESTS, 'qrch4', { id: 'q4_none', name: 'N' }, { mode: 'update' }), 'invalidProduct', /has no product "q4_none" to update/);
        refused(writeQuestProduct(QUESTS, 'qrch4', { id: 'q4_app', name: 'Again' }, { mode: 'add' }), 'duplicateProduct', /has a product "q4_app" already/);
        refused(writeQuestProduct(QUESTS, 'qrch4', { id: 'q4_app', name: 'X' }, { expectedRevision: recordRevision('older text') }), 'recordChanged', /changed since it was read/);
        refused(writeQuestProduct(QUESTS, 'qrch4', { id: 'Bad-Id', name: ' ', folder: '../up', projects: [''] }), 'invalidProduct',
            /id "Bad-Id": lower case, digits and _, starting with a letter; name: required; folder "\.\.\/up": a path relative to the root, as repositories writes them; projects: a list of buildkit project ids/);
        assert.equal(read(file), before, 'nothing written');

        record('qrch4b', 'type: folder\n');
        refused(writeQuestProduct(QUESTS, 'qrch4b', { id: 'x_app', name: 'X' }, { mode: 'update' }), 'invalidProduct', /has no product "x_app" to update/);
        record('qrch4c', 'type: folder\nproducts: none\n');
        refused(writeQuestProduct(QUESTS, 'qrch4c', { id: 'x_app', name: 'X' }), 'recordUnreadable', /products is no list/);
        record('qrch4d', 'type: [\n');
        refused(writeQuestProduct(QUESTS, 'qrch4d', { id: 'x_app', name: 'X' }), 'recordUnreadable', /does not read as a YAML mapping/);
        refused(writeQuestProduct(QUESTS, 'qrch4none', { id: 'x_app', name: 'X' }), 'noRecord', /Quest qrch4none has no record \(_ai\/quests\/qrch4none\/quest\.yaml\)/);
        assert.deepEqual(productProblems({ id: 'fine_1', name: 'Fine', folder: 'a/b', projects: ['P'] }), []);
    });

    test('QRCH-5 removing', () => {
        const file = record('qrch5', lines(
            'type: folder',
            '# The products below.',
            'products:',
            '  - id: q5_a',
            '    name: Q5 A',
            '  # the second',
            '  - id: q5_b',
            '    name: Q5 B',
            '    projects:',
            '      - Q5B',
            'key: Q5',
        ));
        const r = removeQuestProduct(QUESTS, 'qrch5', 'q5_b');
        assert.equal(r.ok, true);
        assert.deepEqual(r.ok && r.removed, { id: 'q5_b', name: 'Q5 B', projects: ['Q5B'] });
        assert.equal(read(file), lines('type: folder', '# The products below.', 'products:', '  - id: q5_a', '    name: Q5 A', 'key: Q5'));
        assert.equal(r.ok && r.revision, recordRevision(read(file)));

        const refusal = (x: ReturnType<typeof removeQuestProduct>): string => (x.ok ? 'ok' : x.code);
        assert.equal(refusal(removeQuestProduct(QUESTS, 'qrch5', 'q5_nope')), 'invalidProduct');
        assert.equal(refusal(removeQuestProduct(QUESTS, 'qrch5', 'q5_a', { expectedRevision: 'stale' })), 'recordChanged');
        assert.equal(refusal(removeQuestProduct(QUESTS, 'qrch5none', 'q5_a')), 'noRecord');

        assert.equal(removeQuestProduct(QUESTS, 'qrch5', 'q5_a').ok, true);
        assert.equal(read(file), lines('type: folder', 'key: Q5'), 'the last one removes products and the comment above it');
        assert.equal(refusal(removeQuestProduct(QUESTS, 'qrch5', 'q5_a')), 'invalidProduct', 'no products left');

        // A record the quest schema refuses (a key it does not know) is not written: every write checks the whole record.
        const unknownKey = record('qrch5t', lines('type: folder', 'products:', '  - id: q5_t', '    name: Q5 T', 'tail: kept'));
        const refused = removeQuestProduct(QUESTS, 'qrch5t', 'q5_t');
        assert.equal(refusal(refused), 'invalidProduct');
        assert.match((refused as { error: string }).error, /\/tail: unknown field/);
        assert.equal(read(unknownKey), lines('type: folder', 'products:', '  - id: q5_t', '    name: Q5 T', 'tail: kept'), 'nothing written');
    });
});

describe('quest stubs (characterization)', () => {
    const STUBS = path.join(AI, 'quest_repos');
    const stub = (id: string, text: string): string => {
        fs.mkdirSync(STUBS, { recursive: true });
        const file = path.join(STUBS, `${id}.quest.yaml`);
        fs.writeFileSync(file, text);
        return file;
    };

    test('QRCH-6 ids, folders and recorded repositories', () => {
        stub('zrepo', lines('# hand comment', 'type: repo', 'url: git@github.com:o/zrepo.git', 'branch: main', 'repositories:', '  - inhouse/zrepo'));
        stub('arepo', lines('type: repo', 'url: https://h/arepo.git'));
        fs.writeFileSync(path.join(STUBS, 'notes.md'), 'not a stub\n');
        fs.mkdirSync(path.join(QUESTS, '.hidden'), { recursive: true });
        fs.writeFileSync(path.join(QUESTS, 'afile'), 'x');
        fs.mkdirSync(path.join(QUESTS, 'arepo'), { recursive: true });
        record('arepo', lines('type: repo', 'repositories:', '  - inhouse/from_checkout'));

        assert.deepEqual(questDescriptorIds(AI), ['arepo', 'zrepo']);
        assert.ok(questFolderIds(AI).includes('arepo'));
        assert.ok(!questFolderIds(AI).includes('.hidden') && !questFolderIds(AI).includes('afile'));
        const quests = readQuestRegistry(AI).registry.quests;
        assert.deepEqual(quests.find((q) => q.id === 'arepo'), { id: 'arepo', type: 'repo', url: 'https://h/arepo.git' }, 'a folder with a stub is the stub\'s quest');
        assert.deepEqual(quests.find((q) => q.id === 'zrepo'), { id: 'zrepo', type: 'repo', url: 'git@github.com:o/zrepo.git', branch: 'main' });
        assert.deepEqual(recordedQuestRepositories(AI, 'zrepo'), ['inhouse/zrepo'], 'from the stub');
        assert.deepEqual(recordedQuestRepositories(AI, 'arepo'), ['inhouse/from_checkout'], 'else from the checkout\'s quest.yaml');
        assert.deepEqual(recordedQuestRepositories(AI, 'nothing'), []);
    });

    test('QRCH-7 the stub text', () => {
        const head = (id: string): string[] => [QUEST_DESCRIPTOR_SCHEMA_LINE,
            `# The repo-based quest ${id}: where it is cloned from (QUEST MANAGEMENT, @TOM MANAGEMENT; quests_and_processes.md).`];
        assert.equal(questDescriptorText({ id: 'qm', type: 'multi', repo: 'shared' }, { quests: [], repos: { shared: { url: 'https://h/x@y:z.git' } } }),
            lines(...head('qm'), 'type: multi', 'repo: { name: shared, url: https://h/x@y:z.git }', 'repositories: []'));

        const read0 = readQuestRegistry(AI).registry;
        const written = writeQuestRegistry(AI, read0);
        assert.deepEqual(written.sort(), ['quest_repos/arepo.quest.yaml', 'quest_repos/zrepo.quest.yaml']);
        assert.equal(read(path.join(STUBS, 'zrepo.quest.yaml')),
            lines(...head('zrepo'), 'type: repo', 'url: git@github.com:o/zrepo.git', 'branch: main', 'repositories:', '  - inhouse/zrepo'),
            'the hand comment dropped, the repositories kept');
        assert.equal(read(path.join(STUBS, 'arepo.quest.yaml')),
            lines(...head('arepo'), 'type: repo', 'url: https://h/arepo.git', 'branch: main', 'repositories:', '  - inhouse/from_checkout'),
            'the default branch written, the checkout\'s repositories taken in');
        assert.deepEqual(writeQuestRegistry(AI, readQuestRegistry(AI).registry), [], 'unchanged: nothing written');
    });

    test('QRCH-8 whether an id can become a quest', () => {
        assert.equal(questRegistrationProblem(AI, 'brand_new'), undefined);
        assert.equal(questRegistrationProblem(AI, 'zrepo'), 'zrepo is a quest already.');
        stub('broken', lines('type: repo'));
        assert.match(questRegistrationProblem(AI, 'brand_new') ?? '', /^a quest descriptor has problems; fix them first: quest_repos\/broken\.quest\.yaml: a repo quest needs its url$/);
        fs.unlinkSync(path.join(STUBS, 'broken.quest.yaml'));
    });
});
