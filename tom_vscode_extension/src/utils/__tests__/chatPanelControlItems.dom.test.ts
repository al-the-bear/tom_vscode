/**
 * The @CHAT ANTHROPIC/LLM subpanel's Add control item buttons (pefix11; media/chatPanel/main.js,
 * chatPanel-handler.ts `_handleAddControlItem`), in a JSDOM running the real script.
 *
 *   CPC-1 one button in each queue group: beside the default run's Save to Queue / Queue on top / Queue next, and
 *         beside the panel-target group's; each names its lane in the tooltip; a click posts `addControlItem`
 *         (with `usePanelTarget` for the panel's group) without needing prompt text, and the text stays as it is
 *   CPC-2 the host hands the message to the queue editor's pick flow (one form, handlers/queueControlHost.ts)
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

function setup(t: { after(fn: () => void): void }) {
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
    w.eval(read('media', 'shared', 'accordion.js') + '\n;\n' + read('media', 'chatPanel', 'main.js'));
    return { w, posted };
}

describe('the chat panel\'s Add control item buttons', () => {
    test('CPC-1: one button in each queue group', (t) => {
        const { w, posted } = setup(t);
        const plain = w.document.querySelectorAll('[data-action="addControlItem"]');
        const panel = w.document.querySelectorAll('[data-action="addControlItemPanelTarget"]');
        assert.equal(plain.length, 1, 'the default queue group');
        assert.equal(panel.length, 1, 'the panel-target group');
        assert.match(plain[0].title, /^Add control item — in the default run/);
        assert.match(panel[0].title, /^Add control item — asks the run \(the last choice or a run\)/);
        for (const b of [plain[0], panel[0]]) { assert.ok(b.querySelector('.codicon-zap'), 'the control-item mark'); }
        // Each beside its group's buttons.
        assert.equal(plain[0].previousElementSibling?.dataset.action, 'addToQueueNext');
        assert.equal(panel[0].previousElementSibling?.dataset.action, 'addToQueueNextPanelTarget');

        const text = w.document.getElementById('anthropic-text');
        if (text) { text.value = ''; }
        plain[0].click();
        assert.deepEqual(posted.at(-1), { type: 'addControlItem' }, 'no prompt text needed');
        if (text) { text.value = 'my draft'; }
        panel[0].click();
        assert.deepEqual(posted.at(-1), { type: 'chatTargetFlow', then: { type: 'addControlItem', usePanelTarget: true } }, 'the panel\'s run is asked first (the target flow, run only)');
        if (text) { assert.equal(text.value, 'my draft', 'the draft stays'); }
    });

    test('CPC-2: the host uses the queue editor\'s pick flow', () => {
        const src = read('src', 'handlers', 'chatPanel-handler.ts');
        assert.match(src, /case 'addControlItem':\s*\n(?:\s*\/\/.*\n)*\s*await this\._handleAddControlItem\(message\.usePanelTarget === true\);/);
        assert.match(src, /pickAndQueueControlItem\(run, windowRequestsOwnWindow\(\) \?\? ''\)/);
        assert.match(read('src', 'handlers', 'queueEditor-handler.ts'), /pickAndQueueControlItem\(/, 'the same flow as the queue editor');
    });
});
