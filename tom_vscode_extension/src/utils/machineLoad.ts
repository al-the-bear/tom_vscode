/**
 * The local machine's memory use and processor load for @TOM VSC › RESOURCES (vscimpb194). No vscode: the platform's
 * figures come in through {@link MachineProbe}, so every platform's output is testable on any machine.
 *
 * - **Memory**: used = total − available. "Free" undercounts what the system can hand out at once on macOS and Linux,
 *   so available is taken where the platform tells it: macOS `vm_stat` (free + inactive + speculative pages), Linux
 *   `MemAvailable` of /proc/meminfo, elsewhere `os.freemem()`.
 * - **Swap**: macOS `sysctl vm.swapusage`, Linux /proc/meminfo (SwapTotal − SwapFree); none elsewhere.
 * - **Processor**: the busy share of all cores between two `os.cpus()` samples; the 1 / 5 / 15 minute load averages
 *   on macOS and Linux (Windows has none: `os.loadavg()` answers zeros there).
 */

/** Memory in use above this share of the total is a warning. */
export const MEMORY_WARN_PERCENT = 90;
/** Processor load above this share of all cores is a warning. */
export const CPU_WARN_PERCENT = 85;
/** The wait between the two samples of the first measurement, when there is no earlier one. */
export const FIRST_CPU_SAMPLE_GAP_MS = 1000;

/** One core's times as `os.cpus()` gives them (milliseconds). */
export interface CoreTimes {
    times: { user: number; nice: number; sys: number; idle: number; irq: number };
}

/** All cores' times summed: the idle time and the total. */
export interface CpuTimes {
    idle: number;
    total: number;
}

export function cpuTimes(cores: readonly CoreTimes[]): CpuTimes {
    let idle = 0;
    let total = 0;
    for (const c of cores) {
        const t = c.times;
        idle += t.idle;
        total += t.user + t.nice + t.sys + t.idle + t.irq;
    }
    return { idle, total };
}

/** The busy share of all cores between two samples, in percent (0–100); null when no time passed between them. */
export function cpuBusyPercent(before: CpuTimes, after: CpuTimes): number | null {
    const total = after.total - before.total;
    if (!(total > 0)) { return null; }
    const busy = total - (after.idle - before.idle);
    return Math.min(100, Math.max(0, (busy / total) * 100));
}

/** The available memory in KB from `vm_stat` output: free + inactive + speculative pages; null when unreadable. */
export function parseVmStatAvailableKb(text: string): number | null {
    const size = /page size of (\d+) bytes/.exec(text);
    if (!size) { return null; }
    const pageBytes = Number(size[1]);
    const pages = (name: string): number | null => {
        const m = new RegExp(`^Pages ${name}:\\s+(\\d+)\\.?\\s*$`, 'm').exec(text);
        return m ? Number(m[1]) : null;
    };
    const free = pages('free');
    const inactive = pages('inactive');
    if (free === null || inactive === null) { return null; }
    const speculative = pages('speculative') ?? 0;
    return Math.round(((free + inactive + speculative) * pageBytes) / 1024);
}

/** The figures of /proc/meminfo this needs, in KB; null fields when absent. */
export interface MeminfoFigures {
    totalKb: number | null;
    availableKb: number | null;
    swapTotalKb: number | null;
    swapFreeKb: number | null;
}

export function parseMeminfo(text: string): MeminfoFigures {
    const kb = (name: string): number | null => {
        const m = new RegExp(`^${name}:\\s+(\\d+)\\s*kB`, 'm').exec(text);
        return m ? Number(m[1]) : null;
    };
    return { totalKb: kb('MemTotal'), availableKb: kb('MemAvailable'), swapTotalKb: kb('SwapTotal'), swapFreeKb: kb('SwapFree') };
}

/** `sysctl vm.swapusage` (`total = 2048.00M  used = 1024.25M  free = …`) in KB; null when unreadable. */
export function parseSwapUsage(text: string): { totalKb: number; usedKb: number } | null {
    const amount = (name: string): number | null => {
        const m = new RegExp(`${name} = ([\\d.]+)([KMGT])`).exec(text);
        if (!m) { return null; }
        const factor = { K: 1, M: 1024, G: 1024 * 1024, T: 1024 * 1024 * 1024 }[m[2] as 'K' | 'M' | 'G' | 'T'];
        return Math.round(Number(m[1]) * factor);
    };
    const totalKb = amount('total');
    const usedKb = amount('used');
    return totalKb === null || usedKb === null ? null : { totalKb, usedKb };
}

/** What the sampler reads from the machine; replaceable in a test. */
export interface MachineProbe {
    platform: NodeJS.Platform;
    totalmem(): number;
    freemem(): number;
    cpus(): CoreTimes[];
    loadavg(): number[];
    /** A command's standard output, or null when it failed. */
    run(command: string, args: string[]): Promise<string | null>;
    /** A file's text, or null when it cannot be read. */
    readFile(file: string): Promise<string | null>;
    sleep(ms: number): Promise<void>;
}

export interface MachineLoad {
    memory: { totalKb: number; usedKb: number; percent: number; warn: boolean };
    swap: { totalKb: number; usedKb: number } | null;
    cpu: { percent: number | null; cores: number; loadAverage: [number, number, number] | null; warn: boolean };
}

/** Samples the machine; keeps the previous processor times so each load covers the time since the last sample. */
export class MachineSampler {
    private previous: CpuTimes | null = null;

    constructor(private readonly probe: MachineProbe) {}

    async sample(): Promise<MachineLoad> {
        const p = this.probe;
        const totalKb = Math.round(p.totalmem() / 1024);
        let availableKb: number | null = null;
        let swap: MachineLoad['swap'] = null;
        if (p.platform === 'darwin') {
            const [vm, sw] = await Promise.all([p.run('vm_stat', []), p.run('sysctl', ['vm.swapusage'])]);
            availableKb = vm === null ? null : parseVmStatAvailableKb(vm);
            swap = sw === null ? null : parseSwapUsage(sw);
        } else if (p.platform === 'linux') {
            const text = await p.readFile('/proc/meminfo');
            if (text !== null) {
                const info = parseMeminfo(text);
                availableKb = info.availableKb;
                if (info.swapTotalKb !== null && info.swapFreeKb !== null) {
                    swap = { totalKb: info.swapTotalKb, usedKb: info.swapTotalKb - info.swapFreeKb };
                }
            }
        }
        if (availableKb === null) { availableKb = Math.round(p.freemem() / 1024); }
        const usedKb = Math.max(0, Math.min(totalKb, totalKb - availableKb));
        const memPercent = totalKb > 0 ? (usedKb / totalKb) * 100 : 0;

        let before = this.previous;
        if (before === null) {
            before = cpuTimes(p.cpus());
            await p.sleep(FIRST_CPU_SAMPLE_GAP_MS);
        }
        const cores = p.cpus();
        const now = cpuTimes(cores);
        this.previous = now;
        const cpuPercent = cpuBusyPercent(before, now);
        const avg = p.loadavg();
        const loadAverage = p.platform === 'win32' || avg.length < 3 ? null : [avg[0], avg[1], avg[2]] as [number, number, number];
        return {
            memory: { totalKb, usedKb, percent: memPercent, warn: memPercent > MEMORY_WARN_PERCENT },
            swap: swap && swap.totalKb > 0 ? swap : null,
            cpu: { percent: cpuPercent, cores: cores.length, loadAverage, warn: cpuPercent !== null && cpuPercent > CPU_WARN_PERCENT },
        };
    }
}

/** This window's extension processes (the helpers and the extension host) as a share of the machine. */
export interface ExtensionShare {
    rssKb: number;
    /** Their CPU in percent of all cores; null when none was measured. */
    cpuPercent: number | null;
}

/** The extensions' share: their memory, and their CPU (`ps` reports percent of one core) over all cores. */
export function extensionShare(procs: ReadonlyArray<{ rssKb: number; cpu: number | null }>, cores: number): ExtensionShare {
    let rssKb = 0;
    let cpu: number | null = null;
    for (const p of procs) {
        rssKb += p.rssKb;
        if (p.cpu !== null) { cpu = (cpu ?? 0) + p.cpu; }
    }
    return { rssKb, cpuPercent: cpu === null || cores <= 0 ? null : Math.min(100, cpu / cores) };
}

/** The machine in one tooltip line each (the status-bar item). */
export function machineTooltipLines(load: MachineLoad, formatKb: (kb: number) => string): string[] {
    const lines = [`Machine memory: ${Math.round(load.memory.percent)} % used (${formatKb(load.memory.usedKb)} of ${formatKb(load.memory.totalKb)})`
        + (load.swap ? `, swap ${formatKb(load.swap.usedKb)} of ${formatKb(load.swap.totalKb)}` : '')
        + (load.memory.warn ? ' — short of memory' : '')];
    lines.push(`Machine processor: ${load.cpu.percent === null ? '—' : `${Math.round(load.cpu.percent)} %`} of ${load.cpu.cores} cores`
        + (load.cpu.loadAverage ? `, load ${load.cpu.loadAverage.map((n) => n.toFixed(2)).join(' / ')}` : '')
        + (load.cpu.warn ? ' — busy' : ''));
    return lines;
}
