/**
 * The format version of the `_ai` files: which formats the files of this
 * machine's `_ai` clone are in, and whether this build understands them.
 *
 * The migration (src/utils/aiFormatMigration.ts; the command @T: Migrate _ai
 * Formats, or `npm run migrate:ai-formats -- --apply` in a checkout) writes
 * `_ai/format-version.yaml` — the version it migrated to and the date —
 * once nothing is left to migrate. The file is tracked, so a reconcile carries
 * it to every machine with the files it describes. At start the extension
 * compares it with the version it was built for:
 *
 *   - the files are NEWER: another machine migrated them with a newer build,
 *     and this build may misread them — install the newer build;
 *   - the files are OLDER, or carry no stamp: the migration has not run for
 *     them — run it.
 *
 * A todo that changes an `_ai` format raises AI_FORMAT_VERSION, adds the step
 * to the migration, and so makes every older stamp a warning until the
 * migration ran. vscode-free.
 */

import * as fs from 'fs';
import * as path from 'path';
import { parse, stringify } from 'yaml';

/**
 * The `_ai` format version this build reads and writes.
 *   1  the stamp itself
 *   2  process state as a stack of levels
 *   3  profile thinking keys: thinking / effort / legacyThinkingBudgetTokens
 *   4  the explain-and-ask template renamed explain-todo (Explain TODO)
 *   5  Local LLM profiles as Anthropic profiles; the removed panels' files deleted
 *   6  copilot.templates removed
 *   7  the Local LLM panel's top-level localLlm keys removed; the Telegram
 *      notification settings nothing reads removed from the quest configs
 *      and the ${{ … }} placeholders in the expression language, not JavaScript
 *   8  the removed tools tomAi_askCopilot / tomAi_askBigBrother: localLlm.tools
 *      dropped, their names taken out of every tool list (config, user overlay,
 *      the quests' extension_config, the role types)
 *   9  the `default` run runs no process: a process a quest still follows on
 *      `default` moved into a run of its own, with its chat variables,
 *      sessions and queued items (defaultRunMigration.ts)
 *  10  the aspect guidelines say aspect and choice: every
 *      `_ai/aspect_guidelines/<aspect>/section.yaml` becomes `aspect.yaml`,
 *      its `options:` `choices:` (aspectFileMigration.ts)
 *  11  every quest folder in the layout of ai_format_migration.md § 3.2
 *      (formatV11/): `config/` (process states, extension configurations),
 *      `notes/quest-notes.md`, the quest memory in `memory/`, the Q&A journal
 *      `qa.<host>.<quest>.md`, sessions per host in `history/<host>/`, the
 *      host trail from the old prompt/answer pairs, the machine-local and
 *      derived files out of git, the Copilot and reminder leftovers of the
 *      stored files removed
 *  12  every folder quest's record has its `key`, and a quest that already
 *      has a specification its one product (questProductsMigration.ts)
 *  13  the quest keeper's heartbeat replaced the count-based quest refresh:
 *      the attention notes quest_refresh.<quest>.md as quest_keeper.<quest>.md,
 *      the refresh prompt as questKeeperHeartbeat.prompt, the questRefresh
 *      settings and state removed (questKeeperMigration.ts)
 *  14  the run state files moved into todos: every run's state file with a
 *      process is a todo's `processes` entry, the file kept in
 *      `config/migrated/`
 *      (processStateMigration.ts)
 *  15  each quest's queue settings hold only its own runs: the runs copied
 *      into every quest from the old shared `runs:` list removed, the shared
 *      list split among the quests that use its runs (queueRunsMigration.ts)
 *  16  a todo's `scope.project` retired into `scope.projects`: added to the
 *      list when missing, the key removed, in every todo file under `_ai`
 *      (scopeProjectMigration.ts)
 */
export const AI_FORMAT_VERSION = 16;

/** The stamp's file, in the `_ai` folder. */
export const AI_FORMAT_FILE = 'format-version.yaml';

/** What the migration has to be run with, named in the warnings. */
/**
 * What the migration has to be run with, named in the warnings: the extension's command (vscimpb142; it needs
 * no checkout), or in a checkout of tom_vscode the npm script.
 */
export const AI_FORMAT_MIGRATE_COMMAND = '@T: Migrate _ai Formats (or, in a checkout of tom_vscode_extension: npm run migrate:ai-formats -- --apply)';

export interface AiFormatStamp {
    version: number;
    /** YYYY-MM-DD the migration wrote it. */
    date: string;
}

export type AiFormatCheck =
    | { kind: 'current'; stamp: AiFormatStamp }
    | { kind: 'newer' | 'older' | 'missing' | 'unreadable'; stamp?: AiFormatStamp; message: string };

/** The stamp, undefined when there is none; `null` when the file is there but holds no version. */
export function readAiFormatStamp(aiRoot: string): AiFormatStamp | undefined | null {
    const file = path.join(aiRoot, AI_FORMAT_FILE);
    if (!fs.existsSync(file)) { return undefined; }
    try {
        const doc = parse(fs.readFileSync(file, 'utf8')) as { version?: unknown; date?: unknown } | null;
        const version = Number(doc?.version);
        if (!Number.isInteger(version) || version < 1) { return null; }
        return { version, date: typeof doc?.date === 'string' ? doc.date : String(doc?.date ?? '') };
    } catch {
        return null;
    }
}

/** The stamp's text. */
export function aiFormatStampText(stamp: AiFormatStamp): string {
    return '# The format version of the _ai files, written by npm run migrate:ai-formats\n'
        + '# (tom_vscode_extension/src/utils/aiFormatVersion.ts). Do not edit by hand.\n'
        + stringify({ version: stamp.version, date: stamp.date });
}

/** Write the stamp. */
export function writeAiFormatStamp(aiRoot: string, stamp: AiFormatStamp): void {
    fs.writeFileSync(path.join(aiRoot, AI_FORMAT_FILE), aiFormatStampText(stamp), 'utf8');
}

/** Today as YYYY-MM-DD, local time. */
export function localDate(now = new Date()): string {
    const pad = (n: number) => String(n).padStart(2, '0');
    return `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;
}

/** Compare the stamp of `aiRoot` with the version this build understands (`known`). */
export function checkAiFormatVersion(aiRoot: string, known = AI_FORMAT_VERSION): AiFormatCheck {
    const stamp = readAiFormatStamp(aiRoot);
    const where = path.join(aiRoot, AI_FORMAT_FILE);
    if (stamp === undefined) {
        return { kind: 'missing', message: `The _ai files carry no format version (${where}): the format migration has not run for them. Run ${AI_FORMAT_MIGRATE_COMMAND}.` };
    }
    if (stamp === null) {
        return { kind: 'unreadable', message: `${where} holds no format version. Run ${AI_FORMAT_MIGRATE_COMMAND} to write it again.` };
    }
    if (stamp.version > known) {
        return { kind: 'newer', stamp, message: `The _ai files are in format version ${stamp.version} (migrated ${stamp.date}); this Tom AI build understands version ${known} and may misread them. Install the newer build (compile_and_install.sh) and reload the window.` };
    }
    if (stamp.version < known) {
        return { kind: 'older', stamp, message: `The _ai files are in format version ${stamp.version} (migrated ${stamp.date}); this Tom AI build expects version ${known}. Run ${AI_FORMAT_MIGRATE_COMMAND}.` };
    }
    return { kind: 'current', stamp };
}
