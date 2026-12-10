/**
 * Setting the quest's revisioning mode (collab_execution 06_cex1; utils/revisioningMode.ts): what
 * tomAi_setRevisioningMode and the @TOM QUEST picker do.
 *
 * - The mode is written only after the user confirms it (an agent's call and the picker alike ask).
 * - A change lists the run and quest work types whose todo process no longer fits the new mode and clears them after
 *   a second confirmation (the work type's mode-change hook, services/workTypeService.ts `onQuestModeChange`).
 *
 * vscode-free: the reads, writes and confirmations come in as ports.
 */

import {
    DEFAULT_REVISIONING_MODE, REVISIONING_MODE_VALUES, effectiveQuestMode, isRevisioningMode, type RevisioningModeValue,
} from '../utils/revisioningMode';
import type { UnfittingWorkType } from '../utils/workType';

export interface RevisioningModePorts {
    /** The window's quest ('' without one). */
    windowQuest(): string;
    /** The quest's `revisioning_mode` as written; undefined when unset. */
    readMode(quest: string): string | undefined;
    writeMode(quest: string, mode: string): void;
    /** The user confirms (true) or not; no deadline. */
    confirm(message: string, detail: string): Promise<boolean>;
    /** The work type values the new mode leaves unfitting, cleared once the user confirms (answers those cleared). */
    modeChanged(mode: string): Promise<UnfittingWorkType[]>;
    /** The work type values `mode` would leave unfitting (listed in the first confirmation). */
    unfitting(mode: string): UnfittingWorkType[];
}

export type SetRevisioningModeResult =
    | { ok: true; quest: string; mode: RevisioningModeValue; previous: RevisioningModeValue; changed: boolean; cleared: UnfittingWorkType[] }
    | { ok: false; code: 'noQuest' | 'invalidMode' | 'declined'; error: string; modes?: readonly string[] };

const line = (u: UnfittingWorkType, quest: string): string => `${u.level === 'run' ? `run ${u.run}` : `quest ${quest}`}: ${u.category} ${u.value} — ${u.reason}`;

/** Set the window quest's mode to `mode` after the user's confirmation; the unfitting work types after a second one. */
export async function setRevisioningMode(ports: RevisioningModePorts, mode: unknown): Promise<SetRevisioningModeResult> {
    const quest = ports.windowQuest();
    if (!quest) { return { ok: false, code: 'noQuest', error: 'This window has no quest: the revisioning mode is the quest\'s.' }; }
    const wanted = typeof mode === 'string' ? mode.trim() : '';
    if (!isRevisioningMode(wanted)) {
        return { ok: false, code: 'invalidMode', error: `"${String(mode)}" is no revisioning mode: ${REVISIONING_MODE_VALUES.join(', ')}.`, modes: REVISIONING_MODE_VALUES };
    }
    const previous = effectiveQuestMode(ports.readMode(quest));
    if (previous === wanted && ports.readMode(quest) !== undefined) {
        return { ok: true, quest, mode: wanted, previous, changed: false, cleared: [] };
    }
    const unfitting = ports.unfitting(wanted);
    const detail = [
        wanted === 'main'
            ? 'main: every unit works on the main branch; there is no parallel release development in the code.'
            : `${wanted}: a release's code is worked on its release branch release/<version>; a unit outside every release then stops before it starts.`,
        ...(unfitting.length ? ['', 'Work types that no longer fit (cleared after a second confirmation):', ...unfitting.map((u) => line(u, quest))] : []),
    ].join('\n');
    if (!await ports.confirm(`Set the revisioning mode of quest ${quest} from ${previous} to ${wanted}?`, detail)) {
        return { ok: false, code: 'declined', error: 'The user did not confirm the revisioning mode; nothing was written.' };
    }
    ports.writeMode(quest, wanted);
    const cleared = previous === wanted ? [] : await ports.modeChanged(wanted);
    return { ok: true, quest, mode: wanted, previous, changed: previous !== wanted, cleared };
}

/** The window quest's mode: as written and effective (default {@link DEFAULT_REVISIONING_MODE}). */
export function questRevisioningMode(ports: Pick<RevisioningModePorts, 'windowQuest' | 'readMode'>): { quest: string; mode: RevisioningModeValue; written: string | null } {
    const quest = ports.windowQuest();
    const written = quest ? ports.readMode(quest) ?? null : null;
    return { quest, mode: effectiveQuestMode(written ?? undefined), written };
}
