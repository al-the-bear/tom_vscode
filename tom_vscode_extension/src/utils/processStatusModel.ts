/**
 * The Process status editor's rules (handlers/processStatus-handler.ts), pure: when the spec root's status matrix
 * is regenerated, and which runs have a spec section.
 *
 * The matrix (`tomspecs :spec-status`, services/specStatus.ts) is regenerated while the editor is open:
 * - when a step or phase of the run ends — the run's position moves (phase, step, sub-step, an iteration, completed);
 * - when a step starts — the run's Proceed queues its prompt and the step runs (the queue's step progress appears);
 * - when the editor's Refresh is pressed.
 * Opening the editor shows the matrix as it was last written (its time is shown); a spec root without one is run
 * once. A run costs about 80 seconds on a large specification, so one runs at a time and a change during a run
 * queues one more run, not one per change.
 */

/** The parts of a run's position and progress the refresh rule compares. */
export interface ProcessStatusPosition {
    quest: string;
    run: string;
    process: string;
    phase: string;
    phaseIteration: number;
    step: string;
    stepIteration: number;
    substep: string;
    substepIteration: number;
    completed: boolean;
    /** A step of the run is running (its Proceed's queue items are not done). */
    running: boolean;
}

/** The key the refresh rule compares: equal keys, nothing happened that needs a new matrix. */
export function processStatusKey(p: ProcessStatusPosition): string {
    return [p.quest, p.run, p.process, `${p.phase}#${p.phaseIteration}`, `${p.step}#${p.stepIteration}`, `${p.substep}#${p.substepIteration}`,
        p.completed ? 'completed' : '', p.running ? 'running' : 'idle'].join('|');
}

/**
 * Whether a change from `before` to `after` regenerates the matrix: the position moved (a step or phase ended, or
 * was set by hand), or a step started running. A step that stops running without the position moving (its items
 * failed, it was dropped) does not; nor does the first look (`before` undefined: the editor just opened).
 */
export function matrixRefreshDue(before: ProcessStatusPosition | undefined, after: ProcessStatusPosition): boolean {
    if (!before) { return false; }
    if (before.quest !== after.quest || before.run !== after.run) { return false; }
    const moved = processStatusKey({ ...before, running: false }) !== processStatusKey({ ...after, running: false });
    const started = !before.running && after.running;
    return moved || started;
}

/** The processes whose runs work on a spec root without naming it: the TomSpecs processes. */
export const SPEC_PROCESSES: readonly string[] = ['tom_specs', 'tom_specs_small_change'];

/** Whether the editor shows a spec section for a run: a TomSpecs process, or any run that names its `spec-root`. */
export function hasSpecSection(process: string, specRootVariable: string | undefined): boolean {
    return SPEC_PROCESSES.includes(process) || !!specRootVariable?.trim();
}
