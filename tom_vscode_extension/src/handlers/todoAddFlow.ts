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
 *    (handlers/todoPlacement.ts); into a group todo whose walk runs a member now, its place is asked too — right after
 *    that member or at the end (askGroupPlace, rmcfollow20). Everything is asked before anything is written.
 *
 * Every question goes through a picker port when one is given (`port`: a page host's pick and text input,
 * utils/pageHost.ts), else through VS Code's QuickPicks and input boxes.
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
import type { PickerPort } from '../utils/pageHost';
import { askGroupPlace, askNewGroupTodo, createGroupTodoWith, joinGroupTodo, pickGroupTodo, pickIdGroup, placeInIdGroup } from './todoPlacement';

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
const FRESH_CODE_BUTTON = 'freshCode';
const ID_PROMPT = 'The id the todo is filed under (one word; the quest must not have it). The button puts in a fresh date code.';

/**
 * Ask the todo's id: the suggested one prefilled, a fresh date code on the button; `alsoTaken` ids count as taken too
 * (todos added with it); `title` the box's title (default `Add todo to <quest>: its id`). Undefined when cancelled.
 */
export function askTodoId(quest: string, suggested: string, now: () => Date = () => new Date(), alsoTaken: Iterable<string> = [], port?: PickerPort, title = `Add todo to ${quest}: its id`): Promise<string | undefined> {
    const taken = new Set([...questTodo.readAllTodosShared(quest, questTodo.ALL_TODO_FILES).map((t) => t.id), ...alsoTaken]);
    const problem = (value: string): string | undefined => todoIdInputError(value, '', taken) ?? questTodo.todoIdRefusal(value.trim());
    const fresh = (value: string): string => {
        // eslint-disable-next-line @typescript-eslint/no-require-imports
        const { buildIdPrefix } = require('../tools/id-prefix-tools.js') as typeof import('../tools/id-prefix-tools');
        return freshDateCodeId(value || suggested, buildIdPrefix(now()));
    };
    if (port) {
        return port.input({
            title,
            prompt: ID_PROMPT,
            value: suggested,
            ignoreFocusOut: true,
            validate: problem,
            buttons: [{ id: FRESH_CODE_BUTTON, icon: 'calendar', tooltip: FRESH_CODE_TOOLTIP }],
            onButton: (_id, value) => fresh(value),
        }).then((v) => v?.trim());
    }
    return new Promise((resolve) => {
        const box = vscode.window.createInputBox();
        let done = false;
        const finish = (value: string | undefined): void => { if (done) { return; } done = true; resolve(value); box.dispose(); };
        box.title = title;
        box.prompt = ID_PROMPT;
        box.value = suggested;
        box.ignoreFocusOut = true;
        box.buttons = [{ iconPath: new vscode.ThemeIcon('calendar'), tooltip: FRESH_CODE_TOOLTIP }];
        const check = (): void => { box.validationMessage = problem(box.value); };
        box.onDidChangeValue(check);
        box.onDidTriggerButton(() => {
            box.value = fresh(box.value);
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

/** `the todo <id>` or `the <n> todos`, for the pickers' texts. */
function idsLabel(ids: readonly string[]): string {
    return ids.length === 1 ? ids[0] : `the ${ids.length} todos`;
}

/** The placements offered for `ids` in `quest` (a group todo only when the quest has one). */
export function placementChoices(quest: string, ids: readonly string[], file?: string): Array<{ label: string; description: string; placement: PlacementKind }> {
    const hasGroupTodos = questTodo.readAllTodos(quest).some((t) => t.status === GROUP_STATUS);
    const many = ids.length > 1;
    return [
        { label: '$(file) As it is', description: `${idsLabel(ids)} in ${file ?? `todos.${quest}.todo.yaml`}`, placement: 'asIs' },
        { label: '$(symbol-number) Into an id group…', description: `renumbered at the end of a group of the quest, before its finalizers (999)`, placement: 'idGroup' },
        ...(hasGroupTodos ? [{ label: '$(folder-library) Into a group todo…', description: `${many ? 'members' : 'a member'} of one of the quest's group todos`, placement: 'groupTodo' as const }] : []),
        { label: '$(new-folder) Into a new group todo…', description: `a new group todo of the quest with ${many ? 'them as its members' : 'it as its member'} (asks its id and title)`, placement: 'newGroupTodo' },
        { label: '$(edit) Under a new prefix…', description: 'a new id group, numbered from 1', placement: 'newPrefix' },
    ];
}

/** What the placement step decided, before anything is written. */
export type Placement =
    | { kind: 'asIs' }
    | { kind: 'idGroup'; prefix: string }
    | { kind: 'groupTodo'; groupId: string; after?: string }
    | { kind: 'newGroupTodo'; id: string; title: string };

/** Ask where `ids` go (as it is, an id group, a group todo, a new group todo, a new prefix); undefined when cancelled. */
export async function askPlacement(quest: string, ids: readonly string[], file?: string, port?: PickerPort): Promise<Placement | undefined> {
    const choices = placementChoices(quest, ids, file);
    const title = `Add ${ids.length === 1 ? `todo ${ids[0]}` : `${ids.length} todos`} to ${quest}: where ${ids.length === 1 ? 'it goes' : 'they go'}`;
    const placeHolder = 'As it is, into an id group, a group todo, a new group todo, or under a new prefix';
    const pick = port
        ? (await port.pick({ title, placeholder: placeHolder, items: choices.map((c) => ({ label: c.label, description: c.description, value: c })) }))?.value
        : await vscode.window.showQuickPick(choices, { title, placeHolder });
    if (!pick) { return undefined; }
    switch (pick.placement) {
        case 'asIs': return { kind: 'asIs' };
        case 'idGroup':
        case 'newPrefix': {
            const prefix = await pickIdGroup(quest, ids, { customOnly: pick.placement === 'newPrefix', ...(port ? { port } : {}) });
            return prefix ? { kind: 'idGroup', prefix } : undefined;
        }
        case 'groupTodo': {
            const groupId = await pickGroupTodo(quest, ids, port);
            return groupId ? groupTodoPlacement(quest, groupId, ids, port) : undefined;
        }
        case 'newGroupTodo': {
            const asked = await askNewGroupTodo(quest, ids, { askTitle: true, ...(port ? { port } : {}) });
            return asked ? { kind: 'newGroupTodo', ...asked } : undefined;
        }
    }
}

/** Into group todo `groupId`: its place asked (askGroupPlace — right after the member running now, or at the end); undefined when cancelled. */
async function groupTodoPlacement(quest: string, groupId: string, ids: readonly string[], port?: PickerPort): Promise<Placement | undefined> {
    const place = await askGroupPlace(quest, groupId, ids, port ? { port } : {});
    if (!place) { return undefined; }
    return { kind: 'groupTodo', groupId, ...(place.after ? { after: place.after } : {}) };
}

/** Write the placement for the todos `ids` just created; answers their final ids and where they went, or the error. */
export function applyPlacement(quest: string, ids: readonly string[], placement: Placement): { ids: string[]; where: string } | { error: string } {
    const filed = `filed as ${ids.join(', ')}`;
    switch (placement.kind) {
        case 'asIs': return { ids: [...ids], where: 'as it is' };
        case 'idGroup': {
            // The todos were created a moment ago: their first ids keep no rename stub.
            const r = placeInIdGroup(quest, ids, placement.prefix, { fresh: true });
            if (r.error || r.failed.length || r.moved.length !== ids.length) { return { error: `${filed}, but not moved into group ${placement.prefix}: ${r.error ?? r.failed.join('; ')}` }; }
            return { ids: ids.map((id) => r.moved.find((m) => m.from === id)!.to), where: `in group ${placement.prefix}` };
        }
        case 'groupTodo': {
            const r = joinGroupTodo(quest, placement.groupId, ids, placement.after);
            if (r.failed.length) { return { error: `${filed}, but not added to the group todo ${placement.groupId}: ${r.failed.join('; ')}` }; }
            return { ids: [...ids], where: `${ids.length === 1 ? 'a member' : 'members'} of the group todo ${placement.groupId}${placement.after ? `, right after ${placement.after}` : ''}` };
        }
        case 'newGroupTodo': {
            const error = createGroupTodoWith(quest, placement.id, placement.title, ids);
            if (error) { return { error: `${filed}, but the group todo ${placement.id} was not created: ${error}` }; }
            return { ids: [...ids], where: `${ids.length === 1 ? 'a member' : 'members'} of the new group todo ${placement.id}` };
        }
    }
}

/** A todo to file with the two questions: the record as it is created (its id the suggested one), where, who files it. */
export interface FileTodoSource {
    quest: string;
    todo: Record<string, unknown>;
    /** The todo file it goes into as it is; default the quest's own. */
    file?: string;
    /** Who files it, when not the caller (a suggestion's origin). */
    filedBy?: Record<string, string>;
}

/** Create `todo` (id `id`) through tomAi_createQuestTodo's own create; answers the warning, or the error. */
export async function createAs(source: FileTodoSource, todo: Record<string, unknown>, asIs: boolean): Promise<{ ok: true; warning?: string } | { ok: false; error: string }> {
    const createdText = await createQuestTodoImpl(questTodoDepsFiledBy(source.filedBy), {
        questId: source.quest, todo, ...(source.file && asIs ? { file: source.file } : {}),
    } as CreateQuestTodoInput);
    const created = JSON.parse(createdText) as { ok?: boolean; error?: string; warning?: string };
    return created.ok ? { ok: true, ...(created.warning ? { warning: created.warning } : {}) } : { ok: false, error: created.error ?? 'The todo was not created.' };
}

/** Where an Add todo files its todo without asking (qaactions1: the Q&A editor's File into group). */
export interface PlacementPreset {
    /** Into a group todo: `group` (its id), else the one the user picks among the quest's group todos. */
    groupTodo: true;
    group?: string;
}

/** The placement of `preset` for `id`: the group named, else the group todo picked. Undefined when cancelled. */
async function presetPlacement(quest: string, id: string, preset: PlacementPreset, port?: PickerPort): Promise<Placement | undefined> {
    const groupId = preset.group || await pickGroupTodo(quest, [id], port);
    return groupId ? groupTodoPlacement(quest, groupId, [id], port) : undefined;
}

/**
 * File `source.todo` with the two questions (addtodo1, every Add todo of the UI): its id (`source.todo.id` prefilled,
 * changeable), then where it goes — with `preset` (File into group) the group todo instead; then created as it is
 * given and placed. Nothing is written before both are answered (cancelled: nothing written).
 */
export async function fileTodoWithPickers(source: FileTodoSource, preset?: PlacementPreset, port?: PickerPort): Promise<AddTodoResult> {
    const id = await askTodoId(source.quest, String(source.todo.id ?? ''), undefined, undefined, port);
    if (!id) { return { ok: false, cancelled: true }; }
    const placement = preset ? await presetPlacement(source.quest, id, preset, port) : await askPlacement(source.quest, [id], source.file, port);
    if (!placement) { return { ok: false, cancelled: true }; }
    const created = await createAs(source, { ...source.todo, id }, placement.kind === 'asIs');
    if (!created.ok) { return created; }
    const placed = applyPlacement(source.quest, [id], placement);
    if ('error' in placed) { return { ok: false, error: placed.error }; }
    return { ok: true, todoId: placed.ids[0], quest: source.quest, where: placed.where, ...(created.warning ? { warning: created.warning } : {}) };
}

/** What adding several todos did. */
export type AddTodosResult =
    | { ok: true; todoIds: string[]; quest: string; where: string; warnings: string[] }
    | { ok: false; cancelled: true }
    | { ok: false; cancelled?: false; error: string; todoIds: string[] };

/**
 * File several todos with the two questions (the TODOS panel's Mass Add): the id of each asked only when it is taken
 * in the quest (or by an earlier one of them) or refused by the id rule, then where they go — asked once for all.
 * Nothing is written before every question is answered (cancelled: nothing written).
 */
export async function fileTodosWithPickers(quest: string, todos: ReadonlyArray<Record<string, unknown>>, file?: string, port?: PickerPort): Promise<AddTodosResult> {
    const taken = new Set(questTodo.readAllTodosShared(quest, questTodo.ALL_TODO_FILES).map((t) => t.id));
    const ids: string[] = [];
    for (const todo of todos) {
        let id = String(todo.id ?? '').trim();
        if (!id || todoIdInputError(id, '', taken) || questTodo.todoIdRefusal(id)) {
            const asked = await askTodoId(quest, id, undefined, ids, port);
            if (!asked) { return { ok: false, cancelled: true }; }
            id = asked;
        }
        ids.push(id);
        taken.add(id);
    }
    if (!ids.length) { return { ok: false, error: 'No todo to add.', todoIds: [] }; }
    const placement = await askPlacement(quest, ids, file, port);
    if (!placement) { return { ok: false, cancelled: true }; }
    const created: string[] = [];
    const warnings: string[] = [];
    for (let i = 0; i < todos.length; i++) {
        const r = await createAs({ quest, todo: todos[i], file }, { ...todos[i], id: ids[i] }, placement.kind === 'asIs');
        if (!r.ok) { return { ok: false, error: `${ids[i]}: ${r.error}${created.length ? ` (created before it: ${created.join(', ')})` : ''}`, todoIds: created }; }
        created.push(ids[i]);
        if (r.warning) { warnings.push(`${ids[i]}: ${r.warning}`); }
    }
    const placed = applyPlacement(quest, created, placement);
    if ('error' in placed) { return { ok: false, error: placed.error, todoIds: created }; }
    return { ok: true, todoIds: placed.ids, quest, where: placed.where, warnings };
}

/**
 * Add a suggested todo (the Q&A editor's Add todo, sugtodos1): the record Add todo creates (`addRecordOf`: what the
 * store and the reader own taken out, `[suggested by <origin>]` in its notes), filed with the two questions, then its
 * origin todo's notes naming it.
 */
export async function addTodoWithPickers(source: AddTodoSource, preset?: PlacementPreset, port?: PickerPort): Promise<AddTodoResult> {
    // The one record both checks see (sugcheck1): what the store and the reader own taken out, the add note in.
    const result = await fileTodoWithPickers({ ...source, todo: addRecordOf({ todo: source.todo, filedBy: source.filedBy }) }, preset, port);
    if (result.ok) { noteOnOrigin(source.filedBy, source.quest, result.todoId); }
    return result;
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
