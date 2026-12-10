/**
 * The embedded YAML sections of a document the MD Browser shows (release_cycles 05a_rcy1): which fenced `yaml`
 * blocks are embedded sections, what they hold and their value, so the page renders a todo list as cards and any
 * other embedded value under a header naming its media type and schema.
 *
 * - **TomSpecs rendition** (`*.tomspecs.md`): a section whose model member (or its content leaf) carries
 *   `@ContentType('Embedded', …)` in the model meta ({@link SpecEmbeddedContent.ofMeta}).
 * - **DocSpecs document** (a change report, `change-report/1.0`): a section whose section type's schema declares a
 *   `content:` block, the schema resolved as the DocSpecs tools resolve it ({@link resolveDocSpecsSchema}).
 *
 * A section's block is the one fenced `yaml` block of its own text ({@link findEmbeddedYamlBlock}); it is read with
 * the runtime's reader, and a block that does not read is answered with its `embeddedParse` message.
 *
 * {@link embeddedSectionsOf} is pure (the resolver given); {@link liveEmbeddedSections} looks the model and the
 * schemas up.
 */

import {
    DocSpecsDocument, SpecEmbeddedContent, findEmbeddedYamlBlock, parseEmbeddedYaml,
} from 'tom_som_typescript_runtime';

import { parseHeadingLine } from '../utils/markdownHeadings';
import { resolveDocSpecsSchema, type DocSpecsLayers } from './docspecs-markdown';
import type { SomModelService } from './som-model-service';

/** One embedded section of a document, as the page receives it. */
export interface MdbEmbeddedSection {
    /** The section's own id (`DEPCH`). */
    sectionId: string;
    /** Its dotted full id, as the page's heading carries it (`PRM.DEPCH`). */
    fullId: string;
    mediaType: string | null;
    schema: string | null;
    /** `list`, `map` or `value`. */
    shape: string;
    itemKey: string | null;
    /** The value as JSON (mappings as objects, in their key order); absent when it does not read. */
    value?: unknown;
    /** Why it does not read (`embeddedParse`), with its line in the block. */
    parseError?: { message: string; line: number | null };
}

/** The embedded content of the section `sectionId`, or null when it is no embedded section. */
export type EmbeddedResolver = (sectionId: string) => SpecEmbeddedContent | null;

const FENCE_RE = /^ {0,3}(`{3,}|~{3,})/;

/** `value` of the runtime's data model as plain JSON: a `Map` an object in its key order, a bigint or float its text. */
export function embeddedJson(value: unknown): unknown {
    if (value instanceof Map) {
        const out: Record<string, unknown> = {};
        for (const [k, v] of value) { out[String(k)] = embeddedJson(v); }
        return out;
    }
    if (Array.isArray(value)) { return value.map(embeddedJson); }
    if (value === null || typeof value === 'string' || typeof value === 'boolean') { return value; }
    if (typeof value === 'number') { return value; }
    if (typeof value === 'bigint') { return value.toString(); }
    if (typeof value === 'object') {
        // A YamlFloat (a whole float such as `1.0`): its number.
        const n = Number(value);
        return Number.isFinite(n) ? n : String(value);
    }
    return String(value);
}

/** The embedded sections of `text`, each section's own text read for its one `yaml` block. */
export function embeddedSectionsOf(text: string, resolve: EmbeddedResolver): MdbEmbeddedSection[] {
    const lines = text.split('\n');
    const headings: Array<{ line: number; level: number; id: string; fullId: string }> = [];
    const stack: Array<{ level: number; id: string }> = [];
    let fence: string | null = null;
    lines.forEach((line, i) => {
        const fm = FENCE_RE.exec(line);
        if (fm) {
            if (fence === null) { fence = fm[1][0]; return; }
            if (fence === fm[1][0]) { fence = null; return; }
        }
        if (fence !== null) { return; }
        const h = parseHeadingLine(line);
        if (!h) { return; }
        while (stack.length && stack[stack.length - 1].level >= h.level) { stack.pop(); }
        stack.push({ level: h.level, id: h.id });
        headings.push({ line: i, level: h.level, id: h.id, fullId: stack.filter((s) => s.id).map((s) => s.id).join('.') });
    });
    const out: MdbEmbeddedSection[] = [];
    headings.forEach((h, k) => {
        if (!h.id) { return; }
        const content = resolve(h.id);
        if (!content) { return; }
        const end = k + 1 < headings.length ? headings[k + 1].line : lines.length;
        const block = findEmbeddedYamlBlock(lines.slice(h.line + 1, end), h.line + 2);
        if (block.problem !== null) { return; }
        const section: MdbEmbeddedSection = {
            sectionId: h.id, fullId: h.fullId, mediaType: content.mediaType, schema: content.schema, shape: content.shape, itemKey: content.itemKey,
        };
        const parsed = parseEmbeddedYaml(block.content);
        if (parsed.ok) {
            section.value = embeddedJson(parsed.value);
        } else {
            const [message, line] = parsed.errors[0];
            section.parseError = { message: `the YAML does not parse: ${message}`, line };
        }
        out.push(section);
    });
    return out;
}

/**
 * The resolver of a TomSpecs rendition of root `rootId`: a section whose node or content leaf is embedded, by the id
 * its heading carries — the node's section id, else its class's (the PRM's `DEPCH`).
 */
export function tomSpecsEmbeddedResolver(service: Pick<SomModelService, 'metaTree'>, rootId: string): EmbeddedResolver | null {
    let tree: ReturnType<SomModelService['metaTree']>;
    try { tree = service.metaTree(rootId); } catch { return null; }
    type Node = (typeof tree)['root'];
    const byId = new Map<string, SpecEmbeddedContent>();
    const walk = (node: Node): void => {
        const id = node.sectionId ?? node.classSectionId;
        const own = SpecEmbeddedContent.ofMeta(node.contentType)
            ?? node.children.filter((c) => c.sectionId === null).map((c) => SpecEmbeddedContent.ofMeta(c.contentType)).find((c) => c !== null)
            ?? null;
        if (id && own && !byId.has(id)) { byId.set(id, own); }
        if (node.recursive) { return; }
        node.children.forEach(walk);
        if (node.elementNode) { walk(node.elementNode); }
    };
    walk(tree.root);
    return (sectionId) => byId.get(sectionId) ?? null;
}

/** The resolver of a DocSpecs schema: the section type of an id, when it declares a `content:` block. */
export function docSpecsEmbeddedResolver(schema: { resolveSectionType(id: string): { content: SpecEmbeddedContent | null } | null }): EmbeddedResolver {
    return (sectionId) => schema.resolveSectionType(sectionId)?.content ?? null;
}

/** What {@link liveEmbeddedSections} looks things up with. */
export interface EmbeddedSectionsDeps {
    service: SomModelService;
    wsRoot: string;
    layers?: DocSpecsLayers;
}

/** The embedded sections of the file `filePath` with text `raw`: a TomSpecs rendition or a DocSpecs document. */
export function liveEmbeddedSections(filePath: string, raw: string, deps: EmbeddedSectionsDeps): MdbEmbeddedSection[] {
    if (!filePath.toLowerCase().endsWith('.md')) { return []; }
    let resolver: EmbeddedResolver | null = null;
    if (filePath.toLowerCase().endsWith('.tomspecs.md')) {
        const root = firstHeadingId(raw);
        resolver = root ? tomSpecsEmbeddedResolver(deps.service, root) : null;
    } else {
        const declared = DocSpecsDocument.parse(raw).declaredSchema;
        if (!declared) { return []; }
        const schema = resolveDocSpecsSchema(deps.service, filePath, declared, deps.wsRoot, undefined, deps.layers).resolved?.schema;
        resolver = schema ? docSpecsEmbeddedResolver(schema) : null;
    }
    return resolver ? embeddedSectionsOf(raw, resolver) : [];
}

/** The id of the first heading (the document root's), or ''. */
function firstHeadingId(raw: string): string {
    let fence: string | null = null;
    for (const line of raw.split('\n')) {
        const fm = FENCE_RE.exec(line);
        if (fm) {
            if (fence === null) { fence = fm[1][0]; continue; }
            if (fence === fm[1][0]) { fence = null; continue; }
        }
        if (fence !== null) { continue; }
        const h = parseHeadingLine(line);
        if (h) { return h.id; }
    }
    return '';
}
