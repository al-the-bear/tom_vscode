/* eslint-disable @typescript-eslint/no-require-imports -- the live ports load the window's modules on use */
/* eslint-disable @typescript-eslint/naming-convention -- the required modules keep their exported names (WsPaths, ProcessRepository) */
/**
 * The live ports of the candidates write path (services/releaseCandidates.ts), here beside the release tools whose
 * helpers they use: the todo files of `_ai/quests/` read
 * through the resolver (read again for every operation), written through the todo manager (managers/questTodoManager.ts,
 * which re-reads a file before each write and raises the todo's `on_event` items), the flow facets of
 * `_ai/processes/`, the products of the quest records, and a planned release's `PRM` written with
 * `tomspecs :spec-release-create` into a scratch folder beside the release folders, of which only the `PRM` is kept
 * (TD-64: a planned release has its `PRM` in `<product folder>/releases/<version>/` from the start).
 */

import * as fs from 'fs';
import * as path from 'path';

import type { CandidatePorts, PlannedReleasePorts } from '../services/releaseCandidates';
import type { FlowFacet } from '../utils/processFlowFacet';
import type { TodoJson } from '../managers/questTodoManager';

const RELEASE_VERSION = /^(\d+)\.(\d+)\.(\d+)$/;

/** The product's folder (absolute) and releases folder, when the product has a specification. */
export function productFolders(quest: string, product: string): { specRoot: string; releasesDir: string } | undefined {
    const { WsPaths } = require('../utils/workspacePaths') as typeof import('../utils/workspacePaths');
    const { readQuestProducts } = require('../utils/questProducts') as typeof import('../utils/questProducts');
    const { normalizeProductFolder, RELEASES_FOLDER } = require('../utils/productFolder') as typeof import('../utils/productFolder');
    const root = (require('../utils/workspaceLayout') as typeof import('../utils/workspaceLayout')).getLayout()?.root;
    const folder = readQuestProducts(WsPaths.ai('quests') ?? '', quest).find((p) => p.id === product)?.folder;
    if (!folder || !root) { return undefined; }
    const specRoot = path.join(root, normalizeProductFolder(folder));
    return { specRoot, releasesDir: path.join(specRoot, RELEASES_FOLDER) };
}

/** The newest released version of `line` (`<major>.x`) among the product's release folders. */
function newestReleased(product: string, releasesDir: string, line: string): string | undefined {
    const spec = require('./spec-release-tools') as typeof import('./spec-release-tools');
    const { compareVersions } = require('../utils/productFolder') as typeof import('../utils/productFolder');
    const major = /^(\d+)\.x$/.exec(line)?.[1];
    const deps = spec.liveReleaseDeps();
    let versions: string[] = [];
    try { versions = fs.readdirSync(releasesDir).filter((v) => RELEASE_VERSION.test(v)); } catch { return undefined; }
    for (const v of versions.sort(compareVersions).reverse()) {
        if (major !== undefined && v.split('.')[0] !== major) { continue; }
        const prm = spec.releasePrmOf(path.join(releasesDir, v), product);
        if (!prm) { continue; }
        try { if (spec.readReleaseFacts(deps, prm).status === 'released') { return v; } } catch { /* an unreadable PRM is no base */ }
    }
    return undefined;
}

/** The planned releases' `PRM`s (see the module comment). */
export function livePlannedReleasePorts(): PlannedReleasePorts {
    return {
        releaseExists: ({ quest, product, version }) => {
            const f = productFolders(quest, product);
            if (f && fs.existsSync(path.join(f.releasesDir, version))) { return true; }
            const { liveTodoResolver } = require('../services/todoResolverLive') as typeof import('../services/todoResolverLive');
            const r = liveTodoResolver();
            return r.liveEntries(quest).some((t) => t.entry.group_kind === 'release' && t.entry.release === `${product}@${version}`);
        },
        createPrm: async ({ quest, product, version, kind, line, base }) => {
            const f = productFolders(quest, product);
            if (!f) { return { ok: true }; } // A product without a specification: the change-set group alone.
            const lineOf = line?.trim() || `${version.split('.')[0]}.x`;
            const baseVersion = base?.trim() || newestReleased(product, f.releasesDir, lineOf);
            if (!baseVersion) { return { ok: false, code: 'noBase', error: `${product} has no released release on the line ${lineOf} to plan ${version} from: give \`base\`.` }; }
            const baseFolder = path.join(f.releasesDir, baseVersion);
            if (!fs.existsSync(baseFolder)) { return { ok: false, code: 'unknownRelease', error: `${product}@${baseVersion} has no release folder.` }; }
            const target = path.join(f.releasesDir, version);
            const scratch = path.join(f.releasesDir, `.planned-${version}`);
            fs.rmSync(scratch, { recursive: true, force: true });
            const { runSpecRelease, readSpecJsonRun } = require('../services/spec-checks') as typeof import('../services/spec-checks');
            // No `--releases`: a planned release is planned while another of its line is in work; the version is
            // checked against the release folders by `releaseExists` before this runs.
            const args = ['--to', scratch, '--from', baseFolder, '--product', product, '--version', version, '--kind', kind, '--line', lineOf, '--json'];
            try {
                const run = readSpecJsonRun('release-create', await runSpecRelease('release-create', args, { cwd: f.specRoot }));
                if (run.outcome !== 'clean' && run.outcome !== 'findings') {
                    const refused = run.refused as { code?: string; message?: string } | undefined;
                    return { ok: false, code: refused?.code ?? run.outcome, error: refused?.message ?? (run.stderr.join('\n') || `tomspecs :spec-release-create ended ${run.outcome}`) };
                }
                const spec = require('./spec-release-tools') as typeof import('./spec-release-tools');
                const prm = spec.releasePrmOf(scratch, product);
                if (!prm) { return { ok: false, code: 'prmMissing', error: 'tomspecs :spec-release-create wrote no PRM.' }; }
                fs.mkdirSync(target, { recursive: true });
                const file = path.join(target, path.basename(prm));
                fs.copyFileSync(prm, file);
                // Its rendition goes with it.
                const rendition = prm.replace(/\.yaml$/, '.md');
                if (fs.existsSync(rendition)) { fs.copyFileSync(rendition, file.replace(/\.yaml$/, '.md')); }
                return { ok: true, file };
            } finally {
                fs.rmSync(scratch, { recursive: true, force: true });
            }
        },
        removePrm: ({ quest, product, version }) => {
            const f = productFolders(quest, product);
            if (!f) { return; }
            const folder = path.join(f.releasesDir, version);
            const spec = require('./spec-release-tools') as typeof import('./spec-release-tools');
            const prm = spec.releasePrmOf(folder, product);
            if (!prm) { return; }
            // Only a planned release's folder that holds nothing but its PRM is removed: a started release keeps its folder.
            const others = fs.readdirSync(folder).filter((n) => path.join(folder, n) !== prm && path.join(folder, n) !== prm.replace(/\.yaml$/, '.md'));
            if (others.length) { return; }
            fs.rmSync(folder, { recursive: true, force: true });
        },
    };
}

/** The live ports (see the module comment). */
export function liveCandidatePorts(): CandidatePorts {
    const { WsPaths } = require('../utils/workspacePaths') as typeof import('../utils/workspacePaths');
    const { liveTodoResolver, liveTodoSource } = require('../services/todoResolverLive') as typeof import('../services/todoResolverLive');
    const todos = () => require('../managers/questTodoManager') as typeof import('../managers/questTodoManager');
    const questsRoot = WsPaths.ai('quests') ?? '';
    const processesDir = WsPaths.ai('processes');
    const { ProcessRepository } = require('../utils/processRepository') as typeof import('../utils/processRepository');
    const facets = new Map<string, FlowFacet>(
        (processesDir ? new ProcessRepository(processesDir, questsRoot).list() : []).filter((e) => e.facet).map((e) => [e.id, e.facet!]),
    );
    return {
        resolver: () => liveTodoResolver(),
        quests: () => liveTodoSource().quests(),
        productsOf: (quest) => (require('../utils/questProducts') as typeof import('../utils/questProducts')).readQuestProducts(questsRoot, quest).map((p) => p.id),
        dateCode: () => (require('../utils/idPrefix') as typeof import('../utils/idPrefix')).buildIdPrefix(new Date()),
        idRefusal: (id) => todos().todoIdRefusal(id),
        create: (quest, fileName, todo) => {
            // A reference entry is written as it is; a new todo is filed (filed_by from the call's context).
            if (typeof todo.ref === 'string') { todos().createTodoFromJson(quest, todo as TodoJson, fileName); } else { todos().fileTodoFromJson(quest, todo as TodoJson, fileName); }
        },
        update: (quest, id, fields) => { todos().updateTodoFromJson(quest, id, fields); },
        remove: (quest, id) => {
            const t = todos().findTodoById(quest, id);
            if (!t?.sourceFile) { throw new Error(`${quest}/${id} was not found`); }
            const result = todos().deleteTodos(path.join(questsRoot, quest, t.sourceFile), [id]);
            if (result.error || !result.moved.includes(id)) { throw new Error(result.error ?? result.skipped.find((x) => x.id === id)?.reason ?? `${quest}/${id} was not deleted`); }
        },
        facetOf: (flow) => facets.get(flow),
        now: () => (require('../utils/todoDue') as typeof import('../utils/todoDue')).localMomentSeconds(new Date()),
        planned: livePlannedReleasePorts(),
    };
}
