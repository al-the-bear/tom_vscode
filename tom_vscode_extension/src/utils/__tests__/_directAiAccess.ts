/**
 * The direct-access scan of the API migration (idea agentkit_and_om, DP-part-extension-migration-1): which source
 * files of `src/` read or write a file the object model covers themselves, instead of through the TypeScript API.
 *
 * A file counts for a concept when it does file I/O (a read, write, rename, delete or listing call) and names a path
 * marker of that concept (a file name pattern, a `WsPaths.ai(...)` key, a folder name). The scan works on the text
 * of the file, so it is coarse on purpose: the allow-list (`directAiAccess.allowlist`) records what it finds today,
 * and the test fails on anything it finds that the list does not hold, and on list entries it no longer finds.
 */

import * as fs from 'node:fs';
import * as path from 'node:path';

/** A concept of the object model with the path markers that identify its files in source text. */
export interface AiConcept {
    /** Its id in the allow-list. */
    readonly id: string;
    /** What replaces the direct access: the TypeScript API's module for the concept (the API part's concept order). */
    readonly replacement: string;
    /** Patterns of the concept's paths as source text writes them. */
    readonly markers: readonly RegExp[];
}

/**
 * The concepts in the order of the TypeScript API (the Extension Migration part's table, rows 1-9; row 9 split into
 * its five kinds of file, since each has its own API module).
 */
export const AI_CONCEPTS: readonly AiConcept[] = [
    {
        id: 'todos',
        replacement: 'tom_aiom_ts_api todos',
        markers: [/\.todo\.yaml\b/, /todos-(?:archived|deleted|suggested)/, /session-todos?\b/, /workspace\.todo/],
    },
    {
        id: 'questRecords',
        replacement: 'tom_aiom_ts_api quest records and products',
        markers: [/['"`/]quest\.yaml\b/, /\.quest\.yaml\b/, /['"`]quest_repos['"`/]/, /short_description\./, /['"`/]overview\.\$\{/],
    },
    {
        id: 'questConfig',
        replacement: 'tom_aiom_ts_api quest configuration',
        markers: [/extension_config\./],
    },
    {
        id: 'processes',
        replacement: 'tom_aiom_ts_api process definitions and positions',
        markers: [/\.process\.yaml\b/, /\.flow\.yaml\b/, /\bai\(\s*['"]processes['"]/, /['"`/]_ai\/processes\b/],
    },
    {
        id: 'journals',
        replacement: 'tom_aiom_ts_api Q&A journal and trails',
        markers: [/qa[-_]journal/i, /\.qa\.(?:md|yaml|jsonl?)\b/, /\bqa\.\$\{/, /\btrail\.\$\{/, /live-trail\.md/, /\bai\(\s*['"]trail['"]/],
    },
    {
        id: 'attention',
        replacement: 'tom_aiom_ts_api Needs attention',
        markers: [/['"`/]attention['"`/]/],
    },
    {
        id: 'queue',
        replacement: 'tom_aiom_ts_api queue entries, settings and the inbox',
        markers: [/\.entry\.queue\.yaml\b/, /\bai\(\s*['"]queue['"]/, /['"`/]inbox['"`/]/, /\.queue\.yaml\b/, /queue-settings\.yaml\b/],
    },
    {
        id: 'sessions',
        replacement: 'tom_aiom_ts_api sessions',
        markers: [/\.session\.json\b/, /\brawTurns\.json\b/, /['"`/]sessions['"`/]/],
    },
    {
        id: 'memory',
        replacement: 'tom_aiom_ts_api memory',
        markers: [/\bai\(\s*['"]memory['"]/, /['"`/]memory['"`/]/, /\bfacts(?:-[\w$]+)?\.md\b/],
    },
    {
        id: 'chatVariables',
        replacement: 'tom_aiom_ts_api chat variables',
        markers: [/chat_variables/, /\.chatvariable\.yaml\b/, /\.chatvars\.yaml\b/],
    },
    {
        id: 'roles',
        replacement: 'tom_aiom_ts_api roles',
        markers: [/\bai\(\s*['"]roles['"]/, /['"`/]role\.md\b/, /role-config\.yaml\b/, /role-type\.yaml\b/],
    },
    {
        id: 'aspects',
        replacement: 'tom_aiom_ts_api aspect guidelines',
        markers: [/aspect_guidelines/],
    },
    {
        id: 'reviews',
        replacement: 'tom_aiom_ts_api reviews',
        markers: [/['"`/]reviews['"`/]/, /['"`/]review\.yaml\b/],
    },
];

/**
 * The stores the migration replaces (the Extension Migration part's table): each counts for its concept by name,
 * since some take their paths from their callers or name them in another module.
 */
/* eslint-disable @typescript-eslint/naming-convention -- the keys are source file paths */
export const STORE_MODULES: Readonly<Record<string, string>> = {
    'src/managers/questTodoManager.ts': 'todos',
    'src/utils/todoArchive.ts': 'todos',
    'src/utils/todoBlockingSync.ts': 'todos',
    'src/utils/todoBlocking.ts': 'todos',
    'src/utils/todoDecisions.ts': 'todos',
    'src/managers/suggestedTodoStore.ts': 'todos',
    'src/managers/sessionTodoStore.ts': 'todos',
    'src/utils/issueItems.ts': 'todos',
    'src/services/releaseCandidates.ts': 'todos',
    'src/utils/questRegistry.ts': 'questRecords',
    'src/utils/questProducts.ts': 'questRecords',
    'src/utils/lockedConfigWrite.ts': 'questConfig',
    'src/utils/questConfigLayer.ts': 'questConfig',
    'src/utils/processRepository.ts': 'processes',
    'src/managers/todoProcessPositions.ts': 'processes',
    'src/managers/processStateStore.ts': 'processes',
    'src/utils/qaJournal.ts': 'journals',
    'src/services/qaJournal.ts': 'journals',
    'src/utils/qaTrail.ts': 'journals',
    'src/services/hostTrail.ts': 'journals',
    'src/services/attentionStore.ts': 'attention',
    'src/storage/queueFileStorage.ts': 'queue',
    'src/utils/runQueueSettings.ts': 'queue',
    'src/utils/questInbox.ts': 'queue',
    'src/services/agentSdkSessionStore.ts': 'sessions',
    'src/services/directSessionHistory.ts': 'sessions',
    'src/services/sessionStorage.ts': 'sessions',
    'src/services/questHistory.ts': 'sessions',
    'src/services/questMemoryFiles.ts': 'memory',
    'src/managers/chatVariablesStore.ts': 'chatVariables',
    'src/services/roleStore.ts': 'roles',
    'src/services/aspectSectionsEdit.ts': 'aspects',
    'src/services/reviewFolder.ts': 'reviews',
};
/* eslint-enable @typescript-eslint/naming-convention */

/**
 * Modules that only name a concept's paths: a file that does file I/O and imports one builds that concept's paths
 * and reads or writes them itself.
 */
export const PATH_MODULES: Readonly<Record<string, string>> = {
    todoArchiveNames: 'todos',
    sessionTodoNames: 'todos',
    sessionTodoFiles: 'todos',
    questConfigFiles: 'questConfig',
    questConfigLayer: 'questConfig',
    legacyProcessStateFiles: 'processes',
    questPaths: 'sessions',
    questMemoryFiles: 'memory',
    roleNames: 'roles',
};

/** A call that reads, writes, renames, deletes or lists a file. */
const FILE_IO = /\b(?:readFileSync|writeFileSync|appendFileSync|renameSync|unlinkSync|rmSync|copyFileSync|readdirSync|openSync|writeFileAtomic|writeAtomic|safeWrite(?:Yaml|Json|Text)|readFile|writeFile|appendFile|rename|unlink|readdir)\s*\(/;

/** Comments are left out: a path named only in a comment is not an access. */
function withoutComments(text: string): string {
    return text.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:'"`\\])\/\/[^\n]*/g, '$1');
}

/** The base names of the relative modules a source text imports or requires. */
function importedModules(code: string): Set<string> {
    const names = new Set<string>();
    for (const m of code.matchAll(/(?:from\s+|require\(\s*|import\(\s*)['"](\.{1,2}\/[^'"]+)['"]/g)) {
        names.add(m[1].split('/').pop()!.replace(/\.(?:js|ts)$/, ''));
    }
    return names;
}

/**
 * The concepts whose files a source text reads or writes directly: none when it does no file I/O; else every concept
 * whose path markers it names or whose path module it imports. `file` (`src/...`) adds a store's own concept.
 */
export function conceptsAccessed(text: string, file?: string): string[] {
    const found = new Set<string>();
    if (file && STORE_MODULES[file]) { found.add(STORE_MODULES[file]); }
    const code = withoutComments(text);
    if (FILE_IO.test(code)) {
        for (const c of AI_CONCEPTS) { if (c.markers.some((m) => m.test(code))) { found.add(c.id); } }
        for (const mod of importedModules(code)) { if (PATH_MODULES[mod]) { found.add(PATH_MODULES[mod]); } }
    }
    return AI_CONCEPTS.map((c) => c.id).filter((id) => found.has(id));
}

/** Every `.ts` file under `srcRoot` but the tests (`__tests__/`) and declarations, as `src/...` paths. */
export function sourceFiles(srcRoot: string): string[] {
    const out: string[] = [];
    const walk = (dir: string): void => {
        for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
            const abs = path.join(dir, entry.name);
            if (entry.isDirectory()) {
                if (entry.name !== '__tests__' && entry.name !== 'node_modules') { walk(abs); }
            } else if (entry.name.endsWith('.ts') && !entry.name.endsWith('.d.ts')) {
                out.push(abs);
            }
        }
    };
    walk(srcRoot);
    return out.map((abs) => 'src/' + path.relative(srcRoot, abs).split(path.sep).join('/')).sort();
}

/** `<file>|<concept>` for every direct access under `srcRoot`. */
export function scanDirectAccess(srcRoot: string): string[] {
    const found: string[] = [];
    for (const rel of sourceFiles(srcRoot)) {
        const text = fs.readFileSync(path.join(srcRoot, rel.slice('src/'.length)), 'utf8');
        for (const concept of conceptsAccessed(text, rel)) { found.push(`${rel}|${concept}`); }
    }
    return found;
}

/** An allow-list entry: a file, a concept, and what replaces the access (or why it stays). */
export interface AllowEntry {
    readonly file: string;
    readonly concept: string;
    /** `→ <the API module>` for an access to be replaced, `permanent: <reason>` for an exception. */
    readonly note: string;
    readonly permanent: boolean;
    readonly line: number;
}

/**
 * Parses the allow-list: `<file> | <concept> | <note>` per line, `#` comments and blank lines skipped. A note
 * starting with `permanent:` marks a permanent exception (a format migration, the extension's local state).
 */
export function parseAllowList(text: string): { entries: AllowEntry[]; errors: string[] } {
    const entries: AllowEntry[] = [];
    const errors: string[] = [];
    text.split('\n').forEach((raw, i) => {
        const line = raw.trim();
        if (!line || line.startsWith('#')) { return; }
        const parts = line.split('|').map((p) => p.trim());
        if (parts.length !== 3 || parts.some((p) => !p)) {
            errors.push(`line ${i + 1}: expected "<file> | <concept> | <note>", got "${line}"`);
            return;
        }
        const [file, concept, note] = parts;
        entries.push({ file, concept, note, permanent: note.startsWith('permanent:'), line: i + 1 });
    });
    return { entries, errors };
}
