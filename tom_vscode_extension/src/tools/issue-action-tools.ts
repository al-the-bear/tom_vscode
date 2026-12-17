/**
 * The issue tools (collab_execution 11_cex2): what the issue buttons do, for the agents of the issue-evaluation process
 * and the release run (services/issueActions.ts).
 *
 * - **tomAi_acceptIssue** — Accept as INCOMING ISSUES does it: the issue item through `issuekit :accept`, its candidate
 *   in the owning product's candidates group, recorded with `issuekit :link`. An agent names the product when the
 *   repository holds several (no picker is shown to it).
 * - **tomAi_issueClosingSteps** — the closing steps of a release, per change item from an issue, once its delivery
 *   record says the change item is delivered; the fix's confirmation is asked of the user (human-only).
 * - **tomAi_issueConfirmation** — the reporter's answer: confirmed, notFixed (with the reporter quoted), or silent once
 *   the confirmation todo's due date has passed.
 *
 * Starting an emergency release is the user's alone: no tool does it.
 */

import { SharedToolDefinition } from './shared-tool-registry';
import { WsPaths } from '../utils/workspacePaths';
import { acceptReport, closingSteps, recordConfirmation, type ConfirmationAnswer, type IssueActionPorts } from '../services/issueActions';

/** The quest a call names, else the window's. */
function questOf(quest: string | undefined): string {
    return quest || WsPaths.getWorkspaceQuestId() || '';
}

const live = (): IssueActionPorts => (require('./issueActionsLive') as typeof import('./issueActionsLive')).liveIssueActionPorts({ interactive: false }); // eslint-disable-line @typescript-eslint/no-require-imports

export interface AcceptIssueToolInput {
    quest?: string;
    report: string;
    product?: string;
    severity?: string;
    category?: string;
    rootCause?: string;
    duplicateOf?: string;
}

export async function acceptIssueImpl(ports: IssueActionPorts, input: AcceptIssueToolInput): Promise<string> {
    if (typeof input?.report !== 'string' || !input.report) { return JSON.stringify({ ok: false, error: '`report` is required (<owner>/<repo>#<n>)' }); }
    const quest = questOf(input.quest);
    if (!quest) { return JSON.stringify({ ok: false, code: 'noQuest', error: 'No quest: name `quest`.' }); }
    return JSON.stringify(await acceptReport(ports, {
        quest, report: input.report,
        ...(input.product ? { product: input.product } : {}),
        ...(input.severity ? { severity: input.severity } : {}),
        ...(input.category ? { category: input.category } : {}),
        ...(input.rootCause ? { rootCause: input.rootCause } : {}),
        ...(input.duplicateOf ? { duplicateOf: input.duplicateOf } : {}),
    }), null, 2);
}

export interface IssueClosingStepsToolInput {
    quest?: string;
    release: string;
}

export async function issueClosingStepsImpl(ports: IssueActionPorts, input: IssueClosingStepsToolInput): Promise<string> {
    if (typeof input?.release !== 'string' || !input.release) { return JSON.stringify({ ok: false, error: '`release` is required (<product>@<x.y.z>)' }); }
    return JSON.stringify(await closingSteps(ports, { quest: questOf(input.quest), release: input.release }), null, 2);
}

export interface IssueConfirmationToolInput {
    quest?: string;
    issue: string;
    answer: ConfirmationAnswer;
    quote?: string;
}

export async function issueConfirmationImpl(ports: IssueActionPorts, input: IssueConfirmationToolInput): Promise<string> {
    if (typeof input?.issue !== 'string' || !input.issue) { return JSON.stringify({ ok: false, error: '`issue` is required' }); }
    if (!['confirmed', 'notFixed', 'silent'].includes(String(input?.answer))) { return JSON.stringify({ ok: false, error: '`answer` is confirmed, notFixed or silent' }); }
    return JSON.stringify(await recordConfirmation(ports, { quest: questOf(input.quest), issue: input.issue, answer: input.answer, ...(input.quote ? { quote: input.quote } : {}) }), null, 2);
}

export const ACCEPT_ISSUE_TOOL: SharedToolDefinition<AcceptIssueToolInput> = {
    name: 'tomAi_acceptIssue',
    displayName: 'Accept Issue',
    description:
        'Accept a GitHub report as INCOMING ISSUES\' Accept does (the issue-evaluation process\'s Accept): `issuekit :accept` creates the issue ' +
        'item in the owning product\'s issue file and marks the report (label `tom-issue:<id>`, its body line, the comment *Accepted as …*); the ' +
        'candidate is filed in that product\'s candidates group (the issue\'s text, `category` F / D / B — default F —, for F a `rootCause` F1–F5, ' +
        'the source `issue:<report>`, the correlation ids) and recorded with `issuekit :link`. `duplicateOf` (`<quest>/<id>`, a candidate or change ' +
        'item with the same cause) is linked instead, and so is a candidate already filed for the same issue or report. `product`: needed when the ' +
        'repository holds projects of several products of the quest (`productNeeded` otherwise). Answers `{ok, issue, already, product, candidate, ' +
        'duplicate}`; refused: `invalidReport`, `invalidCategory`, `rootCauseWithoutF`, `invalidRootCause`, `unknownProduct`, `issuekit`, ' +
        '`issuekitMissing`.',
    tags: ['issues', 'tom-ai-chat'],
    readOnly: false,
    inputSchema: {
        type: 'object',
        required: ['report'],
        properties: {
            quest: { type: 'string', description: 'The quest that takes the report in. Default: this window\'s.' },
            report: { type: 'string', description: 'The report, `<owner>/<repo>#<n>`.' },
            product: { type: 'string', description: 'The owning product (a product id of the quest).' },
            severity: { type: 'string', enum: ['critical', 'high', 'normal', 'low'] },
            category: { type: 'string', enum: ['F', 'D', 'B'], description: 'The candidate\'s proposed category: F defect, D fix or minimal change, B added behaviour. Default F.' },
            rootCause: { type: 'string', enum: ['F1', 'F2', 'F3', 'F4', 'F5'], description: 'For F: the proposed root cause.' },
            duplicateOf: { type: 'string', description: 'A candidate or change item with the same cause, `<quest>/<id>`: linked, no second candidate.' },
        },
    },
    execute: async (input) => acceptIssueImpl(live(), input),
};

export const ISSUE_CLOSING_STEPS_TOOL: SharedToolDefinition<IssueClosingStepsToolInput> = {
    name: 'tomAi_issueClosingSteps',
    displayName: 'Issue Closing Steps',
    description:
        'The closing steps of a release (`release` `<product>@<x.y.z>`), run in its release run, per change item that came from an issue, once the ' +
        'release\'s delivery record says the change item is delivered: `issuekit :verify`; the user\'s confirmation of the fix (asked of the user, ' +
        'human-only); `issuekit :resolve`; an internal issue then `:close`; a report from outside gets the fix commented, the label ' +
        '`awaiting-confirmation` and the reporter\'s confirmation todo (due in 14 days; its answer with tomAi_issueConfirmation). An issue already ' +
        'resolved or ended is passed. Answers `{ok, release, steps: [{issue, changeItem, outcome, detail?, confirmationTodo?}]}`, `outcome` one of ' +
        'closed, awaitingConfirmation, verifyFailed, notConfirmed, notDelivered, failed; refused: `invalidRelease`, `noDeliveryRecord`.',
    tags: ['issues', 'release', 'tom-ai-chat'],
    readOnly: false,
    inputSchema: {
        type: 'object',
        required: ['release'],
        properties: {
            quest: { type: 'string', description: 'The quest whose issues the release takes. Default: this window\'s.' },
            release: { type: 'string', description: 'The release, `<product>@<x.y.z>`.' },
        },
    },
    execute: async (input) => issueClosingStepsImpl(live(), input),
};

export const ISSUE_CONFIRMATION_TOOL: SharedToolDefinition<IssueConfirmationToolInput> = {
    name: 'tomAi_issueConfirmation',
    displayName: 'Issue Confirmation',
    description:
        'Record the reporter\'s answer to the confirmation of a fixed issue (`issue`, resolved, with its report waiting under ' +
        '`awaiting-confirmation`): `confirmed` closes the issue and so its report (the mirror); `notFixed` (with `quote`, the reporter\'s words) ' +
        'reopens the issue, takes the label off and files a new candidate referencing the change item (root cause F2); `silent` closes the issue ' +
        'as fixed once the confirmation todo\'s due date has passed (`notDue` before). The confirmation todo is completed with the answer in its ' +
        'notes. Answers `{ok, issue, answer, candidate?}`; refused: `unknownIssue`, `noReport`, `noConfirmation`, `notDue`, `missingQuote`, `issuekit`.',
    tags: ['issues', 'tom-ai-chat'],
    readOnly: false,
    inputSchema: {
        type: 'object',
        required: ['issue', 'answer'],
        properties: {
            quest: { type: 'string', description: 'The issue\'s quest. Default: this window\'s.' },
            issue: { type: 'string', description: 'The issue id, e.g. `TC-alfkqd`.' },
            answer: { type: 'string', enum: ['confirmed', 'notFixed', 'silent'] },
            quote: { type: 'string', description: 'With notFixed: the reporter\'s words.' },
        },
    },
    execute: async (input) => issueConfirmationImpl(live(), input),
};
