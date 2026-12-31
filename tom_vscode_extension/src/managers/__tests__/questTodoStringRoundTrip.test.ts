/**
 * Every string a todo field is given round-trips through the todo store's write and re-read (questTodoManager.ts,
 * utils/todoYamlDocument.ts `todoYamlText`, utils/todoFileWrites.ts `writeTodoFileText`).
 *
 * The bug this pins: `updateTodo` set a multi-line `notes` text (a blank line, then lines starting with "- " and a
 * backtick) on a todo whose `notes` was a one-line plain scalar. `map.set` kept that node and its plain style, and the
 * yaml package folded the text into a plain scalar the next read refused (BLOCK_AS_IMPLICIT_KEY, BAD_SCALAR_START):
 * the whole todo file was unreadable until fixed by hand.
 *
 *   SRT-1 the reported text, set over a plain one-line `notes`, reads back unchanged and the file parses; it is
 *         written as a literal block (`|-`)
 *   SRT-2 a corpus of strings (list lines, leading backticks, blank lines, YAML indicators, leading and trailing
 *         spaces, tabs, CR LF, document markers, one-line and multi-line) round-trips through updateTodoInFile for
 *         notes, description and title, over a plain, a quoted and a block value, and through createTodoInFile
 *   SRT-3 the write door refuses text the parser would reject (TodoYamlError naming the file), and nothing is written
 */

import { describe, test, beforeEach, after } from 'node:test';
import assert from 'node:assert/strict';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { parseDocument } from 'yaml';

import { installVscodeStub } from '../../tools/__tests__/_vscode-stub.js';

const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'todo-roundtrip-'));
installVscodeStub({ workspaceFolders: [tmpRoot] });

import { createTodoFromJsonInFile, findTodoByIdInFile, updateTodoFromJsonInFile } from '../questTodoManager.js';
import { writeTodoFileText } from '../../utils/todoFileWrites.js';
import { TodoYamlError } from '../../utils/todoYamlDocument.js';

const todoFile = path.join(tmpRoot, 'todos.rtquest.todo.yaml');

const FIXTURE = `quest: rtquest
todos:
  - id: p1
    title: Plain
    description: one line
    status: not-started
    notes: old plain note
  - id: q1
    title: "Quoted"
    description: "quoted text"
    status: not-started
    notes: "quoted: note"
  - id: b1
    title: Block
    description: |-
      a block
      of two lines
    status: not-started
    notes: |-
      block
      note
`;

beforeEach(() => { fs.writeFileSync(todoFile, FIXTURE, 'utf8'); });
after(() => { try { fs.rmSync(tmpRoot, { recursive: true, force: true }); } catch { /* best effort */ } });

/** The file parses without a problem. */
function assertParses(): void {
    const doc = parseDocument(fs.readFileSync(todoFile, 'utf8'));
    assert.deepEqual(doc.errors.map((e) => e.code), [], `the todo file parses:\n${fs.readFileSync(todoFile, 'utf8')}`);
}

const REPORTED = 'Line one.\n\nDone:\n- `code` item one\n- item two';

const CORPUS: string[] = [
    REPORTED,
    'Filed by the walk (2026-11-18); from `part-addtests`.\n\n- `dart run tool/x.dart` passes\n- 7 classes',
    '`code` at the start',
    '- a list line alone',
    '- one\n- two',
    '\n\n- after blank lines',
    'a\n\n\nb',
    'key: value\nother: x',
    '# not a comment\n#also not',
    '[flow] {map} & anchor * alias ! tag % directive @ reserved',
    '"double" and \'single\'',
    '  leading spaces\n  kept',
    'trailing spaces   \nand more  ',
    'tab\there\n\tindented by a tab',
    'windows\r\nline endings',
    '---\nnot a document start',
    'text\n...\nnot an end',
    'ends with a newline\n',
    'ends with blank lines\n\n',
    '\nstarts with a newline',
    'null',
    'true',
    '12',
    '',
    'ümlaut and emoji 🙂\n- ✓ done',
    'x: y\n  - nested-looking\n    - deeper',
];

describe('todo strings round-trip through write and re-read', () => {
    test('SRT-1: the reported notes over a plain one-line notes', () => {
        const after = updateTodoFromJsonInFile(todoFile, 'p1', { notes: REPORTED });
        assert.ok(after, 'written');
        assertParses();
        assert.equal(findTodoByIdInFile(todoFile, 'p1')!.notes, REPORTED);
        assert.match(fs.readFileSync(todoFile, 'utf8'), /notes: \|-\n {6}Line one\.\n\n {6}Done:\n {6}- `code` item one\n {6}- item two/);
    });

    test('SRT-2: every string, every field, every starting style', () => {
        for (const id of ['p1', 'q1', 'b1']) {
            for (const value of CORPUS) {
                for (const field of ['notes', 'description', 'title'] as const) {
                    if (field === 'title' && value === '') { continue; } // an empty title is removed, not written
                    fs.writeFileSync(todoFile, FIXTURE, 'utf8');
                    updateTodoFromJsonInFile(todoFile, id, { [field]: value });
                    assertParses();
                    const read = findTodoByIdInFile(todoFile, id)!;
                    assert.equal(read[field] ?? '', value, `${id}.${field} = ${JSON.stringify(value)}`);
                }
            }
        }
        for (const [i, value] of CORPUS.entries()) {
            if (value === '') { continue; }
            createTodoFromJsonInFile(todoFile, { id: `n${i}`, title: `New ${i}`, description: value, status: 'not-started', notes: value } as never);
            assertParses();
            const read = findTodoByIdInFile(todoFile, `n${i}`)!;
            assert.deepEqual([read.description, read.notes], [value, value], `created with ${JSON.stringify(value)}`);
        }
    });

    test('SRT-3: the write door refuses unparseable text', () => {
        const before = fs.readFileSync(todoFile, 'utf8');
        const broken = 'todos:\n  - id: x\n    notes: Line one.\n\n\n      Done:\n\n      - `code` item one\n';
        assert.throws(() => writeTodoFileText(todoFile, broken), (e: unknown) => e instanceof TodoYamlError && e.filePath === todoFile);
        assert.equal(fs.readFileSync(todoFile, 'utf8'), before, 'nothing written');
    });
});
