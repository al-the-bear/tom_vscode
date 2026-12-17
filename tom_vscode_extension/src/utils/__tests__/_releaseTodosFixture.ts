/* eslint-disable @typescript-eslint/naming-convention -- the todo schema's YAML keys (snake_case) */
/** The RELEASE TODOS editor's fixture (10_rcy5): an in-memory todo store read by the real TodoResolver. */

import { stringify } from 'yaml';

import { buildReleaseTodosTree, type ReleaseTodosTree } from '../releaseTodosTree.js';
import { TodoResolver, type TodoSource } from '../todoResolver.js';

export type T = Record<string, unknown>;

/** quest → file → todos. */
export function releaseTodosFixture(): Record<string, Record<string, T[]>> {
    const pos = (phase: string, step: string): T => ({ process: 'tom_specs', phase, phaseIteration: 1, step, stepIteration: 1 });
    return {
        q: {
            'todos.q.todo.yaml': [
                { id: 'rel', title: 'Specification of App 1.5.0', description: 'd', status: 'group', group_kind: 'release', release: 'app@1.5.0', product: 'app', work_type: 'tom_release',
                    comprised_of: ['ph1', 'ph2', 'ph3'], phases: [['ph1'], ['ph2'], ['ph3']], processes: [{ process: 'tom_specs', run: 'rel-app-1_5_0', position: pos('phase3', 'review') }] },
                { id: 'ph1', title: 'Phase 1', description: 'd', status: 'completed', group_kind: 'release_phase', release_phase: 'phase1', comprised_of: ['g1'] },
                { id: 'ph2', title: 'Phase 2', description: 'd', status: 'group', group_kind: 'release_phase', release_phase: 'phase2', comprised_of: ['g2', 'cgp'] },
                { id: 'ph3', title: 'Phase 3', description: 'd', status: 'group', group_kind: 'release_phase', release_phase: 'phase3', comprised_of: ['t3', 'told'] },
                { id: 'g1', title: 'Group one', description: 'd', status: 'completed', work_type: 'tom_group', comprised_of: ['t1', 'g1b'] },
                { id: 'g1b', title: 'Nested', description: 'd', status: 'completed', comprised_of: ['t2'] },
                { id: 't1', title: 'Todo one', description: 'd', status: 'completed', work_type: 'tom_dev' },
                { id: 't2', title: 'Todo two', description: 'd', status: 'completed' },
                { id: 'g2', title: 'Group two', description: 'd', status: 'group', comprised_of: ['t4'], phases: [['t4']] },
                { id: 't4', title: 'Todo four', description: 'd', status: 'in-progress', processes: [{ process: 'tom_dev', position: pos('implement', 'code') }] },
                { id: 't3', title: 'Todo three', description: 'd', status: 'not-started', dependencies: ['g2'] },
                { id: 't5', title: 'Loose todo', description: 'd', status: 'not-started' },
                { id: 't6', title: 'Needs phase 3', description: 'd', status: 'not-started', blocked_by: ['t3'] },
                { id: 'g5', title: 'Loose group', description: 'd', status: 'group', comprised_of: ['t5'] },
                { id: 'cgp', ref: 'core/cg' },
                { id: 'pp', ref: 'q/cgp' },
                { id: 'rel2', title: 'App 1.6.0', description: 'd', status: 'group', group_kind: 'release', release: 'app@1.6.0', product: 'app', comprised_of: ['ph9'] },
                { id: 'ph9', title: 'Phase 9', description: 'd', status: 'group', group_kind: 'release_phase', release_phase: 'phase1', comprised_of: ['gx'] },
                { id: 'gx', title: 'Taken group', description: 'd', status: 'group', comprised_of: [] },
            ],
            'todos-deleted.q.todo.yaml': [{ id: 'told', title: 'Gone todo', description: 'd', status: 'not-started' }],
        },
        core: {
            'todos.core.todo.yaml': [
                { id: 'cg', title: 'Core group', description: 'd', status: 'group', comprised_of: ['c1'] },
                { id: 'c1', title: 'Core work', description: 'd', status: 'not-started' },
                { id: 'cg2', title: 'Another core group', description: 'd', status: 'group', comprised_of: [] },
                { id: 'ct', title: 'A core todo', description: 'd', status: 'not-started' },
            ],
        },
    };
}

export function resolverOf(files: Record<string, Record<string, T[]>>): TodoResolver {
    const source: TodoSource = {
        quests: () => Object.keys(files),
        todoFileNames: (q) => Object.keys(files[q] ?? {}),
        readTodoFile: (q, name) => (files[q]?.[name] ? stringify({ todos: files[q][name] }) : undefined),
    };
    return new TodoResolver(source);
}

export function fixtureTree(): { tree: ReleaseTodosTree; resolver: TodoResolver } {
    const resolver = resolverOf(releaseTodosFixture());
    const tree = buildReleaseTodosTree({ resolver, releaseTodo: resolver.find('q', 'rel')!, processPhases: ['phase1', 'phase2', 'phase3', 'phase4'], lightOf: (q, id) => (id === 't4' ? 'running' : undefined) });
    return { tree, resolver };
}
