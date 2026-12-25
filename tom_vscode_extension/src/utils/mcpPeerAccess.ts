/**
 * Who may use the MCP server without the API key.
 *
 * The server is often bound to `0.0.0.0` so other machines reach it (a VPN).
 * That is every interface: on a home or public Wi-Fi the keyless read-only
 * floor (tomAi_readFile, tomAi_findTextInFiles, tomAi_readMemory, …) would be
 * open to that network too. So a request without the key is served only from
 * this machine (loopback, {@link MCP_LOOPBACK_NETWORKS}) and from the networks
 * the configuration names (`mcpServer.keylessNetworks`, CIDR ranges; none by
 * default), checked per request — it holds however the interfaces change while
 * the server runs. A request with the key is served from anywhere.
 *
 * The address and range parsing is the shared utils/cidr.ts. vscode-free.
 */

import { addressInRanges, invalidCidrs, parseCidr } from './cidr';

/** Where a client without the key may always connect from: this machine. */
export const MCP_LOOPBACK_NETWORKS = ['127.0.0.0/8', '::1'] as const;

/** The configuration key naming the other networks served without the key. */
export const MCP_KEYLESS_NETWORKS_KEY = 'mcpServer.keylessNetworks';

/** A range (`a.b.c.d/n`, IPv6, or a single address) parsed, or undefined (utils/cidr.ts). */
export { parseCidr };

/** The entries of `networks` that are no CIDR range (the configuration names them so they can be fixed). */
export function invalidNetworks(networks: readonly string[]): string[] {
    return invalidCidrs(networks);
}

/**
 * Whether a peer may use the server without the key: loopback always, and the
 * `networks` given (the configured `mcpServer.keylessNetworks`); an
 * IPv4-mapped IPv6 address counts as its IPv4. Invalid entries match nothing.
 */
export function isTrustedMcpPeer(remoteAddress: string | undefined, networks: readonly string[] = []): boolean {
    return addressInRanges(remoteAddress, [...MCP_LOOPBACK_NETWORKS, ...networks]);
}

export type McpAdmission = { admitted: true } | { admitted: false; reason: string };

/** Serve the request? With the key, yes; without, only from this machine or a configured network. */
export function mcpRequestAdmission(opts: {
    authenticated: boolean;
    remoteAddress: string | undefined;
    apiKeyEnv?: string;
    keylessNetworks?: readonly string[];
}): McpAdmission {
    const networks = opts.keylessNetworks ?? [];
    if (opts.authenticated || isTrustedMcpPeer(opts.remoteAddress, networks)) { return { admitted: true }; }
    const how = opts.apiKeyEnv
        ? `send the key from ${opts.apiKeyEnv} as a bearer token`
        : 'configure mcpServer.apiKeyEnv and send that key as a bearer token';
    const where = networks.length
        ? `this machine or the networks of ${MCP_KEYLESS_NETWORKS_KEY} (${networks.join(', ')})`
        : `this machine (${MCP_KEYLESS_NETWORKS_KEY} names no other network)`;
    return {
        admitted: false,
        reason: `A client without the API key is served only from ${where}; this request came from `
            + `${opts.remoteAddress || 'an unknown address'}. To connect from there, ${how}, or add its network to ${MCP_KEYLESS_NETWORKS_KEY}.`,
    };
}
