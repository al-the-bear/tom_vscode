/**
 * A product's folder (utils/productFolder.ts, release_cycles 01b_rcy3).
 *
 *   PF-1 the states: notSet, missing, empty (dot files do not count), oldLayout, releaseLayout, other
 *   PF-2 the releases: the releases/<version>/ folders by version (a pre-release before its release), other names left out
 *   PF-3 each finding: folderMissing, outsideQuestRepositories (with and without recorded repositories),
 *        repositoryNotCloned (the deepest repository), folderInUse, oldLayout (information), codeInFolder (a warning),
 *        unknownProject; a clean product has none
 *   PF-4 a removed product's record written into its folder and read back; a folder without one; the new folder's
 *        scaffold (releases/ and README.md, an existing README kept); the proposed folder beside the first project
 */

import test, { after, describe } from 'node:test';
import assert from 'node:assert/strict';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';

import {
    PRODUCT_DELETED_FILE, compareVersions, productFolderState, productReleases, proposedProductFolder, readDeletedProductRecord,
    repositoryOfFolder, scaffoldProductFolder, validateProduct, writeDeletedProductRecord, type ProductCheckContext,
} from '../productFolder.js';

const ROOT = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'product-folder-')));
after(() => fs.rmSync(ROOT, { recursive: true, force: true }));

function touch(rel: string, text = ''): void {
    const abs = path.join(ROOT, rel);
    fs.mkdirSync(path.dirname(abs), { recursive: true });
    fs.writeFileSync(abs, text);
}
const dir = (rel: string): void => { fs.mkdirSync(path.join(ROOT, rel), { recursive: true }); };

describe('productFolder', () => {
    test('PRFO-1: the states', () => {
        dir('s/empty');
        touch('s/dotonly/.gitkeep');
        touch('s/old/documents/uam.sbp.tomspecs.yaml');
        dir('s/rel/releases/1.0.0');
        touch('s/other/notes.md');
        assert.equal(productFolderState(undefined), 'notSet');
        assert.equal(productFolderState(path.join(ROOT, 's/nothere')), 'missing');
        assert.equal(productFolderState(path.join(ROOT, 's/empty')), 'empty');
        assert.equal(productFolderState(path.join(ROOT, 's/dotonly')), 'empty');
        assert.equal(productFolderState(path.join(ROOT, 's/old')), 'oldLayout');
        assert.equal(productFolderState(path.join(ROOT, 's/rel')), 'releaseLayout');
        assert.equal(productFolderState(path.join(ROOT, 's/other')), 'other');
    });

    test('PRFO-2: the releases by version', () => {
        for (const v of ['1.10.0', '1.2.0', '1.2.0-rc.1', '0.9.1', 'drafts']) { dir(`r/releases/${v}`); }
        touch('r/releases/2.0.0');
        assert.deepEqual(productReleases(path.join(ROOT, 'r')), ['0.9.1', '1.2.0-rc.1', '1.2.0', '1.10.0']);
        assert.deepEqual(productReleases(undefined), []);
        assert.ok(compareVersions('1.2.0', '1.10.0') < 0);
    });

    test('PRFO-3: each finding', () => {
        touch('repo/specs/documents/x.tomspecs.yaml');
        touch('repo/specs/pkg/pubspec.yaml');
        const ctx: ProductCheckContext = {
            root: ROOT,
            questRepositories: ['repo', 'other'],
            repositories: [{ path: '.', cloned: true }, { path: 'repo', cloned: true }, { path: 'repo/specs', cloned: false }],
            otherFolders: [{ ref: 'twin@q2', folder: 'repo/specs/' }],
            projects: [{ id: 'pkg', absolutePath: path.join(ROOT, 'repo/specs/pkg') }, { id: 'lib', absolutePath: path.join(ROOT, 'elsewhere/lib') }],
        };
        const codes = (folder: string | undefined, projects?: string[], c: ProductCheckContext = ctx): string[] =>
            validateProduct({ id: 'p', name: 'P', ...(folder ? { folder } : {}), ...(projects ? { projects } : {}) }, c).map((f) => `${f.code}:${f.severity}`);
        assert.deepEqual(codes('repo/specs', ['lib', 'ghost']), [
            'repositoryNotCloned:warning', 'folderInUse:error', 'oldLayout:information', 'codeInFolder:warning', 'unknownProject:warning',
        ]);
        assert.deepEqual(codes('repo/missing'), ['folderMissing:error']);
        assert.deepEqual(codes('outside/x'), ['folderMissing:error', 'outsideQuestRepositories:error']);
        const noRepos = validateProduct({ id: 'p', name: 'P', folder: 'repo/specs' }, { ...ctx, questRepositories: undefined }).find((f) => f.code === 'outsideQuestRepositories');
        assert.match(noRepos?.message ?? '', /records no repositories/);
        dir('repo/clean');
        assert.deepEqual(codes('repo/clean', ['lib']), [], 'a clean product');
        assert.deepEqual(codes(undefined, ['lib']), [], 'no folder: nothing to check but the projects');
        assert.equal(repositoryOfFolder('repo/specs/x', ctx.repositories!)?.path, 'repo/specs', 'the deepest repository');
        assert.equal(repositoryOfFolder('top/x', ctx.repositories!)?.path, '.', 'else the root');
    });

    test('PRFO-4: the removed product\'s record; the scaffold; the proposal', () => {
        dir('del');
        const product = { id: 'uam', name: 'Tom UAM', description: 'User access.', folder: 'del', projects: ['a', 'b'] };
        const file = writeDeletedProductRecord(path.join(ROOT, 'del'), { quest: 'tom_uam', removedAt: '2026-12-08T10:00:00.000Z', product });
        assert.equal(path.basename(file), PRODUCT_DELETED_FILE);
        const read = readDeletedProductRecord(path.join(ROOT, 'del'));
        assert.deepEqual(read.ok && read.record, { quest: 'tom_uam', removedAt: '2026-12-08T10:00:00.000Z', product });
        const none = readDeletedProductRecord(path.join(ROOT, 's/empty'));
        assert.match(!none.ok ? none.error : '', /holds no product-deleted\.yaml/);

        scaffoldProductFolder(path.join(ROOT, 'new/uam_specs'), { id: 'uam', name: 'Tom UAM', quest: 'tom_uam' });
        assert.ok(fs.statSync(path.join(ROOT, 'new/uam_specs/releases')).isDirectory());
        assert.match(fs.readFileSync(path.join(ROOT, 'new/uam_specs/README.md'), 'utf8'), /^# Tom UAM\n\nThe product folder of `uam@tom_uam`\.[\s\S]*releases\/<version>\//);
        assert.deepEqual(fs.readdirSync(path.join(ROOT, 'new/uam_specs')).sort(), ['README.md', 'releases']);
        touch('kept/README.md', 'mine');
        scaffoldProductFolder(path.join(ROOT, 'kept'), { id: 'k', name: 'K', quest: 'q' });
        assert.equal(fs.readFileSync(path.join(ROOT, 'kept/README.md'), 'utf8'), 'mine', 'an existing README is kept');

        assert.equal(proposedProductFolder(ROOT, 'uam', path.join(ROOT, 'tom_uam/tom_uam_core')), 'tom_uam/uam_specs');
        assert.equal(proposedProductFolder(ROOT, 'uam', undefined), undefined);
        assert.equal(proposedProductFolder(ROOT, 'uam', '/elsewhere/pkg'), undefined, 'outside the root: no proposal');
    });
});
