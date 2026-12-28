/**
 * The `_ai` merge drivers, as buildkit runs them: `buildkit :merge-driver <driver> %O %A %B %L %P` (tom_build_kit,
 * `lib/src/v2/merge_drivers/`, buildkit 1.103.0 or later). The extension carries no driver of its own: git runs
 * buildkit once the drivers are registered (utils/aiMergeDriverSetup.ts), and the `_ai` format migration merges by
 * running the same command on scratch copies (`makeBuiltinMerger`).
 *
 * The buildkit is the build tools' one lookup (services/buildTools.ts): the workspace's binaries layer,
 * `$TOM_BINARY_PATH`, the PATH, then the copy bundled with the extension. One older than
 * {@link MIN_MERGE_DRIVER_BUILDKIT} has no `:merge-driver`; the next in that order is taken.
 *
 * vscode-free.
 */

import { execFileSync, spawnSync } from 'child_process';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';

import { resolveBuildTool } from '../services/buildTools';
import { dartBinariesExtensionRoot } from '../services/dartBinariesStatus';
import { getCurrentPlatform } from './executableResolver';

/** The six `_ai` drivers, by the names `.gitattributes` binds files to. */
export const AI_MERGE_DRIVER_NAMES = ['ai-yaml-smart', 'ai-block-history', 'ai-trail', 'ai-history-json', 'ai-history-md', 'ai-md-sections'] as const;

export type AiMergeDriverName = typeof AI_MERGE_DRIVER_NAMES[number];

/** The `merge.<driver>.name` git shows, as `buildkit :merge-drivers --register` writes it. */
/* eslint-disable @typescript-eslint/naming-convention -- keyed by the drivers' git names */
export const AI_MERGE_DRIVER_TITLES: Readonly<Record<AiMergeDriverName, string>> = Object.freeze({
    'ai-yaml-smart': 'AI state YAML smart merge',
    'ai-block-history': 'AI compacted_history.md block merge',
    'ai-trail': 'AI trail block/timestamp merge',
    'ai-history-json': 'AI history.json timestamp merge',
    'ai-history-md': 'AI history.md timestamp merge',
    'ai-md-sections': 'AI Markdown merge by ## section',
});
/* eslint-enable @typescript-eslint/naming-convention */

/** The first buildkit with `:merge-driver` and `:merge-drivers`. */
export const MIN_MERGE_DRIVER_BUILDKIT = '1.103.0';

/** The drivers' names. */
export function aiMergeDriverNames(): AiMergeDriverName[] {
    return [...AI_MERGE_DRIVER_NAMES];
}

export function isAiMergeDriver(name: string): name is AiMergeDriverName {
    return (AI_MERGE_DRIVER_NAMES as readonly string[]).includes(name);
}

/** `a` is at least `b` (`x.y.z`). */
export function versionAtLeast(a: string, b: string): boolean {
    const pa = a.split('.').map(Number);
    const pb = b.split('.').map(Number);
    for (let i = 0; i < 3; i++) {
        if ((pa[i] ?? 0) !== (pb[i] ?? 0)) { return (pa[i] ?? 0) > (pb[i] ?? 0); }
    }
    return true;
}

/** Reads a buildkit's version (`BuildKit 1.107.0+439.… (…)`); undefined when it does not answer. */
export type BuildkitVersionReader = (binary: string) => string | undefined;

const versions = new Map<string, string | undefined>();

export const defaultBuildkitVersion: BuildkitVersionReader = (binary) => {
    let key = binary;
    try { key = `${binary}@${fs.statSync(binary).mtimeMs}`; } catch { return undefined; }
    if (versions.has(key)) { return versions.get(key); }
    let version: string | undefined;
    try {
        const out = execFileSync(binary, ['--version'], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'], timeout: 30_000 });
        version = /BuildKit\s+(\d+\.\d+\.\d+)/.exec(out)?.[1];
    } catch { version = undefined; }
    versions.set(key, version);
    return version;
};

export interface MergeDriverBuildkitOptions {
    /** The folder whose binaries layer (`tom_binaries/tom/<platform>/`) is looked at first. Default: the nearest above the working folder holding one. */
    workspaceRoot?: string;
    env?: NodeJS.ProcessEnv;
    platform?: string;
    /** The extension's folder, for its bundled buildkit. Default: the one the extension registered, else this build's. */
    extensionRoot?: string;
    version?: BuildkitVersionReader;
}

/** The nearest folder at or above `start` holding a binaries layer (`tom_binaries/tom/`); undefined when none does. */
export function findLayerRoot(start: string): string | undefined {
    for (let d = path.resolve(start); ; d = path.dirname(d)) {
        if (fs.existsSync(path.join(d, 'tom_binaries', 'tom'))) { return d; }
        if (path.dirname(d) === d) { return undefined; }
    }
}

/**
 * The buildkit that runs the merge drivers: the first of the build tools' lookup (and then the extension's bundled
 * one) that is {@link MIN_MERGE_DRIVER_BUILDKIT} or later; undefined when none is. `searched` names what was looked at.
 */
export function resolveMergeDriverBuildkit(opts: MergeDriverBuildkitOptions = {}): { binary?: string; searched: string[] } {
    const env = opts.env ?? process.env;
    const platform = opts.platform ?? getCurrentPlatform();
    const extensionRoot = opts.extensionRoot ?? (dartBinariesExtensionRoot() || path.join(__dirname, '..', '..'));
    const version = opts.version ?? defaultBuildkitVersion;
    const searched: string[] = [];
    const fits = (binary: string | undefined): boolean => {
        if (!binary) { return false; }
        const v = version(binary);
        const ok = !!v && versionAtLeast(v, MIN_MERGE_DRIVER_BUILDKIT);
        searched.push(`${binary} (${v ? `BuildKit ${v}` : 'no version'}${ok ? '' : `, before ${MIN_MERGE_DRIVER_BUILDKIT}`})`);
        return ok;
    };
    const first = resolveBuildTool('buildkit', opts.workspaceRoot ?? findLayerRoot(process.cwd()) ?? process.cwd(), {}, env, platform, extensionRoot).path;
    if (fits(first)) { return { binary: first, searched }; }
    const bundled = path.join(extensionRoot, 'bin', platform, platform.startsWith('win32') ? 'buildkit.exe' : 'buildkit');
    if (bundled !== first && fs.existsSync(bundled) && fits(bundled)) { return { binary: bundled, searched }; }
    if (!first) { searched.push('no buildkit: neither in the binaries layer, on the PATH nor bundled with the extension'); }
    return { searched };
}

/** The buildkit for the drivers, or an error naming what was looked at. */
export function requireMergeDriverBuildkit(opts: MergeDriverBuildkitOptions = {}): string {
    const r = resolveMergeDriverBuildkit(opts);
    if (r.binary) { return r.binary; }
    throw new Error(`The _ai merge drivers need buildkit ${MIN_MERGE_DRIVER_BUILDKIT} or later (buildkit :merge-driver); looked at: ${r.searched.join('; ')}.`);
}

/**
 * The `_ai` format migration's merger: `target` (ours) with `legacy` (theirs), an empty ancestor, by
 * `buildkit :merge-driver` on scratch copies (no git and no registered driver needed). The merged text; ours when the
 * driver keeps it; undefined when the driver cannot merge them (exit 1: git would keep its conflict markers).
 */
export function makeBuiltinMerger(buildkit?: string): (driver: AiMergeDriverName, target: string, legacy: string) => string | undefined {
    let binary = buildkit;
    return (driver, target, legacy) => {
        binary ??= requireMergeDriverBuildkit({ workspaceRoot: findLayerRoot(path.dirname(path.resolve(target))) });
        const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'tom-ai-merge-'));
        try {
            const read = (f: string): string => { try { return fs.readFileSync(f, 'utf8'); } catch { return ''; } };
            const [o, a, b] = ['ancestor', 'ours', 'theirs'].map((n) => path.join(dir, n));
            fs.writeFileSync(o, '', 'utf8');
            fs.writeFileSync(a, read(target), 'utf8');
            fs.writeFileSync(b, read(legacy), 'utf8');
            const r = spawnSync(binary, [':merge-driver', driver, o, a, b, '7', path.basename(target)], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], timeout: 120_000 });
            return r.status === 0 ? fs.readFileSync(a, 'utf8') : undefined;
        } finally {
            fs.rmSync(dir, { recursive: true, force: true });
        }
    };
}
