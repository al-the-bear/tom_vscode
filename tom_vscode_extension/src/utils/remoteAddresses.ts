/**
 * The remote control's addresses (the idea remote_control, part-server, Addresses and protocols): which of the
 * machine's network interfaces the Remote Server listens on, how the address list changes, and the checks every
 * request passes against where it arrived.
 *
 * - {@link remoteListenAddresses}: the interfaces matched against the configured ranges — localhost always, the LAN
 *   addresses (in a LAN range and not in a VPN range) while the local network is on, the VPN addresses; a range with
 *   no matching interface named as missing ("VPN address not found"). Never every interface (Decisions IDEA-1).
 * - {@link sameAddresses}: whether two address lists name the same addresses (a change makes listeners and a new
 *   server certificate).
 * - {@link isServedAddress}: whether a listener's address is still configured (else the request gets 403).
 * - {@link remoteHostAllowed}: the Host-header check against DNS-rebinding pages — the header must name localhost or
 *   one of the served addresses, with the listener's port or none.
 * - {@link remoteOriginAllowed}: a WebSocket upgrade's `Origin` against the server's own addresses.
 * - {@link resumedFromSleep}: a timer tick that came much later than planned (the machine slept).
 *
 * Built on utils/cidr.ts. Pure and vscode-free. Tested in `__tests__/remoteAddresses.test.ts`.
 */

import { addressInRanges, parseIpAddress } from './cidr';

/** The localhost addresses: plain HTTP. */
export const REMOTE_LOCALHOST_ADDRESSES: readonly string[] = ['127.0.0.1', '::1'];

/** How often the interfaces are checked again (ms). */
export const REMOTE_ADDRESS_CHECK_MS = 60_000;

/** One address of a network interface, in the shape `os.networkInterfaces()` gives. */
export interface RemoteInterfaceAddress {
    address: string;
    family: string | number;
    internal: boolean;
}

/** The interfaces by name, as `os.networkInterfaces()` gives them. */
export type RemoteInterfaces = Readonly<Record<string, readonly RemoteInterfaceAddress[] | undefined>>;

/** The ranges the addresses are taken from (the resolved settings' keys). */
export interface RemoteAddressSettings {
    localNetwork: boolean;
    lanRanges: readonly string[];
    vpnRanges: readonly string[];
}

/** The addresses the server listens on. */
export interface RemoteListenAddresses {
    /** Plain HTTP: `127.0.0.1` and `::1`. */
    localhost: string[];
    /** HTTPS: the local network's addresses (in a LAN range, not in a VPN range). */
    lan: string[];
    /** HTTPS: the fleet VPN's addresses. */
    vpn: string[];
    /** The ranges without a matching interface, as the Status Page names them. */
    missing: string[];
}

/** An interface address without its zone, lower case. */
function bare(address: string): string {
    const zone = address.indexOf('%');
    return (zone >= 0 ? address.slice(0, zone) : address).toLowerCase();
}

/**
 * The addresses to listen on, from the interfaces and the ranges (see the module comment). Internal interfaces and
 * link-local IPv6 addresses (`fe80::/10`, they need a zone) are never served off localhost. Each list is sorted and
 * holds an address once.
 */
export function remoteListenAddresses(interfaces: RemoteInterfaces, settings: RemoteAddressSettings): RemoteListenAddresses {
    const lan = new Set<string>();
    const vpn = new Set<string>();
    for (const list of Object.values(interfaces)) {
        for (const entry of list ?? []) {
            if (entry.internal) { continue; }
            const address = bare(entry.address);
            if (/^fe[89ab][0-9a-f]:/.test(address)) { continue; }
            if (!parseIpAddress(address)) { continue; }
            if (addressInRanges(address, settings.vpnRanges)) {
                vpn.add(address);
            } else if (settings.localNetwork && addressInRanges(address, settings.lanRanges)) {
                lan.add(address);
            }
        }
    }
    const missing: string[] = [];
    if (settings.localNetwork && settings.lanRanges.length && !lan.size) {
        missing.push(`local network address not found (${settings.lanRanges.join(', ')})`);
    }
    if (settings.vpnRanges.length && !vpn.size) {
        missing.push(`VPN address not found (${settings.vpnRanges.join(', ')})`);
    }
    return { localhost: [...REMOTE_LOCALHOST_ADDRESSES], lan: [...lan].sort(), vpn: [...vpn].sort(), missing };
}

/** The HTTPS addresses (LAN and VPN), sorted. */
export function remoteNetworkAddresses(addresses: Pick<RemoteListenAddresses, 'lan' | 'vpn'>): string[] {
    return [...new Set([...addresses.lan, ...addresses.vpn])].sort();
}

/** Whether two address lists name the same addresses (order and duplicates aside). */
export function sameAddresses(a: readonly string[], b: readonly string[]): boolean {
    const x = [...new Set(a.map(bare))].sort();
    const y = [...new Set(b.map(bare))].sort();
    return x.length === y.length && x.every((v, i) => v === y[i]);
}

/** An address as two parsed values compare (an IPv4-mapped IPv6 address read as its IPv4). */
function sameAddress(a: string, b: string): boolean {
    const x = parseIpAddress(bare(a));
    const y = parseIpAddress(bare(b));
    return !!x && !!y && x.v6 === y.v6 && x.value === y.value;
}

/** Whether `local` (the address a request arrived on) is one of the addresses served now. */
export function isServedAddress(local: string | undefined, addresses: RemoteListenAddresses): boolean {
    if (!local) { return false; }
    return [...addresses.localhost, ...addresses.lan, ...addresses.vpn].some((a) => sameAddress(a, local));
}

/** A Host header (or an Origin's host part) split into its name and port; undefined when it is none. */
export function parseHostHeader(host: string | undefined): { name: string; port?: number } | undefined {
    if (!host) { return undefined; }
    const text = host.trim().toLowerCase();
    const v6 = /^\[([0-9a-f:.%]+)\](?::(\d{1,5}))?$/.exec(text);
    if (v6) { return { name: v6[1], ...(v6[2] ? { port: Number(v6[2]) } : {}) }; }
    const other = /^([a-z0-9.-]+)(?::(\d{1,5}))?$/.exec(text);
    if (!other) { return undefined; }
    return { name: other[1], ...(other[2] ? { port: Number(other[2]) } : {}) };
}

/**
 * Whether a request's Host header names this server: `localhost` or one of the served addresses, with `port` (the
 * listener's) or no port. Anything else — another name, a public address, a wrong port — is refused, so a page in a
 * browser on the same machine cannot reach the server by a DNS name it rebinds to 127.0.0.1.
 */
export function remoteHostAllowed(host: string | undefined, port: number, addresses: RemoteListenAddresses): boolean {
    const parsed = parseHostHeader(host);
    if (!parsed) { return false; }
    if (parsed.port !== undefined && parsed.port !== port) { return false; }
    if (parsed.name === 'localhost') { return true; }
    return isServedAddress(parsed.name, addresses);
}

/** Whether a WebSocket upgrade's `Origin` (`https://192.168.1.5:19400`) is the server itself on `port`. */
export function remoteOriginAllowed(origin: string | undefined, port: number, addresses: RemoteListenAddresses): boolean {
    if (!origin) { return false; }
    const m = /^(https?):\/\/([^/]+)$/i.exec(origin.trim());
    if (!m) { return false; }
    const parsed = parseHostHeader(m[2]);
    if (!parsed) { return false; }
    const scheme = m[1].toLowerCase();
    const effectivePort = parsed.port ?? (scheme === 'https' ? 443 : 80);
    return remoteHostAllowed(m[2], port, addresses) && effectivePort === port;
}

/** An address as a URL's host part (`[::1]` for IPv6). */
export function urlHost(address: string): string {
    return address.includes(':') ? `[${address}]` : address;
}

/** Whether a tick at `now` that was planned `intervalMs` after `last` came so late the machine must have slept. */
export function resumedFromSleep(last: number, now: number, intervalMs: number): boolean {
    return now - last > intervalMs * 2;
}
