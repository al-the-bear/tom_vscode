/**
 * Answering for the user (collab_execution 07_cex3, tomAi_answerForUser). Pure.
 *
 * - **Who may:** the supervisor of a group (a release's `release_master`, or the quest's `quest-master` outside a
 *   release) answers the questions, pickers and MD Browser asks of that group's collaborators.
 * - **Never:** tool approvals and plan proposals (`userOnly`); process decisions are no asks and never reach it.
 * - **An ask of a queued process** (raised by a process item or by an item its steps queued) waits for the user until
 *   the deputy setting hands it over (DP-402): refused here (`queuedProcess`).
 * - **The answer** is the response the ask's panel would give ({@link answerResponseFor}): a question's text, a
 *   picker's item (by label, else the text as the user's own entry), an MD Browser ask's button (by id or label).
 */

/** An open ask, as the rules read it (InteractionView with where it was raised). */
export interface SupervisedAsk {
    id: string;
    kind: string;
    run: string;
    quest: string;
    title: string;
    data: Record<string, unknown>;
    /** Raised inside a queued process (a process item, or an item its steps queued). */
    queuedProcess?: boolean;
    /** The window it is open in (another window's ask is answered through it). */
    windowId?: string;
    /** The deputy the deputy setting handed it to (07_cex4): that run answers it for the user, whatever its groups. */
    handedTo?: { quest: string; run: string; deputy: 'judge' | 'coordinator' | 'questKeeper' };
}

/** Ask kinds only the user answers. */
export const USER_ONLY_ASK_KINDS: readonly string[] = ['approval', 'plan'];

export type AnswerRefusal = { ok: false; code: 'userOnly' | 'queuedProcess' | 'notYourGroup' | 'noSuchChoice' | 'unknownKind'; error: string };

/** Whether a supervisor may answer `ask`; `collaborator`: the asking run is a collaborator of a group it supervises. */
export function answerForUserRefusal(ask: SupervisedAsk, collaborator: boolean): AnswerRefusal | undefined {
    if (USER_ONLY_ASK_KINDS.includes(ask.kind)) {
        return { ok: false, code: 'userOnly', error: `${ask.title}: a ${ask.kind === 'plan' ? 'plan proposal' : 'tool approval'} is answered by the user only.` };
    }
    if (ask.queuedProcess) {
        return { ok: false, code: 'queuedProcess', error: `${ask.title}: an ask of a queued process waits for the user until the deputy setting hands it over (DP-402); it has not.` };
    }
    if (!collaborator) {
        return { ok: false, code: 'notYourGroup', error: `${ask.title}: ${ask.quest}/${ask.run} is no collaborator of a group you supervise.` };
    }
    return undefined;
}

/** The response the ask's panel would give for `answer` (and `choice`, a picker item or MD Browser button). */
export function answerResponseFor(ask: Pick<SupervisedAsk, 'kind' | 'data' | 'title'>, answer: string, choice?: string): { ok: true; response: Record<string, unknown>; summary: string } | AnswerRefusal {
    if (ask.kind === 'question') {
        const text = [choice, answer].filter((x) => !!x && x.trim()).join(' — ');
        return { ok: true, response: { type: 'submit', text }, summary: text };
    }
    if (ask.kind === 'picker') {
        const items = Array.isArray(ask.data.items) ? ask.data.items as Array<{ label?: string }> : [];
        const wanted = (choice ?? answer).trim();
        const at = items.findIndex((i) => i.label === wanted);
        return at >= 0 ? { ok: true, response: { selected: [at] }, summary: items[at].label ?? wanted } : { ok: true, response: { other: wanted }, summary: wanted };
    }
    if (ask.kind === 'mdBrowser') {
        const buttons = Array.isArray(ask.data.buttons) ? ask.data.buttons as Array<{ id?: string; label?: string }> : [];
        const wanted = (choice ?? answer).trim();
        const button = buttons.find((b) => b.id === wanted || b.label === wanted);
        if (!button?.id) {
            return { ok: false, code: 'noSuchChoice', error: `${ask.title}: no button "${wanted}" (its buttons: ${buttons.map((b) => b.label ?? b.id).join(', ') || 'none'}).` };
        }
        return { ok: true, response: { type: 'mdButton', buttonId: button.id }, summary: button.label ?? button.id };
    }
    return { ok: false, code: 'unknownKind', error: `${ask.title}: a ${ask.kind} cannot be answered for the user.` };
}
