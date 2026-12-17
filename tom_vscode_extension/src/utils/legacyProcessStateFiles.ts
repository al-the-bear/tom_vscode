/**
 * The run state files of the old process engine — `<quest folder>/config/process-state.<quest>.yaml` (the run
 * `default`) and `process-state.<quest>.<run>.yaml` (another run) — as only the `_ai` format migration still reads
 * them (aiFormatMigration.ts, defaultRunMigration.ts, formatV11/, the format check questFormat.ts, tomAi_migrateSpecRoot's refusal, and
 * processStateMigration.ts, which moves them into todos and keeps them in `config/migrated/`, format version 14,
 * with services/processStateFillIn.ts at each start). The process engine keeps a process's
 * state in its todo's `processes` entry (managers/processStateStore.ts) and names none of these files.
 *
 * Pure path rules, no `fs`, no `vscode`.
 */

import * as path from 'path';

import { DEFAULT_RUN, RUN_NAME } from './processRuns';
import { questConfigFolder } from './questConfigFiles';

/** The state file name of `run` of `quest`. */
export function runStateFileName(quest: string, run: string = DEFAULT_RUN): string {
    return run === DEFAULT_RUN ? `process-state.${quest}.yaml` : `process-state.${quest}.${run}.yaml`;
}

/** The run a file of the quest's `config/` folder is the state of, or null when it is none. */
export function runOfStateFile(quest: string, fileName: string): string | null {
    if (fileName === runStateFileName(quest)) { return DEFAULT_RUN; }
    const prefix = `process-state.${quest}.`;
    if (!fileName.startsWith(prefix) || !fileName.endsWith('.yaml')) { return null; }
    const run = fileName.slice(prefix.length, -'.yaml'.length);
    return RUN_NAME.test(run) && run !== DEFAULT_RUN ? run : null;
}

/**
 * The old run state files among `names` (the file names of the quest's `config/` folder): a quest that still has one
 * is not migrated yet (tomAi_migrateSpecRoot refuses it, naming the automatic migration).
 */
export function legacyStateFilesAmong(quest: string, names: readonly string[]): string[] {
    return names.filter((n) => runOfStateFile(quest, n) !== null);
}

/** The process state file of `run` of `quest`, in the quest folder `questFolder`. */
export function processStateFile(questFolder: string, quest: string, run: string = DEFAULT_RUN): string {
    return path.join(questConfigFolder(questFolder), runStateFileName(quest, run));
}

/**
 * Whether `name` is a file name of the quest configuration families format version 11 moved into `config/`
 * (`process-state.*.yaml`, `extension_config.*.yaml`).
 */
export function isQuestConfigFileName(name: string): boolean {
    return /^(?:process-state|extension_config)\..+\.yaml$/.test(name);
}
