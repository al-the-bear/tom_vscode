/**
 * A todo's `profile` and `chat_variables` (vscimpb174; utils/todoRunSettings.ts, questTodoManager, quest-todo-tools).
 *
 *   TR-1 the chat variables' shape: what the schema refuses is refused (unknown key, a name with a dot or a space at
 *        an end, a two-line value, a non-boolean restore); null removes them; values are stored as strings,
 *        `restore` only when false
 *   TR-2 the plan: the todo's variables and `todo` = `<quest>/<id>` are set; their previous values are put back, ''
 *        (removed) where there was none; `restore: false` keeps the todo's own (`todo` is cleared either way); a todo
 *        variable named `todo` does not override the standard one
 *   TR-3 the profiles' refusal: an unknown profile names the todo; a profile of another family than the base names the
 *        todo, the profile and both families; same family or no profile: none
 *   TR-4 the todo file: create, read and update `profile` and `chat_variables` through the todo writers ('' / {}
 *        remove them)
 *   TR-5 the tools: create and update take them; an unknown profile is a warning, not a refusal; a malformed one or
 *        malformed chat variables refuse the call, nothing written; the list summary carries them
 */

/* eslint-disable @typescript-eslint/naming-convention -- the todo schema's YAML keys */
import test, { after, describe } from 'node:test';
import assert from 'node:assert/strict';
import * as fs from 'fs';
import * as path from 'path';

import { normalizeTodoChatVariables, todoChatVariablesError, todoChatVariablesPlan, todoProfileShapeError, todoProfilesRefusal } from '../todoRunSettings.js';
import { installVscodeStub } from '../../tools/__tests__/_vscode-stub.js';

const EXT_ROOT = path.resolve(__dirname, '..', '..', '..');
const SANDBOX = fs.realpathSync(fs.mkdtempSync(path.join(EXT_ROOT, '..', '..', '..', 'ztmp', 'vscode_extension_261202_vscimpb174_fields-')));
const stub = installVscodeStub({ workspaceFolders: [SANDBOX] });

import * as questTodo from '../../managers/questTodoManager.js';
import { createQuestTodoImpl, updateQuestTodoImpl, type QuestTodoFull, type QuestTodoToolsDeps } from '../../tools/quest-todo-tools.js';

after(() => {
    stub.restore();
    fs.rmSync(SANDBOX, { recursive: true, force: true });
});

describe('a todo\'s profile and chat variables', () => {
    test('TRS-1: the chat variables\' shape', () => {
        assert.equal(todoChatVariablesError({ values: { reviewer: 'alice', n: 3, on: true }, restore: false }), undefined);
        assert.equal(todoChatVariablesError(null), undefined, 'null removes them');
        for (const bad of [
            'k=v', ['k'], { other: 1 }, { restore: 'no' }, { values: 'k' },
            { values: { 'a.b': 'v' } }, { values: { ' a': 'v' } }, { values: { '': 'v' } }, { values: { k: 'two\nlines' } }, { values: { k: { nested: 1 } } },
        ]) {
            assert.ok(todoChatVariablesError(bad), JSON.stringify(bad));
        }
        assert.deepEqual(normalizeTodoChatVariables({ values: { n: 3, on: true } }), { values: { n: '3', on: 'true' } }, 'strings; restore not written when true');
        assert.deepEqual(normalizeTodoChatVariables({ values: {}, restore: false }), { values: {}, restore: false });
        assert.equal(normalizeTodoChatVariables({ values: {} }), undefined, 'nothing to store');
        assert.equal(todoProfileShapeError('opus-direct'), undefined);
        assert.equal(todoProfileShapeError(''), undefined, '"" removes it');
        assert.ok(todoProfileShapeError(' opus'));
        assert.ok(todoProfileShapeError('a\nb'));
    });

    test('TRS-2: the plan', () => {
        const now: Record<string, string> = { reviewer: 'bob', todo: 'q1/other' };
        const plan = todoChatVariablesPlan('q1', 'x1_a', { values: { reviewer: 'alice', depth: 'full', todo: 'hijack' } }, (n) => now[n]);
        assert.deepEqual(plan.set, { reviewer: 'alice', depth: 'full', todo: 'q1/x1_a' });
        assert.deepEqual(plan.restore, { reviewer: 'bob', depth: '', todo: '' }, '`todo` is cleared, not put back');
        const keep = todoChatVariablesPlan('q1', 'x1_a', { values: { mode: 'night' }, restore: false }, () => undefined);
        assert.deepEqual(keep.restore, { todo: '' }, 'restore: false keeps the todo\'s own');
        assert.deepEqual(todoChatVariablesPlan('q1', 'x2_a', undefined, () => undefined), { set: { todo: 'q1/x2_a' }, restore: { todo: '' } });
    });

    test('TRS-3: the profiles\' refusal', () => {
        const known: Record<string, { continuity: 'sdk' | 'history' }> = { sdk: { continuity: 'sdk' }, strong: { continuity: 'sdk' }, direct: { continuity: 'history' } };
        const lookup = (id: string) => known[id];
        const base = { name: 's1', base: { id: 'sdk', continuity: 'sdk' as const } };
        assert.equal(todoProfilesRefusal([{ id: 'a1' }, { id: 'a2', profile: 'strong' }], lookup, base), undefined, 'same family');
        assert.match(todoProfilesRefusal([{ id: 'a1', profile: 'gone' }], lookup, base) ?? '', /^Todo a1 names the profile "gone", which this window's configuration does not have/);
        assert.match(todoProfilesRefusal([{ id: 'a1' }, { id: 'a3', profile: 'direct' }], lookup, base) ?? '',
            /^Todo a3 names the profile "direct", which keeps its conversation in our own history.*in session "s1" run with profile "sdk", which keeps it in an Agent SDK session: one session cannot mix the two/);
        assert.equal(todoProfilesRefusal([{ id: 'a3', profile: 'direct' }], lookup, {}), undefined, 'no base to hold it to');
    });

    test('TRS-4: the todo file', () => {
        const file = path.join(SANDBOX, 'todos.q1.todo.yaml');
        questTodo.createTodoFromJsonInFile(file, { id: 'p1_a', title: 'P', description: 'd', status: 'not-started', guidelines: { night: 'on' }, profile: 'strong', chat_variables: { values: { reviewer: 'alice' }, restore: false } } as never);
        const text = fs.readFileSync(file, 'utf8');
        assert.match(text, /profile: strong\n/);
        assert.match(text, /chat_variables:\n\s+values:\n\s+reviewer: alice\n\s+restore: false/);
        let read = questTodo.findTodoByIdInFile(file, 'p1_a')!;
        assert.equal(read.profile, 'strong');
        assert.deepEqual(read.chatVariables?.toJson(), { values: { reviewer: 'alice' }, restore: false });
        questTodo.updateTodoFromJsonInFile(file, 'p1_a', { profile: 'other', chat_variables: { values: { a: '1' } } } as never);
        read = questTodo.findTodoByIdInFile(file, 'p1_a')!;
        assert.deepEqual([read.profile, read.chatVariables?.toJson()], ['other', { values: { a: '1' } }]);
        questTodo.updateTodoFromJsonInFile(file, 'p1_a', { profile: '', chat_variables: {} } as never);
        read = questTodo.findTodoByIdInFile(file, 'p1_a')!;
        assert.deepEqual([read.profile, read.chatVariables], [undefined, undefined], 'removed');
        assert.doesNotMatch(fs.readFileSync(file, 'utf8'), /profile:|chat_variables:/);
    });

    test('TRS-5: the tools', async () => {
        const stored = new Map<string, QuestTodoFull>();
        const deps: QuestTodoToolsDeps = {
            store: {
                listFiles: () => [], listTodos: () => [],
                findById: (_q: string, id: string) => stored.get(id),
                create: (_q: string, todo: QuestTodoFull) => { const t = { ...todo, sourceFile: 'f' } as QuestTodoFull; stored.set(todo.id, t); return t; },
                update: (_q: string, id: string, updates: Partial<QuestTodoFull>) => { const t = { ...stored.get(id)!, ...updates } as QuestTodoFull; stored.set(id, t); return t; },
                move: () => undefined, delete: () => false,
            } as never,
            profileExists: (id) => id === 'strong',
        };
        let r = JSON.parse(await createQuestTodoImpl(deps, { questId: 'q1', todo: { id: 'p2_a', description: 'd', profile: 'strong', chat_variables: { values: { n: 2 } } } as never }));
        assert.equal(r.ok, true);
        assert.equal(r.warning, undefined);
        assert.deepEqual([stored.get('p2_a')?.profile, stored.get('p2_a')?.chat_variables], ['strong', { values: { n: '2' } }]);
        r = JSON.parse(await createQuestTodoImpl(deps, { questId: 'q1', todo: { id: 'p3_a', description: 'd', profile: 'elsewhere' } as never }));
        assert.equal(r.ok, true, 'stored: the file is shared');
        assert.match(r.warning, /no Anthropic profile "elsewhere"/);
        r = JSON.parse(await createQuestTodoImpl(deps, { questId: 'q1', todo: { id: 'p4_a', description: 'd', chat_variables: { values: { 'a.b': 'x' } } } as never }));
        assert.equal(r.ok, false);
        assert.equal(stored.has('p4_a'), false, 'nothing written');
        r = JSON.parse(await updateQuestTodoImpl(deps, { questId: 'q1', todoId: 'p2_a', updates: { profile: ' bad' } as never }));
        assert.equal(r.ok, false);
        r = JSON.parse(await updateQuestTodoImpl(deps, { questId: 'q1', todoId: 'p2_a', updates: { chat_variables: null, profile: 'elsewhere' } as never }));
        assert.equal(r.ok, true);
        assert.match(r.warning, /no Anthropic profile "elsewhere"/);
        assert.deepEqual(stored.get('p2_a')?.chat_variables, {}, 'null: the writer removes them');
        // The list summary (the live store's toSummary) carries them.
        const live = fs.readFileSync(path.join(EXT_ROOT, 'src', 'tools', 'chat-enhancement-tools.ts'), 'utf8');
        assert.match(live, /\.\.\.\(t\.profile \? \{ profile: t\.profile \} : \{\}\),\s*\.\.\.\(t\.chatVariables \? \{ chat_variables: t\.chatVariables\.toJson\(\)/);
    });
});
