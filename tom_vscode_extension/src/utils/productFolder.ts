/**
 * A product's folder (the `folder` of a product in the quest record, utils/questProducts.ts): its state, its
 * releases, the checks PRODUCT MANAGEMENT and the product tools run on a product, and the record a removed product
 * leaves in its folder.
 *
 * - **States:** `notSet` (no folder), `missing` (the path does not exist), `empty`, `oldLayout` (today's layout, not
 *   migrated: `documents/` with `*.tomspecs.yaml` directly under it), `releaseLayout` (`releases/<version>/` folders)
 *   and `other` (content, but neither layout).
 * - **Findings** ({@link validateProduct}): `folderMissing`, `outsideQuestRepositories`, `repositoryNotCloned`,
 *   `folderInUse` (another product of any quest has the folder), `oldLayout` (information: the spec root migration
 *   moves it into `releases/1.0.0/` later), `codeInFolder` (a warning: a listed project lies at or below the folder;
 *   setting it is allowed) and `unknownProject` (a `projects` entry the listing does not have).
 * - **A removed product** leaves its entry in `<folder>/product-deleted.yaml` ({@link PRODUCT_DELETED_FILE}); *Restore
 *   product…* reads it back into a quest.
 *
 * vscode-free; tested in `__tests__/productFolder.test.ts`.
 */

import * as fs from 'fs';
import * as path from 'path';
import { parse as parseYaml, stringify as stringifyYaml } from 'yaml';
import type { QuestProduct } from './questProducts';

/** The state of a product's folder. */
export type ProductFolderState = 'notSet' | 'missing' | 'empty' | 'oldLayout' | 'releaseLayout' | 'other';

/** How each state is shown. */
export const PRODUCT_FOLDER_STATE_LABELS: Record<ProductFolderState, string> = {
    notSet: 'not set',
    missing: 'missing',
    empty: 'empty',
    oldLayout: "today's layout, not migrated",
    releaseLayout: 'release layout',
    other: 'neither layout',
};

/** The folder below a product folder that holds one folder per release. */
export const RELEASES_FOLDER = 'releases';

/** The file a removed product's entry is kept in, in its folder. */
export const PRODUCT_DELETED_FILE = 'product-deleted.yaml';

const VERSION_PATTERN = /^\d+\.\d+\.\d+(?:[-+][0-9A-Za-z.-]+)?$/;

function entries(dir: string): fs.Dirent[] | undefined {
    try { return fs.readdirSync(dir, { withFileTypes: true }); } catch { return undefined; }
}

function isDir(p: string): boolean {
    try { return fs.statSync(p).isDirectory(); } catch { return false; }
}

/** Compare two versions `x.y.z[-pre]` numerically; a pre-release sorts before its release. */
export function compareVersions(a: string, b: string): number {
    const parse = (v: string): { nums: number[]; pre: string } => {
        const m = /^(\d+)\.(\d+)\.(\d+)(?:-([^+]*))?/.exec(v);
        return m ? { nums: [Number(m[1]), Number(m[2]), Number(m[3])], pre: m[4] ?? '' } : { nums: [0, 0, 0], pre: v };
    };
    const x = parse(a);
    const y = parse(b);
    for (let i = 0; i < 3; i++) { if (x.nums[i] !== y.nums[i]) { return x.nums[i] - y.nums[i]; } }
    if (x.pre === y.pre) { return 0; }
    if (!x.pre) { return 1; }
    if (!y.pre) { return -1; }
    return x.pre.localeCompare(y.pre);
}

/** The releases of a product folder: the `releases/<version>/` folder names, by version; [] without any. */
export function productReleases(absFolder: string | undefined): string[] {
    if (!absFolder) { return []; }
    const list = entries(path.join(absFolder, RELEASES_FOLDER)) ?? [];
    return list.filter((e) => e.isDirectory() && VERSION_PATTERN.test(e.name)).map((e) => e.name).sort(compareVersions);
}

/** Whether `documents/` holds `*.tomspecs.yaml` directly: today's spec-root layout. */
function hasOldLayout(absFolder: string): boolean {
    return (entries(path.join(absFolder, 'documents')) ?? []).some((e) => e.isFile() && e.name.endsWith('.tomspecs.yaml'));
}

/** The state of a product folder ([absFolder] absolute; undefined: no folder set). */
export function productFolderState(absFolder: string | undefined): ProductFolderState {
    if (!absFolder) { return 'notSet'; }
    if (!isDir(absFolder)) { return 'missing'; }
    const list = (entries(absFolder) ?? []).filter((e) => !e.name.startsWith('.'));
    if (list.length === 0) { return 'empty'; }
    if (productReleases(absFolder).length) { return 'releaseLayout'; }
    if (hasOldLayout(absFolder)) { return 'oldLayout'; }
    return 'other';
}

/** One finding of {@link validateProduct}. */
export interface ProductFinding {
    code: 'folderMissing' | 'outsideQuestRepositories' | 'repositoryNotCloned' | 'folderInUse' | 'oldLayout' | 'codeInFolder' | 'unknownProject';
    severity: 'error' | 'warning' | 'information';
    message: string;
}

/** A repository of the root's repos.yaml: root-relative path, `/` separators (`.` the root), and whether it is cloned. */
export interface ProductRepository {
    path: string;
    cloned: boolean;
}

/** A project of the listing: its id and its folder (absolute). */
export interface ProductListedProject {
    id: string;
    absolutePath: string;
}

/** What {@link validateProduct} checks a product against. */
export interface ProductCheckContext {
    /** The Tom root; the folder is relative to it. */
    root: string;
    /** The quest's `repositories` (root-relative, `.` the root); undefined: the quest records none. */
    questRepositories?: readonly string[];
    /** The repositories of repos.yaml; undefined without the file (the clone check is left out). */
    repositories?: readonly ProductRepository[];
    /** The folders of every other product of every quest, with its `<product>@<quest>`. */
    otherFolders: ReadonlyArray<{ ref: string; folder: string }>;
    /** The project listing; undefined without one (the project checks are left out). */
    projects?: readonly ProductListedProject[];
}

/** A root-relative folder in its compared form: `/` separators, no `./`, no trailing `/`. */
export function normalizeProductFolder(folder: string): string {
    return folder.replace(/\\/g, '/').replace(/^\.\/+/, '').replace(/\/+$/, '');
}

function atOrUnder(p: string, prefix: string): boolean {
    return prefix === '.' || prefix === '' || p === prefix || p.startsWith(`${prefix}/`);
}

/** The deepest repository holding a root-relative folder, if any. */
export function repositoryOfFolder(folder: string, repositories: readonly ProductRepository[]): ProductRepository | undefined {
    const f = normalizeProductFolder(folder);
    // The root (`.`) holds everything and is the shallowest: depth -1.
    const depth = (r: ProductRepository): number => { const p = normalizeProductFolder(r.path); return p === '.' || p === '' ? -1 : p.length; };
    let best: ProductRepository | undefined;
    for (const r of repositories) {
        if (atOrUnder(f, normalizeProductFolder(r.path)) && (!best || depth(r) > depth(best))) { best = r; }
    }
    return best;
}

const pathKey = (p: string): string => {
    const n = p.replace(/\\/g, '/').replace(/\/+$/, '');
    return process.platform === 'win32' ? n.toLowerCase() : n;
};

/** The findings of a product, in a fixed order: folder, repository, use, layout, code, projects. */
export function validateProduct(product: QuestProduct, ctx: ProductCheckContext): ProductFinding[] {
    const out: ProductFinding[] = [];
    if (product.folder) {
        const folder = normalizeProductFolder(product.folder);
        const abs = path.join(ctx.root, folder);
        const state = productFolderState(abs);
        if (state === 'missing') { out.push({ code: 'folderMissing', severity: 'error', message: `The folder ${folder} does not exist.` }); }
        const repos = ctx.questRepositories ?? [];
        if (!repos.some((r) => atOrUnder(folder, normalizeProductFolder(r)))) {
            out.push({
                code: 'outsideQuestRepositories', severity: 'error',
                message: repos.length
                    ? `The folder ${folder} lies in none of the quest's repositories (${repos.join(', ')}).`
                    : `The quest records no repositories, so the folder ${folder} lies in none of them: add its repository to repositories: in quest.yaml.`,
            });
        }
        const repo = ctx.repositories ? repositoryOfFolder(folder, ctx.repositories) : undefined;
        if (repo && !repo.cloned) {
            out.push({ code: 'repositoryNotCloned', severity: 'warning', message: `The repository ${repo.path} that holds ${folder} is not cloned on this machine.` });
        }
        const users = ctx.otherFolders.filter((o) => normalizeProductFolder(o.folder) === folder).map((o) => o.ref);
        if (users.length) { out.push({ code: 'folderInUse', severity: 'error', message: `The folder ${folder} is the folder of ${users.join(', ')} too.` }); }
        if (state === 'oldLayout') {
            out.push({ code: 'oldLayout', severity: 'information', message: `${folder} is in today's layout (documents/ with the specifications): the spec root migration moves it into releases/1.0.0/.` });
        }
        if (ctx.projects) {
            const key = pathKey(abs);
            const code = ctx.projects.filter((p) => { const k = pathKey(p.absolutePath); return k === key || k.startsWith(`${key}/`); }).map((p) => p.id);
            if (code.length) {
                out.push({ code: 'codeInFolder', severity: 'warning', message: `The folder holds code: ${code.join(', ')}. A product folder is meant for the specification; it is allowed.` });
            }
        }
    }
    if (ctx.projects && product.projects?.length) {
        const ids = new Set(ctx.projects.map((p) => p.id));
        for (const id of product.projects) {
            if (!ids.has(id)) { out.push({ code: 'unknownProject', severity: 'warning', message: `The project "${id}" is not in the project listing.` }); }
        }
    }
    return out;
}

/** The entry a removed product leaves in its folder. */
export interface DeletedProductRecord {
    /** The quest it was removed from. */
    quest: string;
    /** When (ISO date-time). */
    removedAt: string;
    product: QuestProduct;
}

/** Write a removed product's entry into its folder (`product-deleted.yaml`). */
export function writeDeletedProductRecord(absFolder: string, record: DeletedProductRecord): string {
    const file = path.join(absFolder, PRODUCT_DELETED_FILE);
    const header = '# A product removed in PRODUCT MANAGEMENT; Restore product… there puts it back into a quest.\n';
    fs.writeFileSync(file, header + stringifyYaml({ quest: record.quest, removed_at: record.removedAt, product: record.product }), 'utf8');
    return file;
}

/** The removed product kept in [absFolder], or why there is none. */
export function readDeletedProductRecord(absFolder: string): { ok: true; record: DeletedProductRecord; file: string } | { ok: false; error: string } {
    const file = path.join(absFolder, PRODUCT_DELETED_FILE);
    let data: unknown;
    try { data = parseYaml(fs.readFileSync(file, 'utf8')); } catch (e) {
        return { ok: false, error: fs.existsSync(file) ? `${file} does not read: ${(e as Error).message}` : `${absFolder} holds no ${PRODUCT_DELETED_FILE}: it is no removed product's folder.` };
    }
    const d = data as { quest?: unknown; removed_at?: unknown; product?: unknown } | null;
    const p = d?.product as Record<string, unknown> | undefined;
    if (!d || !p || typeof p.id !== 'string' || typeof p.name !== 'string') { return { ok: false, error: `${file} holds no product entry.` }; }
    const product: QuestProduct = {
        id: p.id, name: p.name,
        ...(typeof p.description === 'string' ? { description: p.description } : {}),
        ...(typeof p.folder === 'string' ? { folder: p.folder } : {}),
        ...(Array.isArray(p.projects) ? { projects: p.projects.filter((x): x is string => typeof x === 'string') } : {}),
    };
    return { ok: true, file, record: { quest: typeof d.quest === 'string' ? d.quest : '', removedAt: typeof d.removed_at === 'string' ? d.removed_at : '', product } };
}

/** A new product folder: `releases/` and a `README.md` naming the product and the layout, nothing else. */
export function scaffoldProductFolder(absFolder: string, product: { id: string; name: string; quest: string; description?: string }): void {
    fs.mkdirSync(path.join(absFolder, RELEASES_FOLDER), { recursive: true });
    const readme = path.join(absFolder, 'README.md');
    if (fs.existsSync(readme)) { return; }
    fs.writeFileSync(readme, [
        `# ${product.name}`,
        '',
        `The product folder of \`${product.id}@${product.quest}\`${product.description ? `: ${product.description}` : '.'}`,
        '',
        '## Layout',
        '',
        '- `releases/<version>/`: one folder per release, holding that release\'s specification.',
        '- `README.md`: this file.',
        '',
    ].join('\n'), 'utf8');
}

/** The folder a new product is proposed in: beside its first project (that project's parent folder), `<product>_specs`. */
export function proposedProductFolder(root: string, productId: string, firstProjectAbsolutePath: string | undefined): string | undefined {
    if (!firstProjectAbsolutePath) { return undefined; }
    const rel = path.relative(root, path.join(path.dirname(firstProjectAbsolutePath), `${productId}_specs`));
    if (!rel || rel.startsWith('..') || path.isAbsolute(rel)) { return undefined; }
    return rel.split(path.sep).join('/');
}
