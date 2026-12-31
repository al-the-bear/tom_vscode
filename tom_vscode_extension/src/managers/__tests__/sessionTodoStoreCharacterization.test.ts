/**
 * Characterization of managers/sessionTodoStore.ts as it behaves today (idea agentkit_and_om,
 * DP-part-extension-migration-3): the records it writes into a session's todo file, how it reads them back, update
 * and delete, so its replacement by the TypeScript API's todos module has something to pass.
 * sessionTodoStoreSessions.test.ts covers which session a todo goes to, the counts, the takeover of the former
 * per-machine file and a deleted session; these tests pin down one session's file.
 *
 *   STCH-1 add: the file `_ai/quests/<quest>/history/<host>/sessions/<session>/session-todos.todo.yaml` is created with the
 *          quest in its header; the record: id `wt-<n>`, title, description = details (else the title), status
 *          `not-started` (`completed` for done), priority (default `medium`), tags (default none); the item returned
 *          carries the caller's source
 *   STCH-2 read back: list filters by status and by tags (any of them), getAll counts, get by id (unknown: none);
 *          a status written by hand other than `completed` (or `cancelled`) reads as pending
 *   STCH-3 update: title, details (the description), priority, tags and status written; a field left out stays,
 *          the status included (a done todo stays done); an unknown id: none
 *   STCH-4 delete: the record stays in the same file with status `cancelled`, left out of list, get and getAll; no
 *          `-archived` or `-deleted` sibling is written; the next id still counts it; an unknown id: false
 */

import { after, describe, test } from 'node:test';
import assert from 'node:assert/strict';
import * as fs from 'fs';
import * as path from 'path';
import { parse as parseYaml } from 'yaml';

import { mkQuestFolder } from '../../tools/__tests__/_fixtures.js';
import { installVscodeStub } from '../../tools/__tests__/_vscode-stub.js';

const QUEST = 'default';
const fixture = mkQuestFolder(QUEST, { exchangesPerSubsystem: 0 });
const WS = fs.realpathSync(fixture.root);
installVscodeStub({ workspaceFolders: [WS] });

import { updateTodoFromJsonInFile } from '../questTodoManager.js';
import { WsPaths } from '../../utils/workspacePaths.js';
import { SessionTodoStore } from '../sessionTodoStore.js';

after(() => fixture.cleanup());

const S = 'stch';
const store = SessionTodoStore.init();
const sessionDir = path.join(WS, '_ai', 'quests', QUEST, 'history', WsPaths.hostSlug(), 'sessions', S);
const file = path.join(sessionDir, 'session-todos.todo.yaml');

/** The file's header and records, as written. */
function readFile(): { doc: Record<string, unknown>; byId: Map<string, Record<string, unknown>> } {
    const doc = parseYaml(fs.readFileSync(file, 'utf8')) as Record<string, unknown> & { todos?: Array<Record<string, unknown>> };
    return { doc, byId: new Map((doc.todos ?? []).map((t) => [String(t.id), t])) };
}

describe('session todo store: one session\'s file (characterization)', () => {
    test('STCH-1 add', () => {
        assert.equal(fs.existsSync(file), false);
        const first = store.add('Read the spec', 'agent', undefined, S);
        const second = store.add('Write the tests', 'user', { details: 'Against the stores', priority: 'high', tags: ['tests', 'om'], status: 'done' }, S);

        assert.equal(store.filePathFor(S), file);
        const { doc, byId } = readFile();
        assert.equal(doc.quest, QUEST, 'the quest in the header');
        assert.deepEqual([...byId.keys()], ['wt-1', 'wt-2']);
        const r1 = byId.get('wt-1')!;
        assert.equal(r1.title, 'Read the spec');
        assert.equal(r1.description, 'Read the spec', 'no details: the title');
        assert.equal(r1.status, 'not-started');
        assert.equal(r1.priority, 'medium');
        assert.deepEqual(r1.tags ?? [], []);
        const r2 = byId.get('wt-2')!;
        assert.equal(r2.description, 'Against the stores');
        assert.equal(r2.status, 'completed', 'done is written as completed');
        assert.equal(r2.priority, 'high');
        assert.deepEqual(r2.tags, ['tests', 'om']);

        assert.equal(first.id, 'wt-1');
        assert.equal(first.status, 'pending');
        assert.equal(first.details, 'Read the spec');
        assert.equal(first.source, 'agent');
        assert.equal(second.status, 'done');
        assert.equal(second.source, 'user', 'the caller\'s source');
    });

    test('STCH-2 read back', () => {
        store.add('Tagged', 'agent', { tags: ['om'] }, S);
        assert.deepEqual(store.list({ status: 'pending' }, S).map((t) => t.id), ['wt-1', 'wt-3']);
        assert.deepEqual(store.list({ status: 'done' }, S).map((t) => t.id), ['wt-2']);
        assert.deepEqual(store.list({ status: 'all' }, S).map((t) => t.id), ['wt-1', 'wt-2', 'wt-3']);
        assert.deepEqual(store.list({ tags: ['om', 'nothing'] }, S).map((t) => t.id), ['wt-2', 'wt-3'], 'any of the tags');
        const all = store.getAll(S);
        assert.equal(all.count, 3);
        assert.equal(all.pendingCount, 2);
        assert.equal(all.session, S);
        assert.equal(store.get('wt-2', S)?.title, 'Write the tests');
        assert.equal(store.get('wt-99', S), undefined);

        // A status written by hand: anything but completed or cancelled reads as pending.
        updateTodoFromJsonInFile(file, 'wt-3', { status: 'in-progress' });
        assert.equal(store.get('wt-3', S)?.status, 'pending');
    });

    test('STCH-3 update', () => {
        const done = store.update('wt-2', { title: 'Write the characterization tests' }, S);
        assert.equal(done?.status, 'done', 'a done todo stays done when the status is left out');
        assert.equal(readFile().byId.get('wt-2')!.status, 'completed');
        assert.equal(readFile().byId.get('wt-2')!.description, 'Against the stores', 'details left out stay');

        store.update('wt-1', { details: 'Read the Extension Migration part', priority: 'low', tags: ['spec'], status: 'done' }, S);
        const r1 = readFile().byId.get('wt-1')!;
        assert.equal(r1.title, 'Read the spec', 'the title left out stays');
        assert.equal(r1.description, 'Read the Extension Migration part');
        assert.equal(r1.priority, 'low');
        assert.deepEqual(r1.tags, ['spec']);
        assert.equal(r1.status, 'completed');

        store.update('wt-1', { status: 'pending' }, S);
        assert.equal(readFile().byId.get('wt-1')!.status, 'not-started', 'pending is written as not-started');
        assert.equal(store.update('wt-99', { title: 'x' }, S), undefined);
    });

    test('STCH-4 delete', () => {
        assert.equal(store.delete('wt-3', S), true);
        assert.equal(readFile().byId.get('wt-3')!.status, 'cancelled', 'kept in the file as cancelled');
        assert.equal(store.get('wt-3', S), undefined);
        assert.deepEqual(store.list({ status: 'all' }, S).map((t) => t.id), ['wt-1', 'wt-2']);
        assert.equal(store.getAll(S).count, 2);
        assert.deepEqual(fs.readdirSync(sessionDir).filter((n) => n.endsWith('.todo.yaml')), ['session-todos.todo.yaml'], 'no archive sibling');
        assert.equal(store.add('After the delete', 'agent', undefined, S).id, 'wt-4', 'the cancelled one still counts');
        assert.equal(store.delete('wt-99', S), false);
    });
});
