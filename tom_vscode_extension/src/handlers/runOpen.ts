/**
 * A run's state chip in @TOM › RUNS opens that run (vscimpb209): its window brought to the front, the run selected
 * there — as selecting it in the PROCESS view's Runs list does: the PROCESS view, the queue and the chat variables follow it — and what its
 * state points at opened: the question waiting there for *waiting for user*, else the queue editor on that run.
 *
 * - A run of this window: selected and shown here.
 * - Another window's: the window is resolved as the other window links resolve it (`entryFrontWindowResolver`: a window
 *   reloaded since, by the live window of its quest), sent an `openRun` request through the cross-window request
 *   channel (services/windowRequests.ts), and brought to the front. A window that cannot be reached (no heartbeat) gets
 *   no request: it is still brought to the front when it can be, and a notice says to pick the run there.
 *
 * The decisions are {@link planRunOpen} (pure); the steps run through {@link RunOpenDeps}, live or a test's.
 */

/** What a run's chip opens there: the waiting question, or the queue editor on the run. */
export type RunOpenShow = 'question' | 'queue';

/** The chip's click, as the RUNS page posts it. */
export interface RunOpenRequest {
    windowId: string;
    run: string;
    /** The run's state as the view shows it (`waiting for user`, `running`, …). */
    state: string;
    /** The window's quest (the resolver's fallback for a reloaded window). */
    quest?: string;
}

/** What the chip of a run in `state` opens. */
export function runOpenShowOf(state: string): RunOpenShow {
    return state === 'waiting for user' ? 'question' : 'queue';
}

export interface RunOpenPlan {
    /** The run is this window's: selected and shown here, no window switch. */
    here: boolean;
    /** The window to bring to the front and to send the request to. */
    target: string;
    show: RunOpenShow;
    /** Send the `openRun` request: the target answers (it has a heartbeat). */
    send: boolean;
}

/** The steps of a chip's click. */
export function planRunOpen(
    req: RunOpenRequest,
    thisWindow: string,
    resolve: (windowId: string, quest?: string) => string,
    isAlive: (windowId: string) => boolean,
): RunOpenPlan {
    const show = runOpenShowOf(req.state);
    if (req.windowId === thisWindow) { return { here: true, target: thisWindow, show, send: false }; }
    const target = resolve(req.windowId, req.quest) || req.windowId;
    if (target === thisWindow) { return { here: true, target, show, send: false }; }
    return { here: false, target, show, send: isAlive(target) };
}

/** What opening a run runs on. */
export interface RunOpenDeps {
    thisWindow: string;
    resolve(windowId: string, quest?: string): string;
    isAlive(windowId: string): boolean;
    /** Send the `openRun` request to a window; answers whether it was written. */
    send(windowId: string, run: string, show: RunOpenShow): boolean;
    /** Bring a window to the front; answers whether it could. */
    bring(windowId: string): Promise<boolean>;
    /** Select a run of this window's quest (ProcessStateStore.selectRun); an error when it has none of that name. */
    selectRun(run: string): { ok: true } | { ok: false; error: string };
    /** This window's current run. */
    currentRun(): string | undefined;
    /** Open the question waiting in `run` (the Q&A editor on it) or the queue editor on `run`. */
    showQuestion(run: string): Promise<unknown>;
    showQueue(run: string): Promise<unknown>;
    /** A short notice. */
    notify(message: string): void;
}

/** In this window: run `run` selected (unless it is the current one already) and what `show` names opened. */
export async function openRunHere(run: string, show: RunOpenShow, deps: Pick<RunOpenDeps, 'selectRun' | 'currentRun' | 'showQuestion' | 'showQueue' | 'notify'>): Promise<boolean> {
    if (deps.currentRun() !== run) {
        const selected = deps.selectRun(run);
        if (!selected.ok) { deps.notify(`RUNS: ${selected.error}`); return false; }
    }
    await (show === 'question' ? deps.showQuestion(run) : deps.showQueue(run));
    return true;
}

/** A chip's click: here, or in its window through the request channel; the window brought to the front. Answers the plan. */
export async function openRunFromView(req: RunOpenRequest, deps: RunOpenDeps): Promise<RunOpenPlan> {
    const plan = planRunOpen(req, deps.thisWindow, deps.resolve, deps.isAlive);
    if (plan.here) {
        await openRunHere(req.run, plan.show, deps);
        return plan;
    }
    const sent = plan.send && deps.send(plan.target, req.run, plan.show);
    const front = await deps.bring(plan.target);
    if (!sent) {
        deps.notify(front
            ? `That window does not answer: pick run ${req.run} there yourself.`
            : `That window is gone (closed, or not answering): run ${req.run} cannot be opened there.`);
    } else if (!front) {
        deps.notify(`Run ${req.run} is selected in its window${req.quest ? ` (${req.quest})` : ''}; switch to that window.`);
    }
    return plan;
}
