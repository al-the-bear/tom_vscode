/**
 * The todo detail's Send and Queue buttons and their two template settings
 * (src/utils/todoButtonTemplates.ts, media/questTodoPanel/main.js,
 * src/handlers/questTodoPanel-handler.ts, the Configuration editor's Todo buttons section).
 *
 *   TB-1 the template a todo gets: user action → the userAction setting (default guide-user-action),
 *        any other → the other setting (default execute-todo); an id not among the templates is missing
 *   TB-2 every saved todo's detail has Send and Queue; they post qtTodoButton with target chat / queue,
 *        the todo's quest, id and file; the new-todo form has neither
 *   TB-3 the host: Send / Queue (and Guide me) run _runTodoButton — always transport anthropic (never the
 *        queue's transport), the queue item staged with the template id and the todo id pattern, the chat
 *        send with the template body; a missing template warns instead of sending
 *   TB-4 the Configuration editor's section: one key per use (`anthropic.todoButtonTemplates.<use>`) choosing
 *        among every Anthropic template, an Edit button per use carrying the use's chosen template
 *   TB-5 a choice written into a layer is the use's setting (removed: no section) and Edit opens the Anthropic
 *        template editor on the use's template — the setting's / default when none is chosen
 *   TB-6 schema and config type say the same thing
 */

/* eslint-disable @typescript-eslint/naming-convention -- `user_action`, `_sourceFile` are the todo's keys */
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import test, { after, describe } from 'node:test';
import assert from 'node:assert/strict';
import { JSDOM } from 'jsdom';

import { installVscodeStub } from '../../tools/__tests__/_vscode-stub.js';

const ws = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'todo-buttons-')));
const CONFIG = path.join(ws, '.tom', 'tom_vscode_extension.json');
fs.mkdirSync(path.dirname(CONFIG), { recursive: true });
const stubbed = installVscodeStub({ workspaceFolders: [ws] });

import { TomAiConfiguration } from '../../utils/tomAiConfiguration.js';
import { TrailService } from '../../services/trailService.js';
import { setExtensionPath } from '../handler_shared.js';
import { handleStatusAction } from '../statusPage-handler.js';
import { configEditorExtras } from '../../utils/configEditorExtras.js';
import { resolveTodoButtonTemplate, todoButtonTemplateId, todoButtonTemplateUse, TODO_BUTTON_TEMPLATE_INFO, TODO_BUTTON_TEMPLATE_USES } from '../../utils/todoButtonTemplates.js';

const EXT = path.join(__dirname, '..', '..', '..');
setExtensionPath(EXT);
TomAiConfiguration.init({} as never);
TrailService.init({} as never);

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Json = any;
const media = (...p: string[]): string => fs.readFileSync(path.join(EXT, 'media', ...p), 'utf-8');
const TEMPLATES = [
    { id: 'execute-todo', name: 'Execute TODO', template: 'EXEC ${userMessage}' },
    { id: 'guide-user-action', name: 'Guide me through a user action', template: 'GUIDE ${userMessage}' },
    { id: 'mine', name: 'Mine', template: 'MINE ${userMessage}' },
];
const writeConfig = (todoButtonTemplates?: Json): void => fs.writeFileSync(CONFIG, JSON.stringify({ anthropic: { userMessageTemplates: TEMPLATES, ...(todoButtonTemplates ? { todoButtonTemplates } : {}) } }, null, 2));
const readSection = (): Json => JSON.parse(fs.readFileSync(CONFIG, 'utf8')).anthropic.todoButtonTemplates;
const commands = () => stubbed.spies.byMethod('commands.executeCommand').map((c) => c.args);

/** The Configuration editor's extras for the configuration as it is now. */
function editorExtras() {
    TomAiConfiguration.instance.reload();
    return configEditorExtras({
        config: TomAiConfiguration.instance.sharedView(),
        modelChoices: [],
        uses: { assist: [], todoButtons: TODO_BUTTON_TEMPLATE_USES.map((use) => ({ use, label: TODO_BUTTON_TEMPLATE_INFO[use].label, defaultName: TODO_BUTTON_TEMPLATE_INFO[use].defaultName })) },
        telegram: {}, telegramPolling: false, chatQuestions: { maxWaitMinutes: 0, fallbackPrompt: '' }, questRefreshActive: false, schedule: [],
    });
}

describe('todo detail: Send and Queue buttons', () => {
    after(() => { fs.rmSync(ws, { recursive: true, force: true }); });

    test('TB-1: the template a todo gets', () => {
        assert.equal(todoButtonTemplateUse({ user_action: true }), 'userAction');
        assert.equal(todoButtonTemplateUse({}), 'other');
        assert.equal(todoButtonTemplateId(undefined, 'userAction'), 'guide-user-action');
        assert.equal(todoButtonTemplateId(undefined, 'other'), 'execute-todo');
        assert.equal(todoButtonTemplateId({ other: ' mine ', userAction: '' }, 'other'), 'mine');
        assert.equal(todoButtonTemplateId({ userAction: '' }, 'userAction'), 'guide-user-action', 'empty: the default');
        assert.deepEqual(resolveTodoButtonTemplate({ other: 'mine' }, TEMPLATES, 'other'), { id: 'mine', name: 'Mine', body: 'MINE ${userMessage}' });
        assert.deepEqual(resolveTodoButtonTemplate({ userAction: 'gone' }, TEMPLATES, 'userAction'), { id: 'gone', name: 'gone', missing: true });
        assert.deepEqual([...TODO_BUTTON_TEMPLATE_USES], ['userAction', 'other']);
    });

    test('TB-2: the buttons in the detail', (t) => {
        const dom = new JSDOM(`<body>${media('questTodoPanel', 'fragment.html')}</body>`, { runScripts: 'outside-only' });
        const w = dom.window as Json;
        t.after(() => w.close());
        const posted: Json[] = [];
        w.vscode = { postMessage: (m: Json) => posted.push(JSON.parse(JSON.stringify(m))), getState: () => undefined, setState: () => undefined };
        w.eval('var qtViewConfig = {};\n' + media('shared', 'mdOverlay.js') + media('questTodoPanel', 'grouping.js') + media('questTodoPanel', 'main.js'));
        w.eval("qtCurrentQuestId = 'vscode_extension';");
        for (const [todo, which] of [[{ id: 'a1', title: 'A', status: 'not-started', _sourceFile: 'todos.vscode_extension.todo.yaml' }, 'other'], [{ id: 'u1', title: 'U', status: 'completed', user_action: true }, 'user-action']] as const) {
            w.qtRenderDetail(todo);
            const send = w.document.querySelector('.qt-todo-btn[data-qt-todo-btn="chat"]');
            const queue = w.document.querySelector('.qt-todo-btn[data-qt-todo-btn="queue"]');
            assert.ok(send && queue, `${todo.id}: both buttons, whatever the status`);
            assert.match(send.title, /^Send this todo now/, 'icon buttons: the tooltips name them');
            assert.match(queue.title, /^Add this todo to a prompt queue/);
            assert.match(send.title, new RegExp(`template for ${which} todos`));
            send.click();
            assert.deepEqual(posted.pop(), { type: 'qtTodoButton', target: 'chat', questId: 'vscode_extension', todoId: todo.id, ...('_sourceFile' in todo ? { sourceFile: todo._sourceFile } : {}) });
            queue.click();
            assert.equal(posted.pop()?.target, 'queue');
        }
        w.qtShowNewTodoForm('a9');
        assert.equal(w.document.querySelectorAll('#qt-detail-pane .qt-todo-btn').length, 0, 'not on the new-todo form');
    });

    test('TB-3: the host', () => {
        const host = fs.readFileSync(path.join(EXT, 'src', 'handlers', 'questTodoPanel-handler.ts'), 'utf-8');
        const cases = host.slice(host.indexOf("case 'qtGuideUserAction':"), host.indexOf("case 'qtOpenMarkdownPreview':"));
        assert.match(cases, /case 'qtGuideUserAction':\s*case 'qtTodoButton':/);
        assert.match(cases, /_runTodoButton\(todo, questId, msg\.sourceFile, use, msg\.target === 'queue' \? 'queue' : 'chat', instance\)/);
        const run = host.slice(host.indexOf('async function _runTodoButton('), host.indexOf('async function _runTodoButton(') + 3400);
        assert.match(run, /resolveTodoButtonTemplate\(anthropic\?\.todoButtonTemplates, anthropic\?\.userMessageTemplates, use\)/);
        assert.match(run, /if \(tpl\.missing \|\| !tpl\.body\) \{\s*vscode\.window\.showWarningMessage[\s\S]{0,300}return;/, 'a missing template warns');
        // Queue: where the queue-target flow says (vscimpb139), on Anthropic with the button's template.
        assert.match(host.slice(host.indexOf('async function _queueTodo(')), /queueTodoEntriesWithFlow\([\s\S]{0,400}template: tpl\.id,\s*transport: 'anthropic',\s*todoIdPattern: todo\.id,/);
        assert.match(run, /runAnthropicSend\(ctx, todoPrompt, \{\s*userMessageTemplate: tpl\.body/);
        assert.doesNotMatch(run, /_queueSendTarget/, 'never the queue\'s transport');
    });

    test('TB-4: the Configuration editor section', () => {
        writeConfig({ other: 'mine' });
        const extras = editorExtras();
        for (const use of TODO_BUTTON_TEMPLATE_USES) {
            assert.deepEqual(extras.choices[`anthropic.todoButtonTemplates.${use}`].map((c) => c.value), ['execute-todo', 'guide-user-action', 'mine'], `${use}: the Anthropic templates`);
        }
        assert.deepEqual(extras.actions.todoButtons.map((a) => [a.action, a.params]), [
            ['editTodoButtonTemplate', { use: 'userAction', itemId: '' }],
            ['editTodoButtonTemplate', { use: 'other', itemId: 'mine' }],
        ]);
        assert.match(extras.actions.todoButtons[0].title ?? '', /default: Guide me through a user action/);
        assert.match(extras.actions.todoButtons[1].title ?? '', /default: Execute TODO/);
    });

    test('TB-5: the host writes and opens the editor', async () => {
        writeConfig({ userAction: 'mine' });
        const tc = TomAiConfiguration.instance;
        tc.reload();
        tc.writeLayer('root', { op: 'remove', path: ['anthropic', 'todoButtonTemplates', 'userAction'] });
        tc.writeLayer('root', { op: 'set', path: ['anthropic', 'todoButtonTemplates', 'other'], value: 'mine' });
        assert.deepEqual(readSection(), { other: 'mine' }, 'a removed choice is gone');
        tc.writeLayer('root', { op: 'remove', path: ['anthropic', 'todoButtonTemplates', 'other'] });
        assert.equal(readSection(), undefined, 'nothing chosen: no section');
        stubbed.spies.clear();
        await handleStatusAction('editTodoButtonTemplate', { use: 'userAction', itemId: '' });
        await handleStatusAction('editTodoButtonTemplate', { use: 'other', itemId: 'mine' });
        assert.deepEqual(commands(), [
            ['tomAi.editor.promptTemplates', { category: 'anthropicUserMessage', itemId: 'guide-user-action' }],
            ['tomAi.editor.promptTemplates', { category: 'anthropicUserMessage', itemId: 'mine' }],
        ]);
    });

    test('TB-6: schema and config type', () => {
        const schema = JSON.parse(fs.readFileSync(path.join(EXT, 'src', 'config', 'tom_vscode_extension.schema.json'), 'utf8'));
        const props = schema.properties.anthropic.properties.todoButtonTemplates;
        assert.deepEqual(Object.keys(props.properties), ['userAction', 'other']);
        assert.equal(props.additionalProperties, false);
        const type = fs.readFileSync(path.join(EXT, 'src', 'utils', 'sendToChatConfig.ts'), 'utf8');
        assert.match(type, /todoButtonTemplates\?: \{ userAction\?: string; other\?: string \};/);
    });
});
