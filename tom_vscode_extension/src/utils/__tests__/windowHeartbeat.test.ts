/**
 * The heartbeat fields of a window state file (src/utils/windowHeartbeat.ts) the remote control reads.
 *
 *   WHB-1 `variant` written with the heartbeat (VS Code's URI scheme) and left out when unknown; another variant told
 *         apart (a window without the field is not "another")
 *   WHB-2 the `remote` block read back: its shape kept, a broken or missing one ignored
 *   WHB-3 the `relay` entry read back: socket and secret hash; incomplete or missing ignored
 *   WHB-4 an old state file without any of the fields reads as before (no variant, no remote, no relay)
 */

import test, { describe } from 'node:test';
import assert from 'node:assert/strict';

import { isOtherVariant, isWindowAlive, vscodeVariantOf, windowRelayOf, windowRemoteOf, withHeartbeat } from '../windowHeartbeat.js';

const NOW = new Date('2026-12-25T12:00:00.000Z');

describe('the window heartbeat fields', () => {
    test('WHB-1: variant', () => {
        const beat = withHeartbeat({ windowId: 'w1', remote: { running: true, urls: [] } }, { pid: 7, variant: vscodeVariantOf('vscode-insiders') }, NOW);
        assert.equal(beat.variant, 'vscode-insiders');
        assert.equal(beat.heartbeat, NOW.toISOString());
        assert.deepEqual((beat as { remote?: unknown }).remote, { running: true, urls: [] }, 'other fields kept');
        assert.equal('variant' in withHeartbeat({}, { pid: 7 }, NOW), false, 'unknown: left out');
        assert.equal(vscodeVariantOf(''), undefined);
        assert.equal(vscodeVariantOf(' vscode '), 'vscode');
        assert.equal(isOtherVariant({ variant: 'vscode-insiders' }, 'vscode'), true);
        assert.equal(isOtherVariant({ variant: 'vscode' }, 'vscode'), false);
        assert.equal(isOtherVariant({}, 'vscode'), false, 'a window without the field is not known to be another');
    });

    test('WHB-2: the remote block', () => {
        assert.deepEqual(windowRemoteOf({ remote: { running: true, urls: ['http://localhost:19400/', 7], problem: 'port 19400 on 192.168.68.52 is in use' } }),
            { running: true, urls: ['http://localhost:19400/'], problem: 'port 19400 on 192.168.68.52 is in use' });
        assert.deepEqual(windowRemoteOf({ remote: { running: false } }), { running: false, urls: [] });
        for (const broken of [{ remote: { urls: [] } }, { remote: 'on' }, {}, undefined]) {
            assert.equal(windowRemoteOf(broken), undefined, JSON.stringify(broken));
        }
    });

    test('WHB-3: the relay entry', () => {
        assert.deepEqual(windowRelayOf({ relay: { socket: '/home/u/.tom/remote/windows/w1.sock', secretHash: 'sha256:ab12' } }), { socket: '/home/u/.tom/remote/windows/w1.sock', secretHash: 'sha256:ab12' });
        for (const broken of [{ relay: { socket: '/s' } }, { relay: { socket: '', secretHash: 'x' } }, {}, null]) {
            assert.equal(windowRelayOf(broken), undefined, JSON.stringify(broken));
        }
    });

    test('WHB-4: an old state file', () => {
        const old = { windowId: 'w0', workspace: 'q1', activeQuest: 'q1', heartbeat: NOW.toISOString(), pid: 3, cliServer: { running: false }, mcpServer: { running: false } };
        assert.equal(isWindowAlive(old, NOW.getTime()), true);
        assert.equal((old as { variant?: string }).variant, undefined);
        assert.equal(windowRemoteOf(old), undefined);
        assert.equal(windowRelayOf(old), undefined);
        assert.equal(isOtherVariant(old as { variant?: string }, 'vscode'), false);
    });
});
