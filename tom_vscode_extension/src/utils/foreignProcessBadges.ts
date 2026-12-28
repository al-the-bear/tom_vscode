/**
 * The process badges of another quest's todos (rmcfollow1): the todo panel shows them on the rows of a list of that
 * quest, or of a list over several quests. The processes of another quest run in that quest's window, so their light
 * is read from what that window says about its runs in its window state file (`runs`, utils/runActivity.ts): the
 * state of the run the todo process's items go to. The badges of this window's own quest are live
 * (services/todoProcessLights.ts). vscode-free.
 */

import type { ProcessLight } from './processLight';
import { processLightText } from './processLight';
import type { ProcessBadge } from './todoProcessBadges';
import type { RunActivityEntry } from './runActivity';

/** A todo process of another quest, as its `processes` entry gives it. */
export interface ForeignTodoProcess {
    todoId: string;
    process: string;
    owner?: string;
    /** Its lane (`default` when the entry names none). */
    run: string;
    /** Its position text (`Phase #1 › Step #2`). */
    position: string;
    completed: boolean;
}

/** What one window of the quest says about its runs. */
export interface ForeignQuestWindow {
    runs?: readonly RunActivityEntry[];
}

/** The light of a run, as its window reports it: its state, or `error` while its last item failed. */
export function runStateLight(run: RunActivityEntry | undefined): ProcessLight {
    if (!run) { return 'idle'; }
    if (run.failed) { return 'error'; }
    switch (run.state) {
        case 'waiting for user': return 'needs-you';
        case 'running':
        case 'waiting on task': return 'running';
        case 'waiting for event':
        case 'paused':
        case 'interrupted': return 'waiting';
        default: return run.pending > 0 ? 'waiting' : 'idle';
    }
}

/**
 * The badges of `quest`'s todo processes, by todo id: each process's position and the light of its run in the quest's
 * open windows (`windows`: the live ones; none open: `idle`, said in the detail). A completed process is `idle`.
 */
export function foreignProcessBadges(quest: string, processes: readonly ForeignTodoProcess[], windows: readonly ForeignQuestWindow[]): Map<string, ProcessBadge[]> {
    const out = new Map<string, ProcessBadge[]>();
    const runs = windows.flatMap((w) => w.runs ?? []);
    for (const p of processes) {
        const run = runs.find((r) => r.run === p.run);
        let light: ProcessLight;
        let detail: string;
        if (p.completed) {
            light = 'idle';
            detail = 'completed';
        } else if (!windows.length) {
            light = 'idle';
            detail = `no window of ${quest} is open`;
        } else {
            light = runStateLight(run);
            detail = run
                ? `the run ${p.run} of ${quest}: ${run.failed ? 'its last item failed' : run.state}${run.detail ? ` — ${run.detail}` : ''}`
                : `the run ${p.run} of ${quest} is idle`;
        }
        const list = out.get(p.todoId) ?? [];
        list.push({ process: p.process, owner: p.owner ?? '', text: processLightText(p.completed ? 'completed' : p.position, light), light, detail, quest });
        out.set(p.todoId, list);
    }
    return out;
}
