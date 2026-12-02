/**
 * The `_ai` merge drivers the extension carries: al_the_bear's bundle
 * `tom_binaries/merge_drivers/ai_merge_drivers.cjs` (vscimpb152aaa), copied
 * into `out/merge_drivers/` by `npm run compile`
 * (scripts/copy-merge-drivers.cjs). The extension has no driver source of its
 * own: the `_ai` format migration merges with the bundle's
 * `makeBuiltinMerger`, and git runs the bundle itself once registered
 * (utils/aiMergeDriverSetup.ts). Its exports are typed in
 * types/aiMergeDriversBundle.d.ts; a bundle of another API is refused.
 *
 * vscode-free.
 */

import * as fs from 'fs';
import * as path from 'path';

import type { AiMergeDriverName, AiMergeDriversBundle } from '../types/aiMergeDriversBundle';

export type { AiMergeDriverName, AiMergeDriversBundle, MergeOutcome, MergeSides } from '../types/aiMergeDriversBundle';

/** The bundle's API this extension reads. */
export const AI_MERGE_DRIVERS_API = 1;

/** The bundle's file name, in the extension's `out/merge_drivers/` and in `tom_binaries/merge_drivers/`. */
export const AI_MERGE_DRIVERS_FILE = 'ai_merge_drivers.cjs';

/** Where the bundle is in this build: `out/merge_drivers/ai_merge_drivers.cjs` (this module is in `out/utils/`). */
export function aiMergeDriversBundlePath(): string {
    return path.join(__dirname, '..', 'merge_drivers', AI_MERGE_DRIVERS_FILE);
}

/** The bundles loaded, by path. */
const loaded = new Map<string, AiMergeDriversBundle>();

/**
 * The bundle, loaded once. Throws when the build has none (it comes from tom_binaries/merge_drivers/) or when its API
 * is not the one this extension reads.
 */
export function aiMergeDrivers(file = aiMergeDriversBundlePath()): AiMergeDriversBundle {
    const known = loaded.get(file);
    if (known) { return known; }
    if (!fs.existsSync(file)) {
        throw new Error(`The _ai merge drivers are not in this build: ${file} is missing. It comes from tom_binaries/merge_drivers/${AI_MERGE_DRIVERS_FILE}, which npm run compile copies into out/merge_drivers/.`);
    }
    // eslint-disable-next-line @typescript-eslint/no-require-imports -- the bundle is a file of the build, loaded by its path
    const bundle = require(file) as AiMergeDriversBundle;
    if (bundle.AI_MERGE_DRIVERS_API !== AI_MERGE_DRIVERS_API) {
        throw new Error(`The _ai merge drivers at ${file} have API ${String(bundle.AI_MERGE_DRIVERS_API)}; this extension reads API ${AI_MERGE_DRIVERS_API}.`);
    }
    loaded.set(file, bundle);
    return bundle;
}

/** The drivers' names. */
export function aiMergeDriverNames(): AiMergeDriverName[] {
    return [...aiMergeDrivers().AI_MERGE_DRIVER_NAMES];
}

/** The `_ai` format migration's merger: the bundle's, no git and no registered driver needed. */
export function makeBuiltinMerger(): (driver: AiMergeDriverName, target: string, legacy: string) => string | undefined {
    return aiMergeDrivers().makeBuiltinMerger();
}
