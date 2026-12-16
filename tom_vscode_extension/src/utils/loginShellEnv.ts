/**
 * The login shell's environment for the processes the extension starts for agents (agentenv1): the Agent SDK's Claude
 * CLI and the shells of tomAi_runCommand / tomAi_runCommandStream.
 *
 * VS Code started from the Dock or Finder carries launchd's PATH (`/usr/bin:/bin:/usr/sbin:/sbin`), and every
 * process the extension starts inherits it: `/usr/local/bin` (Docker Desktop's `docker`, added by `path_helper` in
 * `/etc/zprofile`, login shells only), `/opt/homebrew/bin`, Flutter's `dart`, nvm's `node` are missing. VS Code's
 * terminals are login shells, so the same commands work there. This module asks the user's shell as a login shell
 * once per window (`$SHELL -ilc` printing `env -0` after a marker, with a time limit) and lays its PATH and the
 * variables it adds over the environment a spawn would get; when that fails the environment stays as it is and the
 * failure is reported once.
 *
 * The extension host's own `process.env` is never changed (other extensions share the host). Windows has no login
 * shell to ask: the environment stays as it is. vscode-free: the host configures it ({@link configureLoginShellEnv}).
 */

import { spawn } from 'child_process';

/** The marker printed before `env -0`, so a profile that writes to stdout does not reach the parse. */
const MARKER = '__TOM_LOGIN_ENV__';

/** How long the login shell may take (a slow profile); then the current environment is used. */
export const LOGIN_SHELL_TIMEOUT_MS = 10_000;

/** Variables of the login shell never laid over the spawn environment: the shell's own bookkeeping. */
const SHELL_OWN = new Set(['_', 'PWD', 'OLDPWD', 'SHLVL', 'TERM_SESSION_ID', 'PS1', 'PS2', 'ZDOTDIR_TMP']);

/** `env -0` output after the marker as variables; undefined when the marker is missing (the shell failed). */
export function parseLoginEnv(output: string): Record<string, string> | undefined {
    const at = output.indexOf(`${MARKER}\0`);
    if (at < 0) { return undefined; }
    const env: Record<string, string> = {};
    for (const entry of output.slice(at + MARKER.length + 1).split('\0')) {
        const eq = entry.indexOf('=');
        if (eq > 0) { env[entry.slice(0, eq)] = entry.slice(eq + 1); }
    }
    return env;
}

/** PATH entries of `login` first, then those of `base` it lacks (nothing the window had is lost). */
export function mergePath(login: string | undefined, base: string | undefined): string {
    const parts = [...(login ?? '').split(':'), ...(base ?? '').split(':')].filter(Boolean);
    return [...new Set(parts)].join(':');
}

/**
 * `base` with the login shell's environment laid over it: PATH merged ({@link mergePath}), and every variable the
 * login shell has that `base` lacks (NVM_DIR, TOM_BINARY_PATH, ...). A variable `base` sets keeps its value: what the
 * extension host was given wins.
 */
export function mergeLoginEnv(base: NodeJS.ProcessEnv, login: Record<string, string>): NodeJS.ProcessEnv {
    const out: NodeJS.ProcessEnv = { ...base };
    for (const [key, value] of Object.entries(login)) {
        if (SHELL_OWN.has(key) || key === 'PATH' || out[key] !== undefined) { continue; }
        out[key] = value;
    }
    out.PATH = mergePath(login.PATH, base.PATH);
    return out;
}

/** Runs the login shell; answers its stdout, or rejects (exit, timeout, no shell). */
export type LoginShellRunner = (shell: string, args: string[], timeoutMs: number) => Promise<string>;

/** The real runner: the shell as a login and interactive shell, its stdout collected, killed after the time limit. */
export const runLoginShell: LoginShellRunner = (shell, args, timeoutMs) => new Promise((resolve, reject) => {
    const child = spawn(shell, args, { stdio: ['ignore', 'pipe', 'ignore'], env: process.env });
    const chunks: Buffer[] = [];
    const timer = setTimeout(() => { child.kill('SIGKILL'); reject(new Error(`the login shell took longer than ${timeoutMs} ms`)); }, timeoutMs);
    child.stdout.on('data', (c: Buffer) => chunks.push(c));
    child.on('error', (e) => { clearTimeout(timer); reject(e); });
    child.on('close', (code) => {
        clearTimeout(timer);
        const out = Buffer.concat(chunks).toString('utf8');
        // A profile may end non-zero after `env -0` ran: the marker decides.
        if (out.includes(MARKER)) { resolve(out); } else { reject(new Error(`the login shell exited with ${code} without printing its environment`)); }
    });
});

/** What resolving the login environment needs. */
export interface LoginEnvDeps {
    platform: NodeJS.Platform;
    /** The user's shell (`$SHELL`); default `/bin/zsh` on macOS, `/bin/bash` elsewhere. */
    shell?: string;
    run: LoginShellRunner;
    timeoutMs?: number;
}

/** The login shell's environment, or why it could not be read. */
export type LoginEnvResult = { ok: true; env: Record<string, string>; shell: string } | { ok: false; reason: string };

/** Ask the user's shell as a login shell for its environment (`$SHELL -ilc "printf marker; env -0"`). */
export async function resolveLoginEnv(deps: LoginEnvDeps): Promise<LoginEnvResult> {
    if (deps.platform === 'win32') { return { ok: false, reason: 'Windows has no login shell to ask' }; }
    const shell = deps.shell || (deps.platform === 'darwin' ? '/bin/zsh' : '/bin/bash');
    try {
        const out = await deps.run(shell, ['-ilc', `printf '${MARKER}\\0'; env -0`], deps.timeoutMs ?? LOGIN_SHELL_TIMEOUT_MS);
        const env = parseLoginEnv(out);
        if (!env || !env.PATH) { return { ok: false, reason: `${shell} printed no environment` }; }
        return { ok: true, env, shell };
    } catch (e) {
        return { ok: false, reason: `${shell}: ${(e as Error).message}` };
    }
}

// ── Once per window ──

interface LoginEnvState {
    enabled: () => boolean;
    warn: (message: string) => void;
    info?: (message: string) => void;
    deps: LoginEnvDeps;
    pending?: Promise<LoginEnvResult>;
    result?: LoginEnvResult;
}

let state: LoginEnvState | undefined;

/**
 * Set up the window's resolver (the extension's activation): `enabled` reads the setting
 * (`anthropic.loginShellEnvironment`), `warn` writes to the output channel. Starts the resolve at once, so the first
 * spawn rarely waits.
 */
export function configureLoginShellEnv(opts: { enabled: () => boolean; warn: (message: string) => void; info?: (message: string) => void; deps?: Partial<LoginEnvDeps> }): void {
    state = {
        enabled: opts.enabled,
        warn: opts.warn,
        ...(opts.info ? { info: opts.info } : {}),
        deps: { platform: process.platform, shell: process.env.SHELL, run: runLoginShell, ...opts.deps },
    };
    if (opts.enabled()) { void loginEnvResult(); }
}

/** Forget the window's resolver and its result (tests). */
export function resetLoginShellEnv(): void { state = undefined; }

function loginEnvResult(): Promise<LoginEnvResult> {
    const s = state!;
    if (!s.pending) {
        s.pending = resolveLoginEnv(s.deps).then((r) => {
            s.result = r;
            if (r.ok) { s.info?.(`Agent environment: ${r.shell} as a login shell gave PATH ${r.env.PATH}; agents start with it laid over this window's PATH.`); }
            if (!r.ok) { s.warn(`Agent environment: the login shell's environment could not be read (${r.reason}); agents run with this window's environment (PATH ${process.env.PATH ?? ''}). Set anthropic.loginShellEnvironment to false to stop asking.`); }
            return r;
        });
    }
    return s.pending;
}

/**
 * The environment a process started for an agent gets: `base` (default this window's) with the login shell's laid
 * over it, once it is known; `base` itself when the setting is off, nothing is configured, or the login shell failed.
 */
export async function agentSpawnEnv(base: NodeJS.ProcessEnv = process.env): Promise<NodeJS.ProcessEnv> {
    if (!state || !state.enabled()) { return { ...base }; }
    const r = await loginEnvResult();
    return r.ok ? mergeLoginEnv(base, r.env) : { ...base };
}

/** {@link agentSpawnEnv} without waiting: the login shell's laid over `base` when it is known already, else `base`. */
export function agentSpawnEnvNow(base: NodeJS.ProcessEnv = process.env): NodeJS.ProcessEnv {
    if (!state || !state.enabled() || !state.result?.ok) { return { ...base }; }
    return mergeLoginEnv(base, state.result.env);
}

/**
 * The agent environment when the login shell's is in use (the setting on, resolved): {@link agentSpawnEnv} then;
 * undefined when it is off, not configured or failed — a caller that passes no environment of its own then leaves the
 * child to inherit as it always did (the Agent SDK bridge).
 */
export async function agentLoginEnv(base: NodeJS.ProcessEnv = process.env): Promise<NodeJS.ProcessEnv | undefined> {
    if (!state || !state.enabled()) { return undefined; }
    const r = await loginEnvResult();
    return r.ok ? mergeLoginEnv(base, r.env) : undefined;
}
