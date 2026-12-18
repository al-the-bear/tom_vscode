/**
 * The issue views' buttons (collab_execution 11_cex2): a page's message to the action it runs (services/issueActions.ts),
 * with the questions the button asks first — the candidate's category and root cause on Accept and New issue, the
 * reason on Reject, the fix on *resolved*, the duplicated issue on *duplicate*, the reporter's words on Not fixed.
 *
 * vscode-free: the questions go through {@link IssueButtonDeps}; issueViews-handler.ts gives VS Code's input boxes and
 * pickers. Every button answers a line for the view (`{ok, text}`).
 */

import {
    acceptReport, analyseIssue, analyseReport, forwardReport, moveIssue, newIssue, openInReleasePlanning, recordConfirmation, rejectReport, startEmergencyRelease,
    verifyIssue, ROOT_CAUSES, type CandidateProposal, type IssueActionPorts,
} from '../services/issueActions';

/** A page's button message. */
export interface IssueButtonMessage {
    type: string;
    repo?: string;
    number?: number;
    title?: string;
    url?: string;
    id?: string;
    to?: string;
    answer?: string;
}

export interface IssueButtonDeps {
    ports: IssueActionPorts;
    /** A line of text from the user; undefined when cancelled. */
    input(prompt: string, placeholder?: string): Promise<string | undefined>;
}

/** The button types a page posts. */
export const ISSUE_BUTTONS = ['accept', 'reject', 'forward', 'analyse', 'emergency', 'move', 'newIssue', 'planning', 'verify', 'confirmation'] as const;

export function isIssueButton(type: unknown): boolean {
    return (ISSUE_BUTTONS as readonly unknown[]).includes(type);
}

/** The candidate's proposal: its category, and for F its root cause (or none known yet). Undefined when cancelled. */
export async function askProposal(deps: IssueButtonDeps): Promise<CandidateProposal | undefined> {
    const ask = deps.ports.ask;
    if (!ask) { return {}; }
    const category = await ask.pick([
        { label: 'F — a defect', description: 'the implementation does not do what the specification says', value: 'F' },
        { label: 'D — a fix or minimal change', value: 'D' },
        { label: 'B — added behaviour', description: 'an internal change', value: 'B' },
    ], 'The candidate\'s proposed category (release planning confirms it)');
    if (!category) { return undefined; }
    if (category !== 'F') { return { category }; }
    const rootCause = await ask.pick([
        { label: 'Not known yet', description: 'the release\'s specification step settles it', value: '' },
        ...ROOT_CAUSES.map((r) => ({ label: `${r.id} — ${r.label}`, value: r.id })),
    ], 'The proposed root cause of the defect');
    if (rootCause === undefined) { return undefined; }
    return { category, ...(rootCause ? { rootCause } : {}) };
}

const said = (r: { ok: boolean; error?: string }, ok: string): { ok: boolean; text: string } => (r.ok ? { ok: true, text: ok } : { ok: false, text: r.error ?? 'refused' });

/** Run the button `msg` posted in the view of `quest`. */
export async function runIssueButton(deps: IssueButtonDeps, quest: string, msg: IssueButtonMessage): Promise<{ ok: boolean; text: string }> {
    const ports = deps.ports;
    const report = msg.repo && msg.number ? `${msg.repo}#${msg.number}` : '';
    const cancelled = { ok: false, text: 'Cancelled: nothing was changed.' };
    switch (msg.type) {
        case 'accept': {
            const proposal = await askProposal(deps);
            if (!proposal) { return cancelled; }
            const r = await acceptReport(ports, { quest, report, ...proposal });
            return said(r, r.ok ? `${report} accepted as ${r.issue}${r.candidate ? `; ${r.duplicate ? 'linked to the candidate' : 'candidate'} ${r.candidate}` : ''}${r.note ? ` (${r.note})` : ''}.` : '');
        }
        case 'reject': {
            const reason = await deps.input(`Why is ${report} rejected? (commented on the report, which is closed)`);
            if (!reason?.trim()) { return cancelled; }
            const r = await rejectReport(ports, { report, reason });
            return said(r, `${report} rejected and closed.`);
        }
        case 'forward': {
            const r = await forwardReport(ports, { quest, report });
            return said(r, r.ok ? (r.already ? `${report} was forwarded to quest ${r.to} already.` : `${report} forwarded to quest ${r.to}: it leaves this list and shows in ${r.to}'s INCOMING ISSUES.`) : '');
        }
        case 'analyse': {
            if (msg.id) {
                // ACCEPTED ISSUES' Analyse: the process on the issue item itself.
                const r = await analyseIssue(ports, { quest, issue: msg.id });
                return said(r, r.ok ? `${r.process} queued into the ${quest} planning run on the issue ${msg.id} (item ${r.item}).` : '');
            }
            const r = await analyseReport(ports, { quest, report, ...(msg.title ? { title: msg.title } : {}), ...(msg.url ? { url: msg.url } : {}) });
            return said(r, r.ok ? `${r.process} queued into the ${quest} planning run on ${r.todo} (item ${r.item}).` : '');
        }
        case 'emergency': {
            const proposal = msg.id ? {} : await askProposal(deps);
            if (!proposal) { return cancelled; }
            const r = await startEmergencyRelease(ports, { quest, by: 'user', ...(msg.id ? { issue: msg.id } : { report }), ...proposal });
            return said(r, r.ok ? `The emergency release ${r.release} started for ${r.issue}, its candidate ${r.candidate} in the change set.` : '');
        }
        case 'move': {
            const id = msg.id ?? '';
            const to = msg.to ?? '';
            let fix: string | undefined;
            let of: string | undefined;
            if (to === 'resolved') { fix = await deps.input(`The fix of ${id} (quoted in the closing comment)`); if (!fix?.trim()) { return cancelled; } }
            if (to === 'duplicate') { of = await deps.input(`The issue ${id} duplicates (its id)`); if (!of?.trim()) { return cancelled; } }
            const r = await moveIssue(ports, { quest, issue: id, to, ...(fix ? { fix } : {}), ...(of ? { of } : {}) });
            return said(r, r.ok
                ? `${id} moved to ${to}${r.regressionCandidate ? `; regression candidate ${r.regressionCandidate}` : ''}${r.regressionCandidateError ? `; the regression candidate was not filed: ${r.regressionCandidateError}` : ''}.`
                : '');
        }
        case 'newIssue': {
            const title = await deps.input('The new issue\'s title');
            if (!title?.trim()) { return cancelled; }
            const text = await deps.input('What happens (its description; empty to leave it out)');
            if (text === undefined) { return cancelled; }
            const proposal = await askProposal(deps);
            if (!proposal) { return cancelled; }
            const r = await newIssue(ports, { quest, title, ...(text.trim() ? { text } : {}), ...proposal });
            return said(r, r.ok ? `Issue ${r.issue} created${r.candidate ? `; candidate ${r.candidate}` : ''}${r.note ? ` (${r.note})` : ''}.` : '');
        }
        case 'planning': {
            const r = await openInReleasePlanning(ports, { quest, issue: msg.id ?? '' });
            return said(r, r.ok ? `RELEASE PLANNING opened on ${r.product}.` : '');
        }
        case 'verify': {
            const r = await verifyIssue(ports, { quest, issue: msg.id ?? '' });
            return said(r, r.ok ? r.result : '');
        }
        case 'confirmation': {
            const answer = msg.answer === 'notFixed' ? 'notFixed' : 'confirmed';
            let quote: string | undefined;
            if (answer === 'notFixed') { quote = await deps.input(`What does the reporter say about ${msg.id}? (quoted on the reopened issue)`); if (!quote?.trim()) { return cancelled; } }
            const r = await recordConfirmation(ports, { quest, issue: msg.id ?? '', answer, ...(quote ? { quote } : {}) });
            return said(r, r.ok ? (answer === 'confirmed' ? `${r.issue} closed: confirmed by the reporter.` : `${r.issue} reopened${r.candidate ? `; new candidate ${r.candidate}` : ''}.`) : '');
        }
    }
    return { ok: false, text: `Unknown button "${msg.type}".` };
}
