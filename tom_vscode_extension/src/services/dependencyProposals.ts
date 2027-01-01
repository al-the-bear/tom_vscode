/**
 * The proposals of a dependency update (`tomspecs :spec-dep-update`, answered by `tomAi_syncDependencies`) put to the
 * user: changes only a person may accept, each turned into one question that stands on its own.
 *
 * - **The proposals** — `interfaceChanged` (the provider edited the interface it was filed with), `negotiationOutcome`
 *   (a negotiation ended with an interface that differs from ours), `bodyRefresh` (our interface section changed since
 *   it was filed: the provider is to get it), `memberAdded` (the provider added a todo to a filed group),
 *   `todoDeleted` (a filed todo is gone: refile it, or mark the entry refused). A proposal on text (`concerns: text`)
 *   is asked with a document showing our section and the provider's version side by side; a proposal on a todo
 *   (`concerns: todo`) as a question with its options.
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
}

/** The options that change nothing: the answer is recorded and nothing is written. */
const NO_CHANGE = new Set(['keep', 'ignore']);

const OPTION_TEXT: Readonly<Record<string, { label: string; effect: string }>> = {
    adopt: { label: 'Adopt their version', effect: 'their interface is written into our integration specification at the interface section, as a marked change for the release\'s change items' },
    keep: { label: 'Keep ours', effect: 'nothing is written; the difference stays and the next update reports it again' },
    send: { label: 'Send ours to the provider', effect: 'the filed todo\'s body is replaced with our current interface section, so the provider works from it' },
    newEntry: { label: 'A new dependency change', effect: 'a new entry `DEP-<n>` is written into the PRM for the added todo, with the provider and interface of this entry' },
    addToEntry: { label: 'Add it to this entry', effect: 'the added todo is recorded as one of the todos filed for this entry' },
    ignore: { label: 'Ignore it', effect: 'nothing is written; the next update reports the added todo again' },
    refile: { label: 'File it again', effect: 'the deleted todo is taken off the entry, and the update run after the answer files the entry again' },
    markRefused: { label: 'Mark the entry refused', effect: 'the entry\'s state is set to `refused`: the release goes on without the change and its gate reports it' },
};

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

/** The side-by-side document of a question on text: our version and theirs, each as its interface extract. */
export function interfaceDocument(release: string, p: DependencyProposal, facts: ProposalEntryFacts, options: readonly ProposalOption[]): string {
    const fence = (text: string | null | undefined): string[] => ['```yaml', ...(text?.trim() ? text.trimEnd().split('\n') : ['(none)']), '```'];
    return [
        `# ${release} ${p.entry}: ${facts.title ?? 'a dependency change'}`,
        '',
        KIND_TEXT[p.kind](p),
        '',
        `- **Interface section:** \`${facts.interface ?? '(not named)'}\``,
        `- **Provider:** ${facts.provider ?? '(not named)'}`,
        `- **Needed by:** ${[...facts.features, ...facts.changeItems].join(', ') || '(not named)'}`,
        ...(p.detail ? [`- **The check says:** ${p.detail}`] : []),
        '',
        '## Ours',
        '',
        ...fence(p.ours),
        '',
        '## Theirs',
        '',
        ...fence(p.theirs),
        '',
        '## What each answer does',
        '',
        ...options.map((o) => `- **${o.label}:** ${o.effect}.`),
        '',
    ].join('\n');
}

/** The question for proposal `p` of `release` (see the module comment). */
export function proposalQuestion(release: string, p: DependencyProposal, facts: ProposalEntryFacts): ProposalQuestion {
    const options = (p.options.length ? p.options : ['keep']).map((id) => ({ id, label: OPTION_TEXT[id]?.label ?? id, effect: OPTION_TEXT[id]?.effect ?? `the update applies \`${id}\`` }));
    const recommended = options.some((o) => o.id === RECOMMENDED[p.kind]) ? RECOMMENDED[p.kind] : undefined;
    const subject = `${release} ${p.entry}${facts.title ? ` (${facts.title})` : ''}`;
    const text = [
        `**${subject}: ${p.kind === 'memberAdded' || p.kind === 'todoDeleted' ? 'a todo of the dependency change' : 'the interface'}.** ${KIND_TEXT[p.kind](p)}`,
        '',
        `The dependency change: provider ${facts.provider ?? '(not named)'}, interface section \`${facts.interface ?? '(not named)'}\`, needed by ${[...facts.features, ...facts.changeItems].join(', ') || '(not named)'}.`,
        ...(p.detail ? ['', `The check says: ${p.detail}`] : []),
        '',
        'The options:',
        ...options.map((o) => `- **${o.label}**${o.id === recommended ? ' (recommended)' : ''}: ${o.effect}.`),
    ].join('\n');
    const number = /^DEP-(\d+)$/.exec(p.entry)?.[1] ?? p.entry;
    return {
        id: `DEPQ-${number}-${p.kind}`,
        title: `${subject}: ${p.kind}`,
        text,
        options,
        ...(recommended ? { recommended } : {}),
        ...(p.concerns === 'text' ? { document: interfaceDocument(release, p, facts, options) } : {}),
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
        ...single.options.map((o) => `- **${o.label}**${o.id === single.recommended ? ' (recommended)' : ''}: ${o.effect}.`),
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

/** One proposal: asked and applied, or written (see the module comment). */
export async function resolveProposal(release: string, p: DependencyProposal, ports: ProposalPorts): Promise<ProposalOutcome> {
    const q = proposalQuestion(release, p, ports.facts(p.entry));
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
        const q = proposalQuestion(release, p, facts);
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
