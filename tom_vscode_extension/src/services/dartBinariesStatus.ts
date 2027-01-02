/**
 * Which Dart-built binaries this window can run, on the platform it runs on:
 * `tom_bs` (DartScript: the bridge) and `tomspecs` (tom_specs_clitool's one
 * binary: the TomSpecs process checks, CodeSpecs validation and mapping), and
 * how one is run ({@link runDartBinary}).
 *
 * A VSIX carries them only for the platforms it was built with (a build
 * without a Dart SDK carries none for its host; one built on macOS has no
 * `bin/win32-x64/`). So the answer is computed here, at run time, for
 * `getCurrentPlatform()` — the same VSIX answers differently on each machine.
 *
 * A binary is available when it is
 *   - configured: `bridge.executables.<name>` (tom_bs: the executable the
 *     current bridge profile names) resolves for this platform to a file that
 *     exists — checked first, so a configured binary wins over the bundled one;
 *   - bundled: `<extension>/bin/<platform>/<name>[.exe]` exists.
 * Otherwise it is missing; a configured path that names no file is reported
 * as `configuredPath`.
 *
 * The status also lists the tom build tools the VSIX bundles as the last
 * fallback — buildkit, d4rtgen, reflectiongenerator, testkit, issuekit
 * (services/buildTools.ts) — each with where the full lookup found it:
 * configured, the binaries layer, PATH, bundled or missing. A missing build
 * tool does not open the page at activation: the tools have places of their
 * own (the workspace's layer, PATH) and most windows do not need them.
 *
 * The explanation page (`resources/dart_binaries/missing_dart_binaries.md`)
 * says what is lost and how to get the binaries; {@link fillHelpPage} fills
 * its placeholders for this platform. The command tomAi.showDartBinariesHelp
 * opens it (src/handlers/dartBinariesHelp-handler.ts).
 *
 * vscode-free.
 */

import * as fs from 'fs';
import * as path from 'path';
import { execFile, spawn } from 'child_process';
import {
    buildConfigContext,
    expandHomePath,
    getCurrentPlatform,
    resolveBundledBinary,
    resolveNamedExecutable,
    type ExecutableConfig,
    type ExecutablesConfig,
} from '../utils/executableResolver';
import { BUILD_TOOL_PURPOSE, buildToolFileName, buildToolsStatus, type BuildToolName, type BuildToolSource, type BuildToolState } from './buildTools';

/** Every Dart binary the extension can resolve (bundled or configured). */
export const DART_BINARIES = ['tom_bs', 'tomspecs', 'md_export'] as const;
export type DartBinaryName = typeof DART_BINARIES[number];
/**
 * The optional ones: reported (status page, help page) like the others, but a missing one is no warning — it
 * takes one feature away (md_export: the MD Browser's HTML / PDF export; the `.readable.md` is still written).
 */
export const OPTIONAL_DART_BINARIES: readonly DartBinaryName[] = ['md_export'];

/** The binaries a window's status reports: tom_bs and tomspecs, which it needs, and md_export, which it may lack. */
export function reportedDartBinaries(): DartBinaryName[] {
    return [...DART_BINARIES];
}

/** What each binary gives the extension, for the page and the Status Page. */
export const DART_BINARY_FEATURE: Record<DartBinaryName, string> = {
    tom_bs: 'DartScript', // eslint-disable-line @typescript-eslint/naming-convention -- the binary's name
    tomspecs: 'TomSpecs process checks, CodeSpecs validation and mapping',
    md_export: 'the MD Browser\'s HTML and PDF export (optional)', // eslint-disable-line @typescript-eslint/naming-convention -- the binary's name
};

export const HELP_COMMAND = 'tomAi.showDartBinariesHelp';
/** The `help` value tools put in an answer about a missing binary. */
export const HELP_HINT = `Run command ${HELP_COMMAND}`;

/** The extension root: this file is out/services/ (the window's extensionPath replaces it at activation). */
let defaultRoot = path.resolve(__dirname, '..', '..');

/** The extension root the `current…` lookups read (context.extensionPath at activation; a fake one in a test). */
export function setDartBinariesExtensionRoot(root: string): void {
    defaultRoot = root;
}

/** The extension root the `current…` lookups read now. */
export function dartBinariesExtensionRoot(): string {
    return defaultRoot;
}

/** The page template inside the extension. */
export const HELP_PAGE_TEMPLATE = path.join('resources', 'dart_binaries', 'missing_dart_binaries.md');

export type DartBinarySource = 'configured' | 'bundled' | 'missing';

export interface DartBinaryState {
    name: DartBinaryName;
    source: DartBinarySource;
    /** The file that runs (configured or bundled); absent when missing. */
    path?: string;
    /** A configured path for this platform that names no file. */
    configuredPath?: string;
}

export interface DartBinariesStatus {
    /** VS Code's platform naming: darwin-arm64, win32-x64, … */
    platform: string;
    binaries: DartBinaryState[];
    /** The names of the missing binaries a window needs, in reportedDartBinaries() order (an optional one is not listed). */
    missing: DartBinaryName[];
    /** The optional binaries that are missing (no warning: OPTIONAL_DART_BINARIES). */
    optionalMissing: DartBinaryName[];
    /** The tom build tools (buildkit, d4rtgen, reflectiongenerator, testkit, issuekit) and where each was found. */
    buildTools: BuildToolState[];
}

/** The configuration the lookup reads (the `bridge` section of tom_vscode_extension.json). */
export interface DartBinariesConfig {
    executables?: ExecutablesConfig;
    binaryPath?: ExecutableConfig;
    workspaceRoot?: string;
    /** The executable the current bridge profile names (default `tom_bs`). */
    bridgeExecutable?: string;
}

export function binaryFileName(name: DartBinaryName, platform: string = getCurrentPlatform()): string {
    return platform.startsWith('win32') ? `${name}.exe` : name;
}

/** One binary, for this platform: configured first, then bundled. */
export function resolveDartBinary(name: DartBinaryName, extensionRoot: string, config: DartBinariesConfig = {}): DartBinaryState {
    const fileName = binaryFileName(name);
    const bundled = resolveBundledBinary(fileName, extensionRoot);
    const executableName = name === 'tom_bs' ? (config.bridgeExecutable || 'tom_bs') : name;
    let configuredPath: string | undefined;
    if (config.executables?.[executableName]) {
        const ctx = buildConfigContext(config.binaryPath, config.workspaceRoot, extensionRoot);
        const resolved = resolveNamedExecutable(executableName, config.executables, ctx);
        // A bare name is a request for the bundled binary (resolveNamedExecutable already tried it).
        if (resolved && path.dirname(resolved) !== '.' && resolved !== bundled) {
            const file = expandHomePath(resolved);
            if (isFile(file)) { return { name, source: 'configured', path: file }; }
            configuredPath = file;
        }
    }
    if (bundled) { return { name, source: 'bundled', path: bundled, ...(configuredPath ? { configuredPath } : {}) }; }
    return { name, source: 'missing', ...(configuredPath ? { configuredPath } : {}) };
}

export function dartBinariesStatus(extensionRoot: string, config: DartBinariesConfig = {}, env: NodeJS.ProcessEnv = process.env): DartBinariesStatus {
    const binaries = reportedDartBinaries().map((name) => resolveDartBinary(name, extensionRoot, config));
    return {
        platform: getCurrentPlatform(),
        binaries,
        missing: binaries.filter((b) => b.source === 'missing' && !OPTIONAL_DART_BINARIES.includes(b.name)).map((b) => b.name),
        optionalMissing: binaries.filter((b) => b.source === 'missing' && OPTIONAL_DART_BINARIES.includes(b.name)).map((b) => b.name),
        buildTools: buildToolsStatus(config.workspaceRoot ?? '', config, extensionRoot, env),
    };
}

/** The short form windows report (heartbeat, tomAi_getWorkspaceInfo): each binary's source, and what is missing. */
export interface DartBinariesSummary {
    platform: string;
    binaries: Partial<Record<DartBinaryName, DartBinarySource>>;
    missing: DartBinaryName[];
    /** Where each tom build tool was found (configured, layer, path, bundled, missing). */
    buildTools: Record<BuildToolName, BuildToolSource>;
}

export function summarizeDartBinaries(status: DartBinariesStatus): DartBinariesSummary {
    const binaries: Partial<Record<DartBinaryName, DartBinarySource>> = {};
    for (const b of status.binaries) { binaries[b.name] = b.source; }
    const buildTools = {} as Record<BuildToolName, BuildToolSource>;
    for (const t of status.buildTools ?? []) { buildTools[t.name] = t.source; }
    return { platform: status.platform, binaries, missing: status.missing, buildTools };
}

function isFile(p: string): boolean {
    try { return fs.statSync(p).isFile(); } catch { return false; }
}

// ── The configuration source (set by the extension at activation) ─────────────

let configSource: () => DartBinariesConfig = () => ({});
let filledPagePath: string | undefined;

/** Where the extension reads the `bridge` configuration from; set at activation. */
export function setDartBinariesConfigSource(source: () => DartBinariesConfig): void {
    configSource = source;
}

/** The `bridge` configuration of this window, read now ({} when unreadable). */
export function currentDartBinariesConfig(): DartBinariesConfig {
    try { return configSource(); } catch { return {}; }
}

/** The status for this window, read now (the configuration may have changed). */
export function currentDartBinariesStatus(extensionRoot: string = defaultRoot): DartBinariesStatus {
    let config: DartBinariesConfig = {};
    try { config = configSource(); } catch { /* an unreadable config configures nothing */ }
    return dartBinariesStatus(extensionRoot, config);
}

/** One binary for this window, read now. */
export function currentDartBinary(name: DartBinaryName, extensionRoot: string = defaultRoot): DartBinaryState {
    let config: DartBinariesConfig = {};
    try { config = configSource(); } catch { /* an unreadable config configures nothing */ }
    return resolveDartBinary(name, extensionRoot, config);
}

/** The filled page, once the extension has written it (src/handlers/dartBinariesHelp-handler.ts). */
export function setFilledHelpPagePath(file: string): void {
    filledPagePath = file;
}

/** What a tool answer about a missing binary carries: the command and the page to read. */
export function dartBinariesHelp(extensionRoot: string = defaultRoot): { help: string; page: string } {
    return { help: HELP_HINT, page: filledPagePath ?? path.join(extensionRoot, HELP_PAGE_TEMPLATE) };
}

// ── The once-per-build-and-platform rule ──────────────────────────────────────

/** The key the page is remembered under: one per extension build and platform. */
export function helpPageKey(build: { commit?: string; builtAt: string } | undefined, platform: string): string {
    return `${build?.commit ?? 'unknown'}@${build?.builtAt ?? 'unknown'}|${platform}`;
}

/** Whether the page opens at activation: something is missing and this build has not shown it on this platform. */
export function shouldOpenHelpPage(status: DartBinariesStatus, shown: ReadonlyArray<string> | undefined, key: string): boolean {
    return status.missing.length > 0 && !(shown ?? []).includes(key);
}

/** The remembered keys after showing the page under `key` (the last 20 kept). */
export function rememberHelpPage(shown: ReadonlyArray<string> | undefined, key: string): string[] {
    return [...(shown ?? []).filter((k) => k !== key), key].slice(-20);
}

// ── The page ──────────────────────────────────────────────────────────────────

const SOURCE_LABEL: Record<DartBinarySource, string> = {
    configured: 'configured',
    bundled: 'bundled',
    missing: '**missing**',
};

/** How the page and the Status Page name where a build tool was found. */
export const BUILD_TOOL_SOURCE_LABEL: Record<BuildToolSource, string> = {
    configured: 'configured',
    layer: 'the binaries layer',
    path: 'PATH',
    bundled: 'bundled',
    missing: '**missing**',
};

/**
 * Fill the page's placeholders: `{{platform}}`, `{{missing}}` (the missing
 * binaries and what they give, or "none"), `{{statusTable}}` (a Markdown
 * table of the binaries), `{{buildToolsTable}}` (the build tools and where
 * each was found) and `{{binDir}}` (this platform's folder in the installed
 * extension).
 */
export function fillHelpPage(template: string, status: DartBinariesStatus, extensionRoot: string): string {
    const missing = status.missing.length === 0
        ? 'none — every binary is available on this platform'
        : joinAnd(status.missing.map((n) => `\`${binaryFileName(n, status.platform)}\` (${DART_BINARY_FEATURE[n]})`));
    const rows = status.binaries.map((b) => {
        const where = b.path ? `\`${b.path}\`` : b.configuredPath ? `configured as \`${b.configuredPath}\`, which does not exist` : '—';
        return `| \`${binaryFileName(b.name, status.platform)}\` | ${DART_BINARY_FEATURE[b.name]} | ${SOURCE_LABEL[b.source]} | ${where} |`;
    });
    const table = ['| Binary | Gives | Status | File |', '| --- | --- | --- | --- |', ...rows].join('\n');
    const toolRows = (status.buildTools ?? []).map((t) =>
        `| \`${buildToolFileName(t.name, status.platform)}\` | ${BUILD_TOOL_PURPOSE[t.name]} | ${BUILD_TOOL_SOURCE_LABEL[t.source]} | ${t.path ? `\`${t.path}\`` : '—'} |`);
    const toolsTable = ['| Tool | For | Found | File |', '| --- | --- | --- | --- |', ...toolRows].join('\n');
    return template
        .replace(/\{\{buildToolsTable\}\}/g, toolsTable)
        .replace(/\{\{platform\}\}/g, status.platform)
        .replace(/\{\{missing\}\}/g, missing)
        .replace(/\{\{statusTable\}\}/g, table)
        .replace(/\{\{binDir\}\}/g, path.join(extensionRoot, 'bin', status.platform));
}

/** `a`, `a and b`, `a, b and c`. */
function joinAnd(items: string[]): string {
    return items.length <= 2 ? items.join(' and ') : `${items.slice(0, -1).join(', ')} and ${items[items.length - 1]}`;
}

// ── Running a binary ──────────────────────────────────────────────────────────

/** A binary that is neither configured nor bundled for this platform; `expected` is where the bundled one would be. */
export class DartBinaryMissing extends Error {
    constructor(readonly binary: DartBinaryName, readonly expected: string, readonly platform: string = getCurrentPlatform()) {
        super(`${binary} (${DART_BINARY_FEATURE[binary]}) is not available on ${platform}: it is not bundled with this extension `
            + `(expected at ${expected}) and none is configured (\`bridge.executables.${binary}\` in .tom/tom_vscode_extension.json). `
            + `How to get or configure it: ${dartBinariesHelp().page} (command ${HELP_COMMAND}).`);
    }
}

/** A binary run that was stopped because it exceeded its time limit (`timeoutMs`). */
export class BinaryRunTimedOut extends Error {
    constructor(readonly label: string, readonly timeoutMs: number) {
        super(`${label} did not finish within ${Math.round(timeoutMs / 1000)} s and was stopped.`);
        this.name = 'BinaryRunTimedOut';
    }
}

/** A binary's exit code and both streams. */
export interface BinaryRun {
    exitCode: number;
    stdout: string;
    stderr: string;
}

/** Run the file `binary` with `args`; a non-zero exit is a result, a spawn failure, timeout or signal a rejection naming `label`. */
export function runBinaryFile(binary: string, args: string[], label: string, options: { cwd?: string; timeoutMs: number; env?: NodeJS.ProcessEnv }): Promise<BinaryRun> {
    return new Promise((resolve, reject) => {
        execFile(binary, args, { maxBuffer: 256 << 20, timeout: options.timeoutMs, ...(options.cwd ? { cwd: options.cwd } : {}), ...(options.env ? { env: options.env } : {}) }, (error, stdout, stderr) => {
            const code = (error as NodeJS.ErrnoException & { code?: unknown } | null)?.code;
            if (error && typeof code !== 'number') {
                // execFile's own timeout kills the process (`killed`, a signal): say so, so a caller can answer timedOut.
                const stopped = error as Error & { killed?: boolean; signal?: string | null };
                reject(stopped.killed && stopped.signal ? new BinaryRunTimedOut(label, options.timeoutMs) : new Error(`${label} did not run to completion: ${error.message}`));
                return;
            }
            resolve({ exitCode: typeof code === 'number' ? code : 0, stdout, stderr });
        });
    });
}

/** A binary run that was stopped because its caller cancelled it (an AbortSignal). */
export class BinaryRunCancelled extends Error {
    constructor(readonly label: string) {
        super(`${label} was cancelled and stopped.`);
        this.name = 'BinaryRunCancelled';
    }
}

/** How long a stopped process gets after SIGTERM before SIGKILL. */
const KILL_GRACE_MS = 5_000;

/**
 * Run the file `binary` with `args` like {@link runBinaryFile}, its stderr read line by line as it comes (`onStderrLine`)
 * and stoppable by `signal`. A timeout rejects with {@link BinaryRunTimedOut}, a cancel with {@link BinaryRunCancelled};
 * either only once the process has exited (SIGTERM, SIGKILL after a grace), so a caller may undo what it wrote.
 */
export function runBinaryFileStreaming(binary: string, args: string[], label: string, options: {
    cwd?: string; timeoutMs: number; env?: NodeJS.ProcessEnv; signal?: AbortSignal; onStderrLine?: (line: string) => void;
}): Promise<BinaryRun> {
    return new Promise((resolve, reject) => {
        if (options.signal?.aborted) { reject(new BinaryRunCancelled(label)); return; }
        let child: ReturnType<typeof spawn>;
        try {
            child = spawn(binary, args, { ...(options.cwd ? { cwd: options.cwd } : {}), ...(options.env ? { env: options.env } : {}), stdio: ['ignore', 'pipe', 'pipe'] });
        } catch (e) { reject(new Error(`${label} did not run to completion: ${(e as Error).message}`)); return; }
        const out: Buffer[] = [];
        const err: Buffer[] = [];
        let pending = '';
        let stopped: Error | undefined;
        let settled = false;
        let abandon: ReturnType<typeof setTimeout> | undefined;
        const stop = (why: Error): void => {
            if (stopped) { return; }
            stopped = why;
            child.kill('SIGTERM');
            setTimeout(() => { if (child.exitCode === null && child.signalCode === null) { child.kill('SIGKILL'); } }, KILL_GRACE_MS).unref();
            // Why: 'close' waits for stdout and stderr to close. A child the binary left behind holds them open after
            // the binary itself is gone, and the run then waited as long as that child lived (testflake1). After the
            // kill and a second grace the pipes are given up and the run ends.
            abandon = setTimeout(() => {
                if (settled) { return; }
                settled = true;
                options.signal?.removeEventListener('abort', onAbort);
                child.stdout?.destroy();
                child.stderr?.destroy();
                reject(why);
            }, 2 * KILL_GRACE_MS);
        };
        const timer = setTimeout(() => stop(new BinaryRunTimedOut(label, options.timeoutMs)), options.timeoutMs);
        const onAbort = (): void => stop(new BinaryRunCancelled(label));
        options.signal?.addEventListener('abort', onAbort, { once: true });
        child.stdout?.on('data', (b: Buffer) => { out.push(b); });
        child.stderr?.on('data', (b: Buffer) => {
            err.push(b);
            if (!options.onStderrLine) { return; }
            pending += b.toString('utf8');
            const lines = pending.split(/\r?\n/);
            pending = lines.pop() ?? '';
            for (const l of lines) { options.onStderrLine(l); }
        });
        child.on('error', (e) => {
            clearTimeout(timer);
            if (abandon) { clearTimeout(abandon); }
            options.signal?.removeEventListener('abort', onAbort);
            if (settled) { return; }
            settled = true;
            reject(new Error(`${label} did not run to completion: ${e.message}`));
        });
        child.on('close', (code, sig) => {
            clearTimeout(timer);
            if (abandon) { clearTimeout(abandon); }
            if (settled) { return; }
            settled = true;
            options.signal?.removeEventListener('abort', onAbort);
            if (pending && options.onStderrLine) { options.onStderrLine(pending); }
            if (stopped) { reject(stopped); return; }
            if (code === null) { reject(new Error(`${label} did not run to completion: stopped by ${sig ?? 'a signal'}`)); return; }
            resolve({ exitCode: code, stdout: Buffer.concat(out).toString('utf8'), stderr: Buffer.concat(err).toString('utf8') });
        });
    });
}

/** {@link runDartBinary} with {@link runBinaryFileStreaming}: stderr line by line, stoppable by `signal`. */
export function runDartBinaryStreaming(name: DartBinaryName, args: string[], options: {
    cwd?: string; timeoutMs: number; extensionRoot?: string; env?: NodeJS.ProcessEnv; signal?: AbortSignal; onStderrLine?: (line: string) => void;
}): Promise<BinaryRun> {
    const root = options.extensionRoot ?? defaultRoot;
    const found = currentDartBinary(name, root);
    if (!found.path) {
        return Promise.reject(new DartBinaryMissing(name, path.join(root, 'bin', getCurrentPlatform(), binaryFileName(name))));
    }
    return runBinaryFileStreaming(found.path, args, name, options);
}

/**
 * Run the Dart binary `name` of this window (configured, else bundled) with
 * `args`; throws {@link DartBinaryMissing} when the platform has none.
 */
export function runDartBinary(name: DartBinaryName, args: string[], options: { cwd?: string; timeoutMs: number; extensionRoot?: string; env?: NodeJS.ProcessEnv }): Promise<BinaryRun> {
    const root = options.extensionRoot ?? defaultRoot;
    const found = currentDartBinary(name, root);
    if (!found.path) {
        return Promise.reject(new DartBinaryMissing(name, path.join(root, 'bin', getCurrentPlatform(), binaryFileName(name))));
    }
    return runBinaryFile(found.path, args, name, options);
}
