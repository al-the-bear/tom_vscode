/**
 * The todo resolver (utils/todoResolver.ts) over this workspace's `_ai/quests/`: every quest's todo files read from
 * disk, so a reference entry resolves to its record in any quest without that quest's window.
 */

import * as fs from 'fs';
import * as path from 'path';
import { TodoResolver, type TodoSource } from '../utils/todoResolver';
import { WsPaths } from '../utils/workspacePaths';

/** The `_ai/quests/` folder as a {@link TodoSource} (each quest's `*.todo.yaml` files directly in its folder). */
export function liveTodoSource(questsRoot: string | undefined = WsPaths.ai('quests')): TodoSource {
    const list = (dir: string, dirs: boolean): string[] => {
        try {
            return fs.readdirSync(dir, { withFileTypes: true })
                .filter((e) => (dirs ? e.isDirectory() && !e.name.startsWith('.') : e.isFile() && e.name.endsWith('.todo.yaml')))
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
    };
}

/** A resolver over the live files, read afresh (one per call: the files change between calls). */
export function liveTodoResolver(questsRoot?: string): TodoResolver {
    return new TodoResolver(liveTodoSource(questsRoot));
}
