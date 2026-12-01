/**
 * The quest layer of the extension configuration: the two quest files
 * `_ai/quests/<quest>/config/extension_config.<quest>.yaml` (every host) and
 * `extension_config.<host>.<quest>.yaml` (this host) carry, under one section
 * `config:`, keys of `tom_vscode_extension.json` that apply to that quest only.
 * TomAiConfiguration merges them after the workspace layer, the host file's
 * after the quest file's (objects merged key by key, arrays and scalars
 * replace; configLayers.ts).
 *
 * The other top-level sections of those files (`questRefresh`, `telegram`,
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
 * Every write takes the file's lock, re-reads it there and writes atomically
 * (lockedConfigWrite.ts), so the subsystems sharing a file never lose each
 * other's sections.
 */

import * as path from 'path';
import { parseDocument, stringify as stringifyYaml } from 'yaml';

import { deepMerge, isPlainObject } from './configLayers';
import { readConfigFileOnce, updateConfigFileLocked, type ConfigFileFormat, type LockedWriteOptions } from './lockedConfigWrite';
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

/** How the quest files are read and written: YAML. */
export const QUEST_FILE_FORMAT: ConfigFileFormat = {
    parse: (raw) => {
        try {
            const doc = parseDocument(raw);
            if (doc.errors.length) { return undefined; }
            const parsed = doc.toJSON();
            return isPlainObject(parsed) ? parsed : undefined;
        } catch { return undefined; }
    },
    stringify: (content) => stringifyYaml(content),
};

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

/** A quest file read: its content (`{}` when there is none), or `unreadable` when it does not parse. */
export function readQuestFile(filePath: string): { exists: boolean; content: Doc; unreadable?: boolean } {
    try {
        const read = readConfigFileOnce(filePath, QUEST_FILE_FORMAT);
        if (!read.exists) { return { exists: false, content: {} }; }
        return read.content ? { exists: true, content: read.content } : { exists: true, content: {}, unreadable: true };
    } catch {
        return { exists: true, content: {}, unreadable: true };
    }
}

/**
 * Change the quest file `filePath` under its lock: `apply` gets what it holds
 * now (its older compaction section migrated first) and answers the new
 * content, written atomically. Throws — nothing written — when the file does
 * not parse or the lock is not had.
 */
export function updateQuestFile(filePath: string, apply: (current: Doc) => Doc, opts: LockedWriteOptions = {}): Doc {
    return updateConfigFileLocked(filePath, (current) => apply(migrateLegacyCompaction(current) ?? current), QUEST_FILE_FORMAT, opts).content;
}

/** Migrate the quest file's older compaction section in place, when it has one (first access). True when it was moved. */
export function migrateQuestFileCompaction(filePath: string): boolean {
    const read = readQuestFile(filePath);
    if (read.unreadable || read.content[LEGACY_COMPACTION_SECTION] === undefined) { return false; }
    updateQuestFile(filePath, (doc) => doc);
    return true;
}
