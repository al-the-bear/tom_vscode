/**
 * A registry of ports: functions or objects one layer needs from a layer it
 * must not import, registered by that layer at activation. The services' host
 * ports (services/hostPorts.ts) and the tools' ports (tools/toolPorts.ts) are
 * two of them; the handlers register both (handlers/hostPortsLive.ts).
 */

/** A port was asked for before it was registered. */
export class PortMissingError extends Error {
    constructor(registry: string, port: string) {
        super(`The ${registry} port "${port}" is not registered (the handlers register it at activation).`);
        this.name = 'PortMissingError';
    }
}

export interface PortRegistry<P extends object> {
    /** Register (or replace) ports. */
    register(ports: Partial<P>): void;
    /** Forget every port (tests). */
    clear(): void;
    /** Whether port `name` is registered. */
    has(name: keyof P): boolean;
    /** Port `name`; throws {@link PortMissingError} while it is not registered. */
    get<K extends keyof P>(name: K): P[K];
}

/** A registry for the ports `P`; `label` names it in the error a missing port raises. */
export function createPortRegistry<P extends object>(label: string): PortRegistry<P> {
    let registered: Partial<P> = {};
    return {
        register(ports) { registered = { ...registered, ...ports }; },
        clear() { registered = {}; },
        has(name) { return registered[name] !== undefined; },
        get(name) {
            const port = registered[name];
            if (port === undefined) { throw new PortMissingError(label, String(name)); }
            return port as P[typeof name];
        },
    };
}
