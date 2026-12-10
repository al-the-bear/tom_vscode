/**
 * What a running turn's tool calls are answered when the window goes away (pefix14; services/windowShutdown.ts,
 * handlers/agent-sdk-transport.ts `answersRestart` / `permissionAnswersRestart`, extension.ts `deactivate`).
 * Its own file: the shutdown signal cannot be taken back in a process.
 *
 *   WS-1 before the shutdown a tom-ai tool call and a permission request answer as their handlers do
 *   WS-2 a tool call still running when the window goes away is answered at once: an error result saying the
 *        window is restarting and that this is no refusal by the user; a permission request still open is denied
 *        with the same text; one started after the signal is answered so at once
 *   WS-3 deactivate signals it first, beside markShuttingDown
 */

import test, { describe } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

import { installVscodeStub } from '../../tools/__tests__/_vscode-stub.js';
const vscodeStub = installVscodeStub({ workspaceFolders: [] });

import { answersRestart, permissionAnswersRestart } from '../agent-sdk-transport.js';
import { WINDOW_RESTART_NOTE, isWindowShuttingDown, signalWindowShutdown } from '../../services/windowShutdown.js';

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Json = any;
const never = <T>(): Promise<T> => new Promise<T>(() => undefined);
const toolResult = async (): Promise<Json> => ({ content: [{ type: 'text', text: 'ran' }] });

describe('the window goes away while a turn runs (pefix14)', () => {
    test('WSA-1: before the shutdown, as the handlers answer', async () => {
        assert.equal(isWindowShuttingDown(), false);
        assert.deepEqual(await answersRestart(toolResult)(), { content: [{ type: 'text', text: 'ran' }] });
        const allow = permissionAnswersRestart(async () => ({ behavior: 'allow' }));
        assert.deepEqual(await allow('mcp__tom-ai__x', {}, { signal: new AbortController().signal, toolUseID: 't1' }), { behavior: 'allow' });
    });

    test('WSA-2: in flight when the window goes away: the restart, not a refusal', async () => {
        assert.match(WINDOW_RESTART_NOTE, /window is restarting/);
        assert.match(WINDOW_RESTART_NOTE, /not a refusal by the user/);
        const call = answersRestart(() => never<Json>())();
        const ask = permissionAnswersRestart(() => never())('Bash', {}, { signal: new AbortController().signal, toolUseID: 't2' });
        signalWindowShutdown();
        assert.deepEqual(await call, { content: [{ type: 'text', text: WINDOW_RESTART_NOTE }], isError: true });
        assert.deepEqual(await ask, { behavior: 'deny', message: WINDOW_RESTART_NOTE });
        assert.equal(isWindowShuttingDown(), true);
        assert.deepEqual(await answersRestart(() => never<Json>())(), { content: [{ type: 'text', text: WINDOW_RESTART_NOTE }], isError: true }, 'after the signal: at once');
    });

    test('WSA-3: deactivate signals it, and the SDK handlers are wrapped', () => {
        const ext = readFileSync(join(__dirname, '..', '..', '..', 'src', 'extension.ts'), 'utf8');
        assert.match(ext, /export function deactivate\(\) \{[\s\S]{0,400}markShuttingDown\(\);[\s\S]{0,300}signalWindowShutdown\(\);/);
        const transport = readFileSync(join(__dirname, '..', '..', '..', 'src', 'handlers', 'agent-sdk-transport.ts'), 'utf8');
        assert.match(transport, /bindToCallContext\(answersRestart\(/, 'every tom-ai tool handler');
        assert.match(transport, /bindToCallContext\(permissionAnswersRestart\(makeCanUseTool\(/, 'canUseTool');
    });

    test.after(() => vscodeStub.restore());
});
