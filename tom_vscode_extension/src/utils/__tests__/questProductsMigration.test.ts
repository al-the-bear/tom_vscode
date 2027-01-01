/**
 * `_ai` format version 12, step `quest-products` (utils/questProductsMigration.ts) on a fixture root with `_ai`.
 *
 *   QPM-1 keys: every folder quest without one gets the scaffold's key, in the order of the ids, an existing key
 *         taken (clashes extend the key), added at the record's end; a dry run writes nothing; comments stay
 *   QPM-2 products: a quest with one specification folder gets one product (id, the README's first heading, the
 *         folder); two folders are a note and nothing; a code package holding `documents/` is no specification; a
 *         nested clone is not searched unless the quest names it; a folder two quests find goes to the quest named
 *         like its repository
 *   QPM-6 (specmig2) the product's name is the quest's display name (its overview's **Quest Name:**) before the
 *         README's first heading, which names the specification rather than the product
 *   QPM-3 idempotent: a second run changes nothing and reports nothing
 *   QPM-4 a repo-based quest (a descriptor) is reported and left
 *   QPM-5 through migrateAiFormats: the step's changes are listed, a note does not stop the stamp (version 12)
 */

import test, { describe } from 'node:test';
import assert from 'node:assert/strict';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';

import { migrateQuestProducts } from '../questProductsMigration.js';
import { migrateAiFormats } from '../aiFormatMigration.js';
import { readQuestKey, readQuestProducts } from '../questProducts.js';

interface Fixture { root: string; ai: string }

function write(file: string, text = ''): void {
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, text);
}

/** A spec root: documents/*.tomspecs.yaml and one of the process's folders. */
function specRoot(dir: string, title?: string): void {
    write(path.join(dir, 'documents', 'app.sbp.tomspecs.yaml'), 'x: 1\n');
    fs.mkdirSync(path.join(dir, 'quality'), { recursive: true });
    if (title) { write(path.join(dir, 'README.md'), `# ${title}\n\nText.\n`); }
}

function record(f: Fixture, quest: string, repositories: string[], extra = ''): void {
    write(path.join(f.ai, 'quests', quest, 'quest.yaml'), `# The record of ${quest}.\ntype: folder\n${extra}repositories:\n${repositories.map((r) => `  - ${r}\n`).join('') || '  []\n'}`.replace('repositories:\n  []\n', 'repositories: []\n'));
}

function fixture(): Fixture {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'quest-products-mig-'));
    const f = { root, ai: path.join(root, '_ai') };
    // tom_uam: one specification below its repository; tom_sqm names the same repository.
    specRoot(path.join(root, 'ws', 'tom_uam', 'tom_specs'), 'Tom UAM');
    fs.mkdirSync(path.join(root, 'ws', 'tom_uam', '.git'), { recursive: true });
    record(f, 'tom_uam', ['ws/tom_uam']);
    record(f, 'tom_sqm', ['ws/tom_sqm', 'ws/tom_uam']);
    // The container: names only its own repository, which holds the tom_uam clone (not searched).
    fs.mkdirSync(path.join(root, 'ws', '.git'), { recursive: true });
    record(f, 'tom_agent', ['ws']);
    // two_specs: two specification folders.
    specRoot(path.join(root, 'two', 'a'));
    specRoot(path.join(root, 'two', 'b', 'specs'));
    record(f, 'two_specs', ['two']);
    // codepkg: a code package holding documents/ (no specification).
    specRoot(path.join(root, 'code', 'pkg'));
    write(path.join(root, 'code', 'pkg', 'pubspec.yaml'), 'name: pkg\n');
    record(f, 'code_pkg', ['code']);
    // deep: a specification five levels down (beyond the search).
    specRoot(path.join(root, 'deep', 'a', 'b', 'c', 'd', 'e'));
    record(f, 'deep_one', ['deep']);
    // A key already taken: tom_core has TC, so tom_cli (before it by id) gets TCL.
    record(f, 'tom_core', [], 'key: TC\n');
    record(f, 'tom_cli', []);
    return f;
}

function run(f: Fixture, apply: boolean): { changes: string[]; problems: string[]; notes: string[] } {
    const out = { changes: [] as string[], problems: [] as string[], notes: [] as string[] };
    migrateQuestProducts({
        aiRoot: f.ai, root: f.root, apply,
        change: (q, d) => out.changes.push(`${q}: ${d}`),
        problem: (q, d) => out.problems.push(`${q}: ${d}`),
        note: (q, d) => out.notes.push(`${q}: ${d}`),
    });
    return out;
}

describe('format version 12: quest products', () => {
    test('QPM-1, QPM-2: keys and products', () => {
        const f = fixture();
        const dry = run(f, false);
        assert.equal(readQuestKey(path.join(f.ai, 'quests'), 'tom_uam'), undefined, 'a dry run writes nothing');
        assert.deepEqual(dry.changes, [
            'code_pkg: quest.yaml: key CP',
            'deep_one: quest.yaml: key DO',
            'tom_agent: quest.yaml: key TA',
            'tom_cli: quest.yaml: key TCL',
            'tom_sqm: quest.yaml: key TS',
            'tom_uam: quest.yaml: key TU',
            'two_specs: quest.yaml: key TSP',
            'tom_uam: quest.yaml: product tom_uam "Tom UAM" (folder ws/tom_uam/tom_specs)',
        ]);
        assert.deepEqual(dry.problems, []);
        assert.deepEqual(dry.notes, ['two_specs: 2 specification folders (two/a, two/b/specs): no product written; add the products in PRODUCT MANAGEMENT']);
        const applied = run(f, true);
        assert.deepEqual(applied.changes, dry.changes, 'the run does what the dry run listed');
        const q = path.join(f.ai, 'quests');
        assert.equal(readQuestKey(q, 'tom_cli'), 'TCL');
        assert.equal(readQuestKey(q, 'tom_core'), 'TC', 'kept');
        assert.deepEqual(readQuestProducts(q, 'tom_uam'), [{ id: 'tom_uam', name: 'Tom UAM', folder: 'ws/tom_uam/tom_specs' }]);
        for (const quest of ['tom_sqm', 'tom_agent', 'two_specs', 'code_pkg', 'deep_one', 'tom_cli']) { assert.deepEqual(readQuestProducts(q, quest), [], `${quest}: no product`); }
        const text = fs.readFileSync(path.join(q, 'tom_uam', 'quest.yaml'), 'utf8');
        assert.equal(text, '# The record of tom_uam.\ntype: folder\nrepositories:\n  - ws/tom_uam\nkey: TU\nproducts:\n  - id: tom_uam\n    name: Tom UAM\n    folder: ws/tom_uam/tom_specs\n',
            'the comment and the order stay; the key and the products added at the end');
    });

    test('QPM-6: the product named by the quest\'s display name', () => {
        const f = fixture();
        write(path.join(f.root, 'ws', 'tom_uam', 'tom_specs', 'README.md'), '# tom_uam specification (TomSpecs)\n\nText.\n');
        write(path.join(f.ai, 'quests', 'tom_uam', 'overview.tom_uam.md'), '# Tom UAM Quest Overview\n\n**Quest ID:** tom_uam  \n**Quest Name:** Tom UAM  \n');
        run(f, true);
        assert.deepEqual(readQuestProducts(path.join(f.ai, 'quests'), 'tom_uam'), [{ id: 'tom_uam', name: 'Tom UAM', folder: 'ws/tom_uam/tom_specs' }]);
    });

    test('QPM-3: idempotent', () => {
        const f = fixture();
        run(f, true);
        const second = run(f, true);
        assert.deepEqual(second.changes, []);
        assert.deepEqual(second.problems, []);
        assert.deepEqual(second.notes, ['two_specs: 2 specification folders (two/a, two/b/specs): no product written; add the products in PRODUCT MANAGEMENT'], 'only what stays undecided');
    });

    test('QPM-4: a repo-based quest is reported and left', () => {
        const f = fixture();
        write(path.join(f.ai, 'quest_repos', 'repo_q.quest.yaml'), 'type: repo\nurl: git@example.com:x/repo_q.git\nbranch: main\n');
        write(path.join(f.ai, 'quests', 'repo_q', 'quest.yaml'), 'type: repo\nurl: git@example.com:x/repo_q.git\n');
        const r = run(f, true);
        assert.ok(r.notes.some((n) => n.startsWith('repo_q: a repo quest: its record lives in its own repository')));
        assert.ok(!r.changes.some((c) => c.startsWith('repo_q:')));
        assert.equal(readQuestKey(path.join(f.ai, 'quests'), 'repo_q'), undefined);
    });

    test('QPM-5: through migrateAiFormats', () => {
        const f = fixture();
        const result = migrateAiFormats({ aiRoot: f.ai, root: f.root, hostSlug: 'mbp', apply: true, merge: () => undefined, today: '2026-12-07', formatVersion: 12 });
        assert.deepEqual(result.problems, []);
        assert.equal(result.changes.filter((c) => c.step === 'quest-products').length, 8);
        assert.equal(result.notes?.length, 1, 'the two-specification quest');
        assert.match(fs.readFileSync(path.join(f.ai, 'format-version.yaml'), 'utf8'), /version: 12/, 'a note does not stop the stamp');
    });
});
