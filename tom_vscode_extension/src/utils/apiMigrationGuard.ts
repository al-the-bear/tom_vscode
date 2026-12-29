/**
 * The activation guard of the API-migration copy of the extension (branch `vscode_api_migration`, idea
 * agentkit_and_om, decision DP-part-branches-2).
 *
 * The copy carries its own `name` (`tom-ai-extension-api-migration`) and registers the same commands, views and
 * tools as the real extension (`tom-ai-extension`). It runs only in an Extension Development Host where the real
 * extension is not loaded; anywhere else it shows {@link API_MIGRATION_BLOCKED_MESSAGE} and activates nothing.
 * The merge into `main` removes this module, its call in `extension.ts` and the two renamed `package.json` lines.
 *
 * Pure on purpose: `extension.ts` reads the inputs from the VS Code API, the tests call it directly.
 */

/** The real extension's id (`<publisher>.<name>`); the copy differs only in its name. */
export const REAL_EXTENSION_ID = 'peter-nicolai-alexis-kyaw.tom-ai-extension';

/** What the copy shows when it refuses to activate. */
export const API_MIGRATION_BLOCKED_MESSAGE = 'API migration copy — not for installation';

/** What the guard reads from the host. */
export interface ApiMigrationGuardInput {
    /** The copy runs in an Extension Development Host (`ExtensionMode.Development`). */
    readonly inDevelopmentHost: boolean;
    /**
     * The real extension is loaded in this host. Why loaded and not only `isActive`: both activate on
     * `onStartupFinished`, so when the copy activates the real one may not be active yet but will be a moment later,
     * and the two then register the same commands and views.
     */
    readonly realExtensionLoaded: boolean;
}

/** The guard's verdict: activate, or refuse with the reason. */
export type ApiMigrationGuardVerdict =
    | { readonly activate: true }
    | { readonly activate: false; readonly reason: 'notDevelopmentHost' | 'realExtensionLoaded' };

/** Whether the API-migration copy may activate. */
export function apiMigrationGuard(input: ApiMigrationGuardInput): ApiMigrationGuardVerdict {
    if (!input.inDevelopmentHost) { return { activate: false, reason: 'notDevelopmentHost' }; }
    if (input.realExtensionLoaded) { return { activate: false, reason: 'realExtensionLoaded' }; }
    return { activate: true };
}
