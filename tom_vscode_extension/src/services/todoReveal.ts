/**
 * Open a todo in the @TOM TODO side panel (pefix6): the command `tomAi.todo.reveal` and the `revealTodo` message
 * every webview with todo id links posts (media/shared/todoLinks.js).
 *
 * The side bar is revealed wherever the user placed it (`tomAi.tomTodo.focus`, the view's own focus command); once
 * its view is resolved the panel is asked to show the todo — its scope switched to the todo's quest when the quest is
 * outside it, the todo selected and opened by quest and id (the keyed selection of vscimpb177).
 *
 * vscode-free: the caller passes what it needs.
 */

/** The todo to open: its id and its quest ('' = the window's quest). */
export interface TodoRevealRequest {
    quest: string;
    id: string;
}

/** The @TOM TODO view, as the reveal needs it (QuestTodoEmbeddedViewProvider). */
export interface TodoRevealView {
    /** Whether the view is resolved (shown at least once). */
    readonly isViewAvailable: boolean;
    /** Show the todo: switch the scope to its quest when needed, select and open it. */
    revealTodo(quest: string, id: string): Promise<boolean>;
}

export interface TodoRevealDeps {
    /** `vscode.commands.executeCommand`. */
    executeCommand(command: string, ...args: unknown[]): PromiseLike<unknown>;
    /** The @TOM TODO view provider. */
    view(): TodoRevealView | undefined;
    /** The window's quest, for a request without one. */
    windowQuest(): string;
    /** Wait `ms` (a timer; tests pass a fast one). */
    wait(ms: number): Promise<void>;
}

/** The view command that reveals the @TOM TODO side bar wherever it is (package.json view `tomAi.tomTodo`). */
export const TOM_TODO_FOCUS_COMMAND = 'tomAi.tomTodo.focus';
/** The command that opens a todo in the @TOM TODO side panel. */
export const TODO_REVEAL_COMMAND = 'tomAi.todo.reveal';

/** How long the reveal waits for a view that was never shown to resolve: 40 × 50 ms. */
const RESOLVE_TRIES = 40;
const RESOLVE_STEP_MS = 50;

/**
 * The request in an argument: `{quest, id}` (also `{questId, todoId}`), or a string `<quest>/<id>` or `<id>`.
 * Undefined when it names no todo.
 */
export function parseTodoRevealArg(arg: unknown): TodoRevealRequest | undefined {
    if (typeof arg === 'string') {
        const text = arg.trim();
        if (!text) { return undefined; }
        const slash = text.indexOf('/');
        return slash > 0 ? { quest: text.slice(0, slash), id: text.slice(slash + 1) } : { quest: '', id: text };
    }
    if (!arg || typeof arg !== 'object') { return undefined; }
    const o = arg as Record<string, unknown>;
    const id = String(o.id ?? o.todoId ?? '').trim();
    if (!id) { return undefined; }
    const quest = String(o.quest ?? o.questId ?? '').trim();
    // An id written `<quest>/<id>` names its quest.
    if (!quest && id.indexOf('/') > 0) { return parseTodoRevealArg(id); }
    return { quest, id };
}

/**
 * Reveal the @TOM TODO side bar and open the todo there. Answers whether the panel was asked to show it (false:
 * no todo named, or the view never resolved).
 */
export async function revealTodo(arg: unknown, deps: TodoRevealDeps): Promise<boolean> {
    const request = parseTodoRevealArg(arg);
    if (!request) { return false; }
    const quest = request.quest || deps.windowQuest();
    await deps.executeCommand(TOM_TODO_FOCUS_COMMAND);
    let view = deps.view();
    for (let i = 0; i < RESOLVE_TRIES && !(view && view.isViewAvailable); i++) {
        await deps.wait(RESOLVE_STEP_MS);
        view = deps.view();
    }
    if (!view || !view.isViewAvailable) { return false; }
    return view.revealTodo(quest, request.id);
}
