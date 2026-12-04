/**
 * Todo id and file name links in the places the pefix group left out (vscimpb207): the MD Browser (todo ids), the
 * @CHAT Logs Live Trail tab and the queue's inline answer preview (file names).
 *
 *   LK-1 the todo id index (utils/todoIdIndex.ts): every quest's live todo files (`-archived` / `-deleted` left out),
 *        built again when a file changes; `todoIdsIn` answers only the ids a text names that exist — a bare id of the
 *        preferred quest when it has it, `<quest>/<id>` only when that quest has it, an id-shaped word no quest holds
 *        not at all
 *   LK-2 the MD Browser page: the ids `todoIds` names are links (in prose and in inline code, `<quest>/<id>` as one
 *        link), an unknown one and one inside a code block are not; a click posts `revealTodo` with quest and id;
 *        without `todoIds` (an older host) nothing is linked
 *   LK-3 the Live Trail: file names are linked in its `### 💬 assistant` sections only (a `##` the answer writes stays in
 *        the section), not in prompts or tool output; through the live wrapper with a search context
 *   LK-4 the queue's inline answer preview: the names of `answerFiles` are `tomai-file:` links (a name that is part of a
 *        longer one is not), the click posts `openFileLink`; expanded and collapsed again the links stay; the host's
 *        map is per name over the answer and its repetitions, cached per text
 */

import test, { after, describe } from 'node:test';
import assert from 'node:assert/strict';
import * as fs from 'fs';
import * as path from 'path';
import { JSDOM } from 'jsdom';

import { installVscodeStub } from '../../tools/__tests__/_vscode-stub.js';

const ROOT = path.join(__dirname, '..', '..', '..');
const SANDBOX = fs.realpathSync(fs.mkdtempSync(path.join(ROOT, '..', '..', '..', 'ztmp', 'vscode_extension_261204_vscimpb207_lk-')));
installVscodeStub({ workspaceFolders: [SANDBOX] });

import { isLiveTodoFile, todoIdIndex, todoIdsIn, todoIdsOfText } from '../todoIdIndex.js';
import { fileLinkTarget, linkLiveTrailAnswers } from '../answerFileLinks.js';
import { answerFileMap, linkLiveTrailFiles } from '../../services/answerFileLinksLive.js';

after(() => fs.rmSync(SANDBOX, { recursive: true, force: true }));
const put = (p: string, text: string): string => { fs.mkdirSync(path.dirname(p), { recursive: true }); fs.writeFileSync(p, text); return p; };
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Win = any;

const QUESTS = path.join(SANDBOX, '_ai', 'quests');
put(path.join(QUESTS, 'alpha', 'todos.alpha.todo.yaml'), 'todos:\n  - id: abc1_alda-first\n    title: x\n  - id: "abc2_alda-second"\n    title: y\n');
put(path.join(QUESTS, 'alpha', 'todos-archived.alpha.todo.yaml'), 'todos:\n  - id: old1_alda-gone\n');
put(path.join(QUESTS, 'beta', 'todos.beta.todo.yaml'), 'todos:\n  - id: abc1_alda-first\n  - id: bet1_alda-beta-only\n');

const ctx = (files: Record<string, string>) => ({
    workspaceFolder: SANDBOX,
    isFile: (abs: string) => Object.values(files).includes(abs) || fs.existsSync(abs),
    searchByName: (rel: string) => files[rel],
});

describe('todo id and file name links (vscimpb207)', () => {
    test('LK-1: the todo id index', () => {
        assert.deepEqual(todoIdsOfText('todos:\n  - id: a1_x\n    note: "id: not_this"\n  - id: \'b2_y\'\n'), ['a1_x', 'b2_y']);
        assert.equal(isLiveTodoFile('todos.alpha.todo.yaml'), true);
        assert.equal(isLiveTodoFile('todos-archived.alpha.todo.yaml'), false);
        assert.equal(isLiveTodoFile('todos-deleted.alpha.todo.yaml'), false);
        const index = todoIdIndex(QUESTS);
        assert.deepEqual(index.get('abc1_alda-first'), ['alpha', 'beta']);
        assert.equal(index.get('old1_alda-gone'), undefined, 'archived todos are not linked');
        const text = 'See abc1_alda-first, beta/bet1_alda-beta-only, alpha/bet1_alda-beta-only, abc2_alda-second. and not_a_todo or old1_alda-gone.';
        assert.deepEqual(todoIdsIn(text, index, 'beta'), {
            'abc1_alda-first': 'beta',
            'beta/bet1_alda-beta-only': 'beta',
            'abc2_alda-second': 'alpha',
        });
        assert.equal(todoIdsIn('abc1_alda-first', index, '')['abc1_alda-first'], 'alpha', 'not the preferred quest\'s: the first');
        // A new todo: the index is built again.
        const file = path.join(QUESTS, 'beta', 'todos.beta.todo.yaml');
        fs.appendFileSync(file, '  - id: new1_alda-added\n');
        fs.utimesSync(file, new Date(Date.now() + 5000), new Date(Date.now() + 5000));
        assert.deepEqual(todoIdIndex(QUESTS).get('new1_alda-added'), ['beta']);
    });

    test('LK-2: the MD Browser links the todo ids it is given', async () => {
        const asset = (f: string): string => fs.readFileSync(path.join(ROOT, 'media', 'markdownBrowser', f), 'utf-8');
        const page = (): { w: Win; posted: Array<Record<string, unknown>> } => {
            const body = asset('index.html').split('<body>')[1].split('<script')[0].replace(/\{\{[a-zA-Z]+\}\}/g, '');
            const dom = new JSDOM(`<!DOCTYPE html><body>${body}</body>`, { runScripts: 'outside-only', pretendToBeVisual: true });
            const w = dom.window as Win;
            const posted: Array<Record<string, unknown>> = [];
            w.acquireVsCodeApi = () => ({ postMessage: (m: Record<string, unknown>) => posted.push(JSON.parse(JSON.stringify(m))), setState: () => undefined });
            w.eval(fs.readFileSync(path.join(ROOT, 'node_modules', 'marked', 'lib', 'marked.umd.js'), 'utf-8'));
            w.eval(fs.readFileSync(path.join(ROOT, 'media', 'shared', 'mdQuestions.js'), 'utf-8'));
            for (const f of ['blocks.js', 'teamReview.js', 'main.js']) { w.eval(asset(f)); }
            return { w, posted };
        };
        const text = '# Plan\n\nDone in abc1_alda-first and `beta/bet1_alda-beta-only`; not unknown_todo-id.\n\n```\nabc2_alda-second in code\n```\n';
        const msg = { type: 'mdContent', content: text, filePath: '/ws/plan.md', relativePath: 'plan.md', crlf: false,
            todoIds: { 'abc1_alda-first': 'alpha', 'beta/bet1_alda-beta-only': 'beta', 'abc2_alda-second': 'alpha' } };
        const { w, posted } = page();
        w.dispatchEvent(new w.MessageEvent('message', { data: msg }));
        await new Promise((r) => setTimeout(r, 30));
        const links = [...w.document.querySelectorAll('#contentArea a.todo-id-link')];
        assert.deepEqual(links.map((a: Win) => [a.textContent, a.dataset.todoLinkQuest, a.dataset.todoLink]), [
            ['abc1_alda-first', 'alpha', 'abc1_alda-first'],
            ['beta/bet1_alda-beta-only', 'beta', 'bet1_alda-beta-only'],
        ], 'prose and inline code; not the unknown id, not inside the code block');
        links[0].dispatchEvent(new w.MouseEvent('click', { bubbles: true, cancelable: true }));
        assert.deepEqual(posted.filter((m) => m.type === 'revealTodo'), [{ type: 'revealTodo', quest: 'alpha', id: 'abc1_alda-first' }]);
        // An older host sends no ids: nothing is linked.
        const old = page();
        old.w.dispatchEvent(new old.w.MessageEvent('message', { data: { ...msg, todoIds: undefined } }));
        await new Promise((r) => setTimeout(r, 30));
        assert.equal(old.w.document.querySelectorAll('#contentArea a.todo-id-link').length, 0);
    });

    test('LK-3: the Live Trail links file names in its answers only', () => {
        const trail = [
            '## 🚀 PROMPT 20261204_120000 [agentSdk]', '', '> User: fix src/a.ts please', '',
            '### 🔧 Bash [toolu_1]', '', '```', 'cat src/a.ts', '```', '',
            '### 💬 assistant', '', 'I changed src/a.ts.', '', '## Files', '', '- doc/guide.md', '',
            '### 🧠 thinking', '', 'maybe src/a.ts again', '',
            '### ✅ DONE (rounds=1)',
        ].join('\n');
        const marked: string[] = [];
        const out = linkLiveTrailAnswers(trail, (md) => { marked.push(md); return md.replace(/src\/a\.ts|doc\/guide\.md/g, '[$&](L)'); });
        assert.equal(marked.length, 1, 'one answer section');
        assert.match(marked[0], /I changed src\/a\.ts\.[\s\S]*## Files[\s\S]*doc\/guide\.md/, 'its own `##` stays inside it');
        assert.match(out, /> User: fix src\/a\.ts please/, 'the prompt as it is');
        assert.match(out, /cat src\/a\.ts\n```/, 'the tool output as it is');
        assert.match(out, /maybe src\/a\.ts again/, 'thinking as it is');
        assert.match(out, /I changed \[src\/a\.ts\]\(L\)\.[\s\S]*- \[doc\/guide\.md\]\(L\)/);

        const a = put(path.join(SANDBOX, 'src', 'a.ts'), 'x');
        const live = linkLiveTrailFiles(trail, ctx({}));
        const hrefs = [...live.matchAll(/\]\((tomai-file:[^)]+)\)/g)].map((m) => fileLinkTarget(m[1]));
        assert.deepEqual(hrefs, [a], 'the answer\'s src/a.ts; doc/guide.md does not exist; the prompt and tools untouched');
    });

    test('LK-4: the queue\'s inline answer preview links its files', async (t) => {
        const media = (...p: string[]): string => fs.readFileSync(path.join(ROOT, 'media', ...p), 'utf-8');
        const long = `I wrote src/a.ts and doc/guide.md; see also src/a.tsx (no link).${' More text.'.repeat(80)} Last: doc/guide.md`;
        const files = { 'src/a.ts': '/ws/src/a.ts', 'doc/guide.md': '/ws/doc/guide.md' };
        const item = { id: 'q1', type: 'normal', status: 'sent', template: '(None)', createdAt: '2026-12-04T10:00:00.000Z', originalText: 'x', expandedText: 'x',
            transport: 'anthropic', answerText: long, answerFiles: files };
        const html = media('queueEditor', 'index.html').replace(/<script[\s\S]*?<\/script>/g, '');
        const dom = new JSDOM(html, { runScripts: 'outside-only' });
        const w = dom.window as Win;
        const posted: Array<Record<string, unknown>> = [];
        t.after(() => w.close());
        w.acquireVsCodeApi = () => ({ postMessage: (m: Record<string, unknown>) => posted.push(JSON.parse(JSON.stringify(m))), setState: () => undefined, getState: () => ({}) });
        w.__INIT__ = { state: { items: [item], autoSend: true, processRuns: ['default'], currentRun: 'default', runQueueSettings: {} },
            queueDefaultPickerHtml: '<select id="queueDefault-transport-profile"></select>', addFormPickerHtml: '<select id="addForm-transport-profile"></select>' };
        w.eval([media('shared', 'queueEntryUtils.js'), media('shared', 'queueEntryRenderFunctions.js'), media('shared', 'queueEntryMessageHandlers.js'), media('queueEditor', 'main.js')].join('\n;\n'));
        await new Promise((r) => setTimeout(r, 30));
        const preview = w.document.getElementById('ans-q1');
        assert.ok(preview, 'the preview');
        const shown = (): Array<[string, string | undefined]> => [...preview.querySelectorAll('a.answer-file-link')].map((a: Win) => [a.textContent, fileLinkTarget(a.getAttribute('href'))]);
        assert.deepEqual(shown(), [['src/a.ts', '/ws/src/a.ts'], ['doc/guide.md', '/ws/doc/guide.md']], 'truncated: the two names in it; src/a.tsx is another file');
        preview.querySelector('a.answer-file-link').dispatchEvent(new w.MouseEvent('click', { bubbles: true, cancelable: true }));
        assert.deepEqual(posted.filter((m) => m.type === 'openFileLink').map((m) => fileLinkTarget(String(m.href))), ['/ws/src/a.ts']);
        w.toggleAnswerExpand('ans-q1');
        assert.equal(shown().length, 3, 'expanded: the last name too');
        w.toggleAnswerExpand('ans-q1');
        assert.equal(shown().length, 2, 'collapsed again, still linked');

        // The host's map: names over the answer and its repetitions, each text resolved once.
        put(path.join(SANDBOX, 'doc', 'guide.md'), '# guide');
        let lookups = 0;
        const counting = { ...ctx({}), isFile: (abs: string) => { lookups++; return fs.existsSync(abs); } };
        const map = answerFileMap(['See doc/guide.md.', 'And src/a.ts.'], counting);
        assert.deepEqual(map, { 'doc/guide.md': path.join(SANDBOX, 'doc', 'guide.md'), 'src/a.ts': path.join(SANDBOX, 'src', 'a.ts') });
        const after = lookups;
        answerFileMap(['See doc/guide.md.', 'And src/a.ts.'], counting);
        assert.equal(lookups, after, 'cached per text');
    });
});
