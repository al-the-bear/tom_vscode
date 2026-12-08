/**
 * What a todo says about how it is run (vscimpb174; tom_todo_model 6.1.0): the
 * Anthropic `profile` it is done with and the `chat_variables` set in its run
 * while it runs.
 *
 * - The profile: a queue walk (`<prefix>*`, a GROUP item, a TODO item) runs
 *   every stage of the todo's iteration with it — before the queue item's
 *   profile and the run's default (decision 1 (a)). A profile this window does
 *   not have, or one of another conversation family than the session the todo
 *   runs in (an Agent SDK session vs our own history), is an error naming the
 *   todo — when the item is queued and when the todo's turn comes (decisions 2
 *   and 3): no fallback.
 * - The chat variables: set in the todo's run when its iteration starts; with
 *   `restore` (the default) each goes back to its previous value — or is
 *   removed when it had none — when the iteration ends. The standard chat
 *   variable `todo` holds `<quest>/<id>` while it runs and is cleared after.
 *
 * vscode-free and pure.
 */

/** A todo's `chat_variables` as the todo file holds them. */
export interface TodoChatVariables {
    /** Custom chat variable name → value. */
    values: Record<string, string>;
    /** Put each variable back when the todo's iteration ends; unset: true. */
    restore?: boolean;
}

/** Why `name` cannot be a todo's chat variable name, or undefined. */
function nameError(name: string): string | undefined {
    if (!name || name.trim() !== name || /[.\n\r]/.test(name)) { return `"${name}" is no chat variable name (no dot, no line break, no space at either end)`; }
    return undefined;
}

/**
 * Why `raw` cannot be a todo's `chat_variables`, or undefined (also for
 * nothing: null / undefined / `{}` remove them). The shape is the schema's:
 * `{values: {name: value}, restore?: boolean}`, values one line.
 */
export function todoChatVariablesError(raw: unknown): string | undefined {
    if (raw === undefined || raw === null) { return undefined; }
    if (typeof raw !== 'object' || Array.isArray(raw)) { return 'chat_variables must be an object {values: {name: value}, restore?: boolean}.'; }
    const r = raw as Record<string, unknown>;
    const unknown = Object.keys(r).filter((k) => k !== 'values' && k !== 'restore');
    if (unknown.length) { return `chat_variables has an unknown key "${unknown[0]}" (values, restore).`; }
    if (r.restore !== undefined && typeof r.restore !== 'boolean') { return 'chat_variables.restore must be true or false.'; }
    if (r.values === undefined || r.values === null) { return undefined; }
    if (typeof r.values !== 'object' || Array.isArray(r.values)) { return 'chat_variables.values must map a variable name to its value.'; }
    for (const [name, value] of Object.entries(r.values as Record<string, unknown>)) {
        const bad = nameError(name);
        if (bad) { return `chat_variables: ${bad}.`; }
        if (!['string', 'number', 'boolean'].includes(typeof value)) { return `chat_variables: the value of "${name}" must be a string, a number or a boolean.`; }
        if (/[\n\r]/.test(String(value))) { return `chat_variables: the value of "${name}" must be one line.`; }
    }
    return undefined;
}

/** `raw` as stored: values as strings, `restore` only when false; undefined when it holds nothing. */
export function normalizeTodoChatVariables(raw: unknown): TodoChatVariables | undefined {
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) { return undefined; }
    const r = raw as { values?: unknown; restore?: unknown };
    const values: Record<string, string> = {};
    if (r.values && typeof r.values === 'object' && !Array.isArray(r.values)) {
        for (const [name, value] of Object.entries(r.values as Record<string, unknown>)) {
            if (value === undefined || value === null) { continue; }
            values[name] = String(value);
        }
    }
    const keep = r.restore === false;
    if (!Object.keys(values).length && !keep) { return undefined; }
    return { values, ...(keep ? { restore: false } : {}) };
}

/** Why a todo's `profile` value cannot be stored, or undefined (empty removes it). */
export function todoProfileShapeError(profile: unknown): string | undefined {
    if (profile === undefined || profile === null || profile === '') { return undefined; }
    if (typeof profile !== 'string' || profile.trim() !== profile || /[\n\r]/.test(profile)) {
        return `profile must be a profile id (no space at either end, no line break): ${JSON.stringify(profile)}.`;
    }
    return undefined;
}

/** The chat variable that names the todo running: `<quest>/<id>`. */
export const TODO_CHAT_VARIABLE = 'todo';

/** What starting a todo's iteration sets in its run, and what its end puts back. */
export interface TodoChatVariablesPlan {
    /** Set when the iteration starts: the todo's variables and `todo` = `<quest>/<id>`. */
    set: Record<string, string>;
    /** Written when it ends: the previous value, or '' (removed) where there was none. */
    restore: Record<string, string>;
}

/**
 * The plan for the todo `<quest>/<id>`'s chat variables: `current(name)` reads a
 * variable of the run now (undefined: not set). The `todo` variable is always
 * set and put back; the todo's own are put back unless `restore: false`. A
 * todo variable named `todo` does not override the standard one.
 */
export function todoChatVariablesPlan(
    quest: string,
    id: string,
    vars: TodoChatVariables | undefined,
    current: (name: string) => string | undefined,
    /** Variables the walk sets beside the todo's (a GROUP walk in a release: `release`, `releaseTodoId`); always put back. */
    walkVariables: Record<string, string> = {},
): TodoChatVariablesPlan {
    const set: Record<string, string> = {};
    const restore: Record<string, string> = {};
    for (const [name, value] of Object.entries(walkVariables)) {
        set[name] = value;
        restore[name] = current(name) ?? '';
    }
    for (const [name, value] of Object.entries(vars?.values ?? {})) {
        if (name === TODO_CHAT_VARIABLE) { continue; }
        set[name] = value;
        if (vars?.restore !== false) { restore[name] = current(name) ?? ''; }
    }
    set[TODO_CHAT_VARIABLE] = `${quest}/${id}`;
    restore[TODO_CHAT_VARIABLE] = '';
    return { set, restore };
}

/** A profile as the checks read it: whether it exists and where its conversation is kept. */
export interface TodoProfileInfo {
    /** `sdk`: an Agent SDK session; `history`: our own history files (direct API, an SDK profile with our history). */
    continuity: 'sdk' | 'history';
}

/** A todo of a walk with the profile it names. */
export interface TodoWithProfile {
    id: string;
    profile?: string;
}

/**
 * Why the todos a walk runs cannot run with their profiles (decisions 2 and 3): the first todo naming a profile
 * `lookup` does not know, else the first whose profile keeps its conversation elsewhere than the profile the item's
 * other prompts run with (`base`): one session holds one family — the Agent SDK's sessions, or our own history (the
 * direct API and other providers). The session's existing conversation is checked by the caller
 * (sessionTransportMismatch). Undefined when every todo can run; the message names the todo and the profile.
 */
export function todoProfilesRefusal(
    todos: readonly TodoWithProfile[],
    lookup: (profile: string) => TodoProfileInfo | undefined,
    session: { name?: string; base?: { id?: string; continuity: 'sdk' | 'history' } },
): string | undefined {
    const where = (k: 'sdk' | 'history'): string => (k === 'sdk' ? 'an Agent SDK session' : 'our own history (direct API, or an Agent SDK profile with our history)');
    for (const todo of todos) {
        if (!todo.profile) { continue; }
        const info = lookup(todo.profile);
        if (!info) {
            return `Todo ${todo.id} names the profile "${todo.profile}", which this window's configuration does not have. Set the todo's profile to an existing one (or remove it), then queue it again.`;
        }
        const base = session.base;
        if (base && base.continuity !== info.continuity) {
            return `Todo ${todo.id} names the profile "${todo.profile}", which keeps its conversation in ${where(info.continuity)}, but the item's other prompts${session.name ? ` in session "${session.name}"` : ''} run with profile "${base.id ?? '?'}", which keeps it in ${where(base.continuity)}: one session cannot mix the two. Give the todo a profile of the same family, or queue it on its own.`;
        }
    }
    return undefined;
}
