/**
 * Handler for @T: Show Extension Help: opens the users' overview
 * (utils/helpDocument.ts) in a Markdown preview.
 */

import * as vscode from 'vscode';
import * as fs from 'fs';
import { getExtensionPath } from './handler_shared';
import { helpDocumentPath } from '../utils/helpDocument';

export async function showHelpHandler(): Promise<void> {
    const extensionPath = getExtensionPath();
    const doc = extensionPath ? helpDocumentPath(extensionPath, (f) => fs.existsSync(f)) : undefined;
    if (!doc) {
        vscode.window.showErrorMessage('Tom AI: the extension overview (readme.md) was not found in the extension folder.');
        return;
    }
    await vscode.commands.executeCommand('markdown.showPreview', vscode.Uri.file(doc));
}
