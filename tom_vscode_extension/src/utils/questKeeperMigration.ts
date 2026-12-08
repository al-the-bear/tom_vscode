/**
 * `_ai` format version 13, step `quest-keeper`: the quest keeper's heartbeat replaced the count-based quest
 * refresh (collab_execution 02_cex6).
 *
 * Per quest:
 * - the attention notes `quest_refresh.<quest>.md` become `quest_keeper.<quest>.md` (the heartbeat keeps them);
 *   a target that is there already and identical removes the old file, a different one is a problem;
 * - the refresh's `questRefresh` section (its switch, counter and last run) leaves every
 *   `config/extension_config[.<host>].<quest>.yaml`, and `questRefresh` leaves the quest layer (`config:`).
 *
 * Once for the workspace (the workspace config and the user overlay, {@link migrateRefreshSettings}): the refresh
 * prompt becomes the heartbeat's template `questKeeperHeartbeat.prompt` when that is not set (`${refreshSessions}`
 * as `${heartbeatSessions}`, the attention notes' new name), and `questRefresh` is removed.
 *
 * Nothing else is written; a YAML file keeps its other sections, comments and order. vscode-free; tested in
 * `__tests__/questKeeperMigration.test.ts`.
 */

import * as fs from 'fs';
import * as path from 'path';
import { isMap, isScalar, parseDocument } from 'yaml';

/** The format version that brought this step. */
export const QUEST_KEEPER_FORMAT_VERSION = 13;

/** The legacy settings key the step removes. */
const LEGACY_KEY = 'questRefresh';

export interface QuestKeeperMigrationContext {
    aiRoot: string;
    apply: boolean;
    quests: string[];
    change(quest: string, detail: string): void;
    problem(quest: string, detail: string): void;
}

/** The legacy attention notes' name and the new one. */
export function attentionNotesNames(quest: string): { legacy: string; current: string } {
    return { legacy: `quest_refresh.${quest}.md`, current: `quest_keeper.${quest}.md` };
}

/** Rename the attention notes and drop the legacy settings sections, per quest. */
export function migrateQuestKeeperFiles(ctx: QuestKeeperMigrationContext): void {
    for (const quest of ctx.quests) {
        const folder = path.join(ctx.aiRoot, 'quests', quest);
        const { legacy, current } = attentionNotesNames(quest);
        const from = path.join(folder, legacy);
        const to = path.join(folder, current);
        if (fs.existsSync(from)) {
            if (!fs.existsSync(to)) {
                ctx.change(quest, `${legacy} as ${current}`);
                if (ctx.apply) { fs.renameSync(from, to); }
            } else if (fs.readFileSync(from, 'utf8') === fs.readFileSync(to, 'utf8')) {
                ctx.change(quest, `remove ${legacy} (${current} holds the same)`);
                if (ctx.apply) { fs.unlinkSync(from); }
            } else {
                ctx.problem(quest, `${legacy} and ${current} both exist and differ: merge them into ${current} by hand`);
            }
        }
        const configFolder = path.join(folder, 'config');
        let names: string[] = [];
        try { names = fs.readdirSync(configFolder).filter((n) => /^extension_config\..*\.?yaml$/.test(n) && n.endsWith(`${quest}.yaml`)); } catch { names = []; }
        for (const name of names.sort()) {
            const file = path.join(configFolder, name);
            const text = fs.readFileSync(file, 'utf8');
            const doc = parseDocument(text);
            if (!isMap(doc.contents)) { continue; }
            const dropped: string[] = [];
            if (doc.has(LEGACY_KEY)) {
                // A comment before the first key is attached to it: it stays, as the document's.
                const first = doc.contents.items[0];
                const comment = first && isScalar(first.key) && first.key.value === LEGACY_KEY ? first.key.commentBefore : undefined;
                doc.delete(LEGACY_KEY);
                if (comment) { doc.commentBefore = doc.commentBefore ? `${doc.commentBefore}\n${comment}` : comment; }
                dropped.push(LEGACY_KEY);
            }
            const config = doc.get('config', true);
            if (isMap(config) && config.has(LEGACY_KEY)) { config.delete(LEGACY_KEY); dropped.push(`config.${LEGACY_KEY}`); }
            if (!dropped.length) { continue; }
            ctx.change(quest, `config/${name}: ${dropped.join(', ')} removed`);
            if (ctx.apply) { fs.writeFileSync(file, doc.toString(), 'utf8'); }
        }
    }
}

/**
 * The workspace config or the user overlay: the refresh prompt as the heartbeat's template (when none is set), and
 * `questRefresh` removed. Answers the config and what was done (none: unchanged).
 */
export function migrateRefreshSettings(config: unknown): { config: unknown; done: string[] } {
    if (!config || typeof config !== 'object' || Array.isArray(config)) { return { config, done: [] }; }
    const c = config as Record<string, unknown>;
    if (!(LEGACY_KEY in c)) { return { config, done: [] }; }
    const done: string[] = [];
    const legacy = c[LEGACY_KEY] as { anthropic?: { refreshPrompt?: unknown } } | undefined;
    const prompt = legacy?.anthropic?.refreshPrompt;
    const heartbeat = (c.questKeeperHeartbeat && typeof c.questKeeperHeartbeat === 'object' ? c.questKeeperHeartbeat : {}) as Record<string, unknown>;
    if (typeof prompt === 'string' && prompt.trim() && !(typeof heartbeat.prompt === 'string' && heartbeat.prompt.trim())) {
        c.questKeeperHeartbeat = {
            ...heartbeat,
            prompt: prompt.split('${refreshSessions}').join('${heartbeatSessions}').replace(/quest_refresh\./g, 'quest_keeper.'),
        };
        done.push('the refresh prompt as questKeeperHeartbeat.prompt');
    }
    delete c[LEGACY_KEY];
    done.push(`${LEGACY_KEY} removed`);
    return { config: c, done };
}
