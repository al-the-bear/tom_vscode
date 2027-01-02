/**
 * A todo archived, deleted or erased with a process in progress (release_cycles 02b_rcy1d): the todo keeps its
 * `processes` entry as it was (in the `-archived` / `-deleted` sibling), and the process is ended — its queue items
 * that are not sent yet (its Proceed prompts and their items, its process-move marker, a process item and its
 * children) are removed, and the quest's Q&A journal records it. The todo writers call it through the retire hook of
 * utils/todoFileWrites.ts (archive and delete moves, the hard delete of the todo manager): the todo tools and the todo
 * panel take those paths.
 *
 * In progress: a process with prompts whose position is not `completed`; a state-only process not at an end status
 * of its facet (or without a facet to judge it by).
 *
 * vscode-free: the queue and the journal come in as ports.
 */

import { isEndStatus, type FlowFacet } from '../utils/processFlowFacet';
import { entryStack } from '../utils/processItem';
import { parseProcessEntry } from '../utils/processStateYaml';
import type { RetiredTodo } from '../utils/todoFileWrites';
import type { TodoProcessEntry } from '../utils/todoReleaseModel';

/** What the service needs of a queue item. */
export interface RetireQueueItem {
    id: string;
    status: string;
    processRun?: { quest: string; todoId?: string; process?: string; owner?: string };
    process?: { id: string; todo: string };
    processChild?: { item: string };
}

export interface TodoProcessRetirePorts {
    facetOf(process: string): FlowFacet | undefined;
    items(): readonly RetireQueueItem[];
    remove(id: string): void;
    journal(quest: string, entry: string): void;
    now(): Date;
}

/** Whether `entry` is in progress. */
export function processInProgress(entry: TodoProcessEntry, facetOf: (process: string) => FlowFacet | undefined): boolean {
    if (entry.position !== undefined && entry.status === undefined) {
        return entryStack(entry)?.levels[0]?.completed !== true;
    }
    if (entry.status !== undefined) {
        const facet = facetOf(entry.process);
        return !facet || !isEndStatus(facet, entry.status);
    }
    return false;
}

/** The open queue items of todo `quest`/`id`'s processes `processes`. */
export function retiredTodoItems(items: readonly RetireQueueItem[], quest: string, id: string, processes: readonly string[]): string[] {
    const open = (i: RetireQueueItem): boolean => i.status !== 'sent';
    const ofTodo = (ref: string): boolean => ref === id || ref === `${quest}/${id}`;
    const direct = items.filter((i) => open(i) && (
        (i.processRun?.quest === quest && !!i.processRun.todoId && ofTodo(i.processRun.todoId) && (!i.processRun.process || processes.includes(i.processRun.process)))
        || (!!i.process && ofTodo(i.process.todo) && processes.includes(i.process.id))
    )).map((i) => i.id);
    // A process item's children (its step's items) go with it.
    const children = items.filter((i) => open(i) && !!i.processChild && direct.includes(i.processChild.item)).map((i) => i.id);
    return [...new Set([...direct, ...children])];
}

/** The journal entry: which processes were ended, why, and what was removed. */
export function retireJournalEntry(todo: RetiredTodo, ended: readonly TodoProcessEntry[], removed: readonly string[], now: Date): string {
    const what = todo.kind === 'archived' ? 'archived' : todo.kind === 'deleted' ? 'deleted (moved to the -deleted file)' : 'erased from its file';
    const where = (e: TodoProcessEntry): string => {
        if (e.status !== undefined) { return `status ${e.status}`; }
        const top = entryStack(e)?.levels.at(-1);
        return top ? [top.phase, top.step, top.substep].filter(Boolean).join(' › ') || 'no position' : 'no position';
    };
    return [
        `## ${now.toISOString()} — Process ended: todo ${todo.id} ${what}`,
        '',
        `- **Todo:** ${todo.quest}/${todo.id} (${what}; its \`processes\` entry is kept as it was)`,
        ...ended.map((e) => `- **Process ended:** ${e.process}${e.owner ? ` (${e.owner})` : ''} at ${where(e)}${e.run ? `, lane ${e.run}` : ''}`),
        `- **Queue items removed:** ${removed.length ? removed.join(', ') : 'none'}`,
        '',
    ].join('\n');
}

/** End the processes in progress of the retired todos: their open queue items removed, a journal entry each. */
export function retireTodoProcesses(ports: TodoProcessRetirePorts, todos: readonly RetiredTodo[]): Array<{ todo: string; ended: string[]; removed: string[] }> {
    const out: Array<{ todo: string; ended: string[]; removed: string[] }> = [];
    for (const todo of todos) {
        const entries = todo.processes.map(parseProcessEntry).filter((e): e is TodoProcessEntry => !!e);
        const ended = entries.filter((e) => processInProgress(e, ports.facetOf));
        if (!ended.length) { continue; }
        const removed = retiredTodoItems(ports.items(), todo.quest, todo.id, ended.map((e) => e.process));
        for (const id of removed) { ports.remove(id); }
        ports.journal(todo.quest, retireJournalEntry(todo, ended, removed, ports.now()));
        out.push({ todo: `${todo.quest}/${todo.id}`, ended: ended.map((e) => e.process), removed });
    }
    return out;
}

/* eslint-disable @typescript-eslint/no-require-imports */
/** The live ports: the process facets, this window's queue, the quest's Q and A journal. */
export function liveTodoProcessRetirePorts(): TodoProcessRetirePorts {
    const paths = (require('../utils/workspacePaths') as typeof import('../utils/workspacePaths')).WsPaths;
    const repository = require('../utils/processRepository') as typeof import('../utils/processRepository');
    const queue = (): import('../managers/promptQueueManager').PromptQueueManager | undefined => {
        try { return (require('../managers/promptQueueManager') as typeof import('../managers/promptQueueManager')).PromptQueueManager.instance; } catch { return undefined; }
    };
    return {
        facetOf: (id) => {
            const dir = paths.ai('processes');
            return dir ? new repository.ProcessRepository(dir).list().find((e) => e.id === id)?.facet : undefined;
        },
        items: () => queue()?.items ?? [],
        remove: (id) => { queue()?.remove(id); },
        journal: (quest, entry) => {
            const { appendProcessDecision } = require('./questionsAndAnswers') as typeof import('./questionsAndAnswers');
            appendProcessDecision(entry, { quest });
        },
        now: () => new Date(),
    };
}
/* eslint-enable @typescript-eslint/no-require-imports */

/** Install the retire hook of the todo writers (activation). */
export function installTodoProcessRetire(): void {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const { setTodoRetiredHook } = require('../utils/todoFileWrites') as typeof import('../utils/todoFileWrites');
    setTodoRetiredHook((todos) => { retireTodoProcesses(liveTodoProcessRetirePorts(), todos); });
}
