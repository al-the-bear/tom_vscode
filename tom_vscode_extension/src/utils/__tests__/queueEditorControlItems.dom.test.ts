/**
 * Control items in the Prompt Queue editor (vscimpb187; media/queueEditor, media/shared/queueEntryRenderFunctions.js,
 * media/runsOverview).
 *
 *   QC-1 a control item shows its label `[CONTROL · …]` and what it waits for; it is not a prompt: no profile, session,
 *        role, template, done notification, pre-prompts or follow-ups, and it is not editable; an ordinary item keeps
 *        them
 *   QC-2 `+ Control item` posts `addControlItem` with the run shown
 *   QC-3 the silence banner shows who silenced the workspace and since when; Lift silence posts `liftSilence`;
 *        without a silence it is hidden; a state update sets or clears it
 *   QC-4 the RUNS view shows the same banner and posts `liftSilence`
 */

import test, { describe } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { JSDOM } from 'jsdom';

function readMedia(...parts: string[]): string {
    return readFileSync(join(__dirname, '..', '..', '..', 'media', ...parts), 'utf-8');
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Win = any;

function setup(t: { after(fn: () => void): void }, items: unknown[], silence = ''): { window: Win; posted: Array<Record<string, unknown>> } {
    const html = readMedia('queueEditor', 'index.html').replace(/<script[\s\S]*?<\/script>/g, '');
    const dom = new JSDOM(html, { runScripts: 'outside-only' });
    const window = dom.window as Win;
    t.after(() => window.close());
    const posted: Array<Record<string, unknown>> = [];
    window.acquireVsCodeApi = () => ({ postMessage: (m: Record<string, unknown>) => posted.push(m), setState: () => undefined, getState: () => undefined });
    window.__INIT__ = {
        state: { items, autoSend: false, silence },
        queueDefaultPickerHtml: '<select id="queueDefault-transport-profile"></select>',
        addFormPickerHtml: '<select id="addForm-transport-profile"></select>',
    };
    window.eval([
        readMedia('shared', 'queueEntryUtils.js'),
        readMedia('shared', 'queueEntryRenderFunctions.js'),
        readMedia('shared', 'queueEntryMessageHandlers.js'),
        readMedia('queueEditor', 'main.js'),
    ].join('\n;\n'));
    return { window, posted };
}

const base = { type: 'normal', template: '(None)', createdAt: '2026-12-02T10:00:00.000Z' };

describe('Prompt Queue editor — control items', () => {
    test('QECI-1: a control item is shown as one', (t) => {
        const { window } = setup(t, [
            { ...base, id: 'c', status: 'sending', originalText: '⏸ interrupt run r2', expandedText: '', control: { kind: 'run-interrupt', run: 'r2' },
                controlLabel: 'CONTROL · INTERRUPT RUN r2', controlKind: 'run-interrupt', controlWait: 'waiting for 1 run(s) to hold: r2' },
            { ...base, id: 's', status: 'staged', originalText: 'notify', expandedText: '', control: { kind: 'notify', text: 'x' },
                controlLabel: 'CONTROL · NOTIFY (auto)', controlKind: 'notify' },
            { ...base, id: 'p', status: 'staged', originalText: 'a prompt', expandedText: 'a prompt' },
        ]);
        const doc = window.document;
        const [c, s, p] = ['c', 's', 'p'].map((id) => doc.querySelector(`.queue-item[data-id="${id}"]`) ?? [...doc.querySelectorAll('.queue-item')].find((e: Win) => e.innerHTML.includes(`'${id}'`)));
        assert.ok(c && s && p, 'three items');
        assert.ok(c.classList.contains('control-item'));
        assert.match(c.textContent, /\[CONTROL · INTERRUPT RUN r2\]/);
        assert.match(c.querySelector('.control-wait').textContent, /waiting for 1 run\(s\) to hold: r2/);
        assert.match(c.querySelector('.control-badge').title, /never sent to a model/);
        assert.match(s.textContent, /\[CONTROL · NOTIFY \(auto\)\]/);
        for (const el of [c, s]) {
            assert.equal(el.querySelector('.queue-session-chip'), null, 'no session');
            assert.equal(el.querySelector('.codicon-settings'), null, 'no profile edit');
            assert.equal(el.querySelector('.codicon-arrow-circle-down'), null, 'no default profile');
        }
        assert.equal(s.querySelector('[onclick^="startEdit"], [onclick^="editItem"]'), null, 'a staged control item is not editable');
        assert.ok(!p.classList.contains('control-item'));
        assert.ok(p.querySelector('.queue-session-chip'), 'an ordinary item keeps its session');
        assert.equal(p.querySelector('.control-badge'), null);
    });

    test('QECI-2: + Control item', (t) => {
        const { window, posted } = setup(t, []);
        const btn = window.document.getElementById('addControlItemBtn');
        assert.ok(btn);
        assert.match(btn.title, /never sent to a model/);
        assert.equal(btn.getAttribute('onclick'), 'addControlItem()');
        window.addControlItem(); // inline handlers do not run under outside-only scripts
        const msg = posted.find((m) => m.type === 'addControlItem');
        assert.ok(msg, JSON.stringify(posted));
        assert.equal(typeof msg.run, 'string');
    });

    test('QECI-3: the silence banner', (t) => {
        const { window, posted } = setup(t, [], 'Silenced by q1/rec since 14:05');
        const banner = window.document.getElementById('silenceBanner');
        assert.equal(banner.style.display, 'flex');
        assert.equal(window.document.getElementById('silenceBannerText').textContent, 'Silenced by q1/rec since 14:05');
        assert.equal(window.document.getElementById('liftSilenceBtn').getAttribute('onclick'), 'liftSilence()');
        window.liftSilence();
        assert.ok(posted.some((m) => m.type === 'liftSilence'));

        const quiet = setup(t, []);
        assert.equal(quiet.window.document.getElementById('silenceBanner').style.display, 'none');
        const src = readMedia('queueEditor', 'main.js');
        assert.match(src, /silenceText = typeof msg\.silence === 'string' \? msg\.silence : ''/, 'a state update sets or clears it');
    });

    test('QECI-4: the RUNS view shows the banner', () => {
        const js = readMedia('runsOverview', 'main.js');
        assert.match(js, /liftSilence/);
        assert.match(js, /msg\.silence/);
        const handler = readFileSync(join(__dirname, '..', '..', '..', 'src', 'handlers', 'runsOverview-handler.ts'), 'utf-8');
        assert.match(handler, /readWorkspaceSilence/);
        assert.match(handler, /'liftSilence'/);
    });

    test('QECI-5: a checkpoint waiting for you has Continue (vscimpb188)', (t) => {
        const { window, posted } = setup(t, [
            { ...base, id: 'w', status: 'sending', originalText: '✋ checkpoint: look', expandedText: '', control: { kind: 'wait-user', text: 'look' },
                controlLabel: 'CONTROL · CHECKPOINT', controlKind: 'wait-user', controlWait: 'WAITING FOR YOU: look — Continue here or in USER NOTIFICATIONS' },
            { ...base, id: 'p', status: 'pending', originalText: '✋ checkpoint: later', expandedText: '', control: { kind: 'wait-user' },
                controlLabel: 'CONTROL · CHECKPOINT', controlKind: 'wait-user' },
            { ...base, id: 't', status: 'sending', originalText: '⏳ wait until 03:00', expandedText: '', control: { kind: 'wait-time', at: '03:00' },
                controlLabel: 'CONTROL · WAIT UNTIL 03:00', controlKind: 'wait-time', controlWait: 'WAITING UNTIL 03:00 (in 2 h)' },
        ]);
        const btns = [...window.document.querySelectorAll('.control-continue')];
        assert.equal(btns.length, 1, 'only the checkpoint that waits');
        assert.equal(btns[0].getAttribute('onclick'), "continueCheckpoint('w')");
        window.continueCheckpoint('w');
        assert.deepEqual(JSON.parse(JSON.stringify(posted.at(-1))), { type: 'continueCheckpoint', id: 'w' });
        assert.match(window.document.body.textContent, /WAITING UNTIL 03:00 \(in 2 h\)/);
        const host = readFileSync(join(__dirname, '..', '..', '..', 'src', 'handlers', 'queueEditor-handler.ts'), 'utf-8');
        assert.match(host, /case 'continueCheckpoint':[\s\S]{0,300}PromptQueueManager\.instance\.continueCheckpoint\(msg\.id\)/);
    });
});
