/**
 * IP addresses and CIDR ranges: parsing an address or a range (IPv4 and IPv6, `::` shortening and an embedded IPv4
 * tail allowed) and checking whether an address lies in a range. Shared by the MCP server's peer check
 * (utils/mcpPeerAccess.ts) and the remote control's settings and addresses (utils/remoteControlSettings.ts).
 *
 * Pure and vscode-free. Tested in `__tests__/cidr.test.ts` (and through `mcpPeerAccess.test.ts`).
 */

/** A parsed CIDR range: its family, its masked address and its prefix length. */
export interface Cidr {
    v6: boolean;
    base: bigint;
    bits: number;
}

/** A parsed address: its family and its value. */
export interface IpAddress {
    v6: boolean;
    value: bigint;
}

/** An IPv4 address as a number, or undefined. */
export function parseIPv4(text: string): bigint | undefined {
    const octets = text.split('.');
    if (octets.length !== 4 || !octets.every((o) => /^\d{1,3}$/.test(o) && Number(o) <= 255)) { return undefined; }
    return octets.reduce((acc, o) => (acc << 8n) | BigInt(Number(o)), 0n);
}

/** An IPv6 address as a number (`::` shortening and an embedded IPv4 tail allowed, a `%zone` ignored), or undefined. */
export function parseIPv6(text: string): bigint | undefined {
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

/** An address (an IPv4-mapped IPv6 address read as its IPv4), or undefined when it is none. */
export function parseIpAddress(text: string | undefined): IpAddress | undefined {
    if (!text) { return undefined; }
    const raw = text.trim().toLowerCase().replace(/^::ffff:(?=\d+\.\d+\.\d+\.\d+$)/, '');
    const v4 = parseIPv4(raw);
    const v6 = v4 === undefined ? parseIPv6(raw) : undefined;
    if (v4 === undefined && v6 === undefined) { return undefined; }
    return { v6: v4 === undefined, value: (v4 ?? v6)! };
}

const maskOf = (bits: number, width: number): bigint => (bits === 0 ? 0n : ((1n << BigInt(bits)) - 1n) << BigInt(width - bits));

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
    return { v6: v4 === undefined, base: (v4 ?? v6)! & maskOf(bits, width), bits };
}

/** The entries of `ranges` that are no CIDR range (so they can be named and fixed). */
export function invalidCidrs(ranges: readonly string[]): string[] {
    return ranges.filter((n) => parseCidr(n) === undefined);
}

/** Whether `address` lies in `cidr`. */
export function inCidr(address: IpAddress, cidr: Cidr): boolean {
    if (address.v6 !== cidr.v6) { return false; }
    return (address.value & maskOf(cidr.bits, cidr.v6 ? 128 : 32)) === cidr.base;
}

/** Whether the address text lies in one of `ranges` (invalid ranges match nothing, an invalid address none). */
export function addressInRanges(address: string | undefined, ranges: readonly string[]): boolean {
    const parsed = parseIpAddress(address);
    if (!parsed) { return false; }
    return ranges.some((r) => {
        const cidr = parseCidr(r);
        return cidr !== undefined && inCidr(parsed, cidr);
    });
}
