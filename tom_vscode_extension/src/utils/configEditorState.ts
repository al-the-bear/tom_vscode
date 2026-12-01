/**
 * What the layer-aware configuration editor shows (handlers/configEditor-handler.ts,
 * media/configEditor/): the configuration's key paths grouped into the
 * sections the Status Page edits, each key with its value per layer, the
 * winning layer and whether it is overridden (configLayerModel.ts), the schema
 * facts its value editor needs, the layers a write may go to in this layout,
 * and the quest files' other sections, read-only.
 *
 * Pure: no `fs`, no `vscode`. Tested in `__tests__/configEditor.test.ts`.
 */

import { isPlainObject } from './configLayers';
import type { ConfigKeyView, ConfigLayer, ConfigLayerKind, WritableConfigLayer } from './configLayerModel';
import { WRITABLE_CONFIG_LAYERS } from './configLayerModel';

/** A section of the editor: the key paths it shows (prefixes, by whole segments). */
export interface ConfigEditorSectionDef {
    id: string;
    title: string;
    prefixes: string[];
}

/**
 * The sections, in the Status Page's order. A key goes to the section with
 * the longest prefix that matches it; a key none matches goes to *Other keys*.
 */
export const CONFIG_EDITOR_SECTIONS: readonly ConfigEditorSectionDef[] = [
    { id: 'localLlm', title: 'LLM Configurations', prefixes: ['localLlm'] },
    { id: 'anthropic', title: 'Anthropic / LLM Configurations', prefixes: ['anthropic'] },
    { id: 'transportRetry', title: 'Transport Retry', prefixes: ['anthropic.transportRetry'] },
    { id: 'compaction', title: 'History Compaction', prefixes: ['compaction', 'anthropic.memory', 'trail.raw', 'trail.maxRawFiles'] },
    { id: 'assistPrompts', title: 'Assist prompts', prefixes: ['assistPrompts'] },
    { id: 'commandlines', title: 'Commandlines', prefixes: ['commandlines'] },
    { id: 'executables', title: 'Executables', prefixes: ['bridge.executables', 'bridge.binaryPath'] },
    { id: 'favorites', title: 'Favorites', prefixes: ['favorites'] },
    { id: 'todoButtons', title: 'Todo buttons', prefixes: ['anthropic.todoButtonTemplates'] },
    { id: 'processNesting', title: 'Process nesting', prefixes: ['processNesting'] },
    { id: 'review', title: 'Team review', prefixes: ['review'] },
];

/** The id of the section of the keys no section names. */
export const OTHER_SECTION_ID = 'other';

/**
 * Settings the Status Page edits that are not configuration keys: kept
 * elsewhere, edited on their own page. The editor lists them with a link.
 */
export const EXTERNAL_SETTINGS: readonly { id: string; title: string; where: string; command: string; args?: unknown[] }[] = [
    { id: 'timerSchedule', title: 'Timer Schedule', where: 'the timed requests\' store', command: 'tomAi.editor.timedRequests' },
    { id: 'chatQuestions', title: 'Chat questions', where: 'the quest\'s chat-questions.<host>.<quest>.yaml', command: 'tomAi.statusPage' },
];

/** A key path's schema facts for its value editor. */
export interface KeySchemaInfo {
    type?: string;
    enum?: unknown[];
    description?: string;
    /** For an array: its items' type. */
    itemType?: string;
}

/** One key as the editor shows it. */
export interface ConfigEditorKey extends ConfigKeyView {
    schema: KeySchemaInfo;
    /** The value in the target layer (set or not). */
    target: { set: boolean; value?: unknown };
    /** Why the target layer may not write it (e.g. a key a quest cannot set), else absent. */
    blocked?: string;
}

export interface ConfigEditorSection {
    id: string;
    title: string;
    keys: ConfigEditorKey[];
}

/** A layer as the editor's layer picker and header show it. */
export interface ConfigEditorLayer {
    kind: ConfigLayerKind;
    label: string;
    file?: string;
    exists: boolean;
    unreadable?: boolean;
    writable: boolean;
}

export interface ConfigEditorState {
    type: 'state';
    layers: ConfigEditorLayer[];
    /** The layers a write may go to here, lowest first. */
    targets: WritableConfigLayer[];
    target: WritableConfigLayer;
    /** One file layer: a standalone layout, or a window whose workspace folder is the root. */
    layoutNote?: string;
    sections: ConfigEditorSection[];
    /** The quest files' other sections (telegram, questRefresh, …), read-only. */
    questSections: { layer: ConfigLayerKind; label: string; file?: string; sections: Record<string, unknown> }[];
    external: typeof EXTERNAL_SETTINGS;
}

type SchemaNode = { type?: unknown; properties?: Record<string, SchemaNode>; items?: SchemaNode; enum?: unknown[]; description?: unknown; $ref?: string; additionalProperties?: unknown };

function resolve(node: SchemaNode | undefined, root: SchemaNode): SchemaNode | undefined {
    let cur = node;
    for (let i = 0; cur?.$ref && i < 10; i++) {
        const ref = cur.$ref;
        if (!ref.startsWith('#/')) { return cur; }
        let target: unknown = root;
        for (const seg of ref.slice(2).split('/')) { target = isPlainObject(target) ? target[seg] : undefined; }
        cur = isPlainObject(target) ? target as SchemaNode : undefined;
    }
    return cur;
}

function typeOf(node: SchemaNode | undefined): string | undefined {
    if (!node) { return undefined; }
    if (typeof node.type === 'string') { return node.type; }
    if (Array.isArray(node.type)) { return (node.type as unknown[]).find((t) => t !== 'null') as string | undefined; }
    if (node.properties) { return 'object'; }
    return undefined;
}

/** The schema facts of `path` (properties walked, `$ref` followed); `{}` when the schema does not name it. */
export function schemaInfoAt(schema: unknown, path: readonly string[]): KeySchemaInfo {
    const root = isPlainObject(schema) ? schema as SchemaNode : {};
    let node: SchemaNode | undefined = resolve(root, root);
    for (const seg of path) {
        node = resolve(node, root);
        const next: SchemaNode | undefined = node?.properties?.[seg] ?? (isPlainObject(node?.additionalProperties) ? node?.additionalProperties as SchemaNode : undefined);
        if (!next) { return {}; }
        node = resolve(next, root);
    }
    if (!node) { return {}; }
    const info: KeySchemaInfo = {};
    const t = typeOf(node);
    if (t) { info.type = t; }
    if (Array.isArray(node.enum)) { info.enum = node.enum; }
    if (typeof node.description === 'string') { info.description = node.description; }
    if (t === 'array') {
        const it = typeOf(resolve(node.items, root));
        if (it) { info.itemType = it; }
    }
    return info;
}

/** The section of key path `path`: the longest matching prefix, else *Other keys*. */
export function sectionOf(path: readonly string[], sections: readonly ConfigEditorSectionDef[] = CONFIG_EDITOR_SECTIONS): string {
    const key = path.join('.');
    let best: { id: string; length: number } | undefined;
    for (const s of sections) {
        for (const p of s.prefixes) {
            if (key === p || key.startsWith(`${p}.`)) {
                if (!best || p.length > best.length) { best = { id: s.id, length: p.length }; }
            }
        }
    }
    return best?.id ?? OTHER_SECTION_ID;
}

/** The writable layers present in `layers`, lowest first. */
export function targetLayers(layers: readonly ConfigLayer[]): WritableConfigLayer[] {
    const present = new Set(layers.filter((l) => l.writable).map((l) => l.kind));
    return WRITABLE_CONFIG_LAYERS.filter((k) => present.has(k));
}

export interface ConfigEditorInput {
    layers: readonly ConfigLayer[];
    views: readonly ConfigKeyView[];
    schema: unknown;
    /** The layer the user picked (falls back to the root when it is not there). */
    target?: string;
    standalone?: boolean;
    /** Why a key may not be written into a layer (e.g. a quest layer and the compaction models), else undefined. */
    blockedIn?: (layer: WritableConfigLayer, path: readonly string[]) => string | undefined;
}

/** The editor's state: sections with their keys, the layers, the target, the quest files' sections. */
export function buildConfigEditorState(input: ConfigEditorInput): ConfigEditorState {
    const targets = targetLayers(input.layers);
    const target: WritableConfigLayer = targets.includes(input.target as WritableConfigLayer) ? input.target as WritableConfigLayer : (targets.includes('root') ? 'root' : targets[0]);
    const byId = new Map<string, ConfigEditorSection>();
    for (const s of CONFIG_EDITOR_SECTIONS) { byId.set(s.id, { id: s.id, title: s.title, keys: [] }); }
    byId.set(OTHER_SECTION_ID, { id: OTHER_SECTION_ID, title: 'Other keys', keys: [] });
    for (const view of input.views) {
        const inTarget = view.values.find((v) => v.layer === target);
        const blocked = input.blockedIn?.(target, view.path);
        byId.get(sectionOf(view.path))!.keys.push({
            ...view,
            schema: schemaInfoAt(input.schema, view.path),
            target: inTarget?.set ? { set: true, value: inTarget.value } : { set: false },
            ...(blocked ? { blocked } : {}),
        });
    }
    const fileLayers = input.layers.filter((l) => l.kind === 'root' || l.kind === 'workspace');
    const layoutNote = fileLayers.length === 1
        ? (input.standalone ? 'A standalone workspace: its own .tom file is the one file layer.' : 'This window\'s workspace folder is the root: the root file is the one file layer.')
        : undefined;
    return {
        type: 'state',
        layers: input.layers.map((l) => ({ kind: l.kind, label: l.label, ...(l.file ? { file: l.file } : {}), exists: l.exists, ...(l.unreadable ? { unreadable: true } : {}), writable: l.writable })),
        targets,
        target,
        ...(layoutNote ? { layoutNote } : {}),
        sections: [...byId.values()].filter((s) => s.keys.length),
        questSections: input.layers
            .filter((l) => (l.kind === 'quest' || l.kind === 'questHost') && l.sections && Object.keys(l.sections).length)
            .map((l) => ({ layer: l.kind, label: l.label, ...(l.file ? { file: l.file } : {}), sections: l.sections as Record<string, unknown> })),
        external: EXTERNAL_SETTINGS,
    };
}
