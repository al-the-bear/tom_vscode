/**
 * The calls of tom_specs_clitool, through its one binary, `tomspecs`
 * (tom_specs_clitool/README.md § "The tomspecs binary").
 *
 * A call names its command group and the command's arguments:
 *
 * | Group | Call | tomspecs |
 * | --- | --- | --- |
 * | `codespecs` | `<args>` | `:codespecs-validate <args>` |
 * | `spec` | `<check> <args>` (+ `specRoot`) | `:spec-<check> [--spec-root d] <args>` (`validate` → `:spec-render`, `project-idea-coverage` → `:spec-idea-coverage`) |
 * | `ir` | `<sub> <args>` | `:ir-<sub> <args>` |
 *
 * vscode-free.
 */

import { runDartBinary, type BinaryRun } from './dartBinariesStatus';

/** The tomspecs command groups the extension calls. */
export type ClitoolTool = 'codespecs' | 'spec' | 'ir';

/** A tomspecs call: its group, its arguments, and the spec checks' `--spec-root`. */
export interface ClitoolCall {
    tool: ClitoolTool;
    /** For `spec` and `ir` the first argument is the check / subcommand. */
    args: string[];
    /** The spec checks' `--spec-root <dir>`. */
    specRoot?: string;
}

/* eslint-disable @typescript-eslint/naming-convention -- the keys are check and subcommand names */
/** The spec checks → tomspecs commands. */
export const SPEC_COMMANDS: Readonly<Record<string, string>> = {
    'validate': ':spec-render',
    'import-answers': ':spec-import-answers',
    // The readable rendition and its merge back (`--merge-onto <yaml> <edited> [--write]`, reading_view part *Stripped renditions*).
    'readable': ':spec-readable',
    'accept-marks': ':spec-accept-marks',
    'required-fields': ':spec-required-fields',
    'question-register': ':spec-question-register',
    'feature-register': ':spec-feature-register',
    'blueprint-coverage': ':spec-blueprint-coverage',
    'project-idea-coverage': ':spec-idea-coverage',
    'authorization': ':spec-authorization',
    'coverage': ':spec-coverage',
    // FREM filled from the document's git history (writes the document, and its rendition with --rendition).
    'fill-frem': ':spec-fill-frem',
    // A spec root's status matrix, `<spec-root>/quality/status.md` (`--dry-run` prints it, `--summary` the phase lines).
    'status': ':spec-status',
    // The document-set commands (spec_sync_cli.dart): `--json` prints one JSON object.
    'sync-report': ':spec-sync-report',
    'backfill': ':spec-backfill',
    'prefill': ':spec-prefill',
    'derive-fields': ':spec-derive-fields',
    'rename-id': ':spec-rename-id',
    // The one-time pass to canonical value Markdown (spec_normalize.dart): `--worklist <file.md>` what it leaves.
    'normalize': ':spec-normalize',
    // A document's Markdown values against the shared lint rules (spec_lint.dart; markdownlint-cli2 through npx).
    'lint': ':spec-lint',
    // The identifiers a text names in code spans, use-case extensions and REST shapes, as warnings (spec_text_references; exit 0).
    'text-references': ':spec-text-references',
    // The release commands (spec_release_cli.dart): `--json` prints one JSON object (a refusal `{"refused": …}`).
    'release-create': ':spec-release-create',
    'round-end': ':spec-round-end',
    'diff': ':spec-diff',
    'impact-set': ':spec-impact-set',
    'release-report': ':spec-release-report',
    // A release's change set (spec_change_set_cli.dart): change items added, taken, removed, dropped, moved in its PRM.
    'change-set': ':spec-change-set',
    // Another line's release taken in (spec_take_in), and replayed as a patch release or owed (spec_replay).
    'take-in': ':spec-take-in',
    'replay': ':spec-replay',
    // A release's dependency update (spec_dep_update): file, back-sync, check, write; the plan the extension applies.
    'dep-update': ':spec-dep-update',
    // The dependency double check, read-only (tomAi_checkDependencies, 10_rcy12).
    'dep-check': ':spec-dep-check',
    // The candidates sync (spec_candidates_sync): the specification's open scope as a plan for the candidates group.
    'candidates-sync': ':spec-candidates-sync',
    // The release-wide commands (release-wide-tools.ts): shared sections, a major's consolidation and baseline,
    // traces, notes and views, the defect checks, the spec root's move into the release layout.
    'sync-check': ':spec-sync-check',
    'sync-agree': ':spec-sync-agree',
    'consolidate': ':spec-consolidate',
    'major-baseline': ':spec-major-baseline',
    'trace': ':spec-trace',
    'release-notes': ':spec-release-notes',
    'release-view': ':spec-release-view',
    'derivation-check': ':spec-derivation-check',
    'suite-check': ':spec-suite-check',
    // Today's test run against the base release's frozen baseline (`quality/baseline/`), the planned inversions, the freeze.
    'regression': ':spec-regression',
    'red-green': ':spec-red-green',
    'root-migrate': ':spec-root-migrate',
    // The impact walk of a release's documents as JSON (`--documents <folder> --json --out <file>`).
    'impact-walk': ':spec-impact-walk',
    // One section's history through a release from its round reports (10_rcy11).
    'section-history': ':spec-section-history',
};

/** The IR subcommands → tomspecs commands. */
export const IR_COMMANDS: Readonly<Record<string, string>> = {
    'from-codespecs': ':ir-from-codespecs',
    'map': ':ir-map',
    'emit': ':ir-emit',
    'export': ':ir-export',
};
/* eslint-enable @typescript-eslint/naming-convention */

/** The binary every clitool call runs. */
export const CLITOOL_BINARY = 'tomspecs';

/** The binary a call runs (always tomspecs) and its argument list. */
export function clitoolInvocation(call: ClitoolCall): { binary: typeof CLITOOL_BINARY; args: string[] } {
    const specRoot = call.specRoot ? ['--spec-root', call.specRoot] : [];
    switch (call.tool) {
        case 'codespecs':
            return { binary: CLITOOL_BINARY, args: [':codespecs-validate', ...call.args] };
        case 'spec': {
            const [check, ...rest] = call.args;
            const command = SPEC_COMMANDS[check];
            if (!command) { throw new Error(`spec check ${check}: no tomspecs command for it`); }
            return { binary: CLITOOL_BINARY, args: [command, ...specRoot, ...rest] };
        }
        case 'ir': {
            const [sub, ...rest] = call.args;
            const command = IR_COMMANDS[sub];
            if (!command) { throw new Error(`ir ${sub}: no tomspecs command for it`); }
            return { binary: CLITOOL_BINARY, args: [command, ...rest] };
        }
    }
}

/** The call as a command line, for an answer: `tomspecs :ir-map --mapper …`. */
export function clitoolCommandLine(call: ClitoolCall): string {
    const { binary, args } = clitoolInvocation(call);
    return [binary, ...args].join(' ');
}

/** Run a clitool call through tomspecs. */
export function runClitool(call: ClitoolCall, options: { cwd?: string; timeoutMs: number; extensionRoot?: string; env?: NodeJS.ProcessEnv }): Promise<BinaryRun> {
    const { binary, args } = clitoolInvocation(call);
    return runDartBinary(binary, args, options);
}
