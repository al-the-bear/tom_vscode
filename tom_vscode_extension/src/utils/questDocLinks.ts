/**
 * What a link in a rendered quest document does (@WS › Documentation, @CHAT › Logs: the rendered tabs and the
 * Documents pane): the link resolved the way the MD Browser resolves it (src/utils/linkResolver.ts), relative to the
 * file it is in, then reduced to the one thing these viewers do with it. Pure apart from the existence checks of the
 * resolver, so the decisions are testable without vscode.
 */

import { resolveLink } from './linkResolver.js';

export type QuestDocLinkOpening =
    /** An http(s), mailto, tel or file URL: handed to the system. */
    | { kind: 'external'; url: string }
    /** A Markdown file: shown in the MD Browser. */
    | { kind: 'markdown'; filePath: string }
    /** Any other file: opened in an editor, at `line` (1-based) when the link names one (`#L12`). */
    | { kind: 'editor'; filePath: string; line?: number }
    /** `#anchor`: the viewer scrolls to the heading itself. */
    | { kind: 'anchor'; anchor: string }
    /** Nothing to open: the reason, for the user. */
    | { kind: 'none'; reason: string };

/** What opening `href`, written in the file `currentFilePath`, does. */
export function questDocLinkOpening(href: string, currentFilePath: string | undefined, workspaceRoot?: string): QuestDocLinkOpening {
    const link = resolveLink(href, { currentFilePath, workspaceRoot });
    switch (link.action) {
        case 'open-external':
            return { kind: 'external', url: link.identifier ?? href };
        case 'scroll-to-anchor':
            return { kind: 'anchor', anchor: link.anchor ?? '' };
        case 'navigate-md':
        case 'navigate-md-anchor':
            return link.filePath ? { kind: 'markdown', filePath: link.filePath } : { kind: 'none', reason: `No file for ${href}` };
        case 'open-in-editor':
        case 'open-in-editor-line':
            return link.filePath
                ? { kind: 'editor', filePath: link.filePath, ...(link.lineNumber ? { line: link.lineNumber } : {}) }
                : { kind: 'none', reason: `No file for ${href}` };
        case 'error':
            return { kind: 'none', reason: link.error ?? `The link ${href} cannot be opened.` };
        default:
            return { kind: 'none', reason: `The link ${href} opens in the MD Browser only.` };
    }
}
