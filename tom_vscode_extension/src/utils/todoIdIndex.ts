/**
 * The todo ids of every quest, for the MD Browser's todo id links (vscimpb207): a text naming an existing todo id of
 * a known quest links it to the @TOM TODO panel (media/shared/todoLinks.js, `tomAi.todo.reveal`).
 *
 * The ids come from each quest's live todo files (`_ai/quests/<quest>/*.todo.yaml` but the `-archived` / `-deleted`
 * siblings: the panel shows the live todos), read by a line scan of their `- id:` keys rather than a YAML parse, and
 * kept until a file's modification time changes. {@link todoIdsIn} answers only the ids a text names, so a document
 * carries the few it needs, not the index.
 *
 * vscode-free: the folder comes in; the file system is node's.
 */

import * as fs from 'fs';
import * as path from 'path';

/** A todo id's characters (the id pattern's letters, digits and the date code's umlauts, `_ - .`). */
const ID_CHARS = 'A-Za-z0-9_äñößüÄÑÖ\\-.';
/** A todo's `id:` key in a todo file (a list item's first key, or a key of its own line). */
const ID_LINE = new RegExp(`^\\s*(?:-\\s+)?id:\\s*['"]?([${ID_CHARS}]+)['"]?\\s*$`);
/**
 * A candidate in prose: an id-shaped word with an underscore (every todo id has one), optionally `<quest>/`, ending in
 * a letter or digit; a full stop after it ends a sentence, one followed by a letter or digit belongs to the word.
 */
const CANDIDATE = new RegExp(`(?<![${ID_CHARS}/])(?:([A-Za-z0-9_]+)/)?([${ID_CHARS}]*_[${ID_CHARS}]*[A-Za-z0-9äñößü])(?![A-Za-z0-9_äñößüÄÑÖ\\-]|\\.[A-Za-z0-9äñößü])`, 'g');

/** Whether a todo file is a live one (not a terminal `-archived` / `-deleted` sibling, not a suggestion file). */
export function isLiveTodoFile(name: string): boolean {
    return name.endsWith('.todo.yaml') && !/^[^.]*-(archived|deleted)\./.test(name) && !/^todos-suggested[.-]/.test(name);
}

/** The todo ids of one todo file's text. */
export function todoIdsOfText(text: string): string[] {
    const ids: string[] = [];
    for (const line of text.split(/\r?\n/)) {
        const m = ID_LINE.exec(line);
        if (m) { ids.push(m[1]); }
    }
    return ids;
}

/** id → the quests holding it (an id is unique in its quest, rarely shared between two). */
export type TodoIdIndex = ReadonlyMap<string, readonly string[]>;

interface CachedIndex { questsDir: string; signature: string; index: Map<string, string[]> }
let cached: CachedIndex | undefined;

/** The live todo files under `questsDir`, with their modification times: what the cache is checked against. */
function liveFiles(questsDir: string): Array<{ quest: string; file: string; mtime: number }> {
    const out: Array<{ quest: string; file: string; mtime: number }> = [];
    let quests: fs.Dirent[];
    try { quests = fs.readdirSync(questsDir, { withFileTypes: true }); } catch { return out; }
    for (const q of quests) {
        if (q.name.startsWith('.')) { continue; }
        const folder = path.join(questsDir, q.name);
        let names: string[];
        try { if (!fs.statSync(folder).isDirectory()) { continue; } names = fs.readdirSync(folder); } catch { continue; }
        for (const name of names) {
            if (!isLiveTodoFile(name)) { continue; }
            const file = path.join(folder, name);
            try { out.push({ quest: q.name, file, mtime: fs.statSync(file).mtimeMs }); } catch { /* gone meanwhile */ }
        }
    }
    return out;
}

/** The index of every quest's todo ids under `questsDir` (`_ai/quests`), rebuilt only when a todo file changed. */
export function todoIdIndex(questsDir: string): TodoIdIndex {
    const files = liveFiles(questsDir);
    const signature = files.map((f) => `${f.file}:${f.mtime}`).join('\n');
    if (cached && cached.questsDir === questsDir && cached.signature === signature) { return cached.index; }
    const index = new Map<string, string[]>();
    for (const f of files) {
        let text: string;
        try { text = fs.readFileSync(f.file, 'utf8'); } catch { continue; }
        for (const id of todoIdsOfText(text)) {
            const quests = index.get(id);
            if (!quests) { index.set(id, [f.quest]); } else if (!quests.includes(f.quest)) { quests.push(f.quest); }
        }
    }
    cached = { questsDir, signature, index };
    return index;
}

/**
 * The todo ids `text` names that `index` holds: id → the quest to open it in. `<quest>/<id>` names its quest (kept
 * when the quest has the id); a bare id is of `preferredQuest` when it has it, else of the first quest holding it.
 * The key is the text as written (`<quest>/<id>` or the bare id).
 */
export function todoIdsIn(text: string, index: TodoIdIndex, preferredQuest = ''): Record<string, string> {
    const out: Record<string, string> = {};
    for (const m of text.matchAll(CANDIDATE)) {
        const quest = m[1];
        const id = m[2];
        const quests = index.get(id);
        if (!quests) { continue; }
        if (quest) {
            if (quests.includes(quest)) { out[`${quest}/${id}`] = quest; }
            continue;
        }
        out[id] = quests.includes(preferredQuest) ? preferredQuest : quests[0];
    }
    return out;
}
