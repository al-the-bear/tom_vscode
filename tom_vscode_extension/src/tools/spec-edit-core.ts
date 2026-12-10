/**
 * The edit cycle every TomSpecs (SOM) write tool shares — spec-edit-tools.ts
 * (structure and values) and spec-annotation-tools.ts (review annotations):
 * load, refuse a read-only document or a stale revision, run the operation on
 * the document in memory, compare validation before and after, save through
 * the store (or return the diff on a dry run). A refused operation writes
 * nothing. Also the parameter text and the tool shape the write tools share.
 */

import {
    SpecChangeRefusal,
    SpecCreationError,
    SpecEditor,
    SpecNodeKind,
    SpecReviewAnnotationError,
    SpecSectionIdCollision,
    validateDocument,
} from 'tom_som_typescript_runtime';
import type { SomValue, SpecResolution, SpecValidationError } from 'tom_som_typescript_runtime';

import { SharedToolDefinition } from './shared-tool-registry';
import { BATCH_HINT, FILE_PARAM, SpecToolDeps, UNRESOLVED_NOTE, failure, json, liveDeps, loadDocument } from './spec-tool-common';
import { SomSpecInspector } from '../services/som-spec-inspector';
import type { LoadedSomDocument } from '../services/som-document-store';
import { ReleaseWriteRefusal, isReleaseInWork, releaseChangeWriter, releaseMarksAnswer, type ReleaseMarking } from './spec-release-marks';
import type { SpecChangeWriter } from 'tom_som_typescript_runtime';

/** What every edit takes besides its own arguments. */
export interface SpecEditOptions {
    file: string;
    /** Refuse unless the file is still at this revision (the one the agent read). */
    expectedRevision?: string;
    /** Compute the result and the diff; write nothing. */
    dryRun?: boolean;
    /** Restamp an older-stamped document with the model's version; by default it keeps its own (SOM §4.2, vscimpb206). */
    upgradeModelVersion?: boolean;
    /** In a release in work: the change items the write serves (default the run's `active-change-items`, spec-release-marks.ts). */
    changeItems?: string[] | string;
}

// ---------------------------------------------------------------------------
// The edit cycle
// ---------------------------------------------------------------------------

/** A refused edit: the runtime's code and reason, plus what helps the agent correct it. */
export class SpecEditRefusal extends Error {
    constructor(readonly code: string, message: string, readonly details: Record<string, unknown> = {}) {
        super(message);
        this.name = 'SpecEditRefusal';
    }
}

/** What an edit writes, for a release in work (spec-release-marks.ts): see {@link runEdit}. */
export interface EditWrites {
    textWrite?: boolean;
    marked?: boolean;
}

/** An operation's arguments without the per-call file options (a batch entry has no `file`). */
export type OpInput<T> = Omit<T, keyof SpecEditOptions>;

/** What an operation did: the path(s) it touched (for `underPath`) and its part of the answer. */
export interface OpOutcome {
    touched: string | string[];
    result?: Record<string, unknown>;
}

export interface EditContext {
    loaded: LoadedSomDocument;
    /** The editor: in a release in work it writes release change marks ({@link changes}). */
    editor: SpecEditor;
    inspector: SomSpecInspector;
    /** The release's write path in a release in work (spec-release-marks.ts); null writes plain. */
    changes: SpecChangeWriter | null;
    /** A plain editor over the same document: for the values of a node the write just added (written plain). */
    plainEditor: SpecEditor;
    /** Whether the document belongs to a release in work (its release change marks must stay), with a writer or not. */
    inReleaseInWork: boolean;
}

const errorKey = (e: SpecValidationError): string => `${e.code}\u0000${e.path}\u0000${e.message}`;
const errorView = (e: SpecValidationError): { path: string; code: string; message: string } => ({ path: e.path, code: e.code, message: e.message });

function under(errorPath: string, touched: string): boolean {
    return errorPath === touched || errorPath.startsWith(`${touched}/`);
}

/**
 * Load, check the document may be edited, run `mutate`, then save. `mutate`
 * returns the tool-specific part of the answer and the path the edit touched.
 * Anything it throws is a refusal, and nothing is written.
 */
export async function runEdit(
    deps: SpecToolDeps,
    options: SpecEditOptions,
    mutate: (ctx: EditContext) => OpOutcome,
    /**
     * What the edit writes, for a release in work (spec-release-marks.ts): `textWrite` (default: unless `marked: true`,
     * a reviewer's proposal) changes specification text and needs change items; `marked` (default `options.marked`)
     * false asks for a plain write and is refused there.
     */
    writes: EditWrites | ((loaded: LoadedSomDocument) => EditWrites) = {},
): Promise<string> {
    try {
        const loaded = loadDocument(deps, options.file);
        if (loaded.readOnlyReason) {
            return json({ ok: false, code: 'readOnly', error: loaded.readOnlyReason });
        }
        if (options.expectedRevision !== undefined && options.expectedRevision !== loaded.revision) {
            return json({
                ok: false,
                code: 'revisionConflict',
                error: `The file is at revision ${loaded.revision}, not the expected ${options.expectedRevision}. Read it again and redo the edit.`,
                revision: loaded.revision,
            });
        }
        const model = deps.service.model;
        // A document of a release in work is written as release change marks (SOM §11.9.3), never plain.
        const markOptions = options as SpecEditOptions & { marked?: boolean; author?: string; at?: string };
        const what = typeof writes === 'function' ? writes(loaded) : writes;
        const release = releaseChangeWriter(deps, loaded.filePath, loaded.document, {
            changeItems: options.changeItems,
            marked: what.marked ?? markOptions.marked,
            textWrite: what.textWrite ?? markOptions.marked !== true,
            author: markOptions.author, at: markOptions.at,
        });
        const marking: ReleaseMarking | null = release?.marking ?? null;
        const before = validateDocument(model, loaded.document);
        const ctx: EditContext = {
            loaded,
            editor: SpecEditor.forModel(loaded.document, model, { changes: release?.writer ?? null }),
            inspector: new SomSpecInspector(deps.service, loaded.document),
            changes: release?.writer ?? null,
            plainEditor: SpecEditor.forModel(loaded.document, model),
            inReleaseInWork: !!release || isReleaseInWork(deps, loaded.filePath),
        };
        const outcome = mutate(ctx);
        const touched = Array.isArray(outcome.touched) ? outcome.touched : [outcome.touched];
        const result = outcome.result;
        const after = validateDocument(model, loaded.document);
        const beforeKeys = new Set(before.map(errorKey));
        const afterKeys = new Set(after.map(errorKey));
        const saved = await deps.store.save(loaded, { expectedRevision: options.expectedRevision, dryRun: options.dryRun, upgradeModelVersion: options.upgradeModelVersion === true });
        return json({
            ok: true,
            written: saved.written,
            revision: saved.revision,
            ...(result ?? {}),
            ...releaseMarksAnswer(marking),
            validation: {
                introduced: after.filter((e) => !beforeKeys.has(errorKey(e))).map(errorView),
                resolved: before.filter((e) => !afterKeys.has(errorKey(e))).map(errorView),
                underPath: after.filter((e) => touched.some((t) => under(e.path, t))).map(errorView),
                total: after.length,
            },
            ...(saved.staleReviewPaths.length > 0 ? { staleReviewPaths: saved.staleReviewPaths } : {}),
            ...(options.dryRun ? { diff: saved.diff } : {}),
        });
    } catch (e) {
        return editFailure(e);
    }
}

export function editFailure(e: unknown): string {
    if (e instanceof BatchEditFailure) {
        const inner = JSON.parse(editFailure(e.cause)) as Record<string, unknown>;
        return json({ ...inner, failedOp: { index: e.index, op: e.op }, completed: e.completed });
    }
    if (e instanceof SpecEditRefusal || e instanceof ReleaseWriteRefusal) {
        return json({ ok: false, code: e.code, error: e.message, ...e.details });
    }
    if (e instanceof SpecChangeRefusal) {
        return json({ ok: false, code: e.code, error: e.message, ...(e.path ? { path: e.path } : {}), ...(e.field ? { field: e.field } : {}) });
    }
    if (e instanceof SpecCreationError) {
        return json({ ok: false, code: e.code, error: e.message });
    }
    if (e instanceof SpecSectionIdCollision) {
        return json({ ok: false, code: 'sectionIdCollision', error: e.message });
    }
    if (e instanceof SpecReviewAnnotationError) {
        // An annotation, value or paragraph that is not there, or a stale mark revision.
        return json({ ok: false, code: 'annotationRefused', error: e.message });
    }
    if (e instanceof RangeError) {
        return json({ ok: false, code: 'outOfRange', error: e.message });
    }
    const handled = failure(e);
    const parsed = JSON.parse(handled) as { code?: string };
    // Anything else the runtime threw is its refusal of the edit, stated in its own words.
    return parsed.code ? handled : json({ ok: false, code: 'refused', error: (e as Error).message });
}

export function requireKind(res: SpecResolution, path: string, kinds: readonly string[], what: string): void {
    if (!kinds.includes(res.kind)) {
        throw new SpecEditRefusal('wrongKind', `'${path}' is a ${res.kind} node, not ${what}.`, { kind: res.kind });
    }
}

/**
 * Set a value leaf through the runtime's SpecEditor. A value the leaf's
 * declared type cannot read — "lots" or 2.5 into an int leaf, a name outside
 * an enum leaf's domain — is refused as `wrongValue` in the runtime's words,
 * with the leaf's name and type (and enum domain): the answer
 * tomAi_specSetFormField gives for the same mistake. The runtime formats the
 * value before it stores it, so a refused value leaves the leaf as it was.
 * The caller has checked that `path` is a value leaf.
 */
export function setLeafValue(editor: SpecEditor, path: string, value: SomValue): void {
    const res = editor.resolve(path);
    try {
        editor.setValue(path, value);
    } catch (e) {
        const f = res.field;
        const type = f ? (f.enumType ?? f.type ?? f.elementType ?? null) : null;
        const enumValues = f && f.enumValues.length > 0 ? { enumValues: [...f.enumValues] } : {};
        throw new SpecEditRefusal('wrongValue', (e as Error).message, f ? { field: { name: f.name, type, ...enumValues } } : {});
    }
}

export const VALUE_LEAVES: readonly string[] = [SpecNodeKind.CONTENT, SpecNodeKind.SCALAR, SpecNodeKind.ENUM_VALUE, SpecNodeKind.LIST_ITEM_SCALAR];
export const LIST_ITEMS: readonly string[] = [SpecNodeKind.LIST_ITEM_COMPLEX, SpecNodeKind.LIST_ITEM_SCALAR];

/** A batch entry that failed: which one, why, and what the entries before it did (none of it written). */
export class BatchEditFailure extends Error {
    constructor(readonly index: number, readonly op: string, readonly cause: unknown, readonly completed: Record<string, unknown>[]) {
        super(cause instanceof Error ? cause.message : String(cause));
        this.name = 'BatchEditFailure';
    }
}

// ---------------------------------------------------------------------------
// What the write tools share
// ---------------------------------------------------------------------------

export const VALUE_SCHEMA = { type: ['string', 'number', 'boolean', 'null'] };
export const EDIT_PARAMS = {
    file: FILE_PARAM,
    expectedRevision: { type: 'string', description: 'The `revision` from the last read; the edit is refused when the file has changed since.' },
    dryRun: { type: 'boolean', description: 'Return the result and a unified `diff` without writing. Default false.' },
    upgradeModelVersion: { type: 'boolean', description: 'Restamp an older-stamped document with the model\'s version. Default false: it keeps its own stamp (SOM §4.2), as a project adopts a newer model at a gate.' },
};
export const RESULT_NOTE =
    ' Answers `{ok, written, revision, validation: {introduced, resolved, underPath, total}}` (`diff` on a dry run); a refused edit writes nothing (`{ok:false, code, error}`), and the document must be editable (`readOnlyReason` in tomAi_specOutline); an older model stamp is kept (`upgradeModelVersion: true` restamps). ' + UNRESOLVED_NOTE + BATCH_HINT;

/**
 * One edit tool. The `{ name, displayName }` literal keeps `name: 'tomAi_…'`
 * greppable: the tool-coverage audit finds tools by that text.
 */
export function editTool<T>(id: { name: string; displayName: string }, description: string, properties: Record<string, unknown>, required: string[], impl: (deps: SpecToolDeps, input: T) => Promise<string>): SharedToolDefinition<T> {
    return {
        name: id.name,
        displayName: id.displayName,
        description,
        tags: ['tomspecs', 'som', 'docspecs', 'edit', 'tom-ai-chat'],
        readOnly: false,
        requiresApproval: true,
        inputSchema: { type: 'object', properties, required },
        execute: async (input) => impl(liveDeps(), input),
    };
}

