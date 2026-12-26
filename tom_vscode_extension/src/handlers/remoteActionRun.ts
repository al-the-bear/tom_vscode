/**
 * Needs attention run actions started from a remote page (the idea remote_control, part-qa; Decisions BP-6,
 * DP-part-qa-1): a confirmed run in the master window, its output's end and its exit code shown on the phone.
 *
 * - **In a terminal**: a VS Code terminal of the master window named after the action (`Action: <label>`), shown
 *   without the focus; the command runs through the terminal's shell integration (VS Code 1.93+), which gives the
 *   output and the exit code.
 * - **As a background process**: when the shell has no integration within a few seconds, the terminal is closed and
 *   the command runs as a background process instead, its whole output in the output channel "Tom AI Remote Runs"; the
 *   page says so (`note`).
 * - **The tail**: the last 200 lines of each run are kept in memory (utils/outputTail.ts) for an hour after it ended;
 *   the page gets the last 40 as `attentionRun {id, state, tail, exitCode, mode, note}` — at once when it starts and
 *   ends, else at most once a second.
 * - **Stop**: an interrupt (Ctrl-C in the terminal, SIGINT to the process group), then a kill after 5 s.
 * - **Who hears**: the page that started a run, and every remote page open while it runs ({@link RemoteActionRuns.watchAll}).
 *
 * A folder that does not exist on this machine fails before anything starts. Nothing is written to a file.
 */

import { spawn } from 'child_process';
import * as fs from 'fs';
import * as vscode from 'vscode';

import { OutputTail } from '../utils/outputTail';

/** What a run starts. */
export interface RemoteRunSpec {
    /** The Needs attention item it runs for (the page shows the run under it). */
    id: string;
    /** The action's label: the terminal's name. */
    label: string;
    command: string;
    /** The working folder. */
    cwd: string;
    /** The shell; unset: the default shell. */
    shell?: string;
}

export type RemoteRunState = 'running' | 'done' | 'failed' | 'stopped';
export type RemoteRunMode = 'terminal' | 'process';

/** What the page is posted about a run. */
export interface RemoteRunView {
    type: 'attentionRun';
    id: string;
    /** The action's label and command (the page shows a run whose item is closed by itself). */
    label: string;
    command: string;
    state: RemoteRunState;
    /** The last lines of its output. */
    tail: string;
    exitCode: number | null;
    mode: RemoteRunMode;
    note?: string;
}

/** Who hears of a run: a page host's `post`. */
export interface RemoteRunListener { post(message: unknown): unknown }

/** What a started run reports. */
export interface RemoteRunEvents {
    data(chunk: string): void;
    /** The command ended; `code` undefined when unknown (the terminal closed, the process killed). */
    exit(code: number | undefined): void;
}

/** A started run's controls. */
export interface RemoteRunControls {
    /** Interrupt it. */
    interrupt(): void;
    /** End it for good. */
    kill(): void;
}

/** Where runs start: a terminal with shell integration, a background process, the output channel. */
export interface RemoteRunBackends {
    /** Start in a terminal; undefined when its shell has no integration in time (the terminal is closed then). */
    startInTerminal(spec: RemoteRunSpec, events: RemoteRunEvents): Promise<RemoteRunControls | undefined>;
    startProcess(spec: RemoteRunSpec, events: RemoteRunEvents): RemoteRunControls;
    /** The output channel of background runs. */
    channel(): { append(text: string): void; appendLine(text: string): void };
}

/** The note a background run carries. */
export const NO_SHELL_INTEGRATION_NOTE = 'The terminal\'s shell has no shell integration: the command runs as a background process; its whole output is in the output channel "Tom AI Remote Runs" of the master window.';
/** The output channel of background runs. */
export const REMOTE_RUNS_CHANNEL = 'Tom AI Remote Runs';

interface RunRecord {
    spec: RemoteRunSpec;
    state: RemoteRunState;
    mode: RemoteRunMode;
    tail: OutputTail;
    exitCode: number | null;
    note?: string;
    stopRequested: boolean;
    endedAt?: number;
    controls?: RemoteRunControls;
    listeners: Set<RemoteRunListener>;
    flushTimer?: ReturnType<typeof setTimeout>;
    killTimer?: ReturnType<typeof setTimeout>;
}

/** Timings and sizes (tests shorten them). */
export interface RemoteRunOptions {
    throttleMs: number;
    killAfterMs: number;
    keepMs: number;
    tailLines: number;
    shownLines: number;
}

const DEFAULTS: RemoteRunOptions = { throttleMs: 1000, killAfterMs: 5000, keepMs: 3_600_000, tailLines: 200, shownLines: 40 };

/** The remote runs of this window. */
export class RemoteActionRuns {
    private readonly runs = new Map<string, RunRecord>();
    private readonly everyRun = new Set<RemoteRunListener>();
    private readonly opts: RemoteRunOptions;

    constructor(private readonly backends: RemoteRunBackends, opts: Partial<RemoteRunOptions> = {}, private readonly now: () => number = Date.now) {
        this.opts = { ...DEFAULTS, ...opts };
    }

    /** Start `spec`; `listener` hears of it. Refused: a folder not on this machine, a run of the item still running. */
    async start(spec: RemoteRunSpec, listener?: RemoteRunListener): Promise<{ ok: true; mode: RemoteRunMode } | { ok: false; error: string }> {
        this.prune();
        if (!fs.existsSync(spec.cwd) || !fs.statSync(spec.cwd).isDirectory()) { return { ok: false, error: `The folder ${spec.cwd} does not exist on this machine; nothing was run.` }; }
        if (this.runs.get(spec.id)?.state === 'running') { return { ok: false, error: 'This item\'s command is still running.' }; }
        const run: RunRecord = { spec, state: 'running', mode: 'terminal', tail: new OutputTail(this.opts.tailLines), exitCode: null, stopRequested: false, listeners: new Set(listener ? [listener] : []) };
        this.runs.set(spec.id, run);
        const events = (mode: RemoteRunMode): RemoteRunEvents => ({
            data: (chunk) => {
                if (run.mode !== mode) { return; }
                run.tail.push(chunk);
                if (mode === 'process') { this.backends.channel().append(chunk); }
                this.soon(run);
            },
            exit: (code) => { if (run.mode === mode) { this.ended(run, code); } },
        });
        try {
            run.controls = await this.backends.startInTerminal(spec, events('terminal'));
        } catch {
            run.controls = undefined;
        }
        if (!run.controls) {
            run.mode = 'process';
            run.note = NO_SHELL_INTEGRATION_NOTE;
            const channel = this.backends.channel();
            channel.appendLine(`=== ${spec.label}: ${spec.command} (in ${spec.cwd}${spec.shell ? `, shell ${spec.shell}` : ''}) ===`);
            run.controls = this.backends.startProcess(spec, events('process'));
        }
        if (run.state === 'running') { this.emit(run); }
        return { ok: true, mode: run.mode };
    }

    /** Stop the run of item `id`: an interrupt, then a kill after a while. False when nothing of it runs. */
    stop(id: string): boolean {
        const run = this.runs.get(id);
        if (!run || run.state !== 'running' || !run.controls) { return false; }
        run.stopRequested = true;
        run.controls.interrupt();
        if (!run.killTimer) {
            run.killTimer = setTimeout(() => { run.killTimer = undefined; if (run.state === 'running') { run.controls?.kill(); } }, this.opts.killAfterMs);
            run.killTimer.unref?.();
        }
        return true;
    }

    /** `listener` hears of every run (a remote page open now). */
    watchAll(listener: RemoteRunListener): void { this.everyRun.add(listener); }

    /** `listener` hears of nothing any more (its page closed). */
    unwatch(listener: RemoteRunListener): void {
        this.everyRun.delete(listener);
        for (const run of this.runs.values()) { run.listeners.delete(listener); }
    }

    /** What the page shows of item `id`'s run (undefined: none kept). */
    view(id: string): RemoteRunView | undefined {
        const run = this.runs.get(id);
        return run ? this.viewOf(run) : undefined;
    }

    /** Every run kept (running, or ended within the hour). */
    views(): RemoteRunView[] {
        this.prune();
        return [...this.runs.values()].map((r) => this.viewOf(r));
    }

    private viewOf(run: RunRecord): RemoteRunView {
        return {
            type: 'attentionRun', id: run.spec.id, label: run.spec.label, command: run.spec.command, state: run.state, tail: run.tail.text(this.opts.shownLines), exitCode: run.exitCode, mode: run.mode,
            ...(run.note ? { note: run.note } : {}),
        };
    }

    private ended(run: RunRecord, code: number | undefined): void {
        if (run.state !== 'running') { return; }
        run.exitCode = code ?? null;
        run.state = run.stopRequested ? 'stopped' : code === 0 ? 'done' : 'failed';
        run.endedAt = this.now();
        if (run.killTimer) { clearTimeout(run.killTimer); run.killTimer = undefined; }
        if (run.mode === 'process') { this.backends.channel().appendLine(`=== ${run.spec.label}: ${run.state}${code !== undefined ? ` (exit code ${code})` : ''} ===`); }
        this.emit(run);
    }

    /** A change: posted at most once per throttle interval. */
    private soon(run: RunRecord): void {
        if (run.flushTimer) { return; }
        run.flushTimer = setTimeout(() => { run.flushTimer = undefined; this.emit(run); }, this.opts.throttleMs);
        run.flushTimer.unref?.();
    }

    private emit(run: RunRecord): void {
        if (run.flushTimer) { clearTimeout(run.flushTimer); run.flushTimer = undefined; }
        const view = this.viewOf(run);
        for (const l of new Set([...run.listeners, ...this.everyRun])) {
            try { void l.post(view); } catch { /* a page gone meanwhile */ }
        }
    }

    /** Runs ended more than the keeping time ago are forgotten. */
    private prune(): void {
        const now = this.now();
        for (const [id, run] of this.runs) {
            if (run.endedAt !== undefined && now - run.endedAt > this.opts.keepMs) { this.runs.delete(id); }
        }
    }
}

/** How long a new terminal's shell may take to report its shell integration. */
export const SHELL_INTEGRATION_WAIT_MS = 4000;

/** A terminal of this window with shell integration; undefined (the terminal closed) when none comes in time. */
export async function startInTerminal(spec: RemoteRunSpec, events: RemoteRunEvents, waitMs = SHELL_INTEGRATION_WAIT_MS): Promise<RemoteRunControls | undefined> {
    const terminal = vscode.window.createTerminal({ name: `Action: ${spec.label}`, cwd: spec.cwd, ...(spec.shell ? { shellPath: spec.shell } : {}) });
    terminal.show(true);
    const integration = terminal.shellIntegration ?? await new Promise<vscode.TerminalShellIntegration | undefined>((resolve) => {
        const sub = vscode.window.onDidChangeTerminalShellIntegration((e) => {
            if (e.terminal !== terminal) { return; }
            sub.dispose();
            clearTimeout(timer);
            resolve(e.shellIntegration);
        });
        const timer = setTimeout(() => { sub.dispose(); resolve(undefined); }, waitMs);
    });
    if (!integration) { terminal.dispose(); return undefined; }
    const execution = integration.executeCommand(spec.command);
    let done = false;
    const finish = (code: number | undefined): void => {
        if (done) { return; }
        done = true;
        endSub.dispose();
        closeSub.dispose();
        events.exit(code);
    };
    const endSub = vscode.window.onDidEndTerminalShellExecution((e) => { if (e.execution === execution) { finish(e.exitCode); } });
    const closeSub = vscode.window.onDidCloseTerminal((t) => { if (t === terminal) { finish(undefined); } });
    void (async () => {
        try { for await (const chunk of execution.read()) { events.data(chunk); } } catch { /* the terminal went away */ }
    })();
    return { interrupt: () => terminal.sendText('\x03', false), kill: () => terminal.dispose() };
}

/** A background process (its own process group, so a stop reaches what it started). */
export function startProcess(spec: RemoteRunSpec, events: RemoteRunEvents): RemoteRunControls {
    const group = process.platform !== 'win32';
    const child = spawn(spec.command, { cwd: spec.cwd, shell: spec.shell ?? true, stdio: ['ignore', 'pipe', 'pipe'], detached: group });
    let done = false;
    const finish = (code: number | undefined): void => { if (!done) { done = true; events.exit(code); } };
    child.stdout?.on('data', (b: Buffer) => events.data(b.toString('utf8')));
    child.stderr?.on('data', (b: Buffer) => events.data(b.toString('utf8')));
    child.on('error', (e) => { events.data(`${e.message}\n`); finish(undefined); });
    child.on('close', (code) => finish(code ?? undefined));
    const signal = (sig: NodeJS.Signals): void => {
        try {
            if (group && child.pid) { process.kill(-child.pid, sig); } else { child.kill(sig); }
        } catch { /* already gone */ }
    };
    return { interrupt: () => signal('SIGINT'), kill: () => signal('SIGKILL') };
}

let channel: vscode.OutputChannel | undefined;

/** The live backends: this window's terminals, background processes, the "Tom AI Remote Runs" channel. */
export const LIVE_REMOTE_RUN_BACKENDS: RemoteRunBackends = {
    startInTerminal: (spec, events) => startInTerminal(spec, events),
    startProcess,
    channel: () => (channel ??= vscode.window.createOutputChannel(REMOTE_RUNS_CHANNEL)),
};

let runs: RemoteActionRuns | undefined;

/** This window's remote runs. */
export function remoteActionRuns(): RemoteActionRuns {
    return (runs ??= new RemoteActionRuns(LIVE_REMOTE_RUN_BACKENDS));
}

/** Replace this window's remote runs (tests); undefined makes the live ones again on use. */
export function setRemoteActionRunsForTests(r: RemoteActionRuns | undefined): void {
    runs = r;
}
