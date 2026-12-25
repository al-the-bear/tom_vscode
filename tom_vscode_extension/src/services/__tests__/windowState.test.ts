/**
 * The window state file's remote-control fields (src/services/windowState.ts) in a scratch `_ai/local/`.
 *
 *   WST-1 the heartbeat writes `variant`; the remote block and the relay entry written and read back; a heartbeat
 *         keeps them; `undefined` removes each
 *   WST-2 a file of an older build (no variant, no remote, no relay) reads as before, and the writers add their field
 *         beside its others
 */

import test, { after, describe } from 'node:test';
import assert from 'node:assert/strict';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';

const SANDBOX = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'window-state-')));
const WS = path.join(SANDBOX, 'ws');
fs.mkdirSync(path.join(WS, '_ai', 'quests', 'q1'), { recursive: true });
after(() => fs.rmSync(SANDBOX, { recursive: true, force: true }));

import { installVscodeStub } from '../../tools/__tests__/_vscode-stub.js';
const vs = installVscodeStub({ workspaceFolders: [WS] });
(vs.stub as Record<string, Record<string, unknown>>).workspace.workspaceFile = { fsPath: path.join(WS, 'q1.code-workspace'), scheme: 'file' };

import { getLocalFolder, loadAllWindowStates, readWindowState, writeWindowHeartbeat, writeWindowRelay, writeWindowRemote } from '../windowState.js';
import { windowRelayOf, windowRemoteOf } from '../../utils/windowHeartbeat.js';

describe('the window state file: the remote control\'s fields', () => {
    test('WST-1: variant, remote, relay', () => {
        writeWindowHeartbeat('w1', 'q1', 'q1', { pid: 11, variant: 'vscode' });
        assert.equal(readWindowState('w1')?.variant, 'vscode');
        assert.equal(writeWindowRemote('w1', { running: true, urls: ['http://localhost:19400/', 'https://10.8.0.7:19400/'] }), true);
        assert.equal(writeWindowRelay('w1', { socket: '/tmp/w1.sock', secretHash: 'sha256:00' }), true);
        let state = readWindowState('w1');
        assert.deepEqual(windowRemoteOf(state), { running: true, urls: ['http://localhost:19400/', 'https://10.8.0.7:19400/'] });
        assert.deepEqual(windowRelayOf(state), { socket: '/tmp/w1.sock', secretHash: 'sha256:00' });
        // A heartbeat keeps them.
        writeWindowHeartbeat('w1', 'q1', 'q1', { pid: 11, variant: 'vscode' }, { runs: [] } as never);
        state = readWindowState('w1');
        assert.ok(windowRemoteOf(state) && windowRelayOf(state), 'kept through the heartbeat');
        // A problem, then removed.
        writeWindowRemote('w1', { running: false, urls: [], problem: 'HTTPS off: the certificate could not be made' });
        assert.equal(windowRemoteOf(readWindowState('w1'))?.problem, 'HTTPS off: the certificate could not be made');
        writeWindowRemote('w1', undefined);
        writeWindowRelay('w1', undefined);
        state = readWindowState('w1');
        assert.equal(state?.remote, undefined);
        assert.equal(state?.relay, undefined);
        assert.equal(state?.variant, 'vscode', 'the rest stays');
    });

    test('WST-2: an older file', () => {
        const folder = getLocalFolder()!;
        const old = { windowId: 'w0', workspace: 'q1', activeQuest: 'q1', status: [], heartbeat: new Date().toISOString(), pid: 3, cliServer: { running: false }, mcpServer: { running: false } };
        fs.writeFileSync(path.join(folder, 'w0.window-state.json'), JSON.stringify(old));
        const read = loadAllWindowStates().find((s) => s.windowId === 'w0');
        assert.deepEqual(read, old, 'read as it is');
        assert.equal(windowRemoteOf(read), undefined);
        writeWindowRelay('w0', { socket: '/tmp/w0.sock', secretHash: 'sha256:01' });
        const after0 = readWindowState('w0');
        assert.deepEqual({ ...after0, relay: undefined }, { ...old, relay: undefined }, 'its other fields kept');
        assert.deepEqual(after0?.relay, { socket: '/tmp/w0.sock', secretHash: 'sha256:01' });
    });
});
