/**
 * The PROCESS view's new-run dialog, its settings step (collab_execution 05_cex2): after the name, a menu of the lane's
 * settings — the same as tomAi_createProcessRun's: the work type per category (the fitting processes, `none`, the
 * quest's), the role, the guideline choices, the default profile, auto-send, hidden and the default session's base,
 * lifetime and profile (services/processRunActions.ts laneDialogRows). *Create the lane* hands them to the creation
 * (services/laneCreation.ts, as the user: values taken as chosen); Escape creates nothing.
 */

import * as fs from 'fs';
import * as vscode from 'vscode';

import { laneDialogInput, laneDialogRows, type LaneDialogChoices, type LaneDialogInput, type LaneDialogRow } from '../services/processRunActions';
import { fittingWorkTypes, WORK_TYPE_NONE, type WorkTypeCategory } from '../utils/workType';
import { liveWorkTypePorts } from '../tools/work-type-tools';
import { liveQuestSendAccess } from '../tools/chat-enhancement-tools';
import { loadSendToChatConfig } from '../utils/sendToChatConfig';
import { WsPaths } from '../utils/workspacePaths';
import { listSessions } from '../services/agentSdkSessionStore';
import { TwoTierMemoryService } from '../services/memory-service';
import { ProcessStateStore } from '../managers/processStateStore';

const UNSET = '$(circle-slash) (unset)';

/** Pick one of `values` (plus an unset entry when `unset` names it); undefined: dismissed; null: unset. */
async function pickValue(title: string, values: readonly string[], unset?: string): Promise<string | null | undefined> {
    const items = [...(unset ? [{ label: UNSET, description: unset, value: null as string | null }] : []), ...values.map((v) => ({ label: v, value: v as string | null }))];
    const picked = await vscode.window.showQuickPick(items, { title, ignoreFocusOut: true });
    return picked === undefined ? undefined : picked.value;
}

/** The folders of `_ai/roles/`. */
function roles(): string[] {
    const dir = WsPaths.ai('roles');
    try { return dir ? fs.readdirSync(dir, { withFileTypes: true }).filter((e) => e.isDirectory()).map((e) => e.name).sort() : []; } catch { return []; }
}

/** The Anthropic profiles of the configuration. */
function profiles(): string[] {
    const section = loadSendToChatConfig()?.anthropic as { profiles?: Array<{ id?: string } | null> } | undefined;
    return (section?.profiles ?? []).map((p) => p?.id ?? '').filter(Boolean).sort();
}

/** The quest's sessions (a default session's base). */
function sessions(): string[] {
    const quest = ProcessStateStore.instance?.activeQuest;
    if (!quest) { return []; }
    try { return listSessions(TwoTierMemoryService.instance.agentSdkSessionsFolder(quest)).map((s) => s.name).sort(); } catch { return []; }
}

/** Change what row `key` sets in `c`. */
async function editRow(key: LaneDialogRow['key'], c: LaneDialogChoices, run: string): Promise<void> {
    if (key.startsWith('workType.')) {
        const category = key.slice('workType.'.length) as WorkTypeCategory;
        const ports = liveWorkTypePorts();
        const quest = ports.windowQuest();
        const mode = ports.questMode(quest);
        const fitting = fittingWorkTypes(category, run, { processes: ports.processes(), ...(mode ? { questMode: mode } : {}) });
        const v = await pickValue(`New lane ${run}: the ${category} work type`, [WORK_TYPE_NONE, ...fitting], "the quest's work type");
        if (v === null) { delete c.workType[category]; } else if (v !== undefined) { c.workType[category] = v; }
        return;
    }
    switch (key) {
        case 'defaultRole': {
            const v = await pickValue(`New lane ${run}: the role`, roles(), 'the default role');
            if (v === null) { delete c.defaultRole; } else if (v !== undefined) { c.defaultRole = v; }
            return;
        }
        case 'defaultProfile': {
            const v = await pickValue(`New lane ${run}: the default profile`, profiles(), "the queue's default");
            if (v === null) { delete c.defaultProfile; } else if (v !== undefined) { c.defaultProfile = v; }
            return;
        }
        case 'autoSend': {
            const v = await pickValue(`New lane ${run}: auto-send`, ['on', 'off'], 'the start value');
            if (v === null) { delete c.autoSend; } else if (v !== undefined) { c.autoSend = v === 'on'; }
            return;
        }
        case 'hidden': {
            const v = await pickValue(`New lane ${run}: hidden in the Prompt Queue editor and the Runs list`, ['yes', 'no']);
            if (v !== undefined && v !== null) { c.hidden = v === 'yes'; }
            return;
        }
        case 'guidelines': {
            const store = liveQuestSendAccess.aspectSections?.();
            const aspects = store?.sections ?? [];
            const aspect = await pickValue(`New lane ${run}: which aspect`, aspects.map((a) => a.id));
            if (!aspect) { return; }
            const options = aspects.find((a) => a.id === aspect)?.options.map((o) => o.name) ?? [];
            const v = await pickValue(`New lane ${run}: the ${aspect} choice`, [...options, 'remove'], 'none of its own');
            if (v === null) { delete c.guidelines[aspect]; } else if (v !== undefined) { c.guidelines[aspect] = v; }
            return;
        }
        case 'session.basedOn': {
            const v = await pickValue(`New lane ${run}: the default session's base`, sessions(), 'default@default');
            if (v === null) { delete c.session.basedOn; } else if (v !== undefined) { c.session.basedOn = v; }
            return;
        }
        case 'session.mode': {
            const v = await pickValue(`New lane ${run}: the default session's lifetime`, ['continue', 'per-prompt', 'per-iteration'], 'continue');
            if (v === null) { delete c.session.mode; } else if (v !== undefined) { c.session.mode = v as LaneDialogChoices['session']['mode']; }
            return;
        }
        case 'session.profile': {
            const v = await pickValue(`New lane ${run}: the default session's profile`, profiles(), "the base's");
            if (v === null) { delete c.session.profile; } else if (v !== undefined) { c.session.profile = v; }
            return;
        }
    }
}

/** The settings step of the new-run dialog; undefined when it was dismissed. */
export async function laneSettingsDialog(run: string): Promise<LaneDialogInput | undefined> {
    const c: LaneDialogChoices = { workType: {}, guidelines: {}, session: {} };
    for (;;) {
        const rows = laneDialogRows(c);
        const items: Array<vscode.QuickPickItem & { key: LaneDialogRow['key'] | 'create' }> = [
            { label: '$(check) Create the lane', description: 'with the settings below', key: 'create' },
            ...rows.map((r) => ({ label: r.label, description: r.value, key: r.key })),
        ];
        const picked = await vscode.window.showQuickPick(items, {
            title: `New lane ${run}: its settings`,
            placeHolder: 'Pick a setting to change it, then Create the lane (Escape creates nothing)',
            ignoreFocusOut: true,
        });
        if (!picked) { return undefined; }
        if (picked.key === 'create') { return laneDialogInput(c); }
        await editRow(picked.key, c, run);
    }
}
