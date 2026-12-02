/**
 * The prerequisites.yaml editor's model (handlers/prerequisitesEditor-handler.ts,
 * media/prerequisitesEditor/), vscode-free:
 *
 * - {@link prerequisitesEditState}: what the page shows — the file's sections,
 *   secrets, options and tools as they stand (an entry the parser would leave
 *   out is still shown, to be fixed), the problems of `parsePrerequisites` and
 *   of the JSON schema with a path each (`sections.0.secrets.1.options.0`),
 *   and whether the file can be edited here at all (it must be YAML, a
 *   mapping, with a `sections` list; else the page is read-only).
 * - {@link applyPrerequisitesEdit}: one edit of the page — set or clear a
 *   field, add an entry, remove one, move one up or down — applied through
 *   the `yaml` Document API, so the file's comments and key order are kept.
 *
 * The file never holds a secret's value, and no edit writes one: the fields
 * are the format's (ids, titles, how a secret is provided, where to look).
 */

/* eslint-disable @typescript-eslint/naming-convention -- the format's own names */
import * as fs from 'fs';
import * as path from 'path';
import Ajv2020 from 'ajv/dist/2020';
import { isMap, isSeq, parseDocument, YAMLSeq, type Document } from 'yaml';

import { parsePrerequisites, PROVIDE_VIAS, VIA_OPTIONAL_FIELDS, VIA_REQUIRED_FIELDS, type ProvideVia } from './prerequisites';

/** A path into the file: keys and list indexes, e.g. `['sections', 0, 'secrets', 1, 'title']`. */
export type PrereqPath = Array<string | number>;

/** A problem with the dotted path of the node it concerns (`sections.0.tools.1`, `''` for the file). */
export interface PrereqEditProblem {
    path: string;
    message: string;
    source: 'format' | 'schema';
}

export interface PrereqEditState {
    /** The file's content as plain data (sections with their secrets, options and tools); undefined when it cannot be read. */
    data?: { formatVersion?: unknown; sections: unknown[] };
    /** Why the page cannot edit it (not YAML, not a mapping, no sections list); the page is read-only then. */
    readOnlyReason?: string;
    problems: PrereqEditProblem[];
}

/** One edit the page posts. */
export type PrereqEdit =
    | { op: 'set'; path: PrereqPath; value: string | boolean | null }
    | { op: 'add'; path: PrereqPath; kind: 'section' | 'secret' | 'option' | 'tool' }
    | { op: 'remove'; path: PrereqPath }
    | { op: 'move'; path: PrereqPath; delta: -1 | 1 };

/** The fields an option keeps whatever its `via`. */
const OPTION_COMMON_FIELDS = ['via', 'description', 'check'];

type Validator = ((data: unknown) => boolean) & { errors?: Array<{ instancePath: string; message?: string; keyword?: string }> | null };
let schemaValidator: Validator | undefined;

/** The schema in the build (`out/config/` beside `out/utils/`; the copy step puts it there). */
export function prerequisitesSchemaPath(): string {
    return path.join(__dirname, '..', 'config', 'prerequisites.schema.json');
}

/** The schema's description of each field, by the `$defs` entry: `{option: {name: '…'}, …}` (the page's help). */
export function prerequisitesFieldHelp(schemaFile = prerequisitesSchemaPath()): Record<string, Record<string, string>> {
    const out: Record<string, Record<string, string>> = {};
    try {
        const schema = JSON.parse(fs.readFileSync(schemaFile, 'utf8')) as { $defs?: Record<string, { properties?: Record<string, { description?: string }> }> };
        for (const [def, body] of Object.entries(schema.$defs ?? {})) {
            out[def] = {};
            for (const [field, prop] of Object.entries(body.properties ?? {})) {
                if (prop.description) { out[def][field] = prop.description; }
            }
        }
    } catch { /* no help without the schema */ }
    return out;
}

/** The schema's findings for `data`, each with its dotted path; [] without the schema. */
export function prerequisitesSchemaProblems(data: unknown, schemaFile = prerequisitesSchemaPath()): PrereqEditProblem[] {
    if (!schemaValidator) {
        try {
            schemaValidator = new Ajv2020({ allErrors: true, strict: false }).compile(JSON.parse(fs.readFileSync(schemaFile, 'utf8')) as object) as Validator;
        } catch {
            return [];
        }
    }
    if (schemaValidator(data)) { return []; }
    const seen = new Set<string>();
    const out: PrereqEditProblem[] = [];
    for (const e of schemaValidator.errors ?? []) {
        // The if/then wrappers only repeat what the `required` finding inside them says.
        if (e.keyword === 'if' || e.keyword === 'allOf') { continue; }
        const p = e.instancePath.replace(/^\//, '').split('/').filter((x) => x !== '').join('.');
        const message = e.message ?? 'does not match the schema';
        const key = `${p}|${message}`;
        if (seen.has(key)) { continue; }
        seen.add(key);
        out.push({ path: p, message, source: 'schema' });
    }
    return out;
}

/** `sections[0].secrets[1].options[0]` → `sections.0.secrets.1.options.0`. */
export function dottedProblemPath(p: string): string {
    return p.replace(/\[(\d+)\]/g, '.$1').replace(/^\./, '');
}

/** What the editor page shows for the file's text. */
export function prerequisitesEditState(text: string, schemaFile?: string): PrereqEditState {
    const parsed = parsePrerequisites(text);
    const format = parsed.problems.map((p): PrereqEditProblem => ({ path: dottedProblemPath(p.path), message: p.message, source: 'format' }));
    if (!parsed.ok) {
        return { readOnlyReason: parsed.error, problems: [{ path: '', message: parsed.error, source: 'format' }, ...format] };
    }
    const data = parseDocument(text).toJSON() as { formatVersion?: unknown; sections: unknown[] };
    return { data, problems: [...format, ...prerequisitesSchemaProblems(data, schemaFile)] };
}

/** A new entry of `kind`, with ids not yet taken in `taken`; valid against the schema as it is. */
function newEntry(kind: 'section' | 'secret' | 'option' | 'tool', taken: Set<string>): Record<string, unknown> {
    const free = (base: string): string => {
        let id = base;
        for (let n = 2; taken.has(id); n++) { id = `${base}_${n}`; }
        return id;
    };
    switch (kind) {
        case 'section': return { id: free('section'), title: 'New section', secrets: [], tools: [] };
        case 'secret': return { id: free('secret'), title: 'New secret', type: 'api_key', required: true, options: [{ via: 'env', name: 'SECRET_NAME' }] };
        case 'tool': return { id: free('tool'), title: 'New tool', command: 'command' };
        case 'option': return { via: 'env', name: 'SECRET_NAME' };
    }
}

/** The ids used in the list the new entry joins: sections' among sections, secrets' and tools' within their section. */
function takenIds(doc: Document, listPath: PrereqPath, kind: string): Set<string> {
    const ids = new Set<string>();
    const add = (list: unknown): void => {
        if (!isSeq(list)) { return; }
        for (const item of list.items) { if (isMap(item)) { const id = item.get('id'); if (typeof id === 'string') { ids.add(id); } } }
    };
    if (kind === 'section') { add(doc.getIn(['sections'], true)); return ids; }
    if (kind === 'secret' || kind === 'tool') {
        const section = listPath.slice(0, -1);
        add(doc.getIn([...section, 'secrets'], true));
        add(doc.getIn([...section, 'tools'], true));
    }
    return ids;
}

/** The list at `listPath`, made (in block style) when missing or written in flow style (`secrets: []`). */
function blockList(doc: Document, listPath: PrereqPath): YAMLSeq {
    let list = doc.getIn(listPath, true);
    if (!isSeq(list)) {
        list = new YAMLSeq();
        doc.setIn(listPath, list);
    }
    (list as YAMLSeq).flow = false;
    return list as YAMLSeq;
}

/**
 * Apply one edit of the page to the file's text; answers the new text. A field
 * set to `''` or `null` is removed; `required: true` is not written where the
 * file leaves it out (it is the default). A secret's or tool's `via` change
 * drops the fields the old way of providing had and the new one does not
 * know. Throws on an edit the file's structure does not allow.
 */
export function applyPrerequisitesEdit(text: string, edit: PrereqEdit): string {
    const doc = parseDocument(text);
    if (doc.errors.length) { throw new Error(`not YAML: ${doc.errors[0].message.split('\n')[0]}`); }
    const p = edit.path;
    switch (edit.op) {
        case 'set': {
            const field = p[p.length - 1];
            const owner = p.slice(0, -1);
            if (typeof field !== 'string') { throw new Error('a field name is needed'); }
            if (!isMap(doc.getIn(owner, true))) { throw new Error(`no entry at ${owner.join('.')}`); }
            const v = edit.value;
            if (v === null || v === '') {
                doc.deleteIn(p);
            } else if (field === 'required' && v === true && !doc.hasIn(p)) {
                // The default: nothing to write.
            } else {
                doc.setIn(p, v);
            }
            if (field === 'via' && typeof v === 'string' && (PROVIDE_VIAS as readonly string[]).includes(v)) {
                const keep = new Set([...OPTION_COMMON_FIELDS, ...VIA_REQUIRED_FIELDS[v as ProvideVia], ...VIA_OPTIONAL_FIELDS[v as ProvideVia]]);
                const option = doc.getIn(owner, true);
                if (isMap(option)) {
                    for (const pair of [...option.items]) {
                        const k = String((pair.key as { value?: unknown })?.value ?? pair.key);
                        if (!keep.has(k)) { option.delete(k); }
                    }
                }
            }
            if (field === 'type' && v !== 'other') { doc.deleteIn([...owner, 'typeNote']); }
            break;
        }
        case 'add': {
            const list = blockList(doc, p);
            list.items.push(doc.createNode(newEntry(edit.kind, takenIds(doc, p, edit.kind))));
            break;
        }
        case 'remove':
        case 'move': {
            const index = p[p.length - 1];
            const list = doc.getIn(p.slice(0, -1), true);
            if (typeof index !== 'number' || !isSeq(list) || index < 0 || index >= list.items.length) { throw new Error(`no entry at ${p.join('.')}`); }
            if (edit.op === 'remove') {
                list.items.splice(index, 1);
            } else {
                const to = index + edit.delta;
                if (to < 0 || to >= list.items.length) { return text; }
                const [item] = list.items.splice(index, 1);
                list.items.splice(to, 0, item);
            }
            break;
        }
    }
    return doc.toString();
}
