/**
 * The prerequisites.yaml editor (`tomAi.prerequisitesEditor`, vscimpb152b): a
 * custom text editor for `prerequisites.yaml`, with priority `option` (the
 * YAML text editor stays the default; *Reopen Editor With…* or the
 * PREREQUISITES view's **Edit** and **Create** open this one). Page:
 * `media/prerequisitesEditor/`.
 *
 * - The page shows the file's sections as cards — their secrets with the ways
 *   to provide each, and their tools — with every field of the format, add,
 *   remove and move up / down at every level, and the problems of the format
 *   check and of the schema at the card they concern (utils/prerequisitesEdit.ts).
 * - Each change is applied to the document's text through the `yaml` Document
 *   API (comments and key order kept), as a TextDocument edit — VS Code's undo
 *   and redo work on it — and the file is saved.
 * - A file that is not YAML, not a mapping or has no `sections` list opens
 *   read-only with its problems and a button to open the text editor.
 * - Opened from a node of the view, the page selects that entry.
 *
 * The format has no field for a secret's value, and neither has this editor.
 */

import * as path from 'path';
import * as vscode from 'vscode';

import { loadWebviewHtml } from '../utils/webviewLoader';
import { PREREQUISITES_FILE, PROVIDE_VIAS, SECRET_TYPES, VIA_OPTIONAL_FIELDS, VIA_REQUIRED_FIELDS } from '../utils/prerequisites';
import { applyPrerequisitesEdit, prerequisitesEditState, prerequisitesFieldHelp, type PrereqEdit } from '../utils/prerequisitesEdit';

export const PREREQUISITES_EDITOR_VIEW_TYPE = 'tomAi.prerequisitesEditor';

/** The entry to select when the editor of a file opens (by file path): the view's node id. */
const pendingSelection = new Map<string, string>();
/** The open editors' webviews, by file path (a node opened again selects in the open one). */
const openEditors = new Map<string, Set<vscode.Webview>>();

/** Open `file` in the prerequisites editor, selecting the view's node `nodeId` when given. */
export async function openPrerequisitesEditor(file: string, nodeId?: string): Promise<void> {
    const key = path.resolve(file);
    if (nodeId) { pendingSelection.set(key, nodeId); }
    await vscode.commands.executeCommand('vscode.openWith', vscode.Uri.file(file), PREREQUISITES_EDITOR_VIEW_TYPE);
    // Already open: VS Code only reveals it; it selects the entry now.
    if (nodeId) {
        for (const webview of openEditors.get(key) ?? []) { void webview.postMessage({ type: 'select', nodeId }); }
    }
}

/** The page's state for `document`. */
export function prerequisitesEditorState(document: vscode.TextDocument): Record<string, unknown> {
    const state = prerequisitesEditState(document.getText());
    return {
        type: 'state',
        file: document.uri.fsPath,
        name: path.basename(path.dirname(document.uri.fsPath)),
        ...state,
    };
}

/** Apply `edit` to `document` as one TextDocument edit and save it; answers an error message, or undefined. */
export async function applyPrerequisitesEditorEdit(document: vscode.TextDocument, edit: PrereqEdit): Promise<string | undefined> {
    const before = document.getText();
    let after: string;
    try {
        after = applyPrerequisitesEdit(before, edit);
    } catch (e) {
        return (e as Error).message;
    }
    if (after === before) { return undefined; }
    const we = new vscode.WorkspaceEdit();
    we.replace(document.uri, new vscode.Range(document.positionAt(0), document.positionAt(before.length)), after);
    if (!(await vscode.workspace.applyEdit(we))) { return 'VS Code did not take the change.'; }
    await document.save();
    return undefined;
}

class PrerequisitesEditorProvider implements vscode.CustomTextEditorProvider {
    constructor(private readonly context: vscode.ExtensionContext) {}

    resolveCustomTextEditor(document: vscode.TextDocument, panel: vscode.WebviewPanel): void {
        const extensionUri = this.context.extensionUri;
        const codicons = vscode.Uri.joinPath(extensionUri, 'node_modules', '@vscode', 'codicons', 'dist');
        panel.webview.options = { enableScripts: true, localResourceRoots: [vscode.Uri.joinPath(extensionUri, 'media'), codicons] };
        const key = path.resolve(document.uri.fsPath);
        const select = pendingSelection.get(key);
        pendingSelection.delete(key);
        panel.webview.html = loadWebviewHtml(panel.webview, 'prerequisitesEditor', {
            init: {
                codiconsUri: panel.webview.asWebviewUri(vscode.Uri.joinPath(codicons, 'codicon.css')).toString(),
                secretTypes: [...SECRET_TYPES],
                vias: [...PROVIDE_VIAS],
                viaRequired: VIA_REQUIRED_FIELDS,
                viaOptional: VIA_OPTIONAL_FIELDS,
                help: prerequisitesFieldHelp(),
                ...(select ? { select } : {}),
            },
        });
        const webviews = openEditors.get(key) ?? new Set<vscode.Webview>();
        webviews.add(panel.webview);
        openEditors.set(key, webviews);
        const send = (): void => { void panel.webview.postMessage(prerequisitesEditorState(document)); };
        const changed = vscode.workspace.onDidChangeTextDocument((e) => { if (e.document.uri.toString() === document.uri.toString()) { send(); } });
        panel.webview.onDidReceiveMessage(async (msg: { type?: string; edit?: PrereqEdit }) => {
            switch (msg.type) {
                case 'ready':
                    send();
                    return;
                case 'edit': {
                    if (!msg.edit) { return; }
                    const error = await applyPrerequisitesEditorEdit(document, msg.edit);
                    if (error) {
                        void vscode.window.showWarningMessage(`${PREREQUISITES_FILE}: the change was not made: ${error}`);
                        send();
                    }
                    return;
                }
                case 'openText':
                    await vscode.window.showTextDocument(document, { preview: false });
                    return;
            }
        });
        panel.onDidDispose(() => {
            changed.dispose();
            webviews.delete(panel.webview);
            if (!webviews.size) { openEditors.delete(key); }
        });
    }
}

/** Register the custom editor (package.json `customEditors`, priority `option`). */
export function registerPrerequisitesEditor(context: vscode.ExtensionContext): void {
    context.subscriptions.push(
        vscode.window.registerCustomEditorProvider(PREREQUISITES_EDITOR_VIEW_TYPE, new PrerequisitesEditorProvider(context), {
            webviewOptions: { retainContextWhenHidden: true },
        }),
    );
}
