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
 *   MBR-5 the Asks index: none ("No open asks in this window"), one ask, two runs' asks with a run waiting at a
 *         review (each a link to its page; a run with an open ask is not listed again); the deadline text
 *   MBR-6 the bars: an ask's from its published view (with and without `timeoutAt`), a review's, a decision's; the
 *         run a bar stands for; a reply's decision; a remote link; the review page and its documents
 */

import test, { after, describe } from 'node:test';
import assert from 'node:assert/strict';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';

import {
    MD_BROWSER_REMOTE_CAPABILITIES, MD_BROWSER_REMOTE_IMAGE_MAX_BYTES, mdAskOfView, mdBarRun, mdBrowserAsksIndex, mdBrowserFileGuard,
    mdBrowserImageDataUrl, mdBrowserRemoteFileUrl, mdBrowserRemoteLinkUrl, mdBrowserRemoteMessageClass, mdBrowserRemoteMessagesOf,
    mdBrowserRemoteNavigateUrl, mdBrowserRemoteSessionMessages, mdBrowserRemoteStart, mdDeadlineText, mdDecisionBar, mdOpenDecisionOf,
    mdReviewBar, mdReviewPage, type MdAskView,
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
        // The ask bar and Grill me / Explain in detail are declared (the remote ask; the assists run in the master).
        assert.equal(mdBrowserRemoteMessageClass('askAnswer'), 'allowed');
        assert.equal(mdBrowserRemoteMessageClass('askKeepFile'), 'inPage');
        assert.equal(mdBrowserRemoteMessageClass('assistQuestion'), 'allowed');
        assert.equal(mdBrowserRemoteMessageClass('assistCancel'), 'allowed');
        assert.equal(mdBrowserRemoteMessageClass('askAnswer', ['editing']), 'refused', 'without askBar');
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
        assert.deepEqual(mdBrowserRemoteStart({ ask: 'mdask_1', review: ' r2 ' }), { ask: 'mdask_1', review: 'r2' });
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

    test('MBR-5: the Asks index', () => {
        const now = Date.UTC(2026, 11, 26, 12, 0);
        assert.match(mdBrowserAsksIndex('w1', 'tom_agent_container', [], [], now), /No open asks in this window\./);
        const ask = (id: string, run: string, extra: Record<string, unknown> = {}): MdAskView => ({
            id, kind: 'mdBrowser', run, title: `Ask ${id}`, createdAt: now - 60_000, data: { file: `docs/${id}.md`, requestId: id, buttons: [], keepFile: true, quest: 'q1', ...extra },
        });
        const one = mdBrowserAsksIndex('w1', 'ws', [ask('a1', 'r1')], [], now);
        assert.match(one, /\| \[Ask a1\]\(\/w\/w1\/markdownBrowser\?ask=a1\) \| q1 \| r1 \| docs\/a1\.md \| .* \| — \|/);
        assert.doesNotMatch(one, /Waiting at a review/);
        const two = mdBrowserAsksIndex('w1', 'ws', [ask('a1', 'r1', { timeoutAt: now + 80 * 60_000 }), ask('a2', 'r2'), { ...ask('x', 'r3'), kind: 'question' }],
            [{ run: 'r2', process: 'p', position: 'p1 › review', todoId: 't2' }, { run: 'r4', process: 'p', position: 'p2 › check', todoId: 't4' }], now);
        assert.match(two, /answer within 1 h 20 min/);
        assert.match(two, /\[Ask a2\]/);
        assert.doesNotMatch(two, /Ask x/, 'questions are the Q&A tab\'s');
        assert.match(two, /## Waiting at a review/);
        assert.match(two, /\| \[r4\]\(\/w\/w1\/markdownBrowser\?review=r4\) \| p2 › check \| t4 \|/);
        assert.doesNotMatch(two, /review=r2/, 'r2 has an open ask');
        assert.equal(mdDeadlineText(undefined, now), '');
        assert.equal(mdDeadlineText(now + 20 * 60_000, now), 'answer within 20 min');
        assert.equal(mdDeadlineText(now + 120 * 60_000, now), 'answer within 2 h');
        assert.equal(mdDeadlineText(now - 1, now), 'the deadline has passed');
    });

    test('MBR-6: the bars, a reply\'s decision, links, the review page', () => {
        const v: MdAskView = { id: 'a1', kind: 'mdBrowser', run: 'r1', title: 'T', createdAt: 1, data: { file: 'docs/a.md', requestId: 'a1', title: 'Go on?', buttons: [{ id: 'finish', label: 'Finish review round' }], keepFile: false, timeoutAt: 99 } };
        assert.deepEqual(mdAskOfView(v), { file: 'docs/a.md', bar: { requestId: 'a1', title: 'Go on?', buttons: [{ id: 'finish', label: 'Finish review round' }], keepFile: false, timeoutAt: 99 } });
        assert.deepEqual(mdAskOfView({ ...v, data: { file: 'docs/a.md', requestId: 'a1', buttons: [] } })?.bar, { requestId: 'a1', buttons: [], keepFile: true });
        assert.equal(mdAskOfView({ ...v, kind: 'question' }), undefined);
        assert.deepEqual(mdReviewBar('r2', 'p › review').buttons, [{ id: 'finish', label: 'Finish review round' }]);
        assert.deepEqual(mdDecisionBar('r2', '', ['A', 'B']), { requestId: 'decision:r2', title: 'Decision', buttons: [{ id: 'decide-1', label: 'A' }, { id: 'decide-2', label: 'B' }], keepFile: true });
        assert.deepEqual(mdBarRun('review:r2'), { kind: 'review', run: 'r2' });
        assert.deepEqual(mdBarRun('decision:r2'), { kind: 'decision', run: 'r2' });
        assert.equal(mdBarRun('mdask_1'), undefined);
        assert.deepEqual(mdOpenDecisionOf({ decision: { run: 'r1', where: 'x', options: ['A'] } }), { run: 'r1', where: 'x', options: ['A'] });
        assert.equal(mdOpenDecisionOf({}), undefined);
        assert.equal(mdOpenDecisionOf(undefined), undefined);
        assert.equal(mdBrowserRemoteLinkUrl({ href: '/w/w1/markdownBrowser?ask=a1' }), '/w/w1/markdownBrowser?ask=a1');
        assert.equal(mdBrowserRemoteLinkUrl({ href: 'other.md' }), null);
        assert.equal(mdBrowserRemoteLinkUrl({ href: '/etc/passwd' }), null);
        const page = mdReviewPage('r2', 'p › review', [{ label: 'Blueprint', path: 'docs/bp.md', exists: true }, { label: 'Notes', path: '', exists: false }, { label: 'Model', path: 'm.yaml', exists: true }]);
        assert.match(page, /waits at the review \*\*p › review\*\*/);
        assert.match(page, /- \[Blueprint\]\(\/w\/all\/markdownBrowser\?file=docs%2Fbp\.md\)/);
        assert.match(page, /- Notes — not found here/);
        assert.match(page, /- Model \(m\.yaml\) — opens at the desk/);
    });
});
