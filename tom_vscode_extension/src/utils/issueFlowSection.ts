/**
 * The Status Page's *Issue flow* section (collab_execution 11_cex1): every quest's incoming repositories, the
 * repositories two quests claim (refused), the unowned ones (repositories of repos.yaml with open reports that no quest
 * takes in; found on request, they reach GitHub) and the global test repository with the edit of `buildkit_master.yaml`.
 * It names no coordination quest and holds no process setting. Pure HTML; the data: services/issueFlowStatus.ts.
 */

import type { IntakeResult } from './issueIntake';

/** What the section shows. */
export interface IssueFlowSectionData {
    /** Still reading (the first read runs in the background). */
    reading?: boolean;
    /** Why the last read failed. */
    error?: string;
    intake?: IntakeResult;
    testRepository?: string;
    testsClone?: string;
    settingsFile?: string;
    /** The unowned repositories, once found; undefined while not looked for. */
    unowned?: string[];
    /** Repositories that could not be read while looking. */
    unreadable?: string[];
    /** When the data was read (ISO). */
    at?: string;
}

const esc = (s: string): string => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

export function issueFlowSectionHtml(d: IssueFlowSectionData | undefined): string {
    const body: string[] = [];
    if (!d || d.reading) {
        body.push('<div class="sp-row">Reading the quests\' incoming repositories…</div>');
    } else if (d.error) {
        body.push(`<div class="sp-row">The incoming repositories could not be read: ${esc(d.error)}</div>`);
    }
    const intake = d?.intake;
    if (intake) {
        const quests = Object.keys(intake.byQuest).sort();
        body.push(`<table class="sp-table"><tr><th>Quest</th><th>Incoming repositories</th></tr>${quests.map((q) =>
            `<tr><td>${esc(q)}</td><td>${intake.byQuest[q].length ? intake.byQuest[q].map(esc).join(', ') : '<span class="sp-muted">none</span>'}</td></tr>`).join('')}</table>`);
        if (intake.claimedTwice.length) {
            body.push(`<div class="sp-row sp-warn">Claimed by two quests — refused until one gives it up (<code>issue_intake.exclude</code> in its quest.yaml): ${intake.claimedTwice.map((c) => `${esc(c.repo)} (${c.quests.map(esc).join(', ')})`).join('; ')}</div>`);
        }
    }
    if (d?.unowned) {
        body.push(`<div class="sp-row">${d.unowned.length ? `Unowned — open reports, no quest takes them in: ${d.unowned.map(esc).join(', ')}` : 'No unowned repository holds open reports.'}${d.unreadable?.length ? ` <span class="sp-muted">(not readable: ${d.unreadable.map(esc).join(', ')})</span>` : ''}</div>`);
    } else if (intake) {
        body.push('<div class="sp-row sp-muted">Unowned repositories: not looked for yet (it reads every repository\'s open reports on GitHub).</div>');
    }
    body.push(`<div class="sp-row">Global test repository: ${d?.testRepository ? `<code>${esc(d.testRepository)}</code>` : '<span class="sp-muted">none set</span>'}${d?.testsClone ? `, its clone <code>${esc(d.testsClone)}</code>` : ''} <span class="sp-muted">(<code>issuekit:</code> in buildkit_master.yaml)</span></div>`);
    return `<div class="sp-section" data-section="issueFlow">
        <div class="sp-section-header"><span class="sp-section-title">🐞 Issue flow</span></div>
        ${body.join('\n        ')}
        <div class="sp-controls">
            <button class="sp-btn" data-status-action="readIssueFlow" title="Read the quests' incoming repositories again">Read again</button>
            <button class="sp-btn" data-status-action="findUnownedRepos" title="Read the open reports of the repositories no quest takes in (GitHub)">Find unowned repositories</button>
            <button class="sp-btn" data-status-action="editIssuekitSettings" title="Open buildkit_master.yaml at its issuekit: section (the global test repository)"${d?.settingsFile ? '' : ' disabled'}>Edit test repository…</button>
        </div>${d?.at ? `\n        <div class="sp-muted">Read ${esc(d.at.replace('T', ' ').slice(0, 16))}.</div>` : ''}
    </div>`;
}
