/**
 * The prerequisites.yaml editor's host (src/handlers/prerequisitesEditor-handler.ts) and model
 * (src/utils/prerequisitesEdit.ts), vscimpb152b.
 *
 *   PE-1 the round trip: from the skeleton, a file is built completely with the edits alone — a section, a
 *        secret with three ways to provide it (each via's fields), a tool, moves and removals — and every
 *        written text parses (parsePrerequisites) and validates against the schema; the skeleton's comments and
 *        a comment beside an entry survive every edit, as does the key order
 *   PE-2 the edits' rules: an empty field is removed; `required: true` is not written where the file leaves it
 *        out, `false` is; a via change drops the old way's fields, a type other than `other` drops typeNote; new
 *        ids are free in their list; a move past the end changes nothing; an edit at a path that is not there
 *        is refused
 *   PE-3 the page's state: the problems of the format check and of the schema with dotted paths; a file that is
 *        not YAML, not a mapping or has no sections list is read-only with its reason; the schema's field help
 *   PE-4 the host: an edit is one TextDocument edit of the open document (VS Code's undo) and the file is saved;
 *        a refused edit changes nothing and answers why; the state message; the editor is contributed for
 *        prerequisites.yaml with priority option, registered at activation, opened with `vscode.openWith`
 *   PE-5 never a value: the model writes no field the format does not have, the page's help says so
 */

/* eslint-disable @typescript-eslint/naming-convention -- the format's names */
import test, { after, describe } from 'node:test';
import assert from 'node:assert/strict';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';

import { fakeTextDocument, installVscodeStub } from '../../tools/__tests__/_vscode-stub';

const SANDBOX = fs.mkdtempSync(path.join(os.tmpdir(), 'prereq-editor-'));
after(() => { fs.rmSync(SANDBOX, { recursive: true, force: true }); });
const FILE = path.join(SANDBOX, 'app', 'prerequisites.yaml');
fs.mkdirSync(path.dirname(FILE), { recursive: true });

const stubbed = installVscodeStub({ workspaceFolders: [SANDBOX] });

/* eslint-disable @typescript-eslint/no-require-imports */
const editor = require('../prerequisitesEditor-handler') as typeof import('../prerequisitesEditor-handler');
const model = require('../../utils/prerequisitesEdit') as typeof import('../../utils/prerequisitesEdit');
const format = require('../../utils/prerequisites') as typeof import('../../utils/prerequisites');
/* eslint-enable @typescript-eslint/no-require-imports */

const EXT = path.resolve(__dirname, '..', '..', '..');
const SCHEMA = path.join(EXT, 'src', 'config', 'prerequisites.schema.json');
type Edit = import('../../utils/prerequisitesEdit').PrereqEdit;
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Json = any;

/** The text after `edits`, checked to parse and validate after each one (unless `loose`). */
function edits(text: string, list: Edit[], loose = false): string {
    for (const e of list) {
        text = model.applyPrerequisitesEdit(text, e);
        if (!loose) {
            const state = model.prerequisitesEditState(text, SCHEMA);
            assert.deepEqual(state.problems, [], `after ${JSON.stringify(e)}:\n${text}`);
            assert.equal(format.parsePrerequisites(text).ok, true);
        }
    }
    return text;
}
const data = (text: string): Json => model.prerequisitesEditState(text, SCHEMA).data;

describe('the prerequisites.yaml editor', () => {
    test('PRED-1: a file built with the edits alone; comments and key order kept', () => {
        let text = format.prerequisitesSkeleton('app');
        text = text.replace('    secrets: []', '    # The keys the app reads.\n    secrets: []');
        const S = ['sections', 0];
        text = edits(text, [
            { op: 'set', path: [...S, 'title'], value: 'The app' },
            { op: 'add', path: [...S, 'secrets'], kind: 'secret' },
            { op: 'set', path: [...S, 'secrets', 0, 'id'], value: 'api_key' },
            { op: 'set', path: [...S, 'secrets', 0, 'title'], value: 'The API key' },
            { op: 'set', path: [...S, 'secrets', 0, 'obtain'], value: 'From the provider console.' },
            { op: 'set', path: [...S, 'secrets', 0, 'options', 0, 'name'], value: 'APP_API_KEY' },
            { op: 'add', path: [...S, 'secrets', 0, 'options'], kind: 'option' },
            { op: 'set', path: [...S, 'secrets', 0, 'options', 1, 'via'], value: 'dotenv' },
        ], true);
        // dotenv needs a file: a problem until it is set.
        assert.deepEqual(model.prerequisitesEditState(text, SCHEMA).problems.map((p) => p.path), ['sections.0.secrets.0.options.1', 'sections.0.secrets.0.options.1']);
        text = edits(text, [
            { op: 'set', path: [...S, 'secrets', 0, 'options', 1, 'file'], value: '.env' },
            { op: 'add', path: [...S, 'secrets', 0, 'options'], kind: 'option' },
            { op: 'set', path: [...S, 'secrets', 0, 'options', 2, 'via'], value: 'keychain' },
        ], true);
        text = edits(text, [
            { op: 'set', path: [...S, 'secrets', 0, 'options', 2, 'service'], value: 'app-api' },
            { op: 'set', path: [...S, 'secrets', 0, 'options', 2, 'account'], value: 'me' },
            { op: 'move', path: [...S, 'secrets', 0, 'options', 2], delta: -1 },
            { op: 'add', path: [...S, 'tools'], kind: 'tool' },
            { op: 'set', path: [...S, 'tools', 0, 'id'], value: 'node' },
            { op: 'set', path: [...S, 'tools', 0, 'title'], value: 'Node.js' },
            { op: 'set', path: [...S, 'tools', 0, 'command'], value: 'node' },
            { op: 'set', path: [...S, 'tools', 0, 'required'], value: false },
            { op: 'add', path: ['sections'], kind: 'section' },
            { op: 'move', path: ['sections', 1], delta: -1 },
            { op: 'move', path: ['sections', 0], delta: 1 },
            { op: 'remove', path: ['sections', 1] },
        ]);
        const d = data(text);
        assert.deepEqual(d.sections.map((s: Json) => s.id), ['main']);
        assert.deepEqual(d.sections[0].secrets[0].options.map((o: Json) => o.via), ['env', 'keychain', 'dotenv'], 'moved up');
        assert.deepEqual(d.sections[0].secrets[0].options[1], { via: 'keychain', service: 'app-api', account: 'me' });
        assert.deepEqual(d.sections[0].tools[0], { id: 'node', title: 'Node.js', command: 'node', required: false });
        // The skeleton's comments and the one beside the list are still there; the keys keep their order.
        for (const c of format.prerequisitesSkeleton('app').split('\n').filter((l) => l.startsWith('#'))) { assert.ok(text.includes(c), c); }
        assert.match(text, /# The keys the app reads\.\n\s+secrets:/);
        assert.deepEqual(Object.keys(d.sections[0]), ['id', 'title', 'description', 'secrets', 'tools']);
        assert.ok(text.indexOf('formatVersion: 1') < text.indexOf('sections:'));
        // The extension's own file: an edit keeps its comments, and it still validates.
        const own = fs.readFileSync(path.join(EXT, 'prerequisites.yaml'), 'utf8');
        const changed = edits(own, [{ op: 'set', path: ['sections', 0, 'description'], value: 'Changed.' }]);
        const comments = (t: string): string[] => t.split('\n').filter((l) => l.trim().startsWith('#'));
        assert.deepEqual(comments(changed), comments(own));
    });

    test('PRED-2: the rules of the edits', () => {
        const base = edits(format.prerequisitesSkeleton('app'), [{ op: 'add', path: ['sections', 0, 'secrets'], kind: 'secret' }]);
        const S = ['sections', 0, 'secrets', 0];
        // An empty field is removed; required true is the default, false is written.
        let t = edits(base, [{ op: 'set', path: [...S, 'description'], value: 'x' }, { op: 'set', path: [...S, 'description'], value: '' }]);
        assert.equal(data(t).sections[0].secrets[0].description, undefined);
        t = model.applyPrerequisitesEdit(edits(format.prerequisitesSkeleton('app'), [{ op: 'add', path: ['sections', 0, 'tools'], kind: 'tool' }]), { op: 'set', path: ['sections', 0, 'tools', 0, 'required'], value: true });
        assert.equal('required' in data(t).sections[0].tools[0], false, 'true is not written where the file leaves it out');
        // A via change drops the old way's fields; a type other than `other` drops typeNote.
        t = edits(base, [{ op: 'set', path: [...S, 'options', 0, 'description'], value: 'In the profile.' }]);
        t = model.applyPrerequisitesEdit(t, { op: 'set', path: [...S, 'options', 0, 'via'], value: 'ssh_agent' });
        assert.deepEqual(data(t).sections[0].secrets[0].options[0], { via: 'ssh_agent', description: 'In the profile.' });
        t = model.applyPrerequisitesEdit(base, { op: 'set', path: [...S, 'type'], value: 'other' });
        t = model.applyPrerequisitesEdit(t, { op: 'set', path: [...S, 'typeNote'], value: 'a license file' });
        assert.equal(data(t).sections[0].secrets[0].typeNote, 'a license file');
        t = model.applyPrerequisitesEdit(t, { op: 'set', path: [...S, 'type'], value: 'password' });
        assert.equal(data(t).sections[0].secrets[0].typeNote, undefined);
        // New ids are free in their section (secrets and tools share them); sections among sections.
        t = edits(base, [{ op: 'add', path: ['sections', 0, 'secrets'], kind: 'secret' }, { op: 'add', path: ['sections', 0, 'tools'], kind: 'tool' }, { op: 'add', path: ['sections'], kind: 'section' }]);
        assert.deepEqual(data(t).sections[0].secrets.map((s: Json) => s.id), ['secret', 'secret_2']);
        assert.deepEqual(data(t).sections.map((s: Json) => s.id), ['main', 'section']);
        // A move past the end changes nothing; a path that is not there is refused.
        assert.equal(model.applyPrerequisitesEdit(base, { op: 'move', path: ['sections', 0], delta: -1 }), base);
        assert.throws(() => model.applyPrerequisitesEdit(base, { op: 'remove', path: ['sections', 3] }), /no entry at sections\.3/);
        assert.throws(() => model.applyPrerequisitesEdit(base, { op: 'set', path: ['sections', 5, 'title'], value: 'x' }), /no entry at sections\.5/);
        assert.throws(() => model.applyPrerequisitesEdit('a: [', { op: 'add', path: ['sections'], kind: 'section' }), /not YAML/);
    });

    test('PRED-3: the page\'s state', () => {
        const bad = model.prerequisitesEditState('formatVersion: 2\nsections:\n  - id: a\n    title: A\n    tools:\n      - id: t\n        title: T\n', SCHEMA);
        assert.equal(bad.readOnlyReason, undefined);
        assert.deepEqual(bad.problems.map((p) => [p.source, p.path]), [['format', 'formatVersion'], ['format', 'sections.0.tools.0'], ['schema', 'formatVersion'], ['schema', 'sections.0.tools.0']]);
        for (const [text, reason] of [['a: [', /not YAML/], ['- x\n', /not a mapping/], ['formatVersion: 1\n', /no sections list/]] as const) {
            const s = model.prerequisitesEditState(text, SCHEMA);
            assert.match(s.readOnlyReason ?? '', reason);
            assert.equal(s.data, undefined);
        }
        assert.equal(model.dottedProblemPath('sections[0].secrets[12].options[3]'), 'sections.0.secrets.12.options.3');
        const help = model.prerequisitesFieldHelp(SCHEMA);
        assert.match(help.option.name, /env: the variable/);
        assert.match(help.tool.command, /PATH/);
    });

    test('PRED-4: the host', async () => {
        const text = format.prerequisitesSkeleton('app');
        fs.writeFileSync(FILE, text);
        const doc = fakeTextDocument(FILE, text);
        (stubbed.stub.workspace as Record<string, unknown>).textDocuments = [doc];
        const error = await editor.applyPrerequisitesEditorEdit(doc as never, { op: 'add', path: ['sections', 0, 'tools'], kind: 'tool' });
        assert.equal(error, undefined);
        assert.equal(stubbed.spies.byMethod('workspace.applyEdit').length, 1, 'one TextDocument edit (VS Code undoes it)');
        assert.match(doc.getText(), /tools:\n\s+- id: tool\n/);
        assert.equal(doc.saved, 1, 'the file is written');
        const refused = await editor.applyPrerequisitesEditorEdit(doc as never, { op: 'remove', path: ['sections', 9] });
        assert.match(refused ?? '', /no entry/);
        assert.equal(doc.saved, 1, 'a refused edit writes nothing');
        const state = editor.prerequisitesEditorState(doc as never);
        assert.equal(state.type, 'state');
        assert.equal(state.name, 'app');
        assert.equal((state.data as Json).sections[0].tools[0].id, 'tool');
        // Contributed for prerequisites.yaml, not the default (the YAML text editor stays it); registered; opened by openWith.
        const pkg = JSON.parse(fs.readFileSync(path.join(EXT, 'package.json'), 'utf8'));
        const contributed = pkg.contributes.customEditors.find((c: Json) => c.viewType === editor.PREREQUISITES_EDITOR_VIEW_TYPE);
        assert.deepEqual([contributed.selector, contributed.priority], [[{ filenamePattern: 'prerequisites.yaml' }], 'option']);
        assert.match(fs.readFileSync(path.join(EXT, 'src', 'extension.ts'), 'utf8'), /registerPrerequisitesEditor\(context\);/);
        await editor.openPrerequisitesEditor(FILE, 'main/tool:tool');
        const call = stubbed.spies.byMethod('commands.executeCommand').map((c) => c.args).filter((a) => a[0] === 'vscode.openWith').at(-1)!;
        assert.deepEqual([(call[1] as { fsPath: string }).fsPath, call[2]], [FILE, 'tomAi.prerequisitesEditor']);
    });

    test('PRED-5: never a value', () => {
        // Every field the page can write is one of the schema's; none of them is a value.
        const schema = JSON.parse(fs.readFileSync(SCHEMA, 'utf8'));
        const fields = new Set(Object.values(schema.$defs as Record<string, { properties: Record<string, unknown> }>).flatMap((d) => Object.keys(d.properties)));
        for (const f of ['value', 'secret', 'password', 'token']) { assert.equal(fields.has(f), false, f); }
        const js = fs.readFileSync(path.join(EXT, 'media', 'prerequisitesEditor', 'main.js'), 'utf8');
        assert.match(js, /Never a value: this file says where a secret is found, not what it is, so there is no field for one\./);
    });
});
