/**
 * The Q&A editor's Decisions tab reads every live todo file of a quest (qadecall1; services/qaPageData.ts
 * `readDecisionTodos`), on real todo files in a sandbox quest.
 *
 *   QDF-1 a decision-needed todo of the quest's own file, of a topic file and of a session todo file are listed, each
 *         with the file it is in
 *   QDF-2 one in an `-archived` / `-deleted` sibling or in the suggestion store is not; a reference entry is listed
 *         once, from its record's quest
 *   QDF-3 an answer written to a topic-file todo lands in that file, and Answer done releases it there
 */

import { describe, test, after } from 'node:test';
import assert from 'node:assert/strict';
import * as fs from 'fs';
import * as path from 'path';

import { installVscodeStub } from '../../tools/__tests__/_vscode-stub.js';

const EXT = path.resolve(__dirname, '..', '..', '..');
const ROOT = fs.realpathSync(fs.mkdtempSync(path.join(EXT, '..', '..', '..', 'ztmp', 'vscode_extension_270102_qadecall1_files-')));
const QUEST = 'tq';
const OTHER = 'tq2';
fs.mkdirSync(path.join(ROOT, '.tom'), { recursive: true });
fs.writeFileSync(path.join(ROOT, '.tom', 'tom_root.yaml'), 'version: 1\n');
for (const q of [QUEST, OTHER]) {
    fs.mkdirSync(path.join(ROOT, '_ai', 'quests', q), { recursive: true });
    fs.writeFileSync(path.join(ROOT, '_ai', 'quests', q, `overview.${q}.md`), `# ${q}\n`);
}
const stub = installVscodeStub({ workspaceFolders: [ROOT] });
(stub.stub.workspace as Record<string, unknown>).workspaceFile = { fsPath: path.join(ROOT, `${QUEST}.code-workspace`), scheme: 'file' };

import { readDecisionTodos } from '../qaPageData.js';
import { releaseTodoDecisions, writeTodoDecision } from '../todoDecisionAnswers.js';

after(() => {
    stub.restore();
    fs.rmSync(ROOT, { recursive: true, force: true });
});

/** A todo file of quest `q` holding `entries` (YAML list items). */
function todoFile(q: string, name: string, entries: string[]): string {
    const file = path.join(ROOT, '_ai', 'quests', q, name);
    fs.writeFileSync(file, `todos:\n${entries.join('')}`);
    return file;
}
const waiting = (id: string): string => [
    `  - id: ${id}`, `    title: Decide ${id}`, '    description: x', '    status: decision-needed',
    '    decisions:', '      - summary: Which way?', '        decision_needed: "(a) this (b) that"', '',
].join('\n');

todoFile(QUEST, `todos.${QUEST}.todo.yaml`, [waiting('own1_aaaa-own'), `  - id: ref1_aaaa-pointer\n    ref: ${OTHER}/rec1_aaaa-record\n`]);
const topic = todoFile(QUEST, `release.${QUEST}.todo.yaml`, [waiting('top1_aaaa-topic')]);
todoFile(QUEST, `session-todo.mbp.${QUEST}.todo.yaml`, [waiting('ses1_aaaa-session')]);
todoFile(QUEST, `todos-archived.${QUEST}.todo.yaml`, [waiting('arc1_aaaa-archived')]);
todoFile(QUEST, `release-deleted.${QUEST}.todo.yaml`, [waiting('del1_aaaa-deleted')]);
todoFile(QUEST, `todos-suggested.${QUEST}.todo.yaml`, [waiting('sug1_aaaa-suggested')]);
todoFile(OTHER, `todos.${OTHER}.todo.yaml`, [waiting('rec1_aaaa-record')]);

const ids = (quests: string[]): string[] => readDecisionTodos(quests).map((t) => t.key).sort();

describe('the Decisions tab reads every live todo file', () => {
    test('QDF-1: the own, topic and session files', () => {
        const rows = readDecisionTodos([QUEST]);
        const keys = rows.map((t) => t.key);
        for (const id of ['own1_aaaa-own', 'top1_aaaa-topic', 'ses1_aaaa-session']) { assert.ok(keys.includes(`${QUEST}|${id}`), id); }
    });

    test('QDF-2: archived, deleted and suggested left out; a reference entry once', () => {
        const keys = ids([QUEST]);
        for (const id of ['arc1_aaaa-archived', 'del1_aaaa-deleted', 'sug1_aaaa-suggested', 'ref1_aaaa-pointer']) {
            assert.ok(!keys.includes(`${QUEST}|${id}`), id);
        }
        assert.deepEqual(ids([QUEST, OTHER]).filter((k) => k.includes('rec1') || k.includes('ref1')), [`${OTHER}|rec1_aaaa-record`], 'from its record\'s quest, once');
    });

    test('QDF-3: an answer goes into the topic file', () => {
        assert.deepEqual(writeTodoDecision(QUEST, 'top1_aaaa-topic', 0, '(b) that'), { ok: true });
        assert.match(fs.readFileSync(topic, 'utf8'), /decision: .*\(b\) that/);
        assert.doesNotMatch(fs.readFileSync(path.join(ROOT, '_ai', 'quests', QUEST, `todos.${QUEST}.todo.yaml`), 'utf8'), /top1_aaaa-topic/, 'not copied elsewhere');
        const released = releaseTodoDecisions(QUEST, 'top1_aaaa-topic');
        assert.equal(released.ok, true);
        assert.match(fs.readFileSync(topic, 'utf8'), /status: not-started/, 'Answer done: in its file');
    });
});
