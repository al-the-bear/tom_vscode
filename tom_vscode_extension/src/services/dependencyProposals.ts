/**
 * The proposals of a dependency update (`tomspecs :spec-dep-update`, answered by `tomAi_syncDependencies`) put to the
 * user: changes only a person may accept, each turned into one question that stands on its own.
 *
 * - **The proposals** — `interfaceChanged` (the provider edited the interface it was filed with), `negotiationOutcome`
 *   (a negotiation ended with an interface that differs from ours), `bodyRefresh` (our interface section changed since
 *   it was filed: the provider is to get it), `memberAdded` (the provider added a todo to a filed group),
 *   `todoDeleted` (a filed todo is gone: refile it, or mark the entry refused). A proposal on text (`concerns: text`)
 *   is asked with a document; a proposal on a todo (`concerns: todo`) as a question with its options.
 * - **The question explains itself** (root guideline `asking_questions.md`; depq1): the short version first (the
 *   dependency change, the interface section by heading and id chain, the decision asked, the recommendation), then
 *   — for a proposal on text — both versions rendered as Markdown, a table of the differences, why it changed (the
 *   revision entries and answered questions since the extract's commit, or that none were found), the provider's
 *   state (its todo's status and flow, its release, whether its work is completed), each answer with what it does,
 *   what it does not do and the recommended one with its reason, and the raw fragments only in a collapsed appendix.
 *   What is known about a proposal beyond the plan comes from {@link ProposalPorts.context} ({@link ProposalContext},
 *   built live by services/dependencyProposalContext.ts); without it the question says what it lacks.
 * - **When it is asked.** While the release's process runs: attended (night mode off, services/nightMode.ts) the ask
 *   waits for the answer; in night mode it waits `releaseMaster.dependencyAskNightMinutes` (default 45; 0 writes the
 *   question at once). The answer is applied — the interface written into our integration specification as a marked
 *   change, the entry updated, the todo refiled or the entry marked refused — and the update runs again once anything
 *   was applied.
 * - **The written question.** When the ask times out, is closed without an answer, the release's process does not
 *   run, or applying the answer fails, the proposal becomes a written question: on text an open question block at the
 *   interface section of the integration specification, on a todo an entry in that todo's `decisions` (status
 *   `decision-needed`). The outcome says where it was written.
 * - **One question per kind and entry.** Proposals on todos of one kind and entry (the members the provider added to
 *   a group, which the update could not attribute to an entry of their own) are one question listing every member,
 *   answered for all of them at once or member by member ({@link membersQuestion}, {@link ProposalPorts.askMembers}).
 * - **Asked once.** A proposal answered (or written) before in this window, or twice in one plan, is not asked again
 *   ({@link ProposalPorts.answered}); its outcome is `answered` with the earlier answer.
 *
 * vscode-free: the asking, the writes and the update go through {@link ProposalPorts}. Tested in
 * `__tests__/dependencyProposals.test.ts`.
 */

/** The proposal kinds of `:spec-dep-update`. */
export const PROPOSAL_KINDS = ['interfaceChanged', 'negotiationOutcome', 'bodyRefresh', 'memberAdded', 'todoDeleted'] as const;
export type ProposalKind = typeof PROPOSAL_KINDS[number];

/** Nightly asks wait this long before the question is written, unless the configuration says otherwise. */
export const DEFAULT_NIGHT_ASK_MINUTES = 45;

/** The configured night wait (`releaseMaster.dependencyAskNightMinutes`): a number from 0, else the default. */
export function nightAskMinutesOf(configured: unknown): number {
    return typeof configured === 'number' && Number.isFinite(configured) && configured >= 0 ? configured : DEFAULT_NIGHT_ASK_MINUTES;
}

/** A proposal as `:spec-dep-update` answers it. */
export interface DependencyProposal {
    kind: ProposalKind;
    /** `DEP-<n>`. */
    entry: string;
    /** The todo it concerns, `<quest>/<id>` (the added member, the deleted todo, the filed todo whose body drifted). */
    todo?: string | null;
    /** memberAdded: the generated group comprising the todo, `<quest>/<id>` (the entry is the one listing it). */
    group?: string | null;
    concerns: 'text' | 'todo';
    side?: string | null;
    /** Our version: the interface extract filed (text), the deleted todo (todo). */
    ours?: string | null;
    /** The provider's version: its interface extract (text), the added member (todo). */
    theirs?: string | null;
    options: string[];
    detail?: string | null;
}

/** A proposal read from the plan's JSON; undefined when it is none this module knows. */
export function parseProposal(raw: unknown): DependencyProposal | undefined {
    if (!raw || typeof raw !== 'object') { return undefined; }
    const r = raw as Record<string, unknown>;
    const kind = r.kind as ProposalKind;
    if (!PROPOSAL_KINDS.includes(kind) || typeof r.entry !== 'string') { return undefined; }
    const s = (v: unknown): string | null => (typeof v === 'string' ? v : null);
    return {
        kind, entry: r.entry, todo: s(r.todo), ...(s(r.group) ? { group: s(r.group) } : {}), concerns: r.concerns === 'todo' ? 'todo' : 'text', side: s(r.side),
        ours: s(r.ours), theirs: s(r.theirs), options: Array.isArray(r.options) ? r.options.map(String) : [], detail: s(r.detail),
    };
}

/** What the question says about the entry, read from the `PRM`. */
export interface ProposalEntryFacts {
    title?: string;
    provider?: string;
    /** The document path of the interface in our integration specification. */
    interface?: string;
    features: string[];
    changeItems: string[];
}

/** One option of a question, with what choosing it does. */
export interface ProposalOption {
    /** The proposal's option (`adopt`, `keep`, `send`, `newEntry`, `addToEntry`, `ignore`, `refile`, `markRefused`). */
    id: string;
    label: string;
    effect: string;
    /** What choosing it does not do. */
    not?: string;
}

/** One version of the interface, as the question shows it. */
export interface ProposalVersion {
    /** What this version is, e.g. `The provider's copy (filed)`. */
    label: string;
    /** The section rendered as Markdown; null when the fragment could not be read (`error` says why). */
    markdown: string | null;
    error?: string;
}

/** One changed field or passage between the two versions. */
export interface ProposalDifference {
    /** The field or passage: its section, relative to the interface section, and the form field. */
    field: string;
    old: string;
    new: string;
}

/** Why the interface changed: what the document's history says between the extract's commit and now. */
export interface ProposalReasons {
    /** The extract's commit, short. */
    since?: string;
    /** Revision entries added since, naming the section: id, version, date, summary. */
    revisions: Array<{ id: string; version?: string; date?: string; summary: string }>;
    /** Questions answered in the section since: id, topic and the answer's first line. */
    questions: Array<{ id: string; topic?: string; answer?: string }>;
    /** The commits that changed the document since, newest first. */
    commits: Array<{ sha: string; subject: string }>;
    /** Why nothing could be read (no commit in the fragment, no history). */
    note?: string;
}

/** The provider's side: the todo of the dependency change. */
export interface ProposalProviderState {
    /** `<quest>/<id>`. */
    todo: string;
    title?: string;
    /** The todo's status; absent when the todo was not found. */
    status?: string;
    /** Its state-only processes, `<process>: <status>` (the provider's tracking flow, a negotiation). */
    flows: string[];
    /** The provider's release the todo belongs to, when it names one. */
    release?: string;
    completed: boolean;
    /** Why the todo could not be read. */
    missing?: string;
}

/**
 * What the question says beyond the plan (see the module comment): the interface section, the two versions, their
 * differences, why it changed, the provider's state.
 */
export interface ProposalContext {
    section?: { heading?: string; idChain?: string };
    /** The version before the change and the one after (the proposal's kind decides which side is which). */
    before?: ProposalVersion;
    after?: ProposalVersion;
    /** The changed fields and passages; undefined when the versions could not be compared (`differencesError`). */
    differences?: ProposalDifference[];
    differencesError?: string;
    reasons?: ProposalReasons;
    provider?: ProposalProviderState;
}

/**
 * Which side of a proposal on text is the version before the change and which the one after, with their labels:
 * a `bodyRefresh` changed our section (the provider's filed copy is the older one), an `interfaceChanged` or
 * `negotiationOutcome` the provider's (our section, as filed, is the older one).
 */
export function proposalSides(kind: ProposalKind): { before: 'ours' | 'theirs'; after: 'ours' | 'theirs'; beforeLabel: string; afterLabel: string } {
    switch (kind) {
        case 'bodyRefresh': return { before: 'theirs', after: 'ours', beforeLabel: 'The provider\'s copy (as filed)', afterLabel: 'Our section now' };
        case 'negotiationOutcome': return { before: 'ours', after: 'theirs', beforeLabel: 'Our section', afterLabel: 'The agreed interface (the negotiation\'s outcome)' };
        default: return { before: 'ours', after: 'theirs', beforeLabel: 'Our section (as filed)', afterLabel: 'The provider\'s version' };
    }
}

/** A proposal as a question. */
export interface ProposalQuestion {
    /** A stable id for the written question: `DEPQ-<n>-<kind>` (the entry's number). */
    id: string;
    title: string;
    /** The question in Markdown, standing on its own. */
    text: string;
    options: ProposalOption[];
    /** The side-by-side document of a question on text (Markdown). */
    document?: string;
    /** The option recommended. */
    recommended?: string;
    /** Why it is recommended. */
    recommendedWhy?: string;
}

/** The options that change nothing: the answer is recorded and nothing is written. */
const NO_CHANGE = new Set(['keep', 'ignore']);

const OPTION_TEXT: Readonly<Record<string, { label: string; effect: string; not: string }>> = {
    adopt: {
        label: 'Adopt their version', effect: 'their interface is written into our integration specification at the interface section, as a marked change for the release\'s change items',
        not: 'it does not change the provider\'s todo or its work, and the marked change still goes through the review of our document',
    },
    keep: { label: 'Keep ours', effect: 'nothing is written; the difference stays and the next update reports it again', not: 'it does not tell the provider anything and does not change its todo' },
    send: {
        label: 'Send ours to the provider', effect: 'the filed todo\'s body is replaced with our current interface section, so the provider works from it',
        not: 'it does not reopen the provider\'s todo, change its status or tell the provider: a completed todo stays completed, so what is new in our section is not built unless someone reopens the todo',
    },
    newEntry: { label: 'A new dependency change', effect: 'a new entry `DEP-<n>` is written into the PRM for the added todo, with the provider and interface of this entry', not: 'it does not change the added todo or this entry' },
    addToEntry: { label: 'Add it to this entry', effect: 'the added todo is recorded as one of the todos filed for this entry', not: 'it does not change the todo; the entry\'s state is worked out again by the next update' },
    ignore: { label: 'Ignore it', effect: 'nothing is written; the next update reports the added todo again', not: 'it does not remove or change the added todo' },
    refile: { label: 'File it again', effect: 'the deleted todo is taken off the entry, and the update run after the answer files the entry again', not: 'it does not restore the deleted todo: a new todo is filed' },
    markRefused: { label: 'Mark the entry refused', effect: 'the entry\'s state is set to `refused`: the release goes on without the change and its gate reports it', not: 'it does not delete the entry\'s todos or tell the provider' },
};

/** The decision asked, per kind, in one sentence. */
const DECISION_TEXT: Readonly<Record<ProposalKind, string>> = {
    bodyRefresh: 'Decide whether the provider gets our current section, or keeps working from the copy it was filed with.',
    interfaceChanged: 'Decide whether our integration specification takes the provider\'s version, or keeps ours.',
    negotiationOutcome: 'Decide whether our integration specification takes the agreed interface, or keeps ours.',
    memberAdded: 'Decide whether the added todo belongs to this dependency change, to a new one, or to none.',
    todoDeleted: 'Decide whether the dependency change is filed again, or the release goes on without it.',
};

/** Why the recommended option is recommended, given what is known. */
function recommendedWhy(kind: ProposalKind, context: ProposalContext | undefined): string {
    const done = context?.provider?.completed === true;
    switch (kind) {
        case 'bodyRefresh':
            return done
                ? 'the provider should build what our section says now; its todo is completed, so after sending, check whether the differences above are already built, and reopen the todo if they are not, since sending does not reopen it'
                : 'the provider should work from what our section says now, and its todo is still open, so it builds the new version';
        case 'interfaceChanged':
            return 'the provider\'s version is what it builds: taking it keeps our specification true to what will be delivered; keep ours only when their change is not acceptable, and tell the provider';
        case 'negotiationOutcome':
            return 'the negotiation agreed on this interface, so our specification should say the same';
        case 'memberAdded':
            return 'the provider added the todo to the group filed for this dependency change, so it most likely serves it';
        case 'todoDeleted':
            return 'the release still needs the change unless it is decided to go on without it';
    }
}

/** A value for a table cell: one line, `|` escaped, at most 160 characters. */
function cell(text: string): string {
    const one = text.replace(/\s*\r?\n\s*/g, ' ').trim().replace(/\|/g, '\\|');
    return one === '' ? '—' : one.length > 160 ? `${one.slice(0, 159)}…` : one;
}

/** The short version: one paragraph naming the change, the section, the decision and the recommendation. */
function shortVersion(release: string, p: DependencyProposal, facts: ProposalEntryFacts, context: ProposalContext | undefined, options: readonly ProposalOption[], recommended: string | undefined, why: string | undefined): string {
    const section = context?.section;
    const where = p.concerns === 'text'
        ? ` The interface section is ${section?.heading ? `*${section.heading}*` : 'the section'}${section?.idChain ? ` (\`${section.idChain}\`)` : ''} at \`${facts.interface ?? '(not named)'}\`.`
        : '';
    const rec = recommended ? ` Recommended: **${options.find((o) => o.id === recommended)?.label ?? recommended}**${why ? ` — ${why}` : ''}.` : '';
    return `**In short.** ${release} ${p.entry}${facts.title ? ` (${facts.title})` : ''}, provider ${facts.provider ?? '(not named)'}: ${KIND_TEXT[p.kind](p)}${where} ${DECISION_TEXT[p.kind]}${rec}`;
}

/** The provider's state as Markdown lines. */
function providerLines(state: ProposalProviderState | undefined): string[] {
    if (!state) { return ['The provider\'s todo is not known for this proposal.']; }
    if (state.missing) { return [`The provider's todo \`${state.todo}\` could not be read: ${state.missing}.`]; }
    return [
        `- **Todo:** \`${state.todo}\`${state.title ? ` — ${state.title}` : ''}`,
        `- **Status:** ${state.status ?? '(unknown)'}`,
        `- **Flow:** ${state.flows.length ? state.flows.join(', ') : 'none'}`,
        `- **The provider's release:** ${state.release ?? 'none named'}`,
        state.completed
            ? '- **Its work is completed:** what the todo was filed with is built; a change of the interface since then is not, unless it was already met — check the differences against what was delivered.'
            : '- **Its work is not completed:** the provider still works on it.',
    ];
}

/** Why it changed, as Markdown lines. */
function reasonLines(r: ProposalReasons | undefined): string[] {
    if (!r) { return ['Not read: no history was available for this proposal.']; }
    const out: string[] = [];
    if (r.note) { out.push(r.note); }
    const since = r.since ? ` since the extract's commit \`${r.since}\`` : '';
    if (r.revisions.length) {
        out.push(`Revision entries${since} naming this section:`, '', ...r.revisions.map((e) => `- **${e.id}**${e.version ? ` ${e.version}` : ''}${e.date ? ` (${e.date})` : ''}: ${cell(e.summary)}`), '');
    }
    if (r.questions.length) {
        out.push(`Questions answered in this section${since}:`, '', ...r.questions.map((q) => `- **${q.id}**${q.topic ? ` — ${q.topic}` : ''}${q.answer ? `: ${cell(q.answer)}` : ''}`), '');
    }
    if (r.commits.length) {
        out.push(`Commits of the document${since}:`, '', ...r.commits.map((c) => `- \`${c.sha}\` ${cell(c.subject)}`), '');
    }
    if (!r.revisions.length && !r.questions.length && !r.commits.length && !r.note) {
        out.push(`No revision entry, answered question or commit was found for this section${since}: the reason is not recorded in the document's history.`);
    } else if (!r.revisions.length && !r.questions.length) {
        out.push('No revision entry names this section and no question was answered in it: the commits above are all the history says.');
    }
    return out;
}

/** The differences as a table, or what stands in for it. */
function differenceLines(context: ProposalContext | undefined, sides: ReturnType<typeof proposalSides>): string[] {
    if (!context || (context.differences === undefined && !context.differencesError)) { return ['The two versions were not compared.']; }
    if (context.differencesError) { return [`The two versions could not be compared: ${context.differencesError}.`]; }
    const rows = context.differences ?? [];
    if (!rows.length) { return ['The versions differ in review marks only: with every mark taken as accepted, they are the same.']; }
    return [`| Field or passage | ${sides.beforeLabel} | ${sides.afterLabel} |`, '| --- | --- | --- |', ...rows.map((d) => `| ${cell(d.field)} | ${cell(d.old)} | ${cell(d.new)} |`)];
}

/** A rendered version, or why it is missing. */
function versionLines(v: ProposalVersion | undefined): string[] {
    if (!v) { return ['(not rendered)']; }
    if (v.markdown === null) { return [`(not readable: ${v.error ?? 'the fragment did not read'})`]; }
    return v.markdown.trim() ? v.markdown.trimEnd().split('\n') : ['(empty)'];
}

const KIND_TEXT: Readonly<Record<ProposalKind, (p: DependencyProposal) => string>> = {
    interfaceChanged: () => 'The provider changed the interface this dependency change was filed with. Their version differs from the interface section of our integration specification.',
    negotiationOutcome: () => 'The negotiation with the provider ended with an agreed interface that differs from the interface section of our integration specification.',
    bodyRefresh: () => 'Our interface section changed since the dependency change was filed: the provider still works from the old version.',
    memberAdded: (p) => `The provider added the todo \`${p.theirs ?? p.todo ?? '?'}\` to the group filed for this dependency change.`,
    todoDeleted: (p) => `The todo \`${p.ours ?? p.todo ?? '?'}\` filed for this dependency change was deleted, so nobody works on the change any more.`,
};

const RECOMMENDED: Readonly<Record<ProposalKind, string>> = {
    interfaceChanged: 'adopt', negotiationOutcome: 'adopt', bodyRefresh: 'send', memberAdded: 'addToEntry', todoDeleted: 'refile',
};

/** Each answer: what it does, what it does not, the recommended one with its reason. */
function optionLines(options: readonly ProposalOption[], recommended: string | undefined, why: string | undefined): string[] {
    return options.map((o) => `- **${o.label}**${o.id === recommended ? ` (recommended${why ? `: ${why}` : ''})` : ''}: ${o.effect}.${o.not ? ` ${o.not.charAt(0).toUpperCase()}${o.not.slice(1)}.` : ''}`);
}

/**
 * The document of a question on text (see the module comment): the short version, both versions rendered, the
 * differences, why it changed, the provider's state, each answer explained, the raw fragments in a collapsed appendix.
 */
export function interfaceDocument(release: string, p: DependencyProposal, facts: ProposalEntryFacts, options: readonly ProposalOption[], context?: ProposalContext, recommended?: string, why?: string): string {
    const sides = proposalSides(p.kind);
    const raw = (label: string, text: string | null | undefined): string[] => [`**${label}:**`, '', '```yaml', ...(text?.trim() ? text.trimEnd().split('\n') : ['(none)']), '```', ''];
    return [
        `# ${release} ${p.entry}: ${facts.title ?? 'a dependency change'}`,
        '',
        shortVersion(release, p, facts, context, options, recommended, why),
        '',
        `- **Needed by:** ${[...facts.features, ...facts.changeItems].join(', ') || '(not named)'}`,
        ...(p.detail ? [`- **The check says:** ${p.detail}`] : []),
        '',
        `## ${sides.beforeLabel}`,
        '',
        ...versionLines(context?.before),
        '',
        `## ${sides.afterLabel}`,
        '',
        ...versionLines(context?.after),
        '',
        '## The differences',
        '',
        ...differenceLines(context, sides),
        '',
        '## Why it changed',
        '',
        ...reasonLines(context?.reasons),
        '',
        '## The provider\'s state',
        '',
        ...providerLines(context?.provider),
        '',
        '## What each answer does',
        '',
        ...optionLines(options, recommended, why),
        '',
        '<details>',
        '<summary>The raw fragments (the interface extracts as filed and as now)</summary>',
        '',
        ...raw(sides.beforeLabel, p[sides.before]),
        ...raw(sides.afterLabel, p[sides.after]),
        '</details>',
        '',
    ].join('\n');
}

/** The question for proposal `p` of `release` (see the module comment); `context` what is known beyond the plan. */
export function proposalQuestion(release: string, p: DependencyProposal, facts: ProposalEntryFacts, context?: ProposalContext): ProposalQuestion {
    const options: ProposalOption[] = (p.options.length ? p.options : ['keep']).map((id) => ({
        id, label: OPTION_TEXT[id]?.label ?? id, effect: OPTION_TEXT[id]?.effect ?? `the update applies \`${id}\``, ...(OPTION_TEXT[id]?.not ? { not: OPTION_TEXT[id].not } : {}),
    }));
    const recommended = options.some((o) => o.id === RECOMMENDED[p.kind]) ? RECOMMENDED[p.kind] : undefined;
    const why = recommended ? recommendedWhy(p.kind, context) : undefined;
    const subject = `${release} ${p.entry}${facts.title ? ` (${facts.title})` : ''}`;
    const differences = context?.differences;
    const text = [
        shortVersion(release, p, facts, context, options, recommended, why),
        '',
        `The dependency change: provider ${facts.provider ?? '(not named)'}, interface section \`${facts.interface ?? '(not named)'}\`, needed by ${[...facts.features, ...facts.changeItems].join(', ') || '(not named)'}.`,
        ...(p.detail ? ['', `The check says: ${p.detail}`] : []),
        ...(p.concerns === 'text' && differences?.length
            ? ['', `What changed (${differences.length} field${differences.length === 1 ? '' : 's'}):`, ...differences.slice(0, 8).map((d) => `- ${cell(d.field)}: ${cell(d.old)} → ${cell(d.new)}`), ...(differences.length > 8 ? [`- … and ${differences.length - 8} more`] : [])]
            : []),
        ...(context?.provider ? ['', 'The provider\'s state:', ...providerLines(context.provider)] : []),
        '',
        'The options:',
        ...optionLines(options, recommended, why),
    ].join('\n');
    const number = /^DEP-(\d+)$/.exec(p.entry)?.[1] ?? p.entry;
    return {
        id: `DEPQ-${number}-${p.kind}`,
        title: `${subject}: ${p.kind}`,
        text,
        options,
        ...(recommended ? { recommended } : {}),
        ...(why ? { recommendedWhy: why } : {}),
        ...(p.concerns === 'text' ? { document: interfaceDocument(release, p, facts, options, context, recommended, why) } : {}),
    };
}

/** A question on several todos of one kind and entry: answered for all of them, or member by member. */
export interface MembersQuestion {
    /** `DEPQ-<n>-<kind>-members`. */
    id: string;
    title: string;
    /** The question in Markdown, standing on its own, listing every member. */
    text: string;
    options: ProposalOption[];
    /** The members in order: the todo, with its title when known. */
    members: Array<{ todo: string; title?: string }>;
    recommended?: string;
}

/** The question for the proposals `ps` of one kind and entry of `release` (see the module comment). */
export function membersQuestion(release: string, ps: readonly DependencyProposal[], facts: ProposalEntryFacts, titles: Readonly<Record<string, string>> = {}): MembersQuestion {
    const first = ps[0];
    const single = proposalQuestion(release, first, facts);
    const members = ps.map((p) => {
        const todo = p.todo ?? p.theirs ?? p.ours ?? '?';
        return { todo, ...(titles[todo] ? { title: titles[todo] } : {}) };
    });
    const subject = `${release} ${first.entry}${facts.title ? ` (${facts.title})` : ''}`;
    const group = first.group ? ` \`${first.group}\`` : '';
    const what = first.kind === 'memberAdded'
        ? `The provider added ${ps.length} todos to the group${group} filed for this dependency change. No dependency change lists them, and the update cannot tell which entry each one serves: none of them names an entry in its \`source\`, was filed by the work of an entry's todo, or links to the todos of exactly one entry.`
        : `${ps.length} todos of this dependency change need the same decision (${first.kind}).`;
    const text = [
        `**${subject}: ${ps.length} todos of the dependency change.** ${what}`,
        '',
        `The dependency change: provider ${facts.provider ?? '(not named)'}, interface section \`${facts.interface ?? '(not named)'}\`, needed by ${[...facts.features, ...facts.changeItems].join(', ') || '(not named)'}.`,
        '',
        'The todos:',
        ...members.map((m, i) => `${i + 1}. \`${m.todo}\`${m.title ? ` — ${m.title}` : ''}`),
        '',
        'The options, for all of them at once or for each todo on its own (a choice for a todo wins over the one for all):',
        ...optionLines(single.options, single.recommended, single.recommendedWhy),
    ].join('\n');
    const number = /^DEP-(\d+)$/.exec(first.entry)?.[1] ?? first.entry;
    return {
        id: `DEPQ-${number}-${first.kind}-members`,
        title: `${subject}: ${first.kind} (${ps.length} todos)`,
        text,
        options: single.options,
        members,
        ...(single.recommended ? { recommended: single.recommended } : {}),
    };
}

/**
 * The choices of a members ask reply: `dep-all-<option>` answers every member, `dep-m<n>-<option>` the n-th (1-based)
 * and wins over the one for all. Answers the option per member todo; a member without one is left out.
 */
export function memberOptionsOfAskReply(reply: string, members: readonly string[], options: readonly string[]): Record<string, string> {
    let all: string | undefined;
    const each = new Map<number, string>();
    for (const m of reply.matchAll(/\(id dep-(all|m(\d+))-([A-Za-z]+)[,)]/g)) {
        if (!options.includes(m[3])) { continue; }
        if (m[1] === 'all') { all = m[3]; } else { each.set(Number(m[2]), m[3]); }
    }
    const out: Record<string, string> = {};
    members.forEach((todo, i) => {
        const option = each.get(i + 1) ?? all;
        if (option) { out[todo] = option; }
    });
    return out;
}

/** The key a proposal is remembered by once answered: release, kind, entry and todo. */
export function proposalKey(release: string, p: DependencyProposal): string {
    return `${release}|${p.kind}|${p.entry}|${p.todo ?? p.theirs ?? p.ours ?? ''}`;
}

/** The option an ask reply names (`… (id dep-adopt, …` / `…(id dep-adopt)`), by its id prefixed `dep-`. */
export function optionOfAskReply(reply: string, options: readonly string[]): string | undefined {
    for (const m of reply.matchAll(/\(id dep-([A-Za-z]+)[,)]/g)) {
        if (options.includes(m[1])) { return m[1]; }
    }
    return undefined;
}

/** How an ask ended. */
export interface AskOutcome {
    option?: string;
    timedOut?: boolean;
    /** Closed or dismissed without an answer. */
    closed?: boolean;
}

export interface ProposalPorts {
    /** What the entry says (the PRM's dependency change). */
    facts(entry: string): ProposalEntryFacts;
    /** What is known of `p` beyond the plan (the versions rendered, their differences, why, the provider's state). */
    context?(p: DependencyProposal, facts: ProposalEntryFacts): ProposalContext | undefined;
    /** Whether the release's process runs (its release run is open). */
    processRuns(): boolean;
    nightMode(): boolean;
    /** `releaseMaster.dependencyAskNightMinutes`: how long a nightly ask waits; 0 writes the question at once. */
    nightAskMinutes(): number;
    /** Put `q` to the user (its document in the MD Browser for a question on text); `timeoutMinutes` undefined: no timeout. */
    ask(p: DependencyProposal, q: ProposalQuestion, timeoutMinutes: number | undefined): Promise<AskOutcome>;
    /**
     * Put a members question to the user: answers the option per member todo (`options`), or that it timed out or was
     * closed. Absent: each proposal is asked on its own.
     */
    askMembers?(ps: readonly DependencyProposal[], q: MembersQuestion, timeoutMinutes: number | undefined): Promise<{ options?: Record<string, string>; timedOut?: boolean; closed?: boolean }>;
    /** The titles of todos, for a members question (`<quest>/<id>` → title). */
    titles?(todos: readonly string[]): Record<string, string>;
    /** What a proposal was answered with before (its {@link proposalKey}); undefined when it was not. */
    answered?(key: string): string | undefined;
    /** Remember the answer of a proposal (the option, or `written`). */
    remember?(key: string, answer: string): void;
    /** Apply `option` (a change, never a `keep` / `ignore`); answers what was written. */
    apply(p: DependencyProposal, option: string): Promise<{ ok: boolean; detail?: string; error?: string }>;
    /** Write `q` as a written question (text: at the interface section; todo: into the todo's decisions); answers where. */
    writeQuestion(p: DependencyProposal, q: ProposalQuestion, why: string): Promise<{ ok: boolean; where?: string; error?: string }>;
    /** Run the update and its checks again (after something was applied). */
    rerun(): Promise<{ ok: boolean; findings?: number; proposals?: number; error?: string }>;
    log?(line: string): void;
}

export type ProposalResult = 'applied' | 'kept' | 'written' | 'failed' | 'answered';

export interface ProposalOutcome {
    kind: ProposalKind;
    entry: string;
    todo?: string | null;
    question: string;
    outcome: ProposalResult;
    /** The option chosen. */
    option?: string;
    /** How it was put: asked (and how long it waited), or written at once. */
    asked: boolean;
    timeoutMinutes?: number;
    /** Where a written question is. */
    where?: string;
    /** Why it was written. */
    why?: string;
    detail?: string;
    error?: string;
}

/** How long an ask waits: undefined (no timeout) while attended, the night setting in night mode; null: not asked. */
export function askTimeout(ports: Pick<ProposalPorts, 'processRuns' | 'nightMode' | 'nightAskMinutes'>): { ask: boolean; timeoutMinutes?: number; why?: string } {
    if (!ports.processRuns()) { return { ask: false, why: 'the release\'s process does not run: nobody is there to answer' }; }
    if (!ports.nightMode()) { return { ask: true }; }
    const minutes = ports.nightAskMinutes();
    return minutes > 0 ? { ask: true, timeoutMinutes: minutes } : { ask: false, why: 'night mode is on and nightly asks are off (releaseMaster.dependencyAskNightMinutes 0)' };
}

/** Write `q` and say so in the outcome. */
async function written(ports: ProposalPorts, p: DependencyProposal, q: ProposalQuestion, base: ProposalOutcome, why: string): Promise<ProposalOutcome> {
    const w = await ports.writeQuestion(p, q, why).catch((e: Error) => ({ ok: false, error: e.message, where: undefined }));
    return w.ok
        ? { ...base, outcome: 'written', why, ...(w.where ? { where: w.where } : {}) }
        : { ...base, outcome: 'failed', why, error: `the question could not be written: ${w.error ?? 'unknown error'}` };
}

/** The context of `p`, or none when the port has none or fails (the question then says what it lacks). */
function contextOf(ports: ProposalPorts, p: DependencyProposal, facts: ProposalEntryFacts): ProposalContext | undefined {
    try { return ports.context?.(p, facts); } catch (e) {
        ports.log?.(`[dependencies] ${p.entry} ${p.kind}: the question's context was not read: ${(e as Error).message}`);
        return undefined;
    }
}

/** One proposal: asked and applied, or written (see the module comment). */
export async function resolveProposal(release: string, p: DependencyProposal, ports: ProposalPorts): Promise<ProposalOutcome> {
    const facts = ports.facts(p.entry);
    const q = proposalQuestion(release, p, facts, contextOf(ports, p, facts));
    const how = askTimeout(ports);
    const base: ProposalOutcome = { kind: p.kind, entry: p.entry, todo: p.todo ?? null, question: q.id, outcome: 'failed', asked: how.ask, ...(how.timeoutMinutes !== undefined ? { timeoutMinutes: how.timeoutMinutes } : {}) };
    if (!how.ask) { return written(ports, p, q, base, how.why ?? 'not asked'); }
    let answer: AskOutcome;
    try { answer = await ports.ask(p, q, how.timeoutMinutes); } catch (e) {
        return written(ports, p, q, base, `the ask failed: ${(e as Error).message}`);
    }
    if (answer.timedOut) { return written(ports, p, q, base, `nobody answered within ${how.timeoutMinutes ?? '?'} minutes`); }
    if (!answer.option || !q.options.some((o) => o.id === answer.option)) {
        return written(ports, p, q, base, answer.closed ? 'the ask was closed without an answer' : 'the answer names none of the options');
    }
    return applyAnswer(ports, p, q, base, answer.option);
}

/** Apply the option answered for `p` (nothing for keep / ignore); a failing apply writes the question. */
async function applyAnswer(ports: ProposalPorts, p: DependencyProposal, q: ProposalQuestion, base: ProposalOutcome, option: string): Promise<ProposalOutcome> {
    if (NO_CHANGE.has(option)) { return { ...base, outcome: 'kept', option }; }
    const applied = await ports.apply(p, option).catch((e: Error) => ({ ok: false, error: e.message, detail: undefined }));
    if (applied.ok) { return { ...base, outcome: 'applied', option, ...(applied.detail ? { detail: applied.detail } : {}) }; }
    return written(ports, p, { ...q, text: `${q.text}\n\nThe answer "${option}" could not be applied: ${applied.error ?? 'unknown error'}.` }, { ...base, option }, `applying "${option}" failed: ${applied.error ?? 'unknown error'}`);
}

/** The proposals `ps` of one kind and entry, one question listing them; each answered member applied. */
export async function resolveMembers(release: string, ps: readonly DependencyProposal[], ports: ProposalPorts): Promise<ProposalOutcome[]> {
    const facts = ports.facts(ps[0].entry);
    const todos = ps.map((p) => p.todo ?? p.theirs ?? p.ours ?? '?');
    const mq = membersQuestion(release, ps, facts, ports.titles?.(todos) ?? {});
    const how = askTimeout(ports);
    const bases = ps.map((p): [DependencyProposal, ProposalQuestion, ProposalOutcome] => {
        const q = proposalQuestion(release, p, facts, contextOf(ports, p, facts));
        return [p, q, { kind: p.kind, entry: p.entry, todo: p.todo ?? null, question: mq.id, outcome: 'failed', asked: how.ask, ...(how.timeoutMinutes !== undefined ? { timeoutMinutes: how.timeoutMinutes } : {}) }];
    });
    const writeAll = async (why: string): Promise<ProposalOutcome[]> => {
        const out: ProposalOutcome[] = [];
        for (const [p, q, base] of bases) { out.push(await written(ports, p, q, base, why)); }
        return out;
    };
    if (!how.ask) { return writeAll(how.why ?? 'not asked'); }
    let answer: Awaited<ReturnType<NonNullable<ProposalPorts['askMembers']>>>;
    try { answer = await ports.askMembers!(ps, mq, how.timeoutMinutes); } catch (e) { return writeAll(`the ask failed: ${(e as Error).message}`); }
    if (answer.timedOut) { return writeAll(`nobody answered within ${how.timeoutMinutes ?? '?'} minutes`); }
    const out: ProposalOutcome[] = [];
    for (const [p, q, base] of bases) {
        const option = answer.options?.[p.todo ?? p.theirs ?? p.ours ?? '?'];
        out.push(option && q.options.some((o) => o.id === option)
            ? await applyAnswer(ports, p, q, base, option)
            : await written(ports, p, q, base, answer.closed ? 'the ask was closed without an answer' : 'the answer names no option for this todo'));
    }
    return out;
}

/**
 * Every proposal, once: one question per proposal on text, one per kind and entry for proposals on todos (several
 * members: {@link resolveMembers}); a proposal answered before is not asked again. The update runs again once anything
 * was applied.
 */
export async function resolveProposals(release: string, proposals: readonly DependencyProposal[], ports: ProposalPorts): Promise<{ outcomes: ProposalOutcome[]; rerun?: Awaited<ReturnType<ProposalPorts['rerun']>> }> {
    const outcomes: ProposalOutcome[] = [];
    const seen = new Set<string>();
    const batches = new Map<string, DependencyProposal[]>();
    for (const p of proposals) {
        const key = proposalKey(release, p);
        if (seen.has(key)) { continue; }
        seen.add(key);
        const before = ports.answered?.(key);
        if (before !== undefined) {
            outcomes.push({ kind: p.kind, entry: p.entry, todo: p.todo ?? null, question: proposalQuestion(release, p, ports.facts(p.entry)).id, outcome: 'answered', option: before, asked: false, why: `answered before in this window: ${before}` });
            continue;
        }
        const batch = p.concerns === 'todo' ? `${p.kind}|${p.entry}` : key;
        batches.set(batch, [...(batches.get(batch) ?? []), p]);
    }
    for (const ps of batches.values()) {
        const done: ProposalOutcome[] = [];
        if (ps.length > 1 && ports.askMembers) { done.push(...await resolveMembers(release, ps, ports)); } else {
            for (const p of ps) { done.push(await resolveProposal(release, p, ports)); }
        }
        ps.forEach((p, i) => {
            const o = done[i];
            ports.log?.(`[dependencies] ${release} ${p.entry} ${p.kind}: ${o.outcome}${o.where ? ` (${o.where})` : ''}${o.error ? ` — ${o.error}` : ''}`);
            if (o.outcome === 'applied' || o.outcome === 'kept') { ports.remember?.(proposalKey(release, p), o.option ?? o.outcome); }
            if (o.outcome === 'written') { ports.remember?.(proposalKey(release, p), 'written'); }
            outcomes.push(o);
        });
    }
    if (!outcomes.some((o) => o.outcome === 'applied')) { return { outcomes }; }
    const rerun = await ports.rerun().catch((e: Error) => ({ ok: false, error: e.message }));
    return { outcomes, rerun };
}
