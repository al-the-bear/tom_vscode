/**
 * The narrow seam between the asking code and VS Code's pickers: what a QuickPick
 * or an input box is given and answers. The tools (tools/user-interaction-tools.ts)
 * implement it live; services that ask (the Agent SDK question interceptor, the
 * free-text picker) take it as a dependency without importing tools/.
 */

export interface PickerItem {
    label: string;
    description?: string;
    detail?: string;
    /** Caller-provided machine-readable value; defaults to `label` when omitted. */
    value: string;
    /**
     * Keep the entry on screen whatever the user types. The QuickPick filters
     * its list by the typed text, so an ordinary entry vanishes the moment the
     * user types an answer that matches no option — which is exactly when the
     * free-text entry is needed.
     */
    alwaysShow?: boolean;
}

export interface QuickPickOpts {
    placeHolder?: string;
    title?: string;
    canPickMany?: boolean;
    matchOnDescription?: boolean;
    ignoreFocusOut?: boolean;
    /**
     * Take the picker off the screen and resolve with
     * {@link QUICK_PICK_TIMED_OUT} after this many milliseconds. Omitted means
     * wait for the user indefinitely.
     */
    timeoutMs?: number;
}

/**
 * Returned by {@link UserPrompter.showQuickPick} when `opts.timeoutMs` elapsed
 * before the user chose. A symbol rather than another `undefined` so it cannot
 * be silently mistaken for a dismissal at any call site.
 */
export const QUICK_PICK_TIMED_OUT = Symbol('quickPickTimedOut');

/** Everything {@link UserPrompter.showQuickPick} may resolve with. */
export type QuickPickResult = PickerItem | PickerItem[] | undefined | typeof QUICK_PICK_TIMED_OUT;

export interface InputBoxOpts {
    prompt?: string;
    placeHolder?: string;
    value?: string;
    password?: boolean;
    title?: string;
    ignoreFocusOut?: boolean;
}

export interface UserPrompter {
    /**
     * Returns the picked item, an array of items when `canPickMany: true`,
     * `undefined` when cancelled, or {@link QUICK_PICK_TIMED_OUT} when
     * `opts.timeoutMs` elapsed first.  When `canPickMany` is true but the
     * user picks nothing (presses OK on an empty selection), an empty
     * array is returned — NOT `undefined`.
     */
    showQuickPick(items: PickerItem[], opts: QuickPickOpts): Promise<QuickPickResult>;
    /**
     * Free-text input box. Returns the entered string (possibly empty when the
     * user submits a blank field) or `undefined` when cancelled. Used by the
     * Agent-SDK question interceptor's "Other…" free-text affordance — the
     * deleted single-question `askUser` tool no longer relies on it.
     */
    showInputBox(opts: InputBoxOpts): Promise<string | undefined>;
}
