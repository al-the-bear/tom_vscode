/**
 * Which configuration keys an editor owns, and the check every other write of
 * the configuration editor goes through (media/configEditor, handlers/
 * configEditor-handler.ts).
 *
 * A key an editor owns (a template list, the Anthropic profiles, the
 * executables, …) is shown read-only in the configuration editor with an
 * **Open editor** button: that editor knows the structure of its entries, the
 * configuration editor does not. Every other write is checked against the
 * schema before it is written, so no write can leave the configuration in a
 * shape the extension cannot read. Pure: no vscode.
 *
 * An owner opens a page (`command` with `args`) or one of the shared
 * sub-editors (media/shared/configSubEditors.js) as an overlay of the
 * configuration editor (`overlay`), which saves the value of `path` into the
 * layer picked; a structure no specialised editor has gets the `structured`
 * overlay, driven by its schema.
 *
 * A key written to some layers only (the remote control: the user-global file alone) is refused in any other layer
 * ({@link checkConfigLayerWrite}).
 *
 * Not configuration keys, so not here: the timer schedule (the timed
 * requests store), Telegram and Chat questions (the quest's own files) are the
 * editor's settings kept elsewhere (configEditorState.ts
 * EXTERNAL_SETTINGS), edited in the same overlays and saved into their stores.
 */

import Ajv from 'ajv';

import { layerWriteRefusal, type WritableConfigLayer } from './configLayerModel';
import { isPlainObject } from './configLayers';

/** An editor that owns configuration keys, and how the configuration editor opens it. */
export interface ConfigKeyOwner {
    id: string;
    /** The editor's name, as the Open editor button's tooltip says it. */
    editor: string;
    /** The key paths it owns (a key at or below one of them, by whole segments). */
    prefixes: string[];
    /** The command that opens it (a page); absent for an overlay. */
    command?: string;
    /**
     * The command's arguments, the configuration editor's target layer given
     * (the editor starts on that layer). Plain data: posted to the page and
     * back, and checked against this registry before the command runs.
     */
    args?(layer: WritableConfigLayer): unknown[];
    /** The shared sub-editor the configuration editor opens as an overlay (`TomSubEditors.<overlay>`). */
    overlay?: SubEditorId;
    /** With `overlay`: the key path whose value the overlay edits and saves into the target layer. */
    path?: string[];
}

/** The shared sub-editors (media/shared/configSubEditors.js). */
export type SubEditorId = 'schedule' | 'executables' | 'binaryPath' | 'commandlines' | 'favorites' | 'llmConfigurations' | 'anthropicConfigurations' | 'telegram' | 'chatQuestions' | 'structured';

const templateEditor = (id: string, prefix: string, category: string): ConfigKeyOwner => ({
    id,
    editor: 'Prompt Template Editor',
    prefixes: [prefix],
    command: 'tomAi.editor.promptTemplates',
    args: (layer) => [{ category, layer }],
});
const overlay = (id: string, editor: string, sub: SubEditorId, path: string, prefixes: string[] = [path]): ConfigKeyOwner => ({
    id,
    editor,
    prefixes,
    overlay: sub,
    path: path.split('.'),
});
const structuredOverlay = (id: string, editor: string, path: string): ConfigKeyOwner => overlay(id, editor, 'structured', path);

/**
 * The owners: the specialised editors (pages), the Status Page's sub-editors
 * (overlays of the configuration editor, the same components the Status Page
 * shows), and the structured overlay for the structures no editor has.
 */
export const CONFIG_KEY_OWNERS: readonly ConfigKeyOwner[] = [
    // The Prompt Template Editor (globalTemplateEditor-handler.ts, CATEGORY_LABELS).
    templateEditor('anthropicProfiles', 'anthropic.profiles', 'anthropicProfiles'),
    templateEditor('anthropicUserMessage', 'anthropic.userMessageTemplates', 'anthropicUserMessage'),
    templateEditor('compactionTemplates', 'compaction.templates', 'compaction'),
    templateEditor('memoryExtractionTemplates', 'compaction.memoryExtractionTemplates', 'memoryExtraction'),
    templateEditor('transportRetryTemplates', 'anthropic.transportRetry.templates', 'transportRetry'),
    templateEditor('interactiveQuestions', 'anthropic.interactiveQuestionsTemplates', 'interactiveQuestions'),
    templateEditor('assistPromptTemplates', 'assistPrompts.templates', 'assistPrompts'),
    templateEditor('todoDoneNotification', 'todoPanel.doneNotificationTemplate', 'todoDoneNotification'),
    // The Process Template Editor.
    { id: 'processTemplates', editor: 'Process Template Editor', prefixes: ['processActionTemplates'], command: 'tomAi.editor.processTemplates', args: (layer) => ['proceed', { layer }] },
    // The Anthropic configurations: the fields of the former Status Page wizard, as an overlay.
    overlay('anthropicConfigurations', 'Anthropic configurations editor', 'anthropicConfigurations', 'anthropic.configurations'),
    // The Status Page's sub-editors, as overlays.
    overlay('executables', 'Executables editor', 'executables', 'bridge.executables'),
    overlay('binaryPath', 'Binary path editor', 'binaryPath', 'bridge.binaryPath'),
    overlay('commandlines', 'Commandlines editor', 'commandlines', 'commandlines'),
    overlay('favorites', 'Favorites editor', 'favorites', 'favorites'),
    overlay('llmConfigurations', 'LLM Configurations editor', 'llmConfigurations', 'localLlm.configurations'),
    // The older place of the Telegram settings: Telegram is edited in the quest's files (a setting kept elsewhere).
    { id: 'telegram', editor: 'Telegram editor', prefixes: ['aiConversation'], overlay: 'telegram' },
    // The structures no specialised editor has: the structured overlay.
    structuredOverlay('modelPrices', 'Model prices editor', 'anthropic.modelPrices'),
    structuredOverlay('externalApplications', 'External applications editor', 'externalApplications.mappings'),
    structuredOverlay('bridgeProfiles', 'Bridge profiles editor', 'bridge.profiles'),
    structuredOverlay('columnLabels', 'Column labels editor', 'issuePanels.common.columnLabels'),
    structuredOverlay('stateMachines', 'State machines editor', 'stateMachines'),
    structuredOverlay('editorListOrder', 'Editor list order editor', 'editorListOrder'),
    structuredOverlay('commandlinePostActions', 'Commandline post-actions editor', 'commandlinePostActions'),
];

function covers(prefix: string, key: string): boolean {
    return key === prefix || key.startsWith(`${prefix}.`);
}

/** The editor that owns key path `path` (the longest prefix), else undefined. */
export function ownerOf(path: readonly string[], owners: readonly ConfigKeyOwner[] = CONFIG_KEY_OWNERS): ConfigKeyOwner | undefined {
    const key = path.join('.');
    let best: { owner: ConfigKeyOwner; length: number } | undefined;
    for (const owner of owners) {
        for (const p of owner.prefixes) {
            if (covers(p, key) && (!best || p.length > best.length)) { best = { owner, length: p.length }; }
        }
    }
    return best?.owner;
}

/** Whether `command` with `args` is what an owner opens (the page asks for it; the host trusts only these). */
export function isOwnerCommand(command: string, args: unknown, layer: WritableConfigLayer): boolean {
    const wanted = JSON.stringify(args ?? []);
    return CONFIG_KEY_OWNERS.some((o) => !!o.command && o.command === command && JSON.stringify(o.args?.(layer) ?? []) === wanted);
}

/** The owner `id` when it is an overlay writing a key path (the page's save names it; the host trusts only these). */
export function overlayOwner(id: unknown): (ConfigKeyOwner & { overlay: SubEditorId; path: string[] }) | undefined {
    const o = CONFIG_KEY_OWNERS.find((x) => x.id === id);
    return o?.overlay && o.path ? o as ConfigKeyOwner & { overlay: SubEditorId; path: string[] } : undefined;
}

/**
 * The schema of `path` with every `$ref` resolved in place (to `depth`
 * levels), for the structured overlay's fields; undefined when the schema
 * has no place for it.
 */
export function resolvedSchemaAt(schema: unknown, path: readonly string[], depth = 8): unknown {
    const place = schemaPlaceOf(schema, path);
    if ('refused' in place) { return undefined; }
    const root = isPlainObject(schema) ? schema as SchemaNode : {};
    const inline = (node: unknown, d: number): unknown => {
        const n = resolve(node, root);
        if (!n || d <= 0) { return n; }
        const out: Record<string, unknown> = {};
        for (const [k, v] of Object.entries(n)) {
            if (k === '$ref') { continue; }
            if (k === 'properties' && isPlainObject(v)) {
                out[k] = Object.fromEntries(Object.entries(v).map(([pk, pv]) => [pk, inline(pv, d - 1)]));
            } else if ((k === 'items' || k === 'additionalProperties') && isPlainObject(v)) {
                out[k] = inline(v, d - 1);
            } else {
                out[k] = v;
            }
        }
        return out;
    };
    return inline(place.node, depth);
}

// ── The schema check ──────────────────────────────────────────────────────

type SchemaNode = Record<string, unknown> & { properties?: Record<string, SchemaNode>; additionalProperties?: unknown; $ref?: string; type?: unknown; items?: unknown };

function resolve(node: unknown, root: SchemaNode): SchemaNode | undefined {
    let cur = isPlainObject(node) ? node as SchemaNode : undefined;
    for (let i = 0; cur?.$ref && i < 10; i++) {
        const ref = cur.$ref;
        if (!ref.startsWith('#/')) { return cur; }
        let target: unknown = root;
        for (const seg of ref.slice(2).split('/')) { target = isPlainObject(target) ? (target as Record<string, unknown>)[seg] : undefined; }
        cur = isPlainObject(target) ? target as SchemaNode : undefined;
    }
    return cur;
}

/** Where `path` is in the schema: its node, or why the schema has no place for it. */
export function schemaPlaceOf(schema: unknown, path: readonly string[]): { node: SchemaNode } | { refused: string } {
    const root = isPlainObject(schema) ? schema as SchemaNode : {};
    let node = resolve(root, root);
    for (let i = 0; i < path.length; i++) {
        const seg = path[i];
        const here = path.slice(0, i).join('.') || 'the configuration';
        const next = node?.properties?.[seg] ?? (isPlainObject(node?.additionalProperties) ? node?.additionalProperties : undefined);
        if (!next) {
            if (node?.additionalProperties === false) { return { refused: `${here} has no property "${seg}"` }; }
            return { refused: `${path.join('.')} is not in the schema: the extension does not read it (it can only be removed)` };
        }
        node = resolve(next, root);
    }
    return node ? { node } : { refused: `${path.join('.')} is not in the schema` };
}

function nodeType(node: SchemaNode): string | undefined {
    if (typeof node.type === 'string') { return node.type; }
    if (Array.isArray(node.type)) { return (node.type as unknown[]).find((t) => t !== 'null') as string | undefined; }
    if (node.properties) { return 'object'; }
    return undefined;
}

/**
 * Whether the value at `path` is a structure — an object (a map or a group of
 * keys) or an array of objects — that a row may not edit as free JSON: its
 * owner's editor (or cfged3's structured overlay) edits it.
 */
export function isStructuredKey(schema: unknown, path: readonly string[]): boolean {
    const place = schemaPlaceOf(schema, path);
    if ('refused' in place) { return false; }
    const root = isPlainObject(schema) ? schema as SchemaNode : {};
    const t = nodeType(place.node);
    if (t === 'object') { return true; }
    if (t === 'array') {
        const items = resolve(place.node.items, root);
        return !!items && (nodeType(items) === 'object' || nodeType(items) === 'array');
    }
    return false;
}

const ajv = new Ajv({ allErrors: false, strict: false, validateFormats: false });

/**
 * Check a write of `value` at `path` against the schema: the place exists
 * (an object with `additionalProperties: false` takes no unknown property)
 * and the value fits its schema — type, enum, pattern, minimum / maximum,
 * required properties, no unknown property, array items. Undefined: fine;
 * else the reason it is refused.
 */
export function checkConfigWrite(schema: unknown, path: readonly string[], value: unknown): string | undefined {
    const place = schemaPlaceOf(schema, path);
    if ('refused' in place) { return place.refused; }
    const root = isPlainObject(schema) ? schema as SchemaNode : {};
    // The sub-schema with the root's definitions, so its $refs resolve.
    const { $id: _id, $schema: _s, ...node } = place.node;
    const validate = ajv.compile({ ...node, ...(root.definitions ? { definitions: root.definitions } : {}) });
    if (validate(value)) { return undefined; }
    const err = validate.errors?.[0];
    if (!err) { return `${path.join('.')}: not a valid value`; }
    const where = path.join('.') + (err.instancePath ? err.instancePath.replace(/\//g, '.') : '');
    const params = err.params as Record<string, unknown>;
    const detail = err.keyword === 'additionalProperties' ? ` ("${String(params.additionalProperty)}")`
        : err.keyword === 'enum' ? ` (${(params.allowedValues as unknown[]).map((v) => JSON.stringify(v)).join(', ')})`
            : '';
    return `${where}: ${err.message ?? 'not valid'}${detail}`;
}

/**
 * Check a write of `value` at `path` into `layer`: the layers the key may go to (configLayerModel.ts
 * `layerWriteRefusal`: a `remoteControl` key only into the user-global file), then the schema
 * ({@link checkConfigWrite}). Undefined: fine; else the reason it is refused.
 */
export function checkConfigLayerWrite(schema: unknown, layer: string, path: readonly string[], value: unknown): string | undefined {
    return layerWriteRefusal(layer, path) ?? checkConfigWrite(schema, path, value);
}
