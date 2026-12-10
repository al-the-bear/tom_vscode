/**
 * Running issuekit from the extension (the `_ai` format migration step `issues-into-quests`,
 * utils/issuesIntoQuestsMigration.ts): the issuekit the build-tool lookup finds (services/buildTools.ts: configured,
 * the binaries layer, `$TOM_BINARY_PATH/<platform>`, PATH, the bundled copy), run synchronously with
 * `execFileSync` in the workspace root, with this window's environment (its GitHub token variable included).
 *
 * vscode-free.
 */

import { execFileSync } from 'child_process';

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
