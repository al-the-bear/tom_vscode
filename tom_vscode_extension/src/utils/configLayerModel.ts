/**
 * The layer model of the configuration (part-extension § 6): what the
 * layer-aware configuration editor and the tools read and write.
 *
 * The layers, lowest first (TomAiConfiguration.layers() builds them):
 *   defaults < user-global < root < workspace < quest < quest-host < settings
 * — the compiled defaults, `~/.tom/vscode/tom_vscode_extension.user.yaml`, the
 * root's and the workspace folder's `.tom/tom_vscode_extension.json`, the
 * `config:` section of the quest's `extension_config.<quest>.yaml` and of this
 * host's `extension_config.<host>.<quest>.yaml`, and the VS Code settings
 * `tomAi.<key path>` set explicitly. A standalone layout and a window whose
 * workspace folder is the root have one file layer (`root`).
 *
 * For each key path (the schema's leaves and every key a layer sets; an array
 * is one value, BP-20): the value in each layer, which layer wins and whether
 * a lower layer's value is overridden. Edits of one layer: take over (copy the
 * effective value), set, remove (back to the inherited value).
 *
 * Pure: no `fs`, no `vscode`. Tested in `__tests__/configLayerModel.test.ts`.
 */

import { deepMerge, isPlainObject } from './configLayers';

type Json = unknown;
type JsonObject = Record<string, unknown>;

/** The layers, lowest first. */
export const CONFIG_LAYER_KINDS = ['defaults', 'userGlobal', 'root', 'workspace', 'quest', 'questHost', 'settings'] as const;
export type ConfigLayerKind = typeof CONFIG_LAYER_KINDS[number];

/** The layers a write may go into: every file layer (the defaults are compiled, the settings are VS Code's). */
export const WRITABLE_CONFIG_LAYERS = ['userGlobal', 'root', 'workspace', 'quest', 'questHost'] as const;
export type WritableConfigLayer = typeof WRITABLE_CONFIG_LAYERS[number];

export function isWritableConfigLayer(kind: string): kind is WritableConfigLayer {
    return (WRITABLE_CONFIG_LAYERS as readonly string[]).includes(kind);
}

/**
 * Key paths written to some layers only: a key at or below `prefix` (whole segments) goes into `layers` and nowhere
 * else, for `reason`. The remote control is set up in the user-global file alone, so every window of the machine reads
 * one value and agrees on its master (utils/remoteControlSettings.ts).
 */
export const KEY_PATH_LAYERS: readonly { prefix: string; layers: readonly WritableConfigLayer[]; reason: string }[] = [
    {
        prefix: 'remoteControl',
        layers: ['userGlobal'],
        reason: 'the remote control is set up in the user-global file only (one value for every window of this machine)',
    },
];

/** A writable layer as a refusal names it. */
const WRITE_LAYER_NAMES: Readonly<Record<WritableConfigLayer, string>> = {
    userGlobal: 'the user-global file',
    root: 'the root\'s file',
    workspace: 'the workspace folder\'s file',
    quest: 'the quest\'s file',
    questHost: 'this host\'s quest file',
};

function ruleOf(path: readonly string[]): (typeof KEY_PATH_LAYERS)[number] | undefined {
    const key = path.join('.');
    return KEY_PATH_LAYERS.find((r) => key === r.prefix || key.startsWith(`${r.prefix}.`));
}

/** The layers key path `path` may be written to: every writable layer, unless {@link KEY_PATH_LAYERS} narrows it. */
export function allowedWriteLayers(path: readonly string[]): readonly WritableConfigLayer[] {
    return ruleOf(path)?.layers ?? WRITABLE_CONFIG_LAYERS;
}

/**
 * Why `path` may not be set in `layer` (a set or a take-over), else undefined. Removing such a key from any layer is
 * allowed: it clears a value written there by hand, which is ignored anyway.
 */
export function layerWriteRefusal(layer: string, path: readonly string[]): string | undefined {
    const rule = ruleOf(path);
    if (!rule || (rule.layers as readonly string[]).includes(layer)) { return undefined; }
    return `${path.join('.')} may not be written to ${WRITE_LAYER_NAMES[layer as WritableConfigLayer] ?? `the ${layer} layer`}: ${rule.reason}`;
}

/** One layer as the model sees it. */
export interface ConfigLayer {
    kind: ConfigLayerKind;
    label: string;
    /** The file it is read from and written to (none for the defaults and the settings). */
    file?: string;
    exists: boolean;
    /** The file does not parse: left out of the merge, writes refused. */
    unreadable?: boolean;
    writable: boolean;
    /** What the layer sets (for a quest layer: its `config:` section). */
    content: JsonObject;
    /**
     * A quest layer's other sections (`telegram`, `cliServer`, …): the
     * subsystems' own, read-only here, edited on their own pages.
     */
    sections?: JsonObject;
}

/** A key's value in one layer. */
export interface LayerValue {
    layer: ConfigLayerKind;
    /** Whether the layer sets the key. */
    set: boolean;
    value?: Json;
}

/** A key path across the layers. */
export interface ConfigKeyView {
    path: string[];
    /** The path with dots, e.g. `compaction.runEveryNRounds`. */
    key: string;
    /** One entry per layer, lowest first. */
    values: LayerValue[];
    /** The highest layer that sets it; undefined when none does. */
    winner?: ConfigLayerKind;
    /** The value readers get (the layers merged), undefined when unset. */
    effective?: Json;
    /** A layer above another that sets it hides that one's value. */
    overridden: boolean;
}

function clone<T>(value: T): T {
    return value === undefined ? value : JSON.parse(JSON.stringify(value)) as T;
}

/** The value at `path` in `obj`, and whether it is set there. */
export function valueAt(obj: Json, path: readonly string[]): { set: boolean; value?: Json } {
    let cur: Json = obj;
    for (const seg of path) {
        if (!isPlainObject(cur) || !(seg in cur) || cur[seg] === undefined) { return { set: false }; }
        cur = cur[seg];
    }
    return { set: true, value: cur };
}

/**
 * The key path in every layer, the winner and whether it is overridden.
 * `merged`: the layers merged, when the caller has it already.
 */
export function describeConfigKey(layers: readonly ConfigLayer[], path: readonly string[], merged: JsonObject = deepMerge(...layers.map((l) => l.content))): ConfigKeyView {
    const values: LayerValue[] = layers.map((l) => {
        const at = valueAt(l.content, path);
        return at.set ? { layer: l.kind, set: true, value: clone(at.value) } : { layer: l.kind, set: false };
    });
    const setting = values.filter((v) => v.set);
    const effective = valueAt(merged, path);
    return {
        path: [...path],
        key: path.join('.'),
        values,
        ...(setting.length ? { winner: setting[setting.length - 1].layer } : {}),
        ...(effective.set ? { effective: effective.value } : {}),
        overridden: setting.length > 1,
    };
}

type SchemaNode = { type?: unknown; properties?: Record<string, SchemaNode>; $ref?: string; [k: string]: unknown };

function resolveRef(node: SchemaNode | undefined, schema: SchemaNode): SchemaNode | undefined {
    let cur = node;
    for (let i = 0; cur?.$ref && i < 10; i++) {
        const ref = cur.$ref;
        if (!ref.startsWith('#/')) { return cur; }
        let target: unknown = schema;
        for (const seg of ref.slice(2).split('/')) { target = isPlainObject(target) ? target[seg] : undefined; }
        cur = isPlainObject(target) ? target as SchemaNode : undefined;
    }
    return cur;
}

/**
 * Every key path: the schema's leaves (an object with `properties` is walked;
 * anything else — an array, a scalar, a map — is one value), then every key a
 * layer sets that the schema does not name (a plain object is walked, an
 * array or scalar is a value). Schema order first, the others after, each once.
 */
export function configKeyPaths(schema: unknown, layers: readonly ConfigLayer[]): string[][] {
    const out: string[][] = [];
    const seen = new Set<string>();
    const add = (p: string[]): void => {
        const k = JSON.stringify(p);
        if (!seen.has(k)) { seen.add(k); out.push(p); }
    };
    const root = isPlainObject(schema) ? schema as SchemaNode : {};
    const walkSchema = (node: SchemaNode | undefined, prefix: string[], depth: number): void => {
        const n = resolveRef(node, root);
        const props = n && isPlainObject(n.properties) ? n.properties : undefined;
        if (!props || !Object.keys(props).length || depth > 12) {
            if (prefix.length) { add(prefix); }
            return;
        }
        for (const [k, child] of Object.entries(props)) { walkSchema(child, [...prefix, k], depth + 1); }
    };
    walkSchema(root, [], 0);
    // A layer's keys: the walk stops at a path the schema has as a leaf (a map's entries are one value).
    const leaf = new Set(out.map((p) => JSON.stringify(p)));
    const walkValue = (value: Json, prefix: string[]): void => {
        if (prefix.length && leaf.has(JSON.stringify(prefix))) { return; }
        if (isPlainObject(value) && Object.keys(value).length) {
            for (const [k, v] of Object.entries(value)) { walkValue(v, [...prefix, k]); }
            return;
        }
        if (prefix.length) { add(prefix); }
    };
    for (const l of layers) { walkValue(l.content, []); }
    return out;
}

/** Every key path across the layers. */
export function describeConfig(layers: readonly ConfigLayer[], schema: unknown): ConfigKeyView[] {
    const merged = deepMerge(...layers.map((l) => l.content));
    return configKeyPaths(schema, layers).map((p) => describeConfigKey(layers, p, merged));
}

/** An edit of one layer at one key path. */
export type ConfigLayerEdit =
    | { op: 'takeOver'; path: string[] }
    | { op: 'set'; path: string[]; value: Json }
    | { op: 'remove'; path: string[] };

/** `content` with `value` at `path` (objects created on the way; a non-object in the way is replaced). */
export function setAt(content: JsonObject, path: readonly string[], value: Json): JsonObject {
    if (!path.length) { throw new Error('a key path is needed'); }
    const out = clone(content);
    let cur: JsonObject = out;
    for (const seg of path.slice(0, -1)) {
        if (!isPlainObject(cur[seg])) { cur[seg] = {}; }
        cur = cur[seg] as JsonObject;
    }
    cur[path[path.length - 1]] = clone(value);
    return out;
}

/** `content` without `path`; objects left empty by it are removed too. */
export function removeAt(content: JsonObject, path: readonly string[]): JsonObject {
    if (!path.length) { throw new Error('a key path is needed'); }
    const out = clone(content);
    const chain: JsonObject[] = [out];
    for (const seg of path.slice(0, -1)) {
        const next = chain[chain.length - 1][seg];
        if (!isPlainObject(next)) { return out; }
        chain.push(next);
    }
    delete chain[chain.length - 1][path[path.length - 1]];
    for (let i = chain.length - 1; i > 0; i--) {
        if (Object.keys(chain[i]).length) { break; }
        delete chain[i - 1][path[i - 1]];
    }
    return out;
}

/**
 * Apply `edit` to a layer's `content`: take over copies `effective` (the
 * value readers get now; an array or object as a whole, BP-20), set writes
 * `value`, remove deletes the key so the inherited value shows again. Take
 * over of a key no layer sets is refused.
 */
export function applyLayerEdit(content: JsonObject, edit: ConfigLayerEdit, effective: { set: boolean; value?: Json }): JsonObject {
    switch (edit.op) {
        case 'takeOver':
            if (!effective.set) { throw new Error(`nothing to take over: no layer sets ${edit.path.join('.')}`); }
            return setAt(content, edit.path, effective.value);
        case 'set':
            if (edit.value === undefined) { throw new Error('set needs a value (remove deletes a key)'); }
            return setAt(content, edit.path, edit.value);
        case 'remove':
            return removeAt(content, edit.path);
    }
}
