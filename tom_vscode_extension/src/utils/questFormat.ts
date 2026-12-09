/**
 * Whether a quest folder is in the layout of `_ai` format version 11
 * (`_ai/quests/al_the_bear/ai_format_migration.md` § 3.2) — cheaply, for
 * QUEST MANAGEMENT's check (a dry run of the migration takes a second per
 * quest). The leftovers looked for are the old places format version 11
 * moves things from (formatV11/):
 *
 * - `process-state.*.yaml` / `extension_config.*.yaml` at the quest's top
 *   (into `config/`, configFiles.ts);
 * - `quest-notes.<q>.md` (into `notes/`), `questions.<q>.md` /
 *   `decisions.<q>.md` (into the Q&A journal), `_ai/memory/<q>/` (into the
 *   quest's `memory/`) (notesMemoryQa.ts);
 * - session definitions `history/<s>.session.json`, working storage
 *   `history/sessions/<s>/` (beyond the old history files the quest history's
 *   first build reads), summary trail pairs `*.anthropic.prompts.md` /
 *   `.answers.md` (hostSessions.ts).
 *
 * A quest with a leftover is migrated with the migration itself (its dry run
 * first); this only finds it. vscode-free.
 */

import * as fs from 'fs';
import * as path from 'path';

import { isQuestConfigFileName } from './legacyProcessStateFiles';

/** The files of an old session storage that stay for the quest history's first build. */
const KEPT_OLD_HISTORY_FILES = new Set(['compacted_history.md', 'history.json', 'history.md']);

function names(dir: string): fs.Dirent[] {
    try { return fs.readdirSync(dir, { withFileTypes: true }); } catch { return []; }
}

const isSummaryPair = (name: string): boolean => /\.anthropic\.(?:prompts|answers)\.md$/.test(name);

/** What of the quest is still at a place format version 11 moves it from, one line each; [] when none. */
export function questFormatLeftovers(aiRoot: string, id: string): string[] {
    const folder = path.join(aiRoot, 'quests', id);
    const out: string[] = [];
    const top = names(folder);
    const config = top.filter((e) => e.isFile() && isQuestConfigFileName(e.name)).map((e) => e.name);
    if (config.length) { out.push(`configuration at the quest's top (${config.join(', ')}), not in config/`); }
    for (const [file, where] of [[`quest-notes.${id}.md`, 'notes/'], [`questions.${id}.md`, 'the Q&A journal'], [`decisions.${id}.md`, 'the Q&A journal']]) {
        if (top.some((e) => e.isFile() && e.name === file)) { out.push(`${file}, not in ${where}`); }
    }
    if (top.some((e) => e.isFile() && isSummaryPair(e.name))) { out.push('a summary trail pair at the quest\'s top, not in the host trail'); }
    if (fs.existsSync(path.join(aiRoot, 'memory', id))) { out.push(`_ai/memory/${id}/, not in the quest's memory/`); }
    const history = path.join(folder, 'history');
    const hist = names(history);
    const defs = hist.filter((e) => e.isFile() && e.name.endsWith('.session.json')).map((e) => e.name);
    if (defs.length) { out.push(`session definitions directly in history/ (${defs.join(', ')}), not in history/<host>/`); }
    if (hist.some((e) => e.isFile() && isSummaryPair(e.name))) { out.push('a summary trail pair in history/, not in the host trail'); }
    const oldStorage = names(path.join(history, 'sessions')).filter((e) => e.isDirectory()).filter((s) =>
        names(path.join(history, 'sessions', s.name)).some((f) => !KEPT_OLD_HISTORY_FILES.has(f.name)));
    if (oldStorage.length) { out.push(`session storage in history/sessions/ (${oldStorage.map((e) => e.name).join(', ')}), not in history/<host>/sessions/`); }
    return out;
}
