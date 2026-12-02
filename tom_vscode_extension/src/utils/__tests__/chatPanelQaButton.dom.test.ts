/**
 * The @CHAT ANTHROPIC/LLM status bar's Q and A button (pefix10; media/chatPanel/main.js, chatPanel-handler.ts), in a
 * JSDOM running the real script.
 *
 *   QB-1 an icon button (codicon-comment-discussion, tooltip "Open Q and A") stands right after the Prompt Queue
 *        button; a click posts `openQaEditor`
 *   QB-2 the host runs the command that opens the Q and A editor (`tomAi.showQuestionsAndAnswers`, the one
 *        qaPanel-handler.ts registers)
 */

import test, { describe } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { JSDOM } from 'jsdom';

const ROOT = join(__dirname, '..', '..', '..');
const read = (...parts: string[]): string => readFileSync(join(ROOT, ...parts), 'utf-8');

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Win = any;

describe('the chat panel\'s Q and A button', () => {
    test('QB-1: after the Prompt Queue button, posting openQaEditor', (t) => {
        const html = read('media', 'chatPanel', 'index.html').replace(/<script[\s\S]*?<\/script>/g, '');
        const dom = new JSDOM(html, { runScripts: 'outside-only' });
        const w = dom.window as Win;
        t.after(() => w.close());
        const posted: Array<Record<string, unknown>> = [];
        w.acquireVsCodeApi = () => ({
            postMessage: (m: Record<string, unknown>) => posted.push(JSON.parse(JSON.stringify(m))),
            setState: () => undefined,
            getState: () => ({ expanded: ['anthropic'], pinned: [] }),
        });
        w.__INIT__ = {};
        w.eval(read('media', 'shared', 'accordionLayout.js') + '\n;\n' + read('media', 'chatPanel', 'main.js'));
        const queue = w.document.querySelector('.status-bar-actions [data-action="openQueueEditor"]');
        assert.ok(queue, 'the Prompt Queue button');
        const qa = queue.nextElementSibling;
        assert.equal(qa.getAttribute('data-action'), 'openQaEditor', 'right after it');
        assert.equal(qa.getAttribute('title'), 'Open Q and A');
        assert.ok(qa.querySelector('.codicon.codicon-comment-discussion'), 'its icon');
        assert.equal(w.document.querySelectorAll('[data-action="openQaEditor"]').length, 1);
        posted.length = 0;
        qa.click();
        assert.deepEqual(posted, [{ type: 'openQaEditor' }]);
    });

    test('QB-2: the host opens the Q and A editor', () => {
        const host = read('src', 'handlers', 'chatPanel-handler.ts');
        assert.match(host, /case 'openQaEditor':[\s\S]{0,200}executeCommand\('tomAi\.showQuestionsAndAnswers'\)/);
        assert.match(read('src', 'handlers', 'qaPanel-handler.ts'), /export const SHOW_QA_COMMAND = 'tomAi\.showQuestionsAndAnswers';/, 'the command the Q and A editor registers');
    });
});
