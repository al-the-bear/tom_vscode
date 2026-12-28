/**
 * Registering the `_ai` merge drivers in git, and checking them (vscimpb142c, vscimpb152aaa, mergedrv1). Git merges
 * an `_ai` file with a driver when the `_ai` repository's `.gitattributes` binds it (`merge=ai-trail`, …) and git's
 * config names the driver's command (`merge.<driver>.driver`, in the repository's config or the global one). The
 * drivers are buildkit's (utils/aiMergeDrivers.ts); the command line is the one `buildkit :merge-drivers --register`
 * writes,
 *
 *   "<buildkit>" :merge-driver <driver> %O %A %B %L %P
 *
 * with the buildkit of the build tools' lookup (the workspace's binaries layer, the PATH, the extension's bundled
 * copy; 1.103.0 or later).
 *
 * A driver's state: `missing` (git has no command), `current` (this buildkit's line), `shared` (another buildkit's
 * line for the same driver, as the al_the_bear fleet skills register it, or the same drivers' Node bundle from
 * `tom_binaries/merge_drivers/` on a host whose buildkit predates them — left as they are while their file is there),
 * `outdated` (a line whose buildkit or bundle is gone, the bundle the extension used to carry, a former extension's
 * `aiMergeDriverCli.js`), `other` (another tool's).
 *
 * vscode-free; git and buildkit run through injectable runners.
 */

import { execFileSync } from 'child_process';
import * as fs from 'fs';
import * as path from 'path';

import { AI_MERGE_DRIVER_TITLES, aiMergeDriverNames, findLayerRoot, resolveMergeDriverBuildkit, type AiMergeDriverName } from './aiMergeDrivers';

/** Runs git with `args` in `cwd`; answers stdout, throws on a non-zero exit. */
export type GitRunner = (args: string[], cwd: string) => string;

export const defaultGitRunner: GitRunner = (args, cwd) => execFileSync('git', args, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });

/** Runs a buildkit with `args` in `cwd`; throws on a non-zero exit. */
export type BuildkitRunner = (buildkit: string, args: string[], cwd: string) => void;

export const defaultBuildkitRunner: BuildkitRunner = (buildkit, args, cwd) => {
    execFileSync(buildkit, args, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], timeout: 120_000 });
};

/** The program a former extension registered (its own driver source, before vscimpb152aaa). */
const FORMER_CLI_NAME = 'aiMergeDriverCli.js';

/** The drivers' Node bundle (al_the_bear's), which a host whose buildkit predates the drivers still registers. */
const NODE_BUNDLE_FILE = 'ai_merge_drivers.cjs';

const slash = (p: string): string => p.replace(/\\/g, '/');

/** The buildkit the drivers run through for `aiRoot` (the lookup from its binaries layer); undefined when none fits. */
export function driverBuildkitFor(aiRoot: string): string | undefined {
    return resolveMergeDriverBuildkit({ workspaceRoot: findLayerRoot(aiRoot) }).binary;
}

/** The command line registered for `driver`: the one `buildkit :merge-drivers --register` writes. */
export function driverCommandLine(driver: AiMergeDriverName, buildkit: string): string {
    return `"${slash(buildkit)}" :merge-driver ${driver} %O %A %B %L %P`;
}

export interface MergeDriverOptions {
    git?: GitRunner;
    /** The buildkit the drivers run through. Default: {@link driverBuildkitFor} the `_ai` folder. */
    buildkit?: string;
}

export type DriverState = 'missing' | 'current' | 'shared' | 'outdated' | 'other';

export interface DriverStatus {
    driver: AiMergeDriverName;
    state: DriverState;
    /** The command git has, when it has one. */
    command?: string;
    /** Where it is set: `local` (the repository), `global`, `system`, … (empty when git cannot tell). */
    scope?: string;
}

export interface AiMergeDriverReport {
    /** The `_ai` folder checked. */
    aiRoot: string;
    /** The repository's top folder; undefined when `_ai` is in no git repository. */
    repoRoot?: string;
    /** The buildkit the drivers run through here; undefined when none is 1.103.0 or later. */
    buildkit?: string;
    drivers: DriverStatus[];
    /** The drivers no `merge=<driver>` line names (`<_ai>/.gitattributes`, and the repository's when `_ai` is a folder in it). */
    unboundDrivers: AiMergeDriverName[];
    /** Every driver is this buildkit's (or another buildkit's, or the same bundle from tom_binaries) and bound. */
    ok: boolean;
}

/**
 * The state of a registered command for `driver` against the expected one (`expected`: this buildkit's line;
 * undefined when no buildkit fits). A buildkit's line (`"<path>/buildkit[.exe]" :merge-driver <driver> %O %A %B %L %P`)
 * for the same driver is `shared` while that file is there (`exists`), else `outdated`. So is the Node bundle from a
 * `tom_binaries/merge_drivers/` folder (the fleet skills' registration on a host whose buildkit predates the drivers);
 * the bundle from anywhere else (the copy the extension used to carry) and a former extension's CLI are `outdated`.
 */
export function classifyDriverCommand(
    command: string | undefined, driver: AiMergeDriverName, expected: string | undefined, exists: (file: string) => boolean = fs.existsSync,
): DriverState {
    if (!command) { return 'missing'; }
    const c = command.trim();
    if (expected && c === expected) { return 'current'; }
    const buildkit = /^(?:"([^"]+)"|(\S+))\s+:merge-driver\s+(\S+)\s+%O %A %B %L %P\s*$/.exec(c);
    if (buildkit) {
        const file = buildkit[1] ?? buildkit[2];
        if (/(^|\/)buildkit(\.exe)?$/.test(slash(file))) { return buildkit[3] === driver && exists(file) ? 'shared' : 'outdated'; }
    }
    const bundle = /"([^"]*ai_merge_drivers\.cjs)"\s+(\S+)\s+%O\b/.exec(c);
    if (bundle) {
        const fromTomBinaries = /(^|\/)tom_binaries\/merge_drivers\/ai_merge_drivers\.cjs$/.test(slash(bundle[1]));
        return fromTomBinaries && bundle[2] === driver && exists(bundle[1]) ? 'shared' : 'outdated';
    }
    return c.includes(FORMER_CLI_NAME) || c.includes(NODE_BUNDLE_FILE) ? 'outdated' : 'other';
}

function gitTry(git: GitRunner, args: string[], cwd: string): string | undefined {
    try { return git(args, cwd).trim(); } catch { return undefined; }
}

/** The repository's top folder of `dir`, or undefined. */
export function repoRootOf(dir: string, git: GitRunner = defaultGitRunner): string | undefined {
    return gitTry(git, ['rev-parse', '--show-toplevel'], dir) || undefined;
}

/** The drivers a `.gitattributes` text binds (`merge=<driver>` on a rule line). */
export function boundDrivers(gitattributes: string): Set<string> {
    const out = new Set<string>();
    for (const line of gitattributes.split(/\r?\n/)) {
        const t = line.trim();
        if (!t || t.startsWith('#')) { continue; }
        for (const m of t.matchAll(/\bmerge=([A-Za-z0-9_-]+)/g)) { out.add(m[1]); }
    }
    return out;
}

/** Check the drivers for the `_ai` folder `aiRoot`. */
export function checkAiMergeDrivers(aiRoot: string, opts: MergeDriverOptions = {}): AiMergeDriverReport {
    const git = opts.git ?? defaultGitRunner;
    const buildkit = opts.buildkit ?? driverBuildkitFor(aiRoot);
    const repoRoot = fs.existsSync(aiRoot) ? repoRootOf(aiRoot, git) : undefined;
    const cwd = repoRoot ?? (fs.existsSync(aiRoot) ? aiRoot : path.dirname(aiRoot));
    const drivers = aiMergeDriverNames().map((driver): DriverStatus => {
        const scoped = gitTry(git, ['config', '--show-scope', '--get', `merge.${driver}.driver`], cwd);
        let scope: string | undefined;
        let command: string | undefined;
        if (scoped) {
            const tab = scoped.indexOf('\t');
            scope = tab >= 0 ? scoped.slice(0, tab) : undefined;
            command = tab >= 0 ? scoped.slice(tab + 1) : scoped;
        } else {
            command = gitTry(git, ['config', '--get', `merge.${driver}.driver`], cwd) || undefined;
        }
        const state = classifyDriverCommand(command, driver, buildkit ? driverCommandLine(driver, buildkit) : undefined);
        return { driver, state, ...(command ? { command } : {}), ...(scope ? { scope } : {}) };
    });
    const bound = boundDrivers(gitattributesTexts(aiRoot, repoRoot));
    const unboundDrivers = aiMergeDriverNames().filter((d) => !bound.has(d));
    return {
        aiRoot, repoRoot, ...(buildkit ? { buildkit } : {}), drivers, unboundDrivers,
        ok: drivers.every((d) => d.state === 'current' || d.state === 'shared') && !unboundDrivers.length,
    };
}

/**
 * Register buildkit's drivers: globally with `buildkit :merge-drivers --register --drivers <these>` (the registration
 * the fleet skills make, so a host keeps one set), or in the repository's config (`local`, the `_ai` repository only)
 * with the same lines. `only` limits it to some drivers. Answers the drivers written; throws when no buildkit is
 * 1.103.0 or later.
 */
export function installAiMergeDrivers(
    aiRoot: string, scope: 'local' | 'global', opts: MergeDriverOptions & { only?: AiMergeDriverName[]; runBuildkit?: BuildkitRunner } = {},
): AiMergeDriverName[] {
    const git = opts.git ?? defaultGitRunner;
    const repoRoot = repoRootOf(aiRoot, git);
    if (scope === 'local' && !repoRoot) { throw new Error(`${aiRoot} is in no git repository: register the drivers globally, or make it a repository first.`); }
    const buildkit = opts.buildkit ?? driverBuildkitFor(aiRoot);
    if (!buildkit) {
        throw new Error('The _ai merge drivers are buildkit\'s, and no buildkit 1.103.0 or later was found (the binaries layer, the PATH, the extension\'s bundled copy).');
    }
    const cwd = repoRoot ?? aiRoot;
    const drivers = opts.only ?? aiMergeDriverNames();
    if (scope === 'global') {
        (opts.runBuildkit ?? defaultBuildkitRunner)(buildkit, [':merge-drivers', '--register', '--drivers', drivers.join(',')], cwd);
        return drivers;
    }
    for (const d of drivers) {
        git(['config', '--local', `merge.${d}.name`, AI_MERGE_DRIVER_TITLES[d]], cwd);
        git(['config', '--local', `merge.${d}.driver`, driverCommandLine(d, buildkit)], cwd);
    }
    return drivers;
}

/** The `.gitattributes` rules of the `_ai` repository for the six drivers (paths relative to `_ai`). */
export const AI_GITATTRIBUTES_RULES: ReadonlyArray<{ pattern: string; driver: AiMergeDriverName }> = [
    { pattern: 'quests/*/overview.*.md', driver: 'ai-md-sections' },
    { pattern: 'quests/*/deferred.*.md', driver: 'ai-md-sections' },
    { pattern: 'quests/*/open_topics.*.md', driver: 'ai-md-sections' },
    { pattern: 'quests/*/references.*.md', driver: 'ai-md-sections' },
    { pattern: 'quests/*/short_description.*.md', driver: 'ai-md-sections' },
    { pattern: 'quests/*/quest_documentation_update.*.md', driver: 'ai-md-sections' },
    { pattern: 'quests/*/progress.*.md', driver: 'ai-md-sections' },
    { pattern: 'quests/*/memory/facts*.md', driver: 'ai-md-sections' },
    { pattern: 'quests/*/history/compacted_history.md', driver: 'ai-block-history' },
    { pattern: 'quests/*/history/sessions/*/compacted_history.md', driver: 'ai-block-history' },
    { pattern: 'quests/*/live-trail.md', driver: 'ai-trail' },
    { pattern: 'quests/*/history/sessions/*/live-trail.md', driver: 'ai-trail' },
    { pattern: 'quests/*/todos*.todo.yaml', driver: 'ai-yaml-smart' },
    { pattern: 'quests/*/config/process-state*.yaml', driver: 'ai-yaml-smart' },
    { pattern: 'quests/*/config/extension_config*.yaml', driver: 'ai-yaml-smart' },
    { pattern: 'quests/*/history/history.json', driver: 'ai-history-json' },
    { pattern: 'quests/*/history/sessions/*/history.json', driver: 'ai-history-json' },
    { pattern: 'quests/*/history/history.md', driver: 'ai-history-md' },
    { pattern: 'quests/*/history/sessions/*/history.md', driver: 'ai-history-md' },
];

/** The `.gitattributes` texts that apply to `_ai`: its own, and the repository's when that is above it. */
function gitattributesTexts(aiRoot: string, repoRoot: string | undefined): string {
    const files = [path.join(aiRoot, '.gitattributes')];
    if (repoRoot && path.resolve(repoRoot) !== path.resolve(aiRoot)) {
        try { if (fs.realpathSync(repoRoot) !== fs.realpathSync(aiRoot)) { files.push(path.join(repoRoot, '.gitattributes')); } } catch { /* gone */ }
    }
    return files.map((f) => { try { return fs.readFileSync(f, 'utf8'); } catch { return ''; } }).join('\n');
}

/**
 * Bind the drivers no `.gitattributes` binds yet: append their rules to `<_ai>/.gitattributes` (created when
 * missing; a `.gitattributes` in a folder applies to the paths below it, so this holds whether `_ai` is the
 * repository or a folder in it, and before it is a repository at all). Answers the lines added.
 */
export function bindAiMergeDrivers(aiRoot: string, repoRoot?: string): string[] {
    const file = path.join(aiRoot, '.gitattributes');
    let text = '';
    try { text = fs.readFileSync(file, 'utf8'); } catch { /* new file */ }
    const bound = boundDrivers(gitattributesTexts(aiRoot, repoRoot));
    const lines = AI_GITATTRIBUTES_RULES.filter((r) => !bound.has(r.driver)).map((r) => `${r.pattern}  merge=${r.driver}`);
    if (!lines.length) { return []; }
    const head = text ? (text.endsWith('\n') ? `${text}\n` : `${text}\n\n`) : '';
    const block = ['# The _ai merge drivers (Tom AI; registered from @T: Migrate _ai Formats or Setup New Workspace Folder).', ...lines].join('\n');
    fs.writeFileSync(file, `${head}${block}\n`, 'utf8');
    return lines;
}

/**
 * Register buildkit's drivers for `aiRoot` and bind them: `local` (the `_ai` repository only; needs one) or `global`.
 * Drivers already this buildkit's or registered by another buildkit or the tom_binaries bundle (`shared`) are left as
 * they are, so a host keeps the fleet's one set. Answers the drivers registered and the `.gitattributes` lines added.
 */
export function setUpAiMergeDrivers(
    aiRoot: string, scope: 'local' | 'global', opts: MergeDriverOptions & { runBuildkit?: BuildkitRunner } = {},
): { drivers: AiMergeDriverName[]; bound: string[] } {
    const report = checkAiMergeDrivers(aiRoot, opts);
    const only = report.drivers.filter((d) => d.state !== 'current' && d.state !== 'shared').map((d) => d.driver);
    const drivers = only.length ? installAiMergeDrivers(aiRoot, scope, { ...opts, ...(report.buildkit ? { buildkit: report.buildkit } : {}), only }) : [];
    const bound = bindAiMergeDrivers(aiRoot, repoRootOf(aiRoot, opts.git ?? defaultGitRunner));
    return { drivers, bound };
}

/** One line per driver for a report or a page. */
export function aiMergeDriverSummary(report: AiMergeDriverReport): string[] {
    const word: Record<DriverState, string> = {
        missing: 'not registered', current: "buildkit's (this host's buildkit)",
        shared: "the same drivers (another buildkit's, or the bundle from tom_binaries/merge_drivers)",
        outdated: 'an older registration (to update)', other: "another tool's",
    };
    const lines = report.drivers.map((d) => `${d.driver}: ${word[d.state]}${d.scope ? ` (${d.scope})` : ''}`);
    if (!report.buildkit) { lines.push('No buildkit 1.103.0 or later was found: the drivers run as buildkit :merge-driver.'); }
    if (!report.repoRoot) { lines.push('The _ai folder is in no git repository yet: git merges nothing there until it is one.'); }
    if (report.unboundDrivers.length) {
        lines.push(`.gitattributes binds no file to: ${report.unboundDrivers.join(', ')}.`);
    }
    return lines;
}

/**
 * The update a start-up check offers (a buildkit or the extension moved): the drivers pointing to a buildkit or
 * bundle that is gone, or to the bundle the extension used to carry, re-registered where they are set (`global` when
 * set globally, else the repository). Undefined when none is outdated.
 */
export function outdatedDriverUpdate(report: AiMergeDriverReport): { scope: 'local' | 'global'; drivers: AiMergeDriverName[] } | undefined {
    const outdated = report.drivers.filter((d) => d.state === 'outdated');
    if (!outdated.length) { return undefined; }
    const scope = outdated.some((d) => d.scope === 'global') || !report.repoRoot ? 'global' : 'local';
    return { scope, drivers: outdated.map((d) => d.driver) };
}
