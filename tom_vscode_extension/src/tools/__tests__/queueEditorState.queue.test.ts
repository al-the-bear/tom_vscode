/* eslint-disable @typescript-eslint/naming-convention -- the todo schema's YAML keys (snake_case) */
/**
 * What a Queue editor refresh costs (queuestate1; handlers/queueEditor-handler.ts buildQueueEditorState,
 * utils/processRepository.ts, tools/workTypeStartLive.ts memoizedWorkTypeStartPorts), with the real queue manager
 * under the vscode stub and a sandbox `_ai`.
 *
 *   QEDS-1 a refresh of a queue with N items whose work type is looked up parses each process file at most once, not
 *         once per item; a second refresh with no file changed parses none; a changed file is parsed again, alone;
 *         a new process folder is read, a removed one dropped
 *   QEDS-2 the repository's cache hands out copies: a caller changing what it got does not change what the next
 *         caller reads; its own writes are read back at once
 *   QEDS-3 the remembered lookups of one pass answer each process list, run setting and todo once
 */

import test, { after, describe } from 'node:test';
import assert from 'node:assert/strict';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import * as YAML from 'yaml';

const EXT_ROOT = path.resolve(__dirname, '..', '..', '..');
const SANDBOX = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'queue-editor-state-')));
const WS = path.join(SANDBOX, 'ws');
const HOME = path.join(SANDBOX, 'home');
const QUEST = 'q1';
const QDIR = path.join(WS, '_ai', 'quests', QUEST);
const PROCESSES_DIR = path.join(WS, '_ai', 'processes');
fs.mkdirSync(QDIR, { recursive: true });
fs.mkdirSync(path.join(SANDBOX, '.tom'), { recursive: true });
fs.writeFileSync(path.join(SANDBOX, '.tom', 'tom_root.yaml'), 'root: true\n');
fs.writeFileSync(path.join(QDIR, `overview.${QUEST}.md`), '# Q1\n');
fs.writeFileSync(path.join(SANDBOX, '.tom', 'tom_vscode_extension.json'), JSON.stringify({
    anthropic: {
        profiles: [{ id: 'sdk', name: 'SDK', systemPrompt: '', configurationId: 'c-sdk' }],
        configurations: [{ id: 'c-sdk', name: 'Agent SDK', model: 'claude-test', transport: 'agentSdk' }],
    },
}, null, 2));
fs.mkdirSync(HOME, { recursive: true });
process.env.HOME = HOME;
process.env.USERPROFILE = HOME;

const PROCESSES: Record<string, Record<string, unknown>> = {
    todo_main: { id: 'todo_main', categories: ['todo-execution'], input: { kind: 'todo' }, phases: [{ id: 'a', steps: [{ id: 's1', prompt: 'Do ${todo-id}.' }] }] },
    todo_alt: { id: 'todo_alt', categories: ['todo-execution'], input: { kind: 'todo' }, phases: [{ id: 'a', steps: [{ id: 's1', prompt: 'Alt ${todo-id}.' }] }] },
    group_main: { id: 'group_main', categories: ['todo-execution'], input: { kind: 'group' }, phases: [{ id: 'a', steps: [{ id: 'todos', loop: { over: 'todos', process: 'todo_main' } }] }] },
};
const writeProcess = (id: string, def: Record<string, unknown>): void => {
    fs.mkdirSync(path.join(PROCESSES_DIR, id), { recursive: true });
    fs.writeFileSync(path.join(PROCESSES_DIR, id, `${id}.process.yaml`), YAML.stringify(def));
    fs.writeFileSync(path.join(PROCESSES_DIR, id, `${id}.md`), `# ${id}\n`);
};
for (const [id, def] of Object.entries(PROCESSES)) { writeProcess(id, def); }
const N = 30;
fs.writeFileSync(path.join(QDIR, `todos.${QUEST}.todo.yaml`), YAML.stringify({
    todos: Array.from({ length: N }, (_, i) => ({ id: `t${i + 1}`, title: `Todo ${i + 1}`, status: 'not-started', description: 'x', priority: 'medium', created: '2026-12-14' })),
}));

import { installVscodeStub } from './_vscode-stub.js';
const vscodeStub = installVscodeStub({ workspaceFolders: [WS] });
(vscodeStub.stub.workspace as Record<string, unknown>).workspaceFile = { fsPath: path.join(WS, `${QUEST}.code-workspace`), scheme: 'file' };

import { ChatVariablesStore } from '../../managers/chatVariablesStore.js';
import { TimerEngine } from '../../managers/timerEngine.js';
import { PromptQueueManager } from '../../managers/promptQueueManager.js';
import { TomAiConfiguration } from '../../utils/tomAiConfiguration.js';
import { setExtensionPath } from '../../handlers/handler_shared.js';
import { buildQueueEditorState } from '../../handlers/queueEditor-handler.js';
import { ProcessRepository, clearProcessCache, processFilesParsed } from '../../utils/processRepository.js';
import { memoizedWorkTypeStartPorts } from '../workTypeStartLive.js';

const subscriptions: Array<{ dispose(): void }> = [];
(function start(): void {
    const storage = path.join(SANDBOX, 'storage');
    fs.mkdirSync(storage, { recursive: true });
    const memento = (): unknown => {
        const values = new Map<string, unknown>();
        return { get: (k: string, d?: unknown) => values.has(k) ? values.get(k) : d, update: async (k: string, v: unknown) => { values.set(k, v); }, keys: () => [...values.keys()], setKeysForSync: () => undefined };
    };
    const context = {
        subscriptions, extensionPath: EXT_ROOT, extensionUri: { fsPath: EXT_ROOT, scheme: 'file' },
        globalStorageUri: { fsPath: storage, scheme: 'file' }, storageUri: { fsPath: storage, scheme: 'file' }, logUri: { fsPath: storage, scheme: 'file' },
        globalStoragePath: storage, storagePath: storage, logPath: storage, globalState: memento(), workspaceState: memento(),
        asAbsolutePath: (rel: string) => path.join(EXT_ROOT, rel),
    } as never;
    setExtensionPath(EXT_ROOT);
    TomAiConfiguration.init(context);
    ChatVariablesStore.init(context);
    TimerEngine.init(context);
    PromptQueueManager.init(context);
})();
after(() => {
    for (const stop of [() => PromptQueueManager.instance.dispose(), () => TimerEngine.instance.dispose()]) {
        try { stop(); } catch { /* not started */ }
    }
    for (const s of subscriptions.splice(0)) { try { s.dispose(); } catch { /* already gone */ } }
    vscodeStub.restore();
    fs.rmSync(SANDBOX, { recursive: true, force: true });
});

const queue = (): PromptQueueManager => PromptQueueManager.instance;
/** How many process files a call parses. */
const parsedBy = (fn: () => unknown): number => { const before = processFilesParsed(); fn(); return processFilesParsed() - before; };
const workTypeLines = (state: Record<string, unknown>): number => (state.items as Array<{ workTypeLine?: string }>).filter((i) => i.workTypeLine).length;

describe('a Queue editor refresh', () => {
    test('QEDS-1: the processes are parsed once per change, not per item', async () => {
        queue().setRunQueueSettings('r1', { workType: { todo: 'todo_main' }, autoSend: false } as never);
        for (let i = 1; i <= N; i++) {
            await queue().enqueue({ originalText: 'Do ${repeatTodoId}', repeatCount: `todo:${QUEST}/t${i}`, run: 'r1', runIsExplicit: true, processChoice: 'workType', deferSend: true, initialStatus: 'staged' } as never);
        }
        clearProcessCache();
        let state: Record<string, unknown> = {};
        const first = parsedBy(() => { state = buildQueueEditorState(); });
        assert.equal(workTypeLines(state), N, 'every item\'s work type was looked up');
        assert.ok(first <= Object.keys(PROCESSES).length, `each process file parsed at most once, not per item (parsed ${first})`);
        assert.equal(parsedBy(() => buildQueueEditorState()), 0, 'a second refresh with no file changed parses nothing');
        // One file changed: that file alone is parsed again.
        writeProcess('todo_alt', { ...PROCESSES.todo_alt, name: 'Alternative' });
        assert.equal(parsedBy(() => buildQueueEditorState()), 1);
        // A new folder is read, a removed one dropped.
        writeProcess('todo_new', { ...PROCESSES.todo_main, id: 'todo_new' });
        const repo = new ProcessRepository(PROCESSES_DIR);
        assert.equal(parsedBy(() => repo.list()), 1);
        fs.rmSync(path.join(PROCESSES_DIR, 'todo_new'), { recursive: true, force: true });
        assert.deepEqual(repo.list().map((e) => e.id), ['group_main', 'todo_alt', 'todo_main']);
    });

    test('QEDS-2: copies out of the cache; the repository\'s own writes read back', () => {
        clearProcessCache();
        const repo = new ProcessRepository(PROCESSES_DIR);
        const a = repo.list().find((e) => e.id === 'todo_main')!;
        a.definition!.phases[0].steps[0].prompt = 'changed by a caller';
        (a.raw as { id: string }).id = 'changed';
        const b = repo.list().find((e) => e.id === 'todo_main')!;
        assert.equal(b.definition!.phases[0].steps[0].prompt, 'Do ${todo-id}.');
        assert.equal((b.raw as { id: string }).id, 'todo_main');
        // A save through the repository is read back at once (its entry dropped before the write).
        const def = { ...b.definition!, name: 'Saved' };
        assert.deepEqual(repo.save(def, '# saved\n'), { ok: true });
        const c = repo.list().find((e) => e.id === 'todo_main')!;
        assert.deepEqual([c.definition!.name, c.description], ['Saved', '# saved\n']);
        // An invalid file: its errors and its raw document, parsed once.
        fs.writeFileSync(path.join(PROCESSES_DIR, 'todo_alt', 'todo_alt.process.yaml'), 'id: todo_alt\nphases: nope\n');
        const bad = repo.list().find((e) => e.id === 'todo_alt')!;
        assert.equal(bad.definition, undefined);
        assert.ok(bad.errors.length > 0);
        assert.deepEqual(bad.raw, { id: 'todo_alt', phases: 'nope' });
        fs.writeFileSync(path.join(PROCESSES_DIR, 'todo_alt', 'todo_alt.process.yaml'), ': [');
        const broken = repo.list().find((e) => e.id === 'todo_alt')!;
        assert.equal(broken.raw, undefined);
        assert.equal(broken.errors[0].path, '(yaml)');
        writeProcess('todo_alt', PROCESSES.todo_alt);
    });

    test('QEDS-3: one pass\'s lookups are read once', () => {
        const lookups = memoizedWorkTypeStartPorts(QUEST);
        clearProcessCache();
        const parsed = parsedBy(() => { for (let i = 0; i < 20; i++) { lookups.processes(); } });
        assert.equal(parsed, Object.keys(PROCESSES).length, 'the list read once');
        assert.equal(lookups.processes(), lookups.processes(), 'the same list');
        assert.equal(lookups.runWorkType('r1'), lookups.runWorkType('r1'));
        assert.equal(lookups.todo(QUEST, 't1'), lookups.todo(QUEST, 't1'), 'a todo read once per pass');
    });
});
