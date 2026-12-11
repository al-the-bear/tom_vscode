/**
 * extensionConfigStore — the single owner of the two consolidated per-quest
 * extension-config YAML files.
 *
 * Several extension subsystems keep small bits of per-quest state that used to
 * live in their own files (`telegram.<host>.<quest>.yaml`) or, worse, in the shared workspace
 * `tom_vscode_extension.json` (CLI / MCP server autostart). Those are now
 * consolidated into exactly two files, both under `_ai/quests/{questId}/config/`:
 *
 *   - `extension_config.{questId}.yaml`           — machine-INDEPENDENT settings
 *     that should be the same on every host (e.g. the telegram notification
 *     preferences, allow-list, chat id).
 *
 *   - `extension_config.{hostSlug}.{questId}.yaml` — machine-SPECIFIC settings.
 *     The `_ai` clone is a single checkout symlinked into every workspace and
 *     synced across the fleet, so per-host state (the quest keeper's heartbeat
 *     setup marker, the telegram bot token env + enable/autostart, CLI / MCP server autostart)
 *     carries the host slug to avoid clobbering across machines.
 *
 * Both files are *section* documents: each subsystem owns one top-level key
 * (`telegram`, `cliServer`, `mcpServer`, `questKeeperHeartbeatSetup`, …). Reads/writes are
 * section-scoped and preserve unknown sections, so the subsystems never tread on
 * each other when they share a file. Every write takes the file's lock, re-reads
 * it there and writes atomically (utils/questConfigLayer.ts).
 *
 * The section `config:` is the quest layer of the extension configuration: keys
 * of `tom_vscode_extension.json` for this quest (the quest file) and this host
 * (the host file), merged by TomAiConfiguration after the workspace layer. Its
 * writers are {@link readQuestConfigOverlay} / {@link updateQuestConfigOverlay}.
 *
 * This module is intentionally low-level (depends only on `utils/`), so any
 * handler/manager can import it without an import cycle.
 */

import { deputySettingToYaml, normalizeDeputySetting, type DeputySettingValue } from '../utils/deputySetting';

/** The quest file's section of the deputy setting (07_cex4). */
const QUEST_DEPUTY_KEY = 'deputy';
import { layoutWorkspaceFolder } from '../utils/workspaceLayout';
import { QUEST_REVISIONING_MODE_KEY } from '../utils/revisioningMode';
import * as path from 'path';
import { WsPaths } from '../utils/workspacePaths';
import { FsUtils } from '../utils/fsUtils';
import { logConfigAccess } from '../utils/toolLog';
import { sanitizeQuestSegment } from '../utils/questPaths';
import { DEFAULT_RESOURCES_SECTION, normalizeDefaultResources, type RefusedResource } from '../utils/defaultResources';
import { WORK_TYPE_SECTION, normalizeWorkTypeSettings, type WorkTypeSettings } from '../utils/workType';
import {
    QUEST_CONFIG_SECTION, migrateQuestFileCompaction, questFolderOf, questLayerFiles, questOverlayOf, updateQuestFile,
} from '../utils/questConfigLayer';
import {
    getMcpServerSettings,
    loadSendToChatConfig,
    type McpServerConfig,
    type ResolvedMcpServerSettings,
} from '../utils/sendToChatConfig';

// ============================================================================
// Section keys
// ============================================================================

/** Top-level section key (both files) holding telegram settings. */
export const SECTION_TELEGRAM = 'telegram';
/** Top-level section key in the machine file holding CLI-server autostart. */
export const SECTION_CLI_SERVER = 'cliServer';
/** Top-level section key in the machine file holding MCP-server autostart. */
export const SECTION_MCP_SERVER = 'mcpServer';

/**
 * Telegram fields that are machine-SPECIFIC and therefore live in the machine
 * file (each host runs its own bot token / enable / autostart). Everything else
 * (notification preferences, allow-list, chat id, poll interval) is
 * machine-independent and lives in the quest file.
 */
export const MACHINE_TELEGRAM_FIELDS: readonly string[] = ['enabled', 'autostart', 'botTokenEnv'];

// ============================================================================
// Path resolution
// ============================================================================

type Doc = Record<string, any>;

/** Normalise a quest id into a filename-safe segment, defaulting to `default`. */
function resolveQuestId(questId?: string): string {
    return sanitizeQuestSegment((questId ?? WsPaths.getWorkspaceQuestId() ?? '').trim());
}

/** Absolute path of the folder `_ai/quests/{questId}`, with a workspace fallback. */
function questFolderPath(safeQuest: string): string {
    return questFolderOf(WsPaths.aiRoot, layoutWorkspaceFolder() ?? '', safeQuest);
}

/** Absolute path of `_ai/quests/{questId}/{fileName}` (the legacy per-subsystem files' place). */
function questFilePath(safeQuest: string, fileName: string): string {
    return path.join(questFolderPath(safeQuest), fileName);
}

/** Path to the machine-INDEPENDENT quest config file. */
export function questConfigPath(questId?: string): string {
    const safeQuest = resolveQuestId(questId);
    return questLayerFiles(questFolderPath(safeQuest), WsPaths.hostSlug(), safeQuest).quest;
}

/** Path to the machine-SPECIFIC quest config file. */
export function machineConfigPath(questId?: string): string {
    const safeQuest = resolveQuestId(questId);
    return questLayerFiles(questFolderPath(safeQuest), WsPaths.hostSlug(), safeQuest).host;
}

// ============================================================================
// Whole-document IO
// ============================================================================

function readDoc(filePath: string): Doc {
    const raw = FsUtils.safeReadYaml<Doc>(filePath);
    return raw && typeof raw === 'object' ? raw : {};
}

/** Read the whole machine-independent quest document (`{}` when absent). */
export function readQuestDoc(questId?: string): Doc {
    return readDoc(questConfigPath(questId));
}

/** Read the whole machine-specific document (`{}` when absent). */
export function readMachineDoc(questId?: string): Doc {
    return readDoc(machineConfigPath(questId));
}

// ============================================================================
// Section-scoped IO (preserves unknown sections)
// ============================================================================

function readSection<T = any>(filePath: string, key: string): T | undefined {
    const doc = readDoc(filePath);
    const value = doc[key];
    return value === undefined ? undefined : (value as T);
}

/** Set (or with `undefined` remove) one section under the file's lock, the others kept as they are then. */
function writeSection(filePath: string, key: string, value: unknown): void {
    updateQuestFile(filePath, (doc) => {
        const next: Doc = { ...doc };
        if (value === undefined) { delete next[key]; } else { next[key] = value; }
        return next;
    });
}

/** Read one section of the machine-independent quest file. */
export function readQuestSection<T = any>(key: string, questId?: string): T | undefined {
    return readSection<T>(questConfigPath(questId), key);
}

/** Read one section of the machine-specific file. */
export function readMachineSection<T = any>(key: string, questId?: string): T | undefined {
    return readSection<T>(machineConfigPath(questId), key);
}

/** Write one section of the machine-independent quest file, preserving others. */
export function writeQuestSection(key: string, value: unknown, questId?: string): void {
    writeSection(questConfigPath(questId), key, value);
}

/** The quest's work type (its `workType` section, 05_cex1; utils/workType.ts): undefined when it sets none. */
export function readQuestWorkType(questId?: string): WorkTypeSettings | undefined {
    return normalizeWorkTypeSettings(readQuestSection(WORK_TYPE_SECTION, questId));
}

/** Write the quest's work type (the whole section; undefined or no value removes it). */
export function writeQuestWorkType(value: WorkTypeSettings | undefined, questId?: string): void {
    writeQuestSection(WORK_TYPE_SECTION, normalizeWorkTypeSettings(value), questId);
}

/** The quest's revisioning mode (`revisioning_mode`, 06_cex1; utils/revisioningMode.ts): as written, undefined when unset. */
export function readQuestRevisioningMode(questId?: string): string | undefined {
    const raw = readQuestSection<unknown>(QUEST_REVISIONING_MODE_KEY, questId);
    return typeof raw === 'string' && raw.trim() ? raw.trim() : undefined;
}

/**
 * The quest's lease switch `leases.enabled` (06_cex5): the configuration key in the quest's layer (its `config:`
 * section); undefined when the quest says nothing (the workspace default applies).
 */
export function readQuestLeasesEnabled(questId?: string): boolean | undefined {
    const raw = readQuestConfigOverlay('quest', questId).leases;
    const enabled = raw && typeof raw === 'object' ? (raw as { enabled?: unknown }).enabled : undefined;
    return typeof enabled === 'boolean' ? enabled : undefined;
}

/**
 * The quest's review setting `review.setting` (07_cex9, utils/reviewSetting.ts): the configuration key in the quest's
 * layer (its `config:` section); undefined when the quest says nothing or `default`.
 */
export function readQuestReviewSetting(questId?: string): 'review' | 'no_review' | undefined {
    const raw = readQuestConfigOverlay('quest', questId).review;
    const v = raw && typeof raw === 'object' ? (raw as { setting?: unknown }).setting : undefined;
    return v === 'review' || v === 'no_review' ? v : undefined;
}

/** The quest's deputy setting (`deputy`, 07_cex4; utils/deputySetting.ts): undefined when it sets none. */
export function readQuestDeputy(questId?: string): DeputySettingValue | undefined {
    return normalizeDeputySetting(readQuestSection<unknown>(QUEST_DEPUTY_KEY, questId));
}

/** Write the quest's deputy setting (undefined removes it). */
export function writeQuestDeputy(value: DeputySettingValue | undefined, questId?: string): void {
    writeQuestSection(QUEST_DEPUTY_KEY, deputySettingToYaml(value), questId);
}

/** Write the quest's revisioning mode (undefined removes it: the default `main`). */
export function writeQuestRevisioningMode(mode: string | undefined, questId?: string): void {
    writeQuestSection(QUEST_REVISIONING_MODE_KEY, mode, questId);
}

/**
 * The quest's default resources (utils/defaultResources.ts): `defaultResources` of the machine-independent quest
 * file, in normal form; entries that are no resource are left out (a hand edit). [] when unset.
 */
export function readDefaultResources(questId?: string): string[] {
    return normalizeDefaultResources(readQuestSection<unknown>(DEFAULT_RESOURCES_SECTION, questId)).resources;
}

/**
 * Write the quest's default resources, normalised; refused (nothing written) when an entry is no resource. An
 * empty list removes the section. Answers the list written.
 */
export function writeDefaultResources(resources: readonly string[], questId?: string): { ok: true; resources: string[] } | { ok: false; refused: RefusedResource[] } {
    const { resources: normal, refused } = normalizeDefaultResources(resources);
    if (refused.length) { return { ok: false, refused }; }
    writeQuestSection(DEFAULT_RESOURCES_SECTION, normal.length ? normal : undefined, questId);
    return { ok: true, resources: normal };
}

/** Write one section of the machine-specific file, preserving others. */
export function writeMachineSection(key: string, value: unknown, questId?: string): void {
    writeSection(machineConfigPath(questId), key, value);
}

// ============================================================================
// The quest layer of the extension configuration (section `config:`)
// ============================================================================

/** Which quest file holds a quest-layer value: the quest's (every host) or this host's. */
export type QuestLayerScope = 'quest' | 'host';

function scopePath(scope: QuestLayerScope, questId?: string): string {
    return scope === 'host' ? machineConfigPath(questId) : questConfigPath(questId);
}

/**
 * The configuration keys the quest (`scope: 'quest'`) or this host's quest file
 * (`'host'`) sets — what TomAiConfiguration merges after the workspace layer.
 */
export function readQuestConfigOverlay(scope: QuestLayerScope, questId?: string): Doc {
    return questOverlayOf(readDoc(scopePath(scope, questId)));
}

/**
 * Change the configuration keys of the quest layer: `apply` gets the file's
 * `config:` section as it is under the lock (`{}` when absent) and answers the
 * new one; an empty result removes the section. The other sections are kept.
 * Answers the section written. Throws — nothing written — when the file does
 * not parse or its lock is not had.
 */
export function updateQuestConfigOverlay(scope: QuestLayerScope, apply: (config: Doc) => Doc, questId?: string): Doc {
    let written: Doc = {};
    updateQuestFile(scopePath(scope, questId), (doc) => {
        const current = doc[QUEST_CONFIG_SECTION];
        const next = apply(current && typeof current === 'object' && !Array.isArray(current) ? { ...(current as Doc) } : {});
        written = next;
        const out: Doc = { ...doc };
        if (Object.keys(next).length) { out[QUEST_CONFIG_SECTION] = next; } else { delete out[QUEST_CONFIG_SECTION]; }
        return out;
    });
    return written;
}

/** Set one top-level configuration key (`undefined`: remove it) in the quest layer. */
export function setQuestConfigKey(scope: QuestLayerScope, key: string, value: unknown, questId?: string): void {
    updateQuestConfigOverlay(scope, (config) => {
        if (value === undefined) { delete config[key]; } else { config[key] = value; }
        return config;
    }, questId);
}

// ============================================================================
// Typed helpers — CLI / MCP server autostart (machine file)
// ============================================================================

/** Whether the CLI integration server should auto-start on activation. */
export function getCliServerAutostart(questId?: string): boolean {
    return readMachineSection<{ autostart?: unknown }>(SECTION_CLI_SERVER, questId)?.autostart === true;
}

/** Persist the CLI integration server autostart flag (machine-scoped). */
export function setCliServerAutostart(value: boolean, questId?: string): void {
    writeMachineSection(SECTION_CLI_SERVER, { autostart: value === true }, questId);
}

/** Whether the standalone MCP server should auto-start on activation. */
export function getMcpServerAutostart(questId?: string): boolean {
    return readMachineSection<{ autostart?: unknown }>(SECTION_MCP_SERVER, questId)?.autostart === true;
}

/** Persist the MCP server autostart flag (machine-scoped). */
export function setMcpServerAutostart(value: boolean, questId?: string): void {
    writeMachineSection(SECTION_MCP_SERVER, { autostart: value === true }, questId);
}

// ============================================================================
// Typed helpers — MCP server settings (machine-INDEPENDENT quest file)
//
// All MCP settings other than `autostart` (enabled / host / basePort /
// apiKeyEnv / allowWriteWithoutAuth / toolsEnabled / enabledTools) are the same
// on every host, so they live in the quest file's `mcpServer` section. Only
// `autostart` is machine-scoped (the helpers above); these helpers deliberately
// never read or write it, so the two files never tread on each other.
// ============================================================================

/** Drop the machine-scoped `autostart` field so it never lands in the quest file. */
function stripMcpAutostart(raw: Doc): Doc {
    const out: Doc = {};
    for (const [key, value] of Object.entries(raw)) {
        if (key === 'autostart') { continue; }
        out[key] = value;
    }
    return out;
}

/**
 * The MCP server config: the quest file's section with this host's section
 * over it (a field this host sets wins; the host's `autostart` stays out).
 */
export function getMcpServerConfig(questId?: string): McpServerConfig {
    const quest = readQuestSection<Doc>(SECTION_MCP_SERVER, questId);
    const host = readMachineSection<Doc>(SECTION_MCP_SERVER, questId);
    const q = quest && typeof quest === 'object' ? stripMcpAutostart(quest) : {};
    const h = host && typeof host === 'object' ? stripMcpAutostart(host) : {};
    return { ...q, ...h } as McpServerConfig;
}

/**
 * One field of a section in the quest file (`layer: 'quest'`) or this host's
 * file (`'questHost'`): set, or with `undefined` removed (the section goes
 * when it is left empty). The configuration editor's per-layer writes.
 */
export function writeSectionField(layer: 'quest' | 'questHost', section: string, field: string, value: unknown, questId?: string): void {
    const filePath = layer === 'quest' ? questConfigPath(questId) : machineConfigPath(questId);
    updateQuestFile(filePath, (doc) => {
        const next: Doc = { ...doc };
        const sec: Doc = next[section] && typeof next[section] === 'object' ? { ...(next[section] as Doc) } : {};
        if (value === undefined) { delete sec[field]; } else { sec[field] = value; }
        if (Object.keys(sec).length) { next[section] = sec; } else { delete next[section]; }
        return next;
    });
}

/** Persist the machine-independent MCP server config to the quest file. */
export function setMcpServerConfig(config: McpServerConfig, questId?: string): void {
    const source = config && typeof config === 'object' ? (config as Doc) : {};
    writeQuestSection(SECTION_MCP_SERVER, stripMcpAutostart(source), questId);
}

/**
 * Fully-resolved MCP server settings sourced from the quest file and run through
 * the shared resolver (so the documented defaults apply consistently).
 */
export function readEffectiveMcpServerSettings(questId?: string): ResolvedMcpServerSettings {
    // `keylessNetworks` holds for every quest in the layered configuration (the root's), unless the quest names its own.
    return getMcpServerSettings(getMcpServerConfig(questId), loadSendToChatConfig()?.mcpServer);
}

// ============================================================================
// Telegram split / merge
// ============================================================================

/** Split a raw telegram object into its machine-specific subset. */
function machineTelegramSubset(raw: Doc): Doc {
    const out: Doc = {};
    for (const field of MACHINE_TELEGRAM_FIELDS) {
        if (raw[field] !== undefined) { out[field] = raw[field]; }
    }
    return out;
}

/** Split a raw telegram object into its machine-independent subset. */
function questTelegramSubset(raw: Doc): Doc {
    const out: Doc = {};
    for (const [key, value] of Object.entries(raw)) {
        if (key === 'botToken') { continue; } // never persisted (derived from env)
        if (MACHINE_TELEGRAM_FIELDS.includes(key)) { continue; }
        out[key] = value;
    }
    return out;
}

/**
 * Effective raw telegram settings: the machine-independent quest section
 * overlaid with the machine-specific section. Returns `undefined` when neither
 * section exists, so callers can fall back to a legacy source.
 */
export function readMergedTelegramRaw(questId?: string): Doc | undefined {
    const quest = readQuestSection<Doc>(SECTION_TELEGRAM, questId);
    const machine = readMachineSection<Doc>(SECTION_TELEGRAM, questId);
    if (quest === undefined && machine === undefined) { return undefined; }
    return { ...(quest ?? {}), ...(machine ?? {}) };
}

/**
 * Persist a raw telegram object by splitting it across the two files:
 * machine-specific fields to the machine file, the rest to the quest file. The
 * runtime-resolved `botToken` is never written (derived from the env var).
 */
export function writeSplitTelegramRaw(raw: Doc, questId?: string): void {
    const source = raw && typeof raw === 'object' ? raw : {};
    writeQuestSection(SECTION_TELEGRAM, questTelegramSubset(source), questId);
    writeMachineSection(SECTION_TELEGRAM, machineTelegramSubset(source), questId);
}

// ============================================================================
// One-time migration from the legacy per-subsystem files
// ============================================================================

/**
 * Migrate the legacy per-subsystem config files for a quest into the two
 * consolidated files. Idempotent: each piece is migrated only when the
 * destination section is still absent, so re-running on an already-migrated
 * quest is a no-op. The legacy files are NOT deleted here — removal from git is
 * a separate, deliberate step.
 *
 * Sources migrated:
 *   - `telegram.{host}.{quest}.yaml`       → split telegram sections.
 *   - `tom_vscode_extension.json`          → machine `cliServer` / `mcpServer`
 *     autostart (from `bridge.cliServerAutostart` / `mcpServer.autoStart`) and
 *     the quest `mcpServer` section (the remaining, machine-independent MCP
 *     settings from the shared `mcpServer` block).
 */
export function migrateQuestExtensionConfig(questId?: string): void {
    const safeQuest = resolveQuestId(questId);
    migrateLegacyTelegram(safeQuest);
    migrateLegacyAutostart(safeQuest);
    migrateLegacyMcpServerSettings(safeQuest);
    migrateLegacyCompactionOverride(safeQuest);
}

/**
 * The older per-quest compaction override (a top-level `compaction` section of
 * the quest file) becomes `config.compaction`, the quest layer's. Idempotent.
 */
function migrateLegacyCompactionOverride(safeQuest: string): void {
    const file = questConfigPath(safeQuest);
    try {
        if (migrateQuestFileCompaction(file)) { logConfigAccess('extensionConfigStore.migrate', file, { action: 'migrated', note: 'compaction → config.compaction' }); }
    } catch (err) {
        // Read as it is meanwhile (questOverlayOf takes the older section too); migrated at the next activation.
        logConfigAccess('extensionConfigStore.migrate', file, { action: 'migrate-failed', note: err instanceof Error ? err.message : String(err) });
    }
}

function migrateLegacyTelegram(safeQuest: string): void {
    if (readMergedTelegramRaw(safeQuest) !== undefined) { return; }
    const legacyPath = questFilePath(
        safeQuest,
        `telegram.${WsPaths.hostSlug()}.${safeQuest}.yaml`,
    );
    const legacy = FsUtils.safeReadYaml<Doc>(legacyPath);
    if (legacy && typeof legacy === 'object') {
        writeSplitTelegramRaw(legacy, safeQuest);
    }
}

function migrateLegacyAutostart(safeQuest: string): void {
    const cliMissing = readMachineSection(SECTION_CLI_SERVER, safeQuest) === undefined;
    const mcpMissing = readMachineSection(SECTION_MCP_SERVER, safeQuest) === undefined;
    if (!cliMissing && !mcpMissing) { return; }

    const legacy = readLegacyWorkspaceConfigRaw();
    if (!legacy) { return; }
    if (cliMissing && legacy.bridge?.cliServerAutostart !== undefined) {
        setCliServerAutostart(legacy.bridge.cliServerAutostart === true, safeQuest);
    }
    if (mcpMissing && legacy.mcpServer?.autoStart !== undefined) {
        setMcpServerAutostart(legacy.mcpServer.autoStart === true, safeQuest);
    }
}

/**
 * Migrate the machine-independent MCP server settings out of the shared
 * `tom_vscode_extension.json` `mcpServer` block into the quest file's
 * `mcpServer` section. Idempotent: only runs while the quest section is still
 * absent. The legacy `autoStart` field is intentionally NOT migrated here — it
 * is machine-scoped and handled by {@link migrateLegacyAutostart}.
 */
function migrateLegacyMcpServerSettings(safeQuest: string): void {
    if (readQuestSection(SECTION_MCP_SERVER, safeQuest) !== undefined) { return; }
    const legacy = readLegacyWorkspaceConfigRaw();
    const mcp = legacy?.mcpServer;
    if (!mcp || typeof mcp !== 'object') { return; }
    const settings = stripMcpAutostart(mcp);
    // `autoStart` was the legacy spelling of the machine-scoped autostart flag;
    // drop it too so only machine-independent settings reach the quest file.
    delete settings.autoStart;
    // `keylessNetworks` is a key of the layered configuration (it holds for every quest): never copied into one.
    delete settings.keylessNetworks;
    if (Object.keys(settings).length > 0) {
        writeQuestSection(SECTION_MCP_SERVER, settings, safeQuest);
    }
}

/**
 * Read the legacy workspace `tom_vscode_extension.json` raw, for the one-time
 * autostart migration. Resolves the workspace `.tom/` config (the primary
 * branch of the handler's config-path resolution); a missing/invalid file
 * yields `undefined`.
 */
function readLegacyWorkspaceConfigRaw(): Doc | undefined {
    const configPath = WsPaths.wsConfig(WsPaths.configFileName);
    if (!configPath) { return undefined; }
    return FsUtils.safeReadJson<Doc>(configPath);
}
