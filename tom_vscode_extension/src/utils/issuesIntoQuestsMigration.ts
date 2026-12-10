/**
 * The `_ai` format migration step `issues-into-quests` (build_tom issues_in_quests.md § 8): the issues of the old
 * layout — the issue and tests repositories `issuekit: issue_tracking:` of the workspace's `buildkit_master.yaml`
 * names — move into their quests through `issuekit :migrate-issues`, which ends by writing `migrated: <date>` under
 * `issue_tracking:` and the report `_ai/workspaces/<workspace>.issues_migration.<yyyymmdd>.md`.
 *
 * - **When:** only while `issue_tracking:` has no `migrated:` entry; without `issue_tracking:` (or with `migrated:`)
 *   the step lists nothing.
 * - **Dry run:** with a runner, `issuekit :migrate-issues --dry-run` and its summary; without one (or when the dry
 *   run cannot run), the line that the migration will run.
 * - **Apply:** `issuekit :migrate-issues`, its summary recorded as changes.
 * - **Never a problem:** a missing issuekit, a missing GitHub token or a failed run is a note. The format stamp is
 *   not held back for it: issuekit runs the migration itself before its first command that works on issues.
 *
 * The runner is the caller's (the extension resolves issuekit as a build tool, services/buildTools.ts, and runs it
 * in the workspace root). Pure apart from reading `buildkit_master.yaml`.
 */

/* eslint-disable @typescript-eslint/naming-convention -- `issue_tracking`: buildkit_master.yaml's key */

import * as fs from 'fs';
import * as path from 'path';
import { parse as parseYaml } from 'yaml';

/** What a run of issuekit answers: whether it succeeded, what it printed, whether there was no issuekit at all. */
export interface IssuekitRunResult {
    ok: boolean;
    output: string;
    /** No issuekit binary was found. */
    missing?: boolean;
}

/** Runs issuekit with `args` in the workspace root (synchronously). */
export type IssuekitRunner = (args: string[]) => IssuekitRunResult;

export interface IssuesIntoQuestsContext {
    /** The workspace folder holding `buildkit_master.yaml`; undefined: the step lists nothing. */
    workspaceRoot?: string;
    apply: boolean;
    runIssuekit?: IssuekitRunner;
    change(detail: string): void;
    note(detail: string): void;
}

/** The command the step runs. */
export const MIGRATE_ISSUES_ARGS: readonly string[] = [':migrate-issues'];

/** Whether `buildkit_master.yaml` in `workspaceRoot` has `issuekit: issue_tracking:` without `migrated:`. */
export function issuesMigrationPending(workspaceRoot: string | undefined): boolean {
    if (!workspaceRoot) { return false; }
    let doc: unknown;
    try { doc = parseYaml(fs.readFileSync(path.join(workspaceRoot, 'buildkit_master.yaml'), 'utf8')); } catch { return false; }
    const tracking = (doc as { issuekit?: { issue_tracking?: unknown } } | null)?.issuekit?.issue_tracking;
    if (!tracking || typeof tracking !== 'object' || Array.isArray(tracking)) { return false; }
    const migrated = (tracking as Record<string, unknown>).migrated;
    return migrated === undefined || migrated === null || migrated === '';
}

/** The summary issuekit printed: from its `Issues migration` line on (with the report path), else its last lines. */
export function migrationSummaryLines(output: string): string[] {
    const lines = output.split(/\r?\n/).map((l) => l.replace(/\s+$/, '')).filter((l) => l.trim());
    const start = lines.findIndex((l) => /Issues migration/.test(l));
    return (start >= 0 ? lines.slice(start) : lines.slice(-10)).map((l) => l.replace(/^\[DRY RUN\]\s*/, ''));
}

/** Why a run did not migrate, for the note. */
function failureNote(r: IssuekitRunResult, dryRun: boolean): string {
    const tail = ' issuekit runs the migration itself before its first command that works on issues.';
    if (r.missing) { return `issuekit was not found (bridge.executables.issuekit, the binaries layer, $TOM_BINARY_PATH, PATH, the bundled copy): the old issues are not migrated yet.${tail}`; }
    const last = migrationSummaryLines(r.output).join(' ').slice(0, 400) || 'no output';
    const token = /token/i.test(r.output) ? ' It needs a GitHub token (issuekit: github_auth: of buildkit_master.yaml).' : '';
    return `issuekit :migrate-issues${dryRun ? ' --dry-run' : ''} did not run: ${last}.${token}${tail}`;
}

/** The step (see the module comment). */
export function migrateIssuesIntoQuests(ctx: IssuesIntoQuestsContext): void {
    if (!issuesMigrationPending(ctx.workspaceRoot)) { return; }
    if (!ctx.apply) {
        const dry = ctx.runIssuekit?.([...MIGRATE_ISSUES_ARGS, '--dry-run']);
        if (dry?.ok) {
            for (const line of migrationSummaryLines(dry.output)) { ctx.change(`issuekit :migrate-issues will run — ${line}`); }
            return;
        }
        ctx.change('issuekit :migrate-issues will run: the old issues of issue_tracking: move into their quests');
        if (dry) { ctx.note(failureNote(dry, true)); }
        return;
    }
    if (!ctx.runIssuekit) {
        ctx.note('issuekit :migrate-issues was not run here (no issuekit runner): issuekit runs the migration itself before its first command that works on issues.');
        return;
    }
    const r = ctx.runIssuekit([...MIGRATE_ISSUES_ARGS]);
    if (!r.ok) { ctx.note(failureNote(r, false)); return; }
    for (const line of migrationSummaryLines(r.output)) { ctx.change(`issuekit :migrate-issues — ${line}`); }
}
