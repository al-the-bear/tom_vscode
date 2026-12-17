/**
 * Running issuekit from the extension (the `_ai` format migration step `issues-into-quests`,
 * utils/issuesIntoQuestsMigration.ts): the issuekit the build-tool lookup finds (services/buildTools.ts: configured,
 * the binaries layer, `$TOM_BINARY_PATH/<platform>`, PATH, the bundled copy), run synchronously with
 * `execFileSync` in the workspace root, with this window's environment (its GitHub token variable included).
 * {@link runIssuekitAsync} runs it without blocking the window (the issue views, collab_execution 11_cex1).
 *
 * vscode-free.
 */

import { execFile, execFileSync } from 'child_process';

import { resolveBuildTool } from './buildTools';
import { currentDartBinariesConfig, dartBinariesExtensionRoot } from './dartBinariesStatus';
import { getCurrentPlatform } from '../utils/executableResolver';
import type { IssuekitRunResult, IssuekitRunner } from '../utils/issuesIntoQuestsMigration';

/** The longest an issuekit run may take (the migration reaches GitHub). */
export const ISSUEKIT_TIMEOUT_MS = 5 * 60_000;

/** The runner for `workspaceRoot`; `exec` and `resolve` are replaced in tests. */
export function makeIssuekitRunner(
    workspaceRoot: string,
    o: {
        env?: NodeJS.ProcessEnv;
        resolve?: () => string | undefined;
        exec?: (file: string, args: string[], cwd: string, env: NodeJS.ProcessEnv) => string;
    } = {},
): IssuekitRunner {
    const env = o.env ?? process.env;
    const resolve = o.resolve ?? (() => resolveBuildTool('issuekit', workspaceRoot, currentDartBinariesConfig(), env, getCurrentPlatform(), dartBinariesExtensionRoot()).path);
    const exec = o.exec ?? ((file, args, cwd, e) => execFileSync(file, args, { cwd, env: e, encoding: 'utf8', timeout: ISSUEKIT_TIMEOUT_MS, stdio: ['ignore', 'pipe', 'pipe'], maxBuffer: 16 * 1024 * 1024 }));
    return (args: string[]): IssuekitRunResult => {
        const file = resolve();
        if (!file) { return { ok: false, missing: true, output: '' }; }
        try {
            return { ok: true, output: exec(file, args, workspaceRoot, env) };
        } catch (e) {
            const err = e as { stdout?: unknown; stderr?: unknown; message?: string };
            const output = [err.stdout, err.stderr].map((x) => (x === undefined || x === null ? '' : String(x))).join('\n').trim();
            return { ok: false, output: output || String(err.message ?? e) };
        }
    };
}

/** The longest a view's issuekit run may take. */
export const ISSUEKIT_VIEW_TIMEOUT_MS = 2 * 60_000;

/**
 * Run issuekit with `args` in `workspaceRoot` without blocking the window (the issue views): the issuekit the build-tool
 * lookup finds; `missing` when it finds none. `resolve` and `exec` are replaced in tests.
 */
export function runIssuekitAsync(
    workspaceRoot: string,
    args: string[],
    o: {
        env?: NodeJS.ProcessEnv;
        resolve?: () => string | undefined;
        exec?: (file: string, args: string[], cwd: string, env: NodeJS.ProcessEnv) => Promise<string>;
    } = {},
): Promise<IssuekitRunResult> {
    const env = o.env ?? process.env;
    const file = (o.resolve ?? (() => resolveBuildTool('issuekit', workspaceRoot, currentDartBinariesConfig(), env, getCurrentPlatform(), dartBinariesExtensionRoot()).path))();
    if (!file) { return Promise.resolve({ ok: false, missing: true, output: '' }); }
    const exec = o.exec ?? ((f, a, cwd, e) => new Promise<string>((resolve, reject) => {
        execFile(f, a, { cwd, env: e, encoding: 'utf8', timeout: ISSUEKIT_VIEW_TIMEOUT_MS, maxBuffer: 16 * 1024 * 1024 }, (err, stdout, stderr) => {
            if (err) { reject(Object.assign(err, { stdout, stderr })); } else { resolve(stdout); }
        });
    }));
    return exec(file, args, workspaceRoot, env).then(
        (output) => ({ ok: true, output }),
        (e: { stdout?: unknown; stderr?: unknown; message?: string }) => {
            const output = [e.stdout, e.stderr].map((x) => (x === undefined || x === null ? '' : String(x))).join('\n').trim();
            return { ok: false, output: output || String(e.message ?? e) };
        },
    );
}
