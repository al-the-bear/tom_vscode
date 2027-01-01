/**
 * Process files on disk — fs only, no `vscode`, so it is tested against
 * temporary folders.
 *
 *   <processes>/<id>/<id>.process.yaml   the structure (processDefinition.ts)
 *   <processes>/<id>/<id>.md             the description
 *   <processes>/<id>/<id>.flow.yaml      the flow facet (processFlowFacet.ts), optional; a folder
 *                                        with a facet and no `.process.yaml` is a state-only
 *                                        process (kind `flow`)
 *
 * `<processes>` is `_ai/processes`, in the one shared `_ai` clone. Where a process is on a todo lives in that
 * todo's `processes` entry (managers/processStateStore.ts, utils/processStateYaml.ts), not here.
 *
 * The definition and the facet are read and written through `tom_aiom_ts_api`'s processes module (its file
 * functions: the folder is the caller's): a definition written keeps the file's text where it did not change, a
 * facet is written as given; both checked with the generated class, written atomically and read back. The checks
 * of a definition are the extension's own (processDefinition.ts, processFlowFacet.ts). The description is no file
 * the model covers.
 */

import * as fs from 'fs';
import * as path from 'path';
import { commitRecordText, editRecordFile, readRecordFile, readRecordText } from 'tom_aiom_ts_api';
import { FlowFacet as FlowFacetRecord, ProcessDefinition as ProcessDefinitionRecord } from 'tom_aiom_ts';
import {
    orderedProcessDefinition,
    parseProcessYaml,
    validateProcessDefinition,
    type ProcessDefinition,
    type ProcessProblem,
} from './processDefinition';
import { parseFlowYaml, type FlowFacet, type FlowProblem } from './processFlowFacet';

/** A process with prompts (`<id>.process.yaml`), or a state-only process (a flow facet alone). */
export type ProcessKind = 'process' | 'flow';

export interface ProcessEntry {
    /** The folder name, which is the process id. */
    id: string;
    yamlPath: string;
    mdPath: string;
    /** Set when the YAML is valid. */
    definition?: ProcessDefinition;
    /** The parsed YAML even when invalid (so the editor can open it); undefined when it does not parse. */
    raw?: unknown;
    errors: ProcessProblem[];
    /** The `.md` description; `''` when absent. */
    description: string;
    /** `flow`: a state-only process — a facet and no `<id>.process.yaml` (`definition` is then always unset). */
    kind: ProcessKind;
    /** `<id>.flow.yaml`, whether it exists or not. */
    flowPath: string;
    /** The flow facet, when the folder has a valid one. */
    facet?: FlowFacet;
    /** The facet's problems (with its id checked against the folder); empty without a facet. */
    flowErrors: FlowProblem[];
}

export type RepositoryResult = { ok: true } | { ok: false; error: string };

/**
 * The entries read so far, per processes folder and id, with the state of their files when read
 * (queuestate1): `list()` reads a folder's files again only when one of them changed (its mtime, size or inode,
 * or whether it exists). Shared by every repository of the same folder — the callers make a new one per call.
 */
const ENTRY_CACHE = new Map<string, Map<string, { signature: string; entry: ProcessEntry }>>();

/** How many `.process.yaml` files were parsed (tests count it: a refresh with no change parses none). */
let parsedFiles = 0;

/** The number of `.process.yaml` files `list()` has parsed in this process so far. */
export function processFilesParsed(): number { return parsedFiles; }

/** Forget the cached entries (tests). */
export function clearProcessCache(): void { ENTRY_CACHE.clear(); }

/** The state of `file`: mtime, size and inode, or `-` when it does not exist. */
function fileState(file: string): string {
    try {
        const st = fs.statSync(file);
        return `${st.mtimeMs}:${st.size}:${st.ino}`;
    } catch { return '-'; }
}

/** The description (`<id>.md`), `''` when absent: no file the model covers. */
function readDescription(file: string): string {
    try { return fs.readFileSync(file, 'utf-8'); } catch { return ''; }
}

/** A definition to start a new process from: one phase, one step, its gate. */
/** What a new process starts from: a phase with a step and a gate, or one prompt (one phase, one step, no gate). */
export type ProcessTemplate = 'standard' | 'single-prompt';

export function starterDefinition(id: string, name?: string, template: ProcessTemplate = 'standard'): ProcessDefinition {
    if (template === 'single-prompt') {
        return { id, name: name || id, summary: '', phases: [{ id: 'do', name: 'Do it', steps: [{ id: 'do', name: 'Do it', prompt: '' }] }] };
    }
    return {
        id,
        name: name || id,
        summary: '',
        phases: [{
            id: 'phase1',
            name: 'Phase 1',
            description: '',
            steps: [{ id: 'work', name: 'Work' }],
            gate: { id: 'gate', name: 'Quality gate' },
        }],
    };
}

export class ProcessRepository {
    /** `_questsDir`: kept for the callers' shape; the process state is not read here (it lives in the todos). */
    constructor(
        private readonly processesDir: string,
        _questsDir?: string,
    ) {}

    private paths(id: string): { dir: string; yamlPath: string; mdPath: string; flowPath: string } {
        const dir = path.join(this.processesDir, id);
        return { dir, yamlPath: path.join(dir, `${id}.process.yaml`), mdPath: path.join(dir, `${id}.md`), flowPath: path.join(dir, `${id}.flow.yaml`) };
    }

    /** A folder's flow facet read: the facet when valid, and its problems. */
    private readFacet(id: string, flowPath: string): { facet?: FlowFacet; flowErrors: FlowProblem[] } {
        const read = readRecordFile(flowPath, FlowFacetRecord);
        if (read.text === null) { return { flowErrors: [] }; }
        const parsed = parseFlowYaml(read.text);
        const flowErrors = [...parsed.errors];
        if (parsed.facet && parsed.facet.id !== id) {
            flowErrors.push({ path: 'id', message: `"${parsed.facet.id}" differs from its folder "${id}"` });
        }
        return { ...(flowErrors.length ? {} : { facet: parsed.facet }), flowErrors };
    }

    /**
     * Every folder holding a `<id>.process.yaml` or a `<id>.flow.yaml`, by id: a process with prompts (kind
     * `process`, its facet when it has one) or a state-only process (kind `flow`).
     */
    list(): ProcessEntry[] {
        let cache = ENTRY_CACHE.get(this.processesDir);
        if (!cache) { cache = new Map(); ENTRY_CACHE.set(this.processesDir, cache); }
        let names: string[];
        try {
            names = fs.readdirSync(this.processesDir, { withFileTypes: true })
                .filter((e) => e.isDirectory() && !e.name.startsWith('.'))
                .map((e) => e.name)
                .sort();
        } catch {
            return [];
        }
        const out: ProcessEntry[] = [];
        for (const id of [...cache.keys()]) { if (!names.includes(id)) { cache.delete(id); } }
        for (const id of names) {
            const { yamlPath, mdPath, flowPath } = this.paths(id);
            const signature = `${fileState(yamlPath)}|${fileState(mdPath)}|${fileState(flowPath)}`;
            const hit = cache.get(id);
            if (hit && hit.signature === signature) {
                // A copy: a caller that changes what it got does not change what the next caller reads.
                out.push(structuredClone(hit.entry));
                continue;
            }
            const entry = this.readEntry(id, yamlPath, mdPath, flowPath);
            if (entry) { cache.set(id, { signature, entry }); out.push(structuredClone(entry)); } else { cache.delete(id); }
        }
        return out;
    }

    /** One folder's entry read from its files (each parsed once); undefined when it holds no process. */
    private readEntry(id: string, yamlPath: string, mdPath: string, flowPath: string): ProcessEntry | undefined {
        const flow = this.readFacet(id, flowPath);
        const read = readRecordFile(yamlPath, ProcessDefinitionRecord);
        if (read.text === null) {
            if (!fs.existsSync(flowPath)) { return undefined; }
            return { id, yamlPath, mdPath, errors: [], description: readDescription(mdPath), kind: 'flow', flowPath, ...flow };
        }
        parsedFiles++;
        // Parsed once by the API: the document kept as `raw`, a copy of it validated by the extension's rules (the
        // validation must not change `raw`). A text that does not parse has no `raw`.
        const parseProblem = read.json === null ? read.problems[0] : undefined;
        const raw: unknown = parseProblem?.code === 'parse' ? undefined : read.json ?? undefined;
        const parsed = parseProblem?.code === 'parse'
            ? { errors: [{ path: '(yaml)', message: parseProblem.message }] } as ReturnType<typeof parseProcessYaml>
            : validateProcessDefinition(structuredClone(raw));
        const errors = [...parsed.errors];
        if (parsed.definition && parsed.definition.id !== id) {
            errors.push({ path: 'id', message: `"${parsed.definition.id}" differs from its folder "${id}"` });
        }
        return {
            id, yamlPath, mdPath,
            definition: errors.length ? undefined : parsed.definition,
            raw,
            errors,
            description: readDescription(mdPath),
            kind: 'process',
            flowPath,
            ...flow,
        };
    }

    /** The valid flow facets, by process id. */
    facets(): Map<string, FlowFacet> {
        const out = new Map<string, FlowFacet>();
        for (const entry of this.list()) {
            if (entry.facet) { out.set(entry.id, entry.facet); }
        }
        return out;
    }

    /**
     * Write process `id`'s flow facet (the text as given, checked first) and, when `description` is given, its
     * description; nothing is written when the facet is not valid or names another id.
     */
    saveFlow(id: string, flowText: string, description?: string): RepositoryResult {
        const parsed = parseFlowYaml(flowText);
        if (!parsed.facet) { return { ok: false, error: parsed.errors.map((e) => `${e.path}: ${e.message}`).join('\n') }; }
        if (parsed.facet.id !== id) { return { ok: false, error: `id: "${parsed.facet.id}" differs from the process "${id}"` }; }
        try {
            const { dir, mdPath, flowPath } = this.paths(id);
            const text = flowText.endsWith('\n') ? flowText : `${flowText}\n`;
            const after = readRecordText(flowPath, text, FlowFacetRecord);
            if (after.problems.length) { return { ok: false, error: after.problems.map((p) => `${p.pointer || '/'}: ${p.message}`).join('\n') }; }
            fs.mkdirSync(dir, { recursive: true });
            ENTRY_CACHE.get(this.processesDir)?.delete(id);
            const before = readRecordFile(flowPath, FlowFacetRecord);
            const written = commitRecordText(flowPath, before.text, text, before.json, after.json);
            if (!written.ok) { return { ok: false, error: written.error ?? `${flowPath} was not written` }; }
            if (description !== undefined) { fs.writeFileSync(mdPath, description, 'utf-8'); }
            return { ok: true };
        } catch (e) {
            return { ok: false, error: (e as Error).message };
        }
    }

    /** The valid definitions, by id. */
    definitions(): Map<string, ProcessDefinition> {
        const out = new Map<string, ProcessDefinition>();
        for (const entry of this.list()) {
            if (entry.definition) { out.set(entry.id, entry.definition); }
        }
        return out;
    }

    private checkNewId(id: string): string | undefined {
        const bad = validateProcessDefinition({ id, phases: [{ id: 'x', steps: [], gate: { id: 'g' } }] }).errors.find((e) => e.path === 'id');
        if (bad) { return `id: ${bad.message}`; }
        if (fs.existsSync(this.paths(id).dir)) { return `a process "${id}" exists already`; }
        return undefined;
    }

    /** A new process with a starter definition and description. */
    create(id: string, name?: string, template: ProcessTemplate = 'standard'): RepositoryResult {
        const problem = this.checkNewId(id);
        if (problem) { return { ok: false, error: problem }; }
        const def = starterDefinition(id, name, template);
        return this.write(def, `# ${def.name}\n\nWhat this process is for, and how it is meant to be worked through.\n`);
    }

    /** A copy of `fromId` under `toId`. */
    copy(fromId: string, toId: string): RepositoryResult {
        const source = this.list().find((p) => p.id === fromId);
        if (!source) { return { ok: false, error: `no process "${fromId}"` }; }
        if (!source.definition) { return { ok: false, error: `process "${fromId}" is not valid; fix it before copying` }; }
        const problem = this.checkNewId(toId);
        if (problem) { return { ok: false, error: problem }; }
        return this.write({ ...source.definition, id: toId }, source.description);
    }

    /** Write a definition and its description after validating it; nothing is written when invalid. */
    save(def: ProcessDefinition, description: string): RepositoryResult {
        const check = validateProcessDefinition(JSON.parse(JSON.stringify(def)));
        if (check.errors.length) {
            return { ok: false, error: check.errors.map((e) => `${e.path}: ${e.message}`).join('\n') };
        }
        return this.write(def, description);
    }

    private write(def: ProcessDefinition, description: string): RepositoryResult {
        try {
            const { dir, yamlPath, mdPath } = this.paths(def.id);
            fs.mkdirSync(dir, { recursive: true });
            ENTRY_CACHE.get(this.processesDir)?.delete(def.id);
            // The API's definition write: only what differs from the file is rewritten (a new file is written whole).
            const written = editRecordFile(yamlPath, ProcessDefinitionRecord, [{ op: 'set', path: [], value: orderedProcessDefinition(def) }], { create: true });
            if (!written.ok) { return { ok: false, error: written.error ?? `${yamlPath} was not written` }; }
            fs.writeFileSync(mdPath, description, 'utf-8');
            return { ok: true };
        } catch (e) {
            return { ok: false, error: (e as Error).message };
        }
    }
}
