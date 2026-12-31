/**
 * The product tools (release_cycles 01b_rcy3) and the operations behind PRODUCT MANAGEMENT
 * (handlers/productManagement-handler.ts): a quest's products (utils/questProducts.ts) with their folder, projects,
 * folder state, releases and candidates count; create, update and move a product; remove one (its entry kept in its
 * folder as `product-deleted.yaml`) and restore it from such a folder.
 *
 * - `tomAi_listProducts {questId?}` (`"*"`: every quest), `tomAi_createProduct`, `tomAi_updateProduct`,
 *   `tomAi_moveProduct` — every record write through `writeQuestProduct` / `removeQuestProduct`;
 * - {@link removeProductImpl} and {@link restoreProductImpl}: the view's *Remove* and *Restore product…*.
 *
 * The live deps are at the bottom ({@link liveProductToolsDeps}); the tests pass a fixture.
 */

import * as fs from 'fs';
import * as path from 'path';
import type { SharedToolDefinition } from './shared-tool-registry';
import {
    PRODUCT_ID_PATTERN, questRecordRevision, readQuestProducts, removeQuestProduct, resolveProductRef, writeQuestProduct,
    type QuestProduct,
} from '../utils/questProducts';
import {
    PRODUCT_DELETED_FILE, PRODUCT_FOLDER_STATE_LABELS, normalizeProductFolder, productFolderState, productReleases,
    readDeletedProductRecord, repositoryOfFolder, scaffoldProductFolder, validateProduct, writeDeletedProductRecord,
    type ProductFinding, type ProductFolderState, type ProductListedProject, type ProductRepository,
} from '../utils/productFolder';
import { readQuestRepositories } from '../utils/aiWorkspace';

/** A todo as the product tools read it: the fields of the todo record (`TodoRecord` of tom_aiom_ts) they use. */
export interface ProductTodo {
    readonly id: string;
    readonly status?: string;
    readonly product?: string;
    readonly release?: string;
    readonly groupKind?: string;
    readonly comprisedOf?: readonly string[];
    readonly processes?: ReadonlyArray<{ readonly status?: string }>;
}

/** What the product tools read and write, live or in a test. */
export interface ProductToolsDeps {
    /** `_ai/quests/`. */
    questsRoot(): string | undefined;
    /** The Tom root: product folders are relative to it. */
    root(): string | undefined;
    /** The window's quest. */
    windowQuest(): string | undefined;
    /** The folder quests (the folders of `_ai/quests/`). */
    quests(): string[];
    /** The repositories of the root's repos.yaml; undefined without it. */
    repositories(): ProductRepository[] | undefined;
    /** The project listing of the quest's workspace folder; undefined without one. */
    listProjects(quest: string): Promise<ProductListedProject[] | undefined>;
    /** The quest's live todos (not the archived and deleted ones). */
    questTodos(quest: string): ProductTodo[];
    /** Move todos into another quest (tomAi_transferTodos): pointers follow. */
    transferTodos(fromQuest: string, ids: string[], toQuest: string): Promise<{ moved: string[]; skipped: Array<{ id: string; reason: string }> }>;
    /** Now; a seam for tests. */
    now?(): Date;
    onMutate?(): void;
}

/** A product as the tools and the view answer it. */
export interface ProductInfo {
    ref: string;
    quest: string;
    id: string;
    name: string;
    description?: string;
    folder?: string;
    absoluteFolder?: string;
    /** The repository of repos.yaml the folder lies in, and whether it is cloned here. */
    repository?: ProductRepository;
    projects: string[];
    folderState: ProductFolderState;
    folderStateLabel: string;
    releases: string[];
    candidates: number;
    /** Release todos naming it; `inWork` those whose process is not completed. */
    releaseTodos: { total: number; inWork: number };
    findings: ProductFinding[];
    /** Whether it may be removed, and why not. */
    removable: boolean;
    notRemovable?: string;
}

const ok = (o: Record<string, unknown>): string => JSON.stringify({ ok: true, ...o }, null, 2);
const fail = (error: string, code?: string, extra: Record<string, unknown> = {}): string => JSON.stringify({ ok: false, ...(code ? { code } : {}), error, ...extra }, null, 2);

const isClosed = (status: string | undefined): boolean => status === 'completed' || status === 'cancelled';

/** The release todos of a product: `group_kind: release` naming it. */
function releaseTodosOf(todos: readonly ProductTodo[], id: string): ProductTodo[] {
    return todos.filter((t) => t.groupKind === 'release' && (t.product === id || (t.release ?? '').startsWith(`${id}@`)));
}

/** Whether a release todo is still in work: open, and some process of it (or none yet) not completed. */
export function releaseInWork(t: ProductTodo): boolean {
    if (isClosed(t.status)) { return false; }
    const ps = t.processes ?? [];
    return ps.length === 0 || ps.some((p) => p.status !== 'completed');
}

/** The members of the product's candidates group(s). */
function candidatesOf(todos: readonly ProductTodo[], id: string): number {
    return todos.filter((t) => t.groupKind === 'candidates' && t.product === id).reduce((n, t) => n + (t.comprisedOf?.length ?? 0), 0);
}

/** Every todo that goes with a product when it moves: its todos, its candidates group and its release todos. */
export function productTodoIds(todos: readonly ProductTodo[], id: string): string[] {
    return todos.filter((t) => t.product === id || (t.release ?? '').startsWith(`${id}@`)).map((t) => t.id);
}

/** Every other product's folder, across the quests: what `folderInUse` compares with. */
function otherFolders(deps: ProductToolsDeps, questsRoot: string, except: { quest: string; id: string } | undefined): Array<{ ref: string; folder: string }> {
    const out: Array<{ ref: string; folder: string }> = [];
    for (const q of deps.quests()) {
        for (const p of readQuestProducts(questsRoot, q)) {
            if (p.folder && !(except && except.quest === q && except.id === p.id)) { out.push({ ref: `${p.id}@${q}`, folder: p.folder }); }
        }
    }
    return out;
}

/** The checks of one product in its quest. */
async function findingsOf(deps: ProductToolsDeps, questsRoot: string, root: string, quest: string, product: QuestProduct, projects?: ProductListedProject[]): Promise<ProductFinding[]> {
    return validateProduct(product, {
        root,
        questRepositories: readQuestRepositories(questsRoot, quest),
        repositories: deps.repositories(),
        otherFolders: otherFolders(deps, questsRoot, { quest, id: product.id }),
        projects: projects ?? await deps.listProjects(quest),
    });
}

/** A product with everything the view and `tomAi_listProducts` show. */
export async function describeProduct(deps: ProductToolsDeps, quest: string, product: QuestProduct, projects?: ProductListedProject[]): Promise<ProductInfo> {
    const questsRoot = deps.questsRoot() ?? '';
    const root = deps.root() ?? '';
    const abs = product.folder && root ? path.join(root, normalizeProductFolder(product.folder)) : undefined;
    const todos = deps.questTodos(quest);
    const releases = productReleases(abs);
    const releaseTodos = releaseTodosOf(todos, product.id);
    const candidates = candidatesOf(todos, product.id);
    const state = productFolderState(abs);
    const repos = deps.repositories();
    const why = releases.length ? `it has releases (${releases.join(', ')})`
        : releaseTodos.length ? `release todos name it (${releaseTodos.map((t) => t.id).join(', ')})`
            : candidates ? `its candidates group holds ${candidates} candidate(s)` : undefined;
    return {
        ref: `${product.id}@${quest}`,
        quest,
        id: product.id,
        name: product.name,
        ...(product.description ? { description: product.description } : {}),
        ...(product.folder ? { folder: product.folder } : {}),
        ...(abs ? { absoluteFolder: abs } : {}),
        ...(product.folder && repos ? (() => { const r = repositoryOfFolder(product.folder, repos); return r ? { repository: r } : {}; })() : {}),
        projects: product.projects ?? [],
        folderState: state,
        folderStateLabel: PRODUCT_FOLDER_STATE_LABELS[state],
        releases,
        candidates,
        releaseTodos: { total: releaseTodos.length, inWork: releaseTodos.filter(releaseInWork).length },
        findings: await findingsOf(deps, questsRoot, root, quest, product, projects),
        removable: !why,
        ...(why ? { notRemovable: `It cannot be removed: ${why}.` } : {}),
    };
}

/** The products of a quest, described. */
export async function questProductInfos(deps: ProductToolsDeps, quest: string): Promise<ProductInfo[]> {
    const questsRoot = deps.questsRoot();
    if (!questsRoot) { return []; }
    const projects = await deps.listProjects(quest);
    const out: ProductInfo[] = [];
    for (const p of readQuestProducts(questsRoot, quest)) { out.push(await describeProduct(deps, quest, p, projects)); }
    return out;
}

function questOf(deps: ProductToolsDeps, questId: string | undefined): string | undefined {
    return questId && questId.trim() ? questId.trim() : deps.windowQuest();
}

// ── tomAi_listProducts ────────────────────────────────────────────────────────

export interface ListProductsInput { questId?: string }

export async function listProductsImpl(deps: ProductToolsDeps, input: ListProductsInput = {}): Promise<string> {
    const questsRoot = deps.questsRoot();
    if (!questsRoot) { return fail('No _ai folder in this window.'); }
    const quests = input.questId === '*' ? deps.quests() : [questOf(deps, input.questId)].filter((q): q is string => !!q);
    if (quests.length === 0) { return fail('No quest: pass questId (a quest id, or "*" for every quest); this window has none.'); }
    for (const q of quests) { if (!deps.quests().includes(q)) { return fail(`No quest "${q}" (no folder _ai/quests/${q}).`, 'unknownQuest'); } }
    const products: ProductInfo[] = [];
    for (const q of quests) { products.push(...await questProductInfos(deps, q)); }
    return ok({ quests, count: products.length, products, ...(input.questId !== '*' ? { revision: questRecordRevision(questsRoot, quests[0]) ?? null } : {}) });
}

// ── tomAi_createProduct ───────────────────────────────────────────────────────

export interface CreateProductInput {
    questId?: string;
    id: string;
    name: string;
    description?: string;
    folder?: string;
    projects?: string[];
    /** Create the folder (`releases/` and a README.md) when it does not exist. */
    createFolder?: boolean;
}

/** The folder refusals shared by create and update: outside the quest's repositories, in use by another product. */
function folderRefusal(findings: readonly ProductFinding[]): ProductFinding | undefined {
    return findings.find((f) => f.code === 'outsideQuestRepositories' || f.code === 'folderInUse');
}

export async function createProductImpl(deps: ProductToolsDeps, input: CreateProductInput): Promise<string> {
    const questsRoot = deps.questsRoot();
    const root = deps.root();
    if (!questsRoot || !root) { return fail('No _ai folder or Tom root in this window.'); }
    const quest = questOf(deps, input.questId);
    if (!quest || !deps.quests().includes(quest)) { return fail(`No quest "${quest ?? ''}": pass questId.`, 'unknownQuest'); }
    if (!PRODUCT_ID_PATTERN.test(input.id ?? '')) { return fail(`"${String(input.id)}" is no product id: lower case, digits and _, starting with a letter.`, 'invalidProduct'); }
    if (readQuestProducts(questsRoot, quest).some((p) => p.id === input.id)) { return fail(`Quest ${quest} has a product "${input.id}" already.`, 'duplicateProduct'); }
    const product: QuestProduct = {
        id: input.id,
        name: input.name,
        ...(input.description ? { description: input.description } : {}),
        ...(input.folder ? { folder: normalizeProductFolder(input.folder) } : {}),
        ...(input.projects?.length ? { projects: [...input.projects] } : {}),
    };
    let findings = await findingsOf(deps, questsRoot, root, quest, product);
    const refused = folderRefusal(findings);
    if (refused) { return fail(refused.message, refused.code); }
    let createdFolder: string | undefined;
    if (product.folder && input.createFolder) {
        const abs = path.join(root, product.folder);
        scaffoldProductFolder(abs, { id: product.id, name: product.name, quest, ...(product.description ? { description: product.description } : {}) });
        createdFolder = product.folder;
        findings = await findingsOf(deps, questsRoot, root, quest, product);
    }
    const r = writeQuestProduct(questsRoot, quest, product, { mode: 'add' });
    if (!r.ok) { return fail(r.error, r.code); }
    deps.onMutate?.();
    return ok({
        product: `${product.id}@${quest}`,
        revision: r.revision,
        findings,
        ...(createdFolder ? { createdFolder, note: `${createdFolder} holds releases/ and README.md: commit it in its repository yourself.` } : {}),
    });
}

// ── tomAi_updateProduct ───────────────────────────────────────────────────────

export interface UpdateProductInput {
    product: string;
    name?: string;
    description?: string;
    folder?: string;
    projects?: string[];
    expectedRevision?: string;
}

export async function updateProductImpl(deps: ProductToolsDeps, input: UpdateProductInput): Promise<string> {
    const questsRoot = deps.questsRoot();
    const root = deps.root();
    if (!questsRoot || !root) { return fail('No _ai folder or Tom root in this window.'); }
    const res = resolveProductRef(String(input.product ?? ''), { questsRoot, windowQuest: deps.windowQuest() });
    if (!res.ok) { return fail(res.error, res.code); }
    const current = readQuestProducts(questsRoot, res.quest).find((p) => p.id === res.product)!;
    // "" removes a description or a folder; [] the projects.
    const next: QuestProduct = {
        id: current.id,
        name: input.name !== undefined && input.name.trim() ? input.name.trim() : current.name,
        ...((input.description ?? current.description) ? { description: input.description ?? current.description } : {}),
        ...((input.folder ?? current.folder) ? { folder: normalizeProductFolder(input.folder ?? current.folder ?? '') } : {}),
        ...((input.projects ?? current.projects)?.length ? { projects: [...(input.projects ?? current.projects ?? [])] } : {}),
    };
    if (!next.description) { delete next.description; }
    if (!next.folder) { delete next.folder; }
    const findings = await findingsOf(deps, questsRoot, root, res.quest, next);
    if (input.folder !== undefined && next.folder !== current.folder) {
        const refused = folderRefusal(findings);
        if (refused) { return fail(refused.message, refused.code); }
    }
    const r = writeQuestProduct(questsRoot, res.quest, next, { mode: 'update', ...(input.expectedRevision ? { expectedRevision: input.expectedRevision } : {}) });
    if (!r.ok) { return fail(r.error, r.code); }
    deps.onMutate?.();
    return ok({ product: `${next.id}@${res.quest}`, revision: r.revision, findings });
}

// ── tomAi_moveProduct ─────────────────────────────────────────────────────────

export interface MoveProductInput { product: string; toQuest: string }

export async function moveProductImpl(deps: ProductToolsDeps, input: MoveProductInput): Promise<string> {
    const questsRoot = deps.questsRoot();
    if (!questsRoot) { return fail('No _ai folder in this window.'); }
    const res = resolveProductRef(String(input.product ?? ''), { questsRoot, windowQuest: deps.windowQuest() });
    if (!res.ok) { return fail(res.error, res.code); }
    const to = String(input.toQuest ?? '').trim();
    if (!deps.quests().includes(to)) { return fail(`No quest "${to}" (no folder _ai/quests/${to}).`, 'unknownQuest'); }
    if (to === res.quest) { return fail(`${res.product}@${to} is in that quest already.`, 'sameQuest'); }
    if (readQuestProducts(questsRoot, to).some((p) => p.id === res.product)) { return fail(`Quest ${to} has a product "${res.product}" already.`, 'duplicateProduct'); }
    const todos = deps.questTodos(res.quest);
    const working = releaseTodosOf(todos, res.product).filter(releaseInWork);
    if (working.length) {
        return fail(`A release of ${res.product}@${res.quest} is in work (${working.map((t) => t.id).join(', ')}): move it once that release is done.`, 'releaseInWork');
    }
    const product = readQuestProducts(questsRoot, res.quest).find((p) => p.id === res.product)!;
    const added = writeQuestProduct(questsRoot, to, product, { mode: 'add' });
    if (!added.ok) { return fail(added.error, added.code); }
    const ids = productTodoIds(todos, res.product);
    const transfer = ids.length ? await deps.transferTodos(res.quest, ids, to) : { moved: [], skipped: [] };
    const removed = removeQuestProduct(questsRoot, res.quest, res.product);
    if (!removed.ok) { return fail(`The product was added to ${to}, but not removed from ${res.quest}: ${removed.error}`, removed.code); }
    deps.onMutate?.();
    const findings = await findingsOf(deps, questsRoot, deps.root() ?? '', to, product);
    return ok({
        product: `${res.product}@${to}`,
        from: res.quest,
        movedTodos: transfer.moved,
        ...(transfer.skipped.length ? { skippedTodos: transfer.skipped } : {}),
        findings,
    });
}

// ── Remove and restore (the view's actions) ───────────────────────────────────

export interface RemoveProductInput { product: string; expectedRevision?: string }

/**
 * Remove a product without releases and candidates: its entry is written into its folder as `product-deleted.yaml`
 * (when the folder exists), then removed from the quest's record; the folder stays.
 */
export async function removeProductImpl(deps: ProductToolsDeps, input: RemoveProductInput): Promise<string> {
    const questsRoot = deps.questsRoot();
    if (!questsRoot) { return fail('No _ai folder in this window.'); }
    const res = resolveProductRef(String(input.product ?? ''), { questsRoot, windowQuest: deps.windowQuest() });
    if (!res.ok) { return fail(res.error, res.code); }
    const product = readQuestProducts(questsRoot, res.quest).find((p) => p.id === res.product)!;
    const info = await describeProduct(deps, res.quest, product, []);
    if (!info.removable) { return fail(info.notRemovable ?? 'It cannot be removed.', 'notRemovable'); }
    let kept: string | undefined;
    if (info.absoluteFolder && fs.existsSync(info.absoluteFolder)) {
        kept = writeDeletedProductRecord(info.absoluteFolder, { quest: res.quest, removedAt: (deps.now?.() ?? new Date()).toISOString(), product });
    }
    const r = removeQuestProduct(questsRoot, res.quest, res.product, input.expectedRevision ? { expectedRevision: input.expectedRevision } : {});
    if (!r.ok) { return fail(r.error, r.code); }
    deps.onMutate?.();
    return ok({
        removed: `${res.product}@${res.quest}`,
        ...(kept ? { keptIn: kept } : { note: 'The product has no folder on this machine, so its entry is kept nowhere but in the history of quest.yaml.' }),
    });
}

export interface RestoreProductInput {
    /** The removed product's folder (absolute, or relative to the Tom root). */
    folder: string;
    /** The quest it goes into; default the quest it was removed from, else the window's. */
    toQuest?: string;
}

/** Put a removed product back: its entry from `<folder>/product-deleted.yaml`, the folder as it is now; the file goes. */
export async function restoreProductImpl(deps: ProductToolsDeps, input: RestoreProductInput): Promise<string> {
    const questsRoot = deps.questsRoot();
    const root = deps.root();
    if (!questsRoot || !root) { return fail('No _ai folder or Tom root in this window.'); }
    const abs = path.isAbsolute(input.folder) ? input.folder : path.join(root, input.folder);
    const read = readDeletedProductRecord(abs);
    if (!read.ok) { return fail(read.error, 'noDeletedProduct'); }
    const rel = path.relative(root, abs).split(path.sep).join('/');
    if (!rel || rel.startsWith('..') || path.isAbsolute(rel)) { return fail(`${abs} lies outside the Tom root.`, 'outsideRoot'); }
    const quest = input.toQuest?.trim() || (deps.quests().includes(read.record.quest) ? read.record.quest : deps.windowQuest());
    if (!quest || !deps.quests().includes(quest)) { return fail(`No quest "${quest ?? ''}" to restore it into: pass toQuest.`, 'unknownQuest'); }
    const product: QuestProduct = { ...read.record.product, folder: rel };
    const findings = await findingsOf(deps, questsRoot, root, quest, product);
    const refused = folderRefusal(findings);
    if (refused) { return fail(refused.message, refused.code); }
    const r = writeQuestProduct(questsRoot, quest, product, { mode: 'add' });
    if (!r.ok) { return fail(r.error, r.code); }
    fs.unlinkSync(read.file);
    deps.onMutate?.();
    return ok({ restored: `${product.id}@${quest}`, folder: rel, findings });
}

// ── The tool definitions ──────────────────────────────────────────────────────

const PRODUCT_REF = 'The product: `<product>@<quest>`, or `<product>` in this window\'s quest.';

export const LIST_PRODUCTS_TOOL_DEF: SharedToolDefinition<ListProductsInput> = {
    name: 'tomAi_listProducts',
    displayName: 'List Products',
    description:
        'A quest\'s products (its `quest.yaml` `products`): per product `{ref (<product>@<quest>), id, name, description, folder, ' +
        'absoluteFolder, repository {path, cloned}, projects, folderState (notSet / missing / empty / oldLayout / releaseLayout / ' +
        'other), releases (the releases/<version>/ folders), candidates (members of its candidates group), releaseTodos {total, ' +
        'inWork}, findings [{code, severity, message}], removable}`. `questId` default this window\'s quest; `"*"` every quest. ' +
        'With one quest `revision` is its record\'s, for tomAi_updateProduct\'s `expectedRevision`. Read-only.',
    tags: ['quest', 'products', 'tom-ai-chat'],
    readOnly: true,
    inputSchema: {
        type: 'object',
        properties: { questId: { type: 'string', description: 'The quest; default this window\'s; "*" every quest.' } },
    },
    execute: async () => '{"ok":false,"error":"execute() is installed below"}',
};

export const CREATE_PRODUCT_TOOL_DEF: SharedToolDefinition<CreateProductInput> = {
    name: 'tomAi_createProduct',
    displayName: 'Create Product',
    description:
        'Add a product to a quest\'s record: `id` (lower case, digits, _), `name`, `description`, `folder` (relative to the Tom ' +
        'root, inside one of the quest\'s repositories), `projects` (buildkit project ids, as tomAi_listProjects answers them). ' +
        '`createFolder: true` creates the folder with `releases/` and a `README.md` (commit it yourself). Refused: a duplicate ' +
        'id, a folder outside the quest\'s repositories, a folder another product has. Answers the findings (e.g. `codeInFolder`, ' +
        'a warning; `unknownProject`).',
    tags: ['quest', 'products', 'tom-ai-chat'],
    readOnly: false,
    inputSchema: {
        type: 'object',
        required: ['id', 'name'],
        properties: {
            questId: { type: 'string', description: 'The quest; default this window\'s.' },
            id: { type: 'string', description: 'The product id: lower case, digits and _, starting with a letter.' },
            name: { type: 'string', description: 'The display name.' },
            description: { type: 'string', description: 'One paragraph.' },
            folder: { type: 'string', description: 'The product folder, relative to the Tom root.' },
            projects: { type: 'array', items: { type: 'string' }, description: 'Buildkit project ids.' },
            createFolder: { type: 'boolean', description: 'Create the folder (releases/, README.md). Default false.' },
        },
    },
    execute: async () => '{"ok":false,"error":"execute() is installed below"}',
};

export const UPDATE_PRODUCT_TOOL_DEF: SharedToolDefinition<UpdateProductInput> = {
    name: 'tomAi_updateProduct',
    displayName: 'Update Product',
    description:
        'Change a product\'s `name`, `description`, `folder` or `projects` (each given replaces its value; "" removes a ' +
        'description or folder, [] the projects). Refused: a record changed since `expectedRevision` (tomAi_listProducts\' ' +
        '`revision`), a new folder outside the quest\'s repositories or in use by another product. Answers the findings.',
    tags: ['quest', 'products', 'tom-ai-chat'],
    readOnly: false,
    inputSchema: {
        type: 'object',
        required: ['product'],
        properties: {
            product: { type: 'string', description: PRODUCT_REF },
            name: { type: 'string' },
            description: { type: 'string' },
            folder: { type: 'string', description: 'Relative to the Tom root; "" removes it.' },
            projects: { type: 'array', items: { type: 'string' }, description: 'Buildkit project ids; [] removes them.' },
            expectedRevision: { type: 'string', description: 'The record\'s revision as read; refused when it changed since.' },
        },
    },
    execute: async () => '{"ok":false,"error":"execute() is installed below"}',
};

export const MOVE_PRODUCT_TOOL_DEF: SharedToolDefinition<MoveProductInput> = {
    name: 'tomAi_moveProduct',
    displayName: 'Move Product',
    description:
        'Move a product to another quest: its record entry into that quest\'s `quest.yaml`, and its todos (every todo whose ' +
        '`product` names it, its candidates group, its release todos) with tomAi_transferTodos, so reference entries follow. ' +
        'Refused while a release of it is in work (a release todo whose process is not completed) and when the target quest ' +
        'has the id. Answers `movedTodos` and the findings in the new quest.',
    tags: ['quest', 'products', 'tom-ai-chat'],
    readOnly: false,
    inputSchema: {
        type: 'object',
        required: ['product', 'toQuest'],
        properties: {
            product: { type: 'string', description: PRODUCT_REF },
            toQuest: { type: 'string', description: 'The quest it moves to.' },
        },
    },
    execute: async () => '{"ok":false,"error":"execute() is installed below"}',
};

// ── The live deps ─────────────────────────────────────────────────────────────

/* eslint-disable @typescript-eslint/no-require-imports -- loaded on use: these modules read the vscode settings */
export const liveProductToolsDeps: ProductToolsDeps = {
    questsRoot: () => (require('../utils/workspacePaths.js') as typeof import('../utils/workspacePaths')).WsPaths.ai('quests'),
    root: () => (require('../utils/workspaceLayout.js') as typeof import('../utils/workspaceLayout')).getLayout()?.root,
    windowQuest: () => {
        const q = (require('../utils/workspacePaths.js') as typeof import('../utils/workspacePaths')).WsPaths.getWorkspaceQuestId();
        return q && q !== 'default' ? q : undefined;
    },
    quests: () => {
        const qr = liveProductToolsDeps.questsRoot();
        if (!qr) { return []; }
        try {
            return fs.readdirSync(qr, { withFileTypes: true })
                .filter((e) => e.isDirectory() && !e.name.startsWith('.') && !e.name.startsWith('_')).map((e) => e.name).sort();
        } catch { return []; }
    },
    repositories: () => {
        const { readReposFile, liveRepositorySource } = require('./repository-tools.js') as typeof import('./repository-tools');
        const read = readReposFile(liveRepositorySource);
        if (!read.ok) { return undefined; }
        return [{ path: '.', cloned: true }, ...read.entries.map((e) => ({ path: e.path, cloned: e.cloned }))];
    },
    listProjects: async (quest) => {
        const { listQuestProjects } = require('./repository-tools.js') as typeof import('./repository-tools');
        const listing = await listQuestProjects(quest).catch(() => undefined);
        return listing?.projects.map((p) => ({ id: p.id, absolutePath: p.absolutePath }));
    },
    questTodos: (quest) => {
        const questTodo = require('../managers/questTodoManager.js') as typeof import('../managers/questTodoManager');
        return questTodo.readAllTodoRecords(quest);
    },
    transferTodos: async (fromQuest, ids, toQuest) => {
        const { transferTodosImpl } = require('./todo-transfer-tools.js') as typeof import('./todo-transfer-tools');
        const questTodo = require('../managers/questTodoManager.js') as typeof import('../managers/questTodoManager');
        const r = JSON.parse(await transferTodosImpl({
            questExists: (q) => questTodo.questExists(q),
            questTodoSourcePath: (q, id, file) => questTodo.questTodoSourcePath(q, id, file),
            workspaceTodoPath: () => questTodo.todoDestinationPath({ kind: 'workspace' }),
            move: (src, id, dest, origin) => questTodo.moveTodoToDestination(src, id, dest, origin),
        }, { todoIds: ids, sourceQuestId: fromQuest, targetQuestId: toQuest })) as { moved?: string[]; skipped?: Array<{ id: string; reason: string }> };
        return { moved: r.moved ?? [], skipped: r.skipped ?? [] };
    },
    onMutate: () => {
        const { toolPort } = require('./toolPorts.js') as typeof import('./toolPorts');
        try { toolPort('refreshSessionTodoPanel')(); } catch { /* no panel yet */ }
    },
};
/* eslint-enable @typescript-eslint/no-require-imports */

export const LIST_PRODUCTS_TOOL: SharedToolDefinition<ListProductsInput> = { ...LIST_PRODUCTS_TOOL_DEF, execute: (input) => listProductsImpl(liveProductToolsDeps, input ?? {}) };
export const CREATE_PRODUCT_TOOL: SharedToolDefinition<CreateProductInput> = { ...CREATE_PRODUCT_TOOL_DEF, execute: (input) => createProductImpl(liveProductToolsDeps, input) };
export const UPDATE_PRODUCT_TOOL: SharedToolDefinition<UpdateProductInput> = { ...UPDATE_PRODUCT_TOOL_DEF, execute: (input) => updateProductImpl(liveProductToolsDeps, input) };
export const MOVE_PRODUCT_TOOL: SharedToolDefinition<MoveProductInput> = { ...MOVE_PRODUCT_TOOL_DEF, execute: (input) => moveProductImpl(liveProductToolsDeps, input) };

/** The product tools, as registered. */
export const PRODUCT_TOOLS = [LIST_PRODUCTS_TOOL, CREATE_PRODUCT_TOOL, UPDATE_PRODUCT_TOOL, MOVE_PRODUCT_TOOL];

/** The file a removed product leaves, for the view's messages. */
export { PRODUCT_DELETED_FILE };
