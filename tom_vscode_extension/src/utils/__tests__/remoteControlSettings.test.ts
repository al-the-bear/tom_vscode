/* eslint-disable @typescript-eslint/naming-convention -- the settings form posts dotted field names (`push.contact`) */
/**
 * The remote control's settings (src/utils/remoteControlSettings.ts) and the layer rule behind them
 * (src/utils/configLayerModel.ts `layerWriteRefusal`), against the schema (src/config/tom_vscode_extension.schema.json).
 *
 *   RCS-1 the defaults: nothing set gives the compiled defaults, no problem but the missing contact while push is on;
 *         the schema's defaults agree, and the schema and the types carry every key of the section
 *   RCS-2 every key's validation: a value that fits is taken; a port out of 1024–65534 (65535: port + 1), a range that
 *         does not parse, a non-boolean, a quest id with a space, a contact without `@`, an unknown key, a section that
 *         is no object — each a problem naming the key, the default (or nothing) used instead
 *   RCS-3 the push events merged with their defaults; an unknown kind and a non-boolean reported; an empty contact
 *         while push is on reported, not while push is off
 *   RCS-4 the keys another layer sets: each named with its layer, the user-global and default layers not
 *   RCS-5 the master matched against a quest
 *   RCS-6 the form payload in the stored shape (dotted and nested names, texts, ranges as text, empty fields left out)
 *   RCS-7 the layer rule: a `remoteControl` key only into the user-global file, every other key anywhere
 *   RCS-8 the card's save: an invalid form refused with its problems, the missing contact no refusal, a port change
 *         flagged for its warning
 */

import test, { describe } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

import {
    REMOTE_CONTROL_DEFAULTS, REMOTE_CONTROL_KEYS, REMOTE_PUSH_KIND_DEFAULTS, REMOTE_PUSH_KINDS, isRemoteMasterQuest, planRemoteControlSave,
    remoteKeysOutsideUserGlobal, remoteSettingsFromMessage, resolveRemoteControlSettings, userGlobalRemoteControl,
} from '../remoteControlSettings.js';
import { allowedWriteLayers, layerWriteRefusal, type ConfigLayer } from '../configLayerModel.js';

const SCHEMA = JSON.parse(readFileSync(join(__dirname, '..', '..', '..', 'src', 'config', 'tom_vscode_extension.schema.json'), 'utf8')) as {
    properties: Record<string, { properties: Record<string, { default?: unknown; properties?: Record<string, { default?: unknown; properties?: Record<string, { default?: unknown }> }> }> }>;
};
const TYPES = readFileSync(join(__dirname, '..', '..', '..', 'src', 'utils', 'sendToChatConfig.ts'), 'utf8');

const keysOf = (problems: Array<{ key: string }>): string[] => problems.map((p) => p.key);

describe('remote control settings', () => {
    test('RCS-1: the defaults, the schema and the types', () => {
        const r = resolveRemoteControlSettings(undefined);
        assert.deepEqual(r.settings, REMOTE_CONTROL_DEFAULTS);
        assert.deepEqual(r.problems, [], 'nothing set: no problem (no contact needed until push is set up)');
        assert.deepEqual(REMOTE_CONTROL_DEFAULTS.lanRanges, ['192.168.0.0/16', '172.16.0.0/12', '10.0.0.0/8']);
        assert.deepEqual([REMOTE_CONTROL_DEFAULTS.enabled, REMOTE_CONTROL_DEFAULTS.startOnStartup, REMOTE_CONTROL_DEFAULTS.port, REMOTE_CONTROL_DEFAULTS.localNetwork, REMOTE_CONTROL_DEFAULTS.vpnRanges], [false, true, 19400, true, ['10.8.0.0/16']]);
        assert.equal(REMOTE_CONTROL_DEFAULTS.masterQuest, undefined);
        assert.deepEqual(REMOTE_PUSH_KINDS.filter((k) => REMOTE_PUSH_KIND_DEFAULTS[k]), ['question', 'mdBrowser', 'processDecision', 'decisionTodo', 'attention', 'failed', 'checkpoint']);
        assert.deepEqual(REMOTE_PUSH_KINDS.filter((k) => !REMOTE_PUSH_KIND_DEFAULTS[k]), ['queueHeld', 'answer', 'message', 'runFinished']);
        // The schema: every key, its default agreeing with the compiled one.
        const rc = SCHEMA.properties.remoteControl.properties;
        for (const key of REMOTE_CONTROL_KEYS) {
            const [a, b] = key.split('.');
            const node = b ? rc[a].properties![b] : rc[a];
            assert.ok(node, `${key} in the schema`);
            assert.ok(new RegExp(`\\b${b ?? a}\\?:`).test(TYPES), `${key} in RemoteControlConfig`);
        }
        for (const k of ['enabled', 'startOnStartup', 'port', 'localNetwork', 'lanRanges', 'vpnRanges'] as const) {
            assert.deepEqual(rc[k].default, REMOTE_CONTROL_DEFAULTS[k], `the schema's default of ${k}`);
        }
        assert.equal(rc.push.properties!.enabled.default, true);
        for (const kind of REMOTE_PUSH_KINDS) {
            assert.equal(rc.push.properties!.events.properties![kind].default, REMOTE_PUSH_KIND_DEFAULTS[kind], `the schema's default of ${kind}`);
        }
        assert.match(TYPES, /export interface ResolvedRemoteControlSettings/);
    });

    test('RCS-2: every key validated', () => {
        const ok = resolveRemoteControlSettings({
            enabled: true, startOnStartup: false, masterQuest: 'al_the_bear', port: 65534, localNetwork: false,
            lanRanges: ['192.168.0.0/16'], vpnRanges: ['10.8.0.0/16', 'fd00::/8'], push: { enabled: true, contact: 'me@example.org' },
        });
        assert.deepEqual(ok.problems, []);
        assert.deepEqual([ok.settings.enabled, ok.settings.startOnStartup, ok.settings.masterQuest, ok.settings.port, ok.settings.localNetwork, ok.settings.lanRanges, ok.settings.vpnRanges, ok.settings.push.contact],
            [true, false, 'al_the_bear', 65534, false, ['192.168.0.0/16'], ['10.8.0.0/16', 'fd00::/8'], 'me@example.org']);
        assert.equal(resolveRemoteControlSettings({ port: 1024, push: { enabled: false } }).settings.port, 1024, 'the lowest port');
        const bad = resolveRemoteControlSettings({
            enabled: 'yes', startOnStartup: 1, localNetwork: null, masterQuest: 'my quest', port: 65535,
            lanRanges: ['192.168.0.0/16', '10.0.0.0/40'], vpnRanges: '10.8.0.0/16', push: { enabled: false, contact: 'nobody' }, colour: 'red',
        });
        assert.deepEqual(keysOf(bad.problems), [
            'remoteControl.colour', 'remoteControl.enabled', 'remoteControl.startOnStartup', 'remoteControl.localNetwork',
            'remoteControl.masterQuest', 'remoteControl.port', 'remoteControl.lanRanges', 'remoteControl.vpnRanges', 'remoteControl.push.contact',
        ]);
        const msg = (key: string): string => bad.problems.find((p) => p.key === key)!.message;
        assert.match(msg('remoteControl.port'), /65535, not a port from 1024 to 65534 \(port \+ 1 serves the certificate authority\): the default 19400 is used/);
        assert.match(msg('remoteControl.lanRanges'), /"10\.0\.0\.0\/40" is no CIDR range: the default 192\.168\.0\.0\/16, 172\.16\.0\.0\/12, 10\.0\.0\.0\/8 is used/);
        assert.match(msg('remoteControl.vpnRanges'), /not a list of CIDR ranges/);
        assert.match(msg('remoteControl.enabled'), /not true or false: the default false is used/);
        assert.match(msg('remoteControl.masterQuest'), /not a quest id: no master is set/);
        assert.match(msg('remoteControl.push.contact'), /not an e-mail address: no contact is set/);
        assert.match(msg('remoteControl.colour'), /no key of the remote control: ignored/);
        assert.deepEqual([bad.settings.enabled, bad.settings.startOnStartup, bad.settings.localNetwork, bad.settings.masterQuest, bad.settings.port, bad.settings.lanRanges, bad.settings.vpnRanges, bad.settings.push.contact],
            [false, true, true, undefined, 19400, REMOTE_CONTROL_DEFAULTS.lanRanges, REMOTE_CONTROL_DEFAULTS.vpnRanges, undefined], 'each refused value falls back');
        for (const port of [80, 1023, 19400.5, '19400']) {
            assert.deepEqual(keysOf(resolveRemoteControlSettings({ port, push: { enabled: false } }).problems), ['remoteControl.port'], `port ${String(port)}`);
        }
        const notObject = resolveRemoteControlSettings('on');
        assert.deepEqual([keysOf(notObject.problems), notObject.settings], [['remoteControl'], REMOTE_CONTROL_DEFAULTS]);
        assert.deepEqual(resolveRemoteControlSettings({ masterQuest: '  ', push: { enabled: false } }).problems, [], 'an empty master is no master, not a problem');
    });

    test('RCS-3: the push settings', () => {
        const r = resolveRemoteControlSettings({ push: { contact: 'me@example.org', events: { runFinished: true, answer: false, question: false, pager: true, failed: 'yes' } } });
        assert.deepEqual(r.settings.push.events, { ...REMOTE_PUSH_KIND_DEFAULTS, runFinished: true, question: false }, 'merged with the defaults');
        assert.deepEqual(keysOf(r.problems), ['remoteControl.push.events.pager', 'remoteControl.push.events.failed']);
        assert.match(r.problems[0].message, /is no push kind .*: ignored/);
        assert.match(r.problems[1].message, /its default true is used/);
        const noContact = resolveRemoteControlSettings({ push: { enabled: true } });
        assert.deepEqual(keysOf(noContact.problems), ['remoteControl.push.contact']);
        assert.match(noContact.problems[0].message, /empty while push is on: no push is sent/);
        assert.deepEqual(resolveRemoteControlSettings({ push: { enabled: false } }).problems, [], 'push off: no contact needed');
        assert.deepEqual(keysOf(resolveRemoteControlSettings({ push: { enabled: false, events: [], sound: true } }).problems), ['remoteControl.push.sound', 'remoteControl.push.events']);
        assert.deepEqual(keysOf(resolveRemoteControlSettings({ push: 'on' }).problems), ['remoteControl.push', 'remoteControl.push.contact']);
    });

    test('RCS-4: keys in another layer', () => {
        const layer = (kind: ConfigLayer['kind'], content: Record<string, unknown>, file?: string): ConfigLayer => ({ kind, label: kind, exists: true, writable: true, content, ...(file ? { file } : {}) });
        const layers: ConfigLayer[] = [
            layer('defaults', { remoteControl: { port: 1 } }),
            layer('userGlobal', { remoteControl: { enabled: true, masterQuest: 'q1' } }),
            layer('root', { remoteControl: { port: 19500, push: { events: { answer: true } } } }, '/r/.tom/x.json'),
            layer('quest', { remoteControl: { masterQuest: 'other' } }),
            layer('settings', {}),
        ];
        const out = remoteKeysOutsideUserGlobal(layers);
        assert.deepEqual(out.map((o) => [o.layer, o.key]), [['root', 'remoteControl.port'], ['root', 'remoteControl.push.events.answer'], ['quest', 'remoteControl.masterQuest']]);
        assert.equal(out[0].message, 'remoteControl.port in the root\'s file is ignored: the remote control is set up in the user-global file only');
        assert.equal(out[0].file, '/r/.tom/x.json');
        assert.deepEqual(userGlobalRemoteControl(layers), { enabled: true, masterQuest: 'q1' });
        assert.equal(userGlobalRemoteControl([layer('root', {})]), undefined);
    });

    test('RCS-5: the master', () => {
        const s = resolveRemoteControlSettings({ masterQuest: 'al_the_bear', push: { enabled: false } }).settings;
        assert.equal(isRemoteMasterQuest(s, 'al_the_bear'), true);
        assert.equal(isRemoteMasterQuest(s, 'vscode_extension'), false);
        assert.equal(isRemoteMasterQuest(s, undefined), false);
        assert.equal(isRemoteMasterQuest(REMOTE_CONTROL_DEFAULTS, 'al_the_bear'), false, 'no master set');
    });

    test('RCS-6: the form payload', () => {
        assert.deepEqual(remoteSettingsFromMessage({
            enabled: true, startOnStartup: 'false', masterQuest: ' al_the_bear ', port: '19500', localNetwork: 'on',
            lanRanges: '192.168.0.0/16, 10.0.0.0/8\n172.16.0.0/12', vpnRanges: ['10.8.0.0/16'],
            'push.enabled': true, 'push.contact': 'me@example.org', 'push.events.runFinished': true, 'push.events.answer': 'off', 'push.events.bogus': true,
        }), {
            enabled: true, startOnStartup: false, localNetwork: true, masterQuest: 'al_the_bear', port: 19500,
            lanRanges: ['192.168.0.0/16', '10.0.0.0/8', '172.16.0.0/12'], vpnRanges: ['10.8.0.0/16'],
            push: { enabled: true, contact: 'me@example.org', events: { answer: false, runFinished: true } },
        });
        assert.deepEqual(remoteSettingsFromMessage({ push: { enabled: false, events: { question: false } }, port: 19400 }), { port: 19400, push: { enabled: false, events: { question: false } } }, 'nested names');
        assert.deepEqual(remoteSettingsFromMessage({ masterQuest: '', port: '', 'push.contact': ' ' }), {}, 'empty fields left out');
        assert.ok(Number.isNaN(remoteSettingsFromMessage({ port: 'abc' }).port), 'a port that is no number: refused by the schema check');
    });

    test('RCS-7: the layer rule', () => {
        assert.deepEqual(allowedWriteLayers(['remoteControl', 'port']), ['userGlobal']);
        assert.deepEqual(allowedWriteLayers(['remoteControl']), ['userGlobal']);
        assert.deepEqual(allowedWriteLayers(['compaction', 'disabled']), ['userGlobal', 'root', 'workspace', 'quest', 'questHost']);
        assert.deepEqual(allowedWriteLayers(['remoteControlx']), ['userGlobal', 'root', 'workspace', 'quest', 'questHost'], 'by whole segments');
        assert.equal(layerWriteRefusal('userGlobal', ['remoteControl', 'push', 'contact']), undefined);
        assert.equal(layerWriteRefusal('workspace', ['remoteControl', 'port']),
            'remoteControl.port may not be written to the workspace folder\'s file: the remote control is set up in the user-global file only (one value for every window of this machine)');
        for (const layer of ['root', 'quest', 'questHost']) { assert.match(layerWriteRefusal(layer, ['remoteControl', 'enabled']) ?? '', /user-global file only/, layer); }
        assert.equal(layerWriteRefusal('quest', ['compaction', 'disabled']), undefined);
    });

    test('RCS-8: the card\'s save', () => {
        const fields = { enabled: true, startOnStartup: true, masterQuest: 'al_the_bear', port: '19400', localNetwork: true, lanRanges: '192.168.0.0/16', vpnRanges: '10.8.0.0/16', 'push.enabled': true, 'push.contact': '' };
        const ok = planRemoteControlSave(remoteSettingsFromMessage(fields), { port: 19400 });
        assert.equal(ok.ok, true, 'the missing contact does not refuse the save');
        assert.equal(ok.ok && ok.portChanged, false);
        assert.deepEqual(ok.ok && ok.value, { enabled: true, startOnStartup: true, localNetwork: true, masterQuest: 'al_the_bear', port: 19400, lanRanges: ['192.168.0.0/16'], vpnRanges: ['10.8.0.0/16'], push: { enabled: true } });
        const moved = planRemoteControlSave(remoteSettingsFromMessage({ ...fields, port: '19500' }), { port: 19400 });
        assert.equal(moved.ok && moved.portChanged, true, 'a port change asks for the warning');
        const bad = planRemoteControlSave(remoteSettingsFromMessage({ ...fields, port: '80', lanRanges: '192.168.0.0/33' }), { port: 19400 });
        assert.equal(bad.ok, false);
        assert.deepEqual(!bad.ok && bad.problems.map((p) => p.split(' ')[0]), ['remoteControl.port', 'remoteControl.lanRanges']);
        assert.equal(planRemoteControlSave(remoteSettingsFromMessage({ ...fields, port: 'abc' }), { port: 19400 }).ok, false, 'a port that is no number');
    });
});
