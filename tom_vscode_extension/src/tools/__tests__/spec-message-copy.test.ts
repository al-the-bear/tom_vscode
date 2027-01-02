/**
 * A message key's copies are code fields (tom_specs somcopycode1): an HTML
 * copy written through the spec write tools is stored byte for byte, on
 * copies of the Meridian sample.
 *
 *   MC-1  setFormField writes an HTML default copy verbatim
 *   MC-2  setFormField with `marked: true`: accepting the marks gives the HTML copy, rejecting them the old one
 *   MC-3  addNode `fields` writes a new locale variant's HTML copy verbatim; a marked setFormField on it in the same batch too
 *   MC-4  the rendition quotes the copy as a code span
 *   MC-5  validation reports a placeholder the key does not declare
 */

import test, { before, describe } from 'node:test';
import assert from 'node:assert/strict';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';

import { installVscodeStub } from './_vscode-stub.js';
installVscodeStub({});

import { applyInlineMarksText, SpecDocument, validateDocument } from 'tom_som_typescript_runtime';
import { SomModelService } from '../../services/som-model-service.js';
import { SomDocumentStore, nodeSomDocumentIo } from '../../services/som-document-store.js';
import type { SpecToolDeps } from '../spec-tool-common.js';
import { specApplyEditsImpl, specSetFormFieldImpl } from '../spec-edit-tools.js';

const SAMPLES = path.resolve(__dirname, '..', '..', '..', '..', '..', 'ai_build', 'tom_som_dart_v0', 'documents');
const MERIDIAN_YAML = fs.readFileSync(path.join(SAMPLES, 'meridian_order_management.tomspecs.yaml'), 'utf8');

const KEY = 'SBP/informationAndDataModel/messageKeyRegistry/MSGKE-MKEY-LST-1';
const HTML = '<p>Hello <b>{name}</b>, your code is <code>{code}</code>.</p>';
const HTML_DE = '<p>Hallo <b>{name}</b>, Ihr Code: <code>{code}</code>.</p>';

const ws = fs.mkdtempSync(path.join(os.tmpdir(), 'spec-message-copy-'));
const service = SomModelService.instance;
const deps: SpecToolDeps = { wsRoot: ws, store: new SomDocumentStore(service, nodeSomDocumentIo), service };

let counter = 0;
function copy(): string {
    const name = `m${++counter}.tomspecs.yaml`;
    fs.writeFileSync(path.join(ws, name), MERIDIAN_YAML);
    return name;
}
function load(name: string): SpecDocument {
    return SpecDocument.fromYaml(fs.readFileSync(path.join(ws, name), 'utf8'), service.metaTree('SBP'));
}
const setField = async (file: string, field: string, value: string, extra: object = {}): Promise<void> => {
    const r = JSON.parse(await specSetFormFieldImpl(deps, { file, path: `${KEY}/content`, field, value, ...extra }));
    assert.equal(r.ok, true, JSON.stringify(r));
};

describe('message copies are code fields', () => {
    before(() => { void service.model; void service.metaTree('SBP'); });

    test('MC-1: setFormField writes an HTML default copy verbatim', async () => {
        const file = copy();
        await setField(file, 'placeholders', 'name, code');
        await setField(file, 'defaultCopy', HTML);
        assert.equal(load(file).formField(`${KEY}/content`, 'defaultCopy'), HTML);
    });

    test('MC-2: a marked setFormField reads back as the HTML copy when accepted', async () => {
        const file = copy();
        const old = load(file).formField(`${KEY}/content`, 'defaultCopy') ?? '';
        await setField(file, 'defaultCopy', HTML, { marked: true });
        const stored = load(file).formField(`${KEY}/content`, 'defaultCopy') ?? '';
        assert.notEqual(stored, HTML);
        assert.equal(applyInlineMarksText(stored, { accept: true }), HTML);
        assert.equal(applyInlineMarksText(stored, { accept: false }), old);
    });

    test('MC-3: addNode fields and a marked setFormField in one batch keep HTML verbatim', async () => {
        const file = copy();
        const r = JSON.parse(await specApplyEditsImpl(deps, {
            file,
            edits: [
                { op: 'addNode', parentPath: KEY, childSegment: 'MSGLV-LOCV-LST', itemId: 'MSGLV-LOCV-DE', as: 'de',
                    fields: { content: { locale: 'de', copy: HTML_DE } } },
                { op: 'addNode', parentPath: KEY, childSegment: 'MSGLV-LOCV-LST', itemId: 'MSGLV-LOCV-FR', as: 'fr',
                    fields: { content: { locale: 'fr', copy: 'Bonjour' } } },
                { op: 'setFormField', path: '$fr/content', field: 'copy', value: HTML, marked: true },
            ],
        }));
        assert.equal(r.ok, true, JSON.stringify(r));
        const doc = load(file);
        const [de, fr] = doc.listItems(`${KEY}/MSGLV-LOCV-LST`).slice(-2);
        assert.equal(doc.formField(`${de}/content`, 'copy'), HTML_DE);
        const marked = doc.formField(`${fr}/content`, 'copy') ?? '';
        assert.equal(applyInlineMarksText(marked, { accept: true }), HTML);
        assert.equal(applyInlineMarksText(marked, { accept: false }), 'Bonjour');
    });

    test('MC-4: the rendition quotes the copy as a code span and reads back', async () => {
        const file = copy();
        await setField(file, 'defaultCopy', HTML);
        const doc = load(file);
        const md = doc.toMarkdown(service.model, 'D00SolutionBlueprint');
        assert.ok(md.includes(`\`${HTML}\``), 'the copy is a code span');
        const back = SpecDocument.fromMarkdown(md, service.model).document;
        assert.equal(back.formField(`${KEY}/content`, 'defaultCopy'), HTML);
    });

    test('MC-5: a placeholder the key does not declare is reported', async () => {
        const file = copy();
        await setField(file, 'placeholders', 'name');
        await setField(file, 'defaultCopy', HTML);
        const codes = validateDocument(service.model, load(file))
            .filter((e) => e.code === 'undeclaredCopyPlaceholder')
            .map((e) => e.path);
        assert.deepEqual(codes, [`${KEY}/content`]);
    });
});
