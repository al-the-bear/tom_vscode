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
 * The record is read and written through `tom_aiom_ts_api`'s records module (its file functions, on the quests
 * folder the caller names): {@link writeQuestProduct} is the one write path every product tool uses, and an edit
 * changes only the text it reaches — the record's comments, order and list style stay. vscode-free; tested in
 * `__tests__/questProducts.test.ts` and `__tests__/questRecordsCharacterization.test.ts`.
 */

import * as fs from 'fs';
import * as path from 'path';
import { editRecordFile, readRecordFile as readRecordFileApi, textRevision, type RecordRead, type RecordWriteResult, type YamlEdit } from 'tom_aiom_ts_api';
import { QuestRecord } from 'tom_aiom_ts';

import { questFolderNames } from './questFolders';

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

/** The revision of a record's text: what `expectedRevision` compares with (the API's content hash). */
export function recordRevision(text: string): string {
    return textRevision(text);
}

/**
 * The quest's own record read through the API's records module (a missing file reads with `text: null`). The file
 * functions, not the quest-level ones: the callers name the quests folder (`questsRoot`), which the quest-level ones
 * take from the layout.
 */
function readRecordFile(questsRoot: string, quest: string): RecordRead<QuestRecord> {
    return readRecordFileApi(recordFile(questsRoot, quest), QuestRecord);
}

/** The record as plain data; undefined without the file or when it does not read as a mapping. */
function readRecord(questsRoot: string, quest: string): Record<string, unknown> | undefined {
    const json = readRecordFile(questsRoot, quest).json;
    return json && typeof json === 'object' && !Array.isArray(json) ? json as Record<string, unknown> : undefined;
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
    const out: string[] = [];
    for (const quest of questFolderNames(questsRoot)) {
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

/** Why a record cannot take a write: missing, changed since it was read, or not a mapping; undefined when it can. */
function recordRefusal(read: RecordRead<QuestRecord>, quest: string, expectedRevision: string | undefined): { ok: false; code: ProductWriteRefusal; error: string } | undefined {
    if (read.text === null) { return { ok: false, code: 'noRecord', error: `Quest ${quest} has no record (_ai/quests/${quest}/${QUEST_RECORD_FILE}).` }; }
    if (expectedRevision && expectedRevision !== read.revision) {
        return { ok: false, code: 'recordChanged', error: `_ai/quests/${quest}/${QUEST_RECORD_FILE} changed since it was read: read it again.` };
    }
    if (!read.json || typeof read.json !== 'object' || Array.isArray(read.json)) {
        return { ok: false, code: 'recordUnreadable', error: `_ai/quests/${quest}/${QUEST_RECORD_FILE} does not read as a YAML mapping.` };
    }
    return undefined;
}

/** A refused API write as a product write's refusal. */
function writeRefusal(r: RecordWriteResult, quest: string): { ok: false; code: ProductWriteRefusal; error: string } {
    if (r.code === 'changed') { return { ok: false, code: 'recordChanged', error: `_ai/quests/${quest}/${QUEST_RECORD_FILE} changed since it was read: read it again.` }; }
    if (r.code === 'invalid') { return { ok: false, code: 'invalidProduct', error: `The product is not valid: ${r.error ?? ''}.` }; }
    return { ok: false, code: 'recordUnreadable', error: r.error ?? `_ai/quests/${quest}/${QUEST_RECORD_FILE} was not written.` };
}

/**
 * Add or update one product of a quest's record, through the API's records module: only the product's lines change,
 * the record's comments and order stay. `mode`: `add` refuses an id the quest has (`duplicateProduct`); `update`
 * replaces the entry of that id; `upsert` (default) does either. Refused, nothing written: an invalid entry
 * (`invalidProduct`), a record that is missing (`noRecord`) or does not read (`recordUnreadable`), and a file changed
 * since `expectedRevision` (`recordChanged`). Answers the new revision.
 */
export function writeQuestProduct(questsRoot: string, quest: string, product: QuestProduct, opts: { expectedRevision?: string; mode?: 'add' | 'update' | 'upsert' } = {}): ProductWriteResult {
    const problems = productProblems(product);
    if (problems.length) { return { ok: false, code: 'invalidProduct', error: `The product is not valid: ${problems.join('; ')}.` }; }
    const read = readRecordFile(questsRoot, quest);
    const refused = recordRefusal(read, quest, opts.expectedRevision);
    if (refused) { return refused; }
    const products = (read.json as Record<string, unknown>).products;
    if (products !== undefined && products !== null && !Array.isArray(products)) {
        return { ok: false, code: 'recordUnreadable', error: `_ai/quests/${quest}/${QUEST_RECORD_FILE}: products is no list.` };
    }
    const at = Array.isArray(products) ? products.findIndex((p) => (p as Record<string, unknown> | null)?.id === product.id) : -1;
    const mode = opts.mode ?? 'upsert';
    if (at >= 0 && mode === 'add') { return { ok: false, code: 'duplicateProduct', error: `Quest ${quest} has a product "${product.id}" already.` }; }
    if (at < 0 && mode === 'update') { return { ok: false, code: 'invalidProduct', error: `Quest ${quest} has no product "${product.id}" to update.` }; }
    const value = productNode(product);
    const edit: YamlEdit = at >= 0
        ? { op: 'set', path: ['products', at], value }
        : Array.isArray(products) ? { op: 'append', path: ['products'], value } : { op: 'set', path: ['products'], value: [value] };
    const r = editRecordFile(read.path, QuestRecord, [edit], { expectedRevision: read.revision ?? undefined });
    if (!r.ok) { return writeRefusal(r, quest); }
    return { ok: true, file: r.path, created: at < 0, revision: r.revision ?? '' };
}

/**
 * Remove one product from a quest's record, through the API's records module; the last one removes `products`.
 * Answers the removed entry. Refused, nothing written: an unknown id (`invalidProduct`), a record that is missing or
 * does not read, a file changed since `expectedRevision` (`recordChanged`).
 */
export function removeQuestProduct(questsRoot: string, quest: string, id: string, opts: { expectedRevision?: string } = {}):
    | { ok: true; file: string; removed: QuestProduct; revision: string }
    | { ok: false; code: ProductWriteRefusal; error: string } {
    const read = readRecordFile(questsRoot, quest);
    if (read.text === null) { return { ok: false, code: 'noRecord', error: `Quest ${quest} has no record (_ai/quests/${quest}/${QUEST_RECORD_FILE}).` }; }
    if (opts.expectedRevision && opts.expectedRevision !== read.revision) {
        return { ok: false, code: 'recordChanged', error: `_ai/quests/${quest}/${QUEST_RECORD_FILE} changed since it was read: read it again.` };
    }
    const products = (read.json as Record<string, unknown> | null)?.products;
    const at = Array.isArray(products) ? products.findIndex((p) => (p as Record<string, unknown> | null)?.id === id) : -1;
    const removed = at >= 0 ? asProduct((products as unknown[])[at]) : undefined;
    if (!removed) { return { ok: false, code: 'invalidProduct', error: `Quest ${quest} has no product "${id}".` }; }
    const edit: YamlEdit = (products as unknown[]).length === 1 ? { op: 'remove', path: ['products'] } : { op: 'remove', path: ['products', at] };
    const r = editRecordFile(read.path, QuestRecord, [edit], { expectedRevision: read.revision ?? undefined });
    if (!r.ok) { return writeRefusal(r, quest); }
    return { ok: true, file: r.path, removed, revision: r.revision ?? '' };
}

/** The record's revision now; undefined without a record. */
export function questRecordRevision(questsRoot: string, quest: string): string | undefined {
    return readRecordFile(questsRoot, quest).revision ?? undefined;
}

/**
 * Set a record's `key`, through the API's records module (the rest of the record keeps its text). Answers false when
 * the record is missing or does not read.
 */
export function writeQuestKey(questsRoot: string, quest: string, key: string): boolean {
    const read = readRecordFile(questsRoot, quest);
    if (recordRefusal(read, quest, undefined)) { return false; }
    return editRecordFile(read.path, QuestRecord, [{ op: 'set', path: ['key'], value: key }], { expectedRevision: read.revision ?? undefined }).ok;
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
    for (const q of questFolderNames(questsRoot)) {
        if (q === exceptQuest) { continue; }
        const k = readQuestKey(questsRoot, q);
        if (k) { out.add(k); }
    }
    return out;
}
