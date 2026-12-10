/**
 * The process picker shown when a todo, a group or a `<prefix>*` walk is queued (release_cycles 02b_rcy4,
 * utils/queueProcessChoice.ts): the todo panel's and the todo editor's queue flow after the lane is picked, and the
 * queue editor's work type chip of a staged or pending todo, group or walk item.
 *
 * Two levels, as the shared process picker (media/shared/processPicker.js): *none*, the work type (preselected, its
 * value and source) and the process in progress on the todo (*continue*, preselected over the work type), then the
 * fitting processes in a section per category. Each entry of a todo or a group has a button *pick and remember as the
 * todo's work type*, which also writes `work_type` on the todo or group through the todo manager.
 *
 * The QuickPick is the only vscode part ({@link showProcessPicker}); the items and the answer are pure.
 */

import * as vscode from 'vscode';

import { choicePin, type ProcessChoice, type ProcessPickerEntry, type ProcessPickerModel, type QueuedUnit } from '../utils/queueProcessChoice';
import * as questTodo from '../managers/questTodoManager';

export { liveProcessPickerModel, processChoiceRefusalFor } from '../tools/workTypeStartLive';

/** What the picker answers. */
export interface QueueProcessPick {
    choice: ProcessChoice;
    /** The process (`explicit`). */
    process?: string;
    /** The work type pin it stores (`none`, the process, or none for the work type). */
    pin?: string;
    /** Write the choice as the todo's or group's `work_type`. */
    remember: boolean;
}

/** A QuickPick row: an entry, or a section's separator. */
export interface ProcessPickerRow {
    label: string;
    description?: string;
    separator?: boolean;
    key?: string;
    /** It offers *pick and remember as the todo's work type*. */
    rememberButton?: boolean;
    picked?: boolean;
}

/* eslint-disable @typescript-eslint/naming-convention -- the process categories' names */
const CATEGORY_LABEL: Record<string, string> = {
    'todo-execution': 'Todo execution', 'queued-prompt-execution': 'Queued prompts', 'chat-prompt-execution': 'Chat prompts',
};
/* eslint-enable @typescript-eslint/naming-convention */

/** The rows of `model`: the choices first, then a separator and the processes of each category. */
export function processPickerRows(model: ProcessPickerModel): ProcessPickerRow[] {
    const rows: ProcessPickerRow[] = [];
    let section: string | undefined;
    for (const e of model.entries) {
        if (e.section && e.section !== section) {
            section = e.section;
            rows.push({ label: CATEGORY_LABEL[e.section] ?? e.section, separator: true });
        }
        const icon = e.choice === 'none' ? '$(circle-slash)' : e.key === 'workType' ? '$(symbol-enum)' : e.continues ? '$(debug-continue)' : '$(run-all)';
        rows.push({
            label: `${icon} ${e.label}`,
            ...(e.description ? { description: e.continues ? `continue — ${e.description}` : e.description } : {}),
            key: e.key,
            // The work type is the todo's work type already: nothing to remember.
            rememberButton: model.remember && e.key !== 'workType',
            ...(e.key === model.preselected ? { picked: true } : {}),
        });
    }
    return rows;
}

/** The answer for the entry `key` of `model` (undefined: no such entry). */
export function processPickerAnswer(model: ProcessPickerModel, key: string, remember: boolean): QueueProcessPick | undefined {
    const e: ProcessPickerEntry | undefined = model.entries.find((x) => x.key === key);
    if (!e) { return undefined; }
    const process = e.choice === 'explicit' ? e.process : undefined;
    const pin = choicePin(e.choice, process);
    return { choice: e.choice, ...(process ? { process } : {}), ...(pin ? { pin } : {}), remember: remember && model.remember };
}

/** Show the picker; undefined when dismissed. */
export function showProcessPicker(model: ProcessPickerModel, title: string): Promise<QueueProcessPick | undefined> {
    type Item = vscode.QuickPickItem & { key?: string };
    const rememberButton: vscode.QuickInputButton = { iconPath: new vscode.ThemeIcon('save'), tooltip: 'Pick and remember as the todo\'s work type (writes work_type)' };
    const rows = processPickerRows(model);
    const items: Item[] = rows.map((r) => (r.separator
        ? { label: r.label, kind: vscode.QuickPickItemKind.Separator }
        : { label: r.label, ...(r.description ? { description: r.description } : {}), key: r.key, ...(r.rememberButton ? { buttons: [rememberButton] } : {}) }));
    const qp = vscode.window.createQuickPick<Item>();
    qp.title = title;
    qp.placeholder = 'Which process runs it? none, the work type, or a process (the save button also remembers it as the todo\'s work type)';
    qp.matchOnDescription = true;
    qp.items = items;
    const pre = items.find((i) => i.key === model.preselected);
    if (pre) { qp.activeItems = [pre]; }
    return new Promise((resolve) => {
        let result: QueueProcessPick | undefined;
        qp.onDidAccept(() => {
            const key = qp.selectedItems[0]?.key;
            if (key) { result = processPickerAnswer(model, key, false); }
            qp.hide();
        });
        qp.onDidTriggerItemButton((e) => {
            if (e.item.key) { result = processPickerAnswer(model, e.item.key, true); }
            qp.hide();
        });
        qp.onDidHide(() => { qp.dispose(); resolve(result); });
        qp.show();
    });
}

/** Write a remembered choice as the todo's or group's `work_type` (the work type itself: nothing to write). */
export function rememberWorkType(unit: QueuedUnit, pick: QueueProcessPick): string | undefined {
    if (!pick.remember || unit.kind === 'walk' || !pick.pin) { return undefined; }
    // eslint-disable-next-line @typescript-eslint/naming-convention -- the todo schema's key
    questTodo.updateTodo(unit.quest, unit.id, { work_type: pick.pin } as never);
    return pick.pin;
}
