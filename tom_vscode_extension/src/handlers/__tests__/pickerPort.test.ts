/**
 * The picker flows through a picker port (utils/pageHost.ts): answered through a fake page host, and VS Code's pickers
 * used by default (the idea remote_control, part-bridge, The page host).
 *
 *   PKP-1 the queue target (handlers/queueTargetPicker.ts): run and session asked through the port's pick, a new
 *         session's name through its text input (the name rule as its check); pickPromptTarget too; without a port the
 *         VS Code QuickPick is shown
 *   PKP-2 the process picker (handlers/queueProcessPicker.ts): the rows through the port, the preselected one active,
 *         the remember button on the rows that take it; a row chosen, a row's remember button; without a port the
 *         VS Code QuickPick
 *   PKP-3 Add todo (handlers/todoAddFlow.ts, handlers/todoPlacement.ts): the id through the port's text input (a taken
 *         id refused by its check, the fresh-code button), the placement through its pick, a new prefix through its
 *         text input; without a port VS Code's showQuickPick
 *   PKP-4 the manual-queue confirmation (services/manualQueueGuard.ts): a confirmer given (a page host's, the warning
 *         and Queue anyway) answers instead of the registered one; without one the registered one; no warning, no ask
 */

/* eslint-disable @typescript-eslint/no-explicit-any -- the fakes and the stub */
import test, { after, describe } from 'node:test';
import assert from 'node:assert/strict';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';

const SANDBOX = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'picker-port-')));
const WS = path.join(SANDBOX, 'ws');
fs.mkdirSync(path.join(WS, '_ai', 'quests', 'q1'), { recursive: true });
fs.writeFileSync(path.join(WS, '_ai', 'quests', 'q1', 'todos.q1.todo.yaml'), 'todos:\n  - id: taken1\n    title: T\n    description: x\n    status: not-started\n');
after(() => fs.rmSync(SANDBOX, { recursive: true, force: true }));

import { installVscodeStub } from '../../tools/__tests__/_vscode-stub.js';
const vs = installVscodeStub({ workspaceFolders: [WS] });
(vs.stub as any).workspace.workspaceFile = { fsPath: path.join(WS, 'q1.code-workspace'), scheme: 'file' };

import { pickPromptTarget, pickRunAndSession, setNewSessionAskForTests, setQueueTargetPickForTests } from '../queueTargetPicker.js';
import { REMEMBER_BUTTON_ID, showProcessPicker } from '../queueProcessPicker.js';
import { askPlacement, askTodoId } from '../todoAddFlow.js';
import { pickIdGroup } from '../todoPlacement.js';
import { confirmManualQueue, manualQueueConfirmerOf, setManualQueueConfirmer, resetQueueWarningHooks } from '../../services/manualQueueGuard.js';
import type { PageConfirmRequest, PagePickRequest, PageTextRequest, PickerPort } from '../../utils/pageHost.js';
import type { ProcessPickerModel } from '../../utils/queueProcessChoice.js';

after(() => { setQueueTargetPickForTests(undefined); setNewSessionAskForTests(undefined); setManualQueueConfirmer(undefined); resetQueueWarningHooks(); });

const win = vs.stub.window as any;

/** A fake page host's pickers: each pick answered by a label (start), each text by a script, each confirmation by a flag. */
function fakePort(opts: { picks?: Array<string | { label: string; button: string } | undefined>; texts?: Array<(req: PageTextRequest) => string | undefined>; confirm?: boolean } = {}) {
    const picks = [...(opts.picks ?? [])];
    const texts = [...(opts.texts ?? [])];
    const log = { picks: [] as PagePickRequest<unknown>[], texts: [] as PageTextRequest[], confirms: [] as PageConfirmRequest[] };
    const port: PickerPort = {
        pick: async <T>(req: PagePickRequest<T>) => {
            log.picks.push(req as PagePickRequest<unknown>);
            const a = picks.shift();
            if (a === undefined) { return undefined; }
            const label = typeof a === 'string' ? a : a.label;
            const row = req.items.find((i) => !i.separator && (i.label === label || i.label.includes(label)));
            assert.ok(row, `no row "${label}" in ${req.items.map((i) => i.label).join(' | ')}`);
            return typeof a === 'string' ? { ...row! } : { ...row!, button: a.button };
        },
        input: async (req) => { log.texts.push(req); const f = texts.shift(); return f ? f(req) : undefined; },
        confirm: async (req) => { log.confirms.push(req); return opts.confirm ?? false; },
    };
    return { port, log };
}

describe('the picker flows through a picker port', () => {
    test('PKP-1: the queue target', async () => {
        const { port, log } = fakePort({ picks: ['default', 'New session'], texts: [(req) => { assert.equal(req.validate!('bad name'), 'Letters, digits, "_" and "-", starting with a letter or digit.'); assert.equal(req.validate!('work'), undefined); return 'work'; }] });
        const c = await pickRunAndSession('q1', { title: 'Send prompt', port });
        assert.deepEqual(c, { run: 'default', session: 'work', newSession: true });
        assert.deepEqual(log.picks.map((p) => p.title), ['Send prompt — 1/2 run of q1', 'Send prompt — 2/2 session in run default']);
        assert.equal(log.texts[0].title, 'Send prompt: a new session in run default');
        // pickPromptTarget: Send to default through the port.
        const d = fakePort({ picks: ['Send to default'] });
        assert.deepEqual(await pickPromptTarget({ quest: 'q1', run: 'default' }, 'Give me more details', { port: d.port }), { quest: 'q1', run: 'default' });
        assert.match(d.log.picks[0].title, /1\/3 quest/);
        // No port: VS Code's QuickPick is shown.
        setQueueTargetPickForTests(undefined);
        const before = win.__quickPicks.length;
        const pending = pickRunAndSession('q1', { title: 'Send prompt' });
        await new Promise((r) => setImmediate(r));
        assert.equal(win.__quickPicks.length, before + 1, 'a QuickPick shown');
        win.__quickPicks[win.__quickPicks.length - 1].hide();
        assert.equal(await pending, undefined);
    });

    test('PKP-2: the process picker', async () => {
        const model: ProcessPickerModel = {
            entries: [
                { key: 'none', choice: 'none', label: 'none', description: 'no process' },
                { key: 'workType', choice: 'workType', label: 'the work type', description: 'todo_main (quest)' },
                { key: 'p:todo_main', choice: 'explicit', process: 'todo_main', label: 'todo_main', section: 'todo-execution' },
            ],
            preselected: 'workType',
            remember: true,
            workType: { value: 'todo_main', source: 'quest' } as any,
        };
        const a = fakePort({ picks: ['todo_main'] });
        const picked = await showProcessPicker(model, 'Queue todo x into lane r2 — which process runs it?', a.port);
        assert.deepEqual(picked, { choice: 'explicit', process: 'todo_main', pin: 'todo_main', remember: false });
        const req = a.log.picks[0];
        assert.equal(req.title, 'Queue todo x into lane r2 — which process runs it?');
        assert.match(req.items.find((i) => i.active)?.label ?? '', /the work type$/, 'the preselected row active');
        assert.ok(req.items.some((i) => i.separator), 'the category separator');
        assert.deepEqual(req.items.filter((i) => !i.separator).map((i) => !!i.buttons?.some((b) => b.id === REMEMBER_BUTTON_ID)), [true, false, true], 'remember on every row but the work type (nothing to remember)');
        const b = fakePort({ picks: [{ label: 'todo_main', button: REMEMBER_BUTTON_ID }] });
        assert.equal((await showProcessPicker(model, 't', b.port))?.remember, true, 'the row\'s remember button');
        assert.equal(await showProcessPicker(model, 't', fakePort({ picks: [undefined] }).port), undefined, 'cancelled');
        // No port: VS Code's QuickPick.
        const before = win.__quickPicks.length;
        const pending = showProcessPicker(model, 't');
        assert.equal(win.__quickPicks.length, before + 1);
        const qp = win.__quickPicks[win.__quickPicks.length - 1];
        qp.__accept([qp.items.find((i: any) => /none$/.test(i.label))]);
        assert.deepEqual(await pending, { choice: 'none', pin: 'none', remember: false });
    });

    test('PKP-3: Add todo', async () => {
        const id = fakePort({ texts: [(req) => {
            assert.equal(req.value, 'taken1');
            assert.ok(req.validate!('taken1'), 'a taken id refused by the check');
            assert.equal(req.validate!('new1_alym-x'), undefined);
            assert.equal(req.buttons?.[0]?.icon, 'calendar');
            assert.match(req.onButton!(req.buttons![0].id, 'new1'), /^new1_[a-zäñößü]{4}$/, 'the fresh-code button');
            return ' new1_alym-x ';
        }] });
        assert.equal(await askTodoId('q1', 'taken1', undefined, [], id.port), 'new1_alym-x');
        const where = fakePort({ picks: ['$(file) As it is'] });
        assert.deepEqual(await askPlacement('q1', ['new1'], undefined, where.port), { kind: 'asIs' });
        assert.match(where.log.picks[0].title, /^Add todo new1 to q1: where it goes/);
        const prefix = fakePort({ picks: ['$(edit) Under a new prefix'], texts: [(req) => { assert.ok(req.validate!('ab')?.toString()); return 'qrm'; }] });
        assert.deepEqual(await askPlacement('q1', ['new1'], undefined, prefix.port), { kind: 'idGroup', prefix: 'qrm' });
        assert.equal(await pickIdGroup('q1', ['new1'], { customOnly: true, port: fakePort({ texts: [() => undefined] }).port }), undefined, 'cancelled');
        // No port: VS Code's showQuickPick.
        const original = win.showQuickPick;
        let shown: any[] | undefined;
        try {
            win.showQuickPick = async (items: any[]) => { shown = items; return items[0]; };
            assert.deepEqual(await askPlacement('q1', ['new1']), { kind: 'asIs' });
            assert.equal(shown?.[0].placement, 'asIs', 'the VS Code pick got the choices');
        } finally { win.showQuickPick = original; }
    });

    test('PKP-4: the manual-queue confirmation', async () => {
        const registered: string[] = [];
        setManualQueueConfirmer(async (w) => { registered.push(w.message); return true; });
        const input = { quest: 'q1', run: 'planning', origin: 'manual' as const };
        const { port, log } = fakePort({ confirm: false });
        assert.equal(await confirmManualQueue(input, manualQueueConfirmerOf((r) => port.confirm(r))), false, 'the page host cancelled');
        assert.equal(log.confirms.length, 1);
        assert.equal(log.confirms[0].confirmLabel, 'Queue anyway');
        assert.equal(log.confirms[0].text, 'Queue anyway queues it as asked; Cancel queues nothing.');
        assert.ok(log.confirms[0].title.length > 0, 'the warning as its title');
        assert.deepEqual(registered, [], 'the registered confirmer not asked');
        assert.equal(await confirmManualQueue(input), true, 'without one: the registered confirmer');
        assert.equal(registered.length, 1);
        assert.equal(await confirmManualQueue({ quest: 'q1', run: 'default', origin: 'manual' }, manualQueueConfirmerOf((r) => port.confirm(r))), true, 'no warning: no ask');
        assert.equal(log.confirms.length, 1);
    });
});
