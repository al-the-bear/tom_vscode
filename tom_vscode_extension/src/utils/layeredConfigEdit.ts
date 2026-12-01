/**
 * Editing a part of the configuration on one chosen layer — what the
 * specialised editors (the Prompt Template Editor, the Process Template
 * Editor, the Anthropic configurations editor) share with the configuration
 * editor (BP-20).
 *
 * An editor works on a *working config*: the effective configuration with the
 * paths it edits replaced by the target layer's values where that layer sets
 * them — so a change starts from the layer's own list, or, when the layer
 * does not set it yet, from the effective one (taken over whole on the first
 * change). After a change, the paths whose value differs are written into the
 * target layer, and only those: `set`, or `remove` when the change removed
 * the value. Arrays replace across layers (configLayers.ts deepMerge), so a
 * list comes whole from one layer: `listSource` says which, and which higher
 * layer hides it. Pure but for the access it is given.
 */

import { deepMerge, isPlainObject } from './configLayers';
import { removeAt, setAt, valueAt, WRITABLE_CONFIG_LAYERS, type ConfigLayer, type ConfigLayerEdit, type ConfigLayerKind, type WritableConfigLayer } from './configLayerModel';

type Json = unknown;
type JsonObject = Record<string, unknown>;
const clone = <T>(v: T): T => v === undefined ? v : JSON.parse(JSON.stringify(v)) as T;

/** What the editors read and write: TomAiConfiguration's layer model (a stand-in in the tests). */
export interface LayerAccess {
    layers(): ConfigLayer[];
    write(layer: WritableConfigLayer, edit: ConfigLayerEdit): void;
    /** The configuration as the extension reads it (default: the layers merged). */
    effective?(): unknown;
}

/** The writable layers present, lowest first (as the configuration editor's picker lists them). */
export function presentTargets(layers: readonly ConfigLayer[]): WritableConfigLayer[] {
    const present = new Set(layers.filter((l) => l.writable).map((l) => l.kind));
    return WRITABLE_CONFIG_LAYERS.filter((k) => present.has(k));
}

/** The layer an editor writes into: the one asked for when this layout has it, else the root (else the lowest). */
export function resolveTarget(layers: readonly ConfigLayer[], wanted: unknown): WritableConfigLayer {
    const targets = presentTargets(layers);
    if (typeof wanted === 'string' && (targets as string[]).includes(wanted)) { return wanted as WritableConfigLayer; }
    return targets.includes('root') ? 'root' : (targets[0] ?? 'root');
}

/** The layers' picker data: kind, label, file, and whether it is the target. */
export function layerChoices(layers: readonly ConfigLayer[], target: WritableConfigLayer): Array<{ kind: WritableConfigLayer; label: string; file?: string; target: boolean }> {
    const targets = presentTargets(layers);
    return layers.filter((l) => (targets as string[]).includes(l.kind)).map((l) => ({
        kind: l.kind as WritableConfigLayer, label: l.label, ...(l.file ? { file: l.file } : {}), target: l.kind === target,
    }));
}

/**
 * The working config: `effective` (the configuration as the extension reads
 * it) with each of `paths` replaced by the target layer's value where the
 * layer sets it.
 */
export function workingConfig<T>(effective: T, layers: readonly ConfigLayer[], target: WritableConfigLayer, paths: readonly (readonly string[])[]): T {
    let out = clone(effective as unknown as Json) as JsonObject;
    if (!isPlainObject(out)) { out = {}; }
    const layer = layers.find((l) => l.kind === target);
    for (const p of paths) {
        const own = layer ? valueAt(layer.content, p) : { set: false };
        if (own.set) { out = setAt(out, p, clone(own.value as Json)); }
    }
    return out as unknown as T;
}

/** The paths whose value differs between `before` and `after`, with the new value (undefined: removed). */
export function changedPaths(before: unknown, after: unknown, paths: readonly (readonly string[])[]): Array<{ path: string[]; value?: Json }> {
    const out: Array<{ path: string[]; value?: Json }> = [];
    for (const p of paths) {
        const b = valueAt(before as Json, p), a = valueAt(after as Json, p);
        if (JSON.stringify(b.set ? b.value : undefined) === JSON.stringify(a.set ? a.value : undefined)) { continue; }
        out.push(a.set ? { path: [...p], value: a.value } : { path: [...p] });
    }
    return out;
}

/** Write the changed paths into the target layer. Answers how many were written. */
export function writeChanges(access: LayerAccess, target: WritableConfigLayer, before: unknown, after: unknown, paths: readonly (readonly string[])[]): number {
    const changes = changedPaths(before, after, paths);
    for (const c of changes) {
        access.write(target, c.value === undefined ? { op: 'remove', path: c.path } : { op: 'set', path: c.path, value: c.value });
    }
    return changes.length;
}

/** Remove `paths` from the target layer: the inherited values come back. Answers whether the layer set any. */
export function removeFromLayer(access: LayerAccess, target: WritableConfigLayer, paths: readonly (readonly string[])[]): boolean {
    const layer = access.layers().find((l) => l.kind === target);
    let any = false;
    for (const p of paths) {
        if (layer && valueAt(layer.content, p).set) { access.write(target, { op: 'remove', path: [...p] }); any = true; }
    }
    return any;
}

/**
 * Where the list (or value) at `path` the editor shows comes from: the target
 * layer when it sets it, else the highest layer that sets it (inherited);
 * `overriddenBy`: a layer above that source that sets it too, so the
 * extension reads that layer's value instead (the shown one is hidden);
 * `targetSets`: the target layer sets it (Remove from the layer is offered).
 */
export function listSource(layers: readonly ConfigLayer[], target: WritableConfigLayer, path: readonly string[]): { source?: ConfigLayerKind; overriddenBy?: ConfigLayerKind; targetSets: boolean } {
    const setters = layers.filter((l) => valueAt(l.content, path).set).map((l) => l.kind);
    const targetSets = setters.includes(target);
    const source = targetSets ? target : setters[setters.length - 1];
    if (!source) { return { targetSets }; }
    const order = layers.map((l) => l.kind);
    const above = setters.filter((k) => order.indexOf(k) > order.indexOf(source));
    return { source, ...(above.length ? { overriddenBy: above[above.length - 1] } : {}), targetSets };
}

/** The effective configuration of the layers (lowest first), for a stand-in access in the tests. */
export function mergedLayers(layers: readonly ConfigLayer[]): JsonObject {
    return deepMerge(...layers.map((l) => l.content));
}

/** A layer's content with `edit` applied (the stand-in's write in the tests). */
export function applyToContent(content: JsonObject, edit: ConfigLayerEdit): JsonObject {
    if (edit.op === 'set') { return setAt(content, edit.path, edit.value as Json); }
    if (edit.op === 'remove') { return removeAt(content, edit.path); }
    return content;
}
