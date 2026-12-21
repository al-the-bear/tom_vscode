/**
 * tomAi_sectionHistory (release_cycles 10_rcy11): one section's history through a release, from the release's round
 * change reports, written by `tomspecs :spec-section-history --json` — the section as it stood at the release's base
 * with every change marked (conflicts included), and below it the history round by round. The MD Browser's badge on a
 * heading with change ids opens it (handlers/markdownBrowser-handler.ts `sectionHistory`).
 *
 * - **The release** `<product>@<version>` resolves to its folder by the convention (`<spec root>/releases/<version>/`);
 *   an initial development writes no heading change ids and has none (`initialDevelopment`).
 * - **The section** is the id chain the heading carries (`SBP.REQS.FRE.FRE-REQU-3`, the MD Browser's full id); it is
 *   found in the rendition of the release's documents, whose heading map names its document path — what the command
 *   takes (`--section`). An id chain no heading carries is refused (`unknownSection`).
 * - **The round reports** are the `*.change-report.md` of kind round in the folder's step folders, each passed as
 *   `--reports`; none yet answers `noRoundReport` and runs nothing.
 * - **The file** goes to `releases/<version>/.section-history/` (TD-100): git-ignored (its `.gitignore` written the
 *   first time), one file per section, written again only when a round report is newer than it. Every run removes the
 *   files there older than 7 days; nothing is scheduled.
 *
 * Read-only for the release's documents. Answers the file's path and its Markdown.
 */

import * as fs from 'fs';
import * as path from 'path';
import { SpecDocumentMarkdown } from 'tom_som_typescript_runtime';

import type { SharedToolDefinition } from './shared-tool-registry';
import { failure, json, toWorkspacePath } from './spec-tool-common';
import { liveReleaseDeps, releaseDocuments, resolveRelease, roundReportsOf, ReleaseInputError, type ResolvedRelease, type SpecReleaseDeps } from './spec-release-tools';
import { BinaryRunTimedOut, DartBinaryMissing, dartBinariesHelp, type BinaryRun } from '../services/dartBinariesStatus';
import { readSpecJsonRun, runSpecRelease } from '../services/spec-checks';
import { headingFullIds } from '../utils/markdownHeadings';

/** The cache folder of a release (TD-100). */
export const SECTION_HISTORY_FOLDER = '.section-history';
/** Files of the cache older than this are removed on every run. */
export const SECTION_HISTORY_MAX_AGE_MS = 7 * 24 * 3_600_000;

export interface SectionHistoryInput { release: string; section: string }

export interface SectionHistoryDeps extends SpecReleaseDeps {
    /** How `tomspecs :spec-section-history <args>` runs; replaceable in a test. */
    runHistory?: (args: string[]) => Promise<BinaryRun>;
    /** Now in ms (the cleanup); default the clock. */
    now?: () => number;
}

class HistoryRefusal extends Error {
    constructor(readonly code: string, message: string, readonly extra: Record<string, unknown> = {}) { super(message); }
}

/** The document path of the heading whose full id is `chain`, in the release's documents; undefined when none carries it. */
export function sectionPathOfChain(deps: Pick<SpecReleaseDeps, 'store' | 'service'>, documents: readonly string[], chain: string): string | undefined {
    for (const file of documents) {
        let rendition;
        try {
            const loaded = deps.store.load(file);
            rendition = new SpecDocumentMarkdown(deps.service.model, loaded.document).exportRootWithMap(loaded.root);
        } catch { continue; }
        const hit = headingFullIds(rendition.markdown).find((h) => h.fullId === chain);
        if (hit) { return rendition.headingPaths.get(hit.line); }
    }
    return undefined;
}

/** The cache file of `chain` (one per section; the chain's characters kept where a file name may hold them). */
export function sectionHistoryFile(releaseFolder: string, chain: string): string {
    return path.join(releaseFolder, SECTION_HISTORY_FOLDER, `${chain.replace(/[^A-Za-z0-9._-]/g, '_')}.md`);
}

/** The cache folder, its `.gitignore` written when missing and its files older than the age limit removed. */
function prepareCache(folder: string, nowMs: number): void {
    fs.mkdirSync(folder, { recursive: true });
    const ignore = path.join(folder, '.gitignore');
    if (!fs.existsSync(ignore)) { fs.writeFileSync(ignore, '# The section histories (tomAi_sectionHistory): regenerated, never tracked.\n*\n'); }
    for (const name of fs.readdirSync(folder)) {
        if (name === '.gitignore') { continue; }
        const f = path.join(folder, name);
        try { if (nowMs - fs.statSync(f).mtimeMs > SECTION_HISTORY_MAX_AGE_MS) { fs.rmSync(f, { force: true }); } } catch { /* gone meanwhile */ }
    }
}

/** Whether `out` is missing or older than one of `reports`. */
function isStale(out: string, reports: readonly string[]): boolean {
    if (!fs.existsSync(out)) { return true; }
    const at = fs.statSync(out).mtimeMs;
    return reports.some((r) => fs.statSync(r).mtimeMs > at);
}

export async function sectionHistoryImpl(deps: SectionHistoryDeps, input: Partial<SectionHistoryInput>): Promise<string> {
    try {
        const ref = String(input.release ?? '').trim();
        const chain = String(input.section ?? '').trim();
        if (!ref || !chain) { throw new HistoryRefusal('usageError', 'Give `release` (`<product>@<version>`) and `section` (the id chain the heading carries, e.g. `SBP.REQS.FRE.FRE-REQU-3`).'); }
        const r: ResolvedRelease = resolveRelease(deps, ref);
        const named = `${r.product}@${r.version}`;
        if (r.facts.kind === 'initial') {
            throw new HistoryRefusal('initialDevelopment', `${named} is the initial development: it writes no heading change ids, so its sections have no history through it.`);
        }
        const reports = roundReportsOf(r.folder).map((x) => x.file);
        if (!reports.length) {
            throw new HistoryRefusal('noRoundReport', `${named} has no round report yet: the history of a section is written from the release's round change reports, the first comes with the end of its first review round.`);
        }
        const section = sectionPathOfChain(deps, releaseDocuments(r), chain);
        if (!section) { throw new HistoryRefusal('unknownSection', `No heading of ${named}'s documents carries the id chain ${chain}.`); }
        const cache = path.join(r.folder, SECTION_HISTORY_FOLDER);
        prepareCache(cache, (deps.now ?? Date.now)());
        const out = sectionHistoryFile(r.folder, chain);
        const regenerated = isStale(out, reports);
        if (regenerated) {
            const args = ['--release', r.folder, '--section', section, '--out', out, ...reports.flatMap((f) => ['--reports', f]), '--json'];
            const run = readSpecJsonRun('section-history', await (deps.runHistory ?? ((a) => runSpecRelease('section-history', a, { cwd: r.folder })))(args));
            if (run.outcome === 'binaryOutdated') {
                return json({ ok: false, code: 'binaryOutdated', error: 'The bundled tomspecs does not know :spec-section-history: rebuild the extension\'s binaries (./compile_and_install.sh) and reload the window.', ...dartBinariesHelp() });
            }
            if (run.outcome !== 'clean' && run.outcome !== 'findings') {
                return json({ ok: false, code: run.outcome === 'refused' ? String(run.refused?.code ?? 'refused') : run.outcome, ...(run.refused ? { refused: run.refused } : {}), error: run.stderr.join('\n') || `tomspecs :spec-section-history exited ${run.exitCode}` });
            }
            if (!run.json?.written || !fs.existsSync(out)) {
                throw new HistoryRefusal('noHistory', `No round report of ${named} holds ${chain} (${section}): the section did not change in this release.`);
            }
        }
        return json({ ok: true, release: named, section: chain, path: section, file: toWorkspacePath(deps, out), absolutePath: out, regenerated, markdown: fs.readFileSync(out, 'utf8') });
    } catch (e) {
        if (e instanceof HistoryRefusal || e instanceof ReleaseInputError) { return json({ ok: false, code: e.code, error: e.message, ...e.extra }); }
        if (e instanceof DartBinaryMissing) { return json({ ok: false, code: 'binaryMissing', error: e.message, expected: e.expected, ...dartBinariesHelp() }); }
        if (e instanceof BinaryRunTimedOut) { return json({ ok: false, code: 'timedOut', error: e.message, timeoutMs: e.timeoutMs }); }
        return failure(e);
    }
}

export const SECTION_HISTORY_TOOL: SharedToolDefinition<Partial<SectionHistoryInput>> = {
    name: 'tomAi_sectionHistory',
    displayName: 'TomSpecs: Section History',
    description:
        'One section\'s history through a release (tomspecs :spec-section-history): the section as it stood at the release\'s base with every change marked, conflicts included, then the history round by round, from the release\'s round change reports. '
        + '`release` `<product>@<version>`; `section` the id chain its heading carries (the MD Browser\'s full id, e.g. `SBP.REQS.FRE.FRE-REQU-3`). '
        + 'Written to `releases/<version>/.section-history/` (git-ignored), again only when a round report is newer; files there older than 7 days are removed on each run. Read-only for the documents. '
        + 'Answers `{ok, release, section, path, file, regenerated, markdown}`. Refused: `noRoundReport` (none yet), `initialDevelopment`, `unknownSection`, `noHistory` (the section did not change), the release refusals, `binaryMissing`, `binaryOutdated`.',
    tags: ['tomspecs', 'release', 'tom-ai-chat'],
    readOnly: true,
    inputSchema: {
        type: 'object',
        properties: {
            release: { type: 'string', description: 'The release, `<product>@<version>` (a version alone: the quest\'s only product).' },
            section: { type: 'string', description: 'The section\'s id chain as its heading carries it (the MD Browser\'s full id), e.g. `SBP.REQS.FRE.FRE-REQU-3`.' },
        },
        required: ['release', 'section'],
    },
    execute: async (input) => sectionHistoryImpl(liveReleaseDeps(), input ?? {}),
};

export const SECTION_HISTORY_TOOLS: SharedToolDefinition<Partial<SectionHistoryInput>>[] = [SECTION_HISTORY_TOOL];

/** The release a document of a release folder belongs to, as the MD Browser's host reads it from the folder's `PRM`. */
export type DocumentReleaseLookup = (fileAbs: string) => { product: string | null; version: string; kind: string | null } | null;

/**
 * What the MD Browser's `sectionHistory` asks for (handlers/markdownBrowser-handler.ts): the release of the document
 * `filePath` (`…/releases/<version>/documents/…`, its product from the folder's `PRM`) and the heading's id chain; or
 * the short answer when there is nothing to ask (no release folder, an initial development, no id chain).
 */
export function sectionHistoryRequestOf(filePath: string, idChain: unknown, releaseOf: DocumentReleaseLookup): { release: string; section: string } | { text: string } {
    const chain = typeof idChain === 'string' ? idChain.trim() : '';
    if (!chain) { return { text: 'The heading carries no id chain: there is no section to show the history of.' }; }
    let r: ReturnType<DocumentReleaseLookup>;
    try { r = releaseOf(filePath); } catch (e) { return { text: (e as Error).message }; }
    if (!r || !r.product) { return { text: `${path.basename(filePath)} is no document of a release folder (releases/<version>/documents/): its sections have no history through a release.` }; }
    if (r.kind === 'initial') { return { text: `${r.product}@${r.version} is the initial development: it writes no heading change ids.` }; }
    return { release: `${r.product}@${r.version}`, section: chain };
}
