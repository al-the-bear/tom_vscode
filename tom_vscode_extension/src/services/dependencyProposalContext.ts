/**
 * What a dependency proposal's question says beyond the update's plan (depq1; services/dependencyProposals.ts
 * `ProposalContext`): the interface section by heading and id chain, the two versions rendered as Markdown, a table of
 * their differences, why it changed, and the provider's state.
 *
 * - **The versions.** A proposal on text carries two interface extracts (`ours`, `theirs`): whole
 *   `*.tomspecs.yaml` documents of the integration specification with a `fragment:` header naming the section's
 *   `path` and the `commit` it was taken at. Each is read with the runtime's codec and the section rendered as the
 *   TomSpecs renderer writes it (as `tomAi_specRender` does for a path). The proposal's kind decides which is the
 *   version before the change (`proposalSides`).
 * - **The differences.** The runtime's semantic diff (`specDiff`) between the two, restricted to the section, with
 *   inline marks read accepted: a field that differs only in review marks is no difference. One row per changed field
 *   or passage: its place relative to the section, the old and the new value.
 * - **Why it changed.** From the integration specification's git history between the extract's commit (the filed
 *   version's header) and now: the revision entries added since that name the section or one of its ids, the
 *   questions answered inside the section at any commit since (id, topic, the answer's first line), and the commits
 *   that changed the document. When there is no commit to start from or no history, the reason says so.
 * - **The provider's state.** The proposal's todo (the filed todo, the added member): status, its state-only processes
 *   (the provider's tracking flow, a negotiation), the release it names, whether it is completed.
 *
 * The reads go through {@link ProposalContextSources}, so the tests give fixtures; the live sources are built in
 * tools/release-dependency-tools.ts. Tested in `__tests__/dependencyProposalContext.test.ts`.
 */

import {
    SpecDocument, SpecReviewAnnotations, revisionListPath, specDiff, yamlDecode,
    type SomMetaTree, type SpecModel,
} from 'tom_som_typescript_runtime';
import { subtreeOf } from './som-spec-validation';
import {
    proposalSides,
    type DependencyProposal, type ProposalContext, type ProposalDifference, type ProposalEntryFacts, type ProposalProviderState,
    type ProposalReasons, type ProposalVersion,
} from './dependencyProposals';

/** The commits the reasons read at most (newest first). */
export const MAX_HISTORY_COMMITS = 12;

/** A todo as the context reads it. */
export interface ContextTodo {
    title?: string;
    status?: string;
    release?: string;
    processes?: ReadonlyArray<{ process?: string; status?: string | null }>;
}

/** Where the context reads from. */
export interface ProposalContextSources {
    model: SpecModel;
    /** The meta tree of a document root type. */
    metaTree(rootType: string): SomMetaTree;
    /** The integration specification now (the document of record); null when the release has none. */
    iis: { document: SpecDocument; rootType: string } | null;
    /** The section id and headline of the node at `path` of the integration specification. */
    summary?(path: string): { sectionId?: string; headline?: string };
    /** The document's history: the commits since `since` (newest first, at most `max`), and its text at a commit. */
    history?: {
        commitsSince(since: string, max: number): Array<{ sha: string; subject: string }>;
        textAt(sha: string): string | null;
    };
    /** A todo by `<quest>/<id>`; undefined when there is none. */
    todo(ref: string): ContextTodo | undefined;
}

/** The `fragment:` header of an interface extract: `path`, `commit`, ... (empty when there is none). */
export function fragmentHeader(text: string | null | undefined): Record<string, string> {
    const out: Record<string, string> = {};
    if (!text) { return out; }
    const lines = text.split('\n');
    const at = lines.findIndex((l) => l === 'fragment:');
    if (at < 0) { return out; }
    for (const line of lines.slice(at + 1)) {
        if (!line.startsWith('  ')) { break; }
        const m = /^\s+([A-Za-z_][\w-]*):\s*(.*)$/.exec(line);
        if (!m || m[2] === 'null' || m[2] === '') { continue; }
        out[m[1]] = m[2].replace(/^"(.*)"$/, '$1');
    }
    return out;
}

/** The document of an extract, or why it does not read. */
function readExtract(src: ProposalContextSources, rootType: string, text: string | null | undefined): { document?: SpecDocument; error?: string } {
    if (!text?.trim()) { return { error: 'the proposal carries no version on this side' }; }
    try {
        return { document: yamlDecode(text, src.metaTree(rootType)).document };
    } catch (e) {
        return { error: (e as Error).message };
    }
}

/** A rendition heading: its level, section id and title (the id comment and the anchor left out). */
const HEADING = /^(#{1,9}) (?:<!--\[([^\]\s]+)\][^>]*-->\s*)?(?:<a id="[^"]*"><\/a>\s*)?(.*)$/;

/**
 * The section at `path` of `document` as the TomSpecs renderer writes it (`tomAi_specRender`'s render of a path),
 * made readable inside a question document: the headings above the section (the root, its ancestors) left out, the
 * section's own heading at level 3 and its subsections' below it (under the question's `## <version>` heading, at most
 * level 6), their id comments, anchors and lint directives removed, links into the set's other files kept as their text (they do not
 * resolve from the question's folder), the `{.linked}` notes in parentheses. `chain`: the section ids of the headings down
 * to the section (list headings left out), the id chain the MD Browser shows.
 */
export function renderSection(model: SpecModel, rootType: string, document: SpecDocument, path: string, sectionId?: string): { markdown: string; chain: string[] } {
    const raw = subtreeOf(document, path).toMarkdown(model, rootType).split('\n');
    const chain: string[] = [];
    let start = 0;
    for (let i = 0; i < raw.length; i++) {
        const h = HEADING.exec(raw[i]);
        if (!h) { continue; }
        if (h[2] && !h[2].endsWith('-LST')) { chain.push(h[2]); }
        if (sectionId && h[2] === sectionId) { start = i; break; }
    }
    const lines = (sectionId && start > 0) || !sectionId ? raw.slice(start) : raw;
    const top = HEADING.exec(lines.find((l) => HEADING.test(l)) ?? '')?.[1].length ?? 1;
    const out: string[] = [];
    for (const line of lines) {
        if (/^<!-- (docspec|markdownlint)[^>]*-->$/.test(line.trim())) { continue; }
        const h = HEADING.exec(line);
        let text = h ? `${'#'.repeat(Math.min(6, 3 + h[1].length - top))} ${h[3].trim()}` : line;
        text = text.replace(/<a id="[^"]*"><\/a>/g, '');
        // A link into another file of the set: its text (twice, for a link inside a note's brackets).
        for (let k = 0; k < 2; k++) { text = text.replace(/\[([^[\]]*)\]\((?![a-z][a-z0-9+.-]*:|#)[^)]*\)/g, '$1'); }
        text = text.replace(/\[([^[\]]*)\]\{\.[\w-]+\}/g, '($1)');
        out.push(text);
    }
    return { markdown: out.join('\n').replace(/\n{3,}/g, '\n\n').trim(), chain: sectionId && !chain.includes(sectionId) ? [] : chain };
}

/** A changed value as text: a string as it is, anything else as JSON; none as the empty string. */
function valueText(v: unknown): string {
    if (v === null || v === undefined) { return ''; }
    return typeof v === 'string' ? v : JSON.stringify(v);
}

/** The changed fields and passages of the section at `path` between `before` and `after` (marks read accepted). */
export function sectionDifferences(model: SpecModel, before: SpecDocument, after: SpecDocument, path: string): ProposalDifference[] {
    const diff = specDiff(model, {
        from: new Map([['integration', before]]),
        to: new Map([['integration', after]]),
        path,
    });
    const rows: ProposalDifference[] = [];
    for (const d of diff.documents) {
        for (const c of d.changes) {
            const place = c.path === path ? '(the section)' : c.path.startsWith(`${path}/`) ? c.path.slice(path.length + 1) : c.path;
            rows.push({
                field: `${place}${c.field ? ` — ${c.field}` : ''}${c.kind !== 'changed' ? ` (${c.kind})` : ''}`,
                old: valueText(c.oldValue ?? c.from),
                new: valueText(c.newValue ?? c.to),
            });
        }
    }
    return rows;
}

/** The section ids along `path` (the heading's id chain, `IIS.EXIN.EIE-INTE-4`), and the section's headline. */
function sectionOf(src: ProposalContextSources, path: string): { heading?: string; idChain?: string } | undefined {
    if (!src.summary) { return undefined; }
    const parts = path.split('/');
    const ids: string[] = [];
    for (let i = 1; i <= parts.length; i++) {
        const id = src.summary(parts.slice(0, i).join('/')).sectionId;
        if (id) { ids.push(id); }
    }
    const headline = src.summary(path).headline;
    return { ...(headline ? { heading: headline } : {}), ...(ids.length ? { idChain: ids.join('.') } : {}) };
}

/** The ids a revision entry may name the section by: every id of its chain and the path's list items. */
function sectionNames(path: string, idChain: string | undefined): string[] {
    const names = new Set<string>([...(idChain ? idChain.split('.') : []), ...path.split('/').filter((s) => /^[A-Z]+(-[A-Z0-9]+)+$/.test(s))]);
    // The root's and the list's ids name every section: only the specific ones count.
    return [...names].filter((n) => n.includes('-'));
}

/** The revision entries of `document` (id → version, date, summary). */
function revisionEntries(model: SpecModel, document: SpecDocument): Map<string, { version?: string; date?: string; summary: string }> {
    const out = new Map<string, { version?: string; date?: string; summary: string }>();
    const list = revisionListPath(model, document);
    if (!list) { return out; }
    for (const item of document.listItems(list)) {
        const form = `${item}/content`;
        const id = document.itemSectionId?.(item) ?? item.split('/').pop() ?? item;
        const summary = document.formField(form, 'summary') ?? document.formField(form, 'description') ?? document.content(item) ?? '';
        const version = document.formField(form, 'version') ?? undefined;
        const date = document.formField(form, 'date') ?? undefined;
        out.set(String(id), { ...(version ? { version } : {}), ...(date ? { date } : {}), summary });
    }
    return out;
}

/** The questions answered inside the section at `path` of `document`. */
function answeredQuestions(document: SpecDocument, path: string): Array<{ id: string; topic?: string; answer?: string }> {
    return new SpecReviewAnnotations(document).list()
        .filter((a) => a.kind === 'question' && a.id && a.answer.trim() !== '' && (a.path === path || a.path.startsWith(`${path}/`)))
        .map((a) => ({ id: String(a.id), ...(a.topic ? { topic: a.topic } : {}), answer: a.answer.trim().split('\n')[0] }));
}

/** Why the section changed (see the module comment). */
function reasonsOf(src: ProposalContextSources, rootType: string, path: string, since: string | undefined, idChain: string | undefined): ProposalReasons {
    if (!since) { return { revisions: [], questions: [], commits: [], note: 'The filed version names no commit it was taken at, so the history since then cannot be read.' }; }
    const short = since.slice(0, 12);
    if (!src.history || !src.iis) { return { since: short, revisions: [], questions: [], commits: [], note: 'The integration specification\'s history is not available here.' }; }
    let commits: Array<{ sha: string; subject: string }>;
    try { commits = src.history.commitsSince(since, MAX_HISTORY_COMMITS); } catch (e) {
        return { since: short, revisions: [], questions: [], commits: [], note: `The history since \`${short}\` could not be read: ${(e as Error).message}.` };
    }
    // Revision entries added since the extract's commit, naming the section.
    const names = sectionNames(path, idChain);
    const now = revisionEntries(src.model, src.iis.document);
    const thenText = src.history.textAt(since);
    const then = thenText ? readExtract(src, rootType, thenText).document : undefined;
    const before = then ? revisionEntries(src.model, then) : new Map();
    const revisions = [...now.entries()]
        .filter(([id, e]) => !before.has(id) && names.some((n) => e.summary.includes(n)))
        .map(([id, e]) => ({ id, ...e }));
    // Questions answered in the section, at any commit since (and now), once each.
    const questions = new Map<string, { id: string; topic?: string; answer?: string }>();
    for (const q of answeredQuestions(src.iis.document, path)) { questions.set(q.id, q); }
    for (const c of commits) {
        const text = src.history.textAt(c.sha);
        const doc = text ? readExtract(src, rootType, text).document : undefined;
        if (!doc) { continue; }
        for (const q of answeredQuestions(doc, path)) { if (!questions.has(q.id)) { questions.set(q.id, q); } }
    }
    return { since: short, revisions, questions: [...questions.values()], commits };
}

/** The provider's side of `p`: its todo (the filed todo, the added member). */
function providerOf(src: ProposalContextSources, p: DependencyProposal): ProposalProviderState | undefined {
    const ref = p.kind === 'memberAdded' ? (p.theirs ?? p.todo) : p.kind === 'todoDeleted' ? (p.ours ?? p.todo) : p.todo;
    if (!ref) { return undefined; }
    const t = src.todo(ref);
    if (!t) { return { todo: ref, flows: [], completed: false, missing: p.kind === 'todoDeleted' ? 'it was deleted' : 'it is not in its quest\'s todo files' }; }
    const flows = (t.processes ?? []).filter((x) => x.process && x.status).map((x) => `${x.process}: ${x.status}`);
    return {
        todo: ref, ...(t.title ? { title: t.title } : {}), ...(t.status ? { status: t.status } : {}), flows,
        ...(t.release ? { release: t.release } : {}), completed: t.status === 'completed',
    };
}

/** What the question on `p` says beyond the plan (see the module comment). */
export function buildProposalContext(src: ProposalContextSources, p: DependencyProposal, facts: ProposalEntryFacts): ProposalContext {
    const provider = providerOf(src, p);
    if (p.concerns !== 'text') { return { ...(provider ? { provider } : {}) }; }
    const sides = proposalSides(p.kind);
    const headerBefore = fragmentHeader(p[sides.before]);
    const headerAfter = fragmentHeader(p[sides.after]);
    const path = facts.interface ?? headerBefore.path ?? headerAfter.path;
    const rootType = src.iis?.rootType ?? src.model.roots.find((r) => r.sectionId === 'IIS')?.type;
    if (!path || !rootType) {
        return { ...(provider ? { provider } : {}), differencesError: !path ? 'the dependency change names no interface section' : 'the model has no integration specification root' };
    }
    const before = readExtract(src, rootType, p[sides.before]);
    const after = readExtract(src, rootType, p[sides.after]);
    const own = src.summary?.(path).sectionId;
    let chain: string[] = [];
    const version = (label: string, read: { document?: SpecDocument; error?: string }): ProposalVersion => {
        if (!read.document) { return { label, markdown: null, error: read.error ?? 'it does not read' }; }
        try {
            const r = renderSection(src.model, rootType, read.document, path, own);
            if (!chain.length) { chain = r.chain; }
            return { label, markdown: r.markdown };
        } catch (e) { return { label, markdown: null, error: (e as Error).message }; }
    };
    const afterVersion = version(sides.afterLabel, after);
    const beforeVersion = version(sides.beforeLabel, before);
    let differences: ProposalDifference[] | undefined;
    let differencesError: string | undefined;
    if (before.document && after.document) {
        try { differences = sectionDifferences(src.model, before.document, after.document, path); } catch (e) { differencesError = (e as Error).message; }
    } else {
        differencesError = `a version does not read (${before.error ?? after.error})`;
    }
    const section = { ...sectionOf(src, path), ...(chain.length ? { idChain: chain.join('.') } : {}) };
    // The filed version's commit: the copy the provider holds (bodyRefresh) or our section as filed (the others).
    const since = fragmentHeader(p.theirs).commit ?? fragmentHeader(p.ours).commit;
    return {
        ...(Object.keys(section).length ? { section } : {}),
        before: beforeVersion,
        after: afterVersion,
        ...(differences ? { differences } : {}),
        ...(differencesError ? { differencesError } : {}),
        reasons: reasonsOf(src, rootType, path, since, section?.idChain),
        ...(provider ? { provider } : {}),
    };
}
