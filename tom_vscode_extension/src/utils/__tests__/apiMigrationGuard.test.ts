/**
 * The API-migration copy's activation guard (utils/apiMigrationGuard.ts, DP-part-branches-2).
 *
 *   AMG-1 outside an Extension Development Host the copy refuses, also when the real extension is not loaded
 *   AMG-2 in a Development Host with the real extension loaded it refuses
 *   AMG-3 in a Development Host without the real extension it activates
 *   AMG-4 package.json carries the copy's name and display name and the real extension's publisher, and the real
 *         extension's id the guard looks for is that publisher's `tom-ai-extension`
 *   AMG-5 activate() in extension.ts asks the guard before anything else and shows the message when it refuses
 */

import test, { describe } from 'node:test';
import assert from 'node:assert/strict';
import * as fs from 'node:fs';
import * as path from 'node:path';

import { API_MIGRATION_BLOCKED_MESSAGE, REAL_EXTENSION_ID, apiMigrationGuard } from '../apiMigrationGuard.js';

const EXT_ROOT = path.resolve(__dirname, '..', '..', '..');

describe('apiMigrationGuard', () => {
    test('AMG-1 refuses outside an Extension Development Host', () => {
        assert.deepEqual(apiMigrationGuard({ inDevelopmentHost: false, realExtensionLoaded: false }), { activate: false, reason: 'notDevelopmentHost' });
        assert.deepEqual(apiMigrationGuard({ inDevelopmentHost: false, realExtensionLoaded: true }), { activate: false, reason: 'notDevelopmentHost' });
    });

    test('AMG-2 refuses in a Development Host with the real extension loaded', () => {
        assert.deepEqual(apiMigrationGuard({ inDevelopmentHost: true, realExtensionLoaded: true }), { activate: false, reason: 'realExtensionLoaded' });
    });

    test('AMG-3 activates in a Development Host without the real extension', () => {
        assert.deepEqual(apiMigrationGuard({ inDevelopmentHost: true, realExtensionLoaded: false }), { activate: true });
    });

    test('AMG-4 package.json names the copy, the guard names the real extension', () => {
        const pkg = JSON.parse(fs.readFileSync(path.join(EXT_ROOT, 'package.json'), 'utf8'));
        assert.equal(pkg.name, 'tom-ai-extension-api-migration');
        assert.equal(pkg.displayName, '@Tom (API migration — do not install)');
        assert.equal(REAL_EXTENSION_ID, `${pkg.publisher}.tom-ai-extension`);
        assert.equal(API_MIGRATION_BLOCKED_MESSAGE, 'API migration copy — not for installation');
    });

    test('AMG-5 activate() runs the guard first and stops when it refuses', () => {
        const src = fs.readFileSync(path.join(EXT_ROOT, 'src', 'extension.ts'), 'utf8');
        const body = src.slice(src.indexOf('export async function activate('));
        const firstStatement = body.slice(body.indexOf('{') + 1).trimStart();
        assert.match(firstStatement, /^if \(!activateApiMigrationCopy\(context\)\) \{ return; \}/);
        assert.match(src, /function activateApiMigrationCopy\(context: vscode\.ExtensionContext\): boolean \{[\s\S]*?apiMigrationGuard\(\{[\s\S]*?ExtensionMode\.Development[\s\S]*?getExtension\(REAL_EXTENSION_ID\)[\s\S]*?showWarningMessage\(API_MIGRATION_BLOCKED_MESSAGE\)/);
    });
});
