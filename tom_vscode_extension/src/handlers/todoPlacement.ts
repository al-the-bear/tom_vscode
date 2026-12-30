/**
 * Where todos go inside their quest: the pickers and the moves the todo panel's move button and the Q&A editor's
 * Add todo (sugtodos1) share. Each placement is two steps — a pick that asks (QuickPick / input box) and an apply that
 * writes — so a caller can ask everything first and write once the user has answered every question.
 *
 * - **An id group** ({@link pickIdGroup}, {@link placeInIdGroup}): the todos get the group's next numbers below its
 *   finalizers (`<prefix>999` and higher), placed at the end of the group in the file holding its last todo, every
 *   reference in the quest following (questTodoManager.renameQuestTodo).
 * - **A group todo** ({@link pickGroupTodo}, {@link joinGroupTodo}): the todos become its members and leave the
 *   group todos they were in; they stay where they are.
 * - **A new group todo** ({@link askNewGroupTodo}, {@link createGroupTodoWith}): its id (the date code appended) and
 *   title asked; created in the quest's own file with the todos as its members.
 * - **A place in a group todo** ({@link joinGroupTodoAt}): a new todo right after a given member (the one a running
 *   walk works on), else at the end.
 *
 * A picker asks through `port` when one is given (a page host's pick and text input, utils/pageHost.ts), else through
 * VS Code's QuickPick and input box.
 */

import * as path from 'path';
import * as vscode from 'vscode';

import * as questTodo from '../managers/questTodoManager';
import type { PageTextCheck, PickerPort } from '../utils/pageHost';
import { isArchivedOrDeletedTodoFile } from '../utils/todoArchiveNames';
import {
    FINALIZER_INDEX, newGroupTodoId, numberIn, renamesReachFinalizer, todoIdInputError, todoIdPrefix, todoPrefixChoices, todoPrefixPreview,
    todoRenames, validateTodoPrefix,
} from '../utils/todoDestinationPicker';
import { GROUP_STATUS, moveIntoGroupTodo } from '../utils/todoGroups';
import { insertMember } from '../utils/runningGroupTargets';

/** `the todo`, `todo <id>` or `the <n> todos`, for the pickers' titles. */
function countLabel(ids: readonly string[], named = false): string {
    if (ids.length === 1) { return named ? `todo ${ids[0]}` : 'the todo'; }
    return `the ${ids.length} todos`;
}

/** The quest's ids apart from `moving`: every todo (archived and deleted ones included) and the live ones. */
function otherIds(questId: string, moving: readonly string[]): { all: questTodo.QuestTodoItem[]; ids: string[]; liveIds: string[] } {
    const all = [...questTodo.readAllTodosShared(questId, questTodo.ALL_TODO_FILES)];
    const ids = all.map((t) => t.id).filter((id) => !moving.includes(id));
    const liveIds = all.filter((t) => !t._sourceFile || !isArchivedOrDeletedTodoFile(path.basename(t._sourceFile))).map((t) => t.id).filter((id) => !moving.includes(id));
    return { all, ids, liveIds };
}

/** A pick of `choices` (each with its own fields): through `port` when given, else VS Code's QuickPick. */
async function pickChoice<C extends { label: string; description?: string }>(choices: C[], title: string, placeHolder: string, port?: PickerPort): Promise<C | undefined> {
    if (!port) { return vscode.window.showQuickPick(choices, { title, placeHolder }); }
    return (await port.pick<C>({ title, placeholder: placeHolder, items: choices.map((c) => ({ label: c.label, ...(c.description !== undefined ? { description: c.description } : {}), value: c })) }))?.value;
}

/** A text: through `port` when given, else VS Code's input box. */
export async function askText(opts: { title: string; prompt: string; placeHolder?: string; value?: string; validate(value: string): PageTextCheck }, port?: PickerPort): Promise<string | undefined> {
    if (port) { return port.input({ title: opts.title, prompt: opts.prompt, ...(opts.placeHolder ? { placeholder: opts.placeHolder } : {}), ...(opts.value !== undefined ? { value: opts.value } : {}), validate: opts.validate }); }
    return vscode.window.showInputBox({
        title: opts.title, prompt: opts.prompt, ...(opts.placeHolder ? { placeHolder: opts.placeHolder } : {}), ...(opts.value !== undefined ? { value: opts.value } : {}),
        validateInput: (value) => {
            const c = opts.validate(value);
            if (c === undefined || typeof c === 'string') { return c; }
            const severity = c.severity === 'info' ? vscode.InputBoxValidationSeverity.Info : c.severity === 'warning' ? vscode.InputBoxValidationSeverity.Warning : vscode.InputBoxValidationSeverity.Error;
            return { message: c.message, severity };
        },
    });
}

/**
 * Pick the id group `movingIds` are numbered into: one of the quest's groups (not their own, when they all share one)
 * or a prefix typed (`customOnly`: only that, the input box at once). Answers the prefix; undefined when cancelled.
 */
export async function pickIdGroup(questId: string, movingIds: readonly string[], opts: { customOnly?: boolean; port?: PickerPort } = {}): Promise<string | undefined> {
    const { ids, liveIds } = otherIds(questId, movingIds);
    const count = countLabel(movingIds);
    let prefix: string | null | undefined;
    if (!opts.customOnly) {
        const ownGroups = new Set(movingIds.map(todoIdPrefix));
        const groups = todoPrefixChoices(ids, liveIds)
            .filter((o) => o.kind !== 'keep' && !(o.kind === 'group' && ownGroups.size === 1 && ownGroups.has(o.prefix ?? '')));
        const icon = { group: '$(symbol-number)', custom: '$(edit)', keep: '' };
        const pick = await pickChoice(
            groups.map((o) => ({ label: `${icon[o.kind]} ${o.label}`, description: o.description, option: o })),
            `Move ${count} to another group of ${questId}`, 'The group they are numbered into, at its end (before its finalizers, 999)', opts.port,
        );
        if (!pick) { return undefined; }
        prefix = pick.option.prefix;
    }
    if (!prefix) {
        const typed = await askText({
            title: `Group prefix for ${count} in quest ${questId}`,
            prompt: 'Each todo gets the prefix and the next free number below 999, keeping the rest of its id.',
            placeHolder: 'e.g. qrm',
            validate: (value) => {
                const error = validateTodoPrefix(value) ?? questTodo.todoIdsRefusal(todoRenames(movingIds, ids, value.trim()).values());
                if (error) { return error; }
                return { message: todoPrefixPreview(movingIds, ids, value.trim()), severity: 'info' };
            },
        }, opts.port);
        if (typed === undefined) { return undefined; }
        prefix = typed.trim();
    }
    return prefix || undefined;
}

/** What placing todos into an id group did. */
export interface IdGroupPlacement {
    /** `from → to` for each todo renamed. */
    moved: Array<{ from: string; to: string }>;
    failed: string[];
    references: number;
    /** Why nothing was moved (a refused id, no free number). */
    error?: string;
}

/**
 * Number `ids` (todos of the quest) into group `prefix`: renamed to the group's next numbers below its finalizers and
 * placed at the end of the group, in the file holding its last todo below them (else a finalizer's, else the quest's
 * own file); every reference in the quest follows. `fresh`: the todos were just created and never committed, so their
 * old ids keep no rename stub.
 */
export function placeInIdGroup(questId: string, ids: readonly string[], prefix: string, opts: { fresh?: boolean } = {}): IdGroupPlacement {
    const { all, ids: others } = otherIds(questId, ids);
    const renames = todoRenames(ids, others, prefix);
    const refused = questTodo.todoIdsRefusal(renames.values());
    if (refused) { return { moved: [], failed: [], references: 0, error: refused }; }
    if (renamesReachFinalizer(renames, prefix)) {
        return { moved: [], failed: [], references: 0, error: `Group ${prefix} has no free number below its finalizers (${FINALIZER_INDEX}) for ${countLabel(ids)}.` };
    }
    // The group's file: the one holding its last todo below the finalizers, else a finalizer, else the quest's own.
    const live = all.filter((t) => !ids.includes(t.id) && t._sourceFile && !/-(archived|deleted)\./.test(t._sourceFile));
    const inGroup = live.filter((t) => todoIdPrefix(t.id) === prefix);
    const below = inGroup.filter((t) => (numberIn(t.id, prefix) ?? 0) < FINALIZER_INDEX);
    const holder = (below.length ? below : inGroup).sort((a, b) => (numberIn(b.id, prefix) ?? 0) - (numberIn(a.id, prefix) ?? 0))[0];
    const targetFile = holder?._sourceFile ? questTodo.questTodoFilePath(questId, holder._sourceFile) : questTodo.persistentTodoPath(questId);
    const result: IdGroupPlacement = { moved: [], failed: [], references: 0 };
    for (const id of ids) {
        const to = renames.get(id)!;
        try {
            const r = questTodo.renameQuestTodo(questId, id, to, { group: prefix, targetFile, ...(opts.fresh ? { committed: new Set<string>() } : {}) });
            if (r.ok) { result.moved.push({ from: id, to }); result.references += r.references; } else { result.failed.push(`${id}: ${r.reason}`); }
        } catch (e) {
            result.failed.push(`${id}: ${(e as Error).message}`);
        }
    }
    return result;
}

/** Pick one of the quest's group todos (none of `ids` itself) for `ids` to join; answers its id, undefined when cancelled. */
export async function pickGroupTodo(questId: string, ids: readonly string[], port?: PickerPort): Promise<string | undefined> {
    const groups = questTodo.readAllTodos(questId).filter((t) => t.status === GROUP_STATUS && !ids.includes(t.id));
    const pick = await pickChoice(
        groups.sort((a, b) => String(a.title || a.id).localeCompare(String(b.title || b.id))).map((g) => ({
            label: `$(folder-library) ${g.title || g.id}`,
            description: `${g.id} · ${(g.comprised_of ?? []).length} member${(g.comprised_of ?? []).length === 1 ? '' : 's'}`,
            groupId: g.id,
        })),
        `Move ${countLabel(ids, true)} to a group todo of ${questId}`, 'The group todo it becomes a member of', port,
    );
    return pick?.groupId;
}

/** What joining a group todo did: the group todos written (the target and those the todos left), and the failures. */
export interface GroupTodoJoin {
    changed: string[];
    failed: string[];
}

/** `ids` become members of group todo `groupId` (at the end) and leave the other group todos of the quest they were in. */
export function joinGroupTodo(questId: string, groupId: string, ids: readonly string[]): GroupTodoJoin {
    const groups = questTodo.readAllTodos(questId).filter((t) => t.status === GROUP_STATUS && !ids.includes(t.id));
    const changes = moveIntoGroupTodo(groups.map((g) => ({ id: g.id, comprisedOf: g.comprised_of ?? [] })), groupId, ids, questId);
    const result: GroupTodoJoin = { changed: [], failed: [] };
    for (const c of changes) {
        try {
            // eslint-disable-next-line @typescript-eslint/naming-convention -- the todo schema's YAML key
            if (questTodo.updateTodo(questId, c.id, { comprised_of: c.comprisedOf } as never)) { result.changed.push(c.id); } else { result.failed.push(c.id); }
        } catch (e) {
            result.failed.push(`${c.id}: ${(e as Error).message}`);
        }
    }
    return result;
}

/**
 * `id` (a todo of the quest) joins group todo `groupId`: right after its member `after` when given and a member,
 * else at the end; in the phase holding `after` when the group has `phases` (utils/runningGroupTargets.ts
 * `insertMember`). Answers the error, if any.
 */
export function joinGroupTodoAt(questId: string, groupId: string, id: string, after?: string): string | undefined {
    const group = questTodo.findTodoById(questId, groupId);
    if (!group || group.status !== GROUP_STATUS) { return `${groupId} is no group todo of ${questId}.`; }
    const phases = Array.isArray(group.phases) ? (group.phases as string[][]) : undefined;
    const next = insertMember({ comprisedOf: group.comprised_of ?? [], ...(phases ? { phases } : {}) }, id, after);
    try {
        // eslint-disable-next-line @typescript-eslint/naming-convention -- the todo schema's YAML key
        const written = questTodo.updateTodo(questId, groupId, { comprised_of: next.comprisedOf, ...(next.phases ? { phases: next.phases } : {}) } as never);
        return written ? undefined : `${groupId} was not written.`;
    } catch (e) {
        return (e as Error).message;
    }
}

/**
 * Ask the id and the title of a new group todo of the quest with `ids` as its members: the typed id gets the date code
 * appended (`<typed>_<code>`, as tomAi_generateIdPrefix gives it); an id the quest has (archived and deleted
 * included) or the todo schema refuses is refused. With `askTitle` its title is asked too (prefilled with the typed
 * id); without, the title is the typed id. Undefined when cancelled.
 */
export async function askNewGroupTodo(questId: string, ids: readonly string[], opts: { askTitle?: boolean; port?: PickerPort } = {}): Promise<{ id: string; title: string } | undefined> {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const { buildIdPrefix } = require('../tools/id-prefix-tools.js') as typeof import('../tools/id-prefix-tools');
    const code = buildIdPrefix(new Date());
    const taken = new Set(questTodo.readAllTodosShared(questId, questTodo.ALL_TODO_FILES).map((t) => t.id));
    const typed = await askText({
        title: `New group todo of ${questId} with ${countLabel(ids, true)} as its member${ids.length === 1 ? '' : 's'}`,
        prompt: `Its id; the date code is appended: <id>_${code}`,
        placeHolder: 'e.g. grp1',
        validate: (value) => {
            if (!value.trim()) { return 'Enter the id of the new group todo.'; }
            const id = newGroupTodoId(value, code);
            return todoIdInputError(id, '', taken) ?? questTodo.todoIdRefusal(id);
        },
    }, opts.port);
    if (!typed || !typed.trim()) { return undefined; }
    const id = newGroupTodoId(typed, code);
    const refused = todoIdInputError(id, '', taken) ?? questTodo.todoIdRefusal(id);
    if (refused) { void vscode.window.showWarningMessage(refused); return undefined; }
    if (!opts.askTitle) { return { id, title: typed.trim() }; }
    const title = await askText({
        title: `Title of the new group todo ${id}`,
        prompt: 'What the group is about, in a few words.',
        value: typed.trim(),
        validate: (value) => (value.trim() ? undefined : 'Enter a title.'),
    }, opts.port);
    if (title === undefined) { return undefined; }
    return { id, title: title.trim() || typed.trim() };
}

/** Create group todo `id` (`title`) in the quest's own file with `ids` as its members. Answers the error, if any. */
export function createGroupTodoWith(questId: string, id: string, title: string, ids: readonly string[]): string | undefined {
    try {
        // eslint-disable-next-line @typescript-eslint/naming-convention -- the todo schema's YAML key
        questTodo.createTodo(questId, { id, title, description: '', status: GROUP_STATUS, priority: 'medium', comprised_of: [...ids] } as never);
        return undefined;
    } catch (e) {
        return (e as Error).message;
    }
}
