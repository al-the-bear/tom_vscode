/**
 * `_ai` format version 12, step `quest-products`: every folder quest's record `_ai/quests/<quest>/quest.yaml`
 * gets its `key`, and a quest that already has a specification gets its one product (questProducts.ts).
 *
 * - **Keys**: a record without `key` gets one by the scaffold's rule (`questKeyFor`), the quests taken in the
 *   order of their ids and every key already there counted as taken, so the result is the same on every machine.
 * - **Products**, only for a quest without products whose repositories hold exactly one specification: a folder
 *   that `isSpecRoot` (services/specStatus.ts) accepts and that holds no code itself (no `pubspec.yaml`,
 *   `package.json` or `buildkit.yaml`), searched from each repository down to four levels below it, skipping dot
 *   folders, `node_modules`, `ztmp`, `zom_*` and nested clones (another repository, searched only when the quest
 *   names it). A folder two quests find (a repository both name) goes to the quest named like the repository
 *   holding it; with no such quest it is reported and nobody gets it. A folder that is a product folder already
 *   is left to its quest. The product: the quest's id, the name the quest's display name (the `**Quest Name:**`
 *   line of `overview.<quest>.md`), else the first heading of the folder's `README.md`, which often names the
 *   specification rather than the product, else the quest id; the folder, no projects. Two or more such folders are reported
 *   (a note) and get no product; none, nothing.
 * - **Repo-based quests** keep their record in their own repository: reported (a note), left as they are.
 *
 * Nothing else is written; comments and order stay. A note does not stop the format stamp.
 * vscode-free; tested in `__tests__/questProductsMigration.test.ts`.
 */

import * as fs from 'fs';
import * as path from 'path';
import { isSpecRoot, type SpecRootProbe } from '../services/specStatus';
import { readQuestRepositories } from './aiWorkspace';
import { PRODUCT_ID_PATTERN, QUEST_RECORD_FILE, questKeyFor, readQuestKey, readQuestProducts, writeQuestKey, writeQuestProduct } from './questProducts';
import { readQuestRegistry } from './questRegistry';

/** The format version that brought this step. */
export const QUEST_PRODUCTS_FORMAT_VERSION = 12;

/** How far below a repository a specification is looked for. */
export const SPEC_SEARCH_DEPTH = 4;

/** Files that make a folder a code package (a specification holds none of them itself). */
const CODE_MARKERS = ['pubspec.yaml', 'package.json', 'buildkit.yaml'];

export interface QuestProductsContext {
    aiRoot: string;
    /** The Tom root the record paths are relative to. */
    root: string;
    apply: boolean;
    change(quest: string, detail: string): void;
    problem(quest: string, detail: string): void;
    /** Reported, nothing written; does not stop the format stamp. */
    note(quest: string, detail: string): void;
}

const fsProbe: SpecRootProbe = {
    isDirectory: (abs) => { try { return fs.statSync(abs).isDirectory(); } catch { return false; } },
    list: (abs) => { try { return fs.readdirSync(abs); } catch { return []; } },
};

function skipped(name: string): boolean {
    return name.startsWith('.') || name === 'node_modules' || name === 'ztmp' || name.startsWith('zom_');
}

/** The specification folders of one repository (absolute), at most {@link SPEC_SEARCH_DEPTH} levels below it. */
export function specFoldersBelow(repo: string, depth = SPEC_SEARCH_DEPTH, probe: SpecRootProbe = fsProbe): string[] {
    const found: string[] = [];
    const visit = (dir: string, level: number): void => {
        if (isSpecRoot(dir, probe)) {
            const names = probe.list(dir);
            if (!CODE_MARKERS.some((m) => names.includes(m))) { found.push(dir); }
            return;
        }
        if (level >= depth) { return; }
        for (const name of probe.list(dir).sort()) {
            if (skipped(name)) { continue; }
            const sub = path.join(dir, name);
            // A nested clone is another repository: searched only when the quest names it.
            if (probe.isDirectory(sub) && !probe.list(sub).includes('.git')) { visit(sub, level + 1); }
        }
    };
    if (probe.isDirectory(repo)) { visit(repo, 0); }
    return found;
}

/** The first `# ` heading of a folder's README.md, or undefined. */
function readmeTitle(folder: string): string | undefined {
    let text: string;
    try { text = fs.readFileSync(path.join(folder, 'README.md'), 'utf8'); } catch { return undefined; }
    for (const line of text.replace(/\r\n?/g, '\n').split('\n')) {
        const m = /^#\s+(.+?)\s*#*\s*$/.exec(line);
        if (m) { return m[1]; }
    }
    return undefined;
}

/** The quest's display name: the `**Quest Name:**` line of its overview, or undefined. */
function questDisplayName(questsRoot: string, quest: string): string | undefined {
    let text: string;
    try { text = fs.readFileSync(path.join(questsRoot, quest, `overview.${quest}.md`), 'utf8'); } catch { return undefined; }
    const m = /^\*\*Quest Name:\*\*\s*(.+?)\s*$/m.exec(text.replace(/\r\n?/g, '\n'));
    return m && m[1] ? m[1] : undefined;
}

const posix = (p: string): string => p.split(path.sep).join('/');

/** Run the step over every quest under `<aiRoot>/quests` (or list it, with `apply: false`). */
export function migrateQuestProducts(ctx: QuestProductsContext): void {
    const questsRoot = path.join(ctx.aiRoot, 'quests');
    const { registry } = readQuestRegistry(ctx.aiRoot);
    const folderQuests = registry.quests.filter((q) => q.type === 'folder').map((q) => q.id).sort();
    for (const q of registry.quests.filter((x) => x.type !== 'folder')) {
        ctx.note(q.id, `a ${q.type} quest: its record lives in its own repository and is left as it is (key and products are added there)`);
    }

    // Keys: every key there counts as taken, then the quests without one in the order of their ids.
    const taken = new Set<string>();
    for (const q of registry.quests) {
        const k = readQuestKey(questsRoot, q.id);
        if (k) { taken.add(k); }
    }
    for (const quest of folderQuests) {
        // No record: nothing to write the key into (the _ai checks name the missing record).
        if (!fs.existsSync(path.join(questsRoot, quest, QUEST_RECORD_FILE))) { continue; }
        if (readQuestKey(questsRoot, quest)) { continue; }
        const key = questKeyFor(quest, taken);
        if (!key) { ctx.problem(quest, `${QUEST_RECORD_FILE}: no free key for "${quest}" (initials and the next characters all taken)`); continue; }
        taken.add(key);
        ctx.change(quest, `${QUEST_RECORD_FILE}: key ${key}`);
        if (ctx.apply && !writeQuestKey(questsRoot, quest, key)) {
            ctx.problem(quest, `${QUEST_RECORD_FILE}: key ${key} not written (the record does not read)`);
        }
    }

    // Products: only a quest without products that already has exactly one specification folder. A folder several
    // quests find (a repository two quests name) goes to the quest named like the repository holding it; a folder
    // another quest's product has already is left to that quest.
    const owned = new Map<string, string>();
    for (const quest of registry.quests.map((q) => q.id)) {
        for (const p of readQuestProducts(questsRoot, quest)) { if (p.folder) { owned.set(p.folder, quest); } }
    }
    const found = new Map<string, { folders: string[]; repoOf: Map<string, string> }>();
    for (const quest of folderQuests) {
        if (readQuestProducts(questsRoot, quest).length) { continue; }
        const repoOf = new Map<string, string>();
        for (const r of readQuestRepositories(questsRoot, quest) ?? []) {
            for (const f of specFoldersBelow(r === '.' ? ctx.root : path.join(ctx.root, r))) {
                const rel = posix(path.relative(ctx.root, f));
                const known = repoOf.get(rel);
                // The innermost repository holding it: the longest path.
                if (!known || r.length > known.length) { repoOf.set(rel, r); }
            }
        }
        if (repoOf.size) { found.set(quest, { folders: [...repoOf.keys()].sort(), repoOf }); }
    }
    const finders = new Map<string, string[]>();
    for (const [quest, f] of found) { for (const folder of f.folders) { finders.set(folder, [...(finders.get(folder) ?? []), quest]); } }
    for (const [quest, { folders }] of found) {
        if (folders.length > 1) {
            ctx.note(quest, `${folders.length} specification folders (${folders.join(', ')}): no product written; add the products in PRODUCT MANAGEMENT`);
            continue;
        }
        const folder = folders[0];
        // Another quest's product folder already: nothing to do here (and nothing to report on every later run).
        if (owned.has(folder)) { continue; }
        const others = (finders.get(folder) ?? []).filter((q) => q !== quest);
        if (others.length) {
            const owner = [quest, ...others].filter((q) => q === path.posix.basename(found.get(q)!.repoOf.get(folder)!));
            // It goes to the one quest named like its repository; with none (or several), nobody gets it.
            if (owner.length !== 1) {
                ctx.note(quest, `specification folder ${folder} is found by ${[quest, ...others].sort().join(', ')} and no one quest is named like its repository: no product written; add it in PRODUCT MANAGEMENT`);
                continue;
            }
            if (owner[0] !== quest) { continue; }
        }
        if (!PRODUCT_ID_PATTERN.test(quest)) {
            ctx.note(quest, `specification folder ${folder}, but the quest id "${quest}" is no product id: no product written`);
            continue;
        }
        const name = questDisplayName(questsRoot, quest) ?? readmeTitle(path.join(ctx.root, folder)) ?? quest;
        ctx.change(quest, `${QUEST_RECORD_FILE}: product ${quest} "${name}" (folder ${folder})`);
        if (ctx.apply) {
            const written = writeQuestProduct(questsRoot, quest, { id: quest, name, folder }, { mode: 'add' });
            if (!written.ok) { ctx.problem(quest, `${QUEST_RECORD_FILE}: product ${quest} not written (${written.error})`); }
        }
    }
}
