/**
 * Opening a todo in the @TOM TODO side panel (pefix6): the command `tomAi.todo.reveal` (src/services/todoReveal.ts),
 * the webviews' `revealTodo` message (handler_shared.ts handleRevealTodoMessage) and the panel view's revealTodo
 * (questTodoPanel-handler.ts QuestTodoEmbeddedViewProvider), under the vscode stub.
 *
 *   TR-1 the argument: `{quest, id}`, `{questId, todoId}`, `<quest>/<id>`, a bare id; nothing named → undefined
 *   TR-2 the command: the side bar revealed first (`tomAi.tomTodo.focus`), then it waits for the view to resolve and
 *        asks it to show the todo; a bare id is the window's quest; a view that never resolves answers false
 *   TR-3 a link's message (`revealTodo`) runs the command with `{quest, id}`; other messages are not taken
 *   TR-4 the @TOM TODO view: a todo of a quest inside its scope keeps the scope; one outside switches the scope to
 *        that quest; then the panel is told to select it (qtPendingSelect with id and quest)
 */

import test, { after, describe } from 'node:test';
import assert from 'node:assert/strict';
import * as fs from 'fs';
import * as path from 'path';

const EXT_ROOT = path.resolve(__dirname, '..', '..', '..');
const SANDBOX = fs.realpathSync(fs.mkdtempSync(path.join(EXT_ROOT, '..', '..', '..', 'ztmp', 'vscode_extension_261201_pefix6_reveal-')));
const WS = path.join(SANDBOX, 'ws');
const HOME = path.join(SANDBOX, 'home');
function put(rel: string, text: string): void {
    const abs = path.join(WS, rel);
    fs.mkdirSync(path.dirname(abs), { recursive: true });
    fs.writeFileSync(abs, text);
}
for (const q of ['alpha', 'beta']) {
    put(`_ai/quests/${q}/overview.${q}.md`, `# ${q}\n`);
    put(`_ai/quests/${q}/todos.${q}.todo.yaml`, `quest: ${q}\ntodos:\n  - id: ${q.slice(0, 2)}1\n    title: T\n    status: not-started\n`);
}
put('.tom/tom_vscode_extension.json', '{}\n');
fs.mkdirSync(HOME, { recursive: true });
process.env.HOME = HOME;
process.env.USERPROFILE = HOME;

import { installVscodeStub } from '../../tools/__tests__/_vscode-stub.js';
const vscodeStub = installVscodeStub({ workspaceFolders: [WS] });
(vscodeStub.stub.workspace as Record<string, unknown>).workspaceFile = { fsPath: path.join(WS, 'alpha.code-workspace'), scheme: 'file' };

import { TomAiConfiguration } from '../../utils/tomAiConfiguration.js';
import { handleRevealTodoMessage, setExtensionPath } from '../handler_shared.js';
import { QuestTodoEmbeddedViewProvider, setQuestTodoContext } from '../questTodoPanel-handler.js';
import { TODO_REVEAL_COMMAND, TOM_TODO_FOCUS_COMMAND, parseTodoRevealArg, revealTodo, type TodoRevealView } from '../../services/todoReveal.js';
import { todoPanelScopeKey } from '../../utils/todoPanelScope.js';

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Json = any;
const memento = (): Json => {
    const values = new Map<string, unknown>();
    return { get: (k: string, d?: unknown) => values.has(k) ? values.get(k) : d, update: async (k: string, v: unknown) => { if (v === undefined) { values.delete(k); } else { values.set(k, v); } }, keys: () => [...values.keys()], setKeysForSync: () => undefined };
};
const storage = path.join(SANDBOX, 'storage');
fs.mkdirSync(storage, { recursive: true });
const context: Json = {
    subscriptions: [], extensionPath: EXT_ROOT, extensionUri: { fsPath: EXT_ROOT, scheme: 'file', path: EXT_ROOT },
    globalStorageUri: { fsPath: storage, scheme: 'file' }, storageUri: { fsPath: storage, scheme: 'file' }, logUri: { fsPath: storage, scheme: 'file' },
    globalStoragePath: storage, storagePath: storage, logPath: storage, globalState: memento(), workspaceState: memento(),
    asAbsolutePath: (rel: string) => path.join(EXT_ROOT, rel),
};
setExtensionPath(EXT_ROOT);
TomAiConfiguration.init(context);
setQuestTodoContext(context);
after(() => {
    vscodeStub.restore();
    fs.rmSync(SANDBOX, { recursive: true, force: true });
});

describe('opening a todo in @TOM TODO', () => {
    test('TODOREVE-1: the argument', () => {
        assert.deepEqual(parseTodoRevealArg({ quest: 'beta', id: 'be1' }), { quest: 'beta', id: 'be1' });
        assert.deepEqual(parseTodoRevealArg({ questId: 'beta', todoId: 'be1' }), { quest: 'beta', id: 'be1' });
        assert.deepEqual(parseTodoRevealArg('beta/be1'), { quest: 'beta', id: 'be1' });
        assert.deepEqual(parseTodoRevealArg({ id: 'beta/be1' }), { quest: 'beta', id: 'be1' });
        assert.deepEqual(parseTodoRevealArg('al1'), { quest: '', id: 'al1' });
        assert.equal(parseTodoRevealArg({ quest: 'beta' }), undefined);
        assert.equal(parseTodoRevealArg(' '), undefined);
        assert.equal(parseTodoRevealArg(undefined), undefined);
    });

    test('TODOREVE-2: the command', async () => {
        const steps: string[] = [];
        let resolvedAfter = 2;
        const shown: Array<[string, string]> = [];
        const view: TodoRevealView = {
            get isViewAvailable() { return resolvedAfter <= 0; },
            revealTodo: async (quest, id) => { shown.push([quest, id]); steps.push('reveal'); return true; },
        };
        const deps = {
            executeCommand: async (command: string) => { steps.push(command); },
            view: () => view,
            windowQuest: () => 'alpha',
            wait: async () => { resolvedAfter--; steps.push('wait'); },
        };
        assert.equal(await revealTodo({ quest: 'beta', id: 'be1' }, deps), true);
        assert.deepEqual(steps, [TOM_TODO_FOCUS_COMMAND, 'wait', 'wait', 'reveal'], 'the side bar first, then the view once resolved');
        assert.deepEqual(shown, [['beta', 'be1']]);
        assert.equal(await revealTodo('al1', deps), true);
        assert.deepEqual(shown.at(-1), ['alpha', 'al1'], 'a bare id: the window\'s quest');
        assert.equal(await revealTodo({ quest: 'beta' }, deps), false, 'no todo named');
        const never = { ...deps, view: () => ({ isViewAvailable: false, revealTodo: async () => true }), wait: async () => undefined };
        assert.equal(await revealTodo('beta/be1', never), false, 'the view never resolved');
    });

    test('TODOREVE-3: a link\'s message', () => {
        vscodeStub.spies.clear();
        assert.equal(handleRevealTodoMessage({ type: 'revealTodo', quest: 'beta', id: 'be1' }), true);
        const run = vscodeStub.spies.byMethod('commands.executeCommand').map((c) => c.args);
        assert.deepEqual(run, [[TODO_REVEAL_COMMAND, { quest: 'beta', id: 'be1' }]]);
        assert.equal(handleRevealTodoMessage({ type: 'qtGetTodos' }), false);
        assert.equal(handleRevealTodoMessage(undefined), false);
    });

    test('TODOREVE-4: the @TOM TODO view', async () => {
        const provider = new QuestTodoEmbeddedViewProvider(context.extensionUri, context, { scopeInstance: 'tom-todo-test', defaultScopeKind: 'workspace', questPrefixByDefault: true, hideQuestSelect: true });
        const posted: Json[] = [];
        (provider as Json)._view = { webview: { postMessage: async (m: Json) => { posted.push(JSON.parse(JSON.stringify(m))); return true; } }, show: () => undefined };
        // Inside its scope (every quest: no workspace list): the scope stays, the todo is selected.
        assert.equal(await provider.revealTodo('beta', 'be1'), true);
        assert.deepEqual(posted.find((m) => m.type === 'qtScope').quests, ['alpha', 'beta']);
        assert.deepEqual(posted.at(-1), { type: 'qtPendingSelect', state: { todoId: 'be1', questId: 'beta' } });
        // A scope of alpha alone: beta's todo switches it to beta.
        await context.workspaceState.update(todoPanelScopeKey('tom-todo-test'), { kind: 'one', quest: 'alpha', files: { live: true, archived: false, deleted: false }, order: 'combined' });
        posted.length = 0;
        assert.equal(await provider.revealTodo('beta', 'be1'), true);
        const scope = posted.find((m) => m.type === 'qtScope');
        assert.deepEqual(scope.quests, ['beta'], 'switched to the todo\'s quest');
        assert.equal(context.workspaceState.get(todoPanelScopeKey('tom-todo-test')).quest, 'beta', 'and kept');
        assert.deepEqual(posted.at(-1), { type: 'qtPendingSelect', state: { todoId: 'be1', questId: 'beta' } });
        assert.ok(posted.indexOf(scope) < posted.length - 1, 'the scope before the select');
        // Not resolved: nothing.
        (provider as Json)._view = undefined;
        assert.equal(await provider.revealTodo('beta', 'be1'), false);
    });
});
