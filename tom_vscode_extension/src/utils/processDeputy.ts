/**
 * Who decides for the user in a process (collab_execution 07_cex4, part autonomous-processes). Pure.
 *
 * - **The decisions:** a gate, the implicit decision after a repeatable step, sub-step or phase (repeat or go on), a
 *   decision step in `user` mode, the choice among suggested subprocesses — each `decidedBy: agent` by default — and a
 *   user-action step, which is the user's alone.
 * - **The verdict** ({@link processDeputy}): the user decides a decision marked `decidedBy: user`, a user-action
 *   step, a decision whose deputy failed or handed it back, and a gate loop at its cap; otherwise the deputy the
 *   definition names (`deputy`, default the judge) — at once, or after the user had `userFirst` minutes.
 * - **Where the question goes** ({@link deputyTarget}): the judge — a judge item, the step's child; `coordinator` —
 *   the release run's `release_master` for a release lane (an event item in that lane), else the quest's
 *   `quest-master` run (a message item, kind *deputy question*); `questKeeper` — the quest's `quest-keeper` run. A
 *   coordinator that cannot settle it hands it back to the user, never to another quest's run ({@link escalationOf}).
 * - **The question** ({@link deputyQuestionValues}): the placeholders of the Assist prompts `decisionJudge`,
 *   `subprocessJudge` and `askDeputy`; the tool that answers it ({@link DEPUTY_TOOLS}).
 * - **Patience** ({@link deputyPatienceOf}): a deputy that has not answered after `deputyPatienceMinutes` (default 30)
 *   gives the question back to the user.
 */

import { parseReleaseRunName } from './processRuns';
import { deciderOf, type ProcessDecidedBy, type ProcessDeputy } from './processDefinition';

export type DeputyDecisionKind = 'gate' | 'repeat' | 'decision' | 'subprocess' | 'user-step';

/** Who decides: the user, or a deputy. */
export type DeputyVerdict =
    | { who: 'user'; why: string }
    | { who: ProcessDeputy; userFirst: number };

/** What else decides the verdict. */
export interface DeputyCircumstances {
    /** The deputy of this decision failed, or ended its turn without deciding. */
    deputyFailed?: boolean;
    /** The deputy answered "ask the user". */
    handedBack?: boolean;
    /** A gate's failure loop reached its cap. */
    atCap?: boolean;
}

/** Who decides decision `kind` with the definition's keys `spec`. */
export function processDeputy(kind: DeputyDecisionKind, spec: ProcessDecidedBy | undefined, c: DeputyCircumstances = {}): DeputyVerdict {
    if (kind === 'user-step') { return { who: 'user', why: 'a user-action step is the user\'s' }; }
    if (deciderOf(spec) === 'user') { return { who: 'user', why: 'marked decidedBy: user' }; }
    if (c.atCap) { return { who: 'user', why: 'the loop reached its cap' }; }
    if (c.handedBack) { return { who: 'user', why: 'the deputy handed it back' }; }
    if (c.deputyFailed) { return { who: 'user', why: 'the deputy did not decide' }; }
    const userFirst = typeof spec?.userFirst === 'number' && spec.userFirst > 0 ? spec.userFirst : 0;
    return { who: spec?.deputy ?? 'judge', userFirst };
}

/** Where a deputy's question goes. */
export interface DeputyTarget {
    deputy: ProcessDeputy;
    quest: string;
    run: string;
    /** A judge item (the step's child in the asking lane), an event item in a release lane, a message item. */
    via: 'judge-item' | 'event-item' | 'message-item';
    /** The role the deputy answers as. */
    role: string;
}

/** The deputy's run and how the question reaches it, for a question raised in `run` of `quest`. */
export function deputyTarget(deputy: ProcessDeputy, from: { quest: string; run: string }): DeputyTarget {
    if (deputy === 'judge') { return { deputy, quest: from.quest, run: from.run, via: 'judge-item', role: 'quality_assurance' }; }
    if (deputy === 'questKeeper') { return { deputy, quest: from.quest, run: 'quest-keeper', via: 'message-item', role: 'quest_keeper' }; }
    // The coordinator: the release's release master for a release lane, else the quest's quest master.
    return parseReleaseRunName(from.run)
        ? { deputy, quest: from.quest, run: from.run, via: 'event-item', role: 'release_master' }
        : { deputy, quest: from.quest, run: 'quest-master', via: 'message-item', role: 'quest_master' };
}

/** Where a question goes when its deputy cannot settle it: always back to the user, never another quest's run. */
export function escalationOf(_target: DeputyTarget): 'user' {
    return 'user';
}

/** How a deputy's move is recorded (utils/processItem.ts ProcessMover). */
export function deputyMover(deputy: ProcessDeputy): 'judge' | 'coordinator' | 'questKeeper' {
    return deputy;
}

/** The deputy in words. */
export function deputyName(deputy: ProcessDeputy | 'user'): string {
    return deputy === 'judge' ? 'the judge' : deputy === 'coordinator' ? 'the coordinator' : deputy === 'questKeeper' ? 'the quest keeper' : 'you';
}

/** The tool a deputy answers each kind of question with. */
export const DEPUTY_TOOLS: Readonly<Record<DeputyDecisionKind | 'ask', string>> = {
    gate: 'tomAi_decideGate',
    repeat: 'tomAi_decideGate',
    decision: 'tomAi_decideGate',
    subprocess: 'tomAi_chooseSubprocess',
    // eslint-disable-next-line @typescript-eslint/naming-convention -- a kebab-case key
    'user-step': '',
    ask: 'tomAi_answerForUser',
};

/** The Assist prompt each kind of question runs. */
export function deputyAssistUse(kind: DeputyDecisionKind | 'ask'): 'decisionJudge' | 'subprocessJudge' | 'askDeputy' {
    return kind === 'subprocess' ? 'subprocessJudge' : kind === 'ask' ? 'askDeputy' : 'decisionJudge';
}

/** A suggested subprocess, as the question lists it. */
export interface DeputySuggestion {
    process: string;
    reason?: string;
    followUp?: string;
}

/** What a question says. */
export interface DeputyQuestion {
    kind: DeputyDecisionKind | 'ask';
    deputy: ProcessDeputy;
    /** The process item, its process and todo (a decision), or the asking item (an ask). */
    item: string;
    process?: string;
    todo?: string;
    /** Where the process is (`phase › step`). */
    position?: string;
    choices?: readonly string[];
    lastAnswer?: string;
    resultFile?: string;
    iteration?: number;
    cap?: number;
    suggestions?: readonly DeputySuggestion[];
    /** An ask: its id, kind, title and questions. */
    ask?: { id: string; kind: string; title: string; text: string };
}

const DECISION_WORDS: Record<DeputyDecisionKind | 'ask', string> = {
    gate: 'the gate', repeat: 'whether to repeat the level or go on', decision: 'the decision step', subprocess: 'which suggested subprocess to start, or none',
    // eslint-disable-next-line @typescript-eslint/naming-convention -- a kebab-case key
    'user-step': 'a user step', ask: 'the question of an agent',
};

/** The placeholders of the question's Assist prompt. */
export function deputyQuestionValues(q: DeputyQuestion): Record<string, string> {
    const tool = DEPUTY_TOOLS[q.kind];
    return {
        deputy: deputyName(q.deputy),
        what: DECISION_WORDS[q.kind],
        item: q.item,
        process: q.process ?? '',
        todo: q.todo ?? '',
        position: q.position ?? '',
        choices: (q.choices ?? []).map((c) => `- ${c}`).join('\n'),
        lastAnswer: q.lastAnswer?.trim() ? q.lastAnswer.trim() : '(none)',
        resultFile: q.resultFile ?? '',
        iteration: q.kind === 'repeat' && q.iteration ? `iteration ${q.iteration}${q.cap ? ` of at most ${q.cap}` : ''}` : '',
        suggestions: (q.suggestions ?? []).map((s) => `- ${s.process}${s.followUp ? ` (follow-up ${s.followUp})` : ''}: ${s.reason ?? ''}`).join('\n'),
        askId: q.ask?.id ?? '',
        askKind: q.ask?.kind ?? '',
        askTitle: q.ask?.title ?? '',
        askText: q.ask?.text ?? '',
        tool,
    };
}

/** The built-in text of a question when no Assist prompt resolves (tests, a missing template). */
export function deputyQuestionText(q: DeputyQuestion): string {
    const v = deputyQuestionValues(q);
    if (q.kind === 'ask') {
        return [
            `**${v.deputy} answers for the user** — the question ${v.askId} (${v.askKind}) of queue item ${v.item}: ${v.askTitle}`,
            '', v.askText, '',
            `Answer it with ${v.tool} {askId: "${v.askId}", answer, choice?} as the user would. If only the user can answer it, say so and do not call the tool: it goes back to the user.`,
        ].join('\n');
    }
    return [
        `**${v.deputy} decides for the user** — ${v.what} of the process ${v.process} on ${v.todo} (item ${v.item}) at ${v.position}${v.iteration ? `, ${v.iteration}` : ''}.`,
        '',
        ...(q.kind === 'subprocess' ? ['The suggestions:', v.suggestions || '(none)'] : ['The choices:', v.choices]),
        '',
        `The step's last answer: ${v.lastAnswer}`,
        ...(v.resultFile ? [`The result document: ${v.resultFile}`] : []),
        '',
        q.kind === 'subprocess'
            ? `Decide with ${v.tool} {process: "<one of them, or none>", followUp?, reason}.`
            : `Decide with ${v.tool} {choice: "<one of the choices, exactly>", reason}.`,
        'If only the user can decide it, say so and do not call the tool: it goes back to the user.',
    ].join('\n');
}

/** A deputy's patience: `deputyPatienceMinutes` from the configuration, a number > 0, else 30. */
export const DEFAULT_DEPUTY_PATIENCE_MINUTES = 30;
export function deputyPatienceOf(value: unknown): number {
    return typeof value === 'number' && Number.isFinite(value) && value > 0 ? value : DEFAULT_DEPUTY_PATIENCE_MINUTES;
}

/** Whether a question sent at `sinceMs` has outlasted the deputy's patience. */
export function patienceOver(sinceMs: number, nowMs: number, patienceMinutes: number): boolean {
    return nowMs - sinceMs >= patienceMinutes * 60_000;
}

/** Whether the user's first chance (`userFirst` minutes from `openedMs`) is over. */
export function userFirstOver(untilMs: number, nowMs: number): boolean {
    return nowMs >= untilMs;
}
