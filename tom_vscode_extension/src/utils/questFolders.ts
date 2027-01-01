/**
 * The quest folders: the folders under a quests folder (`_ai/quests/`), hidden ones and files left out, sorted. A
 * listing of folders, no file the object model covers (the quest records themselves are read through
 * `tom_aiom_ts_api`). vscode-free.
 */
import * as fs from 'fs';

/** The names of the folders under `questsRoot`, hidden ones and files left out, sorted; [] when it cannot be read. */
export function questFolderNames(questsRoot: string): string[] {
    try {
        return fs.readdirSync(questsRoot, { withFileTypes: true })
            .filter((d) => d.isDirectory() && !d.name.startsWith('.')).map((d) => d.name).sort();
    } catch { return []; }
}
