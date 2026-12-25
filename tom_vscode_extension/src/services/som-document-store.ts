/**
 * File-backed TomSpecs (SOM) documents: load a file into a SpecDocument, let a
 * tool edit it, save it back in the file's own format.
 *
 * The TomSpecs editor's tools act on a live in-memory document behind a
 * controller. The extension's documents are files, so every spec tool goes
 * through this one store and none parses or writes a document on its own.
 * Tools are stateless per call: load, edit, save, with the file as the truth.
 *
 * Formats:
 *   - `*.tomspecs.yaml`: the runtime's YAML codec. The `review:` pass is
 *     carried through unchanged: decode() returns null for a file without
 *     one and a map, possibly empty, for a file with one (SOM §12.1), and
 *     encode() writes back exactly that, so an explicit `review: {}` stays.
 *   - `*.md` rendered from a SOM document (headings carry `<!--[ID]-->`):
 *     SpecDocument.fromMarkdown in, toMarkdown out. The model-version stamp is
 *     the version in the `<!-- docspec: <schema>/<major.minor> -->` header.
 *
 * Guards (an edit is refused, with the reason, rather than writing a wrong file):
 *   - model version (SOM §4.2): a newer same-major or a cross-major stamp loads
 *     read-only; an older same-major stamp is kept when saved — a project
 *     adopts a newer model at a gate, so a routine edit never moves its
 *     version (vscimpb206) — and restamped to the model's only on request
 *     (`upgradeModelVersion`); every write's stamp is the runtime's
 *     `somWriteStamp`, a never-stamped document getting the model's;
 *   - Markdown fidelity: the import must reproduce the file when rendered
 *     again, must encode as a document (every value placed), and must not put
 *     values where the model has no value leaf. An import defect can re-render
 *     identically and show only in validation and encoding; a hand-formatted
 *     file fails the first check, since a save rewrites it;
 *   - Markdown parse rejections: re-rendering would drop the rejected blocks;
 *   - revision: a file changed since it was loaded is never overwritten;
 *   - a document open and dirty in an editor is not written under the editor.
 *
 * A YAML save keeps the file's own layout where nothing changed: the fresh
 * encoding is merged into the file's text (mergeYamlLayout — the file's key
 * order, and its text for every value that reads the same), so a file written
 * by another encoder (the Dart runtime, a project's tool) is not rewritten
 * wholesale for an edit of one value. The merge is used only when it decodes to
 * exactly the document the encoding holds, otherwise the encoding is written.
 * Where the edit reordered keys (a list item moved), the merge follows the
 * encoding's order; it finds those places by encoding the file as loaded too.
 *
 * vscode-free: the file access is a {@link SomDocumentIo}. nodeSomDocumentIo
 * writes atomically; the extension supplies one that writes through the open
 * editor when there is one (som-document-io-vscode.ts).
 */

import * as crypto from 'crypto';
import * as fs from 'fs';
import * as path from 'path';
import {
    SpecDocument,
    SpecDocumentMarkdown,
    SpecSetRenditionMember,
    renderSpecDocumentSet,
    specRenditionAnchors,
    SomEditability,
    somEditabilityFor,
    somWriteStamp,
    staleReviewPaths,
    validateDocument,
    yamlDecode,
    yamlEncode,
} from 'tom_som_typescript_runtime';
import type { SpecMarkdownRejection, SpecRoot } from 'tom_som_typescript_runtime';

import { SomModelService } from './som-model-service';
import { unifiedDiff } from '../utils/unifiedDiff';
import { mergeYamlLayout } from '../utils/yamlLayoutMerge';

export type SomDocumentFormat = 'yaml' | 'markdown';

export type SomDocumentErrorCode =
    | 'notFound'
    | 'unknownFormat'
    | 'unknownRoot'
    | 'parse'
    | 'readOnly'
    | 'revisionConflict'
    | 'dirtyInEditor'
    | 'encode'
    | 'exists'
    | 'sameFormat'
    | 'reviewWouldBeDropped';

/** A refusal or failure with a code a tool can report and a message that says what to do. */
export class SomDocumentError extends Error {
    constructor(readonly code: SomDocumentErrorCode, message: string) {
        super(message);
        this.name = 'SomDocumentError';
    }
}

/** File access for the store; the extension swaps in an editor-aware one. */
export interface SomDocumentIo {
    read(filePath: string): string;
    /** The first `bytes` of the file (or all of it when shorter), for header-only reads. Optional: `read` is used without it. */
    readHead?(filePath: string, bytes: number): string;
    write(filePath: string, text: string): Promise<void>;
    /** True when the file is open in an editor with unsaved changes. */
    isDirty?(filePath: string): boolean;
}

/** The first `bytes` of a file on disk, decoded as UTF-8 (a character cut at the end is replaced). */
export function readFileHead(filePath: string, bytes: number): string {
    const fd = fs.openSync(filePath, 'r');
    try {
        const buffer = Buffer.alloc(bytes);
        const read = fs.readSync(fd, buffer, 0, bytes, 0);
        return buffer.toString('utf8', 0, read);
    } finally {
        fs.closeSync(fd);
    }
}

/** Plain file access: read, and write atomically (temp file in the same directory, then rename). */
export const nodeSomDocumentIo: SomDocumentIo = {
    read: (filePath) => fs.readFileSync(filePath, 'utf8'),
    readHead: (filePath, bytes) => readFileHead(filePath, bytes),
    write: async (filePath, text) => {
        const temp = path.join(
            path.dirname(filePath),
            `.${path.basename(filePath)}.tmp-${process.pid}-${crypto.randomBytes(4).toString('hex')}`,
        );
        fs.writeFileSync(temp, text);
        try {
            fs.renameSync(temp, filePath);
        } catch (e) {
            fs.rmSync(temp, { force: true });
            throw e;
        }
    },
};

/** A document loaded from a file. Tools edit {@link document} and hand it back to save. */
export interface LoadedSomDocument {
    readonly filePath: string;
    readonly format: SomDocumentFormat;
    readonly root: SpecRoot;
    readonly document: SpecDocument;
    /** The file text as loaded (or as last saved). */
    text: string;
    /** sha256 of {@link text}; a save refuses when the file no longer has it. */
    revision: string;
    /** The model version the file is stamped with, or null for an unstamped file. */
    stamp: string | null;
    editability: SomEditability;
    /** YAML only: the `review:` pass, or null when the file has none. A move re-keys it (rekeyReview). */
    review: unknown | null;
    /** Markdown only: blocks the parser rejected (they are not in {@link document}). */
    readonly rejections: readonly SpecMarkdownRejection[];
    /** Markdown only: ways the import does not reproduce the file faithfully. */
    readonly fidelityProblems: readonly string[];
    /** Why edits are refused, or null when the document is editable. */
    readOnlyReason: string | null;
}

/**
 * What a file is, read from its header lines only: no decode, no import. Cheap
 * enough to run over every candidate file of a workspace. The editability is
 * the model-version rule alone; Markdown fidelity and parse rejections are
 * known only after a full {@link SomDocumentStore.load}.
 */
export interface SomDocumentSummary {
    readonly filePath: string;
    readonly format: SomDocumentFormat;
    readonly root: SpecRoot;
    readonly stamp: string | null;
    readonly editability: SomEditability;
    /** Why the model version makes it read-only, or null. */
    readonly versionReason: string | null;
}

export interface SomSaveOptions {
    /** Refuse unless the file still has this revision (what the agent last saw). */
    expectedRevision?: string;
    /** Compute the new text and the diff, write nothing. */
    dryRun?: boolean;
    /** Restamp an older-stamped document with the model's version; by default it keeps its own (SOM §4.2, vscimpb206). */
    upgradeModelVersion?: boolean;
}

export interface SomSaveResult {
    written: boolean;
    /** The file text after the save (or what it would be, for a dry run). */
    text: string;
    revision: string;
    diff: string;
    /** YAML: review entries whose section path no longer resolves (reported, never deleted). */
    staleReviewPaths: string[];
}

const DOCSPEC_HEADER = /^<!-- docspec: ([^/\s]+)\/(\d+\.\d+) -->/;
const YAML_ROOT_KEY = /^document:\s*\n {2}(\S+) (\S+):/m;
const YAML_STAMP = /^modelVersion:\s*"?([^"\s]+)"?\s*$/m;
/** How much of a file peek reads: the header lines and the root heading or key are at the top. */
const PEEK_BYTES = 16 * 1024;

/** The fidelity problem of a rendition that is not in the canonical form: the one an import takes. */
const RENDER_DIFFERS = 'rendering the import again does not reproduce the file';
/** A SOM-rendered Markdown heading: `## <!--[SECTIONID]--> Title`. */
const SOM_HEADING = /^#{1,6} <!--\[([^\]\s]+)\]-->/m;

function sha256(text: string): string {
    return crypto.createHash('sha256').update(text, 'utf8').digest('hex');
}

function formatOf(filePath: string): SomDocumentFormat {
    const lower = filePath.toLowerCase();
    if (lower.endsWith('.tomspecs.yaml') || lower.endsWith('.yaml') || lower.endsWith('.yml')) { return 'yaml'; }
    if (lower.endsWith('.md')) { return 'markdown'; }
    throw new SomDocumentError('unknownFormat',
        `${path.basename(filePath)} is not a SOM document file: expected *.tomspecs.yaml or a SOM-rendered *.tomspecs.md.`);
}

/** The rendition file name of a document file: `x.tomspecs.yaml` → `x.tomspecs.md` (a Markdown file keeps its name). */
export function renditionFileName(filePath: string): string {
    return path.basename(filePath).replace(/\.yaml$/, '.md');
}

/** Called after a release document (`*.prm.tomspecs.yaml`) is written through the store: its text before and after (08a_rcy6). */
export type PrmWriteHook = (filePath: string, before: string, after: string) => void;
let prmWriteHook: PrmWriteHook | undefined;

/** Install what follows release documents written through the store (services/releaseEvents.ts; activation). */
export function setPrmWriteHook(hook: PrmWriteHook | undefined): void { prmWriteHook = hook; }

export class SomDocumentStore {
    constructor(
        private readonly service: SomModelService = SomModelService.instance,
        private readonly io: SomDocumentIo = nodeSomDocumentIo,
    ) {}

    /**
     * The other documents of the set `filePath` belongs to: the `*.tomspecs.yaml`
     * beside it, by rendition file name, a document of `root`'s own root left
     * out (tom_specs_model_rules.md §9.7: the documents of a set lie in one
     * folder). A file that does not load is left out.
     */
    private siblingMembers(filePath: string, root: SpecRoot): SpecSetRenditionMember[] {
        const dir = path.dirname(filePath);
        if (!fs.existsSync(dir)) { return []; }
        const own = path.resolve(filePath);
        const out: SpecSetRenditionMember[] = [];
        for (const name of fs.readdirSync(dir).sort()) {
            const f = path.join(dir, name);
            if (!name.endsWith('.tomspecs.yaml') || path.resolve(f) === own) { continue; }
            try {
                const loaded = this.load(f);
                if (loaded.root.type === root.type) { continue; }
                out.push(new SpecSetRenditionMember(renditionFileName(f), loaded.document, loaded.root));
            } catch {
                // Not a document of the set; rendered without it.
            }
        }
        return out;
    }

    /**
     * The rendition of `document` (root `root`) for the file at `filePath`, as
     * its set renders it: the other documents beside it linked by file name
     * alone, and only to sections they hold (SOM §11.11).
     */
    renderInSet(document: SpecDocument, root: SpecRoot, filePath: string): string {
        const file = renditionFileName(filePath);
        const members = [new SpecSetRenditionMember(file, document, root), ...this.siblingMembers(filePath, root)];
        return renderSpecDocumentSet(this.service.model, members, { render: new Set([file]) }).get(file)!;
    }

    /**
     * What a readable rendition of the file at `filePath` needs to link its set:
     * the set's file names by root and every document's anchors.
     */
    setLinkContext(document: SpecDocument, root: SpecRoot, filePath: string): { documentFiles: Record<string, string>; linkTargets: Map<string, Set<string>> } {
        const members = [new SpecSetRenditionMember(renditionFileName(filePath), document, root), ...this.siblingMembers(filePath, root)];
        const key = (r: SpecRoot): string => r.sectionId ?? r.type;
        const documentFiles: Record<string, string> = {};
        for (const m of members) { documentFiles[key(m.root)] = m.file; }
        const linkTargets = new Map<string, Set<string>>();
        for (const m of members) {
            linkTargets.set(key(m.root), specRenditionAnchors(
                new SpecDocumentMarkdown(this.service.model, m.document, { documentFiles }).exportRoot(m.root),
            ));
        }
        return { documentFiles, linkTargets };
    }

    /** Load a SOM document file. Throws SomDocumentError for a missing, unknown or unparsable file. */
    load(filePath: string): LoadedSomDocument {
        const format = formatOf(filePath);
        let text: string;
        try {
            text = this.io.read(filePath);
        } catch {
            throw new SomDocumentError('notFound', `${filePath} does not exist or cannot be read.`);
        }
        return format === 'yaml' ? this.loadYaml(filePath, text) : this.loadMarkdown(filePath, text);
    }

    /**
     * Create a new, empty document for one model root (type or section id) at
     * `filePath`, in the format its extension names, stamped with the model
     * version, and return it loaded. Refuses an existing file; creates missing
     * parent folders.
     */
    async create(filePath: string, rootTypeOrSectionId: string): Promise<LoadedSomDocument> {
        const format = formatOf(filePath);
        if (fs.existsSync(filePath)) {
            throw new SomDocumentError('exists', `${filePath} already exists. Edit it, or choose another name.`);
        }
        const root = this.rootFor(rootTypeOrSectionId, filePath);
        const empty = new SpecDocument();
        const text = format === 'yaml'
            ? yamlEncode(empty, this.service.metaTree(root.type), this.service.modelVersion, null)
            : empty.toMarkdown(this.service.model, root.type);
        fs.mkdirSync(path.dirname(filePath), { recursive: true });
        await this.io.write(filePath, text);
        return this.load(filePath);
    }

    /**
     * Write `loaded` in the other format at `targetPath` (the format its name
     * says), with the source's model stamp ({@link writeStamp}). Refuses a read-only source (its
     * Markdown import is not faithful, or its model version is not editable),
     * a target in the source's own format, an existing target unless
     * `overwrite`, a target dirty in an editor, and — because Markdown has no
     * review pass — a YAML source with review entries unless `dropReview`.
     */
    async convert(
        loaded: LoadedSomDocument,
        targetPath: string,
        options: { overwrite?: boolean; dropReview?: boolean; dryRun?: boolean; upgradeModelVersion?: boolean; importRendition?: boolean } = {},
    ): Promise<{ written: boolean; format: SomDocumentFormat; text: string; revision: string; diff: string; droppedReviewEntries: number; imported: readonly string[] }> {
        const format = formatOf(targetPath);
        // An import takes a rendition that is not in the canonical form as its
        // document: allowed only Markdown → YAML, for a document the model may
        // edit, the parser rejected nothing and the only problem is that
        // rendering the import again gives other text (no lossy section).
        const importing = options.importRendition === true && loaded.readOnlyReason !== null
            && loaded.format === 'markdown' && format === 'yaml'
            && loaded.rejections.length === 0
            && this.readOnlyReason(loaded.editability, loaded.stamp, [], []) === null
            && loaded.fidelityProblems.every((p) => p.startsWith(RENDER_DIFFERS));
        if (loaded.readOnlyReason && !importing) {
            throw new SomDocumentError('readOnly', loaded.readOnlyReason
                + (options.importRendition === true ? ' An import takes a rendition only when its sole problem is that rendering it again gives other text.' : ''));
        }
        if (format === loaded.format) {
            throw new SomDocumentError('sameFormat', `${path.basename(targetPath)} is ${format} like the source; convert writes the other format.`);
        }
        const exists = fs.existsSync(targetPath);
        if (exists && !options.overwrite) {
            throw new SomDocumentError('exists', `${targetPath} already exists. Pass overwrite to replace it.`);
        }
        if (exists && this.io.isDirty?.(targetPath)) {
            throw new SomDocumentError('dirtyInEditor', `${path.basename(targetPath)} has unsaved changes in an editor. Save or revert it there first.`);
        }
        const reviewEntries = loaded.review && typeof loaded.review === 'object' ? Object.keys(loaded.review).length : 0;
        if (format === 'markdown' && reviewEntries > 0 && !options.dropReview) {
            throw new SomDocumentError('reviewWouldBeDropped',
                `The source carries ${reviewEntries} review entr${reviewEntries === 1 ? 'y' : 'ies'}, and Markdown has no review pass, so the converted file would not have them. Pass dropReview to convert anyway; the source keeps them.`);
        }
        // The source's stamp, as a save keeps it (the model's with upgradeModelVersion).
        const stamp = this.writeStamp(loaded, options.upgradeModelVersion === true);
        const text = format === 'yaml'
            ? yamlEncode(loaded.document, this.service.metaTree(loaded.root.type), stamp, null)
            : this.renderInSet(loaded.document, loaded.root, targetPath).replace(DOCSPEC_HEADER, (_m, schema: string) => `<!-- docspec: ${schema}/${stamp} -->`);
        const before = exists ? this.io.read(targetPath) : '';
        const result = {
            written: false,
            format,
            text,
            revision: sha256(text),
            diff: unifiedDiff(before, text, path.basename(targetPath)),
            droppedReviewEntries: format === 'markdown' ? reviewEntries : 0,
            imported: importing ? loaded.fidelityProblems : [],
        };
        if (options.dryRun) { return result; }
        fs.mkdirSync(path.dirname(targetPath), { recursive: true });
        await this.io.write(targetPath, text);
        return { ...result, written: true };
    }

    /** The revision (sha256) of the file as it is now. Throws SomDocumentError notFound when unreadable. */
    currentRevision(filePath: string): string {
        try {
            return sha256(this.io.read(filePath));
        } catch {
            throw new SomDocumentError('notFound', `${filePath} does not exist or cannot be read.`);
        }
    }

    /**
     * Identify a SOM document from its header without loading it, or return
     * null when the file is not one (no root key, no SOM heading, unknown
     * root, unreadable). Never throws for a non-SOM file.
     */
    peek(filePath: string): SomDocumentSummary | null {
        let format: SomDocumentFormat;
        let text: string;
        try {
            format = formatOf(filePath);
            text = this.io.readHead ? this.io.readHead(filePath, PEEK_BYTES) : this.io.read(filePath);
        } catch {
            return null;
        }
        let rootKey: string | undefined;
        let stamp: string | null;
        if (format === 'yaml') {
            rootKey = YAML_ROOT_KEY.exec(text)?.[1];
            stamp = YAML_STAMP.exec(text)?.[1] ?? null;
        } else {
            rootKey = SOM_HEADING.exec(text)?.[1];
            stamp = DOCSPEC_HEADER.exec(text)?.[2] ?? null;
        }
        if (!rootKey) { return null; }
        const root = this.service.model.roots.find((r) => r.sectionId === rootKey || r.type === rootKey);
        if (!root) { return null; }
        const editability = somEditabilityFor(this.service.modelVersion, stamp);
        return {
            filePath,
            format,
            root,
            stamp,
            editability,
            versionReason: this.readOnlyReason(editability, stamp, [], []),
        };
    }

    /**
     * The file text for `loaded` as it stands. `stamp` defaults to what a save
     * writes: the document's own stamp when it may be written (SOM §4.2,
     * `somWriteStamp`), else the model version.
     */
    render(loaded: LoadedSomDocument, options: { stamp?: string | null } = {}): string {
        const stamp = options.stamp === undefined
            ? somWriteStamp(this.service.modelVersion, loaded.stamp, true) ?? this.service.modelVersion
            : options.stamp;
        if (loaded.format === 'yaml') {
            try {
                return yamlEncode(loaded.document, this.service.metaTree(loaded.root.type), stamp, loaded.review ?? null);
            } catch (e) {
                throw new SomDocumentError('encode', `The document cannot be written as YAML: ${(e as Error).message}`);
            }
        }
        const markdown = this.renderInSet(loaded.document, loaded.root, loaded.filePath);
        return stamp ? markdown.replace(DOCSPEC_HEADER, (_m, schema: string) => `<!-- docspec: ${schema}/${stamp} -->`) : markdown;
    }

    /**
     * Write `loaded.document` back to its file, in its format, keeping its model
     * stamp (the model's version with `upgradeModelVersion`, or for a document
     * without one; {@link writeStamp}). Refuses (SomDocumentError) a read-only document, a
     * document dirty in an editor, and a file whose revision changed.
     */
    async save(loaded: LoadedSomDocument, options: SomSaveOptions = {}): Promise<SomSaveResult> {
        if (loaded.readOnlyReason) {
            throw new SomDocumentError('readOnly', loaded.readOnlyReason);
        }
        const stamp = this.writeStamp(loaded, options.upgradeModelVersion === true);
        const text = this.keepLayout(loaded, this.render(loaded, { stamp }), stamp);
        const written = await this.writeText(loaded.filePath, text, {
            baseRevision: loaded.revision,
            expectedRevision: options.expectedRevision,
            dryRun: options.dryRun,
        });
        const result: SomSaveResult = {
            ...written,
            text,
            staleReviewPaths: loaded.review
                ? staleReviewPaths(this.service.model, loaded.document, loaded.review)
                : [],
        };
        if (!written.written) { return result; }
        loaded.text = text;
        loaded.revision = written.revision;
        loaded.stamp = stamp;
        loaded.editability = somEditabilityFor(this.service.modelVersion, stamp);
        return result;
    }

    /**
     * The stamp a write of `loaded` carries (SOM §4.2, the runtime's `somWriteStamp`): its own when it is stamped
     * and editable, the model's with `upgrade` or when it has none. A stamp that may not be written is the
     * read-only refusal.
     */
    private writeStamp(loaded: LoadedSomDocument, upgrade: boolean): string {
        const stamp = somWriteStamp(this.service.modelVersion, loaded.stamp, !upgrade);
        if (stamp === null) {
            throw new SomDocumentError('readOnly', this.readOnlyReason(loaded.editability, loaded.stamp, [], [])
                ?? `The document's model stamp '${loaded.stamp}' may not be written by this extension's model ${this.service.modelVersion} (SOM §4.2).`);
        }
        return stamp;
    }

    /**
     * `encoded` (the document as the encoder writes it) with the file's own text
     * wherever it holds the same values; `encoded` for Markdown, for a file
     * without a document yet, and whenever the merged text would not decode to
     * the same document.
     */
    private keepLayout(loaded: LoadedSomDocument, encoded: string, stamp: string): string {
        if (loaded.format !== 'yaml' || !loaded.text) { return encoded; }
        const meta = this.service.metaTree(loaded.root.type);
        const holdsTheDocument = (text: string): boolean => {
            try {
                const back = yamlDecode(text, meta);
                return yamlEncode(back.document, meta, back.modelVersion, back.review ?? null) === encoded;
            } catch {
                return false;
            }
        };
        // The document before the edit, by this encoder: where its key order and
        // the encoding's differ, the edit reordered (a list item moved) and the
        // merge follows the encoding there.
        let before: string | undefined;
        try {
            const original = yamlDecode(loaded.text, meta);
            before = yamlEncode(original.document, meta, stamp, original.review ?? null);
        } catch {
            before = undefined;
        }
        const merged = mergeYamlLayout(loaded.text, encoded, before);
        return merged !== encoded && holdsTheDocument(merged) ? merged : encoded;
    }

    /** Whether the file is open in an editor with unsaved changes (false without an editor-aware io). */
    isDirty(filePath: string): boolean {
        return this.io.isDirty?.(filePath) ?? false;
    }

    /**
     * Any text file as it is now (from its editor buffer when open), with its
     * revision: the read half of the save path, for files that are not SOM
     * documents (plain DocSpecs Markdown).
     */
    readText(filePath: string): { text: string; revision: string } {
        try {
            const text = this.io.read(filePath);
            return { text, revision: sha256(text) };
        } catch {
            throw new SomDocumentError('notFound', `${filePath} does not exist or cannot be read.`);
        }
    }

    /**
     * The save path every edit takes, SOM or not: refuse a file dirty in an
     * editor, refuse unless the file is still at `baseRevision` (what the
     * caller read) and, when given, `expectedRevision` (what the agent read),
     * then write `text` (through the editor when open, else atomically). A dry
     * run stops before writing. Returns the diff from the current text.
     */
    async writeText(
        filePath: string,
        text: string,
        options: { baseRevision: string; expectedRevision?: string; dryRun?: boolean },
    ): Promise<{ written: boolean; revision: string; diff: string }> {
        if (this.io.isDirty?.(filePath)) {
            throw new SomDocumentError('dirtyInEditor',
                `${path.basename(filePath)} has unsaved changes in an editor. Save or revert it there first.`);
        }
        let current: string;
        try {
            current = this.io.read(filePath);
        } catch {
            throw new SomDocumentError('notFound', `${filePath} no longer exists.`);
        }
        const currentRevision = sha256(current);
        if (currentRevision !== options.baseRevision) {
            throw new SomDocumentError('revisionConflict',
                `${path.basename(filePath)} changed since it was loaded (revision ${currentRevision.slice(0, 12)}, loaded ${options.baseRevision.slice(0, 12)}). Load it again and redo the edit.`);
        }
        if (options.expectedRevision !== undefined && options.expectedRevision !== currentRevision) {
            throw new SomDocumentError('revisionConflict',
                `${path.basename(filePath)} is at revision ${currentRevision.slice(0, 12)}, not the expected ${options.expectedRevision.slice(0, 12)}. Load it again.`);
        }
        const result = { written: false, revision: sha256(text), diff: unifiedDiff(current, text, path.basename(filePath)) };
        if (options.dryRun) { return result; }
        await this.io.write(filePath, text);
        if (prmWriteHook && filePath.endsWith('.prm.tomspecs.yaml')) {
            try { prmWriteHook(filePath, current, text); } catch { /* the hook's failure is its own */ }
        }
        return { ...result, written: true };
    }

    private loadYaml(filePath: string, text: string): LoadedSomDocument {
        const rootKey = YAML_ROOT_KEY.exec(text);
        if (!rootKey) {
            throw new SomDocumentError('parse', `${path.basename(filePath)} has no 'document:' pass with a root key.`);
        }
        const root = this.rootFor(rootKey[1], filePath);
        let contents;
        try {
            contents = yamlDecode(text, this.service.metaTree(root.type));
        } catch (e) {
            throw new SomDocumentError('parse', `${path.basename(filePath)}: ${(e as Error).message}`);
        }
        // decode returns null for a file with no `review:` pass and a map, possibly
        // empty, for one that has it (SOM §12.1), so the pass is carried as decoded.
        return this.loaded(filePath, 'yaml', root, contents.document, text, contents.modelVersion,
            contents.review, [], []);
    }

    private loadMarkdown(filePath: string, text: string): LoadedSomDocument {
        const imported = SpecDocument.fromMarkdown(text, this.service.model);
        const roots = [...imported.result.rootPrefixes];
        if (roots.length !== 1) {
            throw new SomDocumentError(roots.length === 0 ? 'parse' : 'unknownRoot',
                `${path.basename(filePath)} must hold exactly one SOM document root; found ${roots.length === 0 ? 'none' : roots.join(', ')}.`);
        }
        const root = this.rootFor(roots[0], filePath);
        const stamp = DOCSPEC_HEADER.exec(text)?.[2] ?? null;
        const draft = this.loaded(filePath, 'markdown', root, imported.document, text, stamp, null, imported.rejections, []);
        const problems = imported.rejections.length > 0 ? [] : this.fidelityProblems(draft);
        return this.loaded(filePath, 'markdown', root, imported.document, text, stamp, null, imported.rejections, problems);
    }

    /** Ways a Markdown import fails to stand for its file (none when it is faithful). */
    private fidelityProblems(loaded: LoadedSomDocument): string[] {
        const problems: string[] = [];
        const again = this.render(loaded, { stamp: loaded.stamp });
        if (again !== loaded.text) {
            const firstDiff = unifiedDiff(loaded.text, again, path.basename(loaded.filePath)).split('\n').find((l) => l.startsWith('@@'));
            problems.push(`${RENDER_DIFFERS} (${firstDiff ?? 'differs'})`);
        }
        try {
            yamlEncode(loaded.document, this.service.metaTree(loaded.root.type), null, null);
        } catch (e) {
            problems.push(`the imported document cannot be encoded: ${(e as Error).message}`);
        }
        for (const finding of validateDocument(this.service.model, loaded.document)) {
            if (finding.code === 'kindMismatch') {
                problems.push(`kindMismatch ${finding.path}: ${finding.message}`);
            }
        }
        return problems;
    }

    private rootFor(sectionIdOrType: string, filePath: string): SpecRoot {
        try {
            return this.service.root(sectionIdOrType);
        } catch (e) {
            throw new SomDocumentError('unknownRoot', `${path.basename(filePath)}: ${(e as Error).message}`);
        }
    }

    private loaded(
        filePath: string,
        format: SomDocumentFormat,
        root: SpecRoot,
        document: SpecDocument,
        text: string,
        stamp: string | null,
        review: unknown | null,
        rejections: readonly SpecMarkdownRejection[],
        fidelityProblems: readonly string[],
    ): LoadedSomDocument {
        const editability = somEditabilityFor(this.service.modelVersion, stamp);
        return {
            filePath,
            format,
            root,
            document,
            text,
            revision: sha256(text),
            stamp,
            editability,
            review,
            rejections,
            fidelityProblems,
            readOnlyReason: this.readOnlyReason(editability, stamp, rejections, fidelityProblems),
        };
    }

    private readOnlyReason(
        editability: SomEditability,
        stamp: string | null,
        rejections: readonly SpecMarkdownRejection[],
        fidelityProblems: readonly string[],
    ): string | null {
        const model = this.service.modelVersion;
        switch (editability) {
            case SomEditability.rejectedNewerMinor:
                return `The document is stamped model ${stamp}, newer than this extension's model ${model}. Update the extension to edit it (SOM §4.2).`;
            case SomEditability.readOnlyCrossMajor:
                return `The document is stamped model ${stamp}, a different major version than this extension's model ${model}; it can be read but not edited (SOM §4.2).`;
            case SomEditability.invalidVersion:
                return `The document's model stamp '${stamp}' is not a major.minor version; it is not edited until the stamp is fixed.`;
            default:
                break;
        }
        if (rejections.length > 0) {
            const lines = rejections.slice(0, 5).map((r) => `line ${r.line}: ${r.message}`).join('; ');
            return `The Markdown parser rejected ${rejections.length} block(s) (${lines}). Saving would drop them; fix the file first.`;
        }
        if (fidelityProblems.length > 0) {
            return `The Markdown import does not reproduce the file, so saving would rewrite it: ${fidelityProblems.slice(0, 5).join('; ')}. The file is not in the canonical rendition (re-render it with tomAi_specRender / tomAi_specConvert from its YAML), or the import is lossy for one of its sections; edit the YAML form of this document instead.`;
        }
        return null;
    }
}
