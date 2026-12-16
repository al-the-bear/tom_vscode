/**
 * Add todo (sugtodos1): one picker sequence for a suggested todo (the Q&A editor's Suggested todos tab) and for an
 * answer's suggested todo (its Answers tab).
 *
 * 1. **The id** — an input box prefilled with the suggested id, checked as the todo panel's ID edit checks (taken in
 *    the quest, archived and deleted included; the todo schema's id pattern); its button puts a fresh date code
 *    (tomAi_generateIdPrefix) into the id.
 * 2. **Where it goes** — as it is (its id, the quest's todo file or the file the suggestion names), into an id group
 *    (numbered at the end of the group, before its finalizers), into a group todo (a member), into a new group todo
 *    (its id and title asked), or under a new prefix (numbered from 1). The pickers and moves are the todo panel's
 *    (handlers/todoPlacement.ts); everything is asked before anything is written.
 * 3. **Filed** — through tomAi_createQuestTodo's own create, the record built by `addRecordOf` (what the store and the
 *    reader own taken out, `[suggested by <origin>]` in its notes; the same record the suggest check checked),
 *    `filed_by` kept from the suggestion, then placed; the origin todo's notes name it.
 */

import * as vscode from 'vscode';

import * as questTodo from '../managers/questTodoManager';
import { createQuestTodoImpl, type CreateQuestTodoInput } from '../tools/quest-todo-tools';
import { questTodoDepsFiledBy } from '../tools/chat-enhancement-tools';
import { todoIdInputError } from '../utils/todoDestinationPicker';
import { GROUP_STATUS } from '../utils/todoGroups';
import { addedToNote, appendNote, freshDateCodeId } from '../utils/suggestedTodoView';
import { addRecordOf } from '../managers/suggestedTodoStore';
import { askNewGroupTodo, createGroupTodoWith, joinGroupTodo, pickGroupTodo, pickIdGroup, placeInIdGroup } from './todoPlacement';

/** A todo to add: the record, where it goes, who filed it. */
export interface AddTodoSource {
    quest: string;
    todo: Record<string, unknown>;
    /** The todo file it names (an answer's suggested todo); default the quest's own. */
    file?: string;
    /** Who suggested it: written as the todo's `filed_by`; its quest and todo are the origin. */
    filedBy?: Record<string, string>;
}

export type AddTodoResult =
    | { ok: true; todoId: string; quest: string; where: string; warning?: string }
    | { ok: false; cancelled: true }
    | { ok: false; cancelled?: false; error: string };

/** Where the todo goes. */
export type PlacementKind = 'asIs' | 'idGroup' | 'groupTodo' | 'newGroupTodo' | 'newPrefix';

/** The button of the id box that puts a fresh date code into the id. */
const FRESH_CODE_TOOLTIP = 'A fresh date code for this id (tomAi_generateIdPrefix)';

/** Ask the todo's id: the suggested one prefilled, a fresh date code on the button. Undefined when cancelled. */
export function askTodoId(quest: string, suggested: string, now: () => Date = () => new Date()): Promise<string | undefined> {
    const taken = new Set(questTodo.readAllTodosShared(quest, questTodo.ALL_TODO_FILES).map((t) => t.id));
    const problem = (value: string): string | undefined => todoIdInputError(value, '', taken) ?? questTodo.todoIdRefusal(value.trim());
    return new Promise((resolve) => {
        const box = vscode.window.createInputBox();
        let done = false;
        const finish = (value: string | undefined): void => { if (done) { return; } done = true; resolve(value); box.dispose(); };
        box.title = `Add todo to ${quest}: its id`;
        box.prompt = 'The id the todo is filed under (one word; the quest must not have it). The button puts in a fresh date code.';
        box.value = suggested;
        box.ignoreFocusOut = true;
        const fresh = { iconPath: new vscode.ThemeIcon('calendar'), tooltip: FRESH_CODE_TOOLTIP };
        box.buttons = [fresh];
        const check = (): void => { box.validationMessage = problem(box.value); };
        box.onDidChangeValue(check);
        box.onDidTriggerButton(() => {
            // eslint-disable-next-line @typescript-eslint/no-require-imports
            const { buildIdPrefix } = require('../tools/id-prefix-tools.js') as typeof import('../tools/id-prefix-tools');
            box.value = freshDateCodeId(box.value || suggested, buildIdPrefix(now()));
            check();
        });
        box.onDidAccept(() => {
            const why = problem(box.value);
            if (why) { box.validationMessage = why; return; }
            finish(box.value.trim());
        });
        box.onDidHide(() => finish(undefined));
        check();
        box.show();
    });
}

/** The placements offered for `quest` (a group todo only when the quest has one). */
export function placementChoices(quest: string, id: string, file?: string): Array<{ label: string; description: string; placement: PlacementKind }> {
    const hasGroupTodos = questTodo.readAllTodos(quest).some((t) => t.status === GROUP_STATUS);
    return [
        { label: '$(file) As it is', description: `${id} in ${file ?? `todos.${quest}.todo.yaml`}`, placement: 'asIs' },
        { label: '$(symbol-number) Into an id group…', description: 'renumbered at the end of a group of the quest, before its finalizers (999)', placement: 'idGroup' },
        ...(hasGroupTodos ? [{ label: '$(folder-library) Into a group todo…', description: 'a member of one of the quest\'s group todos', placement: 'groupTodo' as const }] : []),
        { label: '$(new-folder) Into a new group todo…', description: 'a new group todo of the quest with it as its member (asks its id and title)', placement: 'newGroupTodo' },
        { label: '$(edit) Under a new prefix…', description: 'a new id group, numbered from 1', placement: 'newPrefix' },
    ];
}

/** What the placement step decided, before anything is written. */
type Placement =
    | { kind: 'asIs' }
    | { kind: 'idGroup'; prefix: string }
    | { kind: 'groupTodo'; groupId: string }
    | { kind: 'newGroupTodo'; id: string; title: string };

async function askPlacement(quest: string, id: string, file?: string): Promise<Placement | undefined> {
    const pick = await vscode.window.showQuickPick(placementChoices(quest, id, file), {
        title: `Add todo ${id} to ${quest}: where it goes`,
        placeHolder: 'As it is, into an id group, a group todo, a new group todo, or under a new prefix',
    });
    if (!pick) { return undefined; }
    switch (pick.placement) {
        case 'asIs': return { kind: 'asIs' };
        case 'idGroup':
        case 'newPrefix': {
            const prefix = await pickIdGroup(quest, [id], { customOnly: pick.placement === 'newPrefix' });
            return prefix ? { kind: 'idGroup', prefix } : undefined;
        }
        case 'groupTodo': {
            const groupId = await pickGroupTodo(quest, [id]);
            return groupId ? { kind: 'groupTodo', groupId } : undefined;
        }
        case 'newGroupTodo': {
            const asked = await askNewGroupTodo(quest, [id], { askTitle: true });
            return asked ? { kind: 'newGroupTodo', ...asked } : undefined;
        }
    }
}

/** Write the placement for the todo `id` just created; answers its final id and where it went, or the error. */
function applyPlacement(quest: string, id: string, placement: Placement): { id: string; where: string } | { error: string } {
    switch (placement.kind) {
        case 'asIs': return { id, where: 'as it is' };
        case 'idGroup': {
            // The todo was created a moment ago: its first id keeps no rename stub.
            const r = placeInIdGroup(quest, [id], placement.prefix, { fresh: true });
            if (r.error || r.failed.length || !r.moved.length) { return { error: `filed as ${id}, but not moved into group ${placement.prefix}: ${r.error ?? r.failed.join('; ')}` }; }
            return { id: r.moved[0].to, where: `in group ${placement.prefix}` };
        }
        case 'groupTodo': {
            const r = joinGroupTodo(quest, placement.groupId, [id]);
            if (r.failed.length) { return { error: `filed as ${id}, but not added to the group todo ${placement.groupId}: ${r.failed.join('; ')}` }; }
            return { id, where: `a member of the group todo ${placement.groupId}` };
        }
        case 'newGroupTodo': {
            const error = createGroupTodoWith(quest, placement.id, placement.title, [id]);
            if (error) { return { error: `filed as ${id}, but the group todo ${placement.id} was not created: ${error}` }; }
            return { id, where: `a member of the new group todo ${placement.id}` };
        }
    }
}

/**
 * Run the sequence for `source`: the id, where it goes, then the todo filed and placed, and its origin todo's notes
 * naming it. Answers the final id, or why not (cancelled when a picker was dismissed: nothing written).
 */
export async function addTodoWithPickers(source: AddTodoSource): Promise<AddTodoResult> {
    const suggestedId = String(source.todo.id ?? '');
    const id = await askTodoId(source.quest, suggestedId);
    if (!id) { return { ok: false, cancelled: true }; }
    const placement = await askPlacement(source.quest, id, source.file);
    if (!placement) { return { ok: false, cancelled: true }; }
    // The one record both checks see (sugcheck1): what the store and the reader own taken out, the add note in.
    const todo: Record<string, unknown> = { ...addRecordOf({ todo: source.todo, filedBy: source.filedBy }), id };
    const createdText = await createQuestTodoImpl(questTodoDepsFiledBy(source.filedBy), {
        questId: source.quest, todo, ...(source.file && placement.kind === 'asIs' ? { file: source.file } : {}),
    } as CreateQuestTodoInput);
    const created = JSON.parse(createdText) as { ok?: boolean; error?: string; warning?: string };
    if (!created.ok) { return { ok: false, error: created.error ?? 'The todo was not created.' }; }
    const placed = applyPlacement(source.quest, id, placement);
    if ('error' in placed) { return { ok: false, error: placed.error }; }
    noteOnOrigin(source.filedBy, source.quest, placed.id);
    return { ok: true, todoId: placed.id, quest: source.quest, where: placed.where, ...(created.warning ? { warning: created.warning } : {}) };
}

/** The origin todo's notes name the todo added from its suggestion; an origin that is gone is left alone. */
function noteOnOrigin(filedBy: Record<string, string> | undefined, quest: string, id: string): void {
    if (!filedBy?.quest || !filedBy.todo) { return; }
    try {
        const origin = questTodo.findTodoById(filedBy.quest, filedBy.todo);
        if (!origin || origin.ref) { return; }
        questTodo.updateTodo(filedBy.quest, filedBy.todo, { notes: appendNote(origin.notes, addedToNote(quest, id)) });
    } catch { /* the todo stands; the origin's note is a courtesy */ }
}
