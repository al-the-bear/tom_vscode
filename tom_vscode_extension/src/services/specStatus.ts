/**
 * A spec root's status matrix (`tomspecs :spec-status`, tom_specs_clitool's spec_status.dart): every document of the
 * spec root in the document quality sequence (draft, review, verification, accepted) and the gates of each phase,
 * derived each run from the documents, the step folders and the gate reports; written to
 * `<spec-root>/quality/status.md`, or printed with `--dry-run`. The Process status editor
 * (handlers/processStatus-handler.ts) and the tool `tomAi_specStatus` use it.
 *
 * Here: where a run's spec root is ({@link findSpecRoot}), how the matrix reads back as data
 * ({@link parseSpecStatusMarkdown}), and the run of the bundled binary ({@link runSpecStatus}). The parsing and the
 * search are pure; the run goes through runClitool.
 */

import * as path from 'path';
import { runSpecChecks } from './spec-checks';
import type { BinaryRun } from './dartBinariesStatus';

/** The matrix's file under the spec root. */
export const SPEC_STATUS_FILE = path.join('quality', 'status.md');

/** The chat variable of a run that names its spec root (workspace-relative or absolute). */
export const SPEC_ROOT_VARIABLE = 'spec-root';

/** One document's row of the matrix's first table. */
export interface SpecStatusDocument {
    id: string;
    /** DRAFT, REVIEW, VERIFY, ACCEPTED. */
    status: string;
    draft: string;
    review: string;
    verify: string;
    accepted: string;
    notes: string;
}

/** One document's row of the matrix's second table: the counts behind its status. */
export interface SpecStatusDetail {
    id: string;
    /** The document's file as the matrix links it (relative to `quality/status.md`). */
    file?: string;
    questions: string;
    comments: string;
    marks: string;
    schema: string;
    instance: string;
    set: string;
    lastRound: string;
    gate: string;
}

export interface SpecStatusPhase {
    phase: number;
    /** The sentence under the phase heading: `0 of 12 document(s) accepted. …`. */
    sentence: string;
    documents: SpecStatusDocument[];
    details: SpecStatusDetail[];
}

export interface SpecStatusReport {
    /** The spec root the matrix names in its title. */
    specRoot: string;
    phases: SpecStatusPhase[];
    /** The summary, one line per phase (the lines a commit message carries). */
    summary: string[];
}

/** A Markdown table row's cells (the outer pipes dropped); escaped pipes are not used by the matrix. */
function cells(line: string): string[] {
    return line.trim().replace(/^\|/, '').replace(/\|$/, '').split('|').map((c) => c.trim());
}

/** `[text](target)` → its text and target; plain text as it is. */
function linked(cell: string): { text: string; target?: string } {
    const m = /^\[([^\]]*)\]\(([^)]*)\)$/.exec(cell);
    return m ? { text: m[1], target: m[2] } : { text: cell };
}

/** The matrix as data, read from its Markdown (what `--dry-run` prints and `quality/status.md` holds). */
export function parseSpecStatusMarkdown(markdown: string): SpecStatusReport {
    const lines = markdown.replace(/\r\n?/g, '\n').split('\n');
    const report: SpecStatusReport = { specRoot: '', phases: [], summary: [] };
    let phase: SpecStatusPhase | undefined;
    let table: 'documents' | 'details' | undefined;
    let inSummary = false;
    let inFence = false;
    for (const line of lines) {
        const title = /^# Specification status — (.+)$/.exec(line);
        if (title) { report.specRoot = title[1].trim(); continue; }
        const heading = /^## Phase (\d+)\s*$/.exec(line);
        if (heading) {
            phase = { phase: Number(heading[1]), sentence: '', documents: [], details: [] };
            report.phases.push(phase);
            table = undefined;
            inSummary = false;
            continue;
        }
        if (/^## Summary\s*$/.test(line)) { phase = undefined; table = undefined; inSummary = true; continue; }
        if (inSummary) {
            if (line.startsWith('```')) { inFence = !inFence; continue; }
            if (inFence && line.trim()) { report.summary.push(line.trim()); }
            continue;
        }
        if (!phase) { continue; }
        if (line.startsWith('|')) {
            const c = cells(line);
            if (c[0] === 'Document') { table = c[1] === 'Status' ? 'documents' : 'details'; continue; }
            if (/^-+$/.test(c[0])) { continue; }
            if (table === 'documents' && c.length >= 7) {
                phase.documents.push({ id: c[0], status: c[1], draft: c[2], review: c[3], verify: c[4], accepted: c[5], notes: c[6] });
            } else if (table === 'details' && c.length >= 9) {
                const doc = linked(c[0]);
                phase.details.push({
                    id: doc.text, ...(doc.target ? { file: doc.target } : {}),
                    questions: c[1], comments: c[2], marks: c[3], schema: c[4], instance: c[5], set: c[6],
                    lastRound: linked(c[7]).text, gate: linked(c[8]).text,
                });
            }
            continue;
        }
        table = undefined;
        if (line.trim() && !phase.sentence) { phase.sentence = line.trim(); }
    }
    return report;
}

/** What a run of `:spec-status` printed: the file it wrote and the summary lines. */
export function readSpecStatusOutput(stdout: string): { written?: string; summary: string[] } {
    const out: { written?: string; summary: string[] } = { summary: [] };
    for (const line of stdout.replace(/\r\n?/g, '\n').split('\n')) {
        const written = /^written\s+(.+)$/.exec(line);
        if (written) { out.written = written[1].trim(); continue; }
        if (/^Phase \d+: /.test(line)) { out.summary.push(line.trim()); }
    }
    return out;
}

/** What {@link findSpecRoot} reads of the file system. */
export interface SpecRootProbe {
    isDirectory(abs: string): boolean;
    /** The names in a folder; [] when it cannot be read. */
    list(abs: string): string[];
}

/** Folders that make a folder with specification documents a spec root of the tom_specs process (not a sample). */
const SPEC_ROOT_MARKERS = ['quality', 'checks', 'changes', 'phase1_project_idea', 'phase2_solution_blueprint', 'phase3_detailed_specifications'];

/** Whether `abs` is a spec root: `documents/` with a `*.tomspecs.yaml`, and one of the process's own folders. */
export function isSpecRoot(abs: string, probe: SpecRootProbe): boolean {
    const docs = path.join(abs, 'documents');
    const hasDocs = probe.isDirectory(docs) && probe.list(docs).some((n) => n.endsWith('.tomspecs.yaml'));
    return hasDocs && SPEC_ROOT_MARKERS.some((m) => probe.isDirectory(path.join(abs, m)));
}

export type SpecRootFinding =
    | { kind: 'found'; specRoot: string; from: 'variable' | 'repositories' }
    | { kind: 'none'; reason: string; candidates: string[] };

/**
 * A run's spec root: the run's chat variable `spec-root` when set (relative to the Tom root, or absolute), else the
 * one spec root among the quest's repositories (`quest.yaml`, relative to the Tom root) — the repository itself or a
 * folder up to two levels below it ({@link isSpecRoot}). None, or several, answer why, with the candidates.
 */
export function findSpecRoot(input: { variable?: string; repositories?: readonly string[]; root: string }, probe: SpecRootProbe): SpecRootFinding {
    const variable = input.variable?.trim();
    if (variable) {
        const abs = path.isAbsolute(variable) ? variable : path.join(input.root, variable);
        return isSpecRoot(abs, probe)
            ? { kind: 'found', specRoot: abs, from: 'variable' }
            : { kind: 'none', reason: `The run's \`${SPEC_ROOT_VARIABLE}\` (${variable}) is no spec root: it needs documents/*.tomspecs.yaml and the process's folders.`, candidates: [] };
    }
    const found: string[] = [];
    const visit = (abs: string, depth: number): void => {
        if (isSpecRoot(abs, probe)) { found.push(abs); return; }
        if (depth >= 2) { return; }
        for (const name of probe.list(abs)) {
            if (name.startsWith('.') || name === 'node_modules' || name === 'build') { continue; }
            const child = path.join(abs, name);
            if (probe.isDirectory(child)) { visit(child, depth + 1); }
        }
    };
    for (const repo of input.repositories ?? []) {
        const abs = path.join(input.root, repo);
        if (probe.isDirectory(abs)) { visit(abs, 0); }
    }
    const unique = [...new Set(found)];
    if (unique.length === 1) { return { kind: 'found', specRoot: unique[0], from: 'repositories' }; }
    return unique.length === 0
        ? { kind: 'none', reason: `No spec root in the quest's repositories; set the run's \`${SPEC_ROOT_VARIABLE}\` to name one.`, candidates: [] }
        : { kind: 'none', reason: `Several spec roots in the quest's repositories; set the run's \`${SPEC_ROOT_VARIABLE}\` to the one this run works on.`, candidates: unique };
}

/** Run `tomspecs :spec-status <spec-root>`: writes `quality/status.md`, or with `dryRun` prints the matrix. */
export function runSpecStatus(specRoot: string, options: { dryRun?: boolean; extensionRoot?: string } = {}): Promise<BinaryRun> {
    return runSpecChecks('status', [specRoot, ...(options.dryRun ? ['--dry-run'] : [])], { extensionRoot: options.extensionRoot });
}
