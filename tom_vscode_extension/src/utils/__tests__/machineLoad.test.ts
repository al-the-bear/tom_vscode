/**
 * The machine's memory and processor load for @TOM VSC › RESOURCES (src/utils/machineLoad.ts, vscimpb194).
 *
 *   ML-1 macOS: `vm_stat` (free + inactive + speculative pages) gives the available memory, `sysctl vm.swapusage` the
 *        swap; unreadable output answers null
 *   ML-2 Linux: /proc/meminfo's MemAvailable and SwapTotal / SwapFree
 *   ML-3 the processor: the busy share of all cores between two samples; no time between them is null
 *   ML-4 the sampler per platform: darwin from vm_stat, linux from meminfo, win32 from freemem (no swap, no load
 *        average); a failed command falls back to freemem; the first sample waits once for a second sample, later
 *        ones measure from the previous sample
 *   ML-5 the warnings: memory over 90 %, load over 85 % of the cores
 *   ML-6 the extensions' share (their CPU over all cores) and the status-bar tooltip lines
 */

import test, { describe } from 'node:test';
import assert from 'node:assert/strict';

import {
    CPU_WARN_PERCENT, FIRST_CPU_SAMPLE_GAP_MS, MEMORY_WARN_PERCENT, MachineSampler, cpuBusyPercent, cpuTimes, extensionShare,
    machineTooltipLines, parseMeminfo, parseSwapUsage, parseVmStatAvailableKb, type CoreTimes, type MachineProbe,
} from '../machineLoad.js';

const VM_STAT = `Mach Virtual Memory Statistics: (page size of 16384 bytes)
Pages free:                              500000.
Pages active:                            500000.
Pages inactive:                          600000.
Pages speculative:                         2000.
Pages throttled:                              0.
Pages wired down:                        150000.
Pages purgeable:                           3000.
"Translation faults":                 123456789.
Pages copy-on-write:                    1234567.
Pages occupied by compressor:            100000.
`;
const SWAPUSAGE = 'vm.swapusage: total = 2048.00M  used = 1024.25M  free = 1023.75M  (encrypted)\n';
const MEMINFO = `MemTotal:       32768000 kB
MemFree:         1000000 kB
MemAvailable:   12000000 kB
Buffers:          500000 kB
Cached:          9000000 kB
SwapCached:            0 kB
SwapTotal:       8000000 kB
SwapFree:        6000000 kB
`;

const core = (busy: number, idle: number): CoreTimes => ({ times: { user: busy, nice: 0, sys: 0, idle, irq: 0 } });

/** A probe whose cores advance by `step` (busy, idle per core) on every read. */
function probe(platform: NodeJS.Platform, over: Partial<MachineProbe> = {}, step: [number, number] = [300, 700]): MachineProbe & { slept: number[]; ran: string[] } {
    let reads = 0;
    const slept: number[] = [];
    const ran: string[] = [];
    return {
        platform,
        totalmem: () => 32 * 1024 * 1024 * 1024,
        freemem: () => 4 * 1024 * 1024 * 1024,
        cpus: () => { const n = reads++; return [core(n * step[0], n * step[1]), core(n * step[0], n * step[1])]; },
        loadavg: () => [2.5, 1.75, 1.25],
        run: async (command, args) => {
            ran.push([command, ...args].join(' '));
            return command === 'vm_stat' ? VM_STAT : command === 'sysctl' ? SWAPUSAGE : null;
        },
        readFile: async (file) => (file === '/proc/meminfo' ? MEMINFO : null),
        sleep: async (ms) => { slept.push(ms); },
        slept,
        ran,
        ...over,
    } as MachineProbe & { slept: number[]; ran: string[] };
}

describe('machineLoad', () => {
    test('ML-1: macOS vm_stat and swapusage', () => {
        assert.equal(parseVmStatAvailableKb(VM_STAT), ((500000 + 600000 + 2000) * 16384) / 1024);
        assert.equal(parseVmStatAvailableKb('nonsense'), null);
        assert.equal(parseVmStatAvailableKb('Mach Virtual Memory Statistics: (page size of 4096 bytes)\nPages free: 1.\n'), null, 'inactive missing');
        assert.deepEqual(parseSwapUsage(SWAPUSAGE), { totalKb: 2048 * 1024, usedKb: Math.round(1024.25 * 1024) });
        assert.deepEqual(parseSwapUsage('vm.swapusage: total = 1.50G  used = 0.00M  free = 1.50G'), { totalKb: 1.5 * 1024 * 1024, usedKb: 0 });
        assert.equal(parseSwapUsage(''), null);
    });

    test('ML-2: Linux /proc/meminfo', () => {
        assert.deepEqual(parseMeminfo(MEMINFO), { totalKb: 32768000, availableKb: 12000000, swapTotalKb: 8000000, swapFreeKb: 6000000 });
        assert.deepEqual(parseMeminfo('MemTotal: 100 kB\n'), { totalKb: 100, availableKb: null, swapTotalKb: null, swapFreeKb: null });
    });

    test('ML-3: the processor between two samples', () => {
        const a = cpuTimes([core(100, 900), core(200, 800)]);
        assert.deepEqual(a, { idle: 1700, total: 2000 });
        const b = cpuTimes([core(400, 1600), core(500, 1500)]);
        assert.equal(cpuBusyPercent(a, b), 30, '600 busy of 2000');
        assert.equal(cpuBusyPercent(a, a), null, 'no time passed');
    });

    test('ML-4: the sampler per platform', async () => {
        const mac = probe('darwin');
        const sampler = new MachineSampler(mac);
        const first = await sampler.sample();
        assert.deepEqual(mac.slept, [FIRST_CPU_SAMPLE_GAP_MS], 'the first sample takes a second one a second later');
        assert.deepEqual(mac.ran.sort(), ['sysctl vm.swapusage', 'vm_stat']);
        const totalKb = 32 * 1024 * 1024;
        const availableKb = ((500000 + 600000 + 2000) * 16384) / 1024;
        assert.equal(first.memory.totalKb, totalKb);
        assert.equal(first.memory.usedKb, totalKb - availableKb, 'used = total − available (vm_stat)');
        assert.deepEqual(first.swap, { totalKb: 2048 * 1024, usedKb: Math.round(1024.25 * 1024) });
        assert.equal(first.cpu.percent, 30);
        assert.equal(first.cpu.cores, 2);
        assert.deepEqual(first.cpu.loadAverage, [2.5, 1.75, 1.25]);
        await sampler.sample();
        assert.deepEqual(mac.slept, [FIRST_CPU_SAMPLE_GAP_MS], 'later samples measure from the previous one, without waiting');

        const linux = await new MachineSampler(probe('linux')).sample();
        assert.equal(linux.memory.usedKb, totalKb - 12000000, 'MemAvailable');
        assert.deepEqual(linux.swap, { totalKb: 8000000, usedKb: 2000000 });
        assert.deepEqual(linux.cpu.loadAverage, [2.5, 1.75, 1.25]);

        const win = probe('win32', { loadavg: () => [0, 0, 0] });
        const windows = await new MachineSampler(win).sample();
        assert.equal(windows.memory.usedKb, totalKb - 4 * 1024 * 1024, 'freemem');
        assert.equal(windows.swap, null);
        assert.equal(windows.cpu.loadAverage, null, 'Windows has no load average');
        assert.deepEqual(win.ran, [], 'no command on Windows');

        const broken = await new MachineSampler(probe('darwin', { run: async () => null })).sample();
        assert.equal(broken.memory.usedKb, totalKb - 4 * 1024 * 1024, 'vm_stat failed: freemem');
        assert.equal(broken.swap, null);
        const noSwap = await new MachineSampler(probe('darwin', { run: async (c) => (c === 'vm_stat' ? VM_STAT : 'vm.swapusage: total = 0.00M  used = 0.00M  free = 0.00M') })).sample();
        assert.equal(noSwap.swap, null, 'no swap configured: none shown');
    });

    test('ML-5: the warnings', async () => {
        assert.equal(MEMORY_WARN_PERCENT, 90);
        assert.equal(CPU_WARN_PERCENT, 85);
        const calm = await new MachineSampler(probe('win32')).sample();
        assert.deepEqual([calm.memory.warn, calm.cpu.warn], [false, false]);
        const full = await new MachineSampler(probe('win32', { freemem: () => 2 * 1024 * 1024 * 1024 }, [900, 100])).sample();
        assert.ok(full.memory.percent > 90);
        assert.equal(full.cpu.percent, 90);
        assert.deepEqual([full.memory.warn, full.cpu.warn], [true, true]);
    });

    test('ML-6: the extensions\' share and the tooltip lines', async () => {
        assert.deepEqual(extensionShare([{ rssKb: 100, cpu: 40 }, { rssKb: 50, cpu: null }, { rssKb: 10, cpu: 20 }], 4), { rssKb: 160, cpuPercent: 15 });
        assert.deepEqual(extensionShare([{ rssKb: 5, cpu: null }], 4), { rssKb: 5, cpuPercent: null });
        const load = await new MachineSampler(probe('darwin')).sample();
        const kb = (n: number): string => `${Math.round(n / 1024)} MB`;
        const lines = machineTooltipLines(load, kb);
        assert.equal(lines.length, 2);
        assert.match(lines[0], /^Machine memory: \d+ % used \(\d+ MB of 32768 MB\), swap 1024 MB of 2048 MB$/);
        assert.equal(lines[1], 'Machine processor: 30 % of 2 cores, load 2.50 / 1.75 / 1.25');
        const full = await new MachineSampler(probe('win32', { freemem: () => 1024 }, [900, 100])).sample();
        const warned = machineTooltipLines(full, kb);
        assert.match(warned[0], /short of memory$/);
        assert.match(warned[1], /of 2 cores — busy$/);
    });
});
