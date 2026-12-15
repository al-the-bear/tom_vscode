/**
 * The PROCESS view's run list (vscimpb42): what its messages do.
 *
 *   selectRun {run}  — work on that run in this window (ProcessStateStore.selectRun)
 *   createRun        — a name (the run-name rules, not taken, no `rel-…`), then the lane's settings
 *                      (05_cex2: work type, role, guideline choices, profile, auto-send, hidden, its
 *                      default session — the same as tomAi_createProcessRun's); the lane is created and
 *                      selected (a lane has no process: a process is started on a todo, Start process…)
 *   deleteRuns       — a multi-select of the runs except `default`, a confirmation, then they go;
 *                      their sessions (`<session>@<run>`) are offered for deletion after
 *
 * vscode-free: the store and the pickers come in as ports (the handler wires
 * ProcessStateStore and vscode.window), so the tests drive them with fakes.
 */

import { isStandardRun, runNameError } from '../utils/processRuns';
import { WORK_TYPE_CATEGORIES, type WorkTypeCategory, type WorkTypeSettings } from '../utils/workType';
import type { CreateLaneInput } from './laneCreation';

/** A run as the list shows it (ProcessStateStore.runs(), the last changed first). */
export interface RunListEntry {
    run: string;
    process: string;
    position: string;
    /** When a todo process of the lane last moved (ISO), null when none did. */
    changed: string | null;
    current: boolean;
}

export type RunActionResult = { ok: true } | { ok: false; error: string };

/** What the actions need of the process store. */
export interface RunStorePort {
    runs(): RunListEntry[];
    selectRun(run: string): RunActionResult;
    /** A new lane (no process) with the settings the dialog chose, selected in the window. */
    createRun(run: string, settings?: LaneDialogInput): RunActionResult | Promise<RunActionResult>;
    deleteRuns(runs: readonly string[]): RunActionResult;
    /** The sessions the runs use (`<session>@<run>`). */
    runSessions(runs: readonly string[]): string[];
    /** Delete those sessions with their storage. */
    deleteRunSessions(runs: readonly string[]): string[];
}

/** The pickers (vscode.window in the handler). Each answers undefined when dismissed. */
export interface RunUiPort {
    /** The new run's name; `validate` answers why a value cannot be taken. */
    inputRunName(validate: (value: string) => string | undefined): Promise<string | undefined>;
    /** The new lane's settings (the dialog's menu, {@link laneDialogRows}); undefined: dismissed, nothing is created. */
    laneSettings?(run: string): Promise<LaneDialogInput | undefined>;
    /** The runs to delete (several). */
    pickRuns(items: Array<{ run: string; label: string; description: string }>): Promise<string[] | undefined>;
    /** A modal confirmation: true when `button` was clicked. */
    confirm(message: string, detail: string, button: string): Promise<boolean>;
}

/** Why `value` cannot name a new run: the run-name rules, or a run the quest has. */
export function runNameInputError(value: string, taken: readonly string[]): string | undefined {
    const name = value.trim();
    if (!name) { return 'Enter the name of the new run, e.g. a change id.'; }
    const rule = runNameError(name);
    if (rule) { return rule; }
    if (taken.includes(name)) { return `The quest has a run "${name}" already.`; }
    return undefined;
}

/** A run of the delete picker: its name, and where it stands. */
function describeRun(r: RunListEntry): string {
    return [r.process ? `${r.process}${r.position ? ` — ${r.position}` : ''}` : 'no process yet', r.current ? 'this window\'s run' : ''].filter(Boolean).join(' · ');
}

/** Select run `run`; the current one again is no change. */
export function selectRunAction(store: RunStorePort, run: string): RunActionResult {
    if (!run) { return { ok: false, error: 'no run named' }; }
    const entry = store.runs().find((r) => r.run === run);
    if (entry?.current) { return { ok: true }; }
    return store.selectRun(run);
}

/** The + button: a name; the lane is created and selected. Dismissed: nothing happens. */
export async function createRunAction(store: RunStorePort, ui: RunUiPort): Promise<RunActionResult | undefined> {
    const taken = store.runs().map((r) => r.run);
    const name = await ui.inputRunName((value) => runNameInputError(value, taken));
    if (name === undefined) { return undefined; }
    const error = runNameInputError(name, taken);
    if (error) { return { ok: false, error }; }
    const settings = ui.laneSettings ? await ui.laneSettings(name.trim()) : {};
    if (settings === undefined) { return undefined; }
    return store.createRun(name.trim(), settings);
}

/** What the new-run dialog hands to the lane's creation: tomAi_createProcessRun's settings, session and `hidden`. */
export type LaneDialogInput = Pick<CreateLaneInput, 'settings' | 'session' | 'hidden'>;

/** What the dialog's menu holds while it is open. */
export interface LaneDialogChoices {
    workType: WorkTypeSettings;
    defaultRole?: string;
    defaultProfile?: string;
    autoSend?: boolean;
    hidden?: boolean;
    guidelines: Record<string, string>;
    session: { basedOn?: string; mode?: 'continue' | 'per-prompt' | 'per-iteration'; profile?: string };
}

/** One row of the dialog's menu: what it sets and its value now. */
export interface LaneDialogRow {
    key: 'workType.todo' | 'workType.queuedPrompt' | 'workType.chatPrompt' | 'defaultRole' | 'guidelines' | 'defaultProfile' | 'autoSend' | 'hidden' | 'session.basedOn' | 'session.mode' | 'session.profile';
    label: string;
    value: string;
}

const CATEGORY_LABEL: Readonly<Record<WorkTypeCategory, string>> = { todo: 'Work type — todos', queuedPrompt: 'Work type — queued prompts', chatPrompt: 'Work type — chat prompts' };

/** The dialog's rows for `c`, in their order. */
export function laneDialogRows(c: LaneDialogChoices): LaneDialogRow[] {
    const guidelines = Object.entries(c.guidelines).map(([a, o]) => `${a}=${o}`).join(', ');
    return [
        ...WORK_TYPE_CATEGORIES.map((cat) => ({ key: `workType.${cat}` as LaneDialogRow['key'], label: CATEGORY_LABEL[cat], value: c.workType[cat] ?? "the quest's" })),
        { key: 'defaultRole', label: 'Role', value: c.defaultRole ?? 'the default role' },
        { key: 'guidelines', label: 'Guideline choices', value: guidelines || 'none of its own' },
        { key: 'defaultProfile', label: 'Default profile', value: c.defaultProfile ?? "the queue's default" },
        { key: 'autoSend', label: 'Auto-send', value: c.autoSend === undefined ? 'the start value' : c.autoSend ? 'on' : 'off' },
        { key: 'hidden', label: 'Hidden', value: c.hidden ? 'yes' : 'no' },
        { key: 'session.basedOn', label: 'Default session based on', value: c.session.basedOn ?? 'default@default' },
        { key: 'session.mode', label: 'Default session lifetime', value: c.session.mode ?? 'continue' },
        { key: 'session.profile', label: 'Default session profile', value: c.session.profile ?? "the base's" },
    ];
}

/** The dialog's choices as the creation takes them (what was left unset is not named). */
export function laneDialogInput(c: LaneDialogChoices): LaneDialogInput {
    const settings = {
        ...(Object.keys(c.workType).length ? { workType: { ...c.workType } } : {}),
        ...(c.defaultRole ? { defaultRole: c.defaultRole } : {}),
        ...(Object.keys(c.guidelines).length ? { guidelines: { ...c.guidelines } } : {}),
        ...(c.defaultProfile ? { defaultProfile: c.defaultProfile } : {}),
        ...(c.autoSend !== undefined ? { autoSend: c.autoSend } : {}),
    };
    const session = { ...(c.session.basedOn ? { basedOn: c.session.basedOn } : {}), ...(c.session.mode ? { mode: c.session.mode } : {}), ...(c.session.profile ? { profile: c.session.profile } : {}) };
    return {
        ...(Object.keys(settings).length ? { settings } : {}),
        ...(Object.keys(session).length ? { session } : {}),
        ...(c.hidden ? { hidden: true } : {}),
    };
}

/** The trash button: the runs except `default` to choose from, a confirmation, then they are deleted. */
export async function deleteRunsAction(store: RunStorePort, ui: RunUiPort): Promise<RunActionResult | undefined> {
    // The standard runs (default, planning, quest-keeper, quest-master) are never deleted (02_cex1).
    const candidates = store.runs().filter((r) => !isStandardRun(r.run));
    if (candidates.length === 0) { return { ok: false, error: 'the quest has no run besides its standard runs, which are never deleted' }; }
    const picked = await ui.pickRuns(candidates.map((r) => ({ run: r.run, label: r.run, description: describeRun(r) })));
    if (!picked || picked.length === 0) { return undefined; }
    const current = picked.find((r) => candidates.find((c) => c.run === r)?.current);
    const button = picked.length === 1 ? 'Delete the run' : `Delete ${picked.length} runs`;
    const ok = await ui.confirm(
        `Delete ${picked.length === 1 ? `the run "${picked[0]}"` : `${picked.length} runs: ${picked.join(', ')}`}?`,
        `The lanes go with their custom chat variables, their finished queue items and their queue settings (their turns stay in the quest's trail); a lane a todo's process in progress runs in, or one with unfinished queue items, is not deleted. Nothing else of the quest changes.${current ? ` "${current}" is this window's run: the window goes back to "default".` : ''}`,
        button,
    );
    if (!ok) { return undefined; }
    const sessions = store.runSessions(picked);
    const deleted = store.deleteRuns(picked);
    if (!deleted.ok || sessions.length === 0) { return deleted; }
    // The runs' own sessions (`<session>@<run>`): offered, not taken for granted — a conversation may still be wanted.
    const also = await ui.confirm(
        `Also delete the ${sessions.length === 1 ? 'session' : `${sessions.length} sessions`} of ${picked.length === 1 ? 'the run' : 'these runs'}?`,
        `${sessions.join(', ')} — with their history, trails and tool results (the quest memory stays). Kept, they stay in the SESSIONS view.`,
        sessions.length === 1 ? 'Delete the session' : 'Delete the sessions',
    );
    if (also) { store.deleteRunSessions(picked); }
    return deleted;
}

/** The view's run messages; `handled: false` for any other message. */
export async function handleRunMessage(
    msg: { type: string; run?: string },
    store: RunStorePort,
    ui: RunUiPort,
): Promise<{ handled: false } | { handled: true; result: RunActionResult | undefined }> {
    switch (msg.type) {
        case 'selectRun': return { handled: true, result: selectRunAction(store, String(msg.run ?? '')) };
        case 'createRun': return { handled: true, result: await createRunAction(store, ui) };
        case 'deleteRuns': return { handled: true, result: await deleteRunsAction(store, ui) };
        default: return { handled: false };
    }
}
