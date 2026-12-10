/**
 * File names in answers as links (pefix9; src/utils/answerFileLinks.ts, src/services/answerFileLinksLive.ts).
 *
 *   AF-1 the token finder: names and relative paths ending in a known extension; trailing punctuation is not part
 *        of a name; nothing in fenced code blocks, existing links, autolinks or URLs; an inline code span holding only
 *        a path is one token (spaces allowed); a bare extension, a longer extension and an unknown one are not names
 *   AF-2 the resolver's order: absolute as it is; the quest folder, then the workspace folder, then the root, then
 *        the search by name; nothing found → undefined
 *   AF-3 the Markdown: resolved names become `tomai-file:` links (an inline code span stays code inside the link),
 *        unresolved ones stay text, each name resolved once; the href round-trips; the files of an answer in order
 *   AF-4 opening a link: `*.md` in the MD Browser, anything else in the editor; other messages are not taken
 *   AF-5 the Q and A page (dom): an answer rendered with its links (the host's pipeline) — the link underlined in the
 *        link colour; a click posts `openFileLink` with the href and the webview does not follow it
 */

import test, { describe } from 'node:test';
import assert from 'node:assert/strict';
import * as fs from 'fs';
import * as path from 'path';
import { JSDOM } from 'jsdom';

import { ANSWER_FILE_EXTENSIONS, fileLinkHref, fileLinkTarget, findFileNameTokens, linkFileNames, resolveFileName, resolvedFileNames, type FileLinkContext } from '../answerFileLinks.js';
import { renderQuestLogMarkdown } from '../questLogMarkdown.js';

const EXT = path.resolve(__dirname, '..', '..', '..');
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Json = any;
const names = (text: string): string[] => findFileNameTokens(text).map((t) => t.name);

describe('file names in answers', () => {
    test('AFL-1: the token finder', () => {
        assert.deepEqual(names('See overview.vscode_extension.md and src/utils/a.ts.'), ['overview.vscode_extension.md', 'src/utils/a.ts'], 'a trailing full stop is not part of the name');
        assert.deepEqual(names('Files: a.json, b.yaml; c.dart! (d.java) "e.csv"? f.txt:'), ['a.json', 'b.yaml', 'c.dart', 'd.java', 'e.csv', 'f.txt']);
        assert.deepEqual(names('```ts\nimport x from "./x.ts";\n```\nafter g.md'), ['g.md'], 'not in a fenced code block');
        assert.deepEqual(names('~~~\nh.md\n~~~'), [], 'a tilde fence too');
        assert.deepEqual(names('[the guide](doc/user_guide.md) and <file:///tmp/x.md> and https://x.org/a/readme.md'), [], 'links, autolinks and URLs are left alone');
        assert.deepEqual(names('the file `ideas/02_Blueprint/01_Initial Version/x.md` here'), ['ideas/02_Blueprint/01_Initial Version/x.md'], 'an inline code span with a path with spaces');
        const code = findFileNameTokens('run `npm test` then `a b.md`');
        assert.deepEqual(code.map((t) => [t.name, t.inlineCode]), [['a b.md', true]], 'code that is no path is not a name');
        assert.deepEqual(names('.md alone, file.md.bak, x.unknownext, version 1.5, e.g. this'), [], 'no bare extension, longer extension, unknown one');
        assert.deepEqual(names('Ü-Datei über_ä.md'), ['über_ä.md'], 'letters of any script');
        assert.ok(ANSWER_FILE_EXTENSIONS.includes('md') && ANSWER_FILE_EXTENSIONS.includes('dart') && ANSWER_FILE_EXTENSIONS.includes('lock'), 'one list');
    });

    test('AFL-2: the resolver\'s order', () => {
        const existing = new Set(['/q/x.md', '/w/x.md', '/w/y.md', '/r/y.md', '/r/z.md', '/abs/a.ts']);
        const searched: string[] = [];
        const ctx: FileLinkContext = {
            questFolder: '/q', workspaceFolder: '/w', root: '/r',
            isFile: (p) => existing.has(p.split(path.sep).join('/')),
            searchByName: (n) => { searched.push(n); return n === 'deep.dart' ? '/w/lib/src/deep.dart' : undefined; },
        };
        const norm = (p?: string): string | undefined => p?.split(path.sep).join('/');
        assert.equal(norm(resolveFileName('x.md', ctx)), '/q/x.md', 'the quest folder first');
        assert.equal(norm(resolveFileName('y.md', ctx)), '/w/y.md', 'then the workspace folder');
        assert.equal(norm(resolveFileName('z.md', ctx)), '/r/z.md', 'then the root');
        assert.equal(resolveFileName('deep.dart', ctx), '/w/lib/src/deep.dart', 'then the search by name');
        assert.equal(resolveFileName('/abs/a.ts', ctx), '/abs/a.ts', 'an absolute path as it is');
        assert.equal(resolveFileName('none.md', ctx), undefined);
        assert.deepEqual(searched, ['deep.dart', 'none.md'], 'the search only when the folders have nothing');
    });

    test('AFL-3: the Markdown', () => {
        const calls: string[] = [];
        const resolve = (n: string): string | undefined => { calls.push(n); return n === 'missing.md' ? undefined : `/ws/${n}`; };
        const out = linkFileNames('Read a.md, then `b.ts` and a.md again; missing.md stays.', resolve);
        assert.equal(out, `Read [a.md](${fileLinkHref('/ws/a.md')}), then [\`b.ts\`](${fileLinkHref('/ws/b.ts')}) and [a.md](${fileLinkHref('/ws/a.md')}) again; missing.md stays.`);
        assert.deepEqual(calls, ['a.md', 'b.ts', 'missing.md'], 'each name resolved once');
        assert.equal(fileLinkTarget(fileLinkHref('/a b/ü.md')), '/a b/ü.md');
        assert.equal(fileLinkTarget('https://x.org'), undefined);
        assert.deepEqual(resolvedFileNames('a.md b.ts a.md missing.md', resolve), [{ name: 'a.md', path: '/ws/a.md' }, { name: 'b.ts', path: '/ws/b.ts' }]);
        assert.equal(linkFileNames('no names here', resolve), 'no names here');
        const html = renderQuestLogMarkdown(linkFileNames('See `c d.md`.', (n) => `/ws/${n}`));
        assert.match(html, /<a href="tomai-file:%2Fws%2Fc%20d\.md"><code>c d\.md<\/code><\/a>/, 'the renderer keeps the link');
    });

    test('AFL-4: opening a link', async (t) => {
        const { installVscodeStub } = await import('../../tools/__tests__/_vscode-stub.js');
        const vs = installVscodeStub({});
        t.after(() => vs.restore());
        const { handleFileLinkMessage } = await import('../../services/answerFileLinksLive.js');
        const opened: string[] = [];
        const openers = { openMarkdown: async (p: string) => { opened.push(`md ${p}`); }, openInEditor: async (p: string) => { opened.push(`editor ${p}`); } };
        assert.equal(handleFileLinkMessage({ type: 'openFileLink', href: fileLinkHref('/ws/notes/a.md') }, openers), true);
        assert.equal(handleFileLinkMessage({ type: 'openFileLink', href: fileLinkHref('/ws/lib/b.dart') }, openers), true);
        assert.equal(handleFileLinkMessage({ type: 'openFileLink', href: 'https://x.org' }, openers), true, 'taken, nothing opened');
        assert.equal(handleFileLinkMessage({ type: 'other' }, openers), false);
        assert.deepEqual(opened, ['md /ws/notes/a.md', 'editor /ws/lib/b.dart']);
    });

    test('AFL-5: the Q and A page', (t) => {
        const src = (...p: string[]): string => fs.readFileSync(path.join(EXT, ...p), 'utf8');
        const dom = new JSDOM(src('media', 'qaPanel', 'index.html').replace(/<script[\s\S]*?<\/script>/g, ''), { runScripts: 'outside-only' });
        const w = dom.window as Json;
        t.after(() => w.close());
        const posted: Json[] = [];
        w.acquireVsCodeApi = () => ({ postMessage: (m: Json) => posted.push(JSON.parse(JSON.stringify(m))) });
        w.__INIT__ = {};
        w.eval(src('media', 'qaPanel', 'main.js'));
        const answerHtml = renderQuestLogMarkdown(linkFileNames('Wrote overview.q1.md and lib/a.dart.', (n) => `/ws/${n}`));
        const row = { key: 'q1|g-1', kind: 'answerGiven', time: '2026-11-19T10:00:00Z', host: 'mbp', quest: 'q1', title: 'Done', open: false, isNew: false, stored: true, unread: false };
        w.dispatchEvent(new w.MessageEvent('message', { data: {
            type: 'state', tab: 'answers', filter: { scope: 'current', selected: [] }, currentQuest: 'q1', allQuests: ['q1'], quests: ['q1'], counts: {}, search: '',
            questions: [], answers: [row], decisions: [], total: 1, unread: 0, limit: 200,
            selected: { key: 'q1|g-1', kind: 'answerGiven', stored: true, id: 'a1', title: 'Done', time: '2026-11-19T10:00:00Z', host: 'mbp', quest: 'q1', answerHtml, prompts: [], todos: [] },
        } }));
        const links = [...w.document.querySelectorAll('a[href^="tomai-file:"]')];
        assert.deepEqual(links.map((a: Json) => [a.textContent, fileLinkTarget(a.getAttribute('href'))]), [['overview.q1.md', '/ws/overview.q1.md'], ['lib/a.dart', '/ws/lib/a.dart']]);
        assert.match(src('media', 'qaPanel', 'style.css'), /a\[href\^="tomai-file:"\][^{]*\{[^}]*color: var\(--vscode-textLink-foreground\); text-decoration: underline/);
        posted.length = 0;
        const ev = new w.MouseEvent('click', { bubbles: true, cancelable: true });
        links[0].dispatchEvent(ev);
        assert.deepEqual(posted, [{ type: 'openFileLink', href: links[0].getAttribute('href') }]);
        assert.equal(ev.defaultPrevented, true, 'the webview does not follow the href');
    });
});
