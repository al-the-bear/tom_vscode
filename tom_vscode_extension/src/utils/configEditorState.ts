/**
 * What the layer-aware configuration editor shows (handlers/configEditor-handler.ts,
 * media/configEditor/): the configuration's key paths grouped into the
 * sections the Status Page edits, each key with its value per layer, the
 * winning layer and whether it is overridden (configLayerModel.ts), the schema
 * facts its value editor needs, the layers a write may go to in this layout,
 * the quest files' other sections, read-only, and per section the choices,
 * buttons and forms taken over from the Status Page (configEditorExtras.ts).
 *
 * Pure: no `fs`, no `vscode`. Tested in `__tests__/configEditor.test.ts`.
 */

import { isPlainObject } from './configLayers';
import type { ConfigKeyView, ConfigLayer, ConfigLayerKind, WritableConfigLayer } from './configLayerModel';
import { WRITABLE_CONFIG_LAYERS, describeConfigKey } from './configLayerModel';
import { deepMerge } from './configLayers';
import { choiceKeyPaths, type ConfigEditorAction, type ConfigEditorChoice, type ConfigEditorExtras, type ConfigEditorForm } from './configEditorExtras';

/** A section of the editor: the key paths it shows (prefixes, by whole segments). */
export interface ConfigEditorSectionDef {
    id: string;
    title: string;
    prefixes: string[];
}

/**
 * The sections, in the order the Status Page had them. A key goes to the
 * section with the longest prefix that matches it; a key none matches goes to
 * *Other keys*. A section without prefixes holds a form only (a setting kept
 * outside the configuration, configEditorExtras.ts).
 */
export const CONFIG_EDITOR_SECTIONS: readonly ConfigEditorSectionDef[] = [
    { id: 'timerSchedule', title: 'Timer Schedule', prefixes: [] },
    { id: 'questRefresh', title: 'Quest Refresh', prefixes: ['questRefresh'] },
    { id: 'telegram', title: 'Telegram', prefixes: [] },
    { id: 'chatQuestions', title: 'Chat questions', prefixes: [] },
    { id: 'executables', title: 'Executables', prefixes: ['bridge.executables', 'bridge.binaryPath'] },
    { id: 'commandlines', title: 'Commandlines', prefixes: ['commandlines'] },
    { id: 'favorites', title: 'Favorites', prefixes: ['favorites'] },
    { id: 'localLlm', title: 'LLM Configurations', prefixes: ['localLlm'] },
    { id: 'compaction', title: 'History Compaction', prefixes: ['compaction', 'anthropic.memory', 'trail.raw', 'trail.maxRawFiles'] },
    { id: 'transportRetry', title: 'Anthropic/LLM Transport Retry', prefixes: ['anthropic.transportRetry'] },
    { id: 'assistPrompts', title: 'Assist prompts', prefixes: ['assistPrompts'] },
    { id: 'todoButtons', title: 'Todo buttons', prefixes: ['anthropic.todoButtonTemplates'] },
    { id: 'review', title: 'Team review', prefixes: ['review'] },
    { id: 'processNesting', title: 'Process nesting', prefixes: ['processNesting'] },
    { id: 'anthropic', title: 'Anthropic/LLM — Configurations', prefixes: ['anthropic'] },
];

/** The id of the section of the keys no section names. */
export const OTHER_SECTION_ID = 'other';

/**
 * The Status Page's former configuration sections (their `data-collapse` ids)
 * → the editor's section that holds them now. A Status Page link or command
 * naming one opens the editor there.
 */
export const STATUS_SECTION_TO_EDITOR: Readonly<Record<string, string>> = {
    timerSchedule: 'timerSchedule',
    questRefresh: 'questRefresh',
    telegram: 'telegram',
    chatQuestions: 'chatQuestions',
    executables: 'executables',
    commandlines: 'commandlines',
    favorites: 'favorites',
    configurations: 'localLlm',
    historyCompaction: 'compaction',
    transportRetry: 'transportRetry',
    assistPrompts: 'assistPrompts',
    todoButtons: 'todoButtons',
    teamReview: 'review',
    processNesting: 'processNesting',
    anthropicConfigs: 'anthropic',
};

/** A key path's schema facts for its value editor. */
export interface KeySchemaInfo {
    type?: string;
    enum?: unknown[];
    description?: string;
    /** For an array: its items' type. */
    itemType?: string;
    /** For a string: the pattern a value must match. */
    pattern?: string;
    /** For a number: the least value. */
    minimum?: number;
}

/** One key as the editor shows it. */
export interface ConfigEditorKey extends ConfigKeyView {
    schema: KeySchemaInfo;
    /** The value in the target layer (set or not). */
    target: { set: boolean; value?: unknown };
    /** Why the target layer may not write it (e.g. a key a quest cannot set), else absent. */
    blocked?: string;
    /** The values it may take (a list the Status Page offered), else absent. */
    choices?: ConfigEditorChoice[];
}

export interface ConfigEditorSection {
    id: string;
    title: string;
    keys: ConfigEditorKey[];
    /** The section's buttons (the Status Page's actions). */
    actions?: ConfigEditorAction[];
    /** A setting kept outside the configuration, edited here through its own store. */
    form?: ConfigEditorForm;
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
    /** The section to open and scroll to, once (a link or command named it). */
    reveal?: string;
}

type SchemaNode = { type?: unknown; properties?: Record<string, SchemaNode>; items?: SchemaNode; enum?: unknown[]; description?: unknown; pattern?: unknown; minimum?: unknown; $ref?: string; additionalProperties?: unknown };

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
    if (typeof node.pattern === 'string') { info.pattern = node.pattern; }
    if (typeof node.minimum === 'number') { info.minimum = node.minimum; }
    if (t === 'array') {
        const it = typeOf(resolve(node.items, root));
        if (it) { info.itemType = it; }
    }
    return info;
}

/**
 * Why `value` does not fit the schema facts of its key (an enum it is not
 * one of, a string not matching the pattern), else undefined.
 */
export function schemaRefusal(info: KeySchemaInfo, value: unknown): string | undefined {
    if (Array.isArray(info.enum) && !info.enum.some((e) => JSON.stringify(e) === JSON.stringify(value))) {
        return `must be one of ${info.enum.map((e) => JSON.stringify(e)).join(', ')}`;
    }
    if ((info.type === 'integer' || info.type === 'number') && typeof value !== 'number') { return 'must be a number'; }
    if (info.type === 'integer' && !Number.isInteger(value)) { return 'must be a whole number'; }
    if (typeof info.minimum === 'number' && typeof value === 'number' && value < info.minimum) { return `must be at least ${info.minimum}`; }
    if (info.pattern && typeof value === 'string') {
        let re: RegExp | undefined;
        try { re = new RegExp(info.pattern); } catch { re = undefined; }
        if (re && !re.test(value)) { return `must match ${info.pattern}`; }
    }
    return undefined;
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
    /** The choices, actions and forms (configEditorExtras.ts). */
    extras?: ConfigEditorExtras;
    /** The section to open. */
    reveal?: string;
}

/** The editor's state: sections with their keys, the layers, the target, the quest files' sections. */
export function buildConfigEditorState(input: ConfigEditorInput): ConfigEditorState {
    const targets = targetLayers(input.layers);
    const target: WritableConfigLayer = targets.includes(input.target as WritableConfigLayer) ? input.target as WritableConfigLayer : (targets.includes('root') ? 'root' : targets[0]);
    const byId = new Map<string, ConfigEditorSection>();
    for (const s of CONFIG_EDITOR_SECTIONS) { byId.set(s.id, { id: s.id, title: s.title, keys: [] }); }
    byId.set(OTHER_SECTION_ID, { id: OTHER_SECTION_ID, title: 'Other keys', keys: [] });
    // The keys a choice list covers are listed even when no layer sets them.
    const views = [...input.views];
    if (input.extras) {
        const listed = new Set(views.map((v) => v.key));
        const merged = deepMerge(...input.layers.map((l) => l.content));
        for (const p of choiceKeyPaths(input.extras)) {
            if (!listed.has(p.join('.'))) { views.push(describeConfigKey(input.layers, p, merged)); }
        }
    }
    for (const view of views) {
        const inTarget = view.values.find((v) => v.layer === target);
        const blocked = input.blockedIn?.(target, view.path);
        byId.get(sectionOf(view.path))!.keys.push({
            ...view,
            schema: schemaInfoAt(input.schema, view.path),
            target: inTarget?.set ? { set: true, value: inTarget.value } : { set: false },
            ...(blocked ? { blocked } : {}),
            ...(input.extras?.choices[view.key] ? { choices: input.extras.choices[view.key] } : {}),
        });
    }
    for (const [id, section] of byId) {
        const actions = input.extras?.actions[id];
        if (actions?.length) { section.actions = actions; }
        const form = input.extras?.forms[id];
        if (form) { section.form = form; }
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
        sections: [...byId.values()].filter((s) => s.keys.length || s.actions?.length || s.form),
        questSections: input.layers
            .filter((l) => (l.kind === 'quest' || l.kind === 'questHost') && l.sections && Object.keys(l.sections).length)
            .map((l) => ({ layer: l.kind, label: l.label, ...(l.file ? { file: l.file } : {}), sections: l.sections as Record<string, unknown> })),
        ...(input.reveal ? { reveal: input.reveal } : {}),
    };
}
