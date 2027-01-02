/**
 * The TomSpecs process checks of tom_specs_clitool, run
 * as `tomspecs :spec-<check>` (services/tomspecsCalls.ts; doc/process_checks.md
 * there), compiled into `<extension>/bin/<platform>/`
 * by scripts/build-validate-codespecs.cjs, run here and its lines read back
 * as structure — one finding per line, the summary counts, the exit verdict.
 *
 * Exit codes: 0 clean, 1 findings, 2 a usage error or a refused import. The
 * project's data comes from `<spec root>/checks/`; the spec root is the
 * nearest folder above the document holding `checks/`, else the document
 * folder's parent, unless `--spec-root` names it.
 *
 * Only the reading is here; the tools (src/tools/spec-checks-tools.ts) choose
 * the arguments and do the writes. vscode-free.
 */

import { runBinaryFileStreaming, runDartBinaryStreaming, type BinaryRun } from './dartBinariesStatus';
import { clitoolInvocation, runClitool } from './tomspecsCalls';

/** The checks the tools run (`validate` and `accept-marks` have tools of their own: tomAi_specValidate, tomAi_specDecideMarks). */
export type SpecCheck =
    | 'import-answers' | 'required-fields' | 'question-register' | 'feature-register'
    | 'blueprint-coverage' | 'project-idea-coverage' | 'authorization' | 'coverage' | 'fill-frem' | 'status';

/** A large Blueprint (16 MB YAML) takes seconds per check; a hung binary must still not hang a tool call. */
export const SPEC_CHECKS_TIMEOUT_MS = 5 * 60_000;

/**
 * `fill-frem` walks every commit of the document (`git log --follow`) and compares each requirement in each version:
 * on Tom UAM's Blueprint (689 versions, 103 requirements) a dry run took about ten minutes.
 */
export const SPEC_FILL_FREM_TIMEOUT_MS = 30 * 60_000;

/** `status` validates the whole document set of the spec root: Tom UAM takes about 80 seconds. */
export const SPEC_STATUS_TIMEOUT_MS = 10 * 60_000;

/** Run a check: `tomspecs :spec-<check> [--spec-root <dir>] <args>`. */
export function runSpecChecks(check: SpecCheck, args: string[], options: { specRoot?: string; extensionRoot?: string } = {}): Promise<BinaryRun> {
    return runClitool({ tool: 'spec', args: [check, ...args], specRoot: options.specRoot },
        { timeoutMs: check === 'fill-frem' ? SPEC_FILL_FREM_TIMEOUT_MS : check === 'status' ? SPEC_STATUS_TIMEOUT_MS : SPEC_CHECKS_TIMEOUT_MS, extensionRoot: options.extensionRoot });
}

export interface SpecCheckFinding {
    /** The line's tag (`MISSING`, `TYPE`, `FEATURES`, `COVERAGE`, `REGISTER`, `UNKNOWN`, `uncovered`, `REJECTED`, `REFUSED`, `SCHEMA`, `INSTANCE`, …) or the authorization check's name. */
    kind: string;
    text: string;
}

/** What one run says, read back. */
export interface SpecCheckReport {
    check: SpecCheck;
    exitCode: number;
    /** 0 clean, 1 findings, 2 usage error / refused import. */
    outcome: 'clean' | 'findings' | 'usageError' | 'refused';
    findings: SpecCheckFinding[];
    /** The check's summary line(s), as numbers where they are counts. */
    summary: Record<string, unknown>;
    /** Lines of stdout no rule read (kept so nothing the check said is lost). */
    lines: string[];
    /** stderr lines that are not findings (a usage text, a decode failure). */
    stderr: string[];
    /** A refusal's code, when the check names one (`nothingToCheck`: the input holds nothing the check reads). */
    code?: string;
}

const linesOf = (text: string): string[] => text.split(/\r?\n/).filter((l) => l.trim() !== '');

/** The report of a run: the exit verdict and the check's lines, read by its rules. */
export function readSpecCheckRun(check: SpecCheck, run: BinaryRun): SpecCheckReport {
    const report: SpecCheckReport = {
        check,
        exitCode: run.exitCode,
        outcome: run.exitCode === 0 ? 'clean' : run.exitCode === 1 ? 'findings' : 'usageError',
        findings: [],
        summary: {},
        lines: [],
        stderr: [],
    };
    READERS[check](linesOf(run.stdout), linesOf(run.stderr), report);
    if (run.exitCode === 2 && report.findings.some((f) => f.kind === 'REFUSED')) { report.outcome = 'refused'; }
    // A check over nothing (tomspecs 0.46.0 `:spec-authorization`) is refused, never read as a clean pass.
    if (run.exitCode === 2 && report.stderr.some((l) => l.startsWith('nothingToCheck:'))) { report.outcome = 'refused'; report.code = 'nothingToCheck'; }
    return report;
}

type Reader = (out: string[], err: string[], r: SpecCheckReport) => void;

/** `TAG  text` lines become findings of that tag; the rest goes to `rest`. */
function tagged(lines: string[], tags: string[], r: SpecCheckReport, rest: string[]): void {
    for (const line of lines) {
        const m = /^([A-Z][A-Z0-9]*(?: FAILED)?)\s+(.*)$/.exec(line);
        if (m && tags.includes(m[1])) { r.findings.push({ kind: m[1], text: m[2] }); } else { rest.push(line); }
    }
}

const num = (s: string): number => Number(s);

/* eslint-disable @typescript-eslint/naming-convention -- keyed by the CLI's check names */
const READERS: Record<SpecCheck, Reader> = {
    'required-fields': (out, err, r) => {
        const rest: string[] = [];
        tagged(out, ['MISSING', 'TYPE', 'ISO25010'], r, rest);
        for (const line of rest) {
            const m = /^forms checked (\d+) missing (\d+) bad types (\d+) iso25010 (\d+)$/.exec(line);
            if (m) { r.summary = { forms: num(m[1]), missing: num(m[2]), badTypes: num(m[3]), iso25010: num(m[4]) }; } else { r.lines.push(line); }
        }
        r.stderr = err;
    },
    'feature-register': (out, err, r) => {
        const rest: string[] = [];
        tagged(out, ['FEATURES'], r, rest);
        for (const line of rest) {
            const m = /^features\s+(\d+) features, (\d+) functional requirements, (\d+) prototype features — (\d+) finding\(s\)$/.exec(line);
            if (m) { r.summary = { features: num(m[1]), functionalRequirements: num(m[2]), prototypeFeatures: num(m[3]), findings: num(m[4]) }; } else { r.lines.push(line); }
        }
        r.stderr = err;
    },
    'blueprint-coverage': (out, err, r) => {
        const rest: string[] = [];
        tagged(out, ['COVERAGE'], r, rest);
        for (const line of rest) {
            const m = /^lists\s+(\d+) requirements in (\d+) in-scope items, (\d+) access handlers, (\d+) operations, (\d+) screen actions — (\d+) finding\(s\)$/.exec(line);
            if (m) {
                r.summary = { requirements: num(m[1]), inScopeItems: num(m[2]), handlers: num(m[3]), operations: num(m[4]), screenActions: num(m[5]), findings: num(m[6]) };
            } else { r.lines.push(line); }
        }
        r.stderr = err;
    },
    'question-register': (out, err, r) => {
        const rest: string[] = [];
        tagged(out, ['REGISTER'], r, rest);
        for (const line of rest) {
            const m = /^register\s+(\d+) index rows, (\d+) blocks in the Blueprint, (\d+) waiting \((\d+) ★\) — (\d+) finding\(s\)$/.exec(line);
            const answered = /^answered in the Blueprint, not yet applied: (.*)$/.exec(line);
            if (m) {
                r.summary = { ...r.summary, indexRows: num(m[1]), blocks: num(m[2]), waiting: num(m[3]), waitingStarred: num(m[4]), findings: num(m[5]) };
            } else if (answered) {
                r.summary = { ...r.summary, answeredNotApplied: answered[1].split(',').map((s) => s.trim()).filter(Boolean) };
            } else if (/^counts\s+rewritten$/.test(line)) {
                r.summary = { ...r.summary, countsRewritten: true };
            } else { r.lines.push(line); }
        }
        r.stderr = err;
    },
    'project-idea-coverage': (out, err, r) => {
        const entries: Array<{ class: string; id: string; kind: string; detail: string }> = [];
        for (const line of out) {
            const entry = /^(covered|area|via|excluded|uncovered)\s+(\S+)\s+(\S+)\s*(.*)$/.exec(line);
            const unknown = /^UNKNOWN\s+(.*)$/.exec(line);
            const ids = /^ids\s+(\d+) \((.*)\); (\d+) requirements read$/.exec(line);
            const coverage = /^coverage\s+(.*)$/.exec(line);
            if (entry) {
                entries.push({ class: entry[1], id: entry[2], kind: entry[3], detail: entry[4] });
                if (entry[1] === 'uncovered') { r.findings.push({ kind: 'uncovered', text: `${entry[2]} ${entry[3]} ${entry[4]}`.trim() }); }
            } else if (unknown) {
                r.findings.push({ kind: 'UNKNOWN', text: unknown[1] });
            } else if (ids) {
                r.summary = { ...r.summary, ids: num(ids[1]), idKinds: kindCounts(ids[2]), requirements: num(ids[3]) };
            } else if (coverage) {
                r.summary = { ...r.summary, classes: kindCounts(coverage[1], true) };
            } else { r.lines.push(line); }
        }
        r.summary = { ...r.summary, entries };
        r.stderr = err;
    },
    authorization: (out, err, r) => {
        // `LISTS <list> from <document>, …` names the document of the set each list was read from; the checks are
        // `## <check>: n finding(s)`, the warning checks `## <check>: n warning(s)`, the notes `## <note>: n`.
        const sections: Array<{ name: string; count: number; items: string[]; kind: 'finding' | 'warning' | 'note' }> = [];
        for (const line of out) {
            const lists = /^LISTS (.*)$/.exec(line);
            const finding = /^## (.+?): (\d+) finding\(s\)$/.exec(line);
            const warning = /^## (.+?): (\d+) warning\(s\)$/.exec(line);
            const info = /^## (.+?): (\d+)$/.exec(line);
            const item = /^ {2}- (.*)$/.exec(line);
            const summary = /^SUMMARY .* operations (\d+) screens (\d+) use cases (\d+)$/.exec(line);
            if (lists) {
                const sources: Record<string, string> = {};
                for (const part of lists[1].split(', ')) {
                    const at = part.lastIndexOf(' from ');
                    if (at > 0) { sources[part.slice(0, at)] = part.slice(at + ' from '.length); }
                }
                r.summary = { ...r.summary, sources };
            }
            else if (finding) { sections.push({ name: finding[1], count: num(finding[2]), items: [], kind: 'finding' }); }
            else if (warning) { sections.push({ name: warning[1], count: num(warning[2]), items: [], kind: 'warning' }); }
            else if (info) { sections.push({ name: info[1], count: num(info[2]), items: [], kind: 'note' }); }
            else if (item && sections.length) {
                const s = sections[sections.length - 1];
                s.items.push(item[1]);
                if (s.kind === 'finding') { r.findings.push({ kind: s.name, text: item[1] }); }
            } else if (summary) {
                r.summary = { ...r.summary, operations: num(summary[1]), screens: num(summary[2]), useCases: num(summary[3]) };
            } else { r.lines.push(line); }
        }
        r.summary = {
            ...r.summary,
            checks: Object.fromEntries(sections.filter((s) => s.kind === 'finding').map((s) => [s.name, s.count])),
            warnings: sections.filter((s) => s.kind === 'warning').map((s) => ({ name: s.name, count: s.count, items: s.items })),
            notes: sections.filter((s) => s.kind === 'note').map((s) => ({ name: s.name, count: s.count, items: s.items })),
        };
        r.stderr = err;
    },
    'status': (out, err, r) => {
        // `written <file>` and the summary, one line per phase (services/specStatus.ts reads the matrix itself).
        const summary: string[] = [];
        for (const line of out) {
            if (/^Phase \d+: /.test(line)) { summary.push(line.trim()); } else if (line.trim()) { r.lines.push(line); }
        }
        r.summary = { ...r.summary, phases: summary };
        r.stderr = err;
    },
    'fill-frem': (out, err, r) => {
        // `FREM      <id>  <version> <date> <author> (<revision entry>, <commit>)`, `same` when nothing changes; the
        // author may hold parentheses itself, so the entry and the commit are read from the end.
        const fills: Array<{ id: string; changes: boolean; version: string; date: string; author: string; revisionEntry: string; commit: string }> = [];
        const rest: string[] = [];
        tagged(out, ['REVISION', 'NOREVISION', 'DUPLICATE'], r, rest);
        for (const line of rest) {
            const fill = /^(FREM|same)\s+(\S+)\s+(\S+) (\S+) (.*) \(([^(),]+), ([0-9a-f]+)\)$/.exec(line);
            const summary = /^fill-frem (\d+) version\(s\), (\d+) requirement\(s\), (\d+) to change(?: \((in place|re-encoded)\))? — (\d+) finding\(s\)$/.exec(line);
            if (fill) {
                fills.push({ id: fill[2], changes: fill[1] === 'FREM', version: fill[3], date: fill[4], author: fill[5], revisionEntry: fill[6], commit: fill[7] });
            } else if (summary) {
                r.summary = {
                    ...r.summary, versions: num(summary[1]), requirements: num(summary[2]), toChange: num(summary[3]),
                    ...(summary[4] ? { rewrite: summary[4] } : {}), findings: num(summary[5]),
                };
            } else if (/^dry run\s+nothing written$/.test(line)) { r.summary = { ...r.summary, dryRun: true }; }
            else { r.lines.push(line); } // `written <file>`, `rendition <file>`
        }
        r.summary = { ...r.summary, fills };
        const errRest: string[] = [];
        tagged(err, ['VERIFY', 'DECODE FAILED'], r, errRest);
        r.stderr = errRest;
    },
    coverage: (out, err, r) => {
        // The coverage table, as the check renders it: its lines are the report.
        r.summary = { table: out };
        r.stderr = err;
    },
    'import-answers': (out, err, r) => {
        const answers: Array<{ questionId: string; path: string; answer: string }> = [];
        const values: string[] = [];
        const sectionEdits: string[] = [];
        for (const line of out) {
            // `VALUE  <id path>` and `<question id>  <id path>  "<first line>"` (or `(cleared)`); an id path holds spaces (`SBP > DOCTL > content`).
            const value = /^VALUE {2}(.+)$/.exec(line);
            const answer = /^(\S+) {2}(.+?) {2}(".*"|\(cleared\))$/.exec(line);
            const imported = /^import\s+(\d+) answer\(s\), (\d+) other value\(s\)$/.exec(line);
            const sectionImport = /^import\s+(\d+) value\(s\) of section `(.+)`$/.exec(line);
            const edit = /^EDIT\s+(.+)$/.exec(line);
            const tier = /^(schema|instance)\s+(\d+) finding\(s\)$/.exec(line);
            if (value) { values.push(value[1]); }
            else if (sectionImport) { r.summary = { ...r.summary, section: sectionImport[2], sectionValues: num(sectionImport[1]) }; }
            else if (edit) { sectionEdits.push(edit[1]); }
            else if (imported) { r.summary = { ...r.summary, answers: num(imported[1]), otherValues: num(imported[2]) }; }
            else if (tier) { r.summary = { ...r.summary, [tier[1]]: num(tier[2]) }; }
            else if (/^decode\s+OK$/.test(line)) { r.summary = { ...r.summary, decode: 'OK' }; }
            else if (/^dry run\s+nothing written$/.test(line)) { r.summary = { ...r.summary, dryRun: true }; }
            else if (/^(written|rendition)\s+/.test(line)) { r.lines.push(line); }
            else if (answer) { answers.push({ questionId: answer[1], path: answer[2], answer: answer[3] }); }
            else { r.lines.push(line); }
        }
        const rest: string[] = [];
        tagged(err, ['REJECTED', 'REFUSED', 'SCHEMA', 'INSTANCE', 'VERIFY', 'DECODE FAILED', 'RENDER FAILED'], r, rest);
        r.stderr = rest;
        r.summary = { ...r.summary, imported: answers, values, ...(sectionEdits.length ? { sectionEdits } : {}) };
    },
};

/**
 * Whether an import-answers run went through: exit 0, or exit 1 after it wrote its rendition — the import is done and the
 * findings are the document's own (its schema and instance tiers), not the import's. A decode, verify or render failure
 * exits 1 before the rendition line (a dry run writes none); a refusal exits 2.
 */
export function importWentThrough(report: SpecCheckReport): boolean {
    if (report.outcome === 'clean') { return true; }
    return report.outcome === 'findings' && report.lines.some((l) => /^rendition\s+/.test(l));
}
/* eslint-enable @typescript-eslint/naming-convention */

// ---------------------------------------------------------------------------
// The document-set commands: `--json` answers
// ---------------------------------------------------------------------------

/** The document-set commands (`tomspecs :spec-<command> … --json`, spec_sync_cli.dart in tom_specs_clitool). */
export type SpecSyncCommand = 'sync-report' | 'backfill' | 'prefill' | 'derive-fields' | 'rename-id' | 'normalize' | 'lint' | 'text-references';

/** Run a document-set command: `tomspecs :spec-<command> <args>` (the caller adds `--json`). */
export function runSpecSync(command: SpecSyncCommand, args: string[], options: { extensionRoot?: string } = {}): Promise<BinaryRun> {
    return runClitool({ tool: 'spec', args: [command, ...args] }, { timeoutMs: SPEC_CHECKS_TIMEOUT_MS, extensionRoot: options.extensionRoot });
}

/** A release command (spec_release_cli.dart): `tomspecs :spec-<command>`. */
export type SpecReleaseCommand = 'release-create' | 'round-end' | 'diff' | 'impact-set' | 'release-report' | 'impact-walk' | 'section-history' | 'change-set' | 'take-in' | 'replay' | 'dep-update' | 'dep-check' | 'candidates-sync'
    | 'sync-check' | 'sync-agree' | 'consolidate' | 'major-baseline' | 'trace' | 'release-notes' | 'release-view'
    | 'derivation-check' | 'suite-check' | 'regression' | 'red-green' | 'root-migrate';

/**
 * Run a release command: `tomspecs :spec-<command> <args>` (the caller adds `--json`), in `cwd` — the product
 * folder, so the commands that read git (`--from-commit`, `--from-ref`, `--base-ref`) find its repository.
 */
export function runSpecRelease(command: SpecReleaseCommand, args: string[], options: { cwd?: string; extensionRoot?: string } = {}): Promise<BinaryRun> {
    return runClitool({ tool: 'spec', args: [command, ...args] }, { timeoutMs: SPEC_CHECKS_TIMEOUT_MS, cwd: options.cwd, extensionRoot: options.extensionRoot });
}

/**
 * `:spec-root-migrate` of a real spec root (Tom UAM: 1,146 files) runs longer than a check's five minutes: it validates
 * the documents before and after the move. Two hours, and the user can cancel it (tomAi_migrateSpecRoot).
 */
export const SPEC_ROOT_MIGRATE_TIMEOUT_MS = 2 * 60 * 60_000;

/** One progress line of `:spec-root-migrate --progress` (stderr: `PROGRESS {"stage", "done", "total", "message"}`). */
export interface MigrateProgress {
    stage: string;
    done: number;
    total: number;
    message?: string;
}

const PROGRESS_PREFIX = 'PROGRESS ';

/** The progress of a stderr line, or undefined when it is none. */
export function parseMigrateProgress(line: string): MigrateProgress | undefined {
    if (!line.startsWith(PROGRESS_PREFIX)) { return undefined; }
    try {
        const v = JSON.parse(line.slice(PROGRESS_PREFIX.length)) as Partial<MigrateProgress>;
        if (typeof v.stage !== 'string') { return undefined; }
        return { stage: v.stage, done: Number(v.done) || 0, total: Number(v.total) || 0, ...(typeof v.message === 'string' ? { message: v.message } : {}) };
    } catch { return undefined; }
}

/** The options of a spec root migration run. */
export interface SpecRootMigrateRunOptions {
    cwd?: string;
    /** Default {@link SPEC_ROOT_MIGRATE_TIMEOUT_MS}. */
    timeoutMs?: number;
    signal?: AbortSignal;
    onProgress?: (p: MigrateProgress) => void;
    extensionRoot?: string;
    /** A tomspecs to run instead of this window's (the tests' stub). */
    binary?: string;
}

/**
 * Run `tomspecs :spec-root-migrate <args> --progress` (the caller adds `--json`): its progress lines go to `onProgress`
 * and are left out of the run's stderr. A timeout or a cancel rejects once the process has exited
 * (dartBinariesStatus.ts BinaryRunTimedOut / BinaryRunCancelled).
 */
export async function runSpecRootMigrate(args: string[], options: SpecRootMigrateRunOptions = {}): Promise<BinaryRun> {
    const { args: full } = clitoolInvocation({ tool: 'spec', args: ['root-migrate', ...args, '--progress'] });
    const streaming = {
        timeoutMs: options.timeoutMs ?? SPEC_ROOT_MIGRATE_TIMEOUT_MS,
        ...(options.cwd ? { cwd: options.cwd } : {}),
        ...(options.signal ? { signal: options.signal } : {}),
        onStderrLine: (line: string) => {
            const p = parseMigrateProgress(line);
            if (p) { options.onProgress?.(p); }
        },
    };
    const run = options.binary
        ? await runBinaryFileStreaming(options.binary, full, 'tomspecs', streaming)
        : await runDartBinaryStreaming('tomspecs', full, { ...streaming, ...(options.extensionRoot ? { extensionRoot: options.extensionRoot } : {}) });
    return { ...run, stderr: run.stderr.split(/\r?\n/).filter((l) => !l.startsWith(PROGRESS_PREFIX)).join('\n') };
}

/** What a `--json` run says, read back. */
export interface SpecJsonRun {
    command: SpecSyncCommand | SpecReleaseCommand;
    exitCode: number;
    /**
     * `clean` (exit 0) / `findings` (exit 1) with `json` the operation's result; `refused` (exit 2, `{"refused": …}`
     * on stdout, `refused` its content); `usageError` (exit 2 otherwise); `binaryOutdated` (the binary does not know
     * the command: built before it existed); `failed` (any other exit, or no JSON where one is due).
     */
    outcome: 'clean' | 'findings' | 'refused' | 'usageError' | 'binaryOutdated' | 'failed';
    json?: Record<string, unknown>;
    refused?: Record<string, unknown>;
    /** The stderr lines (a usage text, `refused: …`, a crash's first lines). */
    stderr: string[];
}

/** The last stdout line that parses as a JSON object, or undefined. */
function lastJsonObject(stdout: string): Record<string, unknown> | undefined {
    const lines = linesOf(stdout);
    for (let i = lines.length - 1; i >= 0; i--) {
        const line = lines[i].trim();
        if (!line.startsWith('{')) { continue; }
        try {
            const value = JSON.parse(line) as unknown;
            if (value && typeof value === 'object' && !Array.isArray(value)) { return value as Record<string, unknown>; }
        } catch { /* not this line */ }
    }
    // A command that prints its report indented (`:spec-text-references --json`): the whole output is the object.
    try {
        const value = JSON.parse(stdout.trim()) as unknown;
        if (value && typeof value === 'object' && !Array.isArray(value)) { return value as Record<string, unknown>; }
    } catch { /* no JSON object */ }
    return undefined;
}

/** The answer of a document-set command run with `--json`, by its exit code and its one JSON object. */
export function readSpecJsonRun(command: SpecSyncCommand | SpecReleaseCommand, run: BinaryRun): SpecJsonRun {
    const stderr = linesOf(run.stderr);
    const json = lastJsonObject(run.stdout);
    const base = { command, exitCode: run.exitCode, stderr };
    if (run.exitCode === 2) {
        if (stderr.some((l) => /^Unknown command: /.test(l))) { return { ...base, outcome: 'binaryOutdated' }; }
        const refused = json?.refused;
        if (refused && typeof refused === 'object') { return { ...base, outcome: 'refused', refused: refused as Record<string, unknown> }; }
        // A batch pass (`:spec-normalize`) refused some documents and wrote the others: each refused entry names its
        // refusal (`renditionHoldsReview`); the run is answered with its report.
        const documents = json?.documents;
        if (Array.isArray(documents) && documents.some((d) => d && typeof d === 'object' && (d as Record<string, unknown>).refused)) {
            return { ...base, outcome: 'findings', json };
        }
        return { ...base, outcome: 'usageError' };
    }
    if ((run.exitCode === 0 || run.exitCode === 1) && json) {
        return { ...base, outcome: run.exitCode === 0 ? 'clean' : 'findings', json };
    }
    return { ...base, outcome: 'failed' };
}

/** `150 capability, 12 expectation` → {capability: 150, …}; with `nameFirst`, `covered 342, area 9` → {covered: 342, …}. */
function kindCounts(text: string, nameFirst = false): Record<string, number> {
    const out: Record<string, number> = {};
    for (const part of text.split(',').map((s) => s.trim()).filter(Boolean)) {
        const m = nameFirst ? /^(\S+) (\d+)$/.exec(part) : /^(\d+) (\S+)$/.exec(part);
        if (m) { if (nameFirst) { out[m[1]] = num(m[2]); } else { out[m[2]] = num(m[1]); } }
    }
    return out;
}
