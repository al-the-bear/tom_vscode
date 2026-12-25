/**
 * The webview page host (the idea remote_control, part-bridge, The page host): the page host (utils/pageHost.ts) of a
 * page shown in VS Code. It maps the calls onto what the handlers do today:
 *
 * - `post` → `webview.postMessage`;
 * - `notify` → a status bar message (`status`, five seconds) or an information, warning or error notification;
 * - `confirm` → a modal warning with the confirming button (the title as its message, the text as its detail);
 * - `pick` → a QuickPick (separators, the active row preselected, row buttons);
 * - `input` → an input box (its check on every change, a refusal keeping it open, its buttons).
 *
 * {@link VSCODE_PICKER_PORT} is the same pickers without a page: what every picker flow uses by default.
 * Tested in `__tests__/webviewPageHost.test.ts` (the vscode stub).
 */

import * as vscode from 'vscode';

import type {
    PageConfirmRequest, PageHost, PageNotifyLevel, PageOrigin, PagePickRequest, PagePickResult, PageTextCheck, PageTextRequest, PickerPort,
} from '../utils/pageHost';

/** How long a status bar note shows. */
export const STATUS_NOTE_MS = 5000;

/** A QuickPick of the request's rows; the row chosen (with its button's id when a row button chose it). */
export function vscodePick<T>(request: PagePickRequest<T>): Promise<PagePickResult<T> | undefined> {
    type Item = vscode.QuickPickItem & { index?: number };
    const qp = vscode.window.createQuickPick<Item>();
    qp.title = request.title;
    if (request.placeholder !== undefined) { qp.placeholder = request.placeholder; }
    if (request.matchOnDescription) { qp.matchOnDescription = true; }
    const items: Item[] = request.items.map((r, index) => (r.separator
        ? { label: r.label, kind: vscode.QuickPickItemKind.Separator }
        : {
            label: r.label,
            ...(r.description !== undefined ? { description: r.description } : {}),
            ...(r.detail !== undefined ? { detail: r.detail } : {}),
            ...(r.buttons?.length ? { buttons: r.buttons.map((b) => ({ iconPath: new vscode.ThemeIcon(b.icon ?? 'circle-outline'), tooltip: b.tooltip })) } : {}),
            index,
        }));
    qp.items = items;
    const active = request.items.findIndex((r) => r.active && !r.separator);
    if (active >= 0) { qp.activeItems = [items[active]]; }
    return new Promise((resolve) => {
        let result: PagePickResult<T> | undefined;
        qp.onDidAccept(() => {
            const chosen = qp.selectedItems[0] ?? qp.activeItems[0];
            if (chosen?.index !== undefined) { result = { ...request.items[chosen.index] }; }
            qp.hide();
        });
        qp.onDidTriggerItemButton((e) => {
            const index = e.item.index;
            if (index !== undefined) {
                const row = request.items[index];
                const button = row.buttons?.[(e.item.buttons ?? []).indexOf(e.button)];
                result = { ...row, ...(button ? { button: button.id } : {}) };
            }
            qp.hide();
        });
        qp.onDidHide(() => { qp.dispose(); resolve(result); });
        qp.show();
    });
}

/** A check's answer as VS Code's input box shows it. */
function validationOf(check: PageTextCheck): string | vscode.InputBoxValidationMessage | undefined {
    if (check === undefined || typeof check === 'string') { return check; }
    const severity = check.severity === 'info' ? vscode.InputBoxValidationSeverity.Info
        : check.severity === 'warning' ? vscode.InputBoxValidationSeverity.Warning : vscode.InputBoxValidationSeverity.Error;
    return { message: check.message, severity };
}

/** Whether a check refuses the value (a plain string or severity `error`). */
export function checkRefuses(check: PageTextCheck): boolean {
    return typeof check === 'string' ? check.length > 0 : check?.severity === 'error';
}

/** An input box: the check on every change, a refused value kept open, the buttons replacing the text. */
export function vscodeInput(request: PageTextRequest): Promise<string | undefined> {
    const box = vscode.window.createInputBox();
    box.title = request.title;
    if (request.prompt !== undefined) { box.prompt = request.prompt; }
    if (request.placeholder !== undefined) { box.placeholder = request.placeholder; }
    if (request.value !== undefined) { box.value = request.value; }
    if (request.ignoreFocusOut) { box.ignoreFocusOut = true; }
    const buttons = (request.buttons ?? []).map((b) => ({ id: b.id, button: { iconPath: new vscode.ThemeIcon(b.icon ?? 'circle-outline'), tooltip: b.tooltip } }));
    if (buttons.length) { box.buttons = buttons.map((b) => b.button); }
    const check = (): PageTextCheck => request.validate?.(box.value);
    const show = (): void => { box.validationMessage = validationOf(check()); };
    return new Promise((resolve) => {
        let done = false;
        const finish = (value: string | undefined): void => { if (done) { return; } done = true; resolve(value); box.dispose(); };
        box.onDidChangeValue(show);
        box.onDidTriggerButton((button) => {
            const b = buttons.find((x) => x.button === button);
            if (b && request.onButton) { box.value = request.onButton(b.id, box.value); show(); }
        });
        box.onDidAccept(() => {
            const c = check();
            if (checkRefuses(c)) { box.validationMessage = validationOf(c); return; }
            finish(box.value);
        });
        box.onDidHide(() => finish(undefined));
        show();
        box.show();
    });
}

/** A modal warning: the title as its message, the text as its detail; true when the confirming button was chosen. */
export async function vscodeConfirm(request: PageConfirmRequest): Promise<boolean> {
    const picked = await vscode.window.showWarningMessage(request.title, { modal: true, detail: request.text }, request.confirmLabel);
    return picked === request.confirmLabel;
}

/** A status bar note or a notification. */
export function vscodeNotify(level: PageNotifyLevel, text: string): void {
    switch (level) {
        case 'status': vscode.window.setStatusBarMessage(text, STATUS_NOTE_MS); return;
        case 'info': void vscode.window.showInformationMessage(text); return;
        case 'warning': void vscode.window.showWarningMessage(text); return;
        case 'error': void vscode.window.showErrorMessage(text); return;
    }
}

/** VS Code's pickers: what every picker flow asks through unless a page host is given. */
export const VSCODE_PICKER_PORT: PickerPort = { pick: vscodePick, input: vscodeInput, confirm: vscodeConfirm };

/** The page host of a webview (a `WebviewPanel` or a `WebviewView`, or anything with a `webview`). */
export function createWebviewPageHost(owner: { readonly webview: vscode.Webview }): PageHost {
    const origin: PageOrigin = { kind: 'vscode' };
    return {
        origin,
        post: (message) => owner.webview.postMessage(message),
        notify: vscodeNotify,
        ...VSCODE_PICKER_PORT,
    };
}
