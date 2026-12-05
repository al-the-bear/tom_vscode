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
 * vscode-free.
 */

/** Where a client without the key may always connect from: this machine. */
export const MCP_LOOPBACK_NETWORKS = ['127.0.0.0/8', '::1'] as const;

/** The configuration key naming the other networks served without the key. */
export const MCP_KEYLESS_NETWORKS_KEY = 'mcpServer.keylessNetworks';

/** A parsed CIDR range: its family, its masked address and its prefix length. */
interface Cidr {
    v6: boolean;
    base: bigint;
    bits: number;
}

/** An IPv4 address as a number, or undefined. */
function parseIPv4(text: string): bigint | undefined {
    const octets = text.split('.');
    if (octets.length !== 4 || !octets.every((o) => /^\d{1,3}$/.test(o) && Number(o) <= 255)) { return undefined; }
    return octets.reduce((acc, o) => (acc << 8n) | BigInt(Number(o)), 0n);
}

/** An IPv6 address as a number (`::` shortening and an embedded IPv4 tail allowed), or undefined. */
function parseIPv6(text: string): bigint | undefined {
    const zone = text.indexOf('%');
    const addr = zone >= 0 ? text.slice(0, zone) : text;
    if (!/^[0-9a-f:.]+$/i.test(addr) || addr.split('::').length > 2) { return undefined; }
    const expand = (part: string): number[] | undefined => {
        if (!part) { return []; }
        const out: number[] = [];
        const groups = part.split(':');
        for (let i = 0; i < groups.length; i++) {
            const g = groups[i];
            if (i === groups.length - 1 && g.includes('.')) {
                const v4 = parseIPv4(g);
                if (v4 === undefined) { return undefined; }
                out.push(Number(v4 >> 16n), Number(v4 & 0xffffn));
                continue;
            }
            if (!/^[0-9a-f]{1,4}$/i.test(g)) { return undefined; }
            out.push(parseInt(g, 16));
        }
        return out;
    };
    const [head, tail] = addr.split('::');
    const h = expand(head);
    const t = tail === undefined ? [] : expand(tail);
    if (!h || !t) { return undefined; }
    const missing = 8 - h.length - t.length;
    if (tail === undefined ? missing !== 0 : missing < 1) { return undefined; }
    const groups = [...h, ...new Array<number>(tail === undefined ? 0 : missing).fill(0), ...t];
    return groups.reduce((acc, g) => (acc << 16n) | BigInt(g), 0n);
}

/** `a.b.c.d/n`, an IPv6 range, or a single address (the whole address); undefined when it is none. */
export function parseCidr(text: string): Cidr | undefined {
    const [addr, prefix, extra] = text.trim().split('/');
    if (extra !== undefined || !addr) { return undefined; }
    const v4 = parseIPv4(addr);
    const v6 = v4 === undefined ? parseIPv6(addr) : undefined;
    if (v4 === undefined && v6 === undefined) { return undefined; }
    const width = v4 !== undefined ? 32 : 128;
    const bits = prefix === undefined ? width : /^\d{1,3}$/.test(prefix) ? Number(prefix) : NaN;
    if (!Number.isInteger(bits) || bits < 0 || bits > width) { return undefined; }
    const value = (v4 ?? v6)!;
    const mask = bits === 0 ? 0n : ((1n << BigInt(bits)) - 1n) << BigInt(width - bits);
    return { v6: v4 === undefined, base: value & mask, bits };
}

/** The entries of `networks` that are no CIDR range (the configuration names them so they can be fixed). */
export function invalidNetworks(networks: readonly string[]): string[] {
    return networks.filter((n) => parseCidr(n) === undefined);
}

/** Whether `address` lies in `cidr`. */
function inCidr(address: { v6: boolean; value: bigint }, cidr: Cidr): boolean {
    if (address.v6 !== cidr.v6) { return false; }
    const width = cidr.v6 ? 128 : 32;
    const mask = cidr.bits === 0 ? 0n : ((1n << BigInt(cidr.bits)) - 1n) << BigInt(width - cidr.bits);
    return (address.value & mask) === cidr.base;
}

/**
 * Whether a peer may use the server without the key: loopback always, and the
 * `networks` given (the configured `mcpServer.keylessNetworks`); an
 * IPv4-mapped IPv6 address counts as its IPv4. Invalid entries match nothing.
 */
export function isTrustedMcpPeer(remoteAddress: string | undefined, networks: readonly string[] = []): boolean {
    if (!remoteAddress) { return false; }
    const raw = remoteAddress.toLowerCase().replace(/^::ffff:(?=\d+\.\d+\.\d+\.\d+$)/, '');
    const v4 = parseIPv4(raw);
    const v6 = v4 === undefined ? parseIPv6(raw) : undefined;
    if (v4 === undefined && v6 === undefined) { return false; }
    const address = { v6: v4 === undefined, value: (v4 ?? v6)! };
    return [...MCP_LOOPBACK_NETWORKS, ...networks].some((n) => {
        const cidr = parseCidr(n);
        return cidr !== undefined && inCidr(address, cidr);
    });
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
