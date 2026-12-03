/**
 * The impact walk of the `tom_specs` change mode (Phase 0, step `impact`):
 *
 *   - tomAi_specImpactWalk — every section of every document root of the model for a specification, filled or
 *     not, the roots the project never created included, with its section-id chain, class, values and CodeSpecs
 *     routing; and the project's level (documents, extracts, IR, gates, tests, code, the phases reached)
 *
 * In-process on tom_som_typescript_runtime (`specImpactWalk`, `specImpactLevel`, `specImpactWalkMarkdown`); the
 * command-line counterpart is `tomspecs :spec-impact-walk`. This module finds the documents, reads them through the
 * document store (an editor's buffer when open; the root from the document's `document:` key), lists the spec root
 * for the level, probes the test and code folders, filters and pages the rows and writes the Markdown table.
 *
 * Which documents: `files`, or those of `specRoot` as the document-set tools find them (spec-sync-tools.ts
 * `specSetFolders`): every `*.tomspecs.yaml` directly in its `documents/`, in the older layout directly in its
 * `phase2_solution_blueprint/` and `phase3_detailed_specifications/`, never in the step folders below them.
 */

import * as fs from 'fs';
import * as path from 'path';
import { specImpactLevel, specImpactWalk, specImpactWalkMarkdown } from 'tom_som_typescript_runtime';
import type { SpecDocument, SpecImpactFolder, SpecImpactRootWalk } from 'tom_som_typescript_runtime';
import type { SharedToolDefinition } from './shared-tool-registry';
import { failure, json, liveDeps, resolveInput, toWorkspacePath, type SpecToolDeps } from './spec-tool-common';
import { specSetFolders } from './spec-sync-tools';

export interface SpecImpactWalkInput {
    specRoot?: string;
    files?: string[];
    tests?: string[] | string;
    code?: string[] | string;
    roots?: string[] | string;
    filled?: boolean;
    routing?: string;
    path?: string;
    limit?: number;
    offset?: number;
    out?: string;
}

export const IMPACT_ROUTINGS = ['feedsCode', 'feedsProcess', 'feedsNothing', 'documentRoot', 'unrouted'] as const;
export const IMPACT_WALK_DEFAULT_LIMIT = 200;
export const IMPACT_WALK_MAX_LIMIT = 2000;

const DOCUMENT_FILE = /\.tomspecs\.yaml$/;

/** A refusal before the walk ran. */
class ImpactInputError extends Error {
    constructor(readonly code: string, message: string, readonly extra: Record<string, unknown> = {}) { super(message); }
}

const list = (v: string[] | string | undefined): string[] =>
    (Array.isArray(v) ? v : typeof v === 'string' ? [v] : []).map((s) => s.trim()).filter((s) => s.length > 0);

/** The specification's documents (absolute): directly in the spec root's set folders, in name order. */
export function impactDocumentFiles(root: string): string[] {
    const found: string[] = [];
    for (const folder of specSetFolders(root)) {
        const dir = path.join(root, folder);
        if (!fs.existsSync(dir)) { continue; }
        for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
            if (e.isFile() && DOCUMENT_FILE.test(e.name)) { found.push(path.join(dir, e.name)); }
        }
    }
    return found.sort((a, b) => a.localeCompare(b));
}

/** Every file under `dir`, relative to it with `/` separators (dot folders and node_modules skipped), sorted. */
export function specRootListing(dir: string): string[] {
    const out: string[] = [];
    const walk = (abs: string, rel: string): void => {
        for (const e of fs.readdirSync(abs, { withFileTypes: true })) {
            const childRel = rel ? `${rel}/${e.name}` : e.name;
            if (e.isDirectory()) {
                if (e.name.startsWith('.') || e.name === 'node_modules') { continue; }
                walk(path.join(abs, e.name), childRel);
            } else if (e.isFile()) {
                out.push(childRel);
            }
        }
    };
    walk(dir, '');
    return out.sort();
}

const atOrBelow = (rowPath: string, prefix: string): boolean => rowPath === prefix || rowPath.startsWith(`${prefix}/`);

export async function specImpactWalkImpl(deps: SpecToolDeps, input: SpecImpactWalkInput): Promise<string> {
    try {
        const given = list(input.files);
        if (!input.specRoot && given.length === 0) {
            throw new ImpactInputError('usageError', 'Give `specRoot` (the spec root of the tom_specs process) or `files` (the documents).');
        }
        if (input.routing !== undefined && !(IMPACT_ROUTINGS as readonly string[]).includes(input.routing)) {
            throw new ImpactInputError('usageError', `Unknown routing '${input.routing}'. Routings: ${IMPACT_ROUTINGS.join(', ')}.`);
        }
        const rootAbs = input.specRoot ? resolveInput(deps, input.specRoot) : undefined;
        if (rootAbs && !(fs.existsSync(rootAbs) && fs.statSync(rootAbs).isDirectory())) {
            throw new ImpactInputError('usageError', `No folder ${input.specRoot}.`);
        }
        const files = given.length > 0 ? given.map((f) => resolveInput(deps, f)) : impactDocumentFiles(rootAbs!);
        const outAbs = input.out ? resolveInput(deps, input.out) : undefined;
        if (outAbs && fs.existsSync(outAbs) && deps.store.isDirty(outAbs)) {
            throw new ImpactInputError('dirtyInEditor', `${path.basename(outAbs)} has unsaved changes in an editor. Save or revert it there first.`);
        }

        const model = deps.service.model;
        const documents = new Map<string, SpecDocument>();
        const fileOf: Record<string, string> = {};
        for (const abs of files) {
            if (!fs.existsSync(abs)) { throw new ImpactInputError('usageError', `No file ${toWorkspacePath(deps, abs)}.`); }
            const loaded = deps.store.load(abs);
            const type = loaded.root.type;
            if (fileOf[type]) {
                throw new ImpactInputError('duplicateRoot',
                    `Two documents of the root ${type}: ${fileOf[type]} and ${toWorkspacePath(deps, abs)}. A root is walked over one document.`);
            }
            fileOf[type] = toWorkspacePath(deps, abs);
            documents.set(type, loaded.document);
        }

        const walk = specImpactWalk(model, documents);
        const folders = (v: string[] | string | undefined): SpecImpactFolder[] | null => {
            const dirs = list(v);
            if (dirs.length === 0) { return null; }
            return dirs.map((d) => {
                const abs = resolveInput(deps, d);
                return { path: d, present: fs.existsSync(abs) && fs.statSync(abs).isDirectory() };
            });
        };
        const level = specImpactLevel(model, walk, rootAbs ? specRootListing(rootAbs) : [], folders(input.tests), folders(input.code));

        const wanted = list(input.roots);
        const unknown = wanted.filter((w) => walk.every((r) => r.type !== w && r.sectionId !== w));
        if (unknown.length > 0) {
            throw new ImpactInputError('unknownRoot', `${unknown.join(', ')} names no root of the model.`,
                { roots: walk.map((r) => `${r.sectionId} (${r.type})`) });
        }
        const shown: SpecImpactRootWalk[] = wanted.length === 0
            ? walk
            : walk.filter((r) => wanted.includes(r.type) || wanted.includes(r.sectionId));

        const prefix = input.path?.replace(/\/+$/, '');
        const matched = shown.flatMap((r) => r.rows).filter((row) =>
            (input.filled === undefined || row.filled === input.filled)
            && (input.routing === undefined || row.routing === input.routing)
            && (!prefix || atOrBelow(row.path, prefix)));
        const limit = Math.min(IMPACT_WALK_MAX_LIMIT, Math.max(1, Math.floor(input.limit ?? IMPACT_WALK_DEFAULT_LIMIT)));
        const offset = Math.max(0, Math.floor(input.offset ?? 0));
        const page = matched.slice(offset, offset + limit);

        let written: string | undefined;
        if (outAbs) {
            // The whole table of the selected roots and § Level: the filters and the page narrow the answer only.
            const text = specImpactWalkMarkdown(shown, level);
            if (fs.existsSync(outAbs)) {
                const { revision } = deps.store.readText(outAbs);
                await deps.store.writeText(outAbs, text, { baseRevision: revision });
            } else {
                fs.mkdirSync(path.dirname(outAbs), { recursive: true });
                fs.writeFileSync(outAbs, text);
            }
            written = toWorkspacePath(deps, outAbs);
        }

        return json({
            ok: true,
            documents: fileOf,
            level: level.toJson(),
            roots: shown.map((r) => ({
                type: r.type,
                sectionId: r.sectionId,
                present: r.present,
                rows: r.rows.length,
                filled: r.rows.filter((row) => row.filled).length,
            })),
            rows: page.map((row) => row.toJson()),
            total: matched.length,
            nextOffset: offset + page.length < matched.length ? offset + page.length : null,
            ...(written ? { out: written } : {}),
        });
    } catch (e) {
        if (e instanceof ImpactInputError) { return json({ ok: false, code: e.code, error: e.message, ...e.extra }); }
        return failure(e);
    }
}

export const SPEC_IMPACT_WALK_TOOL: SharedToolDefinition<SpecImpactWalkInput> = {
    name: 'tomAi_specImpactWalk',
    displayName: 'TomSpecs: Impact Walk',
    description:
        'The impact walk of a change (tom_specs change mode, Phase 0 › impact): every section of every document root of '
        + 'the model, filled or not, the roots the project never created included (`present: false`), each row with its '
        + 'path, section-id chain, kind (root, complex, section, list, item, template — an empty list\'s `<list>/*`), '
        + 'class, values, items and CodeSpecs routing; and the project\'s level (documents, extracts, gate record, IR, '
        + 'gates, tests, code, the phases reached). The documents: `files`, or those of `specRoot` (`*.tomspecs.yaml` '
        + 'directly in its `documents/`; in the older layout in `phase2_solution_blueprint/` and '
        + '`phase3_detailed_specifications/`); two of one root are refused (`duplicateRoot`). `roots` keeps those roots\' '
        + 'rows (the walk and the level still cover all; an unknown one `unknownRoot`); `filled`, `routing` and `path` '
        + 'narrow the rows; `limit` (200) / `offset` page them. `out` writes the whole Markdown table of the selected '
        + 'roots and § Level to a workspace file (refused when it is dirty in an editor). Answers `{ok, documents: '
        + '{rootType: file}, level, roots: [{type, sectionId, present, rows, filled}], rows, total, nextOffset, out?}`. '
        + 'Command line: `tomspecs :spec-impact-walk`.',
    tags: ['tomspecs', 'tom-ai-chat'],
    readOnly: true,
    inputSchema: {
        type: 'object',
        properties: {
            specRoot: { type: 'string', description: 'The spec root of the tom_specs process (e.g. `tom_uam/tom_specs`): its documents are walked and its files give the level. Required unless `files`.' },
            files: { type: 'array', items: { type: 'string' }, description: 'The documents to walk instead of the spec root\'s (`*.tomspecs.yaml` or SOM Markdown), one per root.' },
            tests: { type: 'array', items: { type: 'string' }, description: 'Folders of the project\'s tests, each reported present or absent (Phase 5). Omitted: not given.' },
            code: { type: 'array', items: { type: 'string' }, description: 'Folders of the project\'s code, each reported present or absent (Phase 6). Omitted: not given.' },
            roots: { type: 'array', items: { type: 'string' }, description: 'Only these roots\' rows (types or section ids, e.g. `SBP`), in the answer and in `out`.' },
            filled: { type: 'boolean', description: 'true: only rows holding values; false: only empty ones.' },
            routing: { type: 'string', enum: [...IMPACT_ROUTINGS], description: 'Only rows with this CodeSpecs routing.' },
            path: { type: 'string', description: 'Only rows at or below this document path.' },
            limit: { type: 'number', description: `Rows per page. Default ${IMPACT_WALK_DEFAULT_LIMIT}, max ${IMPACT_WALK_MAX_LIMIT}.` },
            offset: { type: 'number', description: 'The first row of the page; the previous answer\'s `nextOffset`. Default 0.' },
            out: { type: 'string', description: 'A workspace file the whole Markdown table of the selected roots and § Level is written to, e.g. a round folder\'s `walk/impact_walk.md`.' },
        },
    },
    execute: async (input) => specImpactWalkImpl(liveDeps(), input),
};
