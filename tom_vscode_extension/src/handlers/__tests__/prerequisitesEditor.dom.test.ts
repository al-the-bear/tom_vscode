/**
 * The prerequisites.yaml editor's page (media/prerequisitesEditor/), vscimpb152b.
 *
 *   PED-1 render: the sections as cards with their secrets, the ways to provide each and their tools, every field
 *         of the format (type from the enumeration, typeNote only for `other`, required as a checkbox), the
 *         problems at the card they concern, the help saying there is no field for a value; `ready` posted
 *   PED-2 the fields each via needs, plus its optional ones, per via (env: name; dotenv: file and name; keychain:
 *         service, account, target; ssh_agent: fingerprint; …)
 *   PED-3 a change posts one edit with the path into the file (text, an emptied field as null, a checkbox as a
 *         boolean, a select); add, remove and move up / down post their edits at every level; the first entry
 *         cannot move up, the last not down
 *   PED-4 a file the page cannot edit: read-only with its reason and problems, no field; Open as text posts
 *   PED-5 an entry of the view is selected (on open from __INIT__, and by a select message)
 */

/* eslint-disable @typescript-eslint/naming-convention -- the format's via names */
import test, { describe } from 'node:test';
import assert from 'node:assert/strict';
import * as fs from 'fs';
import * as path from 'path';
import { JSDOM } from 'jsdom';

const EXT = path.resolve(__dirname, '..', '..', '..');
const src = (...p: string[]): string => fs.readFileSync(path.join(EXT, ...p), 'utf8');
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Json = any;

const INIT = {
    secretTypes: ['api_key', 'password', 'other'],
    vias: ['env', 'dotenv', 'keychain', 'ssh_agent', 'other'],
    viaRequired: { env: ['name'], dotenv: ['file', 'name'], keychain: ['service'], ssh_agent: [], other: ['viaNote'] },
    viaOptional: { env: [], dotenv: [], keychain: ['account', 'target'], ssh_agent: ['fingerprint'], other: [] },
    help: { option: { name: 'env: the variable' } },
};

function page(t: { after(fn: () => void): void }, init: Json = INIT): { w: Json; doc: Json; posted: Json[]; send(m: Json): void } {
    const dom = new JSDOM(src('media', 'prerequisitesEditor', 'index.html').replace(/<script[\s\S]*?<\/script>/g, ''), { runScripts: 'outside-only' });
    const w = dom.window as Json;
    t.after(() => w.close());
    const posted: Json[] = [];
    w.acquireVsCodeApi = () => ({ postMessage: (m: Json) => posted.push(JSON.parse(JSON.stringify(m))) });
    w.__INIT__ = init;
    w.eval(src('media', 'prerequisitesEditor', 'main.js'));
    return { w, doc: w.document, posted, send: (m) => { w.dispatchEvent(new w.MessageEvent('message', { data: m })); } };
}

const DATA = {
    formatVersion: 1,
    sections: [
        {
            id: 'main', title: 'Main', description: 'What for.',
            secrets: [
                { id: 'key', title: 'Key', type: 'api_key', options: [{ via: 'env', name: 'KEY' }, { via: 'dotenv', file: '.env', name: 'KEY' }] },
                { id: 'lic', title: 'Licence', type: 'other', typeNote: 'a licence file', required: false, options: [{ via: 'keychain', service: 'lic' }, { via: 'ssh_agent' }] },
            ],
            tools: [{ id: 'node', title: 'Node', command: 'node' }],
        },
        { id: 'deploy', title: 'Deploy', secrets: [], tools: [] },
    ],
};
const STATE = { type: 'state', file: '/ws/app/prerequisites.yaml', name: 'app', data: DATA, problems: [{ path: 'sections.0.tools.0', message: 'a tool needs id, title and command', source: 'format' }, { path: 'formatVersion', message: 'must be 1', source: 'schema' }] };

const card = (doc: Json, at: string): Json => doc.querySelector(`[data-card="${at}"]`);
const fieldsOf = (el: Json): string[] => [...el.querySelectorAll(':scope > .grid [data-field], :scope > label [data-field]')].map((x: Json) => x.dataset.field);

describe('the prerequisites.yaml editor page', () => {
    test('PED-1: render', (t) => {
        const { doc, posted, send } = page(t);
        assert.deepEqual(posted, [{ type: 'ready' }]);
        send(STATE);
        assert.deepEqual([...doc.querySelectorAll('.card.section')].map((c: Json) => c.dataset.card), ['sections.0', 'sections.1']);
        assert.deepEqual([...doc.querySelectorAll('.card.secret')].map((c: Json) => c.dataset.card), ['sections.0.secrets.0', 'sections.0.secrets.1']);
        assert.equal(doc.querySelectorAll('.card.option').length, 4);
        assert.equal(doc.querySelectorAll('.card.tool').length, 1);
        assert.deepEqual(fieldsOf(card(doc, 'sections.0')), ['id', 'title', 'description']);
        assert.deepEqual(fieldsOf(card(doc, 'sections.0.secrets.0')), ['id', 'title', 'type', 'required', 'description', 'obtain'], 'no typeNote unless type other');
        assert.deepEqual(fieldsOf(card(doc, 'sections.0.secrets.1')), ['id', 'title', 'type', 'typeNote', 'required', 'description', 'obtain']);
        assert.deepEqual(fieldsOf(card(doc, 'sections.0.tools.0')), ['id', 'title', 'command', 'required', 'description', 'obtain', 'check']);
        const type = card(doc, 'sections.0.secrets.0').querySelector('select[data-field="type"]');
        assert.deepEqual([...type.options].map((o: Json) => o.value), ['api_key', 'password', 'other']);
        assert.equal(type.value, 'api_key');
        assert.equal(card(doc, 'sections.0.secrets.0').querySelector('[data-field="required"]').checked, true, 'required by default');
        assert.equal(card(doc, 'sections.0.secrets.1').querySelector('[data-field="required"]').checked, false);
        assert.equal(card(doc, 'sections.0.secrets.1').querySelector('[data-field="typeNote"]').value, 'a licence file');
        // The problems at their card, the file's at the top.
        assert.match(card(doc, 'sections.0.tools.0').querySelector('.problem').textContent, /a tool needs id, title and command/);
        assert.equal(card(doc, 'sections.0').querySelector(':scope > .problem'), null, 'not repeated on the section');
        assert.match(doc.querySelector('#root > .problem').textContent, /formatVersion: must be 1 \(schema\)/);
        assert.match(doc.querySelector('.help').textContent, /Never a value: .* there is no field for one\./);
        assert.equal(card(doc, 'sections.0.secrets.0.options.0').querySelector('[data-field="name"]').getAttribute('title'), 'env: the variable', 'the schema\'s help');
    });

    test('PED-2: the fields of each via', (t) => {
        const { doc, send } = page(t);
        send(STATE);
        const opt = (i: number, j: number): string[] => fieldsOf(card(doc, `sections.0.secrets.${i}.options.${j}`));
        assert.deepEqual(opt(0, 0), ['via', 'name', 'description', 'check']);
        assert.deepEqual(opt(0, 1), ['via', 'file', 'name', 'description', 'check']);
        assert.deepEqual(opt(1, 0), ['via', 'service', 'account', 'target', 'description', 'check']);
        assert.deepEqual(opt(1, 1), ['via', 'fingerprint', 'description', 'check']);
        assert.ok(card(doc, 'sections.0.secrets.1.options.0').querySelector('[data-field="service"]').closest('label').classList.contains('req'), 'a required field is marked');
    });

    test('PED-3: changes, add, remove, move', (t) => {
        const { doc, posted, send, w } = page(t);
        send(STATE);
        posted.length = 0;
        const change = (el: Json, value: string | boolean): void => {
            if (typeof value === 'boolean') { el.checked = value; } else { el.value = value; }
            el.dispatchEvent(new w.Event('change', { bubbles: true }));
        };
        change(card(doc, 'sections.0').querySelector('[data-field="title"]'), 'Main part');
        change(card(doc, 'sections.0.secrets.0').querySelector('[data-field="obtain"]'), '  ');
        change(card(doc, 'sections.0.secrets.0').querySelector('[data-field="required"]'), false);
        change(card(doc, 'sections.0.secrets.0.options.0').querySelector('[data-field="via"]'), 'keychain');
        assert.deepEqual(posted.map((m) => m.edit), [
            { op: 'set', path: ['sections', 0, 'title'], value: 'Main part' },
            { op: 'set', path: ['sections', 0, 'secrets', 0, 'obtain'], value: null },
            { op: 'set', path: ['sections', 0, 'secrets', 0, 'required'], value: false },
            { op: 'set', path: ['sections', 0, 'secrets', 0, 'options', 0, 'via'], value: 'keychain' },
        ]);
        assert.ok(posted.every((m) => m.type === 'edit'));
        posted.length = 0;
        const click = (sel: string): void => { doc.querySelector(sel).click(); };
        click('[data-act="add"][data-kind="section"]');
        click('[data-card="sections.1"] [data-act="add"][data-kind="secret"]');
        click('[data-card="sections.0"] > .sub [data-act="add"][data-kind="tool"]');
        click('[data-card="sections.0.secrets.1"] [data-act="add"][data-kind="option"]');
        click('[data-card="sections.0.secrets.1"] > .card-head [data-act="remove"]');
        click('[data-card="sections.0.secrets.1"] > .card-head [data-act="up"]');
        click('[data-card="sections.0.secrets.0.options.0"] > .card-head [data-act="down"]');
        click('[data-card="sections.1"] > .card-head [data-act="up"]');
        assert.deepEqual(posted.map((m) => m.edit), [
            { op: 'add', path: ['sections'], kind: 'section' },
            { op: 'add', path: ['sections', 1, 'secrets'], kind: 'secret' },
            { op: 'add', path: ['sections', 0, 'tools'], kind: 'tool' },
            { op: 'add', path: ['sections', 0, 'secrets', 1, 'options'], kind: 'option' },
            { op: 'remove', path: ['sections', 0, 'secrets', 1] },
            { op: 'move', path: ['sections', 0, 'secrets', 1], delta: -1 },
            { op: 'move', path: ['sections', 0, 'secrets', 0, 'options', 0], delta: 1 },
            { op: 'move', path: ['sections', 1], delta: -1 },
        ]);
        // The first cannot move up, the last not down.
        assert.equal(doc.querySelector('[data-card="sections.0"] > .card-head [data-act="up"]').disabled, true);
        assert.equal(doc.querySelector('[data-card="sections.1"] > .card-head [data-act="down"]').disabled, true);
        posted.length = 0;
        click('[data-card="sections.0"] > .card-head [data-act="up"]');
        assert.deepEqual(posted, []);
    });

    test('PED-4: a file the page cannot edit', (t) => {
        const { doc, posted, send } = page(t);
        send({ type: 'state', file: '/ws/app/prerequisites.yaml', name: 'app', readOnlyReason: 'not YAML: unexpected end', problems: [{ path: '', message: 'not YAML: unexpected end', source: 'format' }, { path: 'sections.0', message: 'x', source: 'format' }] });
        assert.match(doc.querySelector('.readonly').textContent, /cannot be edited here: not YAML: unexpected end/);
        assert.equal(doc.querySelectorAll('[data-field]').length, 0);
        assert.equal(doc.querySelectorAll('.problem').length, 1);
        doc.querySelector('[data-act="openText"]').click();
        assert.deepEqual(posted.at(-1), { type: 'openText' });
    });

    test('PED-5: an entry of the view selected', (t) => {
        const a = page(t, { ...INIT, select: 'main/tool:node' });
        a.send(STATE);
        assert.deepEqual([...a.doc.querySelectorAll('.card.selected')].map((c: Json) => c.dataset.card), ['sections.0.tools.0']);
        a.send({ type: 'select', nodeId: 'main/lic' });
        assert.deepEqual([...a.doc.querySelectorAll('.card.selected')].map((c: Json) => c.dataset.card), ['sections.0.secrets.1']);
        a.send({ type: 'select', nodeId: 'deploy' });
        assert.deepEqual([...a.doc.querySelectorAll('.card.selected')].map((c: Json) => c.dataset.card), ['sections.1']);
        a.send(STATE);
        assert.deepEqual([...a.doc.querySelectorAll('.card.selected')].map((c: Json) => c.dataset.card), ['sections.1'], 'kept over a refresh');
    });
});
