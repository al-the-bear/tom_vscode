/**
 * The quest layer of the extension configuration: the two quest files
 * `_ai/quests/<quest>/config/extension_config.<quest>.yaml` (every host) and
 * `extension_config.<host>.<quest>.yaml` (this host) carry, under one section
 * `config:`, keys of `tom_vscode_extension.json` that apply to that quest only.
 * TomAiConfiguration merges them after the workspace layer, the host file's
 * after the quest file's (objects merged key by key, arrays and scalars
 * replace; configLayers.ts).
 *
 * The other top-level sections of those files (`telegram`, `cliServer`,
 * `cliServer`, `mcpServer`, `workspaceFolder`, …) belong to their subsystems
 * (managers/extensionConfigStore.ts) and are no configuration keys.
 *
 * Kept from the older per-quest compaction override:
 *   - its section, the top-level `compaction` of the quest file, is moved into
 *     `config.compaction` on first access ({@link migrateLegacyCompaction});
 *   - the compaction models stay the workspace's
 *     ({@link QUEST_LAYER_WORKSPACE_ONLY}, compactionTarget.ts): a quest
 *     cannot choose them.
 *
 * The files are read and written through `tom_aiom_ts_api` (its record functions, checked with the generated
 * `QuestExtensionConfig` / `QuestHostExtensionConfig`): every write takes the file's lock (the API's, through
 * lockedConfigWrite.ts), re-reads it there, applies only the caller's change as a document edit (the file's other
 * sections, comments and key order stay) and writes atomically with read-back, so the subsystems sharing a file
 * never lose each other's sections.
 */

import * as path from 'path';
import { editRecordFile, readRecordFile, type RecordClass, type RecordRead } from 'tom_aiom_ts_api';
import { QuestExtensionConfig, QuestHostExtensionConfig } from 'tom_aiom_ts';

import { deepMerge, isPlainObject } from './configLayers';
import { acquireConfigLock, CONFIG_PARSE_RETRY_MS, type LockedWriteOptions } from './lockedConfigWrite';
import { realPathOf } from './pathCompare';
import { hostExtensionConfigFile, sharedExtensionConfigFile } from './questConfigFiles';
import { sanitizeQuestSegment } from './questPaths';

/** The section of a quest file that holds its configuration keys. */
export const QUEST_CONFIG_SECTION = 'config';

/** The older place of a quest's compaction settings: a top-level section of the quest file. */
export const LEGACY_COMPACTION_SECTION = 'compaction';

/**
 * Keys a quest cannot set (`section → keys`): the compaction and memory-extraction
 * models are the workspace's alone (compactionTarget.ts, "no per-quest choice").
 */
export const QUEST_LAYER_WORKSPACE_ONLY: Readonly<Record<string, readonly string[]>> = {
    compaction: ['compactionModel', 'memoryExtractionModel', 'llmProvider', 'llmConfigId'],
};

type Doc = Record<string, unknown>;

/** Whether `keyPath` (or a key above it) is one a quest cannot set ({@link QUEST_LAYER_WORKSPACE_ONLY}). */
export function isWorkspaceOnlyKey(keyPath: readonly string[]): boolean {
    const keys = QUEST_LAYER_WORKSPACE_ONLY[keyPath[0]];
    if (!keys) { return false; }
    return keyPath.length === 1 ? false : keys.includes(keyPath[1]);
}

/** The two quest files of `quest` in the quest folder `questFolder` (host `host`). */
export function questLayerFiles(questFolder: string, host: string, quest: string): { quest: string; host: string } {
    const safe = sanitizeQuestSegment(quest);
    return { quest: sharedExtensionConfigFile(questFolder, safe), host: hostExtensionConfigFile(questFolder, host, safe) };
}

/** The quest folder `_ai/quests/<quest>` under the `_ai` folder `aiRoot`, or under `<workspaceFolder>/_ai`. */
export function questFolderOf(aiRoot: string | undefined, workspaceFolder: string, quest: string): string {
    const safe = sanitizeQuestSegment(quest);
    return aiRoot ? path.join(aiRoot, 'quests', safe) : path.join(workspaceFolder, '_ai', 'quests', safe);
}

/** `doc` with what may not be set in the quest layer left out of its overlay `overlay`. */
function withoutWorkspaceOnly(overlay: Doc): Doc {
    let out = overlay;
    for (const [section, keys] of Object.entries(QUEST_LAYER_WORKSPACE_ONLY)) {
        const value = out[section];
        if (!isPlainObject(value) || !keys.some((k) => k in value)) { continue; }
        const kept: Doc = { ...value };
        for (const k of keys) { delete kept[k]; }
        out = { ...out, [section]: kept };
    }
    return out;
}

/**
 * The configuration keys a quest file `doc` sets: its `config:` section (with
 * the older top-level `compaction` section below it, not migrated yet), less
 * the keys a quest cannot set. `{}` when it sets none.
 */
export function questOverlayOf(doc: unknown): Doc {
    if (!isPlainObject(doc)) { return {}; }
    const config = isPlainObject(doc[QUEST_CONFIG_SECTION]) ? doc[QUEST_CONFIG_SECTION] as Doc : {};
    const legacy = doc[LEGACY_COMPACTION_SECTION];
    const merged = isPlainObject(legacy) ? deepMerge({ compaction: legacy }, config) : config;
    return withoutWorkspaceOnly(merged);
}

/**
 * `doc` with its older top-level `compaction` section moved into
 * `config.compaction` (what is set there already wins), or undefined when it
 * has none. Every other section stays as it is.
 */
export function migrateLegacyCompaction(doc: Doc): Doc | undefined {
    const legacy = doc[LEGACY_COMPACTION_SECTION];
    if (legacy === undefined) { return undefined; }
    const out: Doc = { ...doc };
    delete out[LEGACY_COMPACTION_SECTION];
    if (isPlainObject(legacy)) {
        const config = isPlainObject(doc[QUEST_CONFIG_SECTION]) ? doc[QUEST_CONFIG_SECTION] as Doc : {};
        out[QUEST_CONFIG_SECTION] = deepMerge({ compaction: legacy }, config);
    }
    return out;
}

/** The generated class of a quest file: the host's (`extension_config.<host>.<quest>.yaml`) or the quest's. */
function classOf(filePath: string): RecordClass<unknown> {
    return /^extension_config\.[^.]+\.[^.]+\.yaml$/.test(path.basename(filePath)) ? QuestHostExtensionConfig : QuestExtensionConfig;
}

function sleep(ms: number): void {
    if (ms > 0) { Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms); }
}

/**
 * A quest file read through the API; a text that does not parse is read once more after `retryMs` (a hand edit may
 * be in progress). The content is the file's JSON form whether the generated class accepts it or not.
 */
function readQuestFileOnce(filePath: string, retryMs = CONFIG_PARSE_RETRY_MS): RecordRead<unknown> {
    let read = readRecordFile(filePath, classOf(filePath));
    if (read.text !== null && read.json === null && read.text.trim()) {
        sleep(retryMs);
        read = readRecordFile(filePath, classOf(filePath));
    }
    return read;
}

/** The content of a read quest file: `{}` for an empty one, undefined when it does not read as a mapping. */
function contentOf(read: RecordRead<unknown>): Doc | undefined {
    if (read.text !== null && !read.text.trim()) { return {}; }
    return isPlainObject(read.json) ? read.json as Doc : undefined;
}

/** A quest file read: its content (`{}` when there is none), or `unreadable` when it does not parse. */
export function readQuestFile(filePath: string): { exists: boolean; content: Doc; unreadable?: boolean } {
    const read = readQuestFileOnce(filePath);
    if (read.text === null) { return { exists: false, content: {} }; }
    const content = contentOf(read);
    return content ? { exists: true, content } : { exists: true, content: {}, unreadable: true };
}

/**
 * Change the quest file `filePath` under its lock: `apply` gets what it holds now (its older compaction section
 * migrated first) and answers the new content, written through the API as a document edit of the whole file (only
 * what changed is rewritten), checked with its generated class, atomically. Throws — nothing written — when the file
 * does not parse, the lock is not had, or the API refuses the change.
 */
export function updateQuestFile(filePath: string, apply: (current: Doc) => Doc, opts: LockedWriteOptions = {}): Doc {
    const realPath = realPathOf(filePath);
    const release = acquireConfigLock(realPath, opts);
    try {
        const read = readQuestFileOnce(realPath, opts.parseRetryMs);
        const current = read.text === null ? {} : contentOf(read);
        if (!current) { throw new Error('the file does not parse; fix it first, then save again'); }
        const next = apply(migrateLegacyCompaction(current) ?? current);
        if (read.text !== null && JSON.stringify(next) === JSON.stringify(current)) { return current; }
        const written = editRecordFile(realPath, classOf(realPath), [{ op: 'set', path: [], value: next }], {
            create: true,
            ...(read.revision !== null ? { expectedRevision: read.revision } : {}),
        });
        if (!written.ok) { throw new Error(written.error ?? `${realPath} was not written`); }
        return next;
    } finally {
        release();
    }
}

/** Migrate the quest file's older compaction section in place, when it has one (first access). True when it was moved. */
export function migrateQuestFileCompaction(filePath: string): boolean {
    const read = readQuestFile(filePath);
    if (read.unreadable || read.content[LEGACY_COMPACTION_SECTION] === undefined) { return false; }
    updateQuestFile(filePath, (doc) => doc);
    return true;
}
