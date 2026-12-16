/* eslint-disable @typescript-eslint/naming-convention -- environment variable names are upper case */
/**
 * The agents' processes start with the login shell's environment (agentenv1; src/utils/loginShellEnv.ts).
 *
 *   LSE-1 the parse: `env -0` after the marker (a profile's own output before it is ignored); no marker: nothing
 *   LSE-2 the merge: the login shell's PATH first, then the window's entries it lacks; the variables it adds
 *         (NVM_DIR, TOM_BINARY_PATH); a variable the window has keeps its value; the shell's own bookkeeping left out
 *   LSE-3 the spawn environment from a fake login shell carries its PATH (`$SHELL -ilc` asked once per window, the
 *         answer reused); the setting off: the window's PATH, the shell not asked
 *   LSE-4 the resolver failing (an error, no marker): the window's PATH and one warning in the output channel; Windows:
 *         nothing asked
 *   LSE-5 the real login shell (POSIX hosts): the user's shell gives a PATH, and a spawn environment built over
 *         launchd's minimal PATH finds what that shell finds (`command -v sh` at least, and `node` here)
 *   LSE-6 the spawn sites: tomAi_runCommand's and tomAi_runCommandStream's shells get the agent environment (a fake
 *         spawner records it); the Agent SDK bridge: agent-sdk-bridge.test.ts ENV-7; the transport spreads
 *         agentSpawnEnv() into the CLI's env (checked in the source)
 */

import test, { afterEach, describe } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { EventEmitter } from 'node:events';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

import {
    agentSpawnEnv, agentSpawnEnvNow, configureLoginShellEnv, mergeLoginEnv, mergePath, parseLoginEnv, resetLoginShellEnv, resolveLoginEnv,
    runLoginShell, type LoginShellRunner,
} from '../loginShellEnv.js';
import { runCommandImpl } from '../../tools/run-command.js';
import { runCommandStreamImpl } from '../../tools/process-tools.js';

const MARKER = '__TOM_LOGIN_ENV__';
const envOutput = (vars: Record<string, string>, before = ''): string => `${before}${MARKER}\0${Object.entries(vars).map(([k, v]) => `${k}=${v}`).join('\0')}\0`;
const LAUNCHD = { PATH: '/usr/bin:/bin:/usr/sbin:/sbin', HOME: '/Users/x' };
const LOGIN = { PATH: '/opt/homebrew/bin:/usr/local/bin:/usr/bin:/bin', NVM_DIR: '/Users/x/.nvm', TOM_BINARY_PATH: '/Users/x/bin', HOME: '/elsewhere', SHLVL: '2', _: '/usr/bin/env' };

afterEach(() => resetLoginShellEnv());

describe('the login shell\'s environment for agents', () => {
    test('LSE-1: the parse', () => {
        assert.deepEqual(parseLoginEnv(envOutput({ PATH: '/a:/b', X: 'y=z' }, 'Welcome from .zshrc\n')), { PATH: '/a:/b', X: 'y=z' });
        assert.equal(parseLoginEnv('PATH=/a\0'), undefined, 'no marker: nothing');
    });

    test('LSE-2: the merge', () => {
        assert.equal(mergePath('/opt/homebrew/bin:/usr/bin', '/usr/bin:/bin:/custom'), '/opt/homebrew/bin:/usr/bin:/bin:/custom');
        const env = mergeLoginEnv({ ...LAUNCHD }, LOGIN);
        assert.equal(env.PATH, '/opt/homebrew/bin:/usr/local/bin:/usr/bin:/bin:/usr/sbin:/sbin');
        assert.deepEqual([env.NVM_DIR, env.TOM_BINARY_PATH], ['/Users/x/.nvm', '/Users/x/bin'], 'the variables it adds');
        assert.equal(env.HOME, '/Users/x', 'the window\'s value kept');
        assert.equal(env.SHLVL, undefined, 'the shell\'s bookkeeping left out');
        assert.equal(env._, undefined);
    });

    test('LSE-3: a fake login shell', async () => {
        const calls: Array<[string, string[]]> = [];
        const run: LoginShellRunner = async (shell, args) => { calls.push([shell, args]); return envOutput(LOGIN); };
        let enabled = true;
        configureLoginShellEnv({ enabled: () => enabled, warn: () => assert.fail('no warning'), deps: { platform: 'darwin', shell: '/bin/zsh', run } });
        const env = await agentSpawnEnv({ ...LAUNCHD });
        assert.match(String(env.PATH), /^\/opt\/homebrew\/bin:\/usr\/local\/bin:/);
        assert.equal(env.NVM_DIR, '/Users/x/.nvm');
        await agentSpawnEnv({ ...LAUNCHD });
        assert.equal(calls.length, 1, 'asked once per window');
        assert.deepEqual(calls[0][0], '/bin/zsh');
        assert.equal(calls[0][1][0], '-ilc', 'a login (and interactive) shell');
        assert.match(calls[0][1][1], /env -0/);
        assert.match(String(agentSpawnEnvNow({ ...LAUNCHD }).PATH), /\/usr\/local\/bin/, 'known: no wait');
        enabled = false;
        assert.equal((await agentSpawnEnv({ ...LAUNCHD })).PATH, LAUNCHD.PATH, 'off: the window\'s PATH');
        resetLoginShellEnv();
        const asked: string[] = [];
        configureLoginShellEnv({ enabled: () => false, warn: () => undefined, deps: { platform: 'darwin', run: async (s) => { asked.push(s); return ''; } } });
        assert.equal((await agentSpawnEnv({ ...LAUNCHD })).PATH, LAUNCHD.PATH);
        assert.deepEqual(asked, [], 'off from the start: the shell is not asked');
        resetLoginShellEnv();
        assert.equal((await agentSpawnEnv({ ...LAUNCHD })).PATH, LAUNCHD.PATH, 'nothing configured: the window\'s');
    });

    test('LSE-4: the resolver failing', async () => {
        for (const run of [async () => { throw new Error('the login shell took longer than 10000 ms'); }, async () => 'no marker here'] as LoginShellRunner[]) {
            resetLoginShellEnv();
            const warnings: string[] = [];
            configureLoginShellEnv({ enabled: () => true, warn: (m) => warnings.push(m), deps: { platform: 'darwin', shell: '/bin/zsh', run } });
            assert.equal((await agentSpawnEnv({ ...LAUNCHD })).PATH, LAUNCHD.PATH, 'the window\'s PATH');
            await agentSpawnEnv({ ...LAUNCHD });
            assert.equal(warnings.length, 1, 'one warning');
            assert.match(warnings[0], /login shell's environment could not be read \(\/bin\/zsh.+\); agents run with this window's environment/);
            assert.match(warnings[0], /anthropic\.loginShellEnvironment/);
        }
        assert.deepEqual(await resolveLoginEnv({ platform: 'win32', run: async () => assert.fail('not asked') }), { ok: false, reason: 'Windows has no login shell to ask' });
    });

    test('LSE-5: the real login shell', { skip: process.platform === 'win32' }, async () => {
        const r = await resolveLoginEnv({ platform: process.platform, shell: process.env.SHELL, run: runLoginShell });
        assert.equal(r.ok, true, JSON.stringify(r));
        if (!r.ok) { return; }
        const env = mergeLoginEnv({ ...LAUNCHD }, r.env);
        const found = (cmd: string): string => execFileSync('/bin/sh', ['-c', `command -v ${cmd} || true`], { env, encoding: 'utf8' }).trim();
        assert.notEqual(found('sh'), '');
        // node runs this test; a login shell that has it on its PATH gives it to the agents too.
        if (/(^|:)[^:]*(node|nvm)[^:]*(:|$)/.test(r.env.PATH ?? '') || found('node')) { assert.notEqual(found('node'), '', 'node'); }
        console.log(`# LSE-5: ${r.shell} gave PATH ${r.env.PATH}; command -v: docker=${found('docker') || '-'} gitleaks=${found('gitleaks') || '-'} dart=${found('dart') || '-'} node=${found('node') || '-'}`);
    });

    test('LSE-6: the spawn sites', async () => {
        configureLoginShellEnv({ enabled: () => true, warn: () => undefined, deps: { platform: 'darwin', shell: '/bin/zsh', run: async () => envOutput(LOGIN) } });
        const seen: Array<Record<string, string | undefined>> = [];
        const fakeChild = (): never => {
            const child = new EventEmitter() as EventEmitter & Record<string, unknown>;
            child.stdout = Object.assign(new EventEmitter(), { setEncoding: () => undefined });
            child.stderr = Object.assign(new EventEmitter(), { setEncoding: () => undefined });
            child.pid = 4242;
            child.kill = () => true;
            setTimeout(() => child.emit('close', 0, null), 5);
            return child as never;
        };
        await runCommandImpl({ wsRoot: process.cwd(), spawn: ((_c: string, _a: string[], o: { env: Record<string, string> }) => { seen.push(o.env); return fakeChild(); }) as never }, { command: 'true', env: { EXTRA: '1' } });
        assert.match(String(seen[0].PATH), /^\/opt\/homebrew\/bin:\/usr\/local\/bin/, 'tomAi_runCommand');
        assert.equal(seen[0].EXTRA, '1', 'the caller\'s keys on top');
        await runCommandStreamImpl({ wsRoot: process.cwd(), spawn: ((_c: string, _a: string[], o: { env: Record<string, string> }) => { seen.push(o.env); return fakeChild(); }) as never }, { command: 'true' });
        assert.match(String(seen[1].PATH), /^\/opt\/homebrew\/bin:\/usr\/local\/bin/, 'tomAi_runCommandStream');
        const transport = readFileSync(join(__dirname, '..', '..', '..', 'src', 'handlers', 'agent-sdk-transport.ts'), 'utf8');
        assert.match(transport, /env: \{ \.\.\.\(await agentSpawnEnv\(\)\), \[SESSION_STATE_EVENTS_ENV\]: '1' \}/, 'the Agent SDK transport');
    });
});
