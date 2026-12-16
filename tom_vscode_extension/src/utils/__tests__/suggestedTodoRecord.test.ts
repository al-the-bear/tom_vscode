/* eslint-disable @typescript-eslint/naming-convention -- the todo schema's YAML keys (snake_case) */
/**
 * The record a suggested todo is created as (sugcheck1; src/utils/suggestedTodoRecord.ts), pure.
 *
 *   SGR-1 what the store and the reader own is taken out: filed_by, created, updated, deleted, archived, _extra,
 *         _sourceFile, every `_` key, keys left undefined (nested too: a reference read back with no `type`)
 *   SGR-2 the store's note lines are taken out and the add note appended; notes holding only store lines go
 *   SGR-3 the dates as YYYY-MM-DD: a timestamp, a Date; the rest of the record as it is
 */

import test, { describe } from 'node:test';
import assert from 'node:assert/strict';

import { recordToCreate, splitSuggestionNotes, STORE_OWNED_FIELDS } from '../suggestedTodoRecord.js';

describe('the record a suggested todo is created as', () => {
    test('SGR-1: what the store and the reader own', () => {
        const stored = {
            id: 'a1', description: 'D', status: 'not-started', title: 'T',
            filed_by: { quest: 'q', run: 'r' }, created: '2026-12-16', updated: '2026-12-16', deleted: '2026-12-16', archived: '2026-12-16',
            _extra: { updated: '2026-12-16', deleted: '2026-12-16' }, _sourceFile: 'todos-suggested.q.todo.yaml', _other: 1,
            references: [{ type: undefined, path: 'a.md', url: undefined, description: undefined, lines: undefined }],
            scope: { project: undefined, projects: ['p'] },
            priority: undefined,
        };
        assert.deepEqual(recordToCreate(stored), { id: 'a1', description: 'D', status: 'not-started', title: 'T', references: [{ path: 'a.md' }], scope: { projects: ['p'] } });
        assert.deepEqual([...STORE_OWNED_FIELDS], ['filed_by', 'created', 'updated', 'deleted', 'archived', '_extra', '_sourceFile']);
    });

    test('SGR-2: the notes', () => {
        const notes = 'Seen in a walk.\n[suggestion] why\n[dismissed 2026-12-16] no\n[added as x1 2026-12-16]';
        assert.equal(recordToCreate({ id: 'a', notes }, '[suggested by q/t]').notes, 'Seen in a walk.\n[suggested by q/t]');
        assert.equal(recordToCreate({ id: 'a', notes: '[suggestion] why' }).notes, undefined, 'only store lines: no notes');
        assert.equal(recordToCreate({ id: 'a' }, '[suggested by q]').notes, '[suggested by q]');
        assert.deepEqual(splitSuggestionNotes(notes), { notes: 'Seen in a walk.', reason: 'why', dismissedReason: 'no', addedAs: 'x1' });
    });

    test('SGR-3: dates', () => {
        const t = recordToCreate({ id: 'a', due: '2026-12-20T09:00:00+01:00', completed_date: new Date('2026-12-18T10:00:00Z'), tags: ['x'] });
        assert.deepEqual(t, { id: 'a', due: '2026-12-20', completed_date: '2026-12-18', tags: ['x'] });
    });
});
