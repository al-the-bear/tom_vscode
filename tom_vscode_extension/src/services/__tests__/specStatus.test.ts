/**
 * A spec root's status matrix (src/services/specStatus.ts, vscimpb202).
 *
 *   ST-1 the matrix reads back: the title's spec root, each phase's sentence, its documents' stages and the counts
 *        behind them (linked cells as their text, the document's file kept), the summary lines
 *   ST-2 a run's output: the file written and the summary lines
 *   ST-3 a spec root is a folder with documents/*.tomspecs.yaml and one of the process's folders; a sample with
 *        documents only is none
 *   ST-4 the run's spec root: its chat variable `spec-root` first (relative to the Tom root, or absolute; one that is
 *        no spec root says so); else the one spec root in the quest's repositories (the repository or two levels
 *        below); none or several answer why, with the candidates
 */

import test, { describe } from 'node:test';
import assert from 'node:assert/strict';
import * as path from 'path';

import { findSpecRoot, isSpecRoot, parseSpecStatusMarkdown, readSpecStatusOutput, type SpecRootProbe } from '../specStatus.js';

const MATRIX = `# Specification status — tom_uam/tom_specs

Written by \`tomspecs :spec-status\`; derived each time from the documents, the step folders and the gate reports.

## Phase 2

0 of 1 document(s) accepted. Latest gate reports: G2 fail 2026-11-07 (28/31).

| Document | Status | Draft | Review | Verify | Accepted | Notes |
| --- | --- | --- | --- | --- | --- | --- |
| SBP | VERIFY | ✅ | ✅ | 🔄 | — | 19795 set finding(s) |

| Document | Questions | Comments | Marks | Schema | Instance | Set | Last review round | Gate |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| [SBP](../documents/tom_uam.sbp.tomspecs.yaml) | 0 | 0 | 0 | 0 | 0 | 19795 | [W3_04_Final](../phase3_detailed_specifications/W3_04_Final) | [G2 fail 2026-11-07 (28/31)](../quality/evidence/gates/G2.md) |

## Phase 3

0 of 2 document(s) accepted. No gate of this phase has run.

| Document | Status | Draft | Review | Verify | Accepted | Notes |
| --- | --- | --- | --- | --- | --- | --- |
| ATS | REVIEW | ✅ | 🔄 | — | — | 77 mark(s) |
| TOM | VERIFY | ✅ | ✅ | 🔄 | — | 1 set finding(s) |

| Document | Questions | Comments | Marks | Schema | Instance | Set | Last review round | Gate |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| [ATS](../documents/tom_uam.ats.tomspecs.yaml) | 0 | 0 | 77 | 0 | 0 | 3578 | — | G3.1 — |
| [TOM](../documents/tom_uam.tom.tomspecs.yaml) | 1 | 2 | 0 | 0 | 0 | 1 | — | G3.1 — |

## Summary

\`\`\`text
Phase 2: 0/1 accepted (VERIFY 1); gates: G2 fail 2026-11-07 (28/31)
Phase 3: 0/2 accepted (REVIEW 1, VERIFY 1); gates: none run
\`\`\`
`;

/** A probe over a list of folders, each with the names in it. */
function probe(tree: Record<string, string[]>): SpecRootProbe {
    const dirs = new Set(Object.keys(tree).map((d) => path.normalize(d)));
    return {
        isDirectory: (abs) => dirs.has(path.normalize(abs)),
        list: (abs) => tree[Object.keys(tree).find((d) => path.normalize(d) === path.normalize(abs)) ?? ''] ?? [],
    };
}

const R = '/root';
const UAM = `${R}/tom_uam/tom_specs`;
const SAMPLE = `${R}/ai_build/tom_som_dart_v0`;
const TREE: Record<string, string[]> = {
    [`${R}/tom_uam`]: ['tom_specs', 'tom_uam_server', '.git'],
    [UAM]: ['documents', 'quality', 'phase2_solution_blueprint'],
    [`${UAM}/documents`]: ['tom_uam.sbp.tomspecs.yaml', 'tom_uam.rsp.tomspecs.yaml'],
    [`${UAM}/quality`]: ['status.md'],
    [`${UAM}/phase2_solution_blueprint`]: [],
    [`${R}/tom_uam/tom_uam_server`]: ['lib'],
    [`${R}/tom_uam/tom_uam_server/lib`]: [],
    [`${R}/ai_build`]: ['tom_som_dart_v0'],
    [SAMPLE]: ['documents'],
    [`${SAMPLE}/documents`]: ['meridian.tomspecs.yaml'],
};

describe('spec status', () => {
    test('SPST-1: the matrix reads back', () => {
        const r = parseSpecStatusMarkdown(MATRIX);
        assert.equal(r.specRoot, 'tom_uam/tom_specs');
        assert.deepEqual(r.phases.map((p) => [p.phase, p.sentence]), [
            [2, '0 of 1 document(s) accepted. Latest gate reports: G2 fail 2026-11-07 (28/31).'],
            [3, '0 of 2 document(s) accepted. No gate of this phase has run.'],
        ]);
        assert.deepEqual(r.phases[1].documents[0], { id: 'ATS', status: 'REVIEW', draft: '✅', review: '🔄', verify: '—', accepted: '—', notes: '77 mark(s)' });
        assert.deepEqual(r.phases[0].details[0], {
            id: 'SBP', file: '../documents/tom_uam.sbp.tomspecs.yaml', questions: '0', comments: '0', marks: '0', schema: '0', instance: '0', set: '19795',
            lastRound: 'W3_04_Final', gate: 'G2 fail 2026-11-07 (28/31)',
        });
        assert.equal(r.phases[1].details[1].questions, '1');
        assert.deepEqual(r.summary, ['Phase 2: 0/1 accepted (VERIFY 1); gates: G2 fail 2026-11-07 (28/31)', 'Phase 3: 0/2 accepted (REVIEW 1, VERIFY 1); gates: none run']);
        assert.deepEqual(parseSpecStatusMarkdown(''), { specRoot: '', phases: [], summary: [] });
    });

    test('SPST-2: a run\'s output', () => {
        assert.deepEqual(readSpecStatusOutput('written   /r/quality/status.md\nPhase 2: 0/1 accepted; gates: none run\n'),
            { written: '/r/quality/status.md', summary: ['Phase 2: 0/1 accepted; gates: none run'] });
        assert.deepEqual(readSpecStatusOutput(''), { summary: [] });
    });

    test('SPST-3: what a spec root is', () => {
        const p = probe(TREE);
        assert.equal(isSpecRoot(UAM, p), true);
        assert.equal(isSpecRoot(SAMPLE, p), false, 'documents only: a sample, no spec root');
        assert.equal(isSpecRoot(`${R}/tom_uam`, p), false);
    });

    test('SPST-4: the run\'s spec root', () => {
        const p = probe(TREE);
        assert.deepEqual(findSpecRoot({ variable: 'tom_uam/tom_specs', root: R }, p), { kind: 'found', specRoot: UAM, from: 'variable' });
        assert.deepEqual(findSpecRoot({ variable: UAM, root: R }, p), { kind: 'found', specRoot: UAM, from: 'variable' }, 'absolute');
        const wrong = findSpecRoot({ variable: 'ai_build/tom_som_dart_v0', root: R }, p);
        assert.equal(wrong.kind, 'none');
        assert.match((wrong as { reason: string }).reason, /is no spec root/);
        assert.deepEqual(findSpecRoot({ repositories: ['ai_build', 'tom_uam'], root: R }, p), { kind: 'found', specRoot: UAM, from: 'repositories' });
        const none = findSpecRoot({ repositories: ['ai_build'], root: R }, p);
        assert.deepEqual([none.kind, (none as { candidates: string[] }).candidates], ['none', []]);
        assert.match((none as { reason: string }).reason, /No spec root/);
        const two = probe({ ...TREE, [`${R}/other`]: ['documents', 'checks'], [`${R}/other/documents`]: ['x.tomspecs.yaml'], [`${R}/other/checks`]: [] });
        const several = findSpecRoot({ repositories: ['tom_uam', 'other'], root: R }, two);
        assert.deepEqual([several.kind, (several as { candidates: string[] }).candidates], ['none', [UAM, `${R}/other`]]);
        assert.match((several as { reason: string }).reason, /Several spec roots/);
        assert.equal(findSpecRoot({ root: R }, p).kind, 'none', 'no repositories');
    });
});
