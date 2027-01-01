/**
 * The page host: the one interface a handler talks to when it serves a page, inside VS Code or on the remote (the idea
 * remote_control, part-bridge, The page host). A handler posts to its page, tells the user something, asks a
 * confirmation, a pick or a text through it, and reads where the page is shown (`origin`), instead of reaching for its
 * webview and `vscode.window`.
 *
 * - **Inside VS Code** the webview page host (handlers/webviewPageHost.ts) maps the calls onto `webview.postMessage`,
 *   VS Code's notifications and status bar, modal warnings, QuickPicks and input boxes: exactly what the handlers do
 *   today.
 * - **On the remote** the remote page host maps them onto frames of the live channel: a toast, a dialog, a list in the
 *   page. A confirmation, pick or text that gets no answer (five minutes, or its page closed) answers "cancelled".
 *
 * The {@link PickerPort} is the part the picker flows take (the queue target, the process picker, Add todo, the todo
 * panel's queue flow): VS Code's pickers by default, a page host's when the flow runs for a remote page.
 *
 * Types only: no `vscode`, no code.
 */

/** Where the page is shown: VS Code, or a paired remote device (a handler may refuse what only works at the desk). */
export type PageOrigin = { kind: 'vscode' } | { kind: 'remote'; deviceId: string; deviceName: string };

/** How a message is shown: a status bar note (`status`), or a notification of that level. */
export type PageNotifyLevel = 'status' | 'info' | 'warning' | 'error';

/** A button on a pick item or a text input (an icon in VS Code, a small button on the remote). */
export interface PageButton {
    id: string;
    tooltip: string;
    /** A codicon name (`save`, `calendar`), used in VS Code. */
    icon?: string;
}

/** One row of a pick. */
export interface PagePickItem<T> {
    label: string;
    description?: string;
    detail?: string;
    /** What choosing the row answers (a separator has none). */
    value?: T;
    /** A heading between rows, not choosable. */
    separator?: boolean;
    /** Preselected. */
    active?: boolean;
    /** Buttons on the row: choosing one answers the row with its id in {@link PagePickResult.button}. */
    buttons?: PageButton[];
}

/** A pick: a title, an optional placeholder, the rows. */
export interface PagePickRequest<T> {
    title: string;
    placeholder?: string;
    items: PagePickItem<T>[];
    /** Filter on the descriptions too. */
    matchOnDescription?: boolean;
}

/** The row chosen, with the id of the row's button when a button chose it. */
export type PagePickResult<T> = PagePickItem<T> & { button?: string };

/** What a text input's check answers: nothing (fine), a refusal, or a note shown beside a valid value. */
export type PageTextCheck = string | { message: string; severity: 'info' | 'warning' | 'error' } | undefined;

/** A text input (the Add todo id field, a new session's name, a group prefix). */
export interface PageTextRequest {
    title: string;
    prompt?: string;
    placeholder?: string;
    /** The text it starts with. */
    value?: string;
    /** Checked on every change; a refusal (a string or severity `error`) keeps the input open. */
    validate?(value: string): PageTextCheck;
    /** Buttons beside the field; a click replaces the text with what {@link onButton} answers. */
    buttons?: PageButton[];
    onButton?(id: string, value: string): string;
    /** Keep the input open when the focus leaves it (VS Code). */
    ignoreFocusOut?: boolean;
    /**
     * Several lines: a remote page shows a text area (Enter a new line, OK sends); VS Code's input box has one line,
     * so at the desk the text is one line — unless the page asks it itself ({@link PageHost.askText}).
     */
    multiline?: boolean;
}

/** A confirmation: what the handler asks today as a modal warning. */
export interface PageConfirmRequest {
    title: string;
    text: string;
    /** The label of the confirming button; the other one cancels. */
    confirmLabel: string;
}

/** The pickers a flow asks through: VS Code's, or a page host's. */
export interface PickerPort {
    /** Pick one row; undefined when cancelled. */
    pick<T>(request: PagePickRequest<T>): Promise<PagePickResult<T> | undefined>;
    /** Ask a text; undefined when cancelled. */
    input(request: PageTextRequest): Promise<string | undefined>;
    /** Ask a confirmation; false when cancelled. */
    confirm(request: PageConfirmRequest): Promise<boolean>;
}

/** The page host a handler serves its page through. */
export interface PageHost extends PickerPort {
    readonly origin: PageOrigin;
    /** A message to the page; answers whether it was delivered (VS Code's `postMessage`). */
    post(message: unknown): Thenable<boolean> | Promise<boolean> | boolean | void;
    /** What the handler shows today as a status bar message or a VS Code notification. */
    notify(level: PageNotifyLevel, text: string): void;
    /**
     * A multi-line text asked in the page itself, in a text area (qmtextarea1, handlers/pageTextAsk.ts): set by a desk
     * page that can show one (the Q&A editor). Undefined when cancelled.
     */
    askText?(request: PageTextRequest): Promise<string | undefined>;
}
