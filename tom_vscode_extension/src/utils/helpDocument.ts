/**
 * The document @T: Show Extension Help opens: the users' overview. In a checkout
 * it is MARKETPLACE.md; a VSIX carries it as readme.md (vsce --readme-path), and
 * README.md, the repository's documentation, is not packed.
 */

import * as path from 'path';

const HELP_DOCUMENTS = ['MARKETPLACE.md', 'readme.md'];

/** The overview under the extension's folder, or undefined when neither file is there. */
export function helpDocumentPath(extensionPath: string, exists: (file: string) => boolean): string | undefined {
    return HELP_DOCUMENTS.map((name) => path.join(extensionPath, name)).find(exists);
}
