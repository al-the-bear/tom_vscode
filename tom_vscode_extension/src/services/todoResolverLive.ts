/**
 * The todo resolver (utils/todoResolver.ts) over this workspace's `_ai/quests/`: every quest's todo files read from
 * disk, so a reference entry resolves to its record in any quest without that quest's window.
 */

import * as fs from 'fs';
import * as path from 'path';
import { TodoResolver, parseTodoFileEntries, type TodoFileEntries, type TodoSource } from '../utils/todoResolver';
import { WsPaths } from '../utils/workspacePaths';
import { readQuestProducts } from '../utils/questProducts';
import { resolverRoutingIndex, routeEvent, type RouteTarget } from '../utils/releaseEventRouting';

/**
 * The parsed entries of each todo file, by its path, kept while the file is unchanged (todolookup2): every live caller
 * builds a resolver per call, and without it each one parsed every file of each quest it touched — a 16 MB archive
 * in about a second. Keyed like questTodoManager's file cache (mtime, ctime, size, inode). The entries are frozen,
 * deeply: they are shared by every resolver, so a caller that wants to change one takes a copy first.
 */
const entriesCache = new Map<string, { key: string; read: TodoFileEntries }>();
let parses = 0;

function statKey(st: fs.Stats): string {
    return `${st.mtimeMs}:${st.ctimeMs}:${st.size}:${st.ino}`;
}

/** `value` and everything it holds made read-only. */
function deepFreeze<T>(value: T): T {
    if (value && typeof value === 'object' && !Object.isFrozen(value)) {
        Object.freeze(value);
        for (const v of Object.values(value as Record<string, unknown>)) { deepFreeze(v); }
    }
    return value;
}

/** The entries of todo file `file`, parsed once while it is unchanged; undefined when it cannot be read. */
function cachedEntries(file: string): TodoFileEntries | undefined {
    let st: fs.Stats;
    try { st = fs.statSync(file); } catch { entriesCache.delete(file); return undefined; }
    const key = statKey(st);
    const hit = entriesCache.get(file);
    if (hit && hit.key === key) { return hit.read; }
    let text: string;
    try { text = fs.readFileSync(file, 'utf-8'); } catch { entriesCache.delete(file); return undefined; }
    parses++;
    const read = deepFreeze(parseTodoFileEntries(text));
    entriesCache.set(file, { key, read });
    return read;
}

/** How many todo files the live source parsed (tests). */
export function todoSourceStats(): { parses: number; cached: number } {
    return { parses, cached: entriesCache.size };
}

/** Forget every parsed file (tests). */
export function clearTodoSourceCache(): void {
    entriesCache.clear();
    parses = 0;
}

/** The `_ai/quests/` folder as a {@link TodoSource} (each quest's `*.todo.yaml` files directly in its folder). */
export function liveTodoSource(questsRoot: string | undefined = WsPaths.ai('quests')): TodoSource {
    const list = (dir: string, dirs: boolean): string[] => {
        try {
            return fs.readdirSync(dir, { withFileTypes: true })
                .filter((e) => (dirs ? e.isDirectory() && !e.name.startsWith('.') : e.isFile() && e.name.endsWith('.todo.yaml') && !e.name.startsWith('todos-suggested')))
                .map((e) => e.name).sort();
        } catch { return []; }
    };
    return {
        quests: () => (questsRoot ? list(questsRoot, true) : []),
        todoFileNames: (quest) => (questsRoot ? list(path.join(questsRoot, quest), false) : []),
        readTodoFile: (quest, name) => {
            if (!questsRoot) { return undefined; }
            try { return fs.readFileSync(path.join(questsRoot, quest, name), 'utf-8'); } catch { return undefined; }
        },
        todoEntries: (quest, name) => (questsRoot ? cachedEntries(path.join(questsRoot, quest, name)) : undefined),
    };
}

/** A resolver over the live files, read afresh (one per call: the files change between calls). */
export function liveTodoResolver(questsRoot?: string): TodoResolver {
    return new TodoResolver(liveTodoSource(questsRoot));
}

/**
 * The release routing (utils/releaseEventRouting.ts) over the live files: the targets of an event about `quest`/`id`
 * — read afresh, as a write just changed them. A product's quest is the quest whose record (`quest.yaml`) lists it.
 */
export function liveRouteEvent(quest: string, id: string, questsRoot: string | undefined = WsPaths.ai('quests')): RouteTarget[] {
    const source = liveTodoSource(questsRoot);
    const quests = source.quests();
    const productQuest = (product: string): string | undefined =>
        questsRoot ? quests.find((q) => readQuestProducts(questsRoot, q).some((p) => p.id === product)) : undefined;
    return routeEvent(quest, id, resolverRoutingIndex(new TodoResolver(source), quests, productQuest));
}
