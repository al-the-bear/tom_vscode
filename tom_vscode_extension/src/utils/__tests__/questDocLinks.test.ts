/**
 * What a link in a rendered quest document opens (src/utils/questDocLinks.ts): the @WS Documentation tabs, its
 * Documents pane and the @CHAT Live Trail.
 *
 *   QDL-1 a URL opens externally; `#anchor` stays in the viewer
 *   QDL-2 a Markdown file, relative to the document it is in, opens in the MD Browser; an anchor after it is kept off
 *   QDL-3 any other file opens in the editor, at the line `#L<n>` names
 *   QDL-4 a file that is not there says so
 */

import test, { after, describe } from 'node:test';
import assert from 'node:assert/strict';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';

import { installVscodeStub } from '../../tools/__tests__/_vscode-stub.js';
installVscodeStub({});

import { questDocLinkOpening } from '../questDocLinks.js';

const dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'quest-doc-links-')));
after(() => fs.rmSync(dir, { recursive: true, force: true }));
fs.mkdirSync(path.join(dir, 'quest', 'notes'), { recursive: true });
fs.mkdirSync(path.join(dir, 'other'), { recursive: true });
const overview = path.join(dir, 'quest', 'overview.q.md');
fs.writeFileSync(overview, '# Q\n');
fs.writeFileSync(path.join(dir, 'quest', 'notes', 'quest-notes.md'), '# Notes\n');
fs.writeFileSync(path.join(dir, 'other', 'design.md'), '# Design\n');
fs.writeFileSync(path.join(dir, 'other', 'code.ts'), 'export {};\n');

describe('questDocLinkOpening', () => {
    test('QDL-1: URLs and anchors', () => {
        assert.deepEqual(questDocLinkOpening('https://example.com/a', overview, dir), { kind: 'external', url: 'https://example.com/a' });
        assert.deepEqual(questDocLinkOpening('mailto:a@b.c', overview, dir), { kind: 'external', url: 'mailto:a@b.c' });
        assert.deepEqual(questDocLinkOpening('#purpose', overview, dir), { kind: 'anchor', anchor: 'purpose' });
    });

    test('QDL-2: a Markdown file, relative to the document', () => {
        assert.deepEqual(questDocLinkOpening('notes/quest-notes.md', overview, dir), { kind: 'markdown', filePath: path.join(dir, 'quest', 'notes', 'quest-notes.md') });
        assert.deepEqual(questDocLinkOpening('../other/design.md#scope', overview, dir), { kind: 'markdown', filePath: path.join(dir, 'other', 'design.md') });
        assert.deepEqual(questDocLinkOpening('other/design.md', overview, dir), { kind: 'markdown', filePath: path.join(dir, 'other', 'design.md') }, 'workspace-relative as the fallback');
    });

    test('QDL-3: any other file in the editor, at its line', () => {
        assert.deepEqual(questDocLinkOpening('../other/code.ts', overview, dir), { kind: 'editor', filePath: path.join(dir, 'other', 'code.ts') });
        assert.deepEqual(questDocLinkOpening('../other/code.ts#L12', overview, dir), { kind: 'editor', filePath: path.join(dir, 'other', 'code.ts'), line: 12 });
    });

    test('QDL-4: a file that is not there', () => {
        const r = questDocLinkOpening('missing.md', overview, dir);
        assert.equal(r.kind, 'none');
        assert.match((r as { reason: string }).reason, /missing\.md/);
    });
});
