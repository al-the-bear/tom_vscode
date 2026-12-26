/**
 * The MD Browser on the remote (utils/mdBrowserRemote.ts; the idea remote_control, part-mdbrowser).
 *
 *   MBR-1 the capabilities: never `desk`, never `readableExchange`; the allow-list per class — the editing, review
 *         and navigation messages allowed, the desk-only and readable-exchange messages refused, a todo link mapped,
 *         the open editors and Keep this file kept in the page; a capability not declared refuses its messages; a
 *         message the protocol does not know is refused
 *   MBR-2 the URL parameters (`file`, `anchor`); the mapped todo link's URL; a file's remote URL
 *   MBR-3 the file guard: a workspace `.md` file (absolute or relative), `_ai` through its symlink; refused: outside
 *         the workspace, `..` out of it, a symlink out of it, a non-Markdown file, a missing file
 *   MBR-4 images: the data URL of a small image, none for a large one or a file of no image type
 */

import test, { after, describe } from 'node:test';
import assert from 'node:assert/strict';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';

import {
    MD_BROWSER_REMOTE_CAPABILITIES, MD_BROWSER_REMOTE_IMAGE_MAX_BYTES, mdBrowserFileGuard, mdBrowserImageDataUrl, mdBrowserRemoteFileUrl,
    mdBrowserRemoteMessageClass, mdBrowserRemoteMessagesOf, mdBrowserRemoteNavigateUrl, mdBrowserRemoteSessionMessages, mdBrowserRemoteStart,
} from '../mdBrowserRemote';
import { MD_BROWSER_PAGE_MESSAGES } from '../mdBrowserProtocol';

const tmp = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'mdb-remote-')));
after(() => { fs.rmSync(tmp, { recursive: true, force: true }); });

describe('the MD Browser on the remote', () => {
    test('MBR-1: capabilities and the allow-list', () => {
        assert.ok(!MD_BROWSER_REMOTE_CAPABILITIES.includes('desk'));
        assert.ok(!MD_BROWSER_REMOTE_CAPABILITIES.includes('readableExchange'));
        for (const t of ['webviewReady', 'reload', 'reconnect', 'setCrlf', 'renderMarkdown', 'panelSettings', 'applyEdit', 'editHolder',
            'reviewMark', 'reviewAllChanges', 'reviewAuthorChanges', 'navigateLink', 'goBack', 'goForward', 'readingPosition',
            'mdBrowserGetGroups', 'mdBrowserGetFiles', 'mdBrowserLoadFile']) {
            assert.equal(mdBrowserRemoteMessageClass(t), 'allowed', t);
        }
        assert.deepEqual(mdBrowserRemoteMessagesOf('refused').filter((t) => ['openInEditor', 'openExternal', 'openMarkdownPreview', 'mdBrowserBrowseFile',
            'readableExport', 'readableImport', 'readableImportApply'].includes(t)).sort(),
        ['mdBrowserBrowseFile', 'openExternal', 'openInEditor', 'openMarkdownPreview', 'readableExport', 'readableImport', 'readableImportApply']);
        assert.equal(mdBrowserRemoteMessageClass('revealTodo'), 'mapped');
        assert.equal(mdBrowserRemoteMessageClass('editState'), 'inPage');
        // The ask bar and the assists come with the remote ask: until it declares them, they are refused.
        assert.equal(mdBrowserRemoteMessageClass('askAnswer'), 'refused');
        assert.equal(mdBrowserRemoteMessageClass('askAnswer', [...MD_BROWSER_REMOTE_CAPABILITIES, 'askBar']), 'allowed');
        assert.equal(mdBrowserRemoteMessageClass('askKeepFile', [...MD_BROWSER_REMOTE_CAPABILITIES, 'askBar']), 'inPage');
        assert.equal(mdBrowserRemoteMessageClass('assistQuestion', [...MD_BROWSER_REMOTE_CAPABILITIES, 'assists']), 'allowed');
        // `desk` stays refused even when a caller lists it.
        assert.equal(mdBrowserRemoteMessageClass('openInEditor', [...MD_BROWSER_REMOTE_CAPABILITIES, 'desk']), 'refused');
        assert.equal(mdBrowserRemoteMessageClass('applyEdit', ['navigation']), 'refused', 'a capability not declared');
        assert.equal(mdBrowserRemoteMessageClass('formatDisk'), 'refused', 'unknown to the protocol');
        // Every protocol message has a class; the session gets the allowed and in-page ones, never a refused one.
        const session = mdBrowserRemoteSessionMessages();
        for (const t of Object.keys(MD_BROWSER_PAGE_MESSAGES)) {
            const cls = mdBrowserRemoteMessageClass(t);
            assert.equal(session.includes(t), cls === 'allowed' || cls === 'inPage', t);
        }
    });

    test('MBR-2: the URL parameters and URLs', () => {
        assert.deepEqual(mdBrowserRemoteStart({ file: 'doc/a.md', anchor: 'intro' }), { file: 'doc/a.md', anchor: 'intro' });
        assert.deepEqual(mdBrowserRemoteStart({ file: '  ', anchor: '' }), {});
        assert.deepEqual(mdBrowserRemoteStart({}), {});
        assert.equal(mdBrowserRemoteNavigateUrl({ type: 'revealTodo', quest: 'q1', id: 'abc1_x' }), '/w/all/questTodoPanel?quest=q1&todo=abc1_x');
        assert.equal(mdBrowserRemoteNavigateUrl({ type: 'revealTodo', quest: '', id: 'abc1_x' }), '/w/all/questTodoPanel?todo=abc1_x');
        assert.equal(mdBrowserRemoteNavigateUrl({ type: 'revealTodo', id: '' }), undefined);
        assert.equal(mdBrowserRemoteNavigateUrl({ type: 'openInEditor' }), undefined);
        assert.equal(mdBrowserRemoteFileUrl('doc/a b.md', 'x'), '/w/all/markdownBrowser?anchor=x&file=doc%2Fa%20b.md');
    });

    test('MBR-3: the file guard', () => {
        const ws = path.join(tmp, 'ws');
        const shared = path.join(tmp, 'shared_ai');
        const outside = path.join(tmp, 'outside');
        for (const d of [ws, shared, outside, path.join(ws, 'doc'), path.join(shared, 'quests')]) { fs.mkdirSync(d, { recursive: true }); }
        fs.writeFileSync(path.join(ws, 'doc', 'a.md'), '# a\n');
        fs.writeFileSync(path.join(ws, 'doc', 'b.ts'), 'x\n');
        fs.writeFileSync(path.join(shared, 'quests', 'q.md'), '# q\n');
        fs.writeFileSync(path.join(outside, 'secret.md'), '# no\n');
        fs.symlinkSync(shared, path.join(ws, '_ai'));
        fs.symlinkSync(path.join(outside, 'secret.md'), path.join(ws, 'doc', 'link.md'));
        const roots = { workspaceRoot: ws, aiRoot: path.join(ws, '_ai') };
        const real = (p: string): string => fs.realpathSync(p);

        assert.deepEqual(mdBrowserFileGuard('doc/a.md', roots, real), { ok: true, path: path.join(ws, 'doc', 'a.md') });
        assert.deepEqual(mdBrowserFileGuard(path.join(ws, 'doc', 'a.md'), roots, real), { ok: true, path: path.join(ws, 'doc', 'a.md') });
        assert.deepEqual(mdBrowserFileGuard('_ai/quests/q.md', roots, real), { ok: true, path: path.join(shared, 'quests', 'q.md') }, '_ai through its symlink');
        const refused = (file: string): string => {
            const r = mdBrowserFileGuard(file, roots, real);
            assert.equal(r.ok, false, file);
            return (r as { error: string }).error;
        };
        assert.match(refused(path.join(outside, 'secret.md')), /not in the workspace/);
        assert.match(refused('../outside/secret.md'), /not in the workspace/);
        assert.match(refused('doc/link.md'), /not in the workspace/, 'a symlink out of the workspace');
        assert.match(refused('doc/b.ts'), /no Markdown file/);
        assert.match(refused('doc/missing.md'), /File not found/);
        assert.match(mdBrowserFileGuard('doc/a.md', {}, real).ok ? '' : 'refused', /refused/, 'no workspace root: a relative path is refused');
    });

    test('MBR-4: images as data URLs', () => {
        const small = new Uint8Array([137, 80, 78, 71]);
        assert.equal(mdBrowserImageDataUrl('/x/p.png', small), `data:image/png;base64,${Buffer.from(small).toString('base64')}`);
        assert.match(mdBrowserImageDataUrl('/x/p.SVG', small) ?? '', /^data:image\/svg\+xml;base64,/);
        assert.equal(mdBrowserImageDataUrl('/x/p.png', new Uint8Array(MD_BROWSER_REMOTE_IMAGE_MAX_BYTES + 1)), undefined);
        assert.equal(mdBrowserImageDataUrl('/x/p.txt', small), undefined);
    });
});
