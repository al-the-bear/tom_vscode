/**
 * The exports of the `_ai` merge drivers' bundle, `ai_merge_drivers.cjs` (API 1): built by al_the_bear
 * (`.claude/skills/_lib/merge_drivers/ts/build.sh`, its `src/main.ts`) into `tom_binaries/merge_drivers/`, copied
 * into the extension's `out/merge_drivers/` by `npm run compile` (scripts/copy-merge-drivers.cjs) and loaded by
 * utils/aiMergeDriversBundle.ts. Loaded with `require` it runs nothing; run as a program it is the driver git calls:
 * `<node> ai_merge_drivers.cjs <driver> %O %A %B %L %P`.
 */

/** The drivers by the names `.gitattributes` binds files to. */
export type AiMergeDriverName =
    | 'ai-yaml-smart'
    | 'ai-block-history'
    | 'ai-trail'
    | 'ai-history-json'
    | 'ai-history-md'
    | 'ai-md-sections';

/** The text of each side; `undefined` when the file is missing. */
export interface MergeSides {
    ancestor?: string;
    ours?: string;
    theirs?: string;
    /** %P: the path git shows (messages only). */
    display?: string;
}

/** A driver's result: the merged text, ours kept as it is, or a failure (git keeps its conflict markers). */
export type MergeOutcome =
    | { status: 'merged'; text: string }
    | { status: 'keep' }
    | { status: 'fail'; message: string };

export interface AiMergeDriversBundle {
    /** The bundle's API version; this extension reads API 1. */
    AI_MERGE_DRIVERS_API: number;
    AI_MERGE_DRIVERS: Record<AiMergeDriverName, (sides: MergeSides) => MergeOutcome>;
    AI_MERGE_DRIVER_NAMES: AiMergeDriverName[];
    /** The `merge.<driver>.name` git shows. */
    AI_MERGE_DRIVER_TITLES: Record<AiMergeDriverName, string>;
    isAiMergeDriver(name: string): name is AiMergeDriverName;
    /** Merge two texts with `driver`. */
    mergeWith(driver: AiMergeDriverName, sides: MergeSides): MergeOutcome;
    /** Run `driver` as git does on %O %A %B (the result written to %A); the exit code and the message for stderr. */
    runMergeDriverOnFiles(driver: AiMergeDriverName, ancestor: string, ours: string, theirs: string, display?: string): { code: number; message?: string };
    /** The `_ai` format migration's merger: `target` (ours) with `legacy` (theirs); undefined when the driver cannot merge them. */
    makeBuiltinMerger(): (driver: AiMergeDriverName, target: string, legacy: string) => string | undefined;
    /** The program git runs: `<driver> %O %A %B %L %P`; answers the exit code. */
    aiMergeDriverCliMain(argv: readonly string[], stderr?: (line: string) => void): number;
}
