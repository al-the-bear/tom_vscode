/**
 * The webview page host (src/handlers/webviewPageHost.ts) on the vscode stub: each page-host call mapped onto what the
 * handlers do in VS Code.
 *
 *   WPH-1 post → webview.postMessage; origin vscode
 *   WPH-2 notify → a status bar note (5 s) or an information, warning or error notification
 *   WPH-3 confirm → a modal warning (title as message, text as detail, the confirming button); true only for it
 *   WPH-4 pick → a QuickPick: title, placeholder, separators, the active row preselected; the row chosen answered with
 *         its value; a row button answers the row with the button's id; hidden → undefined
 *   WPH-5 input → an input box: prefilled, the check shown on every change, a refused value kept open, a note beside a
 *         valid one, a button replacing the text; hidden → undefined
 */

/* eslint-disable @typescript-eslint/no-explicit-any -- the stub's objects */
import test, { describe } from 'node:test';
import assert from 'node:assert/strict';

import { installVscodeStub } from '../../tools/__tests__/_vscode-stub.js';
const vs = installVscodeStub({});

import { STATUS_NOTE_MS, VSCODE_PICKER_PORT, createWebviewPageHost, vscodeConfirm, vscodeInput, vscodePick } from '../webviewPageHost.js';

const win = vs.stub.window as any;
const lastPick = (): any => win.__quickPicks[win.__quickPicks.length - 1];
const lastBox = (): any => win.__inputBoxes[win.__inputBoxes.length - 1];
const tick = (): Promise<void> => new Promise((r) => setImmediate(r));

describe('the webview page host', () => {
    test('WPH-1: post and origin', async () => {
        const posted: unknown[] = [];
        const host = createWebviewPageHost({ webview: { postMessage: async (m: unknown) => { posted.push(m); return true; } } as any });
        assert.deepEqual(host.origin, { kind: 'vscode' });
        assert.equal(await host.post({ type: 'state', n: 1 }), true);
        assert.deepEqual(posted, [{ type: 'state', n: 1 }]);
        assert.equal(host.pick, VSCODE_PICKER_PORT.pick);
        assert.equal(host.confirm, VSCODE_PICKER_PORT.confirm);
    });

    test('WPH-2: notify', () => {
        const host = createWebviewPageHost({ webview: { postMessage: async () => true } as any });
        vs.spies.clear();
        host.notify('status', '$(check) saved');
        host.notify('info', 'Queued.');
        host.notify('warning', 'Careful.');
        host.notify('error', 'Failed.');
        assert.deepEqual(vs.spies.calls.map((c) => [c.method, c.args[0]]), [
            ['window.setStatusBarMessage', '$(check) saved'],
            ['window.showInformationMessage', 'Queued.'],
            ['window.showWarningMessage', 'Careful.'],
            ['window.showErrorMessage', 'Failed.'],
        ]);
        assert.equal(vs.spies.calls[0].args[1], STATUS_NOTE_MS);
    });

    test('WPH-3: confirm', async () => {
        const seen: unknown[][] = [];
        const original = win.showWarningMessage;
        try {
            win.showWarningMessage = async (...args: unknown[]) => { seen.push(args); return 'Delete all'; };
            assert.equal(await vscodeConfirm({ title: 'Delete every entry?', text: 'This cannot be undone.', confirmLabel: 'Delete all' }), true);
            assert.deepEqual(seen[0], ['Delete every entry?', { modal: true, detail: 'This cannot be undone.' }, 'Delete all']);
            win.showWarningMessage = async () => undefined;
            assert.equal(await vscodeConfirm({ title: 'Delete?', text: 'x', confirmLabel: 'Delete' }), false, 'cancelled');
        } finally { win.showWarningMessage = original; }
    });

    test('WPH-4: pick', async () => {
        const p = vscodePick<string>({
            title: 'Queue — 1/3 quest', placeholder: 'The quest', matchOnDescription: true,
            items: [
                { label: 'Open', separator: true },
                { label: 'q1', description: 'this window', value: 'q1' },
                { label: 'q2', value: 'q2', active: true, buttons: [{ id: 'remember', icon: 'save', tooltip: 'Remember' }] },
            ],
        });
        const qp = lastPick();
        assert.deepEqual([qp.title, qp.placeholder, qp.matchOnDescription], ['Queue — 1/3 quest', 'The quest', true]);
        assert.equal(qp.items[0].kind, -1, 'a separator');
        assert.equal(qp.activeItems[0].label, 'q2', 'the active row preselected');
        assert.equal(qp.items[2].buttons[0].tooltip, 'Remember');
        qp.__accept([qp.items[1]]);
        const chosen = await p;
        assert.deepEqual([chosen?.value, chosen?.button], ['q1', undefined]);
        // A row button.
        const b = vscodePick<string>({ title: 't', items: [{ label: 'x', value: 'x', buttons: [{ id: 'remember', tooltip: 'R' }] }] });
        lastPick().__button(lastPick().items[0]);
        assert.deepEqual(await b, { label: 'x', value: 'x', buttons: [{ id: 'remember', tooltip: 'R' }], button: 'remember' });
        // Hidden.
        const h = vscodePick<string>({ title: 't', items: [{ label: 'x', value: 'x' }] });
        lastPick().hide();
        assert.equal(await h, undefined);
    });

    test('WPH-5: input', async () => {
        const p = vscodeInput({
            title: 'Add todo to q1: its id', prompt: 'One word', value: 'abc', ignoreFocusOut: true,
            validate: (v) => (v.includes(' ') ? 'One word only.' : v.length < 3 ? { message: 'short, but fine', severity: 'info' } : undefined),
            buttons: [{ id: 'fresh', icon: 'calendar', tooltip: 'A fresh code' }],
            onButton: (id, v) => `${v}_${id}`,
        });
        const box = lastBox();
        assert.deepEqual([box.title, box.prompt, box.value, box.ignoreFocusOut, box.buttons[0].tooltip], ['Add todo to q1: its id', 'One word', 'abc', true, 'A fresh code']);
        box.__button();
        assert.equal(box.value, 'abc_fresh', 'the button replaced the text');
        box.__accept('a b');
        await tick();
        assert.equal(box.validationMessage, 'One word only.', 'a refused value keeps the box open');
        assert.equal(box.visible, true);
        box.value = 'ab';
        box.__accept('ab');
        assert.equal(await p, 'ab', 'an info note does not refuse');
        const h = vscodeInput({ title: 't' });
        lastBox().hide();
        assert.equal(await h, undefined);
    });
});
