/**
 * The target picker flow of the ANTHROPIC/LLM chat subpanel: where Send, Send
 * reusable prompt, the three queue buttons with the panel's target and the
 * control item of the panel's run go. Each of them asks first, in VS Code's
 * quick pick:
 *
 *   1. the last choice (one click: everything as last time) or a run;
 *   2. the role: the run's default role or one of the roles;
 *   3. the session in that run: the run's default session, another, or a new one
 *      (`pickAgentSdkSession`).
 *
 * The control item asks only step 1 (`run` flow). Escape at any step cancels:
 * nothing is sent or queued and the panel's target stays as it was.
 *
 * Pure: the option lists and labels; the handler runs the pickers
 * (chatPanel-handler.ts `_pickChatTarget`). Tested in
 * `__tests__/chatTargetFlow.test.ts`.
 */

/** Which steps a button asks: all three, or the run only (the control item). */
export type ChatTargetFlow = 'full' | 'run';

/** The messages that go through the flow before they run, and the flow each asks. */
export const CHAT_TARGET_FLOWS: Readonly<Record<string, ChatTargetFlow>> = {
    sendAnthropic: 'full',
    sendReusablePrompt: 'full',
    addToQueue: 'full',
    addControlItem: 'run',
};

/** The panel's current target, as the last choice shows it. */
export interface ChatTarget {
    /** The session it sends in, `<session>@<run>`. */
    session: string;
    run: string;
    /** The panel's role; `''`: the run's default role. */
    role: string;
    /** The run's default role, for the label; `''` when the run names none. */
    runDefaultRole?: string;
}

/** The marker of the last-choice entry of step 1. */
export const LAST_CHOICE = '\u0000last';

export interface ChatTargetRunOption {
    label: string;
    description?: string;
    /** {@link LAST_CHOICE} or the run. */
    value: string;
}

/** What the role part of a target reads: `role writer`, or `run default role (reviewer)`. */
export function chatTargetRoleText(role: string, runDefaultRole?: string): string {
    if (role) { return `role ${role}`; }
    return runDefaultRole ? `run default role (${runDefaultRole})` : 'run default role';
}

/** Step 1: the last choice first, then the runs (`options` as chatRunOptions gives them; the panel's run marked). */
export function chatTargetRunOptions(last: ChatTarget, options: ReadonlyArray<{ run: string; label: string }>, flow: ChatTargetFlow): ChatTargetRunOption[] {
    const lastText = flow === 'run' ? `run ${last.run}` : `${last.session} · ${chatTargetRoleText(last.role, last.runDefaultRole)}`;
    return [
        { label: '$(history) Last choice', description: lastText, value: LAST_CHOICE },
        ...options.map((o) => ({ label: `${o.run === last.run ? '$(check) ' : ''}${o.label}`, value: o.run })),
    ];
}

export interface ChatTargetRoleOption {
    label: string;
    description?: string;
    /** The role; `''` for the run's default role. */
    value: string;
}

/** Step 2: the run's default role first, then the roles (the current one marked). */
export function chatTargetRoleOptions(roles: readonly string[], current: string, runDefaultRole?: string): ChatTargetRoleOption[] {
    return [
        { label: `${current ? '' : '$(check) '}Run default role`, description: runDefaultRole || 'the step’s role, else the run’s default, else the chat variable', value: '' },
        ...roles.map((r) => ({ label: `${r === current ? '$(check) ' : ''}${r}`, value: r })),
    ];
}

/** The title of a step: `Send — 2. the role in run collab`. */
export function chatTargetStepTitle(action: string, step: 1 | 2 | 3, run?: string): string {
    const what = step === 1 ? 'the last choice or a run' : step === 2 ? `the role in run ${run}` : `the session in run ${run}`;
    return `${action} — ${step}. ${what}`;
}

/** What a message going through the flow is called in the pickers' titles. */
export function chatTargetActionName(message: { type?: unknown; next?: unknown; top?: unknown }): string {
    switch (message.type) {
        case 'sendAnthropic': return 'Send';
        case 'sendReusablePrompt': return 'Send reusable prompt';
        case 'addControlItem': return 'Add control item';
        case 'addToQueue': return message.next === true ? 'Queue next' : message.top === true ? 'Queue on top' : 'Save to Queue';
        default: return 'Send';
    }
}
