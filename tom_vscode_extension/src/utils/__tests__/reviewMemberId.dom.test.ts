/**
 * Team review: the current user's member id (ccparity_f_teamreview-1; src/utils/reviewAuthors.ts reviewMemberId,
 * the MD Browser, the Configuration editor's Team review section).
 *
 *   RM-1 the setting: `review.memberId` read as a member id (`[a-z0-9_]+`, trimmed); anything else is unset
 *   RM-2 the MD Browser marks the user's own lines: comment blocks they wrote, marks attributed to them
 *        (`{@id}`), individual answers listing them (`**Answer (alexis, bob):**`); nobody else's; nothing
 *        without a member id; the Whose list says "(you)"
 *   RM-3 the MD Browser host signs comments with the member id (else the OS user) and sends it to the webview
 *   RM-4 the Configuration editor: `review.memberId` in its Team review section, a bad id refused by the schema's
 *        pattern (empty allowed); schema and config type say the same
 *   RM-5 the spec tools: tomAi_specSetAnswer takes `author`, defaulting to the member id; the marked edits (content,
 *        form field, headline) take `author` too but default to the agent (`agent_<role>`, tomuamgthree1): an agent's
 *        proposal is the agent's
 */

import test, { describe } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { JSDOM } from 'jsdom';

import { REVIEW_MEMBER_ID_PATTERN, reviewMemberId } from '../reviewAuthors.js';
import { sectionOf } from '../configEditorState.js';
import { checkConfigWrite } from '../configKeyOwners.js';

const ROOT = join(__dirname, '..', '..', '..');
const asset = (file: string): string => readFileSync(join(ROOT, 'media', 'markdownBrowser', file), 'utf-8');
const src = (...p: string[]): string => readFileSync(join(ROOT, 'src', ...p), 'utf-8');

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Win = any;

function browser(): Win {
    const body = asset('index.html').split('<body>')[1].split('<script')[0].replace(/\{\{[a-zA-Z]+\}\}/g, '');
    const w = new JSDOM(`<!DOCTYPE html><head><style>${asset('style.css')}</style></head><body>${body}</body>`, { runScripts: 'outside-only', pretendToBeVisual: true }).window as Win;
    w.acquireVsCodeApi = () => ({ postMessage: () => undefined, setState: () => undefined });
    w.eval(readFileSync(join(ROOT, 'node_modules', 'marked', 'lib', 'marked.umd.js'), 'utf-8'));
    w.eval(readFileSync(join(ROOT, 'media', 'shared', 'mdOverlay.js'), 'utf-8'));
    w.eval(readFileSync(join(ROOT, 'media', 'shared', 'mdQuestions.js'), 'utf-8'));
    w.eval(asset('blocks.js'));
    w.eval(asset('teamReview.js'));
    w.eval(asset('main.js'));
    return w;
}
const show = (w: Win, text: string, memberId?: string): void => {
    w.dispatchEvent(new w.MessageEvent('message', { data: { type: 'mdContent', content: text, filePath: '/ws/review.md', relativePath: 'review.md', crlf: false, ...(memberId !== undefined ? { memberId } : {}) } }));
};

const DOC = [
    '# Review',
    '',
    'The retention period is {~~30~>15~~}{@alexis} days, archived {~~monthly~>weekly~~}{@bob}.',
    '',
    '> ⬆️ **C-1** (alexis): mine',
    '',
    '> ⬆️ **C-2** (bob): his',
    '',
    '> **❓ BQ-1 — retention:** How long?',
    '> - (a) 30 days',
    '> - **(b)** 15 days',
    '>',
    '> **Answer (alexis, bob):** (b)',
    '>',
    '> **Answer (carol):** (a)',
    '>',
    '> **Answer:** (b)',
    '',
].join('\n');

describe('team review: the user\'s member id', () => {
    test('RMI-1: the setting', () => {
        assert.equal(reviewMemberId({ review: { memberId: ' alexis ' } }), 'alexis');
        for (const bad of ['Alexis', 'a-b', 'a b', '', 7]) {
            assert.equal(reviewMemberId({ review: { memberId: bad } }), '', String(bad));
        }
        assert.equal(reviewMemberId(null), '');
        assert.equal(REVIEW_MEMBER_ID_PATTERN.test('agent_spec_author'), true);
    });

    test('RMI-2: the MD Browser marks the user\'s own lines', () => {
        const w = browser();
        try {
            show(w, DOC, 'alexis');
            const own = [...w.document.querySelectorAll('.mdb-own')];
            const texts = own.map((el: Win) => el.textContent.trim());
            assert.ok(texts.some((t: string) => /C-1.*mine/.test(t)), `the comment: ${JSON.stringify(texts)}`);
            assert.ok(!texts.some((t: string) => /C-2/.test(t)), 'not bob\'s comment');
            assert.ok(own.some((el: Win) => el.matches('.mdb-rm') && /30|15/.test(el.textContent)), 'the mark attributed to alexis');
            assert.ok(!own.some((el: Win) => el.matches('.mdb-rm') && /monthly|weekly/.test(el.textContent)), 'not bob\'s mark');
            assert.ok(texts.some((t: string) => /^Answer \(alexis, bob\):/.test(t)), 'the shared answer line');
            assert.ok(!texts.some((t: string) => /Answer \(carol\)/.test(t) || /^Answer: \(b\)$/.test(t)), 'not carol\'s, not the team answer');
            const whose = w.document.getElementById('navAuthors');
            if (whose) {
                w.document.getElementById('navKindBtn')?.click();
                assert.match(whose.textContent, /alexis \(you\)/);
            }
            show(w, DOC, '');
            assert.equal(w.document.querySelectorAll('.mdb-own').length, 0, 'no member id: nothing marked');
        } finally { w.close(); }
    });

    test('RMI-3: the MD Browser host', () => {
        const host = src('handlers', 'markdownBrowser-handler.ts');
        assert.match(host, /author: reviewMemberId\(loadSendToChatConfig\(\)\) \|\| currentCommentAuthor\(COMMENT_AUTHOR_FORM\),\s*memberId: reviewMemberId\(loadSendToChatConfig\(\)\),/);
    });

    test('RMI-4: the Configuration editor', () => {
        // The Team review section moved from the Status Page to the Configuration editor (13d_wslayout-4).
        const schema = JSON.parse(src('config', 'tom_vscode_extension.schema.json'));
        assert.equal(schema.properties.review.properties.memberId.pattern, '^[a-z0-9_]*$');
        assert.match(src('utils', 'sendToChatConfig.ts'), /review\?: \{\s*memberId\?: string;/);
        assert.equal(sectionOf(['review', 'memberId']), 'review', 'in the Team review section');
        assert.equal(checkConfigWrite(schema, ['review', 'memberId'], 'alexis'), undefined);
        assert.match(checkConfigWrite(schema, ['review', 'memberId'], 'Alexis B') ?? '', /must match/, 'a bad id is refused');
        assert.equal(checkConfigWrite(schema, ['review', 'memberId'], ''), undefined, 'empty: no member id');
    });

    test('RMI-5: the spec tools', () => {
        const annotations = src('tools', 'spec-annotation-tools.ts');
        assert.match(annotations, /const author = memberAuthorFor\(deps, input\.author\);\s*notes\.setAnswer\(id, input\.answer, \{ \.\.\.\(author \? \{ author \} : \{\}\), \.\.\.atOf\(input\) \}\);/);
        const edits = src('tools', 'spec-edit-tools.ts');
        assert.equal((edits.match(/writeMarked\(ctx, input\.path, [^)]*, agentAuthorFor\(deps, input\.author\), input\.at \?\? null\)/g) ?? []).length, 3, 'setContent, setFormField and setHeadline sign as the agent');
        assert.doesNotMatch(edits, /memberAuthorFor/);
        assert.match(src('tools', 'spec-tool-common.ts'), /memberAuthor: \(\) => \{[\s\S]{0,300}reviewMemberId\(loadSendToChatConfig\(\)\)/);
    });
});
