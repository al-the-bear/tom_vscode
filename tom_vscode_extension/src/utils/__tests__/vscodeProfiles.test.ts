/**
 * The VS Code profiles an install goes into besides the default one (scripts/vscode-profiles.cjs).
 *
 *   VP-1 the user data folder per platform, and the TOM_VSCODE_USER_DIR override
 *   VP-2 the target profiles: those with their own extension list that hold the extension, by name; a profile that
 *        shares the default profile's extensions, one without the extension and one without an extensions.json are
 *        left out; no storage.json, or one without profiles, gives none
 *   VP-3 the extension id from package.json (publisher.name), matched without case
 */

import test, { describe } from 'node:test';
import assert from 'node:assert/strict';
import * as fs from 'fs';
import * as path from 'path';

// eslint-disable-next-line @typescript-eslint/no-require-imports
const vp = require(path.resolve(__dirname, '..', '..', '..', 'scripts', 'vscode-profiles.cjs'));

const SCRATCH = path.resolve(__dirname, '..', '..', '..', '..', '..', '..', 'ztmp');

function userDir(profiles: { name: string; location: string; useDefaultFlags?: Record<string, boolean>; extensions?: string[] }[], withStorage = true): string {
    fs.mkdirSync(SCRATCH, { recursive: true });
    const dir = fs.mkdtempSync(path.join(SCRATCH, 'vscode_extension_261207_vp-'));
    fs.mkdirSync(path.join(dir, 'globalStorage'), { recursive: true });
    if (withStorage) {
        fs.writeFileSync(path.join(dir, 'globalStorage', 'storage.json'), JSON.stringify({
            userDataProfiles: profiles.map(({ name, location, useDefaultFlags }) => ({ name, location, useDefaultFlags })),
        }));
    }
    for (const p of profiles) {
        if (!p.extensions) { continue; }
        fs.mkdirSync(path.join(dir, 'profiles', p.location), { recursive: true });
        fs.writeFileSync(path.join(dir, 'profiles', p.location, 'extensions.json'),
            JSON.stringify(p.extensions.map((id) => ({ identifier: { id }, version: '1.0.0' }))));
    }
    return dir;
}

describe('the VS Code profiles an install goes into', () => {
    test('VP-1: the user data folder', () => {
        assert.equal(vp.userDataDir({ platform: 'darwin', home: '/h', env: {} }), path.join('/h', 'Library', 'Application Support', 'Code', 'User'));
        assert.equal(vp.userDataDir({ platform: 'linux', home: '/h', env: {} }), path.join('/h', '.config', 'Code', 'User'));
        assert.equal(vp.userDataDir({ platform: 'linux', home: '/h', env: { XDG_CONFIG_HOME: '/x' } }), path.join('/x', 'Code', 'User'));
        assert.equal(vp.userDataDir({ platform: 'win32', home: 'C:\\h', env: { APPDATA: 'C:\\h\\AppData\\Roaming' } }), path.join('C:\\h\\AppData\\Roaming', 'Code', 'User'));
        assert.equal(vp.userDataDir({ platform: 'darwin', home: '/h', env: { TOM_VSCODE_USER_DIR: '/custom' } }), '/custom');
    });

    test('VP-2: the target profiles', () => {
        const ext = 'peter-nicolai-alexis-kyaw.tom-ai-extension';
        const dir = userDir([
            { name: 'LeanTest', location: 'a1', useDefaultFlags: { settings: true }, extensions: [ext, 'other.one'] },
            { name: 'Agents', location: 'builtin/agents', useDefaultFlags: { extensions: true }, extensions: [ext] },
            { name: 'Plain', location: 'b2', extensions: ['other.one'] },
            { name: 'Empty', location: 'c3' },
        ]);
        try {
            assert.deepEqual(vp.targetProfiles({ userDir: dir, extensionId: ext }), ['LeanTest']);
        } finally {
            fs.rmSync(dir, { recursive: true, force: true });
        }
        const none = userDir([], false);
        try {
            assert.deepEqual(vp.targetProfiles({ userDir: none, extensionId: ext }), []);
            fs.writeFileSync(path.join(none, 'globalStorage', 'storage.json'), '{}');
            assert.deepEqual(vp.targetProfiles({ userDir: none, extensionId: ext }), []);
        } finally {
            fs.rmSync(none, { recursive: true, force: true });
        }
    });

    test('VP-3: the extension id', () => {
        const id = vp.extensionId(path.resolve(__dirname, '..', '..', '..'));
        const pkg = JSON.parse(fs.readFileSync(path.resolve(__dirname, '..', '..', '..', 'package.json'), 'utf8'));
        assert.equal(id, `${pkg.publisher}.${pkg.name}`);
        const dir = userDir([{ name: 'P', location: 'p', extensions: [id.toUpperCase()] }]);
        try {
            assert.deepEqual(vp.targetProfiles({ userDir: dir, extensionId: id }), ['P']);
        } finally {
            fs.rmSync(dir, { recursive: true, force: true });
        }
    });
});
