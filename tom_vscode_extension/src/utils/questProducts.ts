/**
 * The products of a quest and the quest's key, in its own record `_ai/quests/<quest>/quest.yaml`
 * (src/config/quest.schema.json; root guideline quests_and_processes.md, "The quest's record").
 *
 * - A **product** is what has a specification and releases (Tom UAM is the product `tom_uam`); a
 *   **project** is a code package (`scope.projects`, buildkit's project ids). A product is addressed
 *   `<product>@<quest>` across quests; a release `<product>@<version>` inside its quest. There is no
 *   default product: a todo without `product` is a todo of the quest itself, and a quest without
 *   products is valid.
 * - A product: `{id, name, description?, folder?, projects?}`. `folder` is the product folder, a path
 *   relative to the Tom root as `repositories` writes them; below it `releases/<version>/` and the
 *   product's `README.md`. `projects` lists buildkit project ids; a project may belong to several products.
 * - The quest's **key** is its short key for issue ids, `^[A-Z][A-Z0-9]{1,5}$`, unique across the quests:
 *   the initials of the id's `_`-separated parts, extended by the next character of the last part while it
 *   is too short or taken ({@link questKeyFor}).
 *
 * {@link writeQuestProduct} is the one write path every product tool uses: it keeps the record's comments
 * and order. vscode-free; tested in `__tests__/questProducts.test.ts`.
 */

import { createHash } from 'crypto';
import * as fs from 'fs';
import * as path from 'path';
import { isMap, isSeq, parseDocument, YAMLMap, YAMLSeq } from 'yaml';

/** A quest's own record file, in its folder. */
export const QUEST_RECORD_FILE = 'quest.yaml';

/** A product id: lower case, digits and `_`, starting with a letter. */
export const PRODUCT_ID_PATTERN = /^[a-z][a-z0-9_]*$/;

/** A quest key: an upper-case letter, then one to five upper-case letters or digits. */
export const QUEST_KEY_PATTERN = /^[A-Z][A-Z0-9]{1,5}$/;

/** A product folder: a path relative to the root, as `repositories` writes them. */
const FOLDER_PATTERN = /^[A-Za-z0-9_][A-Za-z0-9_./-]*$/;

export interface QuestProduct {
    id: string;
    /** The display name. */
    name: string;
    /** One paragraph. */
    description?: string;
    /** The product folder, relative to the Tom root; none for a product without a specification. */
    folder?: string;
    /** Buildkit project ids. */
    projects?: string[];
}

/** A resolved `<product>@<quest>`. */
export interface ResolvedProduct {
    quest: string;
    product: string;
    name: string;
    folder?: string;
    /** The folder made absolute against the root, when both are known. */
    absoluteFolder?: string;
    projects: string[];
}

export type ProductRefRefusal = 'malformedProductRef' | 'unknownQuest' | 'unknownProduct';

export type ProductRefResult =
    | ({ ok: true } & ResolvedProduct)
    | { ok: false; code: ProductRefRefusal; error: string };

export type ProductWriteRefusal = 'invalidProduct' | 'duplicateProduct' | 'recordChanged' | 'noRecord' | 'recordUnreadable';

export type ProductWriteResult =
    | { ok: true; file: string; created: boolean; revision: string }
    | { ok: false; code: ProductWriteRefusal; error: string };

function recordFile(questsRoot: string, quest: string): string {
    return path.join(questsRoot, quest, QUEST_RECORD_FILE);
}

/** The revision of a record's text: what `expectedRevision` compares with. */
export function recordRevision(text: string): string {
    return createHash('sha256').update(text, 'utf8').digest('hex');
}

/** The record as plain data; undefined without the file or when it does not read as a mapping. */
function readRecord(questsRoot: string, quest: string): Record<string, unknown> | undefined {
    let text: string;
    try { text = fs.readFileSync(recordFile(questsRoot, quest), 'utf8'); } catch { return undefined; }
    const doc = parseDocument(text);
    if (doc.errors.length) { return undefined; }
    const data = doc.toJS() as unknown;
    return data && typeof data === 'object' && !Array.isArray(data) ? data as Record<string, unknown> : undefined;
}

const str = (v: unknown): string | undefined => (typeof v === 'string' && v.trim() !== '' ? v : undefined);

/** One entry as a product, or undefined when it is none (no id or name). */
function asProduct(v: unknown): QuestProduct | undefined {
    if (!v || typeof v !== 'object' || Array.isArray(v)) { return undefined; }
    const e = v as Record<string, unknown>;
    const id = str(e.id);
    const name = str(e.name);
    if (!id || !name) { return undefined; }
    const projects = Array.isArray(e.projects) ? e.projects.filter((p): p is string => typeof p === 'string') : undefined;
    return {
        id, name,
        ...(str(e.description) ? { description: str(e.description) } : {}),
        ...(str(e.folder) ? { folder: str(e.folder) } : {}),
        ...(projects ? { projects } : {}),
    };
}

/** The products of a quest's record; `[]` for a record without `products` (and without a record). */
export function readQuestProducts(questsRoot: string, quest: string): QuestProduct[] {
    const list = readRecord(questsRoot, quest)?.products;
    if (!Array.isArray(list)) { return []; }
    return list.map(asProduct).filter((p): p is QuestProduct => p !== undefined);
}

/** The quest's key, or undefined when its record has none. */
export function readQuestKey(questsRoot: string, quest: string): string | undefined {
    return str(readRecord(questsRoot, quest)?.key);
}

/** `<product>@<quest>` or a bare `<product>`; undefined when it is neither. */
export function parseProductRef(ref: string): { product: string; quest?: string } | undefined {
    const m = /^([a-z][a-z0-9_]*)(?:@([A-Za-z0-9_][A-Za-z0-9_.-]*))?$/.exec(ref.trim());
    if (!m) { return undefined; }
    return m[2] ? { product: m[1], quest: m[2] } : { product: m[1] };
}

/**
 * Resolve `<product>@<quest>`, or a bare `<product>` in the window's quest. `root`, when given, makes the
 * folder absolute. Refusals: `malformedProductRef`, `unknownQuest` (no such quest folder, or a bare ref
 * without a window quest), `unknownProduct`.
 */
export function resolveProductRef(ref: string, ctx: { questsRoot: string; windowQuest?: string; root?: string }): ProductRefResult {
    const parsed = parseProductRef(ref);
    if (!parsed) {
        return { ok: false, code: 'malformedProductRef', error: `"${ref}" is no product reference: <product>@<quest>, or <product> in this window's quest (a product id is lower case, digits and _).` };
    }
    const quest = parsed.quest ?? ctx.windowQuest;
    if (!quest) {
        return { ok: false, code: 'unknownQuest', error: `"${ref}" names no quest and the window has none: write <product>@<quest>.` };
    }
    if (!fs.existsSync(path.join(ctx.questsRoot, quest))) {
        return { ok: false, code: 'unknownQuest', error: `No quest "${quest}" (no folder _ai/quests/${quest}).` };
    }
    const products = readQuestProducts(ctx.questsRoot, quest);
    const found = products.find((p) => p.id === parsed.product);
    if (!found) {
        const known = products.map((p) => p.id);
        return { ok: false, code: 'unknownProduct', error: `Quest ${quest} has no product "${parsed.product}"${known.length ? ` (its products: ${known.join(', ')})` : ' (it has no products)'}.` };
    }
    return {
        ok: true,
        quest,
        product: found.id,
        name: found.name,
        ...(found.folder ? { folder: found.folder } : {}),
        ...(found.folder && ctx.root ? { absoluteFolder: path.join(ctx.root, found.folder) } : {}),
        projects: found.projects ?? [],
    };
}

/** Every `<product>@<quest>` whose `projects` lists `projectId`, sorted. */
export function productsOfProject(questsRoot: string, projectId: string): string[] {
    let quests: string[] = [];
    try { quests = fs.readdirSync(questsRoot, { withFileTypes: true }).filter((e) => e.isDirectory() && !e.name.startsWith('.')).map((e) => e.name).sort(); } catch { return []; }
    const out: string[] = [];
    for (const quest of quests) {
        for (const p of readQuestProducts(questsRoot, quest)) {
            if (p.projects?.includes(projectId)) { out.push(`${p.id}@${quest}`); }
        }
    }
    return out;
}

/** What is wrong with a product entry, one line each; [] when it is valid. */
export function productProblems(product: QuestProduct): string[] {
    const out: string[] = [];
    if (typeof product.id !== 'string' || !PRODUCT_ID_PATTERN.test(product.id)) { out.push(`id "${String(product.id)}": lower case, digits and _, starting with a letter`); }
    if (typeof product.name !== 'string' || !product.name.trim()) { out.push('name: required'); }
    if (product.description !== undefined && typeof product.description !== 'string') { out.push('description: a text'); }
    if (product.folder !== undefined && (typeof product.folder !== 'string' || !FOLDER_PATTERN.test(product.folder) || product.folder.split('/').includes('..'))) {
        out.push(`folder "${String(product.folder)}": a path relative to the root, as repositories writes them`);
    }
    if (product.projects !== undefined && (!Array.isArray(product.projects) || product.projects.some((p) => typeof p !== 'string' || !p.trim()))) {
        out.push('projects: a list of buildkit project ids');
    }
    return out;
}

/** The entry as it is written: its keys in the schema's order, empty ones left out. */
function productNode(product: QuestProduct): Record<string, unknown> {
    return {
        id: product.id,
        name: product.name,
        ...(product.description ? { description: product.description } : {}),
        ...(product.folder ? { folder: product.folder } : {}),
        ...(product.projects && product.projects.length ? { projects: [...product.projects] } : {}),
    };
}

/**
 * Add or update one product of a quest's record, keeping the file's comments and order (`yaml` Document).
 * `mode`: `add` refuses an id the quest has (`duplicateProduct`); `update` replaces the entry of that id;
 * `upsert` (default) does either. Refused, nothing written: an invalid entry (`invalidProduct`), a record
 * that is missing (`noRecord`) or does not read (`recordUnreadable`), and a file changed since
 * `expectedRevision` (`recordChanged`). Answers the new revision.
 */
export function writeQuestProduct(questsRoot: string, quest: string, product: QuestProduct, opts: { expectedRevision?: string; mode?: 'add' | 'update' | 'upsert' } = {}): ProductWriteResult {
    const problems = productProblems(product);
    if (problems.length) { return { ok: false, code: 'invalidProduct', error: `The product is not valid: ${problems.join('; ')}.` }; }
    const file = recordFile(questsRoot, quest);
    let text: string;
    try { text = fs.readFileSync(file, 'utf8'); } catch { return { ok: false, code: 'noRecord', error: `Quest ${quest} has no record (_ai/quests/${quest}/${QUEST_RECORD_FILE}).` }; }
    if (opts.expectedRevision && opts.expectedRevision !== recordRevision(text)) {
        return { ok: false, code: 'recordChanged', error: `_ai/quests/${quest}/${QUEST_RECORD_FILE} changed since it was read: read it again.` };
    }
    const doc = parseDocument(text);
    if (doc.errors.length || !isMap(doc.contents)) {
        return { ok: false, code: 'recordUnreadable', error: `_ai/quests/${quest}/${QUEST_RECORD_FILE} does not read as a YAML mapping.` };
    }
    let seq = doc.get('products', true);
    if (seq !== undefined && !isSeq(seq)) {
        return { ok: false, code: 'recordUnreadable', error: `_ai/quests/${quest}/${QUEST_RECORD_FILE}: products is no list.` };
    }
    const mode = opts.mode ?? 'upsert';
    const node = doc.createNode(productNode(product)) as YAMLMap;
    let created = false;
    if (!seq) {
        if (mode === 'update') { return { ok: false, code: 'invalidProduct', error: `Quest ${quest} has no product "${product.id}" to update.` }; }
        seq = new YAMLSeq();
        (seq as YAMLSeq).items.push(node);
        doc.set('products', seq);
        created = true;
    } else {
        const items = (seq as YAMLSeq).items;
        const at = items.findIndex((i) => isMap(i) && (i as YAMLMap).get('id') === product.id);
        if (at >= 0) {
            if (mode === 'add') { return { ok: false, code: 'duplicateProduct', error: `Quest ${quest} has a product "${product.id}" already.` }; }
            const old = items[at] as YAMLMap;
            node.commentBefore = old.commentBefore;
            node.comment = old.comment;
            items[at] = node;
        } else {
            if (mode === 'update') { return { ok: false, code: 'invalidProduct', error: `Quest ${quest} has no product "${product.id}" to update.` }; }
            items.push(node);
            created = true;
        }
    }
    const out = doc.toString({ indentSeq: indentSeqOf(text) });
    fs.writeFileSync(file, out, 'utf8');
    return { ok: true, file, created, revision: recordRevision(out) };
}

/**
 * Remove one product from a quest's record, keeping the file's comments and order; the last one removes `products`.
 * Answers the removed entry. Refused, nothing written: an unknown id (`invalidProduct`), a record that is missing or
 * does not read, a file changed since `expectedRevision` (`recordChanged`).
 */
export function removeQuestProduct(questsRoot: string, quest: string, id: string, opts: { expectedRevision?: string } = {}):
    | { ok: true; file: string; removed: QuestProduct; revision: string }
    | { ok: false; code: ProductWriteRefusal; error: string } {
    const file = recordFile(questsRoot, quest);
    let text: string;
    try { text = fs.readFileSync(file, 'utf8'); } catch { return { ok: false, code: 'noRecord', error: `Quest ${quest} has no record (_ai/quests/${quest}/${QUEST_RECORD_FILE}).` }; }
    if (opts.expectedRevision && opts.expectedRevision !== recordRevision(text)) {
        return { ok: false, code: 'recordChanged', error: `_ai/quests/${quest}/${QUEST_RECORD_FILE} changed since it was read: read it again.` };
    }
    const doc = parseDocument(text);
    const seq = doc.errors.length || !isMap(doc.contents) ? undefined : doc.get('products', true);
    if (!seq || !isSeq(seq)) { return { ok: false, code: 'invalidProduct', error: `Quest ${quest} has no product "${id}".` }; }
    const items = (seq as YAMLSeq).items;
    const at = items.findIndex((i) => isMap(i) && (i as YAMLMap).get('id') === id);
    const removed = at >= 0 ? asProduct((items[at] as YAMLMap).toJSON()) : undefined;
    if (!removed) { return { ok: false, code: 'invalidProduct', error: `Quest ${quest} has no product "${id}".` }; }
    items.splice(at, 1);
    if (items.length === 0) { doc.delete('products'); }
    const out = doc.toString({ indentSeq: indentSeqOf(text) });
    fs.writeFileSync(file, out, 'utf8');
    return { ok: true, file, removed, revision: recordRevision(out) };
}

/** The record's revision now; undefined without a record. */
export function questRecordRevision(questsRoot: string, quest: string): string | undefined {
    try { return recordRevision(fs.readFileSync(recordFile(questsRoot, quest), 'utf8')); } catch { return undefined; }
}

/** Whether a YAML text indents its block sequences (`key:\n  - x`) or not (`key:\n- x`). */
function indentSeqOf(text: string): boolean {
    return !/^( *)[^\s#-][^\n]*:\n\1- /m.test(text);
}

/**
 * Set a record's `key`, keeping comments and order: placed after `type` when the record has none yet.
 * Answers false when the record is missing or does not read.
 */
export function writeQuestKey(questsRoot: string, quest: string, key: string): boolean {
    const file = recordFile(questsRoot, quest);
    let text: string;
    try { text = fs.readFileSync(file, 'utf8'); } catch { return false; }
    const doc = parseDocument(text);
    if (doc.errors.length || !isMap(doc.contents)) { return false; }
    const map = doc.contents as YAMLMap;
    if (map.has('key')) {
        map.set('key', key);
    } else {
        const pair = doc.createPair('key', key);
        const at = map.items.findIndex((p) => String((p.key as { value?: unknown })?.value ?? p.key) === 'type');
        map.items.splice(at >= 0 ? at + 1 : map.items.length, 0, pair as (typeof map.items)[number]);
    }
    fs.writeFileSync(file, doc.toString({ indentSeq: indentSeqOf(text) }), 'utf8');
    return true;
}

/**
 * The key a quest gets: the initials of its id's `_`-separated parts in upper case (`tom_core` → `TC`),
 * extended by the next character of the last part while it is shorter than two characters or `taken`
 * (`tom_core` → `TCO` when `TC` is taken). Characters other than letters and digits are skipped; past
 * six characters, or once the last part is used up, a digit 2–9 replaces the last character. Undefined
 * when even that finds no free key.
 */
export function questKeyFor(id: string, taken: ReadonlySet<string> = new Set()): string | undefined {
    const parts = id.split('_').map((p) => p.toUpperCase().replace(/[^A-Z0-9]/g, '')).filter((p) => p.length > 0);
    if (!parts.length || !/^[A-Z]/.test(parts[0])) { return undefined; }
    const initials = parts.map((p) => p[0]).join('').slice(0, 6);
    const last = parts[parts.length - 1];
    const free = (k: string): boolean => QUEST_KEY_PATTERN.test(k) && !taken.has(k);
    let key = initials;
    let next = 1;
    while (!free(key) && key.length < 6 && next < last.length) {
        key += last[next];
        next += 1;
    }
    if (free(key)) { return key; }
    const stem = (key.length >= 2 ? key : (initials + 'X')).slice(0, 5);
    for (let d = 2; d <= 9; d += 1) {
        const candidate = `${stem}${d}`;
        if (free(candidate)) { return candidate; }
    }
    return undefined;
}

/** The keys the quests under `questsRoot` have now (their records' `key`), except `exceptQuest`'s. */
export function takenQuestKeys(questsRoot: string, exceptQuest?: string): Set<string> {
    const out = new Set<string>();
    let quests: string[] = [];
    try { quests = fs.readdirSync(questsRoot, { withFileTypes: true }).filter((e) => e.isDirectory() && !e.name.startsWith('.')).map((e) => e.name); } catch { return out; }
    for (const q of quests) {
        if (q === exceptQuest) { continue; }
        const k = readQuestKey(questsRoot, q);
        if (k) { out.add(k); }
    }
    return out;
}
