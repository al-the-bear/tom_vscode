/**
 * The remote control's settings: the section `remoteControl` of the Tom AI configuration, read from the user-global
 * layer only (`~/.tom/vscode/tom_vscode_extension.user.yaml`), so every window of the machine reads one value and
 * agrees on the master (the idea remote_control, part-settings).
 *
 * - {@link REMOTE_CONTROL_DEFAULTS}: the compiled defaults of the section's keys.
 * - {@link resolveRemoteControlSettings}: the user-global value resolved against the defaults, with every problem a
 *   hand-edited value has (an invalid port, a malformed range, an unknown push kind, an empty contact while push is
 *   on, …). A key whose value is refused falls back to its default; a key without a default stays unset.
 * - {@link remoteKeysOutsideUserGlobal}: the `remoteControl` keys another layer sets — ignored, and named under the
 *   Status Page's Configuration Errors.
 * - {@link isRemoteMasterQuest}, {@link remoteSettingsFromMessage} (the card's form payload in the stored shape).
 *
 * The layer rule itself — a `remoteControl` key is written to the user-global layer only — is the layer model's
 * (utils/configLayerModel.ts `layerWriteRefusal`). Pure and vscode-free. Tested in
 * `__tests__/remoteControlSettings.test.ts`.
 */

import { invalidCidrs } from './cidr';
import { isPlainObject } from './configLayers';
import type { ConfigLayer, ConfigLayerKind } from './configLayerModel';
import type { RemoteControlConfig, RemotePushKind, ResolvedRemoteControlSettings } from './sendToChatConfig';

/** The configuration section. */
export const REMOTE_CONTROL_SECTION = 'remoteControl';

/** The lowest and highest port: port + 1 is the plain route that serves the certificate authority. */
export const REMOTE_PORT_MIN = 1024;
export const REMOTE_PORT_MAX = 65534;

/** The push kinds, with their default (on: what waits for you; off: the rest). */
export const REMOTE_PUSH_KIND_DEFAULTS: Readonly<Record<RemotePushKind, boolean>> = {
    question: true,
    mdBrowser: true,
    processDecision: true,
    decisionTodo: true,
    attention: true,
    failed: true,
    checkpoint: true,
    queueHeld: false,
    answer: false,
    message: false,
    runFinished: false,
};

export const REMOTE_PUSH_KINDS = Object.keys(REMOTE_PUSH_KIND_DEFAULTS) as RemotePushKind[];

/** The compiled defaults of every key (`masterQuest` and `push.contact` have none). */
export const REMOTE_CONTROL_DEFAULTS: Readonly<ResolvedRemoteControlSettings> = Object.freeze({
    enabled: false,
    startOnStartup: true,
    port: 19400,
    localNetwork: true,
    lanRanges: ['192.168.0.0/16', '172.16.0.0/12', '10.0.0.0/8'],
    vpnRanges: ['10.8.0.0/16'],
    push: { enabled: true, events: { ...REMOTE_PUSH_KIND_DEFAULTS } },
});

/** Every key of the section, as `remoteControl.<key>` paths below the section. */
export const REMOTE_CONTROL_KEYS = [
    'enabled', 'startOnStartup', 'masterQuest', 'port', 'localNetwork', 'lanRanges', 'vpnRanges',
    'push.enabled', 'push.events', 'push.contact',
] as const;

/** A quest id as the master names it (a quest folder name). */
export const REMOTE_MASTER_QUEST_PATTERN = /^[A-Za-z0-9][A-Za-z0-9_.-]*$/;

/** A contact address Apple's push service accepts: something `@` something. */
export const REMOTE_PUSH_CONTACT_PATTERN = /^[^@\s]+@[^@\s]+$/;

/** One problem of a hand-edited value: the key (`remoteControl.port`) and what is wrong, with what is used instead. */
export interface RemoteSettingsProblem {
    key: string;
    message: string;
}

export interface ResolvedRemoteControl {
    settings: ResolvedRemoteControlSettings;
    problems: RemoteSettingsProblem[];
}

const clone = <T>(value: T): T => JSON.parse(JSON.stringify(value)) as T;
const keyOf = (path: string): string => `${REMOTE_CONTROL_SECTION}.${path}`;
const shown = (value: unknown): string => JSON.stringify(value) ?? String(value);

/**
 * The user-global `remoteControl` value resolved against the defaults (see the module comment). `value` is what the
 * user-global layer sets at `remoteControl` (undefined when it sets nothing).
 */
export function resolveRemoteControlSettings(value: unknown): ResolvedRemoteControl {
    const settings = clone(REMOTE_CONTROL_DEFAULTS) as ResolvedRemoteControlSettings;
    const problems: RemoteSettingsProblem[] = [];
    const problem = (path: string, message: string): void => { problems.push({ key: keyOf(path), message }); };
    if (value === undefined || value === null) { return { settings, problems }; }
    if (!isPlainObject(value)) {
        problems.push({ key: REMOTE_CONTROL_SECTION, message: `is ${shown(value)}, not a section of keys: every key takes its default` });
        return { settings, problems };
    }
    const raw = value as Record<string, unknown>;
    const known = new Set(['enabled', 'startOnStartup', 'masterQuest', 'port', 'localNetwork', 'lanRanges', 'vpnRanges', 'push']);
    for (const k of Object.keys(raw)) {
        if (!known.has(k)) { problem(k, 'is no key of the remote control: ignored'); }
    }
    const bool = (k: 'enabled' | 'startOnStartup' | 'localNetwork'): void => {
        if (raw[k] === undefined) { return; }
        if (typeof raw[k] === 'boolean') { settings[k] = raw[k] as boolean; return; }
        problem(k, `is ${shown(raw[k])}, not true or false: the default ${String(settings[k])} is used`);
    };
    bool('enabled');
    bool('startOnStartup');
    bool('localNetwork');
    if (raw.masterQuest !== undefined) {
        if (typeof raw.masterQuest === 'string' && REMOTE_MASTER_QUEST_PATTERN.test(raw.masterQuest.trim())) {
            settings.masterQuest = raw.masterQuest.trim();
        } else if (!(typeof raw.masterQuest === 'string' && !raw.masterQuest.trim())) {
            problem('masterQuest', `is ${shown(raw.masterQuest)}, not a quest id: no master is set`);
        }
    }
    if (raw.port !== undefined) {
        const p = raw.port;
        if (typeof p === 'number' && Number.isInteger(p) && p >= REMOTE_PORT_MIN && p <= REMOTE_PORT_MAX) {
            settings.port = p;
        } else {
            problem('port', `is ${shown(p)}, not a port from ${REMOTE_PORT_MIN} to ${REMOTE_PORT_MAX} (port + 1 serves the certificate authority): the default ${settings.port} is used`);
        }
    }
    for (const k of ['lanRanges', 'vpnRanges'] as const) {
        const r = raw[k];
        if (r === undefined) { continue; }
        if (!Array.isArray(r) || !r.every((x) => typeof x === 'string')) {
            problem(k, `is ${shown(r)}, not a list of CIDR ranges: the default ${settings[k].join(', ')} is used`);
            continue;
        }
        const bad = invalidCidrs(r as string[]);
        if (bad.length) {
            problem(k, `${bad.map((b) => `"${b}"`).join(', ')} ${bad.length === 1 ? 'is no CIDR range' : 'are no CIDR ranges'}: the default ${settings[k].join(', ')} is used`);
            continue;
        }
        settings[k] = (r as string[]).map((x) => x.trim());
    }
    resolvePush(raw.push, settings, problem);
    return { settings, problems };
}

function resolvePush(push: unknown, settings: ResolvedRemoteControlSettings, problem: (path: string, message: string) => void): void {
    if (push !== undefined) {
        if (!isPlainObject(push)) {
            problem('push', `is ${shown(push)}, not a section of keys: the push settings take their defaults`);
        } else {
            const p = push as Record<string, unknown>;
            for (const k of Object.keys(p)) {
                if (!['enabled', 'events', 'contact'].includes(k)) { problem(`push.${k}`, 'is no key of the push settings: ignored'); }
            }
            if (p.enabled !== undefined) {
                if (typeof p.enabled === 'boolean') { settings.push.enabled = p.enabled; } else {
                    problem('push.enabled', `is ${shown(p.enabled)}, not true or false: the default true is used`);
                }
            }
            if (p.events !== undefined) {
                if (!isPlainObject(p.events)) {
                    problem('push.events', `is ${shown(p.events)}, not a map from push kind to true or false: every kind takes its default`);
                } else {
                    for (const [kind, on] of Object.entries(p.events as Record<string, unknown>)) {
                        if (!(REMOTE_PUSH_KINDS as string[]).includes(kind)) {
                            problem(`push.events.${kind}`, `is no push kind (${REMOTE_PUSH_KINDS.join(', ')}): ignored`);
                        } else if (typeof on !== 'boolean') {
                            problem(`push.events.${kind}`, `is ${shown(on)}, not true or false: its default ${String(REMOTE_PUSH_KIND_DEFAULTS[kind as RemotePushKind])} is used`);
                        } else {
                            settings.push.events[kind as RemotePushKind] = on;
                        }
                    }
                }
            }
            if (p.contact !== undefined) {
                if (typeof p.contact === 'string' && REMOTE_PUSH_CONTACT_PATTERN.test(p.contact.trim())) {
                    settings.push.contact = p.contact.trim();
                } else if (!(typeof p.contact === 'string' && !p.contact.trim())) {
                    problem('push.contact', `is ${shown(p.contact)}, not an e-mail address: no contact is set`);
                }
            }
        }
    }
    if (settings.push.enabled && !settings.push.contact) {
        problem('push.contact', 'is empty while push is on: no push is sent until a contact address is set (Apple\'s push service requires one)');
    }
}

/** How a layer is named in a Configuration Errors line. */
const LAYER_PHRASE: Readonly<Partial<Record<ConfigLayerKind, string>>> = {
    root: 'the root\'s file',
    workspace: 'the workspace folder\'s file',
    quest: 'the quest\'s file',
    questHost: 'this host\'s quest file',
    settings: 'the VS Code settings',
};

/** A `remoteControl` key another layer sets. */
export interface RemoteKeyOutsideUserGlobal {
    layer: ConfigLayerKind;
    /** `remoteControl.port`. */
    key: string;
    file?: string;
    /** The Configuration Errors line. */
    message: string;
}

/** The key paths below `prefix` a value sets (an array or a scalar is one key). */
function leafKeys(value: unknown, prefix: string): string[] {
    if (!isPlainObject(value) || !Object.keys(value).length) { return [prefix]; }
    return Object.entries(value as Record<string, unknown>).flatMap(([k, v]) => leafKeys(v, `${prefix}.${k}`));
}

/** The `remoteControl` keys set in any layer but the user-global one (and the compiled defaults): all ignored. */
export function remoteKeysOutsideUserGlobal(layers: readonly ConfigLayer[]): RemoteKeyOutsideUserGlobal[] {
    const out: RemoteKeyOutsideUserGlobal[] = [];
    for (const l of layers) {
        if (l.kind === 'userGlobal' || l.kind === 'defaults') { continue; }
        const value = l.content[REMOTE_CONTROL_SECTION];
        if (value === undefined) { continue; }
        for (const key of leafKeys(value, REMOTE_CONTROL_SECTION)) {
            out.push({
                layer: l.kind,
                key,
                ...(l.file ? { file: l.file } : {}),
                message: `${key} in ${LAYER_PHRASE[l.kind] ?? l.label} is ignored: the remote control is set up in the user-global file only`,
            });
        }
    }
    return out;
}

/** What the user-global layer sets at `remoteControl` (undefined when it has no such layer or key). */
export function userGlobalRemoteControl(layers: readonly ConfigLayer[]): unknown {
    return layers.find((l) => l.kind === 'userGlobal')?.content[REMOTE_CONTROL_SECTION];
}

/** Whether `quest` is the master quest the settings name. */
export function isRemoteMasterQuest(settings: Pick<ResolvedRemoteControlSettings, 'masterQuest'>, quest: string | undefined): boolean {
    return !!settings.masterQuest && !!quest && settings.masterQuest === quest;
}

/** A form field read by its dotted name (`push.contact`) or nested (`{push: {contact}}`). */
function field(fields: Record<string, unknown>, path: string): unknown {
    if (path in fields) { return fields[path]; }
    let cur: unknown = fields;
    for (const seg of path.split('.')) {
        if (!isPlainObject(cur)) { return undefined; }
        cur = (cur as Record<string, unknown>)[seg];
    }
    return cur;
}

const asBool = (v: unknown): boolean | undefined => (typeof v === 'boolean' ? v : v === 'true' || v === 'on' ? true : v === 'false' || v === 'off' ? false : undefined);
const asText = (v: unknown): string | undefined => (typeof v === 'string' && v.trim() ? v.trim() : undefined);
const asRanges = (v: unknown): string[] | undefined => {
    const list = Array.isArray(v) ? v.map(String) : typeof v === 'string' ? v.split(/[\s,;]+/) : undefined;
    return list?.map((x) => x.trim()).filter(Boolean);
};

/**
 * The settings form's payload (the card's Save: dotted or nested field names; texts from inputs, a port as text, the
 * ranges as a comma- or line-separated text) in the stored shape of the section (a port that is no number becomes NaN,
 * which the schema check refuses). Empty fields are left out (the key
 * then takes its default); the values are not checked here — the save checks them against the schema.
 */
export function remoteSettingsFromMessage(fields: Record<string, unknown>): RemoteControlConfig {
    const out: RemoteControlConfig = {};
    for (const k of ['enabled', 'startOnStartup', 'localNetwork'] as const) {
        const b = asBool(field(fields, k));
        if (b !== undefined) { out[k] = b; }
    }
    const master = asText(field(fields, 'masterQuest'));
    if (master) { out.masterQuest = master; }
    const port = field(fields, 'port');
    const portText = typeof port === 'number' ? String(port) : asText(port);
    if (portText !== undefined) { out.port = Number(portText); }
    for (const k of ['lanRanges', 'vpnRanges'] as const) {
        const r = asRanges(field(fields, k));
        if (r !== undefined) { out[k] = r; }
    }
    const push: NonNullable<RemoteControlConfig['push']> = {};
    const pushOn = asBool(field(fields, 'push.enabled'));
    if (pushOn !== undefined) { push.enabled = pushOn; }
    const contact = asText(field(fields, 'push.contact'));
    if (contact) { push.contact = contact; }
    const events: Partial<Record<RemotePushKind, boolean>> = {};
    for (const kind of REMOTE_PUSH_KINDS) {
        const on = asBool(field(fields, `push.events.${kind}`));
        if (on !== undefined) { events[kind] = on; }
    }
    if (Object.keys(events).length) { push.events = events; }
    if (Object.keys(push).length) { out.push = push; }
    return out;
}

/** What a save of the card's settings form does: the value to write, or the problems that refuse it. */
export type RemoteControlSavePlan =
    | { ok: true; value: RemoteControlConfig; portChanged: boolean }
    | { ok: false; problems: string[] };

/**
 * Check the card form's value (in the stored shape, {@link remoteSettingsFromMessage}) before it is written to the
 * user-global layer: refused with every problem a resolve finds (an invalid port, a malformed range, …), except the
 * reminder that push needs a contact address, which is a state, not an error. `portChanged` asks for the warning
 * first: every installed home-screen app and push subscription belongs to the old port.
 */
export function planRemoteControlSave(value: RemoteControlConfig, current: Pick<ResolvedRemoteControlSettings, 'port'>): RemoteControlSavePlan {
    const problems = resolveRemoteControlSettings(value).problems
        .filter((p) => !(p.key === `${REMOTE_CONTROL_SECTION}.push.contact` && /is empty while push is on/.test(p.message)))
        .map((p) => `${p.key} ${p.message}`);
    if (problems.length) { return { ok: false, problems }; }
    const port = value.port ?? REMOTE_CONTROL_DEFAULTS.port;
    return { ok: true, value, portChanged: port !== current.port };
}
