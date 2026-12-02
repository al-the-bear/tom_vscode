/**
 * Shared Queue Entry Editor Component (§3.2e)
 *
 * The queue-entry component's CSS / JS live as real, lintable files under
 * `media/shared/`:
 *
 *   - `queueEntryStyles.css`
 *   - `queueEntryUtils.js`
 *   - `queueEntryRenderFunctions.js`
 *   - `queueEntryMessageHandlers.js`
 *
 * The Prompt Queue editor loads them directly as `<script src>` / `<link>`
 * tags pointing at `media/shared/` (via the loader's `{{sharedUri}}`
 * placeholder); USER NOTIFICATIONS loads the utilities and render functions for
 * the items' asks.
 *
 * These accessors remain for any consumer that needs the raw text (e.g. tests
 * or an inline host); they simply read the media files via
 * {@link readMediaText}.
 */

import { readMediaText } from '../utils/webviewLoader';

/** Shared queue-entry CSS (see {@link queueEntryStyles} media file). */
export function queueEntryStyles(): string {
  return readMediaText('shared', 'queueEntryStyles.css');
}

/** Shared JS utility functions (escapeHtml, statusSortRank, …). */
export function queueEntryUtils(): string {
  return readMediaText('shared', 'queueEntryUtils.js');
}

/** Shared JS render functions (renderEntry, renderFollowUps, renderPrePrompts). */
export function queueEntryRenderFunctions(): string {
  return readMediaText('shared', 'queueEntryRenderFunctions.js');
}

/** Shared JS message handlers (updateText, addPrePrompt, previewItem, …). */
export function queueEntryMessageHandlers(): string {
  return readMediaText('shared', 'queueEntryMessageHandlers.js');
}
