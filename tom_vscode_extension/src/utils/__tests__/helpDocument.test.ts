/**
 * The document @T: Show Extension Help opens (utils/helpDocument.ts): the users' overview.
 *
 *   HD-1 an installed VSIX: its readme.md (MARKETPLACE.md, packed by vsce --readme-path)
 *   HD-2 a checkout: MARKETPLACE.md itself; neither there: undefined
 */

import test, { describe } from 'node:test';
import assert from 'node:assert/strict';
import * as path from 'path';
import { helpDocumentPath } from '../helpDocument';

describe('the help document', () => {
    test('HD-1: an installed VSIX opens its readme.md', () => {
        const has = new Set([path.join('/ext', 'readme.md')]);
        assert.equal(helpDocumentPath('/ext', (p) => has.has(p)), path.join('/ext', 'readme.md'));
    });

    test('HD-2: a checkout opens MARKETPLACE.md; nothing there answers undefined', () => {
        const has = new Set([path.join('/ext', 'MARKETPLACE.md'), path.join('/ext', 'README.md')]);
        assert.equal(helpDocumentPath('/ext', (p) => has.has(p)), path.join('/ext', 'MARKETPLACE.md'));
        assert.equal(helpDocumentPath('/ext', () => false), undefined);
    });
});
