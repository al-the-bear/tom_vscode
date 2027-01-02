/**
 * The weekly nature check of the quest keeper's heartbeat (aog6; plan aspect_oriented_guidelines § 2.5): every
 * `questKeeperHeartbeat.natureCheckDays` days (default 7, 0 turns it off) a heartbeat runs
 * `buildkit :check --rule natures.declared` over the projects of the quest's repositories, records the run in the
 * heartbeat's state (when, how many findings) and puts the findings into its prompt:
 *
 * - **repairable** (`natures.declared.missing`: the catalogue expects a custom nature the project's `buildkit.yaml`
 *   does not declare) — the heartbeat repairs them with the finding's own `--fix` command and commits the changed
 *   `buildkit.yaml` files with its work (`checks_and_scripts.md` § 3);
 * - **decisions** (a nature the catalogue does not know, or any other finding) — one decision todo each in the quest.
 *
 * A run with findings queues the heartbeat even when nothing else is new; a heartbeat between runs shows the last run
 * and when the next is due. Pure: the check itself comes through the heartbeat's port
 * (services/questKeeperHeartbeat.ts), the live one in services/questKeeperHeartbeatLive.ts.
 * Tested in `__tests__/heartbeatNatureCheck.test.ts` and `__tests__/questKeeperHeartbeat.test.ts`.
 */

/** The rule the heartbeat runs. */
export const NATURE_CHECK_RULE = 'natures.declared';
/** Days between two runs when the configuration names none. */
export const DEFAULT_NATURE_CHECK_DAYS = 7;

const DAY_MS = 86_400_000;

/** One finding of the rule, as the heartbeat reads it. */
export interface NatureFinding {
    /** `repair`: a command fixes it without a decision; `decide`: it needs the user. */
    kind: 'repair' | 'decide';
    /** The finding's code, e.g. `natures.declared.missing`. */
    code: string;
    /** The project, relative to the workspace folder. */
    project: string;
    /** The nature the finding is about, when it names one. */
    nature?: string;
    message: string;
    /** The command that repairs it (a repairable finding's `--fix`). */
    fix?: string;
}

/** What one run answered. */
export type NatureCheckRun =
    | { ok: true; findings: NatureFinding[]; checked: string[]; outside: string[] }
    | { ok: false; error: string; checked: string[]; outside: string[] };

/** The record of the last run, kept in the heartbeat's state. */
export interface NatureCheckRecord {
    /** When it ran (ISO). */
    at: string;
    findings: number;
    repairable: number;
    decisions: number;
    /** Why it could not run. */
    error?: string;
}

/** Whether the check is due: never run, or the last run `intervalDays` or more ago; never with an interval of 0 or less. */
export function natureCheckDue(last: NatureCheckRecord | undefined, now: Date, intervalDays: number): boolean {
    if (!(intervalDays > 0)) { return false; }
    if (!last) { return true; }
    const at = Date.parse(last.at);
    return !Number.isFinite(at) || now.getTime() - at >= intervalDays * DAY_MS;
}

/** When the next run is due after `last`. */
export function natureCheckNextDue(last: NatureCheckRecord, intervalDays: number): Date {
    return new Date(Date.parse(last.at) + intervalDays * DAY_MS);
}

/** The interval from a configured value: a number of days (0 turns it off), else the default. */
export function natureCheckDays(configured: unknown): number {
    return typeof configured === 'number' && Number.isFinite(configured) && configured >= 0 ? configured : DEFAULT_NATURE_CHECK_DAYS;
}

/**
 * The findings of `buildkit :check --json` (its record: `items[].findings[]`) for the rule: a `.missing` finding with
 * its `repeat` command is repairable, every other one a decision.
 */
export function parseNatureCheckRecord(json: string): NatureFinding[] {
    const record = JSON.parse(json) as { items?: Array<{ id?: string; scope?: { path?: string }; findings?: Array<Record<string, unknown>> }> };
    const out: NatureFinding[] = [];
    for (const item of record.items ?? []) {
        if (item.id !== NATURE_CHECK_RULE) { continue; }
        for (const f of item.findings ?? []) {
            const code = String(f.code ?? '');
            const fix = typeof f.repeat === 'string' && f.repeat.includes('--fix') ? f.repeat : undefined;
            const nature = typeof f.evidence === 'string' && f.evidence ? f.evidence : undefined;
            out.push({
                kind: code.endsWith('.missing') && fix ? 'repair' : 'decide',
                code,
                project: item.scope?.path ?? '',
                ...(nature ? { nature } : {}),
                message: String(f.message ?? ''),
                ...(fix ? { fix } : {}),
            });
        }
    }
    return out;
}

/** The record of a run, at `now`. */
export function natureCheckRecord(run: NatureCheckRun, now: Date): NatureCheckRecord {
    if (!run.ok) { return { at: now.toISOString(), findings: 0, repairable: 0, decisions: 0, error: run.error }; }
    const repairable = run.findings.filter((f) => f.kind === 'repair').length;
    return { at: now.toISOString(), findings: run.findings.length, repairable, decisions: run.findings.length - repairable };
}

/**
 * The heartbeat prompt's section: the run of this heartbeat with what to do about its findings, or the last run and
 * when the next is due, or that it is off.
 */
export function formatNatureCheck(opts: { run?: NatureCheckRun; last?: NatureCheckRecord; intervalDays: number }): string {
    const title = `**Nature check** (\`buildkit :check --rule ${NATURE_CHECK_RULE}\`, the custom natures the catalogue \`natures.catalogue.yaml\` expects${opts.intervalDays > 0 ? `, every ${opts.intervalDays} days` : ''}):`;
    const { run, last } = opts;
    if (!run) {
        if (!(opts.intervalDays > 0)) { return `${title}\n\n- off (\`questKeeperHeartbeat.natureCheckDays\` is 0).`; }
        if (!last) { return `${title}\n\n- not run yet on this host.`; }
        return `${title}\n\n- last run ${last.at}: ${last.error ? `could not run (${last.error})` : `${last.findings} finding(s)`}; next due ${natureCheckNextDue(last, opts.intervalDays).toISOString().slice(0, 10)}.`;
    }
    const scope = [
        run.checked.length ? `Checked: ${run.checked.map((r) => `\`${r}\``).join(', ')}.` : 'No repository of the quest is in this workspace folder: nothing checked.',
        ...(run.outside.length ? [`Not checked (outside this workspace folder): ${run.outside.map((r) => `\`${r}\``).join(', ')}.`] : []),
    ].join(' ');
    if (!run.ok) { return `${title} ran now and could not run: ${run.error}\n\n${scope}\n\nSay so in the report; it runs again at the next heartbeat after ${opts.intervalDays} days.`; }
    if (run.findings.length === 0) { return `${title} ran now: no findings.\n\n${scope}`; }
    const repair = run.findings.filter((f) => f.kind === 'repair');
    const decide = run.findings.filter((f) => f.kind === 'decide');
    const line = (f: NatureFinding) => `- \`${f.project}\`${f.nature ? ` — \`${f.nature}\`` : ''}: ${f.message}`;
    return [
        `${title} ran now: ${run.findings.length} finding(s), ${repair.length} to repair, ${decide.length} to decide.`,
        '',
        scope,
        ...(repair.length ? [
            '',
            `**Repair in this heartbeat** (${repair.length}; a command repairs each without a decision: checks_and_scripts.md § 3). Run each command from the Tom root (its paths are relative to it), run the check again for the project, and commit the changed \`buildkit.yaml\` files with this heartbeat's work, by path in their repositories. A repair that fails is undone by path and filed as a todo:`,
            '',
            ...repair.map((f) => `${line(f)}\n  \`${f.fix}\``),
        ] : []),
        ...(decide.length ? [
            '',
            `**Decide** (${decide.length}): file one decision todo in this quest for each (\`decision-needed\`, the options in its decisions), unless an open todo already covers it:`,
            '',
            ...decide.map(line),
        ] : []),
    ].join('\n');
}

/**
 * The quest's repositories (paths of the root's repos.yaml, relative to the Tom root `tomRoot`) split into those the
 * check runs over — inside the workspace folder `wsRoot`, where the catalogue sits beside `buildkit_master.yaml` — as
 * absolute paths, and those outside it (the root repository `.` among them), which it names instead.
 */
export function natureCheckPaths(tomRoot: string, wsRoot: string, repositories: readonly string[], sep = '/'): { inside: Array<{ repo: string; abs: string }>; outside: string[] } {
    const norm = (p: string): string => p.replace(/[\\/]+$/, '');
    const ws = norm(wsRoot);
    const inside: Array<{ repo: string; abs: string }> = [];
    const outside: string[] = [];
    for (const repo of repositories) {
        const rel = repo.replace(/\\/g, '/').replace(/^\.\/?/, '').replace(/\/+$/, '');
        const abs = rel ? `${norm(tomRoot)}${sep}${rel.split('/').join(sep)}` : norm(tomRoot);
        if (abs === ws || abs.startsWith(ws + sep)) { inside.push({ repo, abs }); } else { outside.push(repo); }
    }
    return { inside, outside };
}

/** The buildkit arguments of a run over `paths` in the workspace folder `wsRoot`. */
export function natureCheckArgs(wsRoot: string, paths: readonly string[]): string[] {
    return ['-R', wsRoot, ':check', '--rule', NATURE_CHECK_RULE, '--json', ...paths.flatMap((p) => ['--path', p])];
}
