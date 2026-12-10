/**
 * The MCP server serves a client without the API key only from this machine and the networks the configuration
 * names (`mcpServer.keylessNetworks`, vscimpb215).
 *
 * Measured 2026-10-27: bound to `0.0.0.0` with no `apiKeyEnv`, the server served 91 read-only tools
 * (tomAi_readFile, tomAi_findTextInFiles, tomAi_readMemory, …) to any client on any network the host was on —
 * a home or public Wi-Fi included. The bind stays; a request without the key is served only from loopback and the
 * configured networks — none by default (decision (a) of vscimpb215: the fleet's VPN range is its root
 * configuration's, not the code's) — anything else is answered 401.
 *
 *   PA-1 trusted peers: loopback (127.0.0.0/8, ::1, each also as an IPv4-mapped IPv6 address) always; nothing else
 *        by default (a VPN address, 192.168.x, a public address, fe80::1, an unknown address); with networks
 *        configured, the addresses inside them (IPv4 and IPv6 ranges, a single address, a mapped IPv4) and not the
 *        neighbours outside; an invalid entry matches nothing
 *   PA-2 admission: a request with the key is served from anywhere; one without from a trusted peer only,
 *        whatever allowWriteWithoutAuth says; the refusal names the address, the configured networks (or that
 *        there are none), the key `mcpServer.keylessNetworks` and what to do
 *   PA-3 over HTTP: a refused request gets 401 with a JSON-RPC error and no tool set is built for it; an
 *        admitted one is served
 *   PA-4 the server's own starter wires the admission from the settings (their keylessNetworks) and the environment
 *   PA-5 the settings: keylessNetworks from the configuration (`mcpServer.keylessNetworks`, the root's), replaced by
 *        a quest's own list (an empty one too), trimmed, non-strings dropped; none set: none; the CIDR parser
 *        accepts ranges and single addresses of both families and names the invalid entries
 */

import test, { describe } from 'node:test';
import assert from 'node:assert/strict';
import * as http from 'node:http';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

import { installVscodeStub } from '../../tools/__tests__/_vscode-stub.js';
installVscodeStub({});

import { invalidNetworks, isTrustedMcpPeer, mcpRequestAdmission, parseCidr } from '../mcpPeerAccess.js';
import { admitMcpRequest, startMcpHttpServer } from '../../handlers/mcpServer-handler.js';
import { getMcpServerSettings } from '../sendToChatConfig.js';

const VPN = ['10.77.0.0/16'];

describe('MCP keyless access', () => {
    test('MPA-1: trusted peers', () => {
        for (const a of ['127.0.0.1', '127.8.9.10', '::1', '::ffff:127.0.0.1']) {
            assert.equal(isTrustedMcpPeer(a), true, a);
            assert.equal(isTrustedMcpPeer(a, VPN), true, `${a} with networks`);
        }
        for (const a of ['10.77.0.7', '10.9.0.7', '192.168.1.20', '::ffff:192.168.1.20', '81.169.1.2', 'fe80::1', '', undefined]) {
            assert.equal(isTrustedMcpPeer(a), false, `${String(a)}: nothing but loopback by default`);
        }
        for (const a of ['10.77.0.7', '10.77.255.1', '::ffff:10.77.0.9']) { assert.equal(isTrustedMcpPeer(a, VPN), true, a); }
        for (const a of ['10.76.255.255', '10.78.0.1', '10.770.0.1', '192.168.1.20']) { assert.equal(isTrustedMcpPeer(a, VPN), false, a); }
        const nets = ['fd00:1234::/32', '192.168.5.9', '2001:db8::1'];
        assert.equal(isTrustedMcpPeer('fd00:1234:ab::7', nets), true, 'an IPv6 range');
        assert.equal(isTrustedMcpPeer('fd00:1235::7', nets), false);
        assert.equal(isTrustedMcpPeer('192.168.5.9', nets), true, 'a single address');
        assert.equal(isTrustedMcpPeer('192.168.5.10', nets), false);
        assert.equal(isTrustedMcpPeer('2001:db8:0:0:0:0:0:1', nets), true, 'written out');
        assert.equal(isTrustedMcpPeer('10.77.0.7', ['10.77.0.0/40', 'nonsense']), false, 'invalid entries match nothing');
    });

    test('MPA-2: admission', () => {
        assert.deepEqual(mcpRequestAdmission({ authenticated: true, remoteAddress: '192.168.1.20' }), { admitted: true });
        assert.deepEqual(mcpRequestAdmission({ authenticated: false, remoteAddress: '127.0.0.1' }), { admitted: true });
        assert.deepEqual(mcpRequestAdmission({ authenticated: false, remoteAddress: '10.77.0.9', keylessNetworks: VPN }), { admitted: true });
        const byDefault = mcpRequestAdmission({ authenticated: false, remoteAddress: '10.77.0.9', apiKeyEnv: 'TOM_MCP_KEY' });
        assert.equal(byDefault.admitted, false, 'a VPN address needs the key unless its network is configured');
        assert.match(byDefault.admitted ? '' : byDefault.reason, /only from this machine \(mcpServer\.keylessNetworks names no other network\).*10\.77\.0\.9.*TOM_MCP_KEY.*add its network to mcpServer\.keylessNetworks/s);
        const refused = mcpRequestAdmission({ authenticated: false, remoteAddress: '192.168.1.20', apiKeyEnv: 'TOM_MCP_KEY', keylessNetworks: VPN });
        assert.equal(refused.admitted, false);
        assert.match(refused.admitted ? '' : refused.reason, /networks of mcpServer\.keylessNetworks \(10\.77\.0\.0\/16\).*192\.168\.1\.20.*TOM_MCP_KEY/s);
        const noKey = mcpRequestAdmission({ authenticated: false, remoteAddress: '192.168.1.20' });
        assert.match(noKey.admitted ? '' : noKey.reason, /mcpServer\.apiKeyEnv/, 'without a configured key, says to configure one');
    });

    test('MPA-3: over HTTP', async () => {
        let built = 0;
        const deps = {
            resolveTools: () => { built++; return []; },
            sink: { writeRequest: () => undefined, writeAnswer: () => undefined },
            admit: (_bearer: string | undefined, remote: string | undefined) => remote === 'never'
                ? { admitted: true as const }
                : { admitted: false as const, reason: 'not from here' },
        };
        const server = await startMcpHttpServer({ host: '127.0.0.1', basePort: 19960 }, deps);
        try {
            const res = await post(server.port);
            assert.equal(res.status, 401);
            assert.match(res.body, /"jsonrpc":"2\.0".*not from here/);
            assert.equal(built, 0, 'no tool set for a refused request');
        } finally { await server.close(); }

        const open = await startMcpHttpServer({ host: '127.0.0.1', basePort: 19960 }, { ...deps, admit: () => ({ admitted: true as const }) });
        try {
            const res = await post(open.port);
            assert.equal(res.status, 200, 'served, not refused');
            assert.equal(built, 1, 'the tool set was built for it');
        } finally { await open.close(); }
    });

    test('MPA-4: the starter wires it', () => {
        const src = readFileSync(join(__dirname, '..', '..', '..', 'src', 'handlers', 'mcpServer-handler.ts'), 'utf-8');
        assert.match(src, /admit: \(bearer, remoteAddress\) => admitMcpRequest\(settings, bearer, remoteAddress, log\)/);
        const log: string[] = [];
        const settings = getMcpServerSettings({ apiKeyEnv: 'TOM_MCP_KEY' }, { keylessNetworks: VPN });
        assert.deepEqual(admitMcpRequest(settings, undefined, '10.77.3.4', (l) => log.push(l), {}), { admitted: true }, 'the configured networks');
        assert.equal(admitMcpRequest(settings, undefined, '10.78.3.4', (l) => log.push(l), {}).admitted, false);
        assert.match(log.join('\n'), /refused \(401\).*10\.78\.3\.4.*mcpServer\.keylessNetworks \(10\.77\.0\.0\/16\)/);
        // eslint-disable-next-line @typescript-eslint/naming-convention -- an environment variable
        assert.deepEqual(admitMcpRequest(settings, 'k1', '10.78.3.4', () => undefined, { TOM_MCP_KEY: 'k1' }), { admitted: true }, 'with the key from anywhere');
    });

    test('MPA-5: the settings and the parser', () => {
        assert.deepEqual(getMcpServerSettings(undefined).keylessNetworks, [], 'none by default: this machine only');
        assert.deepEqual(getMcpServerSettings({}, { keylessNetworks: [' 10.77.0.0/16 ', 7 as never, ''] }).keylessNetworks, ['10.77.0.0/16'], 'the configuration\'s');
        assert.deepEqual(getMcpServerSettings({ keylessNetworks: ['192.168.5.0/24'] }, { keylessNetworks: VPN }).keylessNetworks, ['192.168.5.0/24'], 'a quest\'s own replaces it');
        assert.deepEqual(getMcpServerSettings({ keylessNetworks: [] }, { keylessNetworks: VPN }).keylessNetworks, [], 'an empty quest list too');
        assert.deepEqual(parseCidr('10.77.1.2/16'), { v6: false, base: 0x0a4d0000n, bits: 16 });
        assert.deepEqual(parseCidr('::1'), { v6: true, base: 1n, bits: 128 });
        assert.deepEqual(invalidNetworks(['10.0.0.0/8', '10.0.0.0/33', '300.1.1.1', 'fd00::/8', 'fd00::/129', 'x', '1:2:3:4:5:6:7:8:9']), ['10.0.0.0/33', '300.1.1.1', 'fd00::/129', 'x', '1:2:3:4:5:6:7:8:9']);
    });
});

/** HTTP header names are not camelCase. */
// eslint-disable-next-line @typescript-eslint/naming-convention
const HEADERS = { 'content-type': 'application/json', accept: 'application/json, text/event-stream' };

function post(port: number): Promise<{ status: number; body: string }> {
    return new Promise((resolve, reject) => {
        // agent: false — a fresh connection each time; a kept-alive one would reach the closed first server.
        const req = http.request({ agent: false, host: '127.0.0.1', port, method: 'POST', path: '/mcp', headers: HEADERS }, (res) => {
            let body = '';
            res.on('data', (c) => { body += c; });
            res.on('end', () => resolve({ status: res.statusCode ?? 0, body }));
        });
        req.on('error', reject);
        req.end(JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/list', params: {} }));
    });
}
