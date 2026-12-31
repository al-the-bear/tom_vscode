/**
 * Brings every quest under `_ai` to the current file formats, in one run.
 *
 * A window migrates its own quest's storage the first time it runs a build
 * that knows the new layout (sessionStorage.ts), and only once per machine (a
 * machine-local marker). Quests no window opens stay on the old layout, and a
 * file a window of an older build wrote after the marker, or a reconcile
 * brought from another machine, is never picked up. This walks every quest,
 * whatever the marker says, and with `apply: false` lists what it would do.
 *
 * Steps, per quest:
 *   - storage: the per-quest scratch files, the Anthropic trail pair, the
 *     quest's live trail, the raw Anthropic trail and flat quest memory move
 *     into this host's `default@default` session storage
 *     (`history/<host>/sessions/default@default/`, rules: sessionStorage.ts);
 *     the compacted history and its snapshots at `history/` stay, as the
 *     quest's own history. A file the session already has is merged with the
 *     reconcile's merge driver (`merge`); a machine-local scratch file keeps
 *     the newer copy; a tool result whose number is taken gets the next free
 *     one. The raw trail's `current_prompt.*` files are deleted;
 *     `last_request*` stays.
 *   - sessions: a record stored as `fork-from-base` becomes `per-prompt`.
 *   - legacy config: the old count-based refresh's own files
 *     `quest-refresh.yaml` / `quest-refresh.<host>.<quest>.yaml` are removed
 *     (nothing reads their state since format version 13).
 *   - todos: `user_action: true` where the tag `user-action` says so.
 *   - Telegram settings: the AI Conversation panel's notification settings
 *     (REMOVED_TELEGRAM_KEYS) leave the `telegram` section of the quest's
 *     `extension_config.<quest>.yaml`. Format version 7.
 *   - process state: a `process-state.<quest>.yaml` holding one position at
 *     its top becomes a stack of that one level (processDefinition.ts,
 *     ProcessStateStack); its `updated` time stays. Format version 2.
 *   - default run: a process the quest still follows on `default` moves into
 *     a run of its own with its chat variables, sessions and queued items;
 *     `default` keeps no process (defaultRunMigration.ts). Format version 9.
 *   - quest products: the folder quest's record gets its `key`, and a quest
 *     that already has exactly one specification folder its one product;
 *     what is left (a repo quest's record, two specifications) is a note,
 *     which does not stop the stamp (questProductsMigration.ts). Format
 *     version 12.
 *   - quest keeper (questKeeperMigration.ts): the attention notes
 *     `quest_refresh.<quest>.md` become `quest_keeper.<quest>.md`, and the old
 *     refresh's `questRefresh` section leaves the quest's extension
 *     configurations. Format version 13.
 *   - process state into todos (processStateMigration.ts): every
 *     `config/process-state.<quest>[.<run>].yaml` whose top level names a
 *     process becomes a todo `proc<n>_<date code>-<run>` carrying it (its
 *     stack, its declared run parameters, its lane), this machine's open
 *     queue items of the process are linked to it, and the file moves to
 *     `config/migrated/`; a file without a process moves without a todo; a
 *     file that does not parse, or whose todo could not be written, stays
 *     and is a note (the next start tries again). Format version 14.
 *   - queue runs per quest (queueRunsMigration.ts, machine-local): each
 *     quest's `runs-by-quest` entry of `queue/queue-settings.yaml` keeps only
 *     the runs the quest uses (standard runs, its todo process lanes, its
 *     sessions, its run state files, its queue items); the old shared `runs:`
 *     is split into the quests that use each run and removed. Format version
 *     15.
 *   - scope.project retired (scopeProjectMigration.ts): every todo file under
 *     `_ai` (live, archived and deleted siblings, `workspace.todo.yaml`, the
 *     session todo lists) has each `scope.project` added to `scope.projects`
 *     (first, when missing) and the key removed. Format version 16.
 * And once for the workspace:
 *   - the legacy `mcpServer` block of `.tom/tom_vscode_extension.json` folds
 *     into each quest's existing `extension_config.<quest>.yaml` that has no
 *     `mcpServer` section (as the extension does when a window opens), and is
 *     removed — all but `keylessNetworks`, a key of the layered configuration,
 *     which stays there and is never folded into a quest;
 *   - `blocking` (the reverse of `blocked_by`) is filled on every live todo;
 *   - the Anthropic profiles of that config: `thinkingEnabled` /
 *     `thinkingBudgetTokens` become `thinking` / `legacyThinkingBudgetTokens`
 *     (thinkingAndEffort.ts). Format version 3;
 *   - the user-message template `explain-and-ask` becomes Explain TODO
 *     (`explain-todo`, explainTodoTemplate.ts), and every setting naming the
 *     old id names the new one — in that config and in the user-global
 *     overlay (`userConfigPath`). Format version 4. A YAML overlay keeps its
 *     comments and the text of every value a step did not change, in this
 *     and every later step that edits it;
 *   - the removed panels (localLlmProfileMigration.ts): every
 *     `localLlm.profiles` entry becomes an Anthropic profile `local-<key>` on
 *     its Local LLM configuration and the block goes; and, when the files come
 *     from a format version below 5, what only those panels wrote is deleted.
 *     Format version 5;
 *   - `copilot.templates` and `copilot.defaultTemplate` are removed from that
 *     config and the user overlay, nothing of them copied. Format
 *     version 6;
 *   - the Local LLM panel's top-level `localLlm` keys (ollamaUrl, model,
 *     temperature, stripThinkingTags, resultTemplate, the trail settings,
 *     toolsEnabled, models) are removed from that config and the user
 *     overlay; `configurations` and `tools` stay (localLlmProfileMigration.ts).
 *     Format version 7;
 *   - the removed tools tomAi_askCopilot / tomAi_askBigBrother
 *     (removedAskTools.ts): `localLlm.tools` is removed from that config and
 *     the user overlay, and their names (and the old `tom_ask…` ones) from
 *     every tool list there, in the quests' `extension_config.<quest>.yaml`
 *     (the MCP server's `enabledTools`) and in the role types'
 *     `role-type.yaml`. Format version 8;
 *   - every `${{ … }}` JavaScript placeholder of that config, the user overlay
 *     and the process definitions (`_ai/processes/<id>/<id>.process.yaml`)
 *     is written in the expression language (templateExpression.ts); a
 *     template that cannot be converted stays as it was and is a problem.
 *     Format version 7;
 *   - every aspect's definition `_ai/aspect_guidelines/<aspect>/section.yaml`
 *     becomes `aspect.yaml`, its `options:` `choices:`, its schema line the
 *     new schema (aspectFileMigration.ts); a folder with both files is a
 *     problem. Format version 10;
 *   - format version 11, every quest folder into the layout of
 *     ai_format_migration.md § 3.2 (formatV11/):
 *       - config files (first, before every other step): every quest's
 *         `process-state.<q>[.<run>].yaml` and `extension_config[.<host>].<q>.yaml`
 *         move into the quest's `config/`; an identical target removes the
 *         old file, a different one is a problem; stale `*.tmp` of these files
 *         are deleted (configFiles.ts);
 *       - notes, memory, Q&A journal (notesMemoryQa.ts): `quest-notes.<q>.md`
 *         → `notes/quest-notes.md`; `_ai/memory/<q>/` → `quests/<q>/memory/`
 *         (the default session's files curated, the other sessions' this
 *         host's candidates, `history/` snapshots to the quest's `history/`),
 *         `_ai/memory/` removed; `questions.<q>.md` / `decisions.<q>.md` →
 *         blocks of `qa.<host>.<q>.md`, then removed;
 *       - host sessions (hostSessions.ts): the summary pairs become turns of
 *         `history/trail.<host>.md`; session definitions and storage move to
 *         `history/<host>/` (a session's old compacted history stays for the
 *         quest history's first build; `current_prompt` and the old marker
 *         go; a later host copies another host's definition without its
 *         conversation);
 *       - Copilot and reminder leftovers (copilotLeftovers.ts): stored
 *         `transport: copilot` as `anthropic`; the answer-wrapper, request-id
 *         and reminder keys of queue items, queue settings and timed requests
 *         dropped; reminder items deleted; the `copilot` / `reminders`
 *         configuration sections dropped; the Copilot drafts, answer files,
 *         raw trail and trail pairs deleted; the change source `copilot` as
 *         `agent`;
 *       - untrack (last): the tracked machine-local and derived files the
 *         ignore rules cover leave git's index (`git rm --cached`, `untrack`);
 *   - format version 13: the old refresh prompt becomes the quest keeper's
 *     heartbeat template `questKeeperHeartbeat.prompt` (when none is set) and
 *     `questRefresh` leaves that config and the user overlay
 *     (questKeeperMigration.ts);
 *   - issues into quests (issuesIntoQuestsMigration.ts): while the workspace's
 *     `buildkit_master.yaml` has `issuekit: issue_tracking:` without `migrated:`,
 *     `issuekit :migrate-issues` (the caller's runner) moves the old issues into
 *     their quests; a missing issuekit or token, or a failure, is a note;
 *   - last, when nothing is left as a problem: `_ai/format-version.yaml` gets
 *     the format version this build migrated to and the date
 *     (aiFormatVersion.ts). A stamp newer than this build is a problem and is
 *     left as it is.
 *
 * Idempotent: a second run lists nothing. vscode-free; the merge drivers are
 * passed in (scripts/migrate-ai-formats.cjs runs the ones git has registered).
 */

import { migrateQueueRunsByQuest } from './queueRunsMigration';
import { migrateScopeProject } from './scopeProjectMigration';
import { migrateQuestProducts } from './questProductsMigration';
import { migrateIssuesIntoQuests, type IssuekitRunner } from './issuesIntoQuestsMigration';
import { migrateQuestKeeperFiles, migrateRefreshSettings } from './questKeeperMigration';
import { migrateProcessStateFiles, migratedLine } from './processStateMigration';
import * as fs from 'fs';
import * as path from 'path';
import { isDeepStrictEqual } from 'util';
import { Document, isMap, isScalar, isSeq, parse as parseYaml, parseDocument, visit, YAMLMap } from 'yaml';

import {
    MIGRATION_MARKER_FILE,
    SESSIONS_FOLDER,
    SESSION_LIVE_TRAIL_FILE,
    SESSION_TRAIL_FOLDER,
    STORAGE_VERSION,
    TOOL_RESULTS_FOLDER,
    nextFreeToolResultIndex,
} from '../services/sessionStorage';
import { migrateProfileThinkingKeys } from './thinkingAndEffort';
import { DEFAULT_RUN_SESSION, LEGACY_DEFAULT_SESSION } from './runSessions';
import { renameExplainTemplate } from './explainTodoTemplate';
import { dropCopilotTemplates } from './userMessageTemplateLookup';
import { convertTemplateText } from './templateExpression';
import { defaultLocalLlmConfigId, dropLocalLlmPanelKeys, dropRemovedPanelSections, localLlmProfileToAnthropic, removedPanelPaths, REMOVED_PANELS_FORMAT_VERSION, type LocalLlmProfileEntry } from './localLlmProfileMigration';
import { migrateDefaultRunProcess } from './defaultRunMigration';
import { isFlatProcessStateText, parseProcessStateStack, processStateUpdated, stringifyProcessStateStack } from './processDefinition';
import { AI_FORMAT_FILE, AI_FORMAT_VERSION, localDate, readAiFormatStamp, writeAiFormatStamp } from './aiFormatVersion';
import { expectedBlocking, liveQuestTodoFiles, relationsOfText, sameRefs } from 'tom_aiom_ts_api';
import { pomContextForAi } from './pomContext';
import { setBlocking } from './todoYamlDocument';
import { mergeYamlLayout } from './yamlLayoutMerge';
import { dropAskToolNamesFromYaml, dropAskToolSettings } from './removedAskTools';
import { aspectDefinitionText, DEFINITION_FILE, LEGACY_DEFINITION_FILE } from './aspectFileMigration';
import { compactTrailMaxEntries, trimCompactTrailContent } from './compactTrailTrim';
import type { V11Context, V11Step } from './formatV11/context';
import { migrateV11ConfigFiles } from './formatV11/configFiles';
import { sharedExtensionConfigFile } from './questConfigFiles';
import { processStateFile } from './legacyProcessStateFiles';
import { migrateV11NotesMemoryQa } from './formatV11/notesMemoryQa';
import { migrateV11HostSessions, untrackIgnoredV11 } from './formatV11/hostSessions';
import { migrateV11CopilotLeftovers } from './formatV11/copilotLeftovers';

/** The reconcile's merge drivers (buildkit `:merge-driver`, utils/aiMergeDrivers.ts). */
/**
 * The Telegram settings of the removed AI Conversation panel's notifications,
 * which nothing reads (format version 7): dropped from every quest's
 * `extension_config.<quest>.yaml` `telegram` section.
 */
export const REMOVED_TELEGRAM_KEYS: readonly string[] = ['notifyOnStart', 'notifyOnTurn', 'notifyOnEnd', 'includeResponseText', 'maxResponseChars'];

export type MergeDriver = 'ai-trail' | 'ai-history-json' | 'ai-history-md' | 'ai-block-history';

export interface FormatMigrationOptions {
    /** The `_ai` folder. */
    aiRoot: string;
    /** This machine's host slug (the `<host>` of `extension_config.<host>.<quest>.yaml`). */
    hostSlug: string;
    /** false: list the changes, write nothing. */
    apply: boolean;
    /** Merge `legacy` into `target` the way a reconcile merges; the merged text, or undefined when it failed. */
    merge: (driver: MergeDriver, target: string, legacy: string) => string | undefined;
    /** The workspace config holding the legacy `mcpServer` block (`.tom/tom_vscode_extension.json`). */
    workspaceConfigPath?: string;
    /** Only these quests (default: every folder under `quests/`). The workspace-wide steps still run. */
    quests?: string[];
    /** The user-global overlay (`~/.tom/vscode/tom_vscode_extension.user.yaml`), when it exists. */
    userConfigPath?: string;
    /** The format version to stamp (default AI_FORMAT_VERSION; tests). */
    formatVersion?: number;
    /** Today, for the stamp (default the local date; tests). */
    today?: string;
    /**
     * The turns a compact trail file keeps after its merge (`trail.compact.maxEntries`). Default: the
     * workspace config's (`workspaceConfigPath`), else COMPACT_TRAIL_DEFAULT_MAX_ENTRIES.
     */
    compactTrailMaxEntries?: number;
    /** The Tom root the quest records' paths are relative to (default: the folder holding the real `_ai`). */
    root?: string;
    /** `git rm --cached` in `aiRoot` (format version 11, step `untrack`); undefined: no git. */
    untrack?: V11Context['untrack'];
    /** The tracked files the ignore rules cover (`git ls-files -ci --exclude-standard`); undefined: no git. */
    trackedIgnored?: V11Context['trackedIgnored'];
    /** The workspace folder holding `buildkit_master.yaml` (step `issues-into-quests`); undefined: the step lists nothing. */
    workspaceRoot?: string;
    /** Runs issuekit in the workspace root (step `issues-into-quests`); undefined: the step only says it will run. */
    runIssuekit?: IssuekitRunner;
}

export interface FormatChange {
    /** The quest, or `(workspace)`. */
    quest: string;
    step: 'storage' | 'sessions' | 'legacy-config' | 'mcpServer' | 'blocking' | 'user_action' | 'process-state' | 'profiles' | 'templates' | 'copilot-templates' | 'local-llm-profiles' | 'removed-panels' | 'local-llm-keys' | 'telegram-settings' | 'expressions' | 'removed-ask-tools' | 'default-run' | 'aspect-files' | 'quest-products' | 'quest-keeper' | 'process-state-into-todos' | 'queue-runs-by-quest' | 'scope-project' | 'issues-into-quests' | 'format-version' | V11Step;
    detail: string;
}

export interface FormatMigrationResult {
    changes: FormatChange[];
    /** What could not be migrated and stays as it is. */
    problems: FormatChange[];
    /** What is reported and left as it is on purpose; unlike a problem it does not stop the stamp. */
    notes?: FormatChange[];
}

const SCRATCH_FILES = new Set(['rawTurns.json', 'compaction_rounds.json']);

function isCompactTrailPair(name: string, quest: string): boolean {
    return name === `${quest}.anthropic.prompts.md` || name === `${quest}.anthropic.answers.md`;
}

function driverFor(name: string, quest: string): MergeDriver | undefined {
    if (name === SESSION_LIVE_TRAIL_FILE || isCompactTrailPair(name, quest)) { return 'ai-trail'; }
    if (name === 'history.json') { return 'ai-history-json'; }
    if (name === 'history.md') { return 'ai-history-md'; }
    if (name === 'compacted_history.md') { return 'ai-block-history'; }
    return undefined;
}

/**
 * The `yaml` writer's `indentSeq` for a file: false when its block sequences
 * sit at their key's own indent (`- x` under `key:`), so they are written
 * back as found.
 */
function indentSeqOf(text: string): boolean {
    return !/^( *)[^\s#-][^\n]*:\n\1- /m.test(text);
}

/**
 * `config` as YAML in the layout of `original`: every entry whose value did
 * not change keeps its text, comments and blank lines (yamlLayoutMerge.ts);
 * changed ones are written in the file's sequence style. Should the merge not
 * read back as `config`, the plain encoding is written.
 */
function yamlKeepingLayout(original: string, config: unknown): string {
    const encoded = new Document(config).toString({ indentSeq: indentSeqOf(original) });
    const merged = mergeYamlLayout(original, encoded);
    return isDeepStrictEqual(parseYaml(merged), parseYaml(encoded)) ? merged : encoded;
}

function list(folder: string): fs.Dirent[] {
    try { return fs.readdirSync(folder, { withFileTypes: true }); } catch { return []; }
}

/** Every file below `folder`, relative to it. */
function filesBelow(folder: string, rel = ''): string[] {
    const out: string[] = [];
    for (const e of list(path.join(folder, rel))) {
        const r = rel ? path.join(rel, e.name) : e.name;
        if (e.isDirectory()) { out.push(...filesBelow(folder, r)); } else if (e.isFile()) { out.push(r); }
    }
    return out;
}

function removeEmptyDirs(folder: string): void {
    for (const e of list(folder)) {
        if (e.isDirectory()) { removeEmptyDirs(path.join(folder, e.name)); }
    }
    try { if (fs.readdirSync(folder).length === 0) { fs.rmdirSync(folder); } } catch { /* gone or not empty */ }
}

class Run {
    readonly result: FormatMigrationResult = { changes: [], problems: [] };
    constructor(readonly opts: FormatMigrationOptions) {}

    rel(p: string): string { return path.relative(this.opts.aiRoot, p).split(path.sep).join('/'); }

    /** The folder of `quest`. */
    private questFolder(quest: string): string { return path.join(this.opts.aiRoot, 'quests', quest); }

    /**
     * The file a quest's config file (`config/…`, questConfigFiles.ts) is read from. On a dry run the step
     * `config-files` (formatV11/configFiles.ts) has moved nothing, so a file still at the quest folder's top
     * level is read there, and the dry run lists what the run would do.
     */
    configInput(file: string): string {
        if (this.opts.apply || fs.existsSync(file)) { return file; }
        const top = path.join(path.dirname(path.dirname(file)), path.basename(file));
        return fs.existsSync(top) ? top : file;
    }
    change(quest: string, step: FormatChange['step'], detail: string): void { this.result.changes.push({ quest, step, detail }); }
    problem(quest: string, step: FormatChange['step'], detail: string): void { this.result.problems.push({ quest, step, detail }); }
    note(quest: string, step: FormatChange['step'], detail: string): void { (this.result.notes ??= []).push({ quest, step, detail }); }

    // ---- storage ----------------------------------------------------------

    /** Move (or merge) one legacy file into its place in the session. Answers whether anything was done. */
    private compactMax: number | undefined;

    /** `trail.compact.maxEntries`: the option, else the workspace config's, else the default. */
    private compactTrailMax(): number {
        if (this.compactMax === undefined) {
            let trail: unknown;
            if (this.opts.compactTrailMaxEntries === undefined && this.opts.workspaceConfigPath) {
                try { trail = (JSON.parse(fs.readFileSync(this.opts.workspaceConfigPath, 'utf8')) as { trail?: unknown }).trail; } catch { /* the default */ }
            }
            this.compactMax = this.opts.compactTrailMaxEntries !== undefined
                ? compactTrailMaxEntries({ compact: { maxEntries: this.opts.compactTrailMaxEntries } })
                : compactTrailMaxEntries(trail);
        }
        return this.compactMax;
    }

    private place(quest: string, from: string, to: string, opts: { tool?: { folder: string; next: Map<string, number> } } = {}): boolean {
        const { apply } = this.opts;
        if (!fs.existsSync(to)) {
            this.change(quest, 'storage', `move ${this.rel(from)} -> ${this.rel(to)}`);
            if (apply) { fs.mkdirSync(path.dirname(to), { recursive: true }); fs.renameSync(from, to); }
            return true;
        }
        const name = path.basename(to);
        if (opts.tool) {
            const folder = opts.tool.folder;
            const n = opts.tool.next.get(folder) ?? nextFreeToolResultIndex(folder);
            opts.tool.next.set(folder, n + 1);
            const renamed = path.join(folder, `t${n}.json`);
            this.change(quest, 'storage', `move ${this.rel(from)} -> ${this.rel(renamed)} (number taken)`);
            if (apply) { fs.renameSync(from, renamed); }
            return true;
        }
        if (fs.readFileSync(from).equals(fs.readFileSync(to))) {
            this.change(quest, 'storage', `remove ${this.rel(from)} (identical to ${this.rel(to)})`);
            if (apply) { fs.unlinkSync(from); }
            return true;
        }
        if (SCRATCH_FILES.has(name)) {
            const legacyNewer = fs.statSync(from).mtimeMs > fs.statSync(to).mtimeMs;
            this.change(quest, 'storage', legacyNewer
                ? `replace ${this.rel(to)} with the newer ${this.rel(from)}`
                : `remove ${this.rel(from)} (the session's copy is newer)`);
            if (apply) { if (legacyNewer) { fs.renameSync(from, to); } else { fs.unlinkSync(from); } }
            return true;
        }
        const driver = driverFor(name, quest);
        if (!driver) {
            this.problem(quest, 'storage', `${this.rel(from)}: the session already has ${this.rel(to)} with other content, and no merge rule applies; both kept`);
            return false;
        }
        const unioned = this.opts.merge(driver, to, from);
        // The compact trail pair keeps its limit through the merge (utils/compactTrailTrim.ts).
        const merged = unioned !== undefined && isCompactTrailPair(name, quest)
            ? trimCompactTrailContent(unioned, this.compactTrailMax()) ?? unioned
            : unioned;
        if (merged === undefined) {
            this.problem(quest, 'storage', `${this.rel(from)}: the ${driver} merge into ${this.rel(to)} failed; both kept`);
            return false;
        }
        this.change(quest, 'storage', `merge ${this.rel(from)} into ${this.rel(to)} (${driver})`);
        if (apply) { fs.writeFileSync(to, merged, 'utf8'); fs.unlinkSync(from); }
        return true;
    }

    storage(quest: string): void {
        const ai = this.opts.aiRoot;
        const questFolder = path.join(ai, 'quests', quest);
        const historyRoot = path.join(questFolder, 'history');
        // The queue's session `default@default`, at this host's place (format version 11, formatV11/hostSessions.ts).
        const target = path.join(historyRoot, this.opts.hostSlug, SESSIONS_FOLDER, DEFAULT_RUN_SESSION);
        let touched = false;

        // The compacted history and its snapshots at `history/` stay: that is the quest's own history
        // (questHistory.ts). The per-quest scratch files and the trail pair go to the session.
        for (const e of list(historyRoot)) {
            if (!e.isFile()) { continue; }
            const isPair = e.name === `${quest}.anthropic.prompts.md` || e.name === `${quest}.anthropic.answers.md`;
            if (SCRATCH_FILES.has(e.name) || isPair) {
                touched = this.place(quest, path.join(historyRoot, e.name), path.join(target, e.name)) || touched;
            }
        }
        // The oldest place of the trail pair, the quest folder's top (a window not reloaded after the move to
        // `history/` went on writing there): to the session too, so the host-trail step converts it.
        for (const name of [`${quest}.anthropic.prompts.md`, `${quest}.anthropic.answers.md`]) {
            const from = path.join(questFolder, name);
            if (fs.existsSync(from)) { touched = this.place(quest, from, path.join(target, name)) || touched; }
        }
        const liveTrail = path.join(questFolder, SESSION_LIVE_TRAIL_FILE);
        if (fs.existsSync(liveTrail)) {
            touched = this.place(quest, liveTrail, path.join(target, SESSION_LIVE_TRAIL_FILE)) || touched;
        }

        const rawTrail = path.join(ai, 'trail', 'anthropic', quest);
        const next = new Map<string, number>();
        for (const rel of filesBelow(rawTrail)) {
            const from = path.join(rawTrail, rel);
            const top = rel.split(path.sep)[0];
            if (top.startsWith('last_request')) { continue; }
            if (top.startsWith('current_prompt.')) {
                this.change(quest, 'storage', `remove ${this.rel(from)} (nothing reads the current prompt)`);
                if (this.opts.apply) { fs.unlinkSync(from); }
                touched = true;
                continue;
            }
            const to = path.join(target, SESSION_TRAIL_FOLDER, rel);
            const inToolResults = top === TOOL_RESULTS_FOLDER;
            touched = this.place(quest, from, to, inToolResults ? { tool: { folder: path.dirname(to), next } } : {}) || touched;
        }
        if (this.opts.apply) { removeEmptyDirs(rawTrail); }

        const flatMemory = path.join(ai, 'memory', quest);
        for (const e of list(flatMemory)) {
            if (e.isFile() && e.name.endsWith('.md')) {
                const to = path.join(ai, 'memory', quest, LEGACY_DEFAULT_SESSION, e.name);
                touched = this.place(quest, path.join(flatMemory, e.name), to) || touched;
            }
        }

        const marker = path.join(historyRoot, this.opts.hostSlug, SESSIONS_FOLDER, MIGRATION_MARKER_FILE);
        if (touched && this.opts.apply && !fs.existsSync(marker)) {
            fs.mkdirSync(path.dirname(marker), { recursive: true });
            fs.writeFileSync(marker, `${STORAGE_VERSION}\n`);
        }
    }

    // ---- default run ------------------------------------------------------

    /** The process a quest still follows on `default` moves into a run of its own (defaultRunMigration.ts). */
    defaultRun(quest: string): void {
        migrateDefaultRunProcess({
            aiRoot: this.opts.aiRoot, quest, apply: this.opts.apply,
            configInput: (f) => this.configInput(f),
            change: (d) => this.change(quest, 'default-run', d),
            problem: (d) => this.problem(quest, 'default-run', d),
        });
    }

    // ---- sessions ---------------------------------------------------------

    sessions(quest: string): void {
        const historyRoot = path.join(this.opts.aiRoot, 'quests', quest, 'history');
        for (const e of list(historyRoot)) {
            if (!e.isFile() || !e.name.endsWith('.session.json')) { continue; }
            const file = path.join(historyRoot, e.name);
            let data: Record<string, unknown>;
            try { data = JSON.parse(fs.readFileSync(file, 'utf8')); } catch {
                this.problem(quest, 'sessions', `${this.rel(file)} is not readable JSON`);
                continue;
            }
            if (data.mode !== 'fork-from-base') { continue; }
            this.change(quest, 'sessions', `${this.rel(file)}: mode fork-from-base -> per-prompt`);
            if (this.opts.apply) {
                data.mode = 'per-prompt';
                fs.writeFileSync(file, JSON.stringify(data, null, 2) + '\n', 'utf8');
            }
        }
    }

    // ---- legacy config ----------------------------------------------------

    /** Write `section` into a YAML config file (created when missing) unless it is there; answers whether it was absent. */
    private foldSection(file: string, section: string, value: unknown): boolean {
        const input = this.configInput(file);
        const text = fs.existsSync(input) ? fs.readFileSync(input, 'utf8') : '';
        const parsed = parseDocument(text);
        if (parsed.has(section)) { return false; }
        if (this.opts.apply) {
            // An empty or non-map file starts as a fresh map document.
            const doc = isMap(parsed.contents) ? parsed : new Document({});
            doc.set(section, doc.createNode(value));
            fs.mkdirSync(path.dirname(file), { recursive: true });
            fs.writeFileSync(file, doc.toString(), 'utf8');
        }
        return true;
    }

    legacyConfig(quest: string): void {
        const folder = path.join(this.opts.aiRoot, 'quests', quest);
        for (const e of list(folder)) {
            if (!e.isFile()) { continue; }
            const m = /^quest-refresh(?:\.([^.]+)\.(.+))?\.yaml$/.exec(e.name);
            if (!m || (m[2] !== undefined && m[2] !== quest)) { continue; }
            const file = path.join(folder, e.name);
            this.change(quest, 'legacy-config', `remove ${this.rel(file)}`);
            if (this.opts.apply) { fs.unlinkSync(file); }
        }
    }

    // ---- Telegram settings -------------------------------------------------

    /** {@link REMOVED_TELEGRAM_KEYS} out of the `telegram` section of the quest's config/extension_config.<quest>.yaml. */
    telegramSettings(quest: string): void {
        const file = sharedExtensionConfigFile(this.questFolder(quest), quest);
        const input = this.configInput(file);
        if (!fs.existsSync(input)) { return; }
        const text = fs.readFileSync(input, 'utf8');
        const doc = parseDocument(text);
        const telegram = doc.get('telegram', true);
        if (!isMap(telegram)) { return; }
        const present = telegram.items
            .map((pair) => String((pair.key as { value?: unknown })?.value ?? pair.key))
            .filter((key) => REMOVED_TELEGRAM_KEYS.includes(key));
        if (present.length === 0) { return; }
        this.change(quest, 'telegram-settings', `${this.rel(file)}: remove telegram ${present.join(', ')}`);
        if (!this.opts.apply) { return; }
        for (const key of present) { telegram.delete(key); }
        // Why: these files hold block sequences at the key's own indent (`- x`
        // under `key:`), not the yaml library's default; written back as found.
        const indentSeq = indentSeqOf(text);
        fs.writeFileSync(file, doc.toString({ indentSeq }), 'utf8');
    }

    // ---- todos ------------------------------------------------------------

    /** Every live todo file of the quests walked, with its doc and the edits to make. */
    todos(quests: string[]): void {
        const context = pomContextForAi(this.opts.aiRoot);
        const files = liveQuestTodoFiles(context);
        const records = files.flatMap((f) => relationsOfText(context, f, fs.readFileSync(f, 'utf8')));
        const walked = new Set(quests);
        for (const file of files) {
            const quest = path.basename(path.dirname(file));
            const doc = parseDocument(fs.readFileSync(file, 'utf8'));
            const todos = doc.get('todos', true);
            if (!isSeq(todos)) { continue; }
            let edited = false;
            for (const node of todos.items) {
                if (!isMap(node)) { continue; }
                const id = node.get('id');
                if (typeof id !== 'string') { continue; }
                // blocking: corpus-wide, whatever quests were asked for (a blocker may live anywhere).
                const have = node.get('blocking');
                const haveList = isSeq(have) ? have.items.map((i) => String((i as { value?: unknown }).value ?? i)) : [];
                const want = expectedBlocking({ scopeKey: `quest:${quest}`, id }, records);
                if (!sameRefs(haveList, want)) {
                    this.change(quest, 'blocking', `${this.rel(file)}: ${id} blocking ${JSON.stringify(want)}`);
                    setBlocking(doc, node as YAMLMap, want);
                    edited = true;
                }
                if (!walked.has(quest)) { continue; }
                const tags = node.get('tags');
                const tagged = isSeq(tags) && tags.items.some((t) => String((t as { value?: unknown }).value ?? t) === 'user-action');
                if (tagged && node.get('user_action') !== true) {
                    this.change(quest, 'user_action', `${this.rel(file)}: ${id} user_action: true (tagged user-action)`);
                    node.set('user_action', true);
                    edited = true;
                }
            }
            if (edited && this.opts.apply) { fs.writeFileSync(file, doc.toString(), 'utf8'); }
        }
    }

    // ---- workspace config -------------------------------------------------

    /** Every `localLlm.profiles` entry as an Anthropic profile on its Local LLM configuration; the block removed. */
    localLlmProfiles(): void {
        const cfgPath = this.opts.workspaceConfigPath;
        if (!cfgPath || !fs.existsSync(cfgPath)) { return; }
        const raw = fs.readFileSync(cfgPath, 'utf8');
        let cfg: { anthropic?: { profiles?: Array<Record<string, unknown>> }; localLlm?: { profiles?: Record<string, LocalLlmProfileEntry>; configurations?: unknown } };
        try { cfg = JSON.parse(raw); } catch {
            this.problem('(workspace)', 'local-llm-profiles', `${cfgPath} is not readable JSON`);
            return;
        }
        const locals = cfg.localLlm?.profiles;
        if (!locals || typeof locals !== 'object') { return; }
        const configIds = new Set(Array.isArray(cfg.localLlm?.configurations) ? (cfg.localLlm!.configurations as Array<{ id?: unknown }>).map((c) => c?.id) : []);
        const fallback = defaultLocalLlmConfigId(cfg.localLlm?.configurations);
        const anthropic = (cfg.anthropic ??= {});
        const profiles = (anthropic.profiles ??= []);
        const taken = new Set(profiles.map((p) => p.id));
        for (const [key, entry] of Object.entries(locals)) {
            const named = typeof entry?.modelConfig === 'string' && entry.modelConfig ? entry.modelConfig : undefined;
            const configId = named && configIds.has(named) ? named : fallback;
            if (!configId) {
                this.problem('(workspace)', 'local-llm-profiles', `Local LLM profile ${key}: no Local LLM configuration to put it on`);
                return;
            }
            const { profile, dropped } = localLlmProfileToAnthropic(key, entry ?? {}, configId);
            if (taken.has(profile.id)) {
                this.change('(workspace)', 'local-llm-profiles', `Local LLM profile ${key}: Anthropic profile ${String(profile.id)} already there, kept`);
                continue;
            }
            taken.add(profile.id);
            profiles.push(profile);
            const note = named && named !== configId ? ` (its configuration ${named} no longer exists)` : '';
            this.change('(workspace)', 'local-llm-profiles', `Local LLM profile ${key} -> Anthropic profile ${String(profile.id)} on ${configId}${note}${dropped.length ? `; dropped: ${dropped.join(', ')}` : ''}`);
        }
        delete cfg.localLlm!.profiles;
        this.change('(workspace)', 'local-llm-profiles', 'remove the localLlm.profiles block');
        this.write(cfgPath, raw, cfg);
    }

    /** The removed panels' config sections: tomAiChat, aiConversation (but telegram), localLlm.expansionProfile. */
    removedPanelConfig(): void {
        const cfgPath = this.opts.workspaceConfigPath;
        if (!cfgPath || !fs.existsSync(cfgPath)) { return; }
        const raw = fs.readFileSync(cfgPath, 'utf8');
        let cfg: Record<string, unknown>;
        try { cfg = JSON.parse(raw); } catch {
            this.problem('(workspace)', 'removed-panels', `${cfgPath} is not readable JSON`);
            return;
        }
        const removed = dropRemovedPanelSections(cfg);
        if (removed.length === 0) { return; }
        this.change('(workspace)', 'removed-panels', `remove the removed panels' config: ${removed.join(', ')}`);
        this.write(cfgPath, raw, cfg);
    }

    /** Write `cfg` over the JSON file `cfgPath` held `raw`, in its indent (when applying). */
    write(cfgPath: string, raw: string, cfg: unknown): void {
        if (this.opts.apply) {
            const indent = /^\{\r?\n(\s+)"/.exec(raw)?.[1] ?? '    ';
            fs.writeFileSync(cfgPath, JSON.stringify(cfg, null, indent) + (raw.endsWith('\n') ? '\n' : ''), 'utf8');
        }
    }

    /** Delete what only the removed panels wrote (format version < 5 only). */
    removedPanels(quests: string[]): void {
        for (const p of removedPanelPaths(this.opts.aiRoot, quests)) {
            const dir = fs.statSync(p).isDirectory();
            this.change(dir ? '(workspace)' : this.questOf(p), 'removed-panels', `delete ${this.rel(p)}${dir ? '/' : ''}`);
            if (this.opts.apply) { fs.rmSync(p, { recursive: true, force: true }); }
        }
    }

    /** The quest a path under `quests/<quest>/` belongs to, else `(workspace)`. */
    questOf(p: string): string {
        const parts = this.rel(p).split('/');
        return parts[0] === 'quests' && parts[1] ? parts[1] : '(workspace)';
    }

    /**
     * Run `edit` over the workspace config and the user overlay (JSON or
     * YAML); a file `edit` changed (answering what it did, and the config to
     * write) is written back.
     */
    editConfigFiles(step: FormatChange['step'], edit: (config: unknown) => { config: unknown; done: string[] }): void {
        for (const file of [this.opts.workspaceConfigPath, this.opts.userConfigPath]) {
            if (!file || !fs.existsSync(file)) { continue; }
            const raw = fs.readFileSync(file, 'utf8');
            const isYaml = /\.ya?ml$/i.test(file);
            let parsed: unknown;
            try { parsed = isYaml ? parseDocument(raw).toJS() : JSON.parse(raw); } catch {
                this.problem('(workspace)', step, `${file} is not readable`);
                continue;
            }
            const { config, done } = edit(parsed);
            if (done.length === 0) { continue; }
            for (const d of done) { this.change('(workspace)', step, `${file}: ${d}`); }
            if (!this.opts.apply) { continue; }
            if (isYaml) {
                fs.writeFileSync(file, yamlKeepingLayout(raw, config), 'utf8');
            } else {
                const indent = /^\{\r?\n(\s+)"/.exec(raw)?.[1] ?? '    ';
                fs.writeFileSync(file, JSON.stringify(config, null, indent) + (raw.endsWith('\n') ? '\n' : ''), 'utf8');
            }
        }
    }

    /** The Explain-then-ask template as Explain TODO, in the workspace config and the user overlay. */
    templates(): void {
        this.editConfigFiles('templates', (parsed) => {
            const { config, changed } = renameExplainTemplate(parsed);
            return { config, done: changed === 0 ? [] : [`explain-and-ask as explain-todo (Explain TODO), ${changed} place(s)`] };
        });
    }

    /**
     * The removed tools tomAi_askCopilot / tomAi_askBigBrother: `localLlm.tools`
     * and their names in every tool list of the workspace config and the user
     * overlay; their names in the quests' extension configs and the role types.
     */
    removedAskTools(quests: string[]): void {
        this.editConfigFiles('removed-ask-tools', (parsed) => ({ config: parsed, done: dropAskToolSettings(parsed) }));
        const files = [
            ...quests.map((q) => sharedExtensionConfigFile(this.questFolder(q), q)),
            ...list(path.join(this.opts.aiRoot, 'role-types')).filter((e) => e.isDirectory())
                .map((e) => path.join(this.opts.aiRoot, 'role-types', e.name, 'role-type.yaml')),
        ];
        for (const file of files) {
            const input = this.configInput(file);
            if (!fs.existsSync(input)) { continue; }
            const text = fs.readFileSync(input, 'utf8');
            const doc = parseDocument(text);
            const removed = dropAskToolNamesFromYaml(doc);
            if (removed === 0) { continue; }
            this.change(this.questOf(file), 'removed-ask-tools', `${this.rel(file)}: remove tomAi_askCopilot / tomAi_askBigBrother, ${removed} entr${removed === 1 ? 'y' : 'ies'}`);
            if (!this.opts.apply) { continue; }
            fs.writeFileSync(file, doc.toString({ indentSeq: indentSeqOf(text) }), 'utf8');
        }
    }

    /**
     * Every aspect's `section.yaml` as `aspect.yaml` (`options` → `choices`, the schema line): format version 10.
     * A folder that has both files is a problem and stays as it is.
     */
    aspectFiles(): void {
        const root = path.join(this.opts.aiRoot, 'aspect_guidelines');
        for (const e of list(root).filter((x) => x.isDirectory() && !x.name.startsWith('.'))) {
            const legacy = path.join(root, e.name, LEGACY_DEFINITION_FILE);
            if (!fs.existsSync(legacy)) { continue; }
            const target = path.join(root, e.name, DEFINITION_FILE);
            if (fs.existsSync(target)) {
                this.problem('(workspace)', 'aspect-files', `${this.rel(legacy)}: ${DEFINITION_FILE} exists beside it; keep the one that is the definition and delete the other`);
                continue;
            }
            let converted: { text: string; changed: string[] };
            try {
                converted = aspectDefinitionText(fs.readFileSync(legacy, 'utf8'));
            } catch (err) {
                this.problem('(workspace)', 'aspect-files', `${this.rel(legacy)}: not converted (${(err as Error).message})`);
                continue;
            }
            this.change('(workspace)', 'aspect-files', `${this.rel(legacy)} → ${DEFINITION_FILE}${converted.changed.length ? ` (${converted.changed.join(', ')})` : ''}`);
            if (!this.opts.apply) { continue; }
            fs.writeFileSync(target, converted.text, 'utf8');
            fs.unlinkSync(legacy);
        }
    }

    /** The Local LLM panel's top-level `localLlm` keys removed; `configurations` and `tools` stay. */
    localLlmKeys(): void {
        this.editConfigFiles('local-llm-keys', (parsed) => {
            const removed = dropLocalLlmPanelKeys(parsed);
            return { config: parsed, done: removed.length === 0 ? [] : [`remove the Local LLM panel's keys: ${removed.join(', ')}`] };
        });
    }

    /**
     * Every `${{ … }}` JavaScript placeholder in the expression language
     * (templateExpression.ts): the workspace config, the user overlay and the
     * process definitions. A template that cannot be converted stays as it was
     * and is a problem.
     */
    expressions(): void {
        this.editConfigFiles('expressions', (parsed) => {
            let converted = 0;
            const walk = (node: unknown, where: string): unknown => {
                if (typeof node === 'string') {
                    if (!node.includes('${{')) { return node; }
                    const r = convertTemplateText(node);
                    for (const problem of r.problems) { this.problem('(workspace)', 'expressions', `${where}: ${problem}`); }
                    converted += r.converted;
                    return r.text;
                }
                if (Array.isArray(node)) { return node.map((v, i) => walk(v, `${where}[${i}]`)); }
                if (node && typeof node === 'object') {
                    for (const [k, v] of Object.entries(node)) {
                        (node as Record<string, unknown>)[k] = walk(v, where ? `${where}.${k}` : k);
                    }
                }
                return node;
            };
            const config = walk(parsed, '');
            return { config, done: converted === 0 ? [] : [`${converted} JavaScript expression(s) in the expression language`] };
        });
        const processes = path.join(this.opts.aiRoot, 'processes');
        for (const dir of list(processes).filter((e) => e.isDirectory())) {
            const file = path.join(processes, dir.name, `${dir.name}.process.yaml`);
            if (!fs.existsSync(file)) { continue; }
            const text = fs.readFileSync(file, 'utf8');
            if (!text.includes('${{')) { continue; }
            const doc = parseDocument(text);
            let converted = 0;
            visit(doc, {
                // eslint-disable-next-line @typescript-eslint/naming-convention -- the yaml visitor's node-kind key
                Scalar: (_key, node, nodePath) => {
                    if (!isScalar(node) || typeof node.value !== 'string' || !node.value.includes('${{')) { return; }
                    const r = convertTemplateText(node.value);
                    const where = nodePath.filter((n) => isScalar((n as { key?: unknown }).key)).map((n) => String(((n as { key: { value: unknown } }).key).value)).join('.');
                    for (const problem of r.problems) { this.problem('(workspace)', 'expressions', `${this.rel(file)} ${where}: ${problem}`); }
                    if (r.converted > 0) { node.value = r.text; converted += r.converted; }
                },
            });
            if (converted === 0) { continue; }
            this.change('(workspace)', 'expressions', `${this.rel(file)}: ${converted} JavaScript expression(s) in the expression language`);
            if (this.opts.apply) {
                const indentSeq = indentSeqOf(text);
                fs.writeFileSync(file, doc.toString({ indentSeq }), 'utf8');
            }
        }
    }

    /** `copilot.templates` and `copilot.defaultTemplate` removed. */
    copilotTemplates(): void {
        this.editConfigFiles('copilot-templates', (parsed) => ({ config: parsed, done: dropCopilotTemplates(parsed) }));
    }

    /** The workspace config's Anthropic profiles in the current thinking keys. */
    profiles(): void {
        const cfgPath = this.opts.workspaceConfigPath;
        if (!cfgPath || !fs.existsSync(cfgPath)) { return; }
        const raw = fs.readFileSync(cfgPath, 'utf8');
        let cfg: { anthropic?: { profiles?: unknown[] } } & Record<string, unknown>;
        try { cfg = JSON.parse(raw); } catch {
            this.problem('(workspace)', 'profiles', `${cfgPath} is not readable JSON`);
            return;
        }
        const profiles = cfg.anthropic?.profiles;
        if (!Array.isArray(profiles)) { return; }
        let changed = false;
        profiles.forEach((profile, i) => {
            if (!profile || typeof profile !== 'object') { return; }
            const next = migrateProfileThinkingKeys(profile as Record<string, unknown>);
            if (!next) { return; }
            changed = true;
            profiles[i] = next;
            this.change('(workspace)', 'profiles', `profile ${(profile as { id?: string }).id ?? i}: thinkingEnabled / thinkingBudgetTokens as thinking / legacyThinkingBudgetTokens`);
        });
        if (changed && this.opts.apply) {
            const indent = /^\{\r?\n(\s+)"/.exec(raw)?.[1] ?? '    ';
            fs.writeFileSync(cfgPath, JSON.stringify(cfg, null, indent) + (raw.endsWith('\n') ? '\n' : ''), 'utf8');
        }
    }

    mcpServer(quests: string[]): void {
        const cfgPath = this.opts.workspaceConfigPath;
        if (!cfgPath || !fs.existsSync(cfgPath)) { return; }
        const raw = fs.readFileSync(cfgPath, 'utf8');
        let cfg: Record<string, unknown>;
        try { cfg = JSON.parse(raw); } catch {
            this.problem('(workspace)', 'mcpServer', `${cfgPath} is not readable JSON`);
            return;
        }
        const legacy = cfg.mcpServer;
        if (!legacy || typeof legacy !== 'object') { return; }
        const settings = { ...(legacy as Record<string, unknown>) };
        delete settings.autoStart;
        delete settings.autostart;
        // `keylessNetworks` is a key of the layered configuration (it holds for every quest, vscimpb215): it stays in
        // the workspace config and is never folded into a quest, where it would replace the configuration's list.
        const kept = 'keylessNetworks' in settings ? { keylessNetworks: settings.keylessNetworks } : undefined;
        delete settings.keylessNetworks;
        if (!Object.keys(settings).length && kept && Object.keys(legacy as Record<string, unknown>).length === 1) { return; }
        for (const quest of quests) {
            const file = sharedExtensionConfigFile(this.questFolder(quest), quest);
            if (!fs.existsSync(this.configInput(file))) { continue; }
            if (Object.keys(settings).length && this.foldSection(file, 'mcpServer', settings)) {
                this.change(quest, 'mcpServer', `fold the legacy mcpServer block into ${this.rel(file)}`);
            }
        }
        this.change('(workspace)', 'mcpServer', kept
            ? `remove the legacy mcpServer settings from ${cfgPath} (keylessNetworks stays)`
            : `remove the legacy mcpServer block from ${cfgPath}`);
        if (this.opts.apply) {
            if (kept) { cfg.mcpServer = kept; } else { delete cfg.mcpServer; }
            const indent = /^\{\r?\n(\s+)"/.exec(raw)?.[1] ?? '    ';
            fs.writeFileSync(cfgPath, JSON.stringify(cfg, null, indent) + (raw.endsWith('\n') ? '\n' : ''), 'utf8');
        }
    }
}

/** A quest's flat process-state file as a stack of its one level. */
function processStateStack(opts: FormatMigrationOptions, run: Run, quest: string): void {
    const file = processStateFile(path.join(opts.aiRoot, 'quests', quest), quest);
    const input = run.configInput(file);
    if (!fs.existsSync(input)) { return; }
    const text = fs.readFileSync(input, 'utf8');
    if (!isFlatProcessStateText(text)) { return; }
    run.change(quest, 'process-state', `config/process-state.${quest}.yaml: the position as the one level of a stack`);
    if (opts.apply) {
        const updated = processStateUpdated(text) || new Date().toISOString();
        fs.writeFileSync(file, stringifyProcessStateStack(parseProcessStateStack(text), updated), 'utf8');
    }
}

/**
 * The format-version stamp, written last and only when every step could be
 * done: the stamp says the files ARE in that format. A stamp of a newer build
 * stays, as a problem — this build cannot say what that format needs.
 */
function stampFormatVersion(opts: FormatMigrationOptions, run: Run): void {
    const version = opts.formatVersion ?? AI_FORMAT_VERSION;
    const stamp = readAiFormatStamp(opts.aiRoot);
    if (stamp && stamp.version > version) {
        run.problem('(workspace)', 'format-version', `${AI_FORMAT_FILE} says version ${stamp.version}, newer than this build's ${version}: migrate with the newer build`);
        return;
    }
    if (stamp && stamp.version === version) { return; }
    if (run.result.problems.length > 0) {
        run.problem('(workspace)', 'format-version', `${AI_FORMAT_FILE} not written: the problems above remain`);
        return;
    }
    run.change('(workspace)', 'format-version', `write ${AI_FORMAT_FILE}: version ${version}${stamp ? ` (was ${stamp.version})` : ''}`);
    if (opts.apply) { writeAiFormatStamp(opts.aiRoot, { version, date: opts.today ?? localDate() }); }
}

/** Run the migration (or, with `apply: false`, list it). */
export function migrateAiFormats(opts: FormatMigrationOptions): FormatMigrationResult {
    const run = new Run(opts);
    // Read before anything is written: the stamp decides whether the removed
    // panels' files are still to be deleted (below version 5 only).
    const prior = readAiFormatStamp(opts.aiRoot);
    const deletePanelFiles = !prior || prior.version < REMOVED_PANELS_FORMAT_VERSION;
    const questsRoot = path.join(opts.aiRoot, 'quests');
    const all = list(questsRoot).filter((e) => e.isDirectory()).map((e) => e.name).sort();
    const quests = opts.quests ? all.filter((q) => opts.quests!.includes(q)) : all;
    const v11: V11Context = {
        aiRoot: opts.aiRoot,
        hostSlug: opts.hostSlug,
        apply: opts.apply,
        quests,
        allQuests: all,
        workspaceConfigPath: opts.workspaceConfigPath,
        userConfigPath: opts.userConfigPath,
        change: (quest, step, detail) => run.change(quest, step, detail),
        problem: (quest, step, detail) => run.problem(quest, step, detail),
        rel: (p) => run.rel(p),
        untrack: opts.untrack,
        trackedIgnored: opts.trackedIgnored,
    };
    // Format version 11 first moves the configuration into config/: every later step reads and writes it there.
    migrateV11ConfigFiles(v11);
    for (const quest of quests) {
        run.storage(quest);
        run.sessions(quest);
        run.legacyConfig(quest);
        processStateStack(opts, run, quest);
        run.defaultRun(quest);
        run.telegramSettings(quest);
    }
    run.mcpServer(all);
    run.profiles();
    run.templates();
    run.copilotTemplates();
    run.localLlmProfiles();
    run.removedPanelConfig();
    run.localLlmKeys();
    run.removedAskTools(all);
    run.expressions();
    run.aspectFiles();
    if (deletePanelFiles) { run.removedPanels(all); }
    run.todos(quests);
    // Format version 11: the quest folders into the layout of ai_format_migration.md § 3.2 (formatV11/).
    migrateV11NotesMemoryQa(v11);
    migrateV11HostSessions(v11);
    migrateV11CopilotLeftovers(v11);
    untrackIgnoredV11(v11);
    // Format version 12: each folder quest's key, and the one product of a quest that has a specification.
    migrateQuestProducts({
        aiRoot: opts.aiRoot,
        root: opts.root ?? path.dirname(fs.realpathSync(opts.aiRoot)),
        apply: opts.apply,
        change: (quest, detail) => run.change(quest, 'quest-products', detail),
        problem: (quest, detail) => run.problem(quest, 'quest-products', detail),
        note: (quest, detail) => run.note(quest, 'quest-products', detail),
    });
    // Format version 13: the quest keeper's heartbeat replaced the quest refresh.
    migrateQuestKeeperFiles({
        aiRoot: opts.aiRoot,
        apply: opts.apply,
        quests,
        change: (quest, detail) => run.change(quest, 'quest-keeper', detail),
        problem: (quest, detail) => run.problem(quest, 'quest-keeper', detail),
    });
    run.editConfigFiles('quest-keeper', migrateRefreshSettings);
    // Format version 14: every run state file with a process becomes a todo carrying it (processStateMigration.ts).
    for (const quest of quests) {
        for (const r of migrateProcessStateFiles({ aiRoot: opts.aiRoot, quest, hostSlug: opts.hostSlug, apply: opts.apply, configInput: (f) => run.configInput(f) })) {
            // A file left in place is reported and stops nothing: the next start tries it again (processStateFillIn.ts).
            if (r.outcome === 'unparsable' || r.outcome === 'writeFailed') { run.note(quest, 'process-state-into-todos', migratedLine(r)); } else { run.change(quest, 'process-state-into-todos', migratedLine(r)); }
        }
    }
    // Format version 15: each quest's queue settings keep only its own runs (queueRunsMigration.ts; machine-local).
    migrateQueueRunsByQuest({
        aiRoot: opts.aiRoot,
        quests,
        apply: opts.apply,
        change: (quest, detail) => run.change(quest, 'queue-runs-by-quest', detail),
        problem: (quest, detail) => run.problem(quest, 'queue-runs-by-quest', detail),
    });
    // Format version 16: a todo's scope.project folded into scope.projects, every todo file under _ai (scopeProjectMigration.ts).
    migrateScopeProject({
        aiRoot: opts.aiRoot,
        apply: opts.apply,
        change: (quest, detail) => run.change(quest, 'scope-project', detail),
        problem: (quest, detail) => run.problem(quest, 'scope-project', detail),
    });
    // The old layout's issues into the quests (issuekit :migrate-issues); a failure is a note, never a problem.
    migrateIssuesIntoQuests({
        workspaceRoot: opts.workspaceRoot,
        apply: opts.apply,
        runIssuekit: opts.runIssuekit,
        change: (detail) => run.change('(workspace)', 'issues-into-quests', detail),
        note: (detail) => run.note('(workspace)', 'issues-into-quests', detail),
    });
    stampFormatVersion(opts, run);
    return run.result;
}
