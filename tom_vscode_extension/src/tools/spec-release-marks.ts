/**
 * Release change marks in the specification write tools (release_cycles 05a_rcy3): a document of a release in work
 * is written as release change marks, never plain.
 *
 * - **Where:** a document directly in a release folder's `documents/` (`<product folder>/releases/<version>/documents/`)
 *   whose release document (`*.prm.tomspecs.yaml` beside `documents/`) the runtime's `specChangeMode` says is marked:
 *   in work, not the initial development, with a change set. A released or withdrawn release refuses every write
 *   (`releasedFolder`, the runtime's code); anything else (no release folder, planned, the initial development, no
 *   change set) writes plain, as before.
 * - **The change items** come from the call's `changeItems` (a list or a comma-separated string), else the run's chat
 *   variable `active-change-items` (set by the release run's steps). Neither in a release in work: `noActiveChangeItem`.
 * - **Mark mode is the default** there; `marked: false` is refused (`changeMarksRequired`), so no change escapes the
 *   round report. `marked: true` stays a reviewer's proposal: a review mark without a change-item token.
 *
 * The edit tools (spec-edit-core.ts `runEdit`) write through the runtime's `SpecChangeWriter`
 * ({@link releaseChangeWriter}); the document-set and import tools pass the bundled tomspecs `--prm` and
 * `--change-items` ({@link releaseCommandArgs}).
 */

import * as fs from 'fs';
import * as path from 'path';
import {
    SpecChangeContext, SpecChangeMode, SpecChangeWriter, SpecDocument, specChangeMode, specReleaseOfPrm,
} from 'tom_som_typescript_runtime';
import type { SpecRelease } from 'tom_som_typescript_runtime';

import { memberAuthorFor, type SpecToolDeps } from './spec-tool-common';

/** The chat variable the release run's steps set: the change items the run works on, comma-separated. */
export const ACTIVE_CHANGE_ITEMS_VARIABLE = 'active-change-items';

/** A refusal of a write in a release, before anything is written. */
export class ReleaseWriteRefusal extends Error {
    constructor(readonly code: string, message: string, readonly details: Record<string, unknown> = {}) {
        super(message);
        this.name = 'ReleaseWriteRefusal';
    }
}

/** The release a document belongs to: its folder, its release document and what that records. */
export interface DocumentRelease {
    /** The release folder `<product folder>/releases/<version>` (absolute). */
    folder: string;
    version: string;
    /** Its release document (absolute). */
    prm: string;
    release: SpecRelease;
}

/** The release folder of a document directly in a release's `documents/`, else undefined. */
export function releaseFolderOf(fileAbs: string): string | undefined {
    const documents = path.dirname(fileAbs);
    if (path.basename(documents) !== 'documents') { return undefined; }
    const folder = path.dirname(documents);
    return path.basename(path.dirname(folder)) === 'releases' ? folder : undefined;
}

/** The one release document of a release folder (`*.prm.tomspecs.yaml`), else undefined. */
function prmOf(folder: string): string | undefined {
    let names: string[] = [];
    try { names = fs.readdirSync(folder).filter((n) => n.endsWith('.prm.tomspecs.yaml')); } catch { return undefined; }
    return names.length === 1 ? path.join(folder, names[0]) : undefined;
}

/** The release the document `fileAbs` belongs to, read from its `PRM` through the store; null outside a release. */
export function releaseOfDocument(deps: Pick<SpecToolDeps, 'store' | 'service'>, fileAbs: string): DocumentRelease | null {
    const folder = releaseFolderOf(fileAbs);
    if (!folder) { return null; }
    const prm = prmOf(folder);
    if (!prm) { return null; }
    let release: SpecRelease | null = null;
    try {
        release = specReleaseOfPrm(deps.service.model, SpecDocument.fromYaml(deps.store.readText(prm).text, deps.service.metaTree('PRM')));
    } catch (e) {
        throw new ReleaseWriteRefusal('prmInvalid', `${path.basename(prm)} does not read as a release document: ${(e as Error).message}`);
    }
    return release ? { folder, version: path.basename(folder), prm, release } : null;
}

/** Whether the document `fileAbs` belongs to a release in work (its writes are marked); false outside one or when unreadable. */
export function isReleaseInWork(deps: Pick<SpecToolDeps, 'store' | 'service'>, fileAbs: string): boolean {
    try {
        const release = releaseOfDocument(deps, fileAbs);
        return !!release && specChangeMode(release.release) === SpecChangeMode.MARKED;
    } catch { return false; }
}

/** The change items of a call: its `changeItems` (a list or comma-separated), else the run's `active-change-items`. */
export function changeItemsFor(deps: Pick<SpecToolDeps, 'activeChangeItems'>, given: string[] | string | null | undefined): string[] {
    const split = (v: string): string[] => v.split(',').map((s) => s.trim()).filter(Boolean);
    if (Array.isArray(given)) { return given.flatMap((g) => split(String(g))); }
    if (typeof given === 'string' && given.trim()) { return split(given); }
    return split(deps.activeChangeItems?.() ?? '');
}

/** What a write in a release in work needs; null when the document's writes are plain. */
export interface ReleaseMarking {
    release: DocumentRelease;
    changeItems: string[];
}

/** The input fields a write tool takes for the release marks. */
export interface ReleaseMarkInput {
    changeItems?: string[] | string;
    /** `false` asks for a plain write: refused in a release in work. */
    marked?: boolean;
    /**
     * Whether the write changes specification text through the editor (default true). False for a write that only
     * annotates (a comment, a question, an answer) or only proposes (`marked: true`, a reviewer's review mark): it
     * needs no change item, and the editor writes nothing.
     */
    textWrite?: boolean;
}

/**
 * Whether a write of `fileAbs` is marked, and with which change items: null for a plain write. Refused: a released or
 * withdrawn release (`releasedFolder`), `marked: false` in a release in work (`changeMarksRequired`), no change items
 * there (`noActiveChangeItem`).
 */
export function releaseMarking(deps: SpecToolDeps, fileAbs: string, input: ReleaseMarkInput): ReleaseMarking | null {
    const release = releaseOfDocument(deps, fileAbs);
    if (!release) { return null; }
    const mode = (() => {
        try { return specChangeMode(release.release); } catch (e) {
            throw new ReleaseWriteRefusal((e as { code?: string }).code ?? 'releasedFolder',
                `The release ${release.version} is ${release.release.release.status}: its folder is the record and is not written.`);
        }
    })();
    if (mode !== SpecChangeMode.MARKED) { return null; }
    if (input.marked === false) {
        throw new ReleaseWriteRefusal('changeMarksRequired',
            `${path.basename(fileAbs)} belongs to the release ${release.version} in work: every change is written as a release change mark, so \`marked: false\` is refused (no change may escape the round report).`);
    }
    if (input.textWrite === false) { return null; }
    const changeItems = changeItemsFor(deps, input.changeItems);
    if (changeItems.length === 0) {
        throw new ReleaseWriteRefusal('noActiveChangeItem',
            `${path.basename(fileAbs)} belongs to the release ${release.version} in work, and the write names no change item: give \`changeItems\` (e.g. ["CHI-ITEM-3"]), or set the run's chat variable \`${ACTIVE_CHANGE_ITEMS_VARIABLE}\` (comma-separated, tomAi_writeChatVariable).`,
            { release: release.version });
    }
    return { release, changeItems };
}

/**
 * The runtime's write path for `document` (the file `fileAbs`) in a release in work, attributing its marks to the
 * change items and the author (`author`, else the user's review member id); null for a plain write.
 */
export function releaseChangeWriter(deps: SpecToolDeps, fileAbs: string, document: SpecDocument, input: ReleaseMarkInput & { author?: string; at?: string }): { writer: SpecChangeWriter; marking: ReleaseMarking } | null {
    const marking = releaseMarking(deps, fileAbs, input);
    if (!marking) { return null; }
    const context = new SpecChangeContext(marking.changeItems, { author: memberAuthorFor(deps, input.author), at: input.at ?? null });
    return { writer: new SpecChangeWriter(document, context, { model: deps.service.model }), marking };
}

/** The bundled tomspecs arguments of a write in a release in work (`--prm`, `--change-items`); [] for a plain write. */
export function releaseCommandArgs(marking: ReleaseMarking | null): string[] {
    return marking ? ['--prm', marking.release.prm, '--change-items', marking.changeItems.join(',')] : [];
}

/** The answer's part on the marks: which release and change items a write was marked with. */
export function releaseMarksAnswer(marking: ReleaseMarking | null): Record<string, unknown> {
    return marking ? { changeMarks: { release: marking.release.version, changeItems: marking.changeItems } } : {};
}

/** The argument every write tool takes for the release marks. */
export const CHANGE_ITEMS_PARAM = {
    type: ['array', 'string'],
    items: { type: 'string' },
    description: `In a release in work (a document of \`releases/<version>/documents/\`): the change items the write serves, \`CHI-ITEM-<n>\` (a list or comma-separated). Default: the run's chat variable \`${ACTIVE_CHANGE_ITEMS_VARIABLE}\`; neither is refused (\`noActiveChangeItem\`). Ignored outside a release in work.`,
};

/** The sentence every write tool's description carries. */
export const RELEASE_MARKS_NOTE =
    ' In a release in work: release change marks naming `changeItems` (default: chat variable `active-change-items`); `marked: false` refused (llm_tools.md § 4.23d).';

/**
 * For a file written as text (the MD Browser's edits of a release's document): null when its writes are plain, else
 * the factory of the release's writer over a scratch document holding the edited text. The change items are asked
 * for only when a write needs them (`noActiveChangeItem` then, from the run's `active-change-items`); a released or
 * withdrawn release refuses at once (`releasedFolder`).
 */
export function releaseTextWriterFor(deps: SpecToolDeps, fileAbs: string): ((document: SpecDocument) => SpecChangeWriter) | null {
    // A released or withdrawn release refuses here (`releasedFolder`); a write needing no change item asks for none.
    releaseMarking(deps, fileAbs, { textWrite: false });
    if (!isReleaseInWork(deps, fileAbs)) { return null; }
    return (document) => {
        const marking = releaseMarking(deps, fileAbs, {})!;
        const context = new SpecChangeContext(marking.changeItems, { author: memberAuthorFor(deps, undefined) });
        return new SpecChangeWriter(document, context, { model: deps.service.model });
    };
}
