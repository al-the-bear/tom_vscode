/**
 * A process definition's general settings and its guidelines per process type (collab_execution part categories,
 * BP-1): the switches of the built-in mechanisms a process sets while one of its items runs in a run (applied at run
 * level and restored when the process ends — the runtime is elsewhere), and the aspect choices its prompts get per
 * process type. Here: the one table of the known switches, which later parts extend, and the checks the process
 * validator runs over both keys. Pure.
 */

import { isAspectName, parseAspectValue, ASPECT_REMOVE, type AspectChoiceValue, type AspectSection } from './aspectGuidelines';
import { aspectChoiceProblems } from './aspectChoices';

/** One switch's values. */
export type ProcessSettingSpec =
    | { kind: 'enum'; values: readonly string[]; description: string }
    | { kind: 'boolean'; description: string }
    /** A whole number of minutes, `0` off. */
    | { kind: 'minutes'; description: string }
    /** A map of named switches. */
    | { kind: 'group'; keys: Readonly<Record<string, ProcessSettingSpec>>; description: string }
    /** A map whose keys match `key` (described by `keyText`), each holding `value`. */
    | { kind: 'map'; key: RegExp; keyText: string; value: ProcessSettingSpec; description: string };

/**
 * The what-changed triggers (services/whatChanged.ts `WhatChangedTrigger`) with the master switch `enabled`; a test
 * keeps the two lists equal.
 */
export const WHAT_CHANGED_SWITCHES: readonly string[] = ['enabled', 'finishedTodo', 'finishedGroup', 'releasePhaseFinished', 'releaseTagged', 'merge'];

/** The known switches: a key of `settings` and its values. */
export const PROCESS_SETTINGS: Readonly<Record<string, ProcessSettingSpec>> = {
    review: {
        kind: 'enum', values: ['review', 'no_review', 'default'],
        description: 'the review todo of a group: review, no_review (the process has its own review step) or default (the run\'s setting)',
    },
    leases: { kind: 'enum', values: ['on', 'off'], description: 'claiming leases automatically; off still checks and waits' },
    deputy: { kind: 'enum', values: ['user'], description: 'the deputy setting (07_cex4): `user` — every ask an agent of its items raises waits for the user; no deputy answers it' },
    branches: {
        kind: 'group', description: 'the release branch\'s mechanisms',
        keys: { autoMerge: { kind: 'boolean', description: 'the automatically appended merge todo or item' } },
    },
    releaseMaster: {
        kind: 'group', description: 'the release run\'s release_master',
        keys: { quietCheckMinutes: { kind: 'minutes', description: 'the interval of its quiet check, 0 off' } },
    },
    whatChanged: {
        kind: 'group', description: 'the what-changed prompts to the quest keeper: the master switch and one per trigger',
        keys: Object.fromEntries(WHAT_CHANGED_SWITCHES.map((k) => [k, { kind: 'boolean', description: k === 'enabled' ? 'every trigger' : `the trigger ${k}` } as ProcessSettingSpec])),
    },
    heartbeat: {
        kind: 'map', key: /^([01]\d|2[0-3]):[0-5]\d$/, keyText: 'an entry\'s time, HH:MM', description: 'the quest keeper\'s heartbeat entries, enabled or not',
        value: { kind: 'boolean', description: 'the entry enabled' },
    },
};

/** What a process may want to switch but has no switch, with why (the validator answers it). */
const NO_SWITCH: ReadonlyMap<string, string> = new Map([
    ['revisioning_mode', 'the revisioning mode is no setting: the process declares it in its top-level `revisioning_mode`'],
    ['revisioningMode', 'the revisioning mode is no setting: the process declares it in its top-level `revisioning_mode`'],
    ['branches.create', 'branch and worktree creation has no switch: a process that wants no branches is a `main` process'],
    ['branches.worktrees', 'branch and worktree creation has no switch: a process that wants no branches is a `main` process'],
    ['phaseHold', 'the phase hold has no switch: Proceed, by hand, is the way past it'],
]);

export interface SettingProblem { path: string; message: string }

const isMap = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);

function checkValue(spec: ProcessSettingSpec, value: unknown, at: string, out: SettingProblem[]): void {
    switch (spec.kind) {
        case 'enum':
            if (typeof value !== 'string' || !spec.values.includes(value)) { out.push({ path: at, message: `one of ${spec.values.join(', ')}` }); }
            return;
        case 'boolean':
            if (typeof value !== 'boolean') { out.push({ path: at, message: 'true or false' }); }
            return;
        case 'minutes':
            if (!Number.isInteger(value) || (value as number) < 0) { out.push({ path: at, message: 'a whole number of minutes, 0 off' }); }
            return;
        case 'group':
            if (!isMap(value)) { out.push({ path: at, message: `a map of ${Object.keys(spec.keys).join(', ')}` }); return; }
            for (const [key, v] of Object.entries(value)) {
                const sub = spec.keys[key];
                const subAt = `${at}.${key}`;
                if (!sub) { out.push({ path: subAt, message: noSwitch(subAt.replace(/^settings\./, '')) ?? `no switch "${key}" (known: ${Object.keys(spec.keys).join(', ')})` }); continue; }
                checkValue(sub, v, subAt, out);
            }
            return;
        case 'map':
            if (!isMap(value)) { out.push({ path: at, message: `a map of ${spec.keyText} → its value` }); return; }
            for (const [key, v] of Object.entries(value)) {
                if (!spec.key.test(key)) { out.push({ path: `${at}.${key}`, message: `the key is ${spec.keyText}` }); continue; }
                checkValue(spec.value, v, `${at}.${key}`, out);
            }
            return;
    }
}

function noSwitch(path: string): string | undefined {
    return NO_SWITCH.get(path);
}

/** The problems of a definition's `settings` (path from `settings`); [] when it is fine or unset. */
export function processSettingsProblems(value: unknown): SettingProblem[] {
    if (value === undefined) { return []; }
    if (!isMap(value)) { return [{ path: 'settings', message: `a map of the switches ${Object.keys(PROCESS_SETTINGS).join(', ')}` }]; }
    const out: SettingProblem[] = [];
    for (const [key, v] of Object.entries(value)) {
        const spec = PROCESS_SETTINGS[key];
        const at = `settings.${key}`;
        if (!spec) { out.push({ path: at, message: noSwitch(key) ?? `no switch "${key}" (known: ${Object.keys(PROCESS_SETTINGS).join(', ')})` }); continue; }
        checkValue(spec, v, at, out);
    }
    return out;
}

/** A process's general settings, as the definition holds them. */
export interface ProcessSettings {
    review?: 'review' | 'no_review' | 'default';
    leases?: 'on' | 'off';
    /** The asks of its items' agents wait for the user, whatever the deputy setting says (07_cex4). */
    deputy?: 'user';
    branches?: { autoMerge?: boolean };
    releaseMaster?: { quietCheckMinutes?: number };
    whatChanged?: Partial<Record<string, boolean>>;
    /** Heartbeat entry time (HH:MM) → enabled. */
    heartbeat?: Record<string, boolean>;
}

// ---------------------------------------------------------------- guidelines per process type

/** The process types a definition's `guidelines` names (a release-todo process is `release`). */
export const GUIDELINE_PROCESS_TYPES = ['release', 'group', 'todo', 'prompt'] as const;
export type GuidelineProcessType = typeof GUIDELINE_PROCESS_TYPES[number];

/** Per process type, an aspect map in the level format (a choice, a list, a `+` list, `remove`). */
export type ProcessGuidelines = Partial<Record<GuidelineProcessType, Record<string, AspectChoiceValue>>>;

/**
 * The aspects only the extension sets (a commit group's aspects and the like); a process may not choose them. The
 * list is filled when those aspects come; until then none is.
 */
export const EXTENSION_SET_ASPECTS: ReadonlySet<string> = new Set<string>();

/** Whether only the extension sets `aspect`. */
export function isExtensionSetAspect(aspect: string): boolean {
    return EXTENSION_SET_ASPECTS.has(aspect);
}

export interface GuidelinesCheckOptions {
    /** The aspect store's sections: aspect and choice names are checked against them. Unset: only the form. */
    sections?: readonly AspectSection[];
    /** Default {@link isExtensionSetAspect}. */
    extensionSet?: (aspect: string) => boolean;
}

/** The problems of a definition's `guidelines` (path from `guidelines`); [] when it is fine or unset. */
export function processGuidelinesProblems(value: unknown, opts: GuidelinesCheckOptions = {}): SettingProblem[] {
    if (value === undefined) { return []; }
    const types = GUIDELINE_PROCESS_TYPES.join(', ');
    if (!isMap(value)) { return [{ path: 'guidelines', message: `a map of process type (${types}) → aspect choices` }]; }
    const extensionSet = opts.extensionSet ?? isExtensionSetAspect;
    const out: SettingProblem[] = [];
    for (const [type, choices] of Object.entries(value)) {
        const at = `guidelines.${type}`;
        if (!(GUIDELINE_PROCESS_TYPES as readonly string[]).includes(type)) { out.push({ path: at, message: `no process type "${type}" (${types})` }); continue; }
        if (!isMap(choices)) { out.push({ path: at, message: `a map of aspect → a choice, a list of choices (all with "+" to add) or "${ASPECT_REMOVE}"` }); continue; }
        for (const [aspect, v] of Object.entries(choices)) {
            if (extensionSet(aspect)) { out.push({ path: `${at}.${aspect}`, message: `the aspect "${aspect}" is set by the extension, not by a process` }); }
            else if (!opts.sections && (!isAspectName(aspect) || !parseAspectValue(v))) {
                out.push({ path: `${at}.${aspect}`, message: `an aspect name mapped to a choice, a list of choices (all with "+" to add) or "${ASPECT_REMOVE}"` });
            }
        }
        if (opts.sections) {
            const own = Object.fromEntries(Object.entries(choices).filter(([a]) => !extensionSet(a)));
            for (const p of aspectChoiceProblems(own, opts.sections)) { out.push({ path: `${at}.${p.aspect}`, message: p.message }); }
        }
    }
    return out;
}

// ---- the switches while a process item runs (04_cex7, services/processSettingsRuntime.ts) -------------------------

/** The switches, as paths into `settings`; a group with one mechanism (`whatChanged`) or a map (`heartbeat`) is one switch. */
export const PROCESS_SETTING_SWITCHES: readonly string[] = ['review', 'leases', 'deputy', 'branches.autoMerge', 'releaseMaster.quietCheckMinutes', 'whatChanged', 'heartbeat'];


/** The value at switch `path` of `settings`, undefined when unset. */
export function switchValue(settings: Record<string, unknown> | undefined, path: string): unknown {
    let node: unknown = settings;
    for (const part of path.split('.')) {
        if (!isMap(node)) { return undefined; }
        node = node[part];
    }
    return node;
}

/** The switches `settings` sets, with their values, in the table's order. */
export function settingSwitches(settings: Record<string, unknown> | undefined): Array<{ path: string; value: unknown }> {
    return PROCESS_SETTING_SWITCHES.map((path) => ({ path, value: switchValue(settings, path) })).filter((s) => s.value !== undefined);
}

/** A switch's value as one short phrase: `no_review`, `off`, `on`, `15 min`, `finishedTodo off`. */
function phrase(value: unknown): string {
    if (typeof value === 'boolean') { return value ? 'on' : 'off'; }
    if (typeof value === 'number') { return value === 0 ? 'off' : `${value} min`; }
    if (isMap(value)) { return Object.entries(value).map(([k, v]) => `${k} ${phrase(v)}`).join(', '); }
    return String(value);
}

/** The settings as the item's header shows them: `review no_review, leases off, whatChanged: finishedTodo off`. */
export function describeSettings(settings: Record<string, unknown> | undefined): string {
    return settingSwitches(settings).map(({ path, value }) => (isMap(value) ? `${path}: ${phrase(value)}` : `${path} ${phrase(value)}`)).join(', ');
}

