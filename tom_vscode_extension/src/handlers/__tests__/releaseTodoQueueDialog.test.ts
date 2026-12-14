/**
 * The queuing dialog of a release phase todo (collab_execution 08_cex10; handlers/releaseTodoQueueDialog.ts,
 * media/releaseTodoQueue/).
 *
 *   RQD-1 the page: the facts, the work type picker (the fitting processes and none (manual), preselected), the way's
 *         line, the members for partners (placed ones shown, an agent's proposal preselected), who asked; Queue posts
 *         the work type and the members sent to partners, Cancel posts cancel, each once
 *   RQD-2 the panel: Queue resolves with the choices, Cancel and closing the panel with nothing; a stray message is
 *         ignored
 *   RQD-3 the command the Queue action runs is contributed
 */

import test, { after, describe } from 'node:test';
import assert from 'node:assert/strict';
import * as fs from 'fs';
import * as path from 'path';
import { JSDOM } from 'jsdom';

import { installVscodeStub } from '../../tools/__tests__/_vscode-stub.js';
const vscodeStub = installVscodeStub({ workspaceFolders: [] });

import { dialogAnswerOf, showReleaseTodoQueueDialog } from '../releaseTodoQueueDialog.js';
import { setExtensionPath } from '../handler_shared.js';
import type { QueueDialogModel } from '../../utils/releaseTodoQueue.js';

const EXT = path.resolve(__dirname, '..', '..', '..');
setExtensionPath(EXT);
after(() => vscodeStub.restore());

type Json = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any

const MODEL: QueueDialogModel = {
    quest: 'uam', releaseTodo: 'rel1', releasePhaseTodo: 'ph4', title: 'Implementation', release: 'tom_uam@1.2.0', run: 'rel-tom_uam-1_2_0',
    mode: 'main (from the quest)', workTypes: ['a_proc', 'b_proc'], workType: 'b_proc', review: 'review: on, from the built-in',
    partnerRows: [
        { member: 'g1', kind: 'group', title: 'Views' },
        { member: 'a3', kind: 'todo', proposed: 'core' },
        { member: 'wv', kind: 'todo', placed: { partner: 'webwork', state: 'placed' } },
    ],
    partnerQuests: ['core', 'webwork'], askedBy: 'uam/planning', warnings: ['uam/ph4: a warning'],
};

function page(model: QueueDialogModel): { $: (id: string) => Json; posted: Json[]; w: Json } {
    const read = (f: string): string => fs.readFileSync(path.join(EXT, 'media', 'releaseTodoQueue', f), 'utf8');
    const html = read('index.html').replace(/<script[\s\S]*?<\/script>/g, '').replace(/\{\{[a-zA-Z]+\}\}/g, '');
    const w = new JSDOM(html, { runScripts: 'outside-only' }).window as Json;
    const posted: Json[] = [];
    w.acquireVsCodeApi = () => ({ postMessage: (m: Json) => posted.push(m) });
    w.__INIT__ = model;
    w.eval(read('main.js'));
    return { $: (id: string): Json => w.document.getElementById(id), posted, w };
}

describe('the queuing dialog', () => {
    test('RQD-1: the page', () => {
        const { $, posted, w } = page(MODEL);
        assert.equal($('rqTitle').textContent, 'Queue ph4 — Implementation');
        assert.match($('rqAsked').textContent, /^uam\/planning asks to queue/);
        assert.equal($('rqAsked').hidden, false);
        assert.equal($('rqRelease').textContent, 'tom_uam@1.2.0 (release todo rel1)');
        assert.deepEqual([$('rqRun').textContent, $('rqMode').textContent, $('rqReview').textContent], ['rel-tom_uam-1_2_0', 'main (from the quest)', 'review: on, from the built-in']);
        const options = [...$('rqWorkType').options].map((o: Json) => `${o.value}:${o.textContent}`);
        assert.deepEqual(options, ['a_proc:a_proc', 'b_proc:b_proc', 'none:none (manual)']);
        assert.equal($('rqWorkType').value, 'b_proc');
        assert.match($('rqWay').textContent, /the process way/);
        const rows = [...$('rqPartners').querySelectorAll('.rq-partner')].map((r: Json) => r.textContent);
        assert.equal(rows.length, 3);
        assert.match(rows[2], /wv \(todo\)placed in webwork \(placed\)/);
        const selects = [...$('rqPartners').querySelectorAll('select')] as Json[];
        assert.deepEqual(selects.map((s) => s.value), ['', 'core'], 'run here, and the proposal preselected');
        assert.equal($('rqWarnings').hidden, false);
        // The way follows the work type; Queue posts the choices once.
        $('rqWorkType').value = 'none';
        $('rqWorkType').dispatchEvent(new w.Event('change'));
        assert.match($('rqWay').textContent, /the manual way/);
        selects[0].value = 'webwork';
        $('rqQueue').click();
        $('rqQueue').click();
        assert.equal(JSON.stringify(posted), JSON.stringify([{ type: 'queue', workType: 'none', partners: { g1: 'webwork', a3: 'core' } }]));
        const second = page({ ...MODEL, askedBy: undefined, partnerRows: [], warnings: [] });
        assert.equal(second.$('rqAsked').hidden, true);
        assert.match(second.$('rqPartners').textContent, /no member of this quest that a partner could run/);
        second.$('rqCancel').click();
        assert.equal(JSON.stringify(second.posted), '[{"type":"cancel"}]');
    });

    test('RQD-2: the panel', async () => {
        const panels = (vscodeStub.stub.window as Json).__webviewPanels as Json[];
        const queued = showReleaseTodoQueueDialog(MODEL);
        const p = panels[panels.length - 1];
        assert.equal(p.title, 'Queue ph4');
        assert.match(String(p.webview.html), /releaseTodoQueue/);
        p.webview.__receive({ type: 'other' });
        p.webview.__receive({ type: 'queue', workType: 'a_proc', partners: { g1: 'core', a3: '' } });
        assert.deepEqual(await queued, { workType: 'a_proc', partners: { g1: 'core' } });
        assert.equal(p.visible, false, 'closed');
        const cancelled = showReleaseTodoQueueDialog(MODEL);
        panels[panels.length - 1].webview.__receive({ type: 'cancel' });
        assert.equal(await cancelled, undefined);
        const closed = showReleaseTodoQueueDialog(MODEL);
        panels[panels.length - 1].dispose();
        assert.equal(await closed, undefined);
        assert.equal(dialogAnswerOf({ type: 'queue' }), undefined);
    });

    test('RQD-3: the command is contributed', () => {
        const pkg = JSON.parse(fs.readFileSync(path.join(EXT, 'package.json'), 'utf8')) as Json;
        assert.equal(pkg.contributes.commands.find((c: Json) => c.command === 'tomAi.queueReleaseTodo')?.title, '@T: Queue Release Phase Todo');
    });
});
